import {
  getExtensionRegex,
  getFileLabel,
  humanizeDisplayTokens,
  isScriptExtension,
  resolveModHighlanderSlot,
  stripPriorityTierPrefix,
} from "../shared";

export const RADAR_CACHE_SCHEMA_VERSION = 9;

export type AgnosticConflictKind =
  | "cycle"
  | "routed_overwrite"
  | "exclusive_slot"
  | "incompatible_rule"
  | "script_collision"
  | "duplicate_variant"
  | "asset_path_override"
  | "archive_member_override"
  | "structured_key_override"
  | "record_override";

export interface NormalizedRadarConflict {
  mod_pair: string;
  canonical_pair_key: string;
  modA: string;
  modB: string;
  mod_a: string;
  mod_b: string;
  severity_rank: number;
  shared_assets: number;
  overlap_ratio: number;
  conflict_type: string;
  conflict_kind: AgnosticConflictKind;
  analyzer_id: string;
  sample_resources: string[];
  resolution_note?: string;
  highlander_slot?: string;
  is_ghost?: boolean;
  is_load_order_soluble: boolean;
}

const JUNK_NOTE_REGEX =
  /^(test|testing|test\s*\d*|todo|tbd|wip|asdf|qwer|none|null|undefined|n\/a|na|placeholder|temp|\[object\s+object\]|\.+|-+)$/i;

export function sanitizeConflictNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (trimmed.length < 4) return "";
  if (JUNK_NOTE_REGEX.test(trimmed)) return "";
  return trimmed;
}

