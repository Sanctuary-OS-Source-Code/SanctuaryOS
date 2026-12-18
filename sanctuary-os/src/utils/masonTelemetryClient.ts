import { invoke } from "@tauri-apps/api/core";
import { supabase } from "../supabase";
import { isDesktop } from "./envUtils";
import {
  getCleanModBaseName,
  getModVersionLabel,
  scrubLogUserData,
} from "./logScrubber";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/i;

const DISALLOWED_LOCAL_STATUSES = new Set([
  "",
  "local",
  "local folder",
  "local override",
  "unverified",
  "pending",
  "rejected",
  "quarantined",
  "identifying...",
  "identifying",
  "unknown",
]);

export interface MasonReproModRef {
  mod_id: string;
  name: string;
  dna_hash: string;
  version_label: string;
}

export interface MasonReproEnvelope {
  schema_rev: 1;
  signature_hash: string;
  exception_headline: string;
  game_version: string;
  target_mod: MasonReproModRef;
  dependencies: MasonReproModRef[];
  conflict_target: MasonReproModRef | null;
  conflict_extras: MasonReproModRef[];
  workbench_settings?: {
    file_label: string;
    scrubbed_content: string;
  } | null;
  matched_rule_ids: string[];
}

export interface MasonTelemetryPurgeRules {
  max_storage_mb: number;
  auto_purge_resolved_days: number;
  auto_purge_raw_logs_days: number;
  keep_knowledge_summaries_on_purge: boolean;
  slim_spoke_raw_after_rig_sync: boolean;
}

export const DEFAULT_MASON_TELEMETRY_PURGE_RULES: MasonTelemetryPurgeRules = {
  max_storage_mb: 250,
  auto_purge_resolved_days: 14,
  auto_purge_raw_logs_days: 60,
  keep_knowledge_summaries_on_purge: true,
  slim_spoke_raw_after_rig_sync: false,
};

export interface MasonRigTelemetryCapsule {
  capsule_id: string;
  source_kind: "lab_report" | "support_ticket";
  source_id: string;
  signature_hash: string;
  mod_id: string;
  mod_name: string;
  mod_version: string;
  game_version: string;
  exception_headline: string;
  status: string;
  occurrence_count: number;
  mason_resolution_note: string;
  fixed_in_version: string;
  repro_envelope: MasonReproEnvelope | null;
  raw_log_text: string | null;
  raw_log_slimmed: boolean;
  is_pinned: boolean;
  byte_size: number;
  created_at: string;
  updated_at: string;
}

export interface MasonTelemetryVaultStats {
  total_bytes: number;
  max_bytes: number;
  capsule_count: number;
  pinned_count: number;
  slimmed_knowledge_count: number;
  purged_last_run: number;
  freed_bytes_last_run: number;
  rules: MasonTelemetryPurgeRules;
}

/**
 * Strictly verifies that a single mod entry is a genuinely published, known
 * Spoke catalog Tier 0 mod (never local-only, never unknown, never Tier 1–8,
 * and never an auto-created placeholder row).
 */
export function isModStrictlyKnownCatalogTier0(m: any): boolean {
  if (!m || typeof m !== "object") return false;
  if (m.is_unknown) return false;
  if (String(m.name || "").startsWith("LOCAL_SET_")) return false;
  if (
    String(m.description || "").trim() === "Homestead Lab Diagnostic Artifact"
  ) {
    return false;
  }

  if (m.isVirtual) {
    if (!Array.isArray(m.flavors) || m.flavors.length === 0) return false;
    return m.flavors.every((child: any) =>
      isModStrictlyKnownCatalogTier0(child)
    );
  }

  const rawTier = m.compliance_tier;
  if (rawTier === undefined || rawTier === null || Number(rawTier) !== 0) {
    return false;
  }

  const dbId = String(m.dbId || "").split("@")[0].trim();
  if (!UUID_RE.test(dbId)) return false;

  const mHash = String(m.hash || m.dna_hash || "").trim();
  if (!SHA256_RE.test(mHash)) return false;

  if (!m.isSynced) return false;

  const statusLower = String(m.status || "").trim().toLowerCase();
  if (DISALLOWED_LOCAL_STATUSES.has(statusLower)) return false;

  return true;
}

