import {
  supabase,
  supabaseAuth,
  getActiveGameClient,
  findWorkspaceByIdentifier,
  isActiveWorkspaceExternalStandalone,
  isStandaloneOrExternalActive,
  RESOLVED_SANCTUARY_CONFIG,
  isStandaloneFork,
} from "../supabase";
import { useStore } from "../store";

export const AUDIT_DIFF_MARKER = "\n---AUDIT_DIFF---\n";

export type AuditViewerScope = "public" | "oversight" | "wayfinder" | "keepers";

export const PUBLIC_ALLOWED_AUDIT_TABLES = [
  "mods",
  "mod_versions",
  "collections",
  "blueprints",
  "masons",
  "game_versions",
  "dlc_registry",
  "global_network_status",
  "system_broadcasts",
  "sanctuary_schemas",
] as const;

const PRIVATE_KEY_AUDIT_TABLES = new Set([
  "spoke_gateway_tokens",
  "spoke_credentials",
  "api_keys",
]);

const PRIVATE_KEY_AUDIT_PATTERN =
  /gateway\s*token|spk_gw_|minted\s+scoped|revoked\s+all\s+spoke\s+gateway|service_key|secret_key|passkey|webauthn|relink\s+commitment|cryptographic\s+spoke\s+profile\s+relink/i;

const PUBLIC_BLOCKED_AUDIT_PATTERN =
  /support\s*ticket|support\s*category|log\s*source|telemetry\s*source|spokedonationconfig|keeperpipelineconfig|banned\s+user|updated\s+role|heuristic\s+signature|pruned\s+archived\s+audit/i;

export function isKeyOrSecretAuditRow(log: any): boolean {
  if (!log) return false;
  const targetTable = String(log.target_table || "").trim().toLowerCase();
  if (PRIVATE_KEY_AUDIT_TABLES.has(targetTable)) {
    return true;
  }
  const combinedText = `${String(log.action || "")} ${String(log.reason || "")}`;
  return PRIVATE_KEY_AUDIT_PATTERN.test(combinedText);
}

export function isAuditRowVisibleForScope(
  log: any,
  scope: AuditViewerScope
): boolean {
  if (!log) return false;
  if (scope === "keepers") return true;
  if (isCoreOnlyAuditRow(log)) return false;
  if (scope === "wayfinder") return true;
  if (scope === "oversight") return !isKeyOrSecretAuditRow(log);

  // "public"
  if (isKeyOrSecretAuditRow(log)) return false;
  const tbl = String(log.target_table || "").trim().toLowerCase();
  if (!tbl || !(PUBLIC_ALLOWED_AUDIT_TABLES as readonly string[]).includes(tbl)) {
    return false;
  }
  const checkText = `${String(log.action || "")} ${String(log.reason || "")} ${String(log.target_name || "")}`;
  if (PUBLIC_BLOCKED_AUDIT_PATTERN.test(checkText)) {
    return false;
  }
  return true;
}

export const CORE_ONLY_AUDIT_TABLES = new Set([
  "keeper_system_broadcasts",
  "keeper_dispatch_poll_votes",
  "keeper_tickets",
  "keeper_support_categories",
  "keeper_heuristic_signatures",
  "report_act_preservations",
  "system_directives",
  "sanctuary_games",
]);

export interface AuditFieldDiff {
  from?: any;
  to?: any;
}

export type AuditChangesInput =
  | Record<string, AuditFieldDiff | any>
  | Array<{ field: string; from?: any; to?: any }>;

export interface ParsedAuditEdit {
  field: string;
  label: string;
  from?: string;
  to?: string;
  previewFrom?: string;
  previewTo?: string;
  isLong?: boolean;
  isLegacyTruncatedFrom?: boolean;
  isLegacyTruncatedTo?: boolean;
}

export interface InlineDiffSpan {
  text: string;
  changed: boolean;
}

export interface UnifiedAuditDiffLine {
  kind: "same" | "remove" | "add";
  oldLineNo?: number;
  newLineNo?: number;
  text: string;
  spans?: InlineDiffSpan[];
}

export interface SideBySideAuditDiffRow {
  left?: {
    lineNo: number;
    text: string;
    kind: "same" | "remove" | "modify";
    spans?: InlineDiffSpan[];
  };
  right?: {
    lineNo: number;
    text: string;
    kind: "same" | "add" | "modify";
    spans?: InlineDiffSpan[];
  };
}

export interface ComputedAuditBodyDiff {
  unified: UnifiedAuditDiffLine[];
  sideBySide: SideBySideAuditDiffRow[];
  addedLines: number;
  removedLines: number;
  charDelta: number;
}

const DEFAULT_IGNORED_DIFF_KEYS = new Set([
  "id",
  "updated_at",
  "last_updated_at",
  "last_updated_by",
  "created_at",
  "actor_id",
  "author_id",
  "supabase_service_key",
  "spoke_gateway_token",
  "mod_versions",
  "masons",
  "profiles",
  "mods",
]);

const PRIMARY_SUMMARY_KEYS = [
  "name",
  "title",
  "status",
  "category_override",
  "category",
  "sub_type",
  "latest_version",
  "version_label",
  "version",
  "compliance_tier",
  "role",
  "is_active",
  "is_banned",
  "defcon_level",
  "signature",
  "severity",
  "enabled",
  "url",
];

function isEmptyAuditVal(val: any): boolean {
  if (val === undefined || val === null || val === "") return true;
  if (Array.isArray(val) && val.length === 0) return true;
  return false;
}

function areAuditValuesEqual(prevVal: any, nextVal: any): boolean {
  if (prevVal === nextVal) return true;
  if (isEmptyAuditVal(prevVal) && isEmptyAuditVal(nextVal)) return true;
  if (
    typeof nextVal === "boolean" &&
    nextVal === false &&
    (prevVal === null || prevVal === undefined || prevVal === false)
  ) {
    return true;
  }
  const prevStr = JSON.stringify(prevVal ?? null);
  const nextStr = JSON.stringify(nextVal ?? null);
  return prevStr === nextStr;
}

const AUDIT_STORAGE_FIELD_MAX_LEN = 48_000;
const AUDIT_PREVIEW_MAX_LEN = 140;

