import { cleanSearchName } from "../shared";
import { getCleanModBaseName } from "./logScrubber";
import type { MasonReproEnvelope, MasonReproModRef } from "./masonTelemetryClient";
import type { UnifiedMasonTelemetryItem } from "../side-panels/MasonTelemetrySidePanels";

export type MasonReportBucket = "new_pending" | "resolved" | "closed";

export interface MasonTicketMatchContext {
  masonIds: string[];
  masonNames: string[];
  ownedModIds: Set<string>;
  ownedModCleanNames: Map<string, { id: string; name: string }>;
  knownForeignModIds?: Set<string>;
  authorSelfIds?: string[];
}

export interface MasonTicketMatchResult {
  matched: boolean;
  resolvedModId: string;
  resolvedModName: string;
  isUnlinkedMod: boolean;
}

export interface ExtractedReporterBlueprintEntry {
  name: string;
  hash?: string;
  mod_id?: string;
  version_label?: string;
  url?: string;
  author?: string;
}

export interface ExtractedReporterBlueprint {
  source: "attached_blueprint" | "telemetry_log_block" | "repro_envelope";
  name: string;
  gameVersion: string;
  entries: ExtractedReporterBlueprintEntry[];
  rawBlueprint?: Record<string, any> | null;
}

export interface PreparedGroundhogReproImport {
  readySet: Record<string, any>;
  missingMods: Array<{
    name: string;
    hash?: string;
    mod_id?: string;
    version_label?: string;
    url?: string;
    author?: string;
  }>;
  matchedCount: number;
  totalCount: number;
}

const NON_MOD_BUG_TICKET_TOKENS = [
  "bug_os",
  "os_bug",
  "dmca",
  "compliance",
  "appeal",
  "partner",
  "keeper",
  "spoke_application",
  "verification",
  "feedback_platform",
];

export function normalizeMasonModCompareKey(raw: unknown): string {
  return getCleanModBaseName(String(raw || ""))
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .toLowerCase();
}

export function buildOwnedModCleanNameLookup(
  mods: Array<{ id: string; name: string }>
): Map<string, { id: string; name: string }> {
  const map = new Map<string, { id: string; name: string }>();
  for (const m of mods || []) {
    const id = String(m?.id || "").trim();
    const name = String(m?.name || "").trim();
    if (!id || !name) continue;
    const fullKey = normalizeMasonModCompareKey(name);
    if (fullKey) {
      map.set(fullKey, { id, name });
    }
    // Also index without leading [Tag] / (Tag) prefix so tag edits still match tickets
    const stripped = name.replace(/^\s*(?:[\[(][^\]\)]+[\])]\s*)+/, "").trim();
    if (stripped && stripped !== name) {
      const strippedKey = normalizeMasonModCompareKey(stripped);
      if (strippedKey && !map.has(strippedKey)) {
        map.set(strippedKey, { id, name });
      }
    }
  }
  return map;
}

export function classifyMasonReportBucket(statusRaw: unknown): MasonReportBucket {
  const st = String(statusRaw || "").trim().toLowerCase();
  if (
    st === "resolved" ||
    st === "fixed" ||
    st === "patched" ||
    st === "verified_fix" ||
    st === "cleared" ||
    st === "restored"
  ) {
    return "resolved";
  }
  if (
    st === "closed" ||
    st === "rejected" ||
    st === "dismissed" ||
    st === "wontfix" ||
    st === "duplicate" ||
    st === "archived" ||
    st === "invalid" ||
    st === "upheld" ||
    st === "expired"
  ) {
    return "closed";
  }
  return "new_pending";
}

export function classifyMasonDmcaBucket(
  relayStatusRaw: unknown,
  isActive: boolean
): MasonReportBucket {
  if (isActive) return "new_pending";
  const st = String(relayStatusRaw || "").trim().toUpperCase();
  if (
    st.includes("RESTORED") ||
    st.includes("WITHDRAWN") ||
    st.includes("CLEARED") ||
    st.includes("DISMISSED") ||
    st === "RESOLVED"
  ) {
    return "resolved";
  }
  return "closed";
}