function flattenModPool(modList: any[]): any[] {
  const out: any[] = [];
  if (!Array.isArray(modList)) return out;
  for (const item of modList) {
    if (!item) continue;
    if (Array.isArray(item.flavors) && item.flavors.length > 0) {
      for (const fl of item.flavors) {
        if (fl) out.push(fl);
      }
    }
    if (!item.isVirtual) {
      out.push(item);
    }
  }
  return out;
}

function normalizePathLeaf(rawPath: string): string {
  return (
    String(rawPath || "")
      .replace(/\\/g, "/")
      .replace(/^Sanctuary\d*\//i, "")
      .split("/")
      .pop()
      ?.trim()
      .toLowerCase() || ""
  );
}

function isIgnoredSandboxManifestFile(
  rawEntry: any,
  activeGameSchema?: any
): boolean {
  const leaf = normalizePathLeaf(
    typeof rawEntry === "string"
      ? rawEntry
      : rawEntry?.file_name || rawEntry?.name || rawEntry?.path || ""
  );
  if (!leaf) return true;
  const schemaManifest = normalizePathLeaf(
    activeGameSchema?.load_order?.manifest_file || ""
  );
  if (schemaManifest && leaf === schemaManifest) return true;
  const cfgFiles: any[] = Array.isArray(activeGameSchema?.cache_files)
    ? activeGameSchema.cache_files
    : [];
  for (const cf of cfgFiles) {
    if (normalizePathLeaf(String(cf || "")) === leaf) return true;
  }
  return false;
}

function resolveLoadedEntryToKnownMod(
  entry: any,
  flatPool: any[]
): any | null {
  if (!entry) return null;
  if (typeof entry === "object" && (entry.dbId || entry.hash || entry.dna_hash)) {
    const eHash = String(entry.hash || entry.dna_hash || "").trim();
    if (eHash) {
      const byHash = flatPool.find(
        (m) => String(m.hash || m.dna_hash || "").trim() === eHash
      );
      if (byHash) return byHash;
    }
    if (isModStrictlyKnownCatalogTier0(entry)) return entry;
  }

  const rawStr =
    typeof entry === "string"
      ? entry
      : String(entry.file_name || entry.name || entry.path || "");
  const normFull = rawStr
    .replace(/\\/g, "/")
    .replace(/^Sanctuary\d*\//i, "")
    .trim()
    .toLowerCase();
  const leaf = normalizePathLeaf(rawStr);
  if (!leaf) return null;

  if (SHA256_RE.test(leaf)) {
    return (
      flatPool.find(
        (m) => String(m.hash || m.dna_hash || "").toLowerCase() === leaf
      ) || null
    );
  }

  return (
    flatPool.find((m) => {
      const mNorm = String(m.physical_path || m.name || "")
        .replace(/\\/g, "/")
        .replace(/^Sanctuary\d*\//i, "")
        .trim()
        .toLowerCase();
      if (mNorm && mNorm === normFull) return true;
      return normalizePathLeaf(mNorm) === leaf;
    }) || null
  );
}

/**
 * Verifies EVERY mod and EVERY linked sandbox file loaded during a Lab test
 * session is a known Spoke catalog Tier 0 mod. If ANY other mod (unknown,
 * local-only, or Tier 1–8) was loaded at all, cloud submission is blocked.
 */
export function isLabSessionStrictlyAllKnownTier0({
  primaryMod,
  stagedExtras,
  conflictTarget,
  conflictExtras,
  linkedFiles,
  modList,
  activeGameSchema,
}: {
  primaryMod: any;
  stagedExtras?: any[];
  conflictTarget?: any;
  conflictExtras?: any[];
  linkedFiles?: any[];
  modList: any[];
  activeGameSchema?: any;
}): boolean {
  if (!primaryMod) return false;
  const flatPool = flattenModPool(modList);

  const explicitMods = [
    primaryMod,
    ...(Array.isArray(stagedExtras) ? stagedExtras : []),
    conflictTarget,
    ...(Array.isArray(conflictExtras) ? conflictExtras : []),
  ].filter(Boolean);

  if (explicitMods.length === 0) return false;

  for (const modItem of explicitMods) {
    if (typeof modItem === "object" && modItem !== null) {
      if (
        modItem.is_unknown ||
        (modItem.compliance_tier !== undefined &&
          modItem.compliance_tier !== null &&
          Number(modItem.compliance_tier) !== 0)
      ) {
        return false;
      }
    }
    const resolved =
      isModStrictlyKnownCatalogTier0(modItem)
        ? modItem
        : resolveLoadedEntryToKnownMod(modItem, flatPool);
    if (!resolved || !isModStrictlyKnownCatalogTier0(resolved)) {
      return false;
    }
  }

  if (Array.isArray(linkedFiles) && linkedFiles.length > 0) {
    for (const lf of linkedFiles) {
      if (isIgnoredSandboxManifestFile(lf, activeGameSchema)) continue;
      const resolvedLinked = resolveLoadedEntryToKnownMod(lf, flatPool);
      if (!resolvedLinked || !isModStrictlyKnownCatalogTier0(resolvedLinked)) {
        return false;
      }
    }
  }

  return true;
}

function deterministicHexFingerprint(input: string): string {
  // Two independent 32-bit FNV-1a / Murmur-style lanes combined into 16-hex deterministic signature
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i & 0xff) << 4);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const p2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `sig1_${p1}${p2}`;
}

export function extractNormalizedExceptionHeadline(rawLogText: string): string {
  const scrubbed = scrubLogUserData(String(rawLogText || "")).trim();
  if (!scrubbed || scrubbed.toLowerCase() === "clean") {
    return "Unspecified Sandbox Fault";
  }

  const lines = scrubbed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        Boolean(l) &&
        !l.startsWith("===") &&
        !l.startsWith("---") &&
        !/^(Report ID|Date|Verdict|Game Version|Target Mod|File Type|Mod Version|Mod ID|Privacy Guard|Dependencies Loaded|Conflicts Loaded)\s*:/i.test(
          l
        )
    );

  const priorityLine =
    lines.find((l) =>
      /\b(exception|error|traceback|fatal|fault|crash|access violation|nullreference|keyerror|attributeerror|typeerror|valueerror|indexerror|collision)\b/i.test(
        l
      )
    ) ||
    lines[0] ||
    "Unspecified Sandbox Fault";

  return priorityLine
    .replace(/0x[0-9a-f]{6,16}/gi, "0xADDR")
    .replace(/\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function toReproModRef(m: any, modList: any[]): MasonReproModRef | null {
  if (!m) return null;
  const dbId = String(m.dbId || m.id || "").split("@")[0].trim();
  const dnaHash = String(m.hash || m.dna_hash || "").trim();
  if (!dbId && !dnaHash) return null;
  return {
    mod_id: dbId,
    name: getCleanModBaseName(m),
    dna_hash: dnaHash,
    version_label: getModVersionLabel(m, modList) || "1.0",
  };
}

export async function tryCaptureScrubbedModConfigSnapshot(
  targetMod: any
): Promise<{ file_label: string; scrubbed_content: string } | null> {
  if (!isDesktop() || !targetMod?.name) return null;
  try {
    const coords: any = await invoke("get_saved_coordinates").catch(() => null);
    const modsRoot = String(coords?.mods_path || "").trim();
    if (!modsRoot) return null;

    const stem = String(targetMod.name || "").replace(/\.[^/.]+$/, "");
    const candidateExts = [".cfg", ".json", ".ini", ".toml"];
    for (const ext of candidateExts) {
      const candidatePath = `${modsRoot}/${stem}${ext}`;
      try {
        const raw = await invoke<string>("read_config_file", {
          path: candidatePath,
        });
        if (raw && raw.trim().length > 0) {
          const scrubbed = scrubLogUserData(raw).slice(0, 3072);
          const leaf = `${stem.split(/[\\/]/).pop() || "config"}${ext}`;
          return {
            file_label: leaf,
            scrubbed_content: scrubbed,
          };
        }
      } catch {
        // Try next companion config extension
      }
    }
  } catch {
    // Optional best-effort config capture
  }
  return null;
}

export async function buildMasonTelemetrySignatureAndEnvelope({
  targetMod,
  dependencies,
  conflictTarget,
  conflictExtras,
  gameVersion,
  rawLogText,
  matchedRuleIds,
  modList,
}: {
  targetMod: any;
  dependencies?: any[];
  conflictTarget?: any;
  conflictExtras?: any[];
  gameVersion?: string;
  rawLogText: string;
  matchedRuleIds?: string[];
  modList: any[];
}): Promise<{
  signatureHash: string;
  exceptionHeadline: string;
  reproEnvelope: MasonReproEnvelope;
}> {
  const headline = extractNormalizedExceptionHeadline(rawLogText);
  const primaryRef = toReproModRef(targetMod, modList) || {
    mod_id: String(targetMod?.dbId || targetMod?.id || ""),
    name: getCleanModBaseName(targetMod),
    dna_hash: String(targetMod?.hash || targetMod?.dna_hash || ""),
    version_label: getModVersionLabel(targetMod, modList) || "1.0",
  };

  const depRefs = (Array.isArray(dependencies) ? dependencies : [])
    .map((d) => toReproModRef(d, modList))
    .filter((d): d is MasonReproModRef => Boolean(d));
  const conflictRef = toReproModRef(conflictTarget, modList);
  const conflictExtraRefs = (Array.isArray(conflictExtras) ? conflictExtras : [])
    .map((d) => toReproModRef(d, modList))
    .filter((d): d is MasonReproModRef => Boolean(d));

  const normalizedHeadlineKey = headline
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, 120);

  const signatureHash = deterministicHexFingerprint(
    [
      primaryRef.mod_id || primaryRef.dna_hash,
      primaryRef.version_label,
      conflictRef?.mod_id || "isolated",
      normalizedHeadlineKey,
    ].join("|")
  );

  const workbenchSettings = await tryCaptureScrubbedModConfigSnapshot(targetMod);

  const reproEnvelope: MasonReproEnvelope = {
    schema_rev: 1,
    signature_hash: signatureHash,
    exception_headline: headline,
    game_version: String(gameVersion || "Local"),
    target_mod: primaryRef,
    dependencies: depRefs,
    conflict_target: conflictRef,
    conflict_extras: conflictExtraRefs,
    workbench_settings: workbenchSettings,
    matched_rule_ids: Array.isArray(matchedRuleIds) ? matchedRuleIds : [],
  };

  return {
    signatureHash,
    exceptionHeadline: headline,
    reproEnvelope,
  };
}

export function parseTelemetryRowMetadata(row: any): {
  signatureHash: string;
  exceptionHeadline: string;
  occurrenceCount: number;
  reproEnvelope: MasonReproEnvelope | null;
  masonResolutionNote: string;
  fixedInVersion: string;
  rawLogPruned: boolean;
} {
  let parsedNote: any = null;
  if (typeof row?.tester_note === "string" && row.tester_note.trim().startsWith("{")) {
    try {
      parsedNote = JSON.parse(row.tester_note);
    } catch {
      parsedNote = null;
    }
  }

  const reproEnvelope: MasonReproEnvelope | null =
    (row?.repro_envelope && typeof row.repro_envelope === "object"
      ? row.repro_envelope
      : parsedNote?.repro_envelope && typeof parsedNote.repro_envelope === "object"
        ? parsedNote.repro_envelope
        : null);

  const exceptionHeadline =
    String(
      row?.exception_headline ||
        reproEnvelope?.exception_headline ||
        parsedNote?.exception_headline ||
        extractNormalizedExceptionHeadline(
          row?.log_snippet || row?.log_text || ""
        )
    ).trim();

  const signatureHash =
    String(
      row?.signature_hash ||
        reproEnvelope?.signature_hash ||
        parsedNote?.signature_hash ||
        deterministicHexFingerprint(
          `${row?.mod_id || "mod"}|${exceptionHeadline.toLowerCase()}`
        )
    ).trim();

  const occurrenceCount = Math.max(
    1,
    Number(row?.occurrence_count ?? parsedNote?.occurrence_count ?? 1) || 1
  );

  const masonResolutionNote = String(
    row?.mason_resolution_note ?? parsedNote?.mason_resolution_note ?? ""
  ).trim();

  const fixedInVersion = String(
    row?.fixed_in_version ?? parsedNote?.fixed_in_version ?? ""
  ).trim();

  const rawLogPruned = Boolean(
    row?.raw_log_pruned_at ||
      parsedNote?.raw_log_pruned ||
      (!row?.log_text && row?.raw_log_pruned_at !== undefined)
  );

  return {
    signatureHash,
    exceptionHeadline,
    occurrenceCount,
    reproEnvelope,
    masonResolutionNote,
    fixedInVersion,
    rawLogPruned,
  };
}

/**
 * Deduplicated Tier-0 Lab report submission:
 * 1. Tries Spoke RPC `submit_deduplicated_homestead_lab_report` first.
 * 2. Falls back seamlessly to client-side signature deduplication on `homestead_lab_logs`
 *    so unmigrated Spokes also avoid duplicate row bloat.
 */
export async function submitDeduplicatedLabReportToSpoke({
  modId,
  versionId,
  signatureHash,
  exceptionHeadline,
  reproEnvelope,
  compactLogSnippet,
  formattedReportLog,
}: {
  modId: string;
  versionId: string;
  signatureHash: string;
  exceptionHeadline: string;
  reproEnvelope: MasonReproEnvelope;
  compactLogSnippet: string;
  formattedReportLog: string;
}): Promise<void> {
  const scrubbedSnippet = scrubLogUserData(compactLogSnippet).slice(0, 1024);
  const scrubbedFullLog = scrubLogUserData(formattedReportLog).slice(0, 32768);

  const rpcRes = await supabase.rpc(
    "submit_deduplicated_homestead_lab_report",
    {
      p_mod_id: modId,
      p_version_id: versionId,
      p_signature_hash: signatureHash,
      p_exception_headline: exceptionHeadline,
      p_repro_envelope: reproEnvelope,
      p_log_snippet: scrubbedSnippet,
      p_log_text: scrubbedFullLog,
    }
  );

  if (!rpcRes.error) return;

  // Fallback for Spokes prior to migration 0015: deduplicate via tester_note signature match
  const { data: existingRows } = await supabase
    .from("homestead_lab_logs")
    .select("id, tester_note")
    .eq("mod_id", modId)
    .ilike("tester_note", `%${signatureHash}%`)
    .order("created_at", { ascending: false })
    .limit(1);

  const existing = existingRows?.[0];
  if (existing?.id) {
    let prevNote: any = {};
    try {
      prevNote = JSON.parse(existing.tester_note || "{}");
    } catch {
      prevNote = {};
    }
    const nextCount = Math.max(1, Number(prevNote.occurrence_count || 1)) + 1;
    const mergedNote = JSON.stringify({
      ...prevNote,
      signature_hash: signatureHash,
      exception_headline: exceptionHeadline,
      occurrence_count: nextCount,
      last_seen_at: new Date().toISOString(),
      repro_envelope: reproEnvelope,
      conflictTarget: reproEnvelope.conflict_target?.name,
      dependencies: reproEnvelope.dependencies.map((d) => d.name),
      conflictExtras: reproEnvelope.conflict_extras.map((d) => d.name),
    });

    const { error: updErr } = await supabase
      .from("homestead_lab_logs")
      .update({
        tester_note: mergedNote,
        log_snippet: scrubbedSnippet,
      })
      .eq("id", existing.id);

    if (!updErr) return;
  }

  const notePayload = JSON.stringify({
    signature_hash: signatureHash,
    exception_headline: exceptionHeadline,
    occurrence_count: 1,
    last_seen_at: new Date().toISOString(),
    repro_envelope: reproEnvelope,
    conflictTarget: reproEnvelope.conflict_target?.name,
    dependencies: reproEnvelope.dependencies.map((d) => d.name),
    conflictExtras: reproEnvelope.conflict_extras.map((d) => d.name),
  });

  const { error } = await supabase.from("homestead_lab_logs").insert([
    {
      mod_id: modId,
      version_id: versionId,
      mod_version_id: versionId,
      log_snippet: scrubbedSnippet,
      log_text: scrubbedFullLog,
      status: "pending",
      tester_note: notePayload,
    },
  ]);
  if (error) throw error;
}

export async function saveMasonReportTroubleshooting({
  reportRow,
  status,
  resolutionNote,
  fixedInVersion,
  slimRawLogOnSpoke,
}: {
  reportRow: any;
  status: "pending" | "investigating" | "resolved";
  resolutionNote: string;
  fixedInVersion: string;
  slimRawLogOnSpoke?: boolean;
}): Promise<boolean> {
  const scrubbedNote = scrubLogUserData(resolutionNote).slice(0, 2000);
  const scrubbedVer = scrubLogUserData(fixedInVersion).slice(0, 64);

  const meta = parseTelemetryRowMetadata(reportRow);
  let prevJson: any = {};
  try {
    if (
      typeof reportRow?.tester_note === "string" &&
      reportRow.tester_note.trim().startsWith("{")
    ) {
      prevJson = JSON.parse(reportRow.tester_note);
    }
  } catch {
    prevJson = {};
  }

  const nextTesterNote = JSON.stringify({
    ...prevJson,
    signature_hash: meta.signatureHash,
    exception_headline: meta.exceptionHeadline,
    occurrence_count: meta.occurrenceCount,
    repro_envelope: meta.reproEnvelope,
    mason_resolution_note: scrubbedNote,
    fixed_in_version: scrubbedVer,
    raw_log_pruned: Boolean(slimRawLogOnSpoke || meta.rawLogPruned),
  });

  // Try extended columns first, then graceful fallback to base columns
  const extendedPayload: Record<string, any> = {
    status,
    tester_note: nextTesterNote,
    mason_resolution_note: scrubbedNote,
    fixed_in_version: scrubbedVer,
  };
  if (slimRawLogOnSpoke) {
    extendedPayload.log_text = null;
    extendedPayload.raw_log_pruned_at = new Date().toISOString();
  }

  const extRes = await supabase
    .from("homestead_lab_logs")
    .update(extendedPayload)
    .eq("id", reportRow.id);

  if (!extRes.error) return true;

  const fallbackPayload: Record<string, any> = {
    status,
    tester_note: nextTesterNote,
  };
  if (slimRawLogOnSpoke) {
    fallbackPayload.log_text = null;
  }

  const fbRes = await supabase
    .from("homestead_lab_logs")
    .update(fallbackPayload)
    .eq("id", reportRow.id);

  return !fbRes.error;
}

export async function runSpokeTelemetrySlimmingRpc(
  modIds: string[]
): Promise<number> {
  if (!Array.isArray(modIds) || modIds.length === 0) return 0;
  let slimmed = 0;
  for (const modId of modIds) {
    const rpcRes = await supabase.rpc("slim_homestead_raw_telemetry_bloat", {
      p_mod_id: modId,
      p_resolved_days: 7,
      p_open_days: 45,
    });
    if (!rpcRes.error && typeof rpcRes.data === "number") {
      slimmed += rpcRes.data;
      continue;
    }
    // Fallback: slim raw log_text on resolved reports while preserving tester_note knowledge
    const { data: resolvedRows } = await supabase
      .from("homestead_lab_logs")
      .select("id")
      .eq("mod_id", modId)
      .eq("status", "resolved")
      .not("log_text", "is", null);
    if (resolvedRows && resolvedRows.length > 0) {
      const ids = resolvedRows.map((r: any) => r.id);
      const { error } = await supabase
        .from("homestead_lab_logs")
        .update({ log_text: null })
        .in("id", ids);
      if (!error) slimmed += ids.length;
    }
  }
  return slimmed;
}

// ============================================================================
// LOCAL RIG TELEMETRY VAULT & SSD PURGE ENGINE BRIDGE (TAURI + WEB FALLBACK)
// ============================================================================

const WEB_VAULT_KEY_PREFIX = "sanctuary_mason_rig_telemetry_v1_";
const WEB_RULES_KEY_PREFIX = "sanctuary_mason_rig_purge_rules_v1_";

async function resolveVaultRoot(explicitVaultPath?: string): Promise<string> {
  if (explicitVaultPath && explicitVaultPath.trim()) {
    return explicitVaultPath.trim();
  }
  if (isDesktop()) {
    try {
      const coords: any = await invoke("get_saved_coordinates");
      return String(coords?.vault_path || "").trim();
    } catch {
      return "";
    }
  }
  return "";
}

export async function loadMasonRigTelemetryVault(
  workspaceId: string,
  explicitVaultPath?: string
): Promise<{
  capsules: MasonRigTelemetryCapsule[];
  stats: MasonTelemetryVaultStats;
}> {
  const wsKey = String(workspaceId || "global")
    .replace(/[^a-z0-9_-]/gi, "_")
    .toLowerCase();
  const vaultRoot = await resolveVaultRoot(explicitVaultPath);

  if (isDesktop() && vaultRoot) {
    try {
      return await invoke("get_mason_telemetry_rig_vault", {
        vaultPath: vaultRoot,
        workspaceId: wsKey,
      });
    } catch {
      // Fall through to local fallback if Rust binary hasn't restarted yet
    }
  }

  let rules = { ...DEFAULT_MASON_TELEMETRY_PURGE_RULES };
  let capsules: MasonRigTelemetryCapsule[] = [];
  try {
    const rawRules = localStorage.getItem(`${WEB_RULES_KEY_PREFIX}${wsKey}`);
    if (rawRules) rules = { ...rules, ...JSON.parse(rawRules) };
    const rawCaps = localStorage.getItem(`${WEB_VAULT_KEY_PREFIX}${wsKey}`);
    if (rawCaps) capsules = JSON.parse(rawCaps) || [];
  } catch {
    capsules = [];
  }

  const totalBytes = capsules.reduce((acc, c) => acc + (c.byte_size || 0), 0);
  return {
    capsules,
    stats: {
      total_bytes: totalBytes,
      max_bytes: rules.max_storage_mb * 1024 * 1024,
      capsule_count: capsules.length,
      pinned_count: capsules.filter((c) => c.is_pinned).length,
      slimmed_knowledge_count: capsules.filter((c) => c.raw_log_slimmed).length,
      purged_last_run: 0,
      freed_bytes_last_run: 0,
      rules,
    },
  };
}

export async function syncCapsulesToMasonRigVault({
  workspaceId,
  capsules,
  explicitVaultPath,
}: {
  workspaceId: string;
  capsules: MasonRigTelemetryCapsule[];
  explicitVaultPath?: string;
}): Promise<{
  capsules: MasonRigTelemetryCapsule[];
  stats: MasonTelemetryVaultStats;
}> {
  const wsKey = String(workspaceId || "global")
    .replace(/[^a-z0-9_-]/gi, "_")
    .toLowerCase();
  const vaultRoot = await resolveVaultRoot(explicitVaultPath);

  if (isDesktop() && vaultRoot) {
    try {
      return await invoke("sync_mason_telemetry_to_rig", {
        vaultPath: vaultRoot,
        workspaceId: wsKey,
        incomingCapsules: capsules,
      });
    } catch {
      // Fall through to local storage fallback
    }
  }

  const current = await loadMasonRigTelemetryVault(wsKey, explicitVaultPath);
  const byId = new Map<string, MasonRigTelemetryCapsule>();
  for (const existing of current.capsules) {
    byId.set(existing.capsule_id, existing);
  }
  for (const inc of capsules) {
    const prev = byId.get(inc.capsule_id);
    const merged: MasonRigTelemetryCapsule = {
      ...inc,
      is_pinned: prev ? prev.is_pinned : Boolean(inc.is_pinned),
      mason_resolution_note:
        inc.mason_resolution_note || prev?.mason_resolution_note || "",
      fixed_in_version: inc.fixed_in_version || prev?.fixed_in_version || "",
      raw_log_text: inc.raw_log_text ?? prev?.raw_log_text ?? null,
      raw_log_slimmed:
        inc.raw_log_text === null && Boolean(prev?.raw_log_slimmed || inc.raw_log_slimmed),
    };
    merged.byte_size = JSON.stringify(merged).length;
    byId.set(merged.capsule_id, merged);
  }

  const mergedList = Array.from(byId.values()).sort((a, b) =>
    String(b.updated_at || b.created_at).localeCompare(
      String(a.updated_at || a.created_at)
    )
  );
  try {
    localStorage.setItem(
      `${WEB_VAULT_KEY_PREFIX}${wsKey}`,
      JSON.stringify(mergedList)
    );
  } catch {
    // Ignore storage quota errors in web preview
  }
  return loadMasonRigTelemetryVault(wsKey, explicitVaultPath);
}

export async function updateMasonRigPurgeRules({
  workspaceId,
  rules,
  runPurgeNow,
  explicitVaultPath,
}: {
  workspaceId: string;
  rules: MasonTelemetryPurgeRules;
  runPurgeNow?: boolean;
  explicitVaultPath?: string;
}): Promise<{
  capsules: MasonRigTelemetryCapsule[];
  stats: MasonTelemetryVaultStats;
}> {
  const wsKey = String(workspaceId || "global")
    .replace(/[^a-z0-9_-]/gi, "_")
    .toLowerCase();
  const vaultRoot = await resolveVaultRoot(explicitVaultPath);

  if (isDesktop() && vaultRoot) {
    try {
      return await invoke("configure_and_purge_mason_telemetry_rig", {
        vaultPath: vaultRoot,
        workspaceId: wsKey,
        rules,
        runPurgeNow: Boolean(runPurgeNow),
      });
    } catch {
      // Fall through to local fallback
    }
  }

  try {
    localStorage.setItem(
      `${WEB_RULES_KEY_PREFIX}${wsKey}`,
      JSON.stringify(rules)
    );
  } catch {}
  return loadMasonRigTelemetryVault(wsKey, explicitVaultPath);
}

export async function toggleMasonRigCapsulePin({
  workspaceId,
  capsuleId,
  pinned,
  explicitVaultPath,
}: {
  workspaceId: string;
  capsuleId: string;
  pinned: boolean;
  explicitVaultPath?: string;
}): Promise<{
  capsules: MasonRigTelemetryCapsule[];
  stats: MasonTelemetryVaultStats;
}> {
  const wsKey = String(workspaceId || "global")
    .replace(/[^a-z0-9_-]/gi, "_")
    .toLowerCase();
  const vaultRoot = await resolveVaultRoot(explicitVaultPath);

  if (isDesktop() && vaultRoot) {
    try {
      return await invoke("set_mason_telemetry_capsule_pin", {
        vaultPath: vaultRoot,
        workspaceId: wsKey,
        capsuleId,
        pinned,
      });
    } catch {
      // Fall through
    }
  }

  const current = await loadMasonRigTelemetryVault(wsKey, explicitVaultPath);
  const next = current.capsules.map((c) =>
    c.capsule_id === capsuleId ? { ...c, is_pinned: pinned } : c
  );
  try {
    localStorage.setItem(
      `${WEB_VAULT_KEY_PREFIX}${wsKey}`,
      JSON.stringify(next)
    );
  } catch {}
  return loadMasonRigTelemetryVault(wsKey, explicitVaultPath);
}

export interface StageMasonReproEventDetail {
  modId?: string;
  modName?: string;
  dnaHash?: string;
  reproEnvelope?: MasonReproEnvelope | null;
  rawBlueprintJson?: any;
}

export function dispatchStageMasonReproInLab(
  detail: StageMasonReproEventDetail
): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("sanctuary-stage-mason-repro", { detail })
    );
  }
}