function truncateAuditVal(val: any, maxLen = AUDIT_STORAGE_FIELD_MAX_LEN): any {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen)}...` : trimmed;
  }
  if (typeof val === "number" || typeof val === "boolean") {
    return val;
  }
  if (Array.isArray(val)) {
    const hasObjectItem = val.some((item) => typeof item === "object" && item !== null);
    const str = hasObjectItem
      ? JSON.stringify(val, null, 2)
      : val.map((item) => String(item)).join(", ");
    return str.length > maxLen ? `${str.slice(0, maxLen)}...` : str;
  }
  if (typeof val === "object") {
    try {
      const str = JSON.stringify(val, null, 2);
      return str.length > maxLen ? `${str.slice(0, maxLen)}...` : str;
    } catch {
      return String(val);
    }
  }
  return String(val);
}

function balanceTruncatedParagraphMarkdown(paragraph: string): string {
  let out = paragraph;
  const fenceCount = (out.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) {
    out = `${out}\n\`\`\``;
    return out;
  }
  const withoutFences = out.replace(/```[\s\S]*?```/g, "");
  const backtickCount = (withoutFences.match(/`/g) || []).length;
  if (backtickCount % 2 === 1) {
    out = /\.\.\.$/.test(out)
      ? out.replace(/\.\.\.$/, "`...")
      : `${out}\``;
  }
  const boldCount = (out.match(/\*\*/g) || []).length;
  if (boldCount % 2 === 1) {
    out = /\.\.\.$/.test(out)
      ? out.replace(/\.\.\.$/, "**...")
      : `${out}**`;
  }
  return out;
}

export function cleanAuditBodyForReader(raw?: string): string {
  if (!raw) return "";
  const stripped = String(raw)
    .replace(/\r\n/g, "\n")
    .replace(/<!--\s*SANCTUARY_DIRECTIVE_BUILDER_JSON[\s\S]*?-->/gi, "")
    .replace(/\[IMG:[^\]]*\]\s*/gi, "")
    .replace(
      /\[(?:AUDIENCE|TARGET_AUDIENCE|CATEGORY|INTERVENTION|DISPATCH_TYPE|POLL_JSON|CITIZEN_TEMPLATE_JSON):[^\]]*\]\s*/gi,
      ""
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!stripped) return "";
  if (
    (stripped.startsWith("{") && stripped.endsWith("}")) ||
    (stripped.startsWith("[") && stripped.endsWith("]"))
  ) {
    return stripped;
  }
  return stripped
    .split(/\n\n/)
    .map(balanceTruncatedParagraphMarkdown)
    .join("\n\n");
}