export function classifyMasonComplianceFlagBucket(
  flag: {
    compliance_tier?: number | null;
    is_pending_review?: boolean | null;
    status?: string | null;
    appeal?: { is_open?: boolean; outcome?: string | null } | null;
  },
  isActive: boolean
): MasonReportBucket {
  if (isActive) return "new_pending";
  const outcome = String(flag?.appeal?.outcome || "").trim().toUpperCase();
  if (
    outcome === "CLEARED" ||
    outcome === "ADJUSTED" ||
    (Number(flag?.compliance_tier ?? -1) === 0 && !flag?.is_pending_review)
  ) {
    return "resolved";
  }
  return "closed";
}

export function isModSupportOrBugTicketRow(tk: any): boolean {
  if (!tk || typeof tk !== "object") return false;
  const typeStr = String(tk.ticket_type || tk.category || "").trim().toLowerCase();
  if (!typeStr) {
    return Boolean(
      tk.target_mod_id ||
        tk.metadata?.target_mod_id ||
        tk.metadata?.target_mod_name ||
        tk.metadata?.repro_envelope
    );
  }
  for (const blocked of NON_MOD_BUG_TICKET_TOKENS) {
    if (typeStr.includes(blocked)) return false;
  }
  return (
    typeStr.includes("bug") ||
    typeStr.includes("artifact") ||
    typeStr.includes("mod") ||
    Boolean(tk.target_mod_id || tk.metadata?.target_mod_id || tk.metadata?.target_mod_name)
  );
}

/**
 * Matches a Zero-PII support/bug ticket to a Mason across:
 * - Cloud `mason.id`, pairwise blinded Spoke `mason.profile_id`, and auth session user ID
 * - All `{Mods}` owned by the Mason across ALL compliance tiers (including flagged Tier 1–4 `{mods}`)
 * - `target_mason_id` / `mason_id` / `target_mason` / `mason_supporter_id` / `target_mason_name`
 * - Clean `target_mod_name` matching when a `{Mod}` UUID was recreated or unlinked
 * - Self-authored `{Mod}` bug test tickets whose target `{Mod}` was later unlinked or deleted
 */