export function parseConflictPairNames(conflict: any): [string, string] {
  if (conflict && typeof conflict === "object") {
    const a = String(conflict.mod_a || conflict.modA || "").trim();
    const b = String(conflict.mod_b || conflict.modB || "").trim();
    if (a && b) return [a, b];
  }
  const rawPair =
    typeof conflict === "string" ? conflict : String(conflict?.mod_pair || "");
  const parts = rawPair
    .split(/\s*(?:⚡|⚔️?|\u2694\uFE0F?|👻|::|\bvs\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return [parts[0] || rawPair.trim(), parts[1] || ""];
}

/**
 * Returns a 100% schema-driven, localized file role label (NEVER hardcoding "PACKAGE" or game formats).
 */
export function resolveAgnosticArtifactTypeLabel(
  rawNameOrMod: any,
  activeGameSchema: any,
  t: (key: string, fallback?: string) => string
): string {
  const rawName =
    typeof rawNameOrMod === "string"
      ? rawNameOrMod
      : String(
          rawNameOrMod?.name ||
            rawNameOrMod?._originalSetName ||
            rawNameOrMod?.path ||
            ""
        );
  if (rawNameOrMod && typeof rawNameOrMod === "object" && rawNameOrMod.isCollection) {
    return t("tab_cc", "Collection");
  }
  if (isScriptExtension(rawName, activeGameSchema)) {
    return t("type_script", "Script");
  }
  const schemaLabel = String(getFileLabel(rawName, activeGameSchema) || "")
    .trim()
    .toUpperCase();
  if (schemaLabel === "SCRIPT") {
    return t("type_script", "Script");
  }
  if (schemaLabel === "ARCHIVE") {
    return t("archive", "Archive");
  }
  if (schemaLabel === "CONFIG") {
    return t("configs", "Config");
  }
  return t("module", "Module");
}

function extractCleanLeafStem(rawName: string, activeGameSchema?: any): string {
  const stripped = stripPriorityTierPrefix(String(rawName || ""), activeGameSchema);
  const leaf = stripped.split(/[\\/]/).pop() || stripped;
  const extRegex = getExtensionRegex(activeGameSchema);
  const withoutSchemaExt = leaf.replace(extRegex, "");
  if (withoutSchemaExt !== leaf) {
    return withoutSchemaExt.trim();
  }
  return leaf
    .replace(/\.(?:[a-z][a-z0-9]{1,11}|7z|ZIP|RAR|PAK|DLL|ASI|ESP|ESM|ESL)$/, "")
    .trim();
}

/**
 * Strips companion twin/module suffixes (`_Scripts`, `_Script`, `_Module`, `_Core`, `_Base`, `_Main`)
 * so multi-file suites (e.g. a data module + companion script archive) coalesce into ONE suite key.
 */
export function normalizeSuiteTitleStem(
  rawName: string,
  activeGameSchema?: any
): string {
  const stem = extractCleanLeafStem(rawName, activeGameSchema);
  return stem
    .toLowerCase()
    .replace(
      /(?:[\s._-]+)(scripts?|modules?|core|base|main|assets?|resources?|plugin|part\s*\d+|pt\s*\d+)$/gi,
      ""
    )
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Exact normalized identity key for matching `logical_conflicts` rows without loose `.includes()` false positives.
 */
export function normalizeExactConflictModKey(
  rawName: string,
  activeGameSchema?: any
): string {
  const stem = extractCleanLeafStem(rawName, activeGameSchema);
  return stem
    .toLowerCase()
    .replace(/(?:[\s._-]+)v?\d+(?:\.\d+){0,3}[a-z]?$/i, "")
    .replace(
      /(?:[\s._-]+)(scripts?|modules?|core|base|main)$/gi,
      ""
    )
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Strips quality, resolution, flavor, copy, and dotted semantic version suffixes (`HQ` vs `NonHQ`,
 * `2K` vs `4K`, `Default` vs `NonDefault`, `v1.1` vs `v1.2`, `2.1.5` vs `2.1.6`, `(1)`).
 * Preserves bare single-integer style numbers (`V1`, `V2`, `V3`) so distinct mesh styles in a set
 * (`Hair No 25 V1 HQ` vs `Hair No 25 V2 HQ`) never falsely collide with each other!
 */
export function normalizeVariantBaseIdentity(
  rawName: string,
  activeGameSchema?: any
): string {
  const stem = extractCleanLeafStem(rawName, activeGameSchema);
  return stem
    .toLowerCase()
    .replace(/\(\s*\d+\s*\)/g, " ")
    .replace(/\bcopy\s*\d*\b/g, " ")
    .replace(
      /(?:^|[\s._\-[\]()])(non[\s._-]*hq|no[\s._-]*hq|hq|uhd|fhd|qhd|hd|sd|1k|2k|4k|8k|512|1024|2048|4096|high[\s._-]*poly|low[\s._-]*poly|non[\s._-]*default|default[\s._-]*replacement|default|standalone|override|merged|unmerged|alt|alternate|remake|redux|lite|full|legacy|edition|ver(?:sion)?[\s._-]*\d+(?:\.\d+)*|v?\d+\.\d+(?:\.\d+){0,2}[a-z]?)(?=$|[\s._\-[\])])/gi,
      " "
    )
    .replace(/[^a-z0-9]+/g, "");
}

export function resolveCanonicalModSuiteKey(
  modObj: any | null | undefined,
  fallbackRawName: string,
  activeGameSchema?: any
): string {
  if (modObj && typeof modObj === "object" && !modObj.isFallback) {
    const famRaw = String(
      modObj.baseFamilyId || modObj.familyId || modObj.dbId || ""
    )
      .split("@")[0]
      .trim();
    if (
      famRaw &&
      famRaw !== "null" &&
      famRaw !== "undefined" &&
      !famRaw.startsWith("local_") &&
      !famRaw.startsWith("virtual_") &&
      !famRaw.startsWith("f_") &&
      !famRaw.startsWith("missing-")
    ) {
      return `fam:${famRaw.toLowerCase()}`;
    }
  }
  const candidateName =
    modObj?.displayName || modObj?.name || modObj?._originalSetName || fallbackRawName;
  const suiteStem =
    normalizeSuiteTitleStem(String(candidateName || fallbackRawName), activeGameSchema) ||
    normalizeSuiteTitleStem(fallbackRawName, activeGameSchema);
  return suiteStem ? `stem:${suiteStem}` : `raw:${String(fallbackRawName || "").toLowerCase().trim()}`;
}

const NON_CODE_ARCHIVE_DOC_REGEX =
  /(?:do_not_unzip|donotunzip|^readme|^license|^changelog|^credits|\.(?:txt|md|rtf|pdf|doc|docx|url|lnk|htm|html|png|jpg|jpeg|gif|webp|bmp|ico|svg|log|bak))$/i;

const EXECUTABLE_ARCHIVE_CODE_REGEX =
  /\.(?:py|pyc|pyo|pyd|dll|so|dylib|asi|lua|js|mjs|cjs|class|wasm)$/i;

export function isNonCodeArchiveDocSample(rawSample: string): boolean {
  const clean = String(rawSample || "")
    .trim()
    .replace(/\\/g, "/")
    .toLowerCase();
  if (!clean) return false;
  const leaf = clean.split("/").pop() || clean;
  return NON_CODE_ARCHIVE_DOC_REGEX.test(leaf);
}

function isSameCreatorModPair(
  rawA: string,
  rawB: string,
  modObjA?: any,
  modObjB?: any,
  activeGameSchema?: any
): boolean {
  const authorA = String(modObjA?.author || modObjA?.creator_name || "")
    .trim()
    .toLowerCase();
  const authorB = String(modObjB?.author || modObjB?.creator_name || "")
    .trim()
    .toLowerCase();
  if (
    authorA.length >= 3 &&
    authorA !== "unknown" &&
    authorA !== "local" &&
    authorA === authorB
  ) {
    return true;
  }

  const stemA = extractCleanLeafStem(rawA, activeGameSchema);
  const stemB = extractCleanLeafStem(rawB, activeGameSchema);
  const leadToken = (stem: string) => {
    const bracketMatch = stem.match(/^\[\s*([a-zA-Z0-9_-]{3,})\s*\]/);
    if (bracketMatch) return bracketMatch[1].toLowerCase().replace(/[^a-z0-9]/g, "");
    const first = stem.split(/[\s._!-]+/).filter(Boolean)[0] || "";
    return first.toLowerCase().replace(/[^a-z0-9]/g, "");
  };

  const leadA = leadToken(stemA);
  const leadB = leadToken(stemB);
  const toksA = stemA.split(/[\s._!-]+/).filter(Boolean);
  const toksB = stemB.split(/[\s._!-]+/).filter(Boolean);
  return leadA.length >= 4 && leadA === leadB && toksA.length >= 2 && toksB.length >= 2;
}

function isSameCreatorSharedFrameworkPair(
  rawA: string,
  rawB: string,
  modObjA?: any,
  modObjB?: any,
  overlapRatio?: number,
  sharedAssets?: number,
  isArchiveMember?: boolean,
  activeGameSchema?: any
): boolean {
  if (!isSameCreatorModPair(rawA, rawB, modObjA, modObjB, activeGameSchema)) {
    return false;
  }
  const ratio = Number(overlapRatio || 0);
  const count = Number(sharedAssets || 0);

  // Distinct standalone script/plugin archives by the SAME creator often bundle 1–2 common creator
  // utility/settings modules inside each ZIP/archive (e.g. `Tmex-AllCheats` vs `Tmex-TOOL` vs `Tmex-BetterExceptions`
  // sharing 1 helper `.pyc` out of 3 files = 33%). As long as each archive retains its own unique primary module(s)
  // (`ratio < 0.75`), they are co-installable sibling mods sharing a creator library!
  if (isArchiveMember) {
    return ratio < 0.75 || count <= 2;
  }

  // Binary / tuning / menu category snippets shared across distinct mods by the same creator
  if (ratio > 0 && ratio < 0.2) return true;
  if (count > 0 && count <= 2 && ratio < 0.35) return true;
  return false;
}

const ADDON_KEYWORD_TOKEN_SET = new Set([
  "addon",
  "addons",
  "submod",
  "submods",
  "module",
  "modules",
  "optional",
  "expansion",
  "expansions",
  "patch",
  "patches",
  "compat",
  "compatibility",
  "integration",
  "integrations",
  "extension",
  "extensions",
  "extra",
  "extras",
  "plugin",
  "plugins",
]);

function extractAddonBaseTokenSequence(
  rawName: string,
  activeGameSchema?: any
): { hasAddonMarker: boolean; baseTokens: string[]; allTokens: string[] } {
  const stem = extractCleanLeafStem(rawName, activeGameSchema)
    .toLowerCase()
    .replace(/add[\s._-]*ons?\b/gi, " addon ")
    .replace(/sub[\s._-]*mods?\b/gi, " submod ");
  const rawTokens = stem
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const markerIdx = rawTokens.findIndex((tok) => ADDON_KEYWORD_TOKEN_SET.has(tok));
  if (markerIdx > 0) {
    return {
      hasAddonMarker: true,
      baseTokens: rawTokens.slice(0, markerIdx),
      allTokens: rawTokens,
    };
  }
  return {
    hasAddonMarker: false,
    baseTokens: rawTokens,
    allTokens: rawTokens,
  };
}

function isParentAndAddonFilenamePair(
  rawA: string,
  rawB: string,
  activeGameSchema?: any
): boolean {
  const parsedA = extractAddonBaseTokenSequence(rawA, activeGameSchema);
  const parsedB = extractAddonBaseTokenSequence(rawB, activeGameSchema);
  if (!parsedA.hasAddonMarker && !parsedB.hasAddonMarker) {
    return false;
  }

  const checkDirection = (
    addonSide: { hasAddonMarker: boolean; baseTokens: string[]; allTokens: string[] },
    targetSide: { hasAddonMarker: boolean; baseTokens: string[]; allTokens: string[] }
  ): boolean => {
    if (!addonSide.hasAddonMarker) return false;
    const prefix = addonSide.baseTokens;
    const target = targetSide.hasAddonMarker ? targetSide.baseTokens : targetSide.allTokens;
    const joinedPrefix = prefix.join("");
    if (joinedPrefix.length < 6 || target.length < prefix.length) return false;

    // Every base token before `Addon`/`Module` must match the target mod's leading tokens
    for (let i = 0; i < prefix.length; i++) {
      if (prefix[i] !== target[i]) return false;
    }

    // Exact match to parent stem (e.g. `Creator Roommates! Addon Feature` vs `Creator Roommates`, or `MySuite Addon X` vs `MySuite`)
    if (prefix.length === target.length) {
      return true;
    }

    // Modular sibling match (e.g. `Creator LiveInBusiness! Addon LotChallenges` vs `Creator LiveInBusiness Bar`):
    // Require either >= 2 prefix tokens (`["creator", "liveinbusiness"]`) or a specific >= 10-char suite root token so a bare creator handle alone never matches unrelated mods!
    return prefix.length >= 2 || joinedPrefix.length >= 10;
  };

  return checkDirection(parsedA, parsedB) || checkDirection(parsedB, parsedA);
}

export function isSameModCompanionTwinPair(
  rawA: string,
  rawB: string,
  modObjA: any | null | undefined,
  modObjB: any | null | undefined,
  activeGameSchema?: any
): boolean {
  // 1. Game-agnostic Parent + Add-On / Sub-Module filename hierarchy (`Roommates! Addon ...` vs `Roommates`, `LiveInBusiness! Addon ...` vs `LiveInBusiness Bar`)
  if (isParentAndAddonFilenamePair(rawA, rawB, activeGameSchema)) {
    return true;
  }

  // Check whether the two files are mutually exclusive variants/versions of the exact same item (e.g. `HQ` vs `NonHQ`, `v1.1` vs `v1.2`)
  const varBaseA = normalizeVariantBaseIdentity(rawA, activeGameSchema);
  const varBaseB = normalizeVariantBaseIdentity(rawB, activeGameSchema);
  const sameLeaf =
    extractCleanLeafStem(rawA, activeGameSchema).toLowerCase() ===
    extractCleanLeafStem(rawB, activeGameSchema).toLowerCase();
  const looksLikeExclusiveVariantClone =
    sameLeaf || (varBaseA.length >= 4 && varBaseA === varBaseB);

  const keyA = resolveCanonicalModSuiteKey(modObjA, rawA, activeGameSchema);
  const keyB = resolveCanonicalModSuiteKey(modObjB, rawB, activeGameSchema);

  if (keyA && keyB && keyA === keyB) {
    // Companion script + data module twin in the same suite (never conflicts with itself)
    const scriptA = isScriptExtension(rawA, activeGameSchema);
    const scriptB = isScriptExtension(rawB, activeGameSchema);
    if (scriptA !== scriptB) {
      return true;
    }

    // Linked siblings in the same Vault family (unless explicitly marked `flavor`/`beta` or identical variant clones)
    if (
      modObjA &&
      modObjB &&
      keyA.startsWith("fam:") &&
      modObjA.name !== modObjB.name &&
      !looksLikeExclusiveVariantClone
    ) {
      const roleA = String(modObjA.relationshipType || "").toLowerCase();
      const roleB = String(modObjB.relationshipType || "").toLowerCase();
      const isExclusiveFlavor =
        roleA === "flavor" ||
        roleB === "flavor" ||
        roleA === "beta" ||
        roleB === "beta";
      if (!isExclusiveFlavor) {
        return true;
      }
    }
  }

  // Dedicated mod suite subfolder: if both files live inside the SAME subfolder whose normalized folder name (>= 6 chars)
  // is embedded in BOTH filenames (e.g. `LiveInBusiness/LiveInBusiness_Bar.mod` & `LiveInBusiness/LiveInBusiness_Cafe.mod`)
  // and they are NOT duplicate/variant clones of the same file, they are modular parts of the same suite!
  if (!looksLikeExclusiveVariantClone) {
    const cleanRelA = stripPriorityTierPrefix(String(rawA || ""), activeGameSchema).replace(/\\/g, "/");
    const cleanRelB = stripPriorityTierPrefix(String(rawB || ""), activeGameSchema).replace(/\\/g, "/");
    const segsA = cleanRelA.split("/").filter(Boolean);
    const segsB = cleanRelB.split("/").filter(Boolean);
    if (segsA.length >= 2 && segsB.length >= 2) {
      const parentDirA = segsA.slice(0, -1).join("/").toLowerCase();
      const parentDirB = segsB.slice(0, -1).join("/").toLowerCase();
      if (parentDirA === parentDirB) {
        const leafFolderNorm = segsA[segsA.length - 2]
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "");
        const stemNormA = extractCleanLeafStem(rawA, activeGameSchema)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "");
        const stemNormB = extractCleanLeafStem(rawB, activeGameSchema)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "");
        // Require the shared folder name to be a multi-part suite folder (not just a single creator handle where stems share nothing else)
        if (
          leafFolderNorm.length >= 6 &&
          stemNormA !== stemNormB &&
          stemNormA.includes(leafFolderNorm) &&
          stemNormB.includes(leafFolderNorm) &&
          segsA[segsA.length - 2].trim().split(/[\s._-]+/).filter(Boolean).length >= 2
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

export function isDuplicateOrVariantPair(
  rawA: string,
  rawB: string,
  conflict?: any,
  modObjA?: any,
  modObjB?: any,
  activeGameSchema?: any
): boolean {
  if (!rawA || !rawB) return false;
  const cType = String(conflict?.conflict_type || "").toLowerCase();
  if (
    cType.includes("exact_content_duplicate") ||
    cType.includes("duplicate_filename")
  ) {
    return true;
  }

  // Companion script + module twins of the same mod are NOT duplicate clones
  if (isSameModCompanionTwinPair(rawA, rawB, modObjA, modObjB, activeGameSchema)) {
    return false;
  }

  const extMatchA = rawA.match(/\.([a-zA-Z0-9]{1,12})$/);
  const extMatchB = rawB.match(/\.([a-zA-Z0-9]{1,12})$/);
  const extA = extMatchA ? extMatchA[1].toLowerCase() : "";
  const extB = extMatchB ? extMatchB[1].toLowerCase() : "";
  if (extA && extB && extA !== extB) {
    return false;
  }

  const varBaseA = normalizeVariantBaseIdentity(rawA, activeGameSchema);
  const varBaseB = normalizeVariantBaseIdentity(rawB, activeGameSchema);
  if (varBaseA.length >= 3 && varBaseA === varBaseB) {
    return true;
  }

  // Explicit mutually exclusive `flavor` / `beta` siblings or multiple versions of the exact same tracked Vault {Mod} ID
  if (modObjA && modObjB) {
    const dbA = String(modObjA.dbId || "")
      .split("@")[0]
      .trim()
      .toLowerCase();
    const dbB = String(modObjB.dbId || "")
      .split("@")[0]
      .trim()
      .toLowerCase();
    if (
      dbA &&
      dbB &&
      !dbA.startsWith("local_") &&
      !dbA.startsWith("virtual_") &&
      !dbA.startsWith("f_") &&
      dbA === dbB
    ) {
      return true;
    }
    const keyA = resolveCanonicalModSuiteKey(modObjA, rawA, activeGameSchema);
    const keyB = resolveCanonicalModSuiteKey(modObjB, rawB, activeGameSchema);
    if (keyA.startsWith("fam:") && keyA === keyB) {
      const roleA = String(modObjA.relationshipType || "").toLowerCase();
      const roleB = String(modObjB.relationshipType || "").toLowerCase();
      if (
        roleA === "flavor" ||
        roleB === "flavor" ||
        roleA === "beta" ||
        roleB === "beta"
      ) {
        return true;
      }
    }
  }

  return false;
}

export function classifyAgnosticConflictKind(
  conflict: any,
  modA: string,
  modB: string,
  modObjA?: any,
  modObjB?: any,
  activeGameSchema?: any
): {
  kind: AgnosticConflictKind;
  severityRank: number;
  isLoadOrderSoluble: boolean;
} {
  if (Number(conflict?.severity_rank) === 5 || conflict?.is_cycle) {
    return { kind: "cycle", severityRank: 5, isLoadOrderSoluble: false };
  }

  if (conflict?.highlander_slot) {
    return {
      kind: "exclusive_slot",
      severityRank: 4,
      isLoadOrderSoluble: false,
    };
  }

  const cType = String(conflict?.conflict_type || "").toLowerCase();
  if (cType.includes("routed_destination_overwrite")) {
    return {
      kind: "routed_overwrite",
      severityRank: 4,
      isLoadOrderSoluble: false,
    };
  }

  if (
    isDuplicateOrVariantPair(
      modA,
      modB,
      conflict,
      modObjA,
      modObjB,
      activeGameSchema
    )
  ) {
    return {
      kind: "duplicate_variant",
      severityRank: 2,
      isLoadOrderSoluble: false,
    };
  }

  if (conflict?.is_ghost) {
    const rank = Number(conflict?.severity_rank) === 4 ? 4 : 3;
    return {
      kind: "incompatible_rule",
      severityRank: rank,
      isLoadOrderSoluble: rank < 4,
    };
  }

  const rawRank = Number(conflict?.severity_rank || 3);
  const bothScripts =
    isScriptExtension(modA, activeGameSchema) &&
    isScriptExtension(modB, activeGameSchema);
  const sharedCount = Number(conflict?.shared_assets || 0);
  const overlapRatio = Number(conflict?.overlap_ratio || 0);
  const isArchiveMember = cType.includes("archive_member");
  const sampleList: string[] = Array.isArray(conflict?.sample_resources)
    ? conflict.sample_resources
    : [];
  const hasExecutableSample =
    sampleList.length === 0
      ? sharedCount >= 2
      : sampleList.some((s) => EXECUTABLE_ARCHIVE_CODE_REGEX.test(String(s || "").trim()));

  // Check shared creator utility/menu frameworks FIRST so co-installable mods by the same creator
  // bundling a common helper script (e.g. `Tmex-AllCheats` + `Tmex-TOOL` + `Tmex-BetterExceptions`)
  // are never falsely accused of being S4 Incompatible!
  const sameCreatorSharedFramework = isSameCreatorSharedFrameworkPair(
    modA,
    modB,
    modObjA,
    modObjB,
    overlapRatio,
    sharedCount,
    isArchiveMember,
    activeGameSchema
  );

  // Only escalate unverified `archive_member` script overlaps to S4 Fatal when one script archive
  // genuinely engulfs/duplicates >= 85% (and >= 2 modules) of another creator's executable codebase.
  const hasRealScriptModuleClash =
    !sameCreatorSharedFramework &&
    bothScripts &&
    isArchiveMember &&
    hasExecutableSample &&
    sharedCount >= 2 &&
    overlapRatio >= 0.85;

  if (rawRank >= 4 || hasRealScriptModuleClash) {
    return {
      kind: "script_collision",
      severityRank: 4,
      isLoadOrderSoluble: false,
    };
  }

  // Demote shared creator utility libraries / menu snippets (or single vendored helper scripts) to S1 (Minor / Safe)
  const effectiveRank =
    sameCreatorSharedFramework || (isArchiveMember && sharedCount <= 1 && overlapRatio < 0.5)
      ? 1
      : rawRank;

  if (cType.includes("virtual_fs_path")) {
    return {
      kind: "asset_path_override",
      severityRank: effectiveRank >= 3 ? 3 : effectiveRank,
      isLoadOrderSoluble: true,
    };
  }
  if (cType.includes("archive_member")) {
    return {
      kind: "archive_member_override",
      severityRank: effectiveRank >= 3 ? 3 : effectiveRank,
      isLoadOrderSoluble: true,
    };
  }
  if (cType.includes("json_xml_key") || cType.includes("selector_path")) {
    return {
      kind: "structured_key_override",
      severityRank: effectiveRank >= 3 ? 3 : effectiveRank,
      isLoadOrderSoluble: true,
    };
  }

  return {
    kind: "record_override",
    severityRank: effectiveRank >= 3 ? 3 : Math.max(1, effectiveRank),
    isLoadOrderSoluble: true,
  };
}

export function formatCleanEvidenceSample(rawSample: string): string {
  const s = String(rawSample || "").trim();
  if (!s) return "";
  // Never dump raw opaque binary hex addresses (`0x272E770C:0x0000000018D90200` or 32-char hex keys) into human UI panels
  if (/^[0-9a-f]{16,64}$/i.test(s)) {
    return "";
  }
  if (/^0x[0-9a-f]+(?::0x[0-9a-f]+)?…*$/i.test(s)) {
    return "";
  }
  if (s.startsWith("sha256:")) {
    const parts = s.split(":");
    return parts.slice(2).join(":") || "";
  }
  if (s.startsWith("rec:")) {
    // e.g. rec:master.esm:WEAP:001234 -> WEAP (master.esm)
    const parts = s.split(":");
    if (parts.length >= 4) {
      return `${parts[2].toUpperCase()} (${parts[1]})`;
    }
  }
  if (/^(pak|bsa|ba2|lspk|rpf7|utoc|rdar|json|xml):/i.test(s)) {
    const idx = s.indexOf(":");
    const inner = s.slice(idx + 1).trim();
    if (/^(?:0x)?[0-9a-f]{16,64}$/i.test(inner)) return "";
    return inner;
  }
  return s;
}

export function describeAgnosticConflictMechanism(
  conflict: any,
  t: (key: string, fallback?: string) => string
): {
  badgeLabel: string;
  explanation: string;
  samples: string[];
} {
  const cleanNote = sanitizeConflictNote(conflict?.resolution_note);
  const rawSamples: string[] = Array.isArray(conflict?.sample_resources)
    ? conflict.sample_resources
    : [];
  const samples = rawSamples
    .map(formatCleanEvidenceSample)
    .filter(Boolean)
    .slice(0, 6);
  const count = Number(conflict?.shared_assets || 0);
  const pct =
    typeof conflict?.overlap_ratio === "number" && conflict.overlap_ratio > 0
      ? `${Math.round(conflict.overlap_ratio * 100)}%`
      : "";
  const kind: AgnosticConflictKind =
    conflict?.conflict_kind ||
    classifyAgnosticConflictKind(
      conflict,
      String(conflict?.modA || conflict?.mod_a || ""),
      String(conflict?.modB || conflict?.mod_b || "")
    ).kind;

  if (kind === "cycle") {
    return {
      badgeLabel: t("conflict_kind_cycle", "Load Rule Loop"),
      explanation:
        cleanNote ||
        t(
          "conflict_explain_cycle",
          "Explicit Load Order rules form a circular loop. Flip or remove one rule to restore a valid load sequence."
        ),
      samples,
    };
  }

  if (kind === "duplicate_variant") {
    const cType = String(conflict?.conflict_type || "").toLowerCase();
    const isExact = cType.includes("exact_content_duplicate");
    return {
      badgeLabel: isExact
        ? t("conflict_kind_exact_dup", "Exact Duplicate")
        : t("conflict_kind_variant", "Duplicate / Variant"),
      explanation:
        cleanNote ||
        (isExact
          ? t(
              "conflict_explain_exact_dup",
              "Identical byte-for-byte duplicate {mod} files exist in two paths. Keep one copy and disable the duplicate."
            )
          : t(
              "conflict_explain_variant",
              "Multiple copies, versions, or mutually exclusive variants of the same {mod} are active. Keep your preferred variant and disable the extra one."
            )),
      samples,
    };
  }

  if (kind === "exclusive_slot") {
    const slotName =
      conflict?.highlander_slot || t("highlander_exclusive_slot", "Exclusive Slot");
    return {
      badgeLabel: t("highlander_exclusive_slot", "Exclusive Slot"),
      explanation:
        cleanNote ||
        t(
          "highlander_slot_conflict_note",
          "Exclusive Slot ({0}): Only one {Mod} from this slot should be active at a time."
        ).replace("{0}", slotName),
      samples,
    };
  }

  if (kind === "routed_overwrite") {
    return {
      badgeLabel: t("conflict_kind_routed", "Target File Overwrite"),
      explanation:
        cleanNote ||
        t(
          "conflict_explain_routed",
          "Both {mods} deploy directly to the same game directory file path. Only one {mod} can occupy this target at a time."
        ),
      samples,
    };
  }

  if (kind === "incompatible_rule") {
    return {
      badgeLabel:
        Number(conflict?.severity_rank) === 4
          ? t("conflict_kind_incompat", "Incompatible {Mods}")
          : t("conflict_kind_rule_overlap", "Feature Overlap"),
      explanation:
        cleanNote ||
        (Number(conflict?.severity_rank) === 4
          ? t(
              "conflict_explain_incompat",
              "Verified incompatibility rule — these {mods} conflict in-game and cannot be enabled together."
            )
          : t(
              "conflict_explain_rule_overlap",
              "Known feature overlap between these {mods}. Set Load Order priority to choose which {mod} wins."
            )),
      samples,
    };
  }

  if (kind === "script_collision") {
    return {
      badgeLabel: t("conflict_kind_script", "Executable / Script Clash"),
      explanation:
        cleanNote ||
        t(
          "conflict_explain_script",
          "Overlapping executable script or native plugin modules detected. Load Order cannot merge code hooks — keep only one {mod} active."
        ),
      samples,
    };
  }

  if (kind === "asset_path_override") {
    return {
      badgeLabel: t("conflict_kind_vfs", "Virtual Asset Path"),
      explanation:
        cleanNote ||
        t(
          "conflict_explain_vfs",
          "Both {mods} replace {0} identical virtual file path(s). Select a Load Order winner so your preferred {mod}'s files load last."
        ).replace("{0}", String(Math.max(1, count))),
      samples,
    };
  }

  if (kind === "archive_member_override") {
    return {
      badgeLabel: t("conflict_kind_archive", "Container Member Overlap"),
      explanation:
        cleanNote ||
        t(
          "conflict_explain_archive",
          "Both {mods} package {0} identical internal archive file path(s). Select a Load Order winner to arbitrate priority."
        ).replace("{0}", String(Math.max(1, count))),
      samples,
    };
  }

  if (kind === "structured_key_override") {
    return {
      badgeLabel: t("conflict_kind_structured", "Data Definition Overlap"),
      explanation:
        cleanNote ||
        t(
          "conflict_explain_structured",
          "Both {mods} modify {0} shared structured data or configuration key(s). Select a Load Order winner to determine which values take priority."
        ).replace("{0}", String(Math.max(1, count))),
      samples,
    };
  }

  return {
    badgeLabel: t("conflict_kind_records", "Shared Data Records"),
    explanation:
      cleanNote ||
      t(
        "conflict_explain_records",
        "Both {mods} modify {0} shared internal data record(s){1}. Select a Load Order winner so your preferred {mod} overrides the rival."
      )
        .replace("{0}", String(Math.max(1, count)))
        .replace("{1}", pct ? ` (${pct})` : ""),
    samples,
  };
}

/**
 * Unified, deterministic post-processor for raw `run_conflict_radar` output + verified `logical_conflicts` + Highlander slots:
 * 1. Filters out companion twin self-collisions (`Module` + `Script` of the same `{Mod}` suite).
 * 2. Matches `logical_conflicts` strictly by exact UUID or exact normalized mod name (ZERO loose `.includes()` false positives, ZERO `"test"` junk notes).
 * 3. Coalesces duplicate reverse pairs (`A vs B` / `B vs A`) and twin-multiplied pairs into ONE canonical suite pair!
 * 4. Separates true `fatal` (S4), `tuning` / `data_override` (S3), `clone` / `duplicate_variant` (S2), and `soft` (S1) deterministically.
 */
export function buildUnifiedRadarBuckets(params: {
  rawConflicts: any[];
  installedMods: string[];
  logicalHits?: any[] | null;
  vaultModList?: any[];
  activeGameSchema?: any;
}): {
  fatal: NormalizedRadarConflict[];
  tuning: NormalizedRadarConflict[];
  clone: NormalizedRadarConflict[];
  soft: NormalizedRadarConflict[];
} {
  const {
    rawConflicts,
    installedMods,
    logicalHits,
    vaultModList = [],
    activeGameSchema,
  } = params;

  // Build fast Vault mod lookup by path, leaf, exact normalized key, and dbId
  const modByLeafLower = new Map<string, any>();
  const modByExactKey = new Map<string, any>();
  const modByDbId = new Map<string, any>();

  const registerMod = (m: any) => {
    if (!m || m.isFallback) return;
    const rawName = String(m.name || m.path || "").trim();
    if (rawName) {
      const stripped = stripPriorityTierPrefix(rawName, activeGameSchema);
      modByLeafLower.set(rawName.toLowerCase().replace(/\\/g, "/"), m);
      modByLeafLower.set(stripped.toLowerCase().replace(/\\/g, "/"), m);
      const leaf = (stripped.split(/[\\/]/).pop() || stripped).toLowerCase();
      if (leaf && !modByLeafLower.has(leaf)) modByLeafLower.set(leaf, m);

      const exactK = normalizeExactConflictModKey(rawName, activeGameSchema);
      if (exactK.length >= 4) {
        const prev = modByExactKey.get(exactK);
        if (
          !prev ||
          (isScriptExtension(String(prev.name || ""), activeGameSchema) &&
            !isScriptExtension(rawName, activeGameSchema))
        ) {
          modByExactKey.set(exactK, m);
        }
      }
    }
    if (m.displayName) {
      const dispK = normalizeExactConflictModKey(String(m.displayName), activeGameSchema);
      if (dispK.length >= 4 && !modByExactKey.has(dispK)) {
        modByExactKey.set(dispK, m);
      }
    }
    if (m.dbId) {
      const dbKey = String(m.dbId).split("@")[0].trim().toLowerCase();
      if (dbKey && dbKey !== "null" && dbKey !== "undefined" && !dbKey.startsWith("local_")) {
        const prev = modByDbId.get(dbKey);
        if (
          !prev ||
          (isScriptExtension(String(prev.name || ""), activeGameSchema) &&
            !isScriptExtension(rawName, activeGameSchema))
        ) {
          modByDbId.set(dbKey, m);
        }
      }
    }
  };

  const virtualParentByFamilyId = new Map<string, any>();
  for (const m of vaultModList) {
    if (!m) continue;
    const pKey = String(m.familyId || m.baseFamilyId || m.dbId || "")
      .split("@")[0]
      .trim()
      .toLowerCase();
    if (
      pKey &&
      pKey !== "null" &&
      pKey !== "undefined" &&
      (m.isVirtual || resolveModHighlanderSlot(m) || (Array.isArray(m.conflicts) && m.conflicts.length > 0))
    ) {
      const existingParent = virtualParentByFamilyId.get(pKey);
      if (!existingParent || m.isVirtual) {
        virtualParentByFamilyId.set(pKey, m);
      }
    }
  }

  const inheritParentSuiteRules = (child: any, parent: any): any => {
    if (!child || !parent || child === parent) return child;
    const childHasSlot = Boolean(resolveModHighlanderSlot(child));
    const parentHasSlot = Boolean(resolveModHighlanderSlot(parent));
    const parentConflicts = Array.isArray(parent.conflicts) ? parent.conflicts : [];
    const childConflicts = Array.isArray(child.conflicts) ? child.conflicts : [];
    if (!parentHasSlot && parentConflicts.length === 0 && !parent.familyId && !parent.dbId) {
      return child;
    }
    return {
      ...child,
      familyId: child.familyId || parent.familyId || parent.dbId,
      baseFamilyId: child.baseFamilyId || parent.baseFamilyId || parent.familyId || parent.dbId,
      dbId: child.dbId || parent.dbId,
      displayName:
        child.displayName ||
        parent.displayName ||
        child.name,
      ...(parentHasSlot && !childHasSlot
        ? {
            highlanderSlotKey:
              parent.highlanderSlotKey || parent.highlander_slot_key,
            highlanderSlotName:
              parent.highlanderSlotName || parent.highlander_slot_name,
            highlanderGroupId:
              parent.highlanderGroupId || parent.highlander_group_id,
            edgeHighlanderGroup: parent.edgeHighlanderGroup,
            atomic_logic: child.atomic_logic || parent.atomic_logic,
            edgeManifest: child.edgeManifest || parent.edgeManifest,
          }
        : {}),
      ...(parentConflicts.length > 0 && childConflicts.length === 0
        ? { conflicts: parentConflicts }
        : {}),
    };
  };

  for (const m of vaultModList) {
    if (!m) continue;
    const famKey = String(m.baseFamilyId || m.familyId || m.dbId || "")
      .split("@")[0]
      .trim()
      .toLowerCase();
    const famParent = famKey ? virtualParentByFamilyId.get(famKey) : null;
    const enrichedMod = famParent ? inheritParentSuiteRules(m, famParent) : m;

    if (Array.isArray(m.flavors)) {
      m.flavors.forEach((fl: any) => {
        registerMod(inheritParentSuiteRules(fl, enrichedMod));
      });
    }
    if (!m.isVirtual) {
      registerMod(enrichedMod);
    }
  }

  const lookupVaultMod = (rawPath: string): any | null => {
    const clean = stripPriorityTierPrefix(String(rawPath || ""), activeGameSchema)
      .toLowerCase()
      .replace(/\\/g, "/");
    if (!clean) return null;
    const leaf = clean.split("/").pop() || clean;
    return (
      modByLeafLower.get(clean) ||
      modByLeafLower.get(leaf) ||
      modByExactKey.get(normalizeExactConflictModKey(rawPath, activeGameSchema)) ||
      null
    );
  };

  const schemaIgnoredHexPrefixes: string[] = [];
  if (Array.isArray(activeGameSchema?.conflict_analyzers)) {
    for (const a of activeGameSchema.conflict_analyzers) {
      if (Array.isArray(a?.ignored_key_prefixes)) {
        for (const pfx of a.ignored_key_prefixes) {
          const clean = String(pfx || "")
            .trim()
            .replace(/^0x/i, "")
            .toLowerCase();
          if (clean) schemaIgnoredHexPrefixes.push(clean);
        }
      }
    }
  }

  const mergedByCanonicalKey = new Map<string, NormalizedRadarConflict>();

  const upsertConflict = (rawEntry: any) => {
    const [rawA, rawB] = parseConflictPairNames(rawEntry);
    if (!rawA || !rawB || rawA.toLowerCase() === rawB.toLowerCase()) return;

    const rawTypeLow = String(rawEntry?.conflict_type || "").toLowerCase();
    // 100% Deterministic Zero-Guesswork Policy:
    // Reject heuristic binary chunk, script archive member, container TOC, and JSON key guesses!
    // Only authoritative rules (`is_ghost`, `logical_rule`, `highlander_exclusive_slot`),
    // exact physical file path overwrites (`routed_destination_overwrite`, `virtual_fs_path`),
    // and true duplicates (`exact_content_duplicate`, `duplicate_filename`, `duplicate_variant`) are accepted.
    const isDeterministicSignal =
      Boolean(rawEntry?.is_ghost) ||
      Boolean(rawEntry?.highlander_slot) ||
      Boolean(rawEntry?.is_cycle) ||
      Number(rawEntry?.severity_rank) === 5 ||
      rawTypeLow.includes("logical_rule") ||
      rawTypeLow.includes("highlander") ||
      rawTypeLow.includes("routed_destination_overwrite") ||
      rawTypeLow.includes("virtual_fs_path") ||
      rawTypeLow.includes("exact_content_duplicate") ||
      rawTypeLow.includes("duplicate_filename") ||
      rawTypeLow.includes("duplicate_variant");

    if (!isDeterministicSignal) {
      return;
    }

    const rawSamplesList: string[] = Array.isArray(rawEntry?.sample_resources)
      ? rawEntry.sample_resources.filter(Boolean).map(String)
      : [];
    const filteredSamples = rawSamplesList;

    const sanitizedEntry =
      filteredSamples.length !== rawSamplesList.length
        ? {
            ...rawEntry,
            sample_resources: filteredSamples,
            shared_assets: Math.max(
              filteredSamples.length,
              Number(rawEntry?.shared_assets || 0) -
                (rawSamplesList.length - filteredSamples.length)
            ),
          }
        : rawEntry;

    const objA = lookupVaultMod(rawA);
    const objB = lookupVaultMod(rawB);

    // 1. Never pit companion twins/modules of the SAME mod suite against each other!
    if (isSameModCompanionTwinPair(rawA, rawB, objA, objB, activeGameSchema)) {
      return;
    }

    const classification = classifyAgnosticConflictKind(
      sanitizedEntry,
      rawA,
      rawB,
      objA,
      objB,
      activeGameSchema
    );

    // For duplicate/variant pairs of the same base mod, pair key must keep the two variant filenames distinct;
    // for inter-mod collisions, coalesce by canonical Suite Key so Module + Script twins never multiply rows!
    let pairKey: string;
    if (
      classification.kind === "duplicate_variant" ||
      classification.kind === "routed_overwrite"
    ) {
      const normFileA = stripPriorityTierPrefix(rawA, activeGameSchema).toLowerCase();
      const normFileB = stripPriorityTierPrefix(rawB, activeGameSchema).toLowerCase();
      if (normFileA === normFileB) return;
      pairKey = `${classification.kind}::${[normFileA, normFileB].sort().join("||")}`;
    } else {
      const suiteA = resolveCanonicalModSuiteKey(objA, rawA, activeGameSchema);
      const suiteB = resolveCanonicalModSuiteKey(objB, rawB, activeGameSchema);
      if (!suiteA || !suiteB || suiteA === suiteB) return;
      pairKey = `suite::${[suiteA, suiteB].sort().join("||")}`;
    }

    // Order modA / modB deterministically (prefer primary data module over script twin as representative display file)
    const [orderedA, orderedB] =
      rawA.toLowerCase() <= rawB.toLowerCase() ? [rawA, rawB] : [rawB, rawA];

    const cleanNote = sanitizeConflictNote(sanitizedEntry?.resolution_note);
    const samples: string[] = Array.isArray(sanitizedEntry?.sample_resources)
      ? sanitizedEntry.sample_resources.filter(Boolean)
      : [];
    const sharedCount = Number(sanitizedEntry?.shared_assets || 0);
    const overlapRatio = Number(sanitizedEntry?.overlap_ratio || 0);

    const existing = mergedByCanonicalKey.get(pairKey);
    if (!existing) {
      const canonicalModPair =
        rawEntry?.mod_pair && !existing
          ? String(rawEntry.mod_pair)
          : `${orderedA} ⚡ ${orderedB}`;
      mergedByCanonicalKey.set(pairKey, {
        mod_pair: canonicalModPair,
        canonical_pair_key: pairKey,
        modA: orderedA,
        modB: orderedB,
        mod_a: orderedA,
        mod_b: orderedB,
        severity_rank: classification.severityRank,
        shared_assets: sharedCount,
        overlap_ratio: overlapRatio,
        conflict_type: String(rawEntry?.conflict_type || classification.kind),
        conflict_kind: classification.kind,
        analyzer_id: String(rawEntry?.analyzer_id || ""),
        sample_resources: samples.slice(0, 10),
        resolution_note: cleanNote || undefined,
        highlander_slot: rawEntry?.highlander_slot || undefined,
        is_ghost: Boolean(rawEntry?.is_ghost),
        is_load_order_soluble: classification.isLoadOrderSoluble,
      });
    } else {
      // Merge twin-file collisions into the existing canonical suite entry!
      if (classification.severityRank > existing.severity_rank) {
        existing.severity_rank = classification.severityRank;
        existing.conflict_kind = classification.kind;
        existing.is_load_order_soluble = classification.isLoadOrderSoluble;
      }
      existing.shared_assets = Math.max(existing.shared_assets, sharedCount);
      existing.overlap_ratio = Math.max(existing.overlap_ratio, overlapRatio);
      if (cleanNote && !existing.resolution_note) {
        existing.resolution_note = cleanNote;
      }
      if (rawEntry?.highlander_slot && !existing.highlander_slot) {
        existing.highlander_slot = rawEntry.highlander_slot;
      }
      for (const s of samples) {
        if (existing.sample_resources.length >= 10) break;
        if (!existing.sample_resources.includes(s)) {
          existing.sample_resources.push(s);
        }
      }
      // Prefer non-script primary module filename for representative display when merging twins
      if (
        isScriptExtension(existing.modA, activeGameSchema) &&
        !isScriptExtension(orderedA, activeGameSchema) &&
        resolveCanonicalModSuiteKey(lookupVaultMod(existing.modA), existing.modA, activeGameSchema) ===
          resolveCanonicalModSuiteKey(lookupVaultMod(orderedA), orderedA, activeGameSchema)
      ) {
        existing.modA = orderedA;
        existing.mod_a = orderedA;
      }
      if (
        isScriptExtension(existing.modB, activeGameSchema) &&
        !isScriptExtension(orderedB, activeGameSchema) &&
        resolveCanonicalModSuiteKey(lookupVaultMod(existing.modB), existing.modB, activeGameSchema) ===
          resolveCanonicalModSuiteKey(lookupVaultMod(orderedB), orderedB, activeGameSchema)
      ) {
        existing.modB = orderedB;
        existing.mod_b = orderedB;
      }
    }
  };

  for (const c of rawConflicts || []) {
    upsertConflict(c);
  }

  // 2. Match `logical_conflicts` strictly by exact UUID (`mod_a_id` / `mod_b_id`) or exact normalized mod name (NEVER `.includes()`)
  if (Array.isArray(logicalHits) && logicalHits.length > 0 && installedMods.length > 0) {
    const installedByExactKey = new Map<string, string>();
    const installedByDbId = new Map<string, string>();

    for (const instPath of installedMods) {
      if (!instPath) continue;
      const exKey = normalizeExactConflictModKey(instPath, activeGameSchema);
      if (exKey.length >= 5) {
        const prev = installedByExactKey.get(exKey);
        if (
          !prev ||
          (isScriptExtension(prev, activeGameSchema) &&
            !isScriptExtension(instPath, activeGameSchema))
        ) {
          installedByExactKey.set(exKey, instPath);
        }
      }
      const vm = lookupVaultMod(instPath);
      if (vm?.dbId) {
        const dbK = String(vm.dbId).split("@")[0].trim().toLowerCase();
        if (dbK && !dbK.startsWith("local_")) {
          const prev = installedByDbId.get(dbK);
          if (
            !prev ||
            (isScriptExtension(prev, activeGameSchema) &&
              !isScriptExtension(instPath, activeGameSchema))
          ) {
            installedByDbId.set(dbK, instPath);
          }
        }
      }
      if (vm?.displayName) {
        const dispK = normalizeExactConflictModKey(String(vm.displayName), activeGameSchema);
        if (dispK.length >= 5 && !installedByExactKey.has(dispK)) {
          installedByExactKey.set(dispK, instPath);
        }
      }
    }

    for (const hit of logicalHits) {
      const idA = hit?.mod_a_id ? String(hit.mod_a_id).trim().toLowerCase() : "";
      const idB = hit?.mod_b_id ? String(hit.mod_b_id).trim().toLowerCase() : "";
      const nameA = String(hit?.mod_a_rel?.name || hit?.mod_a || "").trim();
      const nameB = String(hit?.mod_b_rel?.name || hit?.mod_b || "").trim();
      const rawNoteStr = typeof hit?.resolution_note === "string" ? hit.resolution_note.trim() : "";
      // Skip QA/test rows in `logical_conflicts` whose resolution_note is literally "test", "testing", "todo", etc.
      if (rawNoteStr && JUNK_NOTE_REGEX.test(rawNoteStr)) continue;
      const cleanNote = sanitizeConflictNote(hit?.resolution_note);

      // Ignore unverified free-text rows without valid note or mod IDs
      if (!idA && !idB && !cleanNote) continue;

      const keyA = nameA ? normalizeExactConflictModKey(nameA, activeGameSchema) : "";
      const keyB = nameB ? normalizeExactConflictModKey(nameB, activeGameSchema) : "";

      const actualA =
        (idA ? installedByDbId.get(idA) : undefined) ||
        (keyA.length >= 5 ? installedByExactKey.get(keyA) : undefined);
      const actualB =
        (idB ? installedByDbId.get(idB) : undefined) ||
        (keyB.length >= 5 ? installedByExactKey.get(keyB) : undefined);

      if (actualA && actualB && actualA !== actualB) {
        const sev = Number(hit?.severity_rank) === 4 ? 4 : 3;
        upsertConflict({
          mod_pair: `${actualA} ⚡ ${actualB}`,
          modA: actualA,
          modB: actualB,
          is_ghost: true,
          resolution_note: cleanNote || undefined,
          severity_rank: sev,
          conflict_type: "logical_rule",
        });
      }
    }
  }

  // 3. Highlander Exclusive Slot collisions across installed mods
  if (installedMods.length > 1 && vaultModList.length > 0) {
    const slotBuckets = new Map<
      string,
      { slotName: string; bySuite: Map<string, string> }
    >();
    for (const instPath of installedMods) {
      const vm = lookupVaultMod(instPath);
      if (!vm) continue;
      const slot = resolveModHighlanderSlot(vm);
      if (!slot) continue;
      const suiteK = resolveCanonicalModSuiteKey(vm, instPath, activeGameSchema);
      let bucket = slotBuckets.get(slot.key);
      if (!bucket) {
        bucket = { slotName: slot.name, bySuite: new Map() };
        slotBuckets.set(slot.key, bucket);
      }
      const existing = bucket.bySuite.get(suiteK);
      if (
        !existing ||
        (isScriptExtension(existing, activeGameSchema) &&
          !isScriptExtension(instPath, activeGameSchema))
      ) {
        bucket.bySuite.set(suiteK, instPath);
      }
    }

    slotBuckets.forEach(({ slotName, bySuite }) => {
      const entries = Array.from(bySuite.values());
      if (entries.length < 2) return;
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          upsertConflict({
            mod_pair: `${entries[i]} ⚡ ${entries[j]}`,
            modA: entries[i],
            modB: entries[j],
            severity_rank: 4,
            conflict_type: "highlander_exclusive_slot",
            highlander_slot: slotName,
          });
        }
      }
    });
  }

  // Also include Vault-level per-mod explicit conflicts (`mod.conflicts`) among installed mods so Command Center & Conflict Radar are 100% 1:1!
  if (installedMods.length > 1 && vaultModList.length > 0) {
    const installedByDbId = new Map<string, string>();
    const installedByExactKey = new Map<string, string>();
    for (const instPath of installedMods) {
      const vm = lookupVaultMod(instPath);
      const exK = normalizeExactConflictModKey(instPath, activeGameSchema);
      if (exK.length >= 5 && !installedByExactKey.has(exK)) {
        installedByExactKey.set(exK, instPath);
      }
      if (vm?.dbId) {
        const dbK = String(vm.dbId).split("@")[0].trim().toLowerCase();
        if (dbK && !dbK.startsWith("local_") && !installedByDbId.has(dbK)) {
          installedByDbId.set(dbK, instPath);
        }
      }
      if (vm?.displayName) {
        const dK = normalizeExactConflictModKey(String(vm.displayName), activeGameSchema);
        if (dK.length >= 5 && !installedByExactKey.has(dK)) {
          installedByExactKey.set(dK, instPath);
        }
      }
    }

    for (const instPath of installedMods) {
      const vm = lookupVaultMod(instPath);
      if (!vm || !Array.isArray(vm.conflicts)) continue;
      for (const c of vm.conflicts) {
        const rawLocalNote = String(c?.resolution_note || c?.conflict_note || "").trim();
        if (rawLocalNote && JUNK_NOTE_REGEX.test(rawLocalNote)) continue;
        const enemyId = c?.enemy_id
          ? String(c.enemy_id).split("@")[0].trim().toLowerCase()
          : "";
        const enemyKey = c?.enemy_name
          ? normalizeExactConflictModKey(String(c.enemy_name), activeGameSchema)
          : "";
        const enemyPath =
          (enemyId ? installedByDbId.get(enemyId) : undefined) ||
          (enemyKey.length >= 5 ? installedByExactKey.get(enemyKey) : undefined);
        if (enemyPath && enemyPath !== instPath) {
          upsertConflict({
            mod_pair: `${instPath} ⚡ ${enemyPath}`,
            modA: instPath,
            modB: enemyPath,
            is_ghost: true,
            severity_rank: Number(c?.severity_rank) === 4 ? 4 : 3,
            resolution_note: sanitizeConflictNote(c?.resolution_note || c?.conflict_note) || undefined,
            conflict_type: "logical_rule",
          });
        }
      }
    }
  }

  // 5. Deterministic O(N) Multi-Version & Variant Leftover Pass across `installedMods` (zero binary parsing needed):
  // Catches leftover older versions (`WRO 2.1.5` + `WRO 2.1.6`), browser `(1)` / `Copy` duplicates,
  // explicit same-stem quality variants (`Hair 42 HQ` + `Hair 42 NonHQ`), and duplicate files sharing the same Vault `dbId`.
  if (installedMods.length > 1) {
    const byVariantBucket = new Map<string, string[]>();
    const byTrackedDbId = new Map<string, string[]>();

    for (const instPath of installedMods) {
      if (!instPath) continue;
      // Skip folder-routed hook paths already tracked by `routed_destination_overwrite` / VFS folders
      const normRel = stripPriorityTierPrefix(instPath, activeGameSchema).replace(/\\/g, "/");
      const extMatch = instPath.match(/\.([a-zA-Z0-9]{1,12})$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";
      if (["dll", "asi", "so", "dylib", "exe"].includes(ext) && normRel.includes("/")) {
        continue;
      }
      const varBase = normalizeVariantBaseIdentity(instPath, activeGameSchema);
      if (varBase.length >= 3) {
        const bKey = `${ext}::${varBase}`;
        const list = byVariantBucket.get(bKey) || [];
        list.push(instPath);
        byVariantBucket.set(bKey, list);
      }

      const vm = lookupVaultMod(instPath);
      if (vm?.dbId) {
        const dbK = String(vm.dbId).split("@")[0].trim().toLowerCase();
        if (
          dbK &&
          !dbK.startsWith("local_") &&
          !dbK.startsWith("virtual_") &&
          !dbK.startsWith("f_")
        ) {
          const dKey = `${ext}::db:${dbK}`;
          const list = byTrackedDbId.get(dKey) || [];
          list.push(instPath);
          byTrackedDbId.set(dKey, list);
        }
      }
    }

    const emitDuplicateGroup = (group: string[]) => {
      if (group.length < 2 || group.length > 12) return;
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i];
          const b = group[j];
          if (
            stripPriorityTierPrefix(a, activeGameSchema).toLowerCase() ===
            stripPriorityTierPrefix(b, activeGameSchema).toLowerCase()
          ) {
            continue;
          }
          const objA = lookupVaultMod(a);
          const objB = lookupVaultMod(b);
          if (isSameModCompanionTwinPair(a, b, objA, objB, activeGameSchema)) {
            continue;
          }
          upsertConflict({
            mod_pair: `${a} ⚡ ${b}`,
            modA: a,
            modB: b,
            severity_rank: 2,
            shared_assets: 1,
            overlap_ratio: 1,
            conflict_type: "duplicate_variant",
          });
        }
      }
    };

    byVariantBucket.forEach(emitDuplicateGroup);
    byTrackedDbId.forEach(emitDuplicateGroup);
  }

  const fatal: NormalizedRadarConflict[] = [];
  const tuning: NormalizedRadarConflict[] = [];
  const clone: NormalizedRadarConflict[] = [];
  const soft: NormalizedRadarConflict[] = [];

  for (const item of mergedByCanonicalKey.values()) {
    if (item.conflict_kind === "duplicate_variant") {
      clone.push(item);
    } else if (item.severity_rank >= 4) {
      fatal.push(item);
    } else if (item.severity_rank === 3) {
      tuning.push(item);
    } else {
      soft.push(item);
    }
  }

  const sortBucket = (arr: NormalizedRadarConflict[]) =>
    arr.sort(
      (a, b) =>
        b.severity_rank - a.severity_rank ||
        b.shared_assets - a.shared_assets ||
        a.modA.localeCompare(b.modA)
    );

  sortBucket(fatal);
  sortBucket(tuning);
  sortBucket(clone);
  sortBucket(soft);

  return { fatal, tuning, clone, soft };
}

export function formatReadableModCardName(
  rawPath: string,
  activeGameSchema?: any
): string {
  const leaf = extractCleanLeafStem(rawPath, activeGameSchema);
  return humanizeDisplayTokens(leaf || rawPath);
}

/**
 * Extracts a clean relative parent folder label (e.g. `Builds / GreasyGoods`) so two duplicate copies
 * sharing the exact same filename in different folders are clearly distinguishable on cards & drawers.
 * Suppresses auto-wrapped self-named folders (e.g. `Mc_clubs/mc_clubs.ext` where folder stem === file stem).
 */
export function extractConflictFolderDisambiguator(
  rawPath: string,
  activeGameSchema?: any
): string {
  const stripped = stripPriorityTierPrefix(String(rawPath || ""), activeGameSchema)
    .replace(/\\/g, "/")
    .trim();
  const parts = stripped.split("/").filter(Boolean);
  if (parts.length <= 1) return "";
  const fileLeafStemNorm = extractCleanLeafStem(parts[parts.length - 1], activeGameSchema)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  const folderParts = parts.slice(0, -1).filter((seg) => {
    const segNorm = seg.toLowerCase().replace(/[^a-z0-9]+/g, "");
    return !fileLeafStemNorm || segNorm !== fileLeafStemNorm;
  });
  if (folderParts.length === 0) return "";
  return folderParts.join(" / ");
}