export function cleanAuditBoilerplateReason(raw?: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (
    /^automated\s+from\s+(?:the\s+)?[\w\s&/()-]+\.?$/i.test(trimmed) ||
    /^system\s+action\.?$/i.test(trimmed) ||
    /^updated\s+via\s+[\w\s&/()-]+\.?$/i.test(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function makeSingleLinePreview(val: string | undefined, maxLen = AUDIT_PREVIEW_MAX_LEN): string | undefined {
  if (val === undefined) return undefined;
  const cleaned = cleanAuditBodyForReader(val);
  const flat = (cleaned || val)
    .replace(/[#*_`>~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > maxLen ? `${flat.slice(0, maxLen)}...` : flat;
}

function detectLegacyTruncatedValue(val: string | undefined): boolean {
  if (!val) return false;
  return val.length >= 220 && val.length <= 226 && val.endsWith("...");
}

function computeWordDiffSpans(
  oldLine: string,
  newLine: string
): { oldSpans: InlineDiffSpan[]; newSpans: InlineDiffSpan[] } {
  const tokOld = oldLine.match(/\S+|\s+/g) || [];
  const tokNew = newLine.match(/\S+|\s+/g) || [];
  if (tokOld.length * tokNew.length > 40_000) {
    return {
      oldSpans: [{ text: oldLine, changed: true }],
      newSpans: [{ text: newLine, changed: true }],
    };
  }
  const m = tokOld.length;
  const n = tokNew.length;
  const dp = new Uint16Array((m + 1) * (n + 1));
  const w = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (tokOld[i] === tokNew[j]) {
        dp[i * w + j] = dp[(i + 1) * w + (j + 1)] + 1;
      } else {
        const a = dp[(i + 1) * w + j];
        const b = dp[i * w + (j + 1)];
        dp[i * w + j] = a >= b ? a : b;
      }
    }
  }
  const pushSpan = (arr: InlineDiffSpan[], text: string, changed: boolean) => {
    if (!text) return;
    const prev = arr[arr.length - 1];
    if (prev && prev.changed === changed) {
      prev.text += text;
    } else {
      arr.push({ text, changed });
    }
  };
  const oldSpans: InlineDiffSpan[] = [];
  const newSpans: InlineDiffSpan[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (tokOld[i] === tokNew[j]) {
      pushSpan(oldSpans, tokOld[i], false);
      pushSpan(newSpans, tokNew[j], false);
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
      pushSpan(oldSpans, tokOld[i], true);
      i++;
    } else {
      pushSpan(newSpans, tokNew[j], true);
      j++;
    }
  }
  while (i < m) {
    pushSpan(oldSpans, tokOld[i++], true);
  }
  while (j < n) {
    pushSpan(newSpans, tokNew[j++], true);
  }
  return { oldSpans, newSpans };
}

export function computeAuditBodyDiff(
  fromText?: string,
  toText?: string
): ComputedAuditBodyDiff {
  const rawOld = String(fromText ?? "").replace(/\r\n/g, "\n");
  const rawNew = String(toText ?? "").replace(/\r\n/g, "\n");
  const oldLines = rawOld ? rawOld.split("\n") : [];
  const newLines = rawNew ? rawNew.split("\n") : [];

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const midOld = oldLines.slice(prefix, oldEnd);
  const midNew = newLines.slice(prefix, newEnd);

  const rawOps: Array<{ kind: "same" | "remove" | "add"; text: string }> = [];
  for (let k = 0; k < prefix; k++) {
    rawOps.push({ kind: "same", text: oldLines[k] });
  }

  const m = midOld.length;
  const n = midNew.length;
  if (m === 0 && n === 0) {
    // identical
  } else if (m * n <= 120_000) {
    const w = n + 1;
    const dp = new Uint16Array((m + 1) * w);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * w + j] = dp[(i + 1) * w + (j + 1)] + 1;
        } else {
          const a = dp[(i + 1) * w + j];
          const b = dp[i * w + (j + 1)];
          dp[i * w + j] = a >= b ? a : b;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        rawOps.push({ kind: "same", text: midOld[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
        rawOps.push({ kind: "remove", text: midOld[i++] });
      } else {
        rawOps.push({ kind: "add", text: midNew[j++] });
      }
    }
    while (i < m) rawOps.push({ kind: "remove", text: midOld[i++] });
    while (j < n) rawOps.push({ kind: "add", text: midNew[j++] });
  } else {
    for (const line of midOld) rawOps.push({ kind: "remove", text: line });
    for (const line of midNew) rawOps.push({ kind: "add", text: line });
  }

  for (let k = oldEnd; k < oldLines.length; k++) {
    rawOps.push({ kind: "same", text: oldLines[k] });
  }

  const unified: UnifiedAuditDiffLine[] = [];
  const sideBySide: SideBySideAuditDiffRow[] = [];
  let oldNo = 1;
  let newNo = 1;
  let addedLines = 0;
  let removedLines = 0;

  let idx = 0;
  while (idx < rawOps.length) {
    const op = rawOps[idx];
    if (op.kind === "same") {
      const oLn = oldNo++;
      const nLn = newNo++;
      unified.push({ kind: "same", oldLineNo: oLn, newLineNo: nLn, text: op.text });
      sideBySide.push({
        left: { lineNo: oLn, text: op.text, kind: "same" },
        right: { lineNo: nLn, text: op.text, kind: "same" },
      });
      idx++;
      continue;
    }

    const removedChunk: string[] = [];
    const addedChunk: string[] = [];
    while (idx < rawOps.length && rawOps[idx].kind !== "same") {
      if (rawOps[idx].kind === "remove") removedChunk.push(rawOps[idx].text);
      else addedChunk.push(rawOps[idx].text);
      idx++;
    }

    removedLines += removedChunk.length;
    addedLines += addedChunk.length;
    const pairCount = Math.max(removedChunk.length, addedChunk.length);
    const removedEntries: UnifiedAuditDiffLine[] = [];
    const addedEntries: UnifiedAuditDiffLine[] = [];

    for (let p = 0; p < pairCount; p++) {
      const rText = p < removedChunk.length ? removedChunk[p] : undefined;
      const aText = p < addedChunk.length ? addedChunk[p] : undefined;
      let oldSpans: InlineDiffSpan[] | undefined;
      let newSpans: InlineDiffSpan[] | undefined;
      if (rText !== undefined && aText !== undefined) {
        const wordDiff = computeWordDiffSpans(rText, aText);
        oldSpans = wordDiff.oldSpans;
        newSpans = wordDiff.newSpans;
      }
      const oLn = rText !== undefined ? oldNo++ : undefined;
      const nLn = aText !== undefined ? newNo++ : undefined;

      if (rText !== undefined && oLn !== undefined) {
        removedEntries.push({
          kind: "remove",
          oldLineNo: oLn,
          text: rText,
          spans: oldSpans,
        });
      }
      if (aText !== undefined && nLn !== undefined) {
        addedEntries.push({
          kind: "add",
          newLineNo: nLn,
          text: aText,
          spans: newSpans,
        });
      }
      sideBySide.push({
        left:
          rText !== undefined && oLn !== undefined
            ? {
                lineNo: oLn,
                text: rText,
                kind: aText !== undefined ? "modify" : "remove",
                spans: oldSpans,
              }
            : undefined,
        right:
          aText !== undefined && nLn !== undefined
            ? {
                lineNo: nLn,
                text: aText,
                kind: rText !== undefined ? "modify" : "add",
                spans: newSpans,
              }
            : undefined,
      });
    }

    unified.push(...removedEntries, ...addedEntries);
  }

  return {
    unified,
    sideBySide,
    addedLines,
    removedLines,
    charDelta: rawNew.length - rawOld.length,
  };
}

export interface ProseDiffParagraph {
  kind: "same" | "remove" | "add" | "modify";
  text?: string;
  spans?: InlineDiffSpan[];
}

export function computeAuditProseDiff(
  fromText?: string,
  toText?: string
): {
  paragraphs: ProseDiffParagraph[];
  addedWords: number;
  removedWords: number;
  charDelta: number;
} {
  const cleanOld = cleanAuditBodyForReader(fromText);
  const cleanNew = cleanAuditBodyForReader(toText);
  const oldParas = cleanOld
    ? cleanOld
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  const newParas = cleanNew
    ? cleanNew
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean)
    : [];

  const countWords = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  let addedWords = 0;
  let removedWords = 0;
  const paragraphs: ProseDiffParagraph[] = [];

  const m = oldParas.length;
  const n = newParas.length;
  const ops: Array<{ kind: "same" | "remove" | "add"; text: string }> = [];

  if (m * n <= 40_000) {
    const w = n + 1;
    const dp = new Uint16Array((m + 1) * w);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldParas[i] === newParas[j]) {
          dp[i * w + j] = dp[(i + 1) * w + (j + 1)] + 1;
        } else {
          const a = dp[(i + 1) * w + j];
          const b = dp[i * w + (j + 1)];
          dp[i * w + j] = a >= b ? a : b;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldParas[i] === newParas[j]) {
        ops.push({ kind: "same", text: oldParas[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
        ops.push({ kind: "remove", text: oldParas[i++] });
      } else {
        ops.push({ kind: "add", text: newParas[j++] });
      }
    }
    while (i < m) ops.push({ kind: "remove", text: oldParas[i++] });
    while (j < n) ops.push({ kind: "add", text: newParas[j++] });
  } else {
    for (const p of oldParas) ops.push({ kind: "remove", text: p });
    for (const p of newParas) ops.push({ kind: "add", text: p });
  }

  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].kind === "same") {
      paragraphs.push({ kind: "same", text: ops[idx].text });
      idx++;
      continue;
    }
    const rem: string[] = [];
    const add: string[] = [];
    while (idx < ops.length && ops[idx].kind !== "same") {
      if (ops[idx].kind === "remove") rem.push(ops[idx].text);
      else add.push(ops[idx].text);
      idx++;
    }
    const pairLen = Math.min(rem.length, add.length);
    for (let p = 0; p < pairLen; p++) {
      const { oldSpans, newSpans } = computeWordDiffSpans(rem[p], add[p]);
      const merged: InlineDiffSpan[] = [];
      let oi = 0;
      let ni = 0;
      while (oi < oldSpans.length || ni < newSpans.length) {
        if (
          oi < oldSpans.length &&
          !oldSpans[oi].changed &&
          ni < newSpans.length &&
          !newSpans[ni].changed
        ) {
          merged.push({ text: newSpans[ni].text, changed: false });
          oi++;
          ni++;
        } else {
          if (oi < oldSpans.length && oldSpans[oi].changed) {
            removedWords += countWords(oldSpans[oi].text);
            merged.push({ text: `\u0000DEL\u0000${oldSpans[oi].text}`, changed: true });
            oi++;
          }
          if (ni < newSpans.length && newSpans[ni].changed) {
            addedWords += countWords(newSpans[ni].text);
            merged.push({ text: `\u0000ADD\u0000${newSpans[ni].text}`, changed: true });
            ni++;
          }
          if (
            oi < oldSpans.length &&
            !oldSpans[oi].changed &&
            (ni >= newSpans.length || newSpans[ni].changed)
          ) {
            merged.push({ text: oldSpans[oi].text, changed: false });
            oi++;
          } else if (
            ni < newSpans.length &&
            !newSpans[ni].changed &&
            (oi >= oldSpans.length || oldSpans[oi].changed)
          ) {
            merged.push({ text: newSpans[ni].text, changed: false });
            ni++;
          }
        }
      }
      paragraphs.push({ kind: "modify", spans: merged });
    }
    for (let p = pairLen; p < rem.length; p++) {
      removedWords += countWords(rem[p]);
      paragraphs.push({ kind: "remove", text: rem[p] });
    }
    for (let p = pairLen; p < add.length; p++) {
      addedWords += countWords(add[p]);
      paragraphs.push({ kind: "add", text: add[p] });
    }
  }

  return {
    paragraphs,
    addedWords,
    removedWords,
    charDelta: cleanNew.length - cleanOld.length,
  };
}