export function matchMasonBugTicket(
  tk: any,
  ctx: MasonTicketMatchContext,
  unlinkedFallbackLabel = "Unlinked Artifact"
): MasonTicketMatchResult {
  const empty: MasonTicketMatchResult = {
    matched: false,
    resolvedModId: "",
    resolvedModName: "",
    isUnlinkedMod: false,
  };
  if (!isModSupportOrBugTicketRow(tk)) return empty;

  const meta = tk.metadata && typeof tk.metadata === "object" ? tk.metadata : {};
  const rawTargetModId = String(
    tk.target_mod_id || meta.target_mod_id || meta.mod_id || ""
  ).trim();
  const rawTargetModName = String(
    tk.target_mod_name ||
      meta.target_mod_name ||
      meta.mod_name ||
      meta.repro_envelope?.target_mod?.name ||
      ""
  ).trim();

  const masonIdSet = new Set(
    (ctx.masonIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  const masonNameSet = new Set(
    (ctx.masonNames || [])
      .map((n) => String(n || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const selfAuthorSet = new Set(
    (ctx.authorSelfIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );

  const candidateTicketMasonIds = [
    meta.target_mason_id,
    meta.mason_id,
    meta.target_mason,
    meta.mason_supporter_id,
    meta.target_user_id,
    tk.target_mason_id,
    tk.mason_id,
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  const candidateTicketMasonNames = [
    meta.target_mason_name,
    meta.mason_supporter_name,
    meta.mason_name,
    meta.target_author,
  ]
    .map((v) => String(v || "").trim().toLowerCase())
    .filter(Boolean);

  const matchedByModId = Boolean(rawTargetModId && ctx.ownedModIds.has(rawTargetModId));
  const matchedByMasonId = candidateTicketMasonIds.some((id) => masonIdSet.has(id));
  const matchedByMasonName = candidateTicketMasonNames.some((n) => masonNameSet.has(n));

  const cleanTargetKey = normalizeMasonModCompareKey(rawTargetModName);
  const strippedTargetRaw = rawTargetModName
    .replace(/^\s*(?:[\[(][^\]\)]+[\])]\s*)+/, "")
    .trim();
  const strippedTargetKey = strippedTargetRaw
    ? normalizeMasonModCompareKey(strippedTargetRaw)
    : "";
  const matchedOwnedByName =
    (cleanTargetKey && ctx.ownedModCleanNames.get(cleanTargetKey)) ||
    (strippedTargetKey && ctx.ownedModCleanNames.get(strippedTargetKey)) ||
    null;

  const isKnownForeignMod = Boolean(
    rawTargetModId &&
      !matchedByModId &&
      ctx.knownForeignModIds &&
      ctx.knownForeignModIds.has(rawTargetModId)
  );

  const authorId = String(tk.author_id || "").trim();
  const matchedSelfFiledUnlinked =
    Boolean(authorId && selfAuthorSet.has(authorId)) && !isKnownForeignMod;

  if (
    !matchedByModId &&
    !matchedByMasonId &&
    !matchedByMasonName &&
    !matchedOwnedByName &&
    !matchedSelfFiledUnlinked
  ) {
    return empty;
  }

  if (matchedByModId) {
    return {
      matched: true,
      resolvedModId: rawTargetModId,
      resolvedModName: rawTargetModName || unlinkedFallbackLabel,
      isUnlinkedMod: false,
    };
  }

  if (matchedOwnedByName) {
    return {
      matched: true,
      resolvedModId: matchedOwnedByName.id,
      resolvedModName: matchedOwnedByName.name,
      isUnlinkedMod: false,
    };
  }

  // Group by preserved target_mod_name when unlinked so tickets for the same unlinked mod stay grouped
  const syntheticGroupId = cleanTargetKey
    ? `unlinked:${cleanTargetKey}`
    : "__unlinked__";

  return {
    matched: true,
    resolvedModId: syntheticGroupId,
    resolvedModName: rawTargetModName || unlinkedFallbackLabel,
    isUnlinkedMod: true,
  };
}

export function sortReportsNewestToOldest<
  T extends { createdAt?: string; updatedAt?: string }
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ta = Date.parse(String(a.createdAt || a.updatedAt || "")) || 0;
    const tb = Date.parse(String(b.createdAt || b.updatedAt || "")) || 0;
    return tb - ta;
  });
}

function parseAttachedBlueprintFromLogs(rawLogs: unknown): Record<string, any> | null {
  const text = String(rawLogs || "");
  const marker = "--- TELEMETRY: Attached Blueprint ---";
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  const after = text.slice(idx + marker.length).trim();
  const nextMarkerIdx = after.indexOf("\n--- TELEMETRY:");
  const candidate = (nextMarkerIdx >= 0 ? after.slice(0, nextMarkerIdx) : after).trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeBlueprintObjectToEntries(
  bp: Record<string, any>
): ExtractedReporterBlueprintEntry[] {
  const entries: ExtractedReporterBlueprintEntry[] = [];
  const seen = new Set<string>();
  const modHashes: Record<string, string> =
    bp.modHashes && typeof bp.modHashes === "object" ? bp.modHashes : {};
  const modMeta: Record<string, any> =
    bp.modMeta && typeof bp.modMeta === "object" ? bp.modMeta : {};
  const artifactsArr: any[] = Array.isArray(bp.artifacts) ? bp.artifacts : [];
  const artifactByName = new Map<string, any>();
  for (const art of artifactsArr) {
    const n = String(art?.name || art?.file_name || "").trim();
    if (n) artifactByName.set(n.toLowerCase(), art);
  }

  const rawMods = Array.isArray(bp.mods) ? bp.mods : [];
  for (const item of rawMods) {
    const rawName =
      typeof item === "string"
        ? item.trim()
        : String(item?.name || item?.file_name || "").trim();
    if (!rawName) continue;
    const dedupeKey = rawName.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const art = artifactByName.get(dedupeKey);
    const hash = String(
      (typeof item === "object" ? item?.hash || item?.dna_hash : "") ||
        modHashes[rawName] ||
        art?.sha256 ||
        art?.dna_hash ||
        ""
    ).trim();
    const meta = modMeta[rawName] || {};
    entries.push({
      name: rawName,
      ...(hash ? { hash } : {}),
      ...(item?.mod_id || art?.mod_id ? { mod_id: String(item?.mod_id || art?.mod_id) } : {}),
      ...(item?.version_label || art?.version
        ? { version_label: String(item?.version_label || art?.version) }
        : {}),
      ...(item?.url || meta?.url || art?.download_url || art?.source_url
        ? {
            url: String(
              item?.url || meta?.url || art?.download_url || art?.source_url
            ),
          }
        : {}),
      ...(item?.author || meta?.author || art?.author
        ? { author: String(item?.author || meta?.author || art?.author) }
        : {}),
    });
  }

  if (entries.length === 0 && artifactsArr.length > 0) {
    for (const art of artifactsArr) {
      const rawName = String(art?.name || art?.file_name || "").trim();
      if (!rawName) continue;
      const dedupeKey = rawName.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const hash = String(art?.sha256 || art?.dna_hash || art?.hash || "").trim();
      entries.push({
        name: rawName,
        ...(hash ? { hash } : {}),
        ...(art?.mod_id ? { mod_id: String(art.mod_id) } : {}),
        ...(art?.version ? { version_label: String(art.version) } : {}),
        ...(art?.download_url || art?.source_url
          ? { url: String(art.download_url || art.source_url) }
          : {}),
      });
    }
  }

  return entries;
}

function normalizeReproEnvelopeToEntries(
  env: MasonReproEnvelope
): ExtractedReporterBlueprintEntry[] {
  const refs: Array<MasonReproModRef | null | undefined> = [
    env.target_mod,
    ...(Array.isArray(env.dependencies) ? env.dependencies : []),
    env.conflict_target,
    ...(Array.isArray(env.conflict_extras) ? env.conflict_extras : []),
  ];
  const seen = new Set<string>();
  const out: ExtractedReporterBlueprintEntry[] = [];
  for (const ref of refs) {
    if (!ref || !ref.name) continue;
    const key = `${String(ref.dna_hash || "").toLowerCase()}|${String(ref.name).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: String(ref.name).trim(),
      ...(ref.dna_hash ? { hash: String(ref.dna_hash).trim() } : {}),
      ...(ref.mod_id ? { mod_id: String(ref.mod_id).trim() } : {}),
      ...(ref.version_label ? { version_label: String(ref.version_label).trim() } : {}),
    });
  }
  return out;
}

export function extractReporterBlueprintFromReport(
  item: Pick<
    UnifiedMasonTelemetryItem,
    "id" | "modName" | "gameVersion" | "reproEnvelope" | "rawLogText" | "rawRow"
  >,
  rawTicket?: any
): ExtractedReporterBlueprint | null {
  const tk = rawTicket || item.rawRow || {};
  const meta = tk?.metadata && typeof tk.metadata === "object" ? tk.metadata : {};

  // 1. Structured metadata.attached_blueprint
  if (meta.attached_blueprint && typeof meta.attached_blueprint === "object") {
    const entries = normalizeBlueprintObjectToEntries(meta.attached_blueprint);
    if (entries.length > 0) {
      return {
        source: "attached_blueprint",
        name: String(
          meta.attached_blueprint.name || `${item.modName} Repro`
        ).trim(),
        gameVersion: String(
          meta.attached_blueprint.game_version || item.gameVersion || ""
        ).trim(),
        entries,
        rawBlueprint: meta.attached_blueprint,
      };
    }
  }

  // 2. Embedded "--- TELEMETRY: Attached Blueprint ---" block in ticket logs
  const parsedLogBp = parseAttachedBlueprintFromLogs(
    meta.logs || item.rawLogText || ""
  );
  if (parsedLogBp) {
    const entries = normalizeBlueprintObjectToEntries(parsedLogBp);
    if (entries.length > 0) {
      return {
        source: "telemetry_log_block",
        name: String(parsedLogBp.name || `${item.modName} Repro`).trim(),
        gameVersion: String(
          parsedLogBp.game_version || item.gameVersion || ""
        ).trim(),
        entries,
        rawBlueprint: parsedLogBp,
      };
    }
  }

  // 3. Zero-PII Repro Envelope (Ticket or Homestead Lab Report)
  const env: MasonReproEnvelope | null =
    item.reproEnvelope ||
    (meta.repro_envelope && typeof meta.repro_envelope === "object"
      ? meta.repro_envelope
      : null);
  if (env) {
    const entries = normalizeReproEnvelopeToEntries(env);
    if (entries.length > 0) {
      return {
        source: "repro_envelope",
        name: `${item.modName} (${env.signature_hash || String(item.id).slice(0, 6)})`,
        gameVersion: String(env.game_version || item.gameVersion || "").trim(),
        entries,
        rawBlueprint: null,
      };
    }
  }

  return null;
}

/**
 * Resolves a reporter's attached `{Blueprint}` against the Mason's local `{Vault}`,
 * populates Missing `{Mods}` for Sanctuary OS's `<MissingImportsAlert>` hydration flow,
 * and arms `lockSavesToBlueprint: true` so the repro `{Blueprint}` is automatically
 * isolated in its own Groundhog Save Slot.
 */
export function prepareGroundhogReproBlueprintImport({
  extracted,
  reportId,
  modName,
  localMods,
  existingPlaySets,
  activeGameSchema,
  cloneCurrentSave = false,
  blueprintPrefix = "Groundhog Repro",
}: {
  extracted: ExtractedReporterBlueprint;
  reportId: string;
  modName: string;
  localMods: any[];
  existingPlaySets: any[];
  activeGameSchema?: any;
  cloneCurrentSave?: boolean;
  blueprintPrefix?: string;
}): PreparedGroundhogReproImport {
  const byHash = new Map<string, any>();
  const byModId = new Map<string, any>();
  const byLeaf = new Map<string, any>();
  const byClean = new Map<string, any>();

  for (const lm of localMods || []) {
    if (!lm || lm.isVirtual) continue;
    if (lm.hash) byHash.set(String(lm.hash).toLowerCase(), lm);
    if (lm.dbId) byModId.set(String(lm.dbId).toLowerCase(), lm);
    if (lm.id) byModId.set(String(lm.id).toLowerCase(), lm);
    const rawName = String(lm.name || "");
    if (rawName) {
      const leaf = (rawName.split(/[\\/]/).pop() || rawName).toLowerCase();
      byLeaf.set(leaf, lm);
      const clean = cleanSearchName(rawName, activeGameSchema).toLowerCase();
      if (clean) byClean.set(clean, lm);
    }
  }

  const availableMods: string[] = [];
  const availableSeen = new Set<string>();
  const nextModHashes: Record<string, string> = {};
  const nextModMeta: Record<string, any> = {};
  const lockArtifacts: any[] = [];
  const missingMods: PreparedGroundhogReproImport["missingMods"] = [];

  for (const entry of extracted.entries) {
    const hashLower = entry.hash ? entry.hash.toLowerCase() : "";
    const idLower = entry.mod_id ? entry.mod_id.toLowerCase() : "";
    const leafLower = (entry.name.split(/[\\/]/).pop() || entry.name).toLowerCase();
    const cleanLower = cleanSearchName(entry.name, activeGameSchema).toLowerCase();

    const matchedLocal =
      (hashLower && byHash.get(hashLower)) ||
      (idLower && byModId.get(idLower)) ||
      byLeaf.get(leafLower) ||
      (cleanLower ? byClean.get(cleanLower) : null) ||
      null;

    if (matchedLocal) {
      const localName = String(matchedLocal.name);
      if (!availableSeen.has(localName.toLowerCase())) {
        availableSeen.add(localName.toLowerCase());
        availableMods.push(localName);
      }
      if (matchedLocal.hash) {
        nextModHashes[localName] = String(matchedLocal.hash);
      }
      if (entry.url || entry.author) {
        nextModMeta[localName] = {
          ...(entry.url ? { url: entry.url } : {}),
          ...(entry.author ? { author: entry.author } : {}),
        };
      }
    } else {
      missingMods.push({
        name: entry.name,
        ...(entry.hash ? { hash: entry.hash } : {}),
        ...(entry.mod_id ? { mod_id: entry.mod_id } : {}),
        ...(entry.version_label ? { version_label: entry.version_label } : {}),
        ...(entry.url ? { url: entry.url } : {}),
        ...(entry.author ? { author: entry.author } : {}),
      });
      if (entry.hash) {
        nextModHashes[entry.name] = entry.hash;
      }
      if (entry.url || entry.author) {
        nextModMeta[entry.name] = {
          ...(entry.url ? { url: entry.url } : {}),
          ...(entry.author ? { author: entry.author } : {}),
        };
      }
      lockArtifacts.push({
        name: entry.name,
        ...(entry.hash ? { sha256: entry.hash } : {}),
        ...(entry.mod_id ? { mod_id: entry.mod_id } : {}),
        ...(entry.version_label ? { version: entry.version_label } : {}),
        ...(entry.url ? { download_url: entry.url, source_url: entry.url } : {}),
        ...(entry.author ? { author: entry.author } : {}),
      });
    }
  }

  const shortRef = String(reportId || "").replace(/^#/, "").slice(0, 6);
  const baseName = `${blueprintPrefix} • ${getCleanModBaseName(modName)}${
    shortRef ? ` (#${shortRef})` : ""
  }`;
  let finalName = baseName;
  let suffix = 2;
  const existingNames = new Set(
    (existingPlaySets || []).map((s: any) => String(s?.name || "").toLowerCase())
  );
  while (existingNames.has(finalName.toLowerCase())) {
    finalName = `${baseName} (${suffix})`;
    suffix += 1;
  }

  const rawBp = extracted.rawBlueprint || {};
  const readySet: Record<string, any> = {
    name: finalName,
    mods: availableMods,
    modHashes: nextModHashes,
    modMeta: nextModMeta,
    loadRules: Array.isArray(rawBp.loadRules) ? rawBp.loadRules : [],
    modTiers: rawBp.modTiers && typeof rawBp.modTiers === "object" ? rawBp.modTiers : {},
    loadOrder: Array.isArray(rawBp.loadOrder) ? rawBp.loadOrder : [],
    ignoredConflicts: Array.isArray(rawBp.ignoredConflicts) ? rawBp.ignoredConflicts : [],
    ignoredGhosts: [],
    // Mandatory Groundhog Save Slot isolation for bug ticket reproduction
    lockSavesToBlueprint: true,
    cloneSavesOnFirstLock: Boolean(cloneCurrentSave),
    groundhogReproMeta: {
      reportId,
      modName,
      reporterBlueprintName: extracted.name,
      reporterGameVersion: extracted.gameVersion,
      source: extracted.source,
      createdAt: new Date().toISOString(),
    },
    ...(lockArtifacts.length > 0 ? { artifacts: lockArtifacts } : {}),
  };

  return {
    readySet,
    missingMods,
    matchedCount: availableMods.length,
    totalCount: extracted.entries.length,
  };
}