export interface AuditEventVisualMeta {
  icon: string;
  tone: "danger" | "warning" | "success" | "accent";
  textClass: string;
  categoryLabel: string;
}

export function getAuditEventVisualMeta(
  log: any,
  t: (k: string, fb: string) => string
): AuditEventVisualMeta {
  const actionLower = String(log?.action || "").toLowerCase();
  const tableLower = String(log?.target_table || "").trim().toLowerCase();
  const categoryLabel = log?.target_table
    ? formatAuditTableLabel(log.target_table, t)
    : t("system", "System");

  const make = (
    icon: string,
    tone: "danger" | "warning" | "success" | "accent"
  ): AuditEventVisualMeta => ({
    icon,
    tone,
    textClass:
      tone === "danger"
        ? "text-[var(--danger)]"
        : tone === "warning"
          ? "text-[var(--warning)]"
          : tone === "success"
            ? "text-[var(--success)]"
            : "text-[var(--accent)]",
    categoryLabel,
  });

  if (tableLower === "global_network_status" || actionLower.includes("defcon")) {
    if (actionLower.includes("stood down") || actionLower.includes("normal")) {
      return make(t("icon_verified_user", "verified_user"), "success");
    }
    return make(t("icon_crisis_alert", "crisis_alert"), "danger");
  }

  if (
    tableLower === "spoke_gateway_tokens" ||
    tableLower === "spoke_credentials" ||
    tableLower === "api_keys" ||
    actionLower.includes("gateway token") ||
    actionLower.includes("uplink key")
  ) {
    if (actionLower.includes("revoke") || actionLower.includes("purge")) {
      return make(t("icon_key_off", "key_off"), "danger");
    }
    return make(t("icon_vpn_key", "vpn_key"), "warning");
  }

  if (
    tableLower === "malware_reports" ||
    tableLower.includes("heuristic") ||
    actionLower.includes("malware") ||
    actionLower.includes("sever") ||
    actionLower.includes("ban") ||
    actionLower.includes("purge")
  ) {
    if (actionLower.includes("cleared") || actionLower.includes("unban")) {
      return make(t("icon_task_alt", "task_alt"), "success");
    }
    return make(t("icon_gpp_bad", "gpp_bad"), "danger");
  }

  if (
    tableLower === "system_broadcasts" ||
    tableLower === "keeper_system_broadcasts" ||
    actionLower.includes("dispatch") ||
    actionLower.includes("broadcast")
  ) {
    if (actionLower.includes("delete")) {
      return make(t("icon_delete", "delete"), "danger");
    }
    if (actionLower.includes("create") || actionLower.includes("publish")) {
      return make(t("icon_campaign", "campaign"), "success");
    }
    return make(t("icon_satellite_alt", "satellite_alt"), "accent");
  }

  if (
    tableLower === "dmca_compliance_notices" ||
    actionLower.includes("dmca") ||
    actionLower.includes("take it down") ||
    actionLower.includes("counter-notice")
  ) {
    if (
      actionLower.includes("restore") ||
      actionLower.includes("reject") ||
      actionLower.includes("cleared")
    ) {
      return make(t("icon_verified", "verified"), "success");
    }
    return make(t("icon_gavel", "gavel"), "warning");
  }

  if (
    tableLower === "report_act_preservations" ||
    actionLower.includes("report act") ||
    actionLower.includes("2258a") ||
    actionLower.includes("ncmec")
  ) {
    return make(t("icon_policy", "policy"), "danger");
  }

  if (
    tableLower === "spoke_compliance_infractions" ||
    actionLower.includes("infraction")
  ) {
    if (actionLower.includes("resolved") || actionLower.includes("acknowledged")) {
      return make(t("icon_task_alt", "task_alt"), "accent");
    }
    return make(t("icon_report", "report"), "warning");
  }

  if (
    tableLower === "compliance_appeals" ||
    actionLower.includes("compliance appeal")
  ) {
    if (actionLower.includes("approved") || actionLower.includes("cleared")) {
      return make(t("icon_check_circle", "check_circle"), "success");
    }
    return make(t("icon_rate_review", "rate_review"), "accent");
  }

  if (
    tableLower === "system_directives" ||
    actionLower.includes("directive") ||
    actionLower.includes("legal") ||
    actionLower.includes("covenant")
  ) {
    return make(t("icon_menu_book", "menu_book"), "accent");
  }

  if (tableLower === "sanctuary_schemas" || actionLower.includes("schema")) {
    return make(t("icon_data_object", "data_object"), "accent");
  }

  if (
    tableLower === "game_versions" ||
    tableLower === "dlc_registry" ||
    actionLower.includes("game version") ||
    actionLower.includes("dlc")
  ) {
    return make(
      t("icon_sports_esports", "sports_esports"),
      actionLower.includes("delete") ? "danger" : "accent"
    );
  }

  if (
    tableLower === "profiles" ||
    tableLower === "masons" ||
    actionLower.includes("role") ||
    actionLower.includes("identity")
  ) {
    return make(
      t("icon_manage_accounts", "manage_accounts"),
      actionLower.includes("role") ? "warning" : "accent"
    );
  }

  if (tableLower === "blueprints" || actionLower.includes("blueprint")) {
    return make(
      t("icon_architecture", "architecture"),
      actionLower.includes("delete") ? "danger" : "accent"
    );
  }

  if (tableLower.includes("ticket") || actionLower.includes("ticket")) {
    return make(t("icon_confirmation_number", "confirmation_number"), "warning");
  }
  if (tableLower === "scout_suggestions" || actionLower.includes("scout")) {
    return make(
      t("icon_radar", "radar"),
      actionLower.includes("reject") ? "danger" : "success"
    );
  }

  if (
    tableLower === "mods" ||
    tableLower === "mod_versions" ||
    tableLower === "collections" ||
    actionLower.includes("mod") ||
    actionLower.includes("artifact") ||
    actionLower.includes("collection")
  ) {
    if (actionLower.includes("delete") || actionLower.includes("remove")) {
      return make(t("icon_delete", "delete"), "danger");
    }
    if (actionLower.includes("flag")) {
      return make(t("icon_flag", "flag"), "warning");
    }
    if (
      actionLower.includes("verify") ||
      actionLower.includes("approve") ||
      actionLower.includes("create") ||
      actionLower.includes("add")
    ) {
      return make(t("icon_deployed_code", "deployed_code"), "success");
    }
    return make(t("icon_deployed_code", "deployed_code"), "accent");
  }

  if (actionLower.includes("delete") || actionLower.includes("remove")) {
    return make(t("icon_delete", "delete"), "danger");
  }
  if (actionLower.includes("create") || actionLower.includes("add")) {
    return make(t("icon_add_circle", "add_circle"), "success");
  }
  return make(t("icon_tune", "tune"), "accent");
}

const AUDIT_FIELD_LABELS: Record<string, string> = {
  is_pinned: "Pinned",
  is_active: "Active",
  is_banned: "Banned",
  is_comm_banned: "Comms Restricted",
  mason_id: "Creator ID",
  master_author: "Creator",
  category_override: "Category",
  sub_type: "Subcategory",
  compatible_versions: "Game Versions",
  compliance_tier: "Compliance Tier",
  defcon_level: "DEFCON Level",
  status_message: "Status Message",
  target_audience: "Target Audience",
  version_label: "Version",
  latest_version: "Version",
  affected_artifacts: "Affected Items",
  conflict_linked: "Linked Conflict",
  dna_hash: "SHA-256 Hash",
};

const PURE_SNAKE_CASE_RE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

function humanizeSnakeCase(raw: string): string {
  return String(raw || "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function formatAuditFieldLabel(field: string): string {
  const key = String(field || "").trim();
  const mapped = AUDIT_FIELD_LABELS[key.toLowerCase()];
  if (mapped) return mapped;
  return humanizeSnakeCase(key);
}

export function formatAuditTableLabel(
  table: string | null | undefined,
  t?: (k: string, fb: string) => string
): string {
  const clean = String(table || "").trim().toLowerCase();
  if (!clean) return t ? t("system", "System") : "System";
  switch (clean) {
    case "mods":
      return t ? t("term_mods", "{Mods}") : "Mods";
    case "mod_versions":
      return t
        ? `${t("term_mod", "{Mod}")} ${t("versions", "Versions")}`
        : "Mod Versions";
    case "collections":
      return t ? t("tab_cc", "Collections") : "Collections";
    case "blueprints":
      return t ? t("term_blueprints", "{Blueprints}") : "Blueprints";
    case "masons":
      return t ? t("term_masons", "{Masons}") : "Masons";
    case "profiles":
      return t ? t("tab_identities", "Identities") : "Identities";
    case "system_broadcasts":
    case "keeper_system_broadcasts":
      return t ? t("term_dispatches", "{Dispatches}") : "Dispatches";
    case "global_network_status":
      return t
        ? t("audit_table_network_status", "Network Status")
        : "Network Status";
    case "game_versions":
      return t ? t("sa_game_versions", "Game Versions") : "Game Versions";
    case "dlc_registry":
      return t ? t("audit_table_dlc", "DLC Registry") : "DLC Registry";
    case "scout_suggestions":
      return t ? t("audit_table_scout", "Scout Queue") : "Scout Queue";
    case "sanctuary_tickets":
    case "keeper_tickets":
      return t ? t("support_tickets", "Support Tickets") : "Support Tickets";
    case "sanctuary_support_categories":
    case "keeper_support_categories":
      return t
        ? t("audit_table_support_cats", "Support Categories")
        : "Support Categories";
    case "sanctuary_telemetry_sources":
      return t
        ? t("audit_table_log_sources", "Telemetry Sources")
        : "Telemetry Sources";
    case "malware_reports":
      return t
        ? t("malware_manifests", "Malware & Manifests")
        : "Malware & Manifests";
    case "heuristic_signatures":
    case "keeper_heuristic_signatures":
      return t ? t("heuristics_tab", "Heuristics") : "Heuristics";
    case "sanctuary_schemas":
      return t ? t("tab_schemas", "Master Schemas") : "Master Schemas";
    case "sanctuary_games":
      return t
        ? t("keepers_tab_partner_spokes", "Partner Spokes")
        : "Partner Spokes";
    case "spoke_gateway_tokens":
      return t
        ? t("audit_table_gateway_tokens", "Gateway Tokens")
        : "Gateway Tokens";
    case "spoke_node_status":
      return t
        ? t("audit_table_spoke_node", "Spoke Node")
        : "Spoke Node";
    case "dmca_compliance_notices":
      return t
        ? t("dmca_tab_label", "DMCA & Legal")
        : "DMCA & Legal";
    case "spoke_compliance_infractions":
      return t
        ? t("audit_table_infractions", "Compliance Infractions")
        : "Compliance Infractions";
    case "compliance_appeals":
      return t
        ? t("audit_table_compliance_appeals", "Compliance Appeals")
        : "Compliance Appeals";
    case "report_act_preservations":
      return t
        ? t("audit_table_report_act", "REPORT Act Vault")
        : "REPORT Act Vault";
    case "content_flags":
    case "nexus_reports":
    case "blueprint_reports":
      return t
        ? t("audit_table_community_flags", "Community Flags")
        : "Community Flags";
    case "system_directives":
      return t
        ? t("audit_table_directives", "System Directives")
        : "System Directives";
    case "audit_logs":
      return t ? t("audit_logs", "Audit Logs") : "Audit Logs";
    default:
      return humanizeSnakeCase(clean);
  }
}

export function formatAuditTargetLabel(
  raw: string | null | undefined
): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (PURE_SNAKE_CASE_RE.test(clean)) {
    return humanizeSnakeCase(clean);
  }
  return clean;
}

export function formatAuditValueDisplay(val: any): string {
  if (val === undefined || val === null || val === "") return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "object") {
    if (!Array.isArray(val)) {
      const displayProp =
        (typeof val.name === "string" && val.name.trim()) ||
        (typeof val.title === "string" && val.title.trim()) ||
        (typeof val.label === "string" && val.label.trim());
      if (displayProp) return displayProp;
    }
    try {
      return JSON.stringify(val, null, 2);
    } catch {
      return String(val);
    }
  }
  const str = String(val);
  const trimmed = str.trim();
  if (/^(true|false)$/i.test(trimmed)) {
    return trimmed.toLowerCase() === "true" ? "Yes" : "No";
  }
  if (PURE_SNAKE_CASE_RE.test(trimmed)) {
    return humanizeSnakeCase(trimmed);
  }
  return str;
}

/**
 * Computes a clean field-by-field `{ from, to }` diff between `before` and `after` records.
 */
export function computeAuditDiff(
  before?: Record<string, any> | null,
  after?: Record<string, any> | null,
  ignoreKeys: string[] = []
): Record<string, AuditFieldDiff> {
  const ignored = new Set([...DEFAULT_IGNORED_DIFF_KEYS, ...ignoreKeys]);
  const out: Record<string, AuditFieldDiff> = {};

  if (!before && !after) return out;

  if (!before && after) {
    for (const [k, v] of Object.entries(after)) {
      if (ignored.has(k) || k.startsWith("_") || isEmptyAuditVal(v)) continue;
      out[k] = { to: truncateAuditVal(v) };
    }
    return out;
  }

  if (before && !after) {
    for (const [k, v] of Object.entries(before)) {
      if (ignored.has(k) || k.startsWith("_") || isEmptyAuditVal(v)) continue;
      out[k] = { from: truncateAuditVal(v) };
    }
    return out;
  }

  // Both `before` and `after` exist (UPDATE): compare keys present in `after`
  for (const k of Object.keys(after || {})) {
    if (ignored.has(k) || k.startsWith("_")) continue;
    const prevVal = before?.[k];
    const nextVal = after?.[k];
    if (!areAuditValuesEqual(prevVal, nextVal)) {
      out[k] = {
        from: truncateAuditVal(prevVal),
        to: truncateAuditVal(nextVal),
      };
    }
  }

  // Fallback: if no diff keys were detected (e.g. re-saving unchanged values),
  // include up to 4 primary identifying fields so the audit entry always carries field telemetry.
  if (Object.keys(out).length === 0 && after) {
    let added = 0;
    for (const k of PRIMARY_SUMMARY_KEYS) {
      if (ignored.has(k) || !(k in after)) continue;
      const val = after[k];
      if (isEmptyAuditVal(val) && isEmptyAuditVal(before?.[k])) continue;
      out[k] = {
        from: truncateAuditVal(before?.[k] ?? val),
        to: truncateAuditVal(val),
      };
      added++;
      if (added >= 4) break;
    }
  }

  return out;
}

export function normalizeAuditChanges(
  changes?: AuditChangesInput | null
): Record<string, AuditFieldDiff> | null {
  if (!changes) return null;
  const normalized: Record<string, AuditFieldDiff> = {};

  if (Array.isArray(changes)) {
    for (const item of changes) {
      if (!item || !item.field) continue;
      normalized[item.field] = {
        ...(item.from !== undefined ? { from: truncateAuditVal(item.from) } : {}),
        ...(item.to !== undefined ? { to: truncateAuditVal(item.to) } : {}),
      };
    }
  } else if (typeof changes === "object") {
    for (const [key, val] of Object.entries(changes)) {
      if (val === undefined) continue;
      if (
        val !== null &&
        typeof val === "object" &&
        !Array.isArray(val) &&
        ("from" in val || "to" in val)
      ) {
        normalized[key] = {
          ...(val.from !== undefined ? { from: truncateAuditVal(val.from) } : {}),
          ...(val.to !== undefined ? { to: truncateAuditVal(val.to) } : {}),
        };
      } else {
        normalized[key] = { to: truncateAuditVal(val) };
      }
    }
  }

  return Object.keys(normalized).length > 0 ? normalized : null;
}

export function serializeAuditReasonWithDiff(
  reason: string,
  changes?: AuditChangesInput | null
): string {
  const baseReason = (reason || "").split(AUDIT_DIFF_MARKER)[0].trim() || "System Action";
  const normalized = normalizeAuditChanges(changes);
  if (!normalized) return baseReason;
  try {
    return `${baseReason}${AUDIT_DIFF_MARKER}${JSON.stringify(normalized)}`;
  } catch {
    return baseReason;
  }
}

/**
 * Parses an audit log row into a clean reason string and structured field-level edits.
 * Supports:
 * 1. Explicit `log.changes` JSONB column (if present)
 * 2. Embedded `---AUDIT_DIFF---` JSON block in `log.reason`
 * 3. Legacy inline action/reason patterns (e.g. `from X to Y`, `X -> Y`, `Status->verified`)
 */
export function parseAuditLogEntry(log: any): {
  cleanReason: string;
  changes: ParsedAuditEdit[];
  hasChanges: boolean;
} {
  const rawReason = String(log?.reason || "");
  const parts = rawReason.split(AUDIT_DIFF_MARKER);
  const cleanReason = cleanAuditBoilerplateReason(parts[0].trim());
  const editsMap = new Map<string, ParsedAuditEdit>();

  const addEdit = (field: string, fromVal?: any, toVal?: any) => {
    const cleanKey = String(field || "").trim();
    if (!cleanKey) return;
    const keyLower = cleanKey.toLowerCase();
    if (
      keyLower === "mason_id" &&
      String(toVal ?? fromVal ?? "").trim().toLowerCase() === "system"
    ) {
      return;
    }
    const formattedFrom =
      fromVal !== undefined && fromVal !== null ? formatAuditValueDisplay(fromVal) : undefined;
    const formattedTo =
      toVal !== undefined && toVal !== null ? formatAuditValueDisplay(toVal) : undefined;
    if (formattedFrom === "—" && formattedTo === "—") return;
    if (
      formattedFrom !== undefined &&
      formattedTo !== undefined &&
      (formattedFrom.trim() === formattedTo.trim() ||
        (formattedFrom.length <= 48 &&
          formattedFrom.trim().toLowerCase() === formattedTo.trim().toLowerCase()))
    ) {
      return;
    }
    const isLegacyTruncatedFrom = detectLegacyTruncatedValue(formattedFrom);
    const isLegacyTruncatedTo = detectLegacyTruncatedValue(formattedTo);
    const isLong = Boolean(
      (formattedFrom && (formattedFrom.length > 95 || formattedFrom.includes("\n"))) ||
        (formattedTo && (formattedTo.length > 95 || formattedTo.includes("\n"))) ||
        isLegacyTruncatedFrom ||
        isLegacyTruncatedTo
    );
    editsMap.set(cleanKey, {
      field: cleanKey,
      label: formatAuditFieldLabel(cleanKey),
      from: formattedFrom,
      to: formattedTo,
      previewFrom: makeSingleLinePreview(formattedFrom),
      previewTo: makeSingleLinePreview(formattedTo),
      isLong,
      isLegacyTruncatedFrom,
      isLegacyTruncatedTo,
    });
  };

  // 1. Check `log.changes` JSONB column if present
  if (log?.changes && typeof log.changes === "object") {
    const norm = normalizeAuditChanges(log.changes);
    if (norm) {
      for (const [k, v] of Object.entries(norm)) {
        if (DEFAULT_IGNORED_DIFF_KEYS.has(k) || k.startsWith("_")) continue;
        addEdit(k, v.from, v.to);
      }
    }
  }

  // 2. Check embedded diff block in `log.reason`
  if (parts.length > 1 && parts[1]) {
    try {
      const parsedJson = JSON.parse(parts[1].trim());
      const norm = normalizeAuditChanges(parsedJson);
      if (norm) {
        const isDeleteAction = /delete|deprecate|remove|purge/i.test(String(log?.action || ""));
        for (const [k, v] of Object.entries(norm)) {
          if (k === "id" && v.to === undefined && !isDeleteAction) continue;
          if (DEFAULT_IGNORED_DIFF_KEYS.has(k) || k.startsWith("_")) continue;
          addEdit(k, v.from, v.to);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  // 3. Fallback extraction for legacy audit strings so existing logs also display what changed
  if (editsMap.size === 0) {
    const actionStr = String(log?.action || "").trim();
    const actionLower = actionStr.toLowerCase();
    const targetName = String(log?.target_name || "").trim();
    const targetTable = String(log?.target_table || "").trim().toLowerCase();

    // Pattern A: "Changed <field> from <old> to <new>"
    const fromToMatch = actionStr.match(/changed\s+(.+?)\s+from\s+(.+?)\s+to\s+(.+)$/i);
    if (fromToMatch) {
      addEdit(fromToMatch[1], fromToMatch[2], fromToMatch[3]);
    }

    // Pattern B: "Edited <thing> <old> -> <new>"
    const arrowMatch = actionStr.match(/edited\s+(.+?)\s+([^\s]+)\s*->\s*(.+)$/i);
    if (arrowMatch && editsMap.size === 0) {
      addEdit(arrowMatch[1], arrowMatch[2], arrowMatch[3]);
    }

    // Pattern C: "Mass Updated X Artifacts: Status->verified, Tier->2"
    if (actionLower.startsWith("mass updated") && actionStr.includes(":")) {
      const afterColon = actionStr.split(":").slice(1).join(":").trim();
      const pairs = afterColon.split(",").map((s) => s.trim()).filter(Boolean);
      for (const p of pairs) {
        if (p.includes("->")) {
          const [k, v] = p.split("->").map((s) => s.trim());
          addEdit(k, undefined, v);
        } else {
          addEdit("operation", undefined, p);
        }
      }
    }

    // Pattern D: "Updated role to <role>"
    const roleMatch = actionStr.match(/updated\s+role\s+to\s+(.+)$/i);
    if (roleMatch && editsMap.size === 0) {
      addEdit("role", undefined, roleMatch[1]);
    }

    // Pattern E: "Set compliance flag for artifact: <name> to Tier <N>" or "Manually flagged with tier <N>"
    const tierMatch =
      actionStr.match(/to\s+tier\s+(\d+)/i) ||
      actionStr.match(/flagged\s+with\s+tier\s+(\d+)/i);
    if (tierMatch && editsMap.size === 0) {
      addEdit("compliance_tier", undefined, `Tier ${tierMatch[1]}`);
    }

    // Pattern F: DEFCON Alerts ("Triggered Global DEFCON 1 Override" / "Stood Down Global DEFCON Alert")
    if (editsMap.size === 0 && (actionLower.includes("defcon") || targetTable === "global_network_status")) {
      if (actionLower.includes("stood down")) {
        addEdit("defcon_level", "1", "5");
        addEdit("status_message", "GAME PATCH IMMINENT", cleanReason || "System Normal");
      } else {
        addEdit("defcon_level", "5", "1");
        addEdit("status_message", "System Normal", cleanReason || "GAME PATCH IMMINENT");
      }
    }

    // Pattern G: Blueprint Uploads ("Uploaded Blueprint: <name>")
    if (editsMap.size === 0 && (actionLower.startsWith("uploaded blueprint") || targetTable === "blueprints")) {
      const bpName = actionStr.replace(/^uploaded\s+blueprint:\s*/i, "").trim();
      if (bpName) addEdit("name", undefined, bpName);
      if (targetName) addEdit("code", undefined, targetName);
      if (cleanReason.includes(",")) {
        const kvParts = cleanReason.split(",").map((s) => s.trim());
        for (const kv of kvParts) {
          if (kv.includes(":")) {
            const [k, v] = kv.split(":").map((s) => s.trim());
            if (k && v) addEdit(k.toLowerCase(), undefined, v);
          }
        }
      }
    }

    // Pattern H: DNA Verification Scan ("DNA Verification Scan: <hash>")
    if (editsMap.size === 0 && actionLower.startsWith("dna verification scan")) {
      const hash = actionStr.split(":").slice(1).join(":").trim();
      if (hash) addEdit("dna_hash", undefined, hash);
      if (targetName) addEdit("matched_artifact", undefined, targetName);
    }

    // Pattern I: Scout Submissions ("Approved Scout Submission" / "Rejected Scout Submission")
    if (editsMap.size === 0 && (actionLower.includes("scout submission") || targetTable === "scout_suggestions")) {
      const isApproved = actionLower.includes("approved");
      addEdit("status", "pending", isApproved ? "approved" : "rejected");
      if (targetName) addEdit("submission_id", undefined, targetName);
    }

    // Pattern J: Game Versions & DLC ("Added Game Version X" / "Deleted Game Version X" / "Added DLC Pack [ID] Name")
    if (editsMap.size === 0 && (targetTable === "game_versions" || actionLower.includes("game version"))) {
      const ver = actionStr.replace(/^(added|deleted|edited)\s+game\s+version\s*/i, "").trim() || targetName;
      if (actionLower.startsWith("deleted")) {
        addEdit("version", ver, "Deleted");
      } else {
        addEdit("version", undefined, ver);
      }
    }
    if (editsMap.size === 0 && (targetTable === "dlc_registry" || actionLower.includes("dlc pack"))) {
      if (targetName) addEdit("dlc_id", actionLower.startsWith("deleted") ? targetName : undefined, actionLower.startsWith("deleted") ? "Deleted" : targetName);
    }

    // Pattern K: Malware / Purge / Compliance Flags
    if (editsMap.size === 0 && actionLower.startsWith("purged malware artifact")) {
      addEdit("status", "flagged", "purged");
      if (targetName) addEdit("artifact", targetName, "Deleted");
    } else if (editsMap.size === 0 && actionLower.startsWith("cleared malware flag")) {
      addEdit("compliance_tier", "8", "0");
      addEdit("status", "flagged", "verified");
    } else if (editsMap.size === 0 && actionLower.startsWith("confirmed malware flag")) {
      addEdit("compliance_tier", "0", "8");
      addEdit("status", "under_review", "blacklisted");
    } else if (editsMap.size === 0 && actionLower.startsWith("cleared compliance flag")) {
      addEdit("compliance_tier", "1", "0");
      addEdit("status", "flagged", "verified");
    } else if (editsMap.size === 0 && actionLower.startsWith("flagged artifact")) {
      const flaggedName = actionStr.split(":").slice(1).join(":").trim() || targetName;
      if (flaggedName) addEdit("artifact", undefined, flaggedName);
      addEdit("status", undefined, "Flagged for Review");
    }

    // Pattern L: Collections ("Added Mod ID X to Collection", "Removed Mod X from Collection", "Created/Updated/Deleted Collection")
    if (editsMap.size === 0 && targetTable === "collections") {
      const addedModMatch = actionStr.match(/added\s+mod(?:\s+id)?\s+(.+?)\s+to\s+collection/i);
      const removedModMatch = actionStr.match(/removed\s+mod\s+(.+?)\s+from\s+collection/i);
      if (addedModMatch) {
        addEdit("member_mod", undefined, addedModMatch[1]);
      } else if (removedModMatch) {
        addEdit("member_mod", removedModMatch[1], "Removed");
      }
    }
  }

  const changes = Array.from(editsMap.values());
  return {
    cleanReason,
    changes,
    hasChanges: changes.length > 0,
  };
}

/**
 * Identifies whether an audit log row belongs strictly to Keepers Core OS.
 * Non-Keeper Spoke views use this to ensure Core OS logs are never shown outside Keepers Core.
 */
export function isCoreOnlyAuditRow(log: any): boolean {
  if (!log) return false;
  const gameName = String(log.game_name || "").trim().toLowerCase();
  if (gameName === "core os" || gameName === "sanctuary foundry" || gameName === "keepers core") {
    return true;
  }
  const targetTable = String(log.target_table || "").trim().toLowerCase();
  if (CORE_ONLY_AUDIT_TABLES.has(targetTable)) {
    return true;
  }
  const reason = String(log.reason || "").toLowerCase();
  if (reason.includes("automated from the keeper hub") || reason.includes("automated from the keepers core")) {
    return true;
  }
  return false;
}

function isEffectiveKeepersAction(
  target_table: string,
  sourceHub?: string,
  isKeepers?: boolean
): boolean {
  if (isKeepers) return true;
  const cleanHub = String(sourceHub || "").trim().toLowerCase();
  if (cleanHub === "keeper hub" || cleanHub === "keepers core") return true;
  const cleanTable = String(target_table || "").trim().toLowerCase();
  if (CORE_ONLY_AUDIT_TABLES.has(cleanTable)) return true;
  return false;
}

async function writeSpokeAndCoreAuditLog(params: {
  action: string;
  target_table: string;
  target_name: string;
  actor_id: string;
  reason: string;
  isKeepers: boolean;
  changes?: AuditChangesInput;
}) {
  const { action, target_table, target_name, actor_id, reason, isKeepers, changes } = params;
  const serializedReason = serializeAuditReasonWithDiff(reason, changes);

  const spokePayload = {
    action,
    target_table,
    target_name,
    actor_id,
    reason: serializedReason,
  };

  // 1. Keeper edits ONLY write to the Core OS Database (`supabaseAuth`), blocked in Standalone/External Airgap Mode
  if (isKeepers) {
    if (isStandaloneOrExternalActive()) {
      return;
    }
    await supabaseAuth.from("audit_logs").insert({
      ...spokePayload,
      game_name: "Core OS",
    });
    return;
  }

  // 1b. External Standalone Spokes always write strictly to their isolated External Spoke DB
  if (isActiveWorkspaceExternalStandalone()) {
    const extClient = getActiveGameClient();
    if (extClient) {
      await extClient.from("audit_logs").insert(spokePayload);
    }
    return;
  }

  // 2. Spoke edits write directly to the active Partner Spoke Database (via game-gateway proxy or active Spoke client)
  const state = useStore.getState();
  const activeWs = findWorkspaceByIdentifier(
    state.workspaces,
    state.activeWorkspaceId
  );

  const cleanCoreUrl = (RESOLVED_SANCTUARY_CONFIG.supabaseUrl || "")
    .trim()
    .replace(/\/+$/, "");
  const cleanSpokeUrl = (activeWs?.supabase_url || "")
    .trim()
    .replace(/\/+$/, "");
  const isStandaloneSingleDb = Boolean(
    isStandaloneFork || (cleanSpokeUrl && cleanSpokeUrl === cleanCoreUrl)
  );

  if (!isStandaloneSingleDb) {
    let spokeWriteSucceeded = false;
    const spokeClient = getActiveGameClient() || supabase;
    if (spokeClient) {
      const { error: directErr } = await spokeClient
        .from("audit_logs")
        .insert(spokePayload);
      if (!directErr) {
        spokeWriteSucceeded = true;
      }
    }
    if (!spokeWriteSucceeded) {
      await supabase.rpc("secure_upsert_cloud_file", {
        p_token: state.session?.access_token || "",
        p_target: "audit_logs",
        p_payload: spokePayload,
      });
    }
    return;
  }

  // Fallback only in standalone single-database mode
  await supabaseAuth.from("audit_logs").insert({
    ...spokePayload,
    game_name:
      activeWs?.name ||
      state.activeGameSchema?.display_name ||
      "Spoke Workspace",
  });
}

export async function logArchitectAction(
  action: string,
  target_table: string,
  target_name: string,
  customReason?: string,
  sourceHub: string = "Architect Console",
  isKeepers: boolean = false,
  changes?: AuditChangesInput
) {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const effectiveKeepers = isEffectiveKeepersAction(target_table, sourceHub, isKeepers);
    const reason = customReason || `Automated from the ${sourceHub}`;

    await writeSpokeAndCoreAuditLog({
      action,
      target_table,
      target_name,
      actor_id: user.id,
      reason,
      isKeepers: effectiveKeepers,
      changes,
    });
  } catch (err) {
    console.error("Audit log error:", err);
  }
}

export async function logUserAction(
  action: string,
  target_table: string,
  target_name: string,
  reason: string = "User Action",
  isKeepers: boolean = false,
  changes?: AuditChangesInput
) {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const effectiveKeepers = isEffectiveKeepersAction(target_table, undefined, isKeepers);

    await writeSpokeAndCoreAuditLog({
      action,
      target_table,
      target_name,
      actor_id: user.id,
      reason,
      isKeepers: effectiveKeepers,
      changes,
    });
  } catch (err) {
    console.error("Audit log error:", err);
  }
}
