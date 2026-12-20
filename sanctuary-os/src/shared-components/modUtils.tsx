import { useStore } from '../store';
import { supabase } from '../supabase';
import { cleanSearchName } from "./stringUtils";
import { getActiveModCategories } from "../utils/categoryRegistry";
let _cachedExtSchema: any = null;
let _cachedExtRegex: RegExp | null = null;
let _cachedOverridesRaw: string | null = null;
let _cachedOverridesObj: Record<string, any> = {};
const _modListLookupCache = new WeakMap<
  any[],
  { schema: any; byHash: Map<string, any>; byCleanName: Map<string, any> }
>();

function getLocalOverridesMap(): Record<string, any> {
  try {
    const raw = localStorage.getItem("sanctuary_local_overrides") || "{}";
    if (raw === _cachedOverridesRaw) return _cachedOverridesObj;
    const parsed = JSON.parse(raw);
    _cachedOverridesRaw = raw;
    _cachedOverridesObj = parsed && typeof parsed === "object" ? parsed : {};
    return _cachedOverridesObj;
  } catch {
    return {};
  }
}

function findRegistryMod(modHash: string | undefined, modName: string | undefined, activeGameSchema: any): any | undefined {
  const modList = useStore.getState().modList;
  if (!Array.isArray(modList) || modList.length === 0) return undefined;
  let idx = _modListLookupCache.get(modList);
  if (!idx || idx.schema !== activeGameSchema) {
    const byHash = new Map<string, any>();
    const byCleanName = new Map<string, any>();
    for (const m of modList) {
      if (!m) continue;
      if (m.hash && !byHash.has(m.hash)) byHash.set(m.hash, m);
      if (activeGameSchema && m.name) {
        const cn = cleanSearchName(m.name, activeGameSchema);
        if (cn && !byCleanName.has(cn)) byCleanName.set(cn, m);
      }
    }
    idx = { schema: activeGameSchema, byHash, byCleanName };
    _modListLookupCache.set(modList, idx);
  }
  if (modHash) return idx.byHash.get(modHash);
  if (modName) {
    return idx.byCleanName.get(cleanSearchName(modName, activeGameSchema));
  }
  return undefined;
}

export interface ModData {
  name: string;
  physical_path?: string;
  hash: string;
  id?: string;
  status: string;
  status_reason?: string;
  updated_at?: string;
  created_at?: string;
  compatible_versions?: string[];
  color: string;
  displayName?: string;
  author?: string;
  description?: string;
  imageUrl?: string;
  url?: string;
  category?: string;
  family_slug?: string | null;
  type?: string;
  bondedTo?: string | null;
  relationshipType?:
    "twin" | "addon" | "flavor" | "set_item" | "requirement" | "beta" | null;
  requires?: string[];
  isSynced?: boolean;
  conflicts?: string[];
  isVirtual?: boolean;
  flavors?: any[];
  folder_structure?: any[];
  dbId?: string | null;
  isParent?: boolean;
  parentId?: string | null;
  familyId?: string | null;
  version?: string;
  requirements?: string[];
  flavorGroupId?: string | null;
  isFlavorFolder?: boolean;
  flavorGroupName?: string | null;
  highlanderGroupId?: string | null;
  highlanderSlotKey?: string | null;
  highlanderSlotName?: string | null;
  invisibleRivals?: string[];
  setId?: string | null;
  isCollection?: boolean;
  allow_write?: boolean;
  compliance_tier?: number;
  mtime?: number;
  isLocalOverride?: boolean;
}
export const getFileLabel = (filename: string, schema: any): string => {
  if (!filename) return "UNKNOWN";
  if (!schema || !schema.extensions || !schema.extensions.labels) {
    return filename.split(".").pop()?.toUpperCase() || "FILE";
  }
  const ext = Object.keys(schema.extensions.labels).find((e) =>
    filename.toLowerCase().endsWith(e.toLowerCase()),
  );
  return ext
    ? schema.extensions.labels[ext]
    : filename.split(".").pop()?.toUpperCase() || "UNKNOWN";
};
export const getModFallbackUrl = (
  modName: string,
  modHash: string | undefined,
  activeGameSchema: any,
  blueprintMeta?: any,
): string => {
  const localOverrides = getLocalOverridesMap();

  if (modHash && localOverrides[modHash]?.url)
    return localOverrides[modHash].url;
  if (blueprintMeta?.url) return blueprintMeta.url;

  const registryMod = findRegistryMod(modHash, modName, activeGameSchema);
  if (registryMod && registryMod.url)
    return registryMod.url.startsWith("http")
      ? registryMod.url
      : `https://${registryMod.url}`;

  return `https://www.google.com/search?q=${encodeURIComponent(activeGameSchema?.display_name || "Mod")}+${encodeURIComponent(cleanSearchName(modName, activeGameSchema))}`;
};
export const getModFallbackAuthor = (
  modHash: string | undefined,
  blueprintMeta?: any,
  modName?: string,
  activeGameSchema?: any,
): string | null => {
  const localOverrides = getLocalOverridesMap();

  if (modHash && localOverrides[modHash]?.author)
    return localOverrides[modHash].author;
  if (blueprintMeta?.author) return blueprintMeta.author;

  if (modName && activeGameSchema) {
    const registryMod = findRegistryMod(modHash, modName, activeGameSchema);
    if (registryMod && registryMod.author) return registryMod.author;
  }

  return null;
};
export const getExtensionRegex = (schema: any) => {
  const cacheKey = JSON.stringify(schema?.extensions?.supported || []);
  if (_cachedExtSchema === cacheKey && _cachedExtRegex) return _cachedExtRegex;
  const exts = schema?.extensions?.supported || [];
  let regex;
  if (exts.length === 0) {
    regex = /\.[a-z0-9]+$/i;
  } else {
    regex = new RegExp(
      `\\.(${exts.map((e: any) => e.replace(".", "")).join("|")})$`,
      "i",
    );
  }
  _cachedExtSchema = cacheKey;
  _cachedExtRegex = regex;
  return regex;
};
export const isSupportedExtension = (
  filename: string,
  schema: any,
): boolean => {
  if (
    !filename ||
    !schema ||
    !schema.extensions ||
    !schema.extensions.supported
  )
    return false;
  return schema.extensions.supported.some((ext: string) => {
    const clean = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
    return filename.toLowerCase().endsWith(clean);
  });
};

export const isScriptExtension = (filename: string, schema?: any): boolean => {
  if (!filename) return false;
  const low = filename.toLowerCase();
  const effectiveSchema = schema || useStore.getState().activeGameSchema;
  const scripts: string[] = Array.isArray(effectiveSchema?.extensions?.script_extensions)
    ? effectiveSchema.extensions.script_extensions
    : [];
  if (scripts.length > 0) {
    return scripts.some((ext: string) => {
      const clean = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
      return low.endsWith(clean);
    });
  }
  return getFileLabel(filename, effectiveSchema) === "SCRIPT";
};

export const isModBinaryExtension = (filename: string, schema?: any): boolean => {
  if (!filename) return false;
  const low = filename.toLowerCase();
  const effectiveSchema = schema || useStore.getState().activeGameSchema;
  if (effectiveSchema?.extensions?.supported && Array.isArray(effectiveSchema.extensions.supported)) {
    const containers: string[] = Array.isArray(
      effectiveSchema?.extensions?.archive_containers
    )
      ? effectiveSchema.extensions.archive_containers
      : Array.isArray(effectiveSchema?.archive_containers)
        ? effectiveSchema.archive_containers
        : [];
    const configs: string[] = Array.isArray(effectiveSchema?.extensions?.config_extensions)
      ? effectiveSchema.extensions.config_extensions
      : [];
    const ignored: string[] = Array.isArray(effectiveSchema?.extensions?.ignore_unidentified)
      ? effectiveSchema.extensions.ignore_unidentified
      : [];
    const nonBinary = new Set(
      [...containers, ...configs, ...ignored].map((e) =>
        e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`
      )
    );
    return effectiveSchema.extensions.supported.some((ext: string) => {
      const clean = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
      return !nonBinary.has(clean) && low.endsWith(clean);
    });
  }
  return false;
};

interface CompiledConfigRuleSet {
  ignoreExts: string[];
  configExts: string[];
  primaryExt: string;
  routedExts: Set<string>;
  nonConfigLabeledExts: Set<string>;
}

const compiledConfigRuleCache = new WeakMap<object, CompiledConfigRuleSet>();

const normalizeSchemaExt = (ext: any): string => {
  const s = String(ext || "").trim().toLowerCase();
  if (!s) return "";
  return s.startsWith(".") ? s : `.${s}`;
};

function getCompiledConfigRuleSet(schema: any): CompiledConfigRuleSet {
  if (schema && typeof schema === "object") {
    const hit = compiledConfigRuleCache.get(schema);
    if (hit) return hit;
  }

  const ignoreSet = new Set<string>();
  const ignoreRaw = Array.isArray(schema?.extensions?.ignore_unidentified)
    ? schema.extensions.ignore_unidentified
    : [];
  for (let i = 0; i < ignoreRaw.length; i++) {
    const ext = normalizeSchemaExt(ignoreRaw[i]);
    if (ext) ignoreSet.add(ext);
  }

  const configSet = new Set<string>();
  const configRaw = Array.isArray(schema?.extensions?.config_extensions)
    ? schema.extensions.config_extensions
    : [];
  const editableRaw = Array.isArray(schema?.extensions?.editable_config_formats)
    ? schema.extensions.editable_config_formats
    : [];
  for (let i = 0; i < configRaw.length; i++) {
    const ext = normalizeSchemaExt(configRaw[i]);
    if (ext) configSet.add(ext);
  }
  for (let i = 0; i < editableRaw.length; i++) {
    const ext = normalizeSchemaExt(editableRaw[i]);
    if (ext) configSet.add(ext);
  }

  const primaryExt = normalizeSchemaExt(schema?.extensions?.primary_module);

  const routedExts = new Set<string>();
  const installRoutes = Array.isArray(schema?.install_routes)
    ? schema.install_routes
    : [];
  for (let i = 0; i < installRoutes.length; i++) {
    const routeExts = Array.isArray(installRoutes[i]?.extensions)
      ? installRoutes[i].extensions
      : [];
    for (let j = 0; j < routeExts.length; j++) {
      const ext = normalizeSchemaExt(routeExts[j]);
      if (ext) routedExts.add(ext);
    }
  }

  const nonConfigLabeledExts = new Set<string>();
  const labels = schema?.extensions?.labels;
  if (labels && typeof labels === "object") {
    for (const [rawKey, rawVal] of Object.entries(labels)) {
      const normKey = normalizeSchemaExt(rawKey);
      const upperVal = String(rawVal || "").trim().toUpperCase();
      if (
        normKey &&
        upperVal &&
        !upperVal.includes("CONFIG") &&
        !upperVal.includes("SETTING")
      ) {
        nonConfigLabeledExts.add(normKey);
      }
    }
  }

  const compiled: CompiledConfigRuleSet = {
    ignoreExts: Array.from(ignoreSet),
    configExts: Array.from(configSet),
    primaryExt,
    routedExts,
    nonConfigLabeledExts,
  };

  if (schema && typeof schema === "object") {
    compiledConfigRuleCache.set(schema, compiled);
  }
  return compiled;
}

/**
 * Returns true when a filename matches a schema-declared companion, metadata,
 * or editable config format (and is not declared as a script, primary module,
 * install-routed artifact, or non-config labeled artifact format).
 */
export const isConfigOrCompanionExtension = (
  filename: string,
  schema?: any,
): boolean => {
  const clean = String(filename || "")
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .trim();
  if (!clean) return false;

  const effectiveSchema = schema ?? useStore.getState().activeGameSchema;
  if (!effectiveSchema) return false;
  if (isScriptExtension(clean, effectiveSchema)) return false;

  const rules = getCompiledConfigRuleSet(effectiveSchema);
  if (rules.ignoreExts.some((ext) => clean.endsWith(ext))) {
    return true;
  }

  const matchedConfigExt = rules.configExts.find((ext) => clean.endsWith(ext));
  if (!matchedConfigExt) return false;

  if (
    rules.primaryExt === matchedConfigExt ||
    rules.routedExts.has(matchedConfigExt) ||
    rules.nonConfigLabeledExts.has(matchedConfigExt)
  ) {
    return false;
  }

  return true;
};

/**
 * Schema-driven gate determining whether a physical file should appear as a
 * Vault artifact card or virtual child module. Excludes companion config files,
 * internal manifests, cache files, and non-visible archive containers.
 */
export const isVaultArtifactVisible = (
  filename: string,
  schema?: any,
): boolean => {
  const clean = String(filename || "")
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .trim();
  if (!clean) return false;
  if (clean.startsWith(".sanctuary.") || clean === "override.json") return false;

  const effectiveSchema = schema ?? useStore.getState().activeGameSchema;
  if (!effectiveSchema) return true;

  const bpRules = getCompiledBlueprintSchemaRules(effectiveSchema);
  if (bpRules.pathManifest && clean === bpRules.pathManifest) return false;
  if (bpRules.loManifest && clean === bpRules.loManifest) return false;
  if (bpRules.cacheFileSet.has(clean)) return false;

  if (!isSupportedExtension(clean, effectiveSchema)) return false;
  if (isConfigOrCompanionExtension(clean, effectiveSchema)) return false;

  if (
    bpRules.nonVisibleArchiveExts.length > 0 &&
    bpRules.nonVisibleArchiveExts.some((ext) => clean.endsWith(ext))
  ) {
    return false;
  }

  if (
    bpRules.vaultVisibleExts.length > 0 &&
    !isScriptExtension(clean, effectiveSchema) &&
    !bpRules.vaultVisibleExts.some((ext) => clean.endsWith(ext))
  ) {
    return false;
  }

  return true;
};

function computeVirtualStatusFromMembers(
  members: any[],
  t?: (key: string, fallback: string) => string,
): string {
  const brokenCount = members.filter((m) => {
    const s = typeof m?.status === "string" ? m.status.toLowerCase() : "";
    return s.includes("broken") || s.includes("corrupted") || s.includes("obsolete");
  }).length;
  if (brokenCount > 0) {
    return t ? t("status_corrupted", "Corrupted") : "Corrupted";
  }

  const unstableCount = members.filter(
    (m) => typeof m?.status === "string" && m.status.toLowerCase().includes("unstable"),
  ).length;
  if (unstableCount > 0) {
    return t ? t("label_unstable", "Unstable") : "Unstable";
  }

  const stableLabel = t ? t("status_stable", "STABLE") : "STABLE";
  const stableCount = members.filter(
    (m) =>
      m?.status === stableLabel ||
      String(m?.status || "").trim().toLowerCase() === "stable",
  ).length;
  if (stableCount === members.length) {
    return stableLabel;
  }
  if (stableCount === 0) {
    return t ? t("unverified", "Unverified") : "Unverified";
  }
  return t ? t("status_mixed", "Mixed Status") : "Mixed Status";
}

/**
 * Strips companion config / non-vault-visible entries from cached or live
 * Vault mod lists, recomputes affected virtual suite statuses, and drops
 * empty or redundant single-item synthetic directory wrappers.
 */
export function sanitizeVaultModList(
  rawList: any[],
  schema?: any,
  t?: (key: string, fallback: string) => string,
): any[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return rawList || [];
  }
  const effectiveSchema = schema ?? useStore.getState().activeGameSchema;

  const result: any[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item) continue;

    if (!item.isVirtual) {
      if (!item.name || isVaultArtifactVisible(item.name, effectiveSchema)) {
        result.push(item);
      }
      continue;
    }

    if (Array.isArray(item.flavors)) {
      const visibleFlavors = item.flavors.filter(
        (f: any) => !f?.name || isVaultArtifactVisible(f.name, effectiveSchema),
      );
      if (visibleFlavors.length === 0) {
        if (item.isLocalOverride && item.flavors.length === 0) {
          result.push(item);
        }
        continue;
      }

      if (
        visibleFlavors.length === 1 &&
        !item.isCollection &&
        !item.isLocalOverride &&
        String(item.dbId || "").startsWith("local_dir_")
      ) {
        continue;
      }

      if (visibleFlavors.length !== item.flavors.length) {
        const nextStatus = computeVirtualStatusFromMembers(visibleFlavors, t);
        result.push({
          ...item,
          flavors: visibleFlavors,
          isGhosted: visibleFlavors.some((m: any) => m?.isGhosted),
          status: nextStatus,
        });
        continue;
      }
    }

    result.push(item);
  }

  return result;
}
export interface CustomDlcCatalogItem {
  id: string;
  name: string;
  type?: string;
}

export interface KnownDlcCatalogEntry {
  id: string;
  name: string;
  type?: string;
  isCustom?: boolean;
}

export interface UserDlcOverrides {
  forceOwned: string[];
  forceUnowned: string[];
  customCatalog: CustomDlcCatalogItem[];
}

function resolveEffectiveDlcWorkspaceId(wsId?: string | null): string {
  const explicit = String(wsId || "").trim();
  if (explicit) return explicit;
  const fromStore = String(useStore.getState().activeWorkspaceId || "").trim();
  if (fromStore) return fromStore;
  if (typeof localStorage !== "undefined") {
    try {
      const stored = String(
        localStorage.getItem("sanctuary_last_active_workspace") ||
          localStorage.getItem("sanctuary_active_workspace") ||
          "",
      ).trim();
      if (stored) return stored;
    } catch {}
  }
  return "default";
}

function normalizeDlcIdList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = String(item || "").trim().toUpperCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function normalizeDlcCompactKey(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[\s_.-]+/g, "");
}

interface CachedDlcCatalogBundle {
  rawRegistry: string | null;
  rawOverrides: string | null;
  schemaCatalog: any;
  dlcMapVersion: number;
  catalog: KnownDlcCatalogEntry[];
  exactMap: Map<string, string>;
  compactMap: Map<string, string>;
}

const EMPTY_USER_DLC_OVERRIDES: UserDlcOverrides = {
  forceOwned: [],
  forceUnowned: [],
  customCatalog: [],
};

let _dlcMapVersion = 0;
const _userDlcOverridesCache = new Map<
  string,
  { raw: string | null; value: UserDlcOverrides }
>();
const _knownDlcCatalogCache = new Map<string, CachedDlcCatalogBundle>();

function invalidateDlcCatalogCaches() {
  _dlcMapVersion++;
  _knownDlcCatalogCache.clear();
  _userDlcOverridesCache.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener("sanctuary-dlc-catalog-updated", invalidateDlcCatalogCaches);
  window.addEventListener("sanctuary-dlc-overrides-updated", invalidateDlcCatalogCaches);
}

function parseDlcRegistryRowsRaw(raw: string | null): CustomDlcCatalogItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: CustomDlcCatalogItem[] = [];
    const seen = new Set<string>();
    for (const row of parsed) {
      const id = String(row?.id || "").trim().toUpperCase();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const name = String(row?.name || id).trim() || id;
      const type = row?.type ? String(row.type).trim() : undefined;
      out.push(type ? { id, name, type } : { id, name });
    }
    return out;
  } catch {
    return [];
  }
}

function readCachedDlcRegistryRows(wsId?: string | null): CustomDlcCatalogItem[] {
  if (typeof localStorage === "undefined") return [];
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  try {
    const raw = localStorage.getItem(`sanctuary_${targetWs}_dlc_registry_cache`);
    return parseDlcRegistryRowsRaw(raw);
  } catch {
    return [];
  }
}

export function getUserDlcOverrides(wsId?: string): UserDlcOverrides {
  if (typeof localStorage === "undefined") {
    return { forceOwned: [], forceUnowned: [], customCatalog: [] };
  }
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  try {
    const raw = localStorage.getItem(`sanctuary_${targetWs}_dlc_user_overrides`);
    const hit = _userDlcOverridesCache.get(targetWs);
    if (hit && hit.raw === raw) {
      return hit.value;
    }
    if (!raw) {
      _userDlcOverridesCache.set(targetWs, {
        raw: null,
        value: EMPTY_USER_DLC_OVERRIDES,
      });
      return EMPTY_USER_DLC_OVERRIDES;
    }
    const parsed = JSON.parse(raw);
    const forceOwned = normalizeDlcIdList(parsed?.forceOwned);
    const forceOwnedSet = new Set(forceOwned);
    const forceUnowned = normalizeDlcIdList(parsed?.forceUnowned).filter(
      (id) => !forceOwnedSet.has(id),
    );
    const customCatalog: CustomDlcCatalogItem[] = [];
    const seenCustom = new Set<string>();
    if (Array.isArray(parsed?.customCatalog)) {
      for (const item of parsed.customCatalog) {
        const id = String(item?.id || "").trim().toUpperCase();
        if (!id || seenCustom.has(id)) continue;
        seenCustom.add(id);
        const name = String(item?.name || id).trim() || id;
        const type = item?.type ? String(item.type).trim() : undefined;
        customCatalog.push(type ? { id, name, type } : { id, name });
      }
    }
    const value: UserDlcOverrides = { forceOwned, forceUnowned, customCatalog };
    _userDlcOverridesCache.set(targetWs, { raw, value });
    return value;
  } catch {
    return { forceOwned: [], forceUnowned: [], customCatalog: [] };
  }
}

export function saveUserDlcOverrides(
  overrides: Partial<UserDlcOverrides>,
  wsId?: string,
): UserDlcOverrides {
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  const existing = getUserDlcOverrides(targetWs);
  const forceOwned = normalizeDlcIdList(overrides.forceOwned ?? existing.forceOwned);
  const forceOwnedSet = new Set(forceOwned);
  const forceUnowned = normalizeDlcIdList(
    overrides.forceUnowned ?? existing.forceUnowned,
  ).filter((id) => !forceOwnedSet.has(id));

  const rawCustom = overrides.customCatalog ?? existing.customCatalog;
  const customCatalog: CustomDlcCatalogItem[] = [];
  const seenCustom = new Set<string>();
  if (Array.isArray(rawCustom)) {
    for (const item of rawCustom) {
      const id = String(item?.id || "").trim().toUpperCase();
      if (!id || seenCustom.has(id)) continue;
      seenCustom.add(id);
      const name = String(item?.name || id).trim() || id;
      const type = item?.type ? String(item.type).trim() : undefined;
      customCatalog.push(type ? { id, name, type } : { id, name });
      DLC_MAP[id] = name;
    }
  }

  const next: UserDlcOverrides = { forceOwned, forceUnowned, customCatalog };
  if (typeof localStorage !== "undefined") {
    try {
      const serialized = JSON.stringify(next);
      localStorage.setItem(
        `sanctuary_${targetWs}_dlc_user_overrides`,
        serialized,
      );
      _dlcMapVersion++;
      _knownDlcCatalogCache.delete(targetWs);
      _userDlcOverridesCache.set(targetWs, { raw: serialized, value: next });
    } catch {}
  } else {
    invalidateDlcCatalogCaches();
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("sanctuary-dlc-overrides-updated", {
        detail: { wsId: targetWs, overrides: next },
      }),
    );
  }
  return next;
}

export function recordDetectedPhysicalDlc(
  detectedIds: string[],
  wsId?: string,
): string[] {
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  const clean = normalizeDlcIdList(detectedIds).sort();
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(
        `sanctuary_${targetWs}_detected_physical_dlc`,
        JSON.stringify(clean),
      );
    } catch {}
  }
  return clean;
}

export function getDetectedPhysicalDlc(wsId?: string): string[] {
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(
        `sanctuary_${targetWs}_detected_physical_dlc`,
      );
      if (raw) {
        return normalizeDlcIdList(JSON.parse(raw));
      }
    } catch {}
  }
  const overrides = getUserDlcOverrides(targetWs);
  const forceOwnedSet = new Set(overrides.forceOwned);
  return normalizeDlcIdList(useStore.getState().ownedDLC).filter(
    (id) => !forceOwnedSet.has(id),
  );
}

export function applyUserDlcOverrides(
  detectedIds: string[],
  wsId?: string,
): string[] {
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  const overrides = getUserDlcOverrides(targetWs);
  const merged = new Set<string>(normalizeDlcIdList(detectedIds));
  for (const unownedId of overrides.forceUnowned) {
    merged.delete(unownedId);
  }
  for (const ownedId of overrides.forceOwned) {
    merged.add(ownedId);
  }
  return Array.from(merged).sort();
}

export const DLC_MAP: Record<string, string> = {};

function syncInMemoryDlcMap(
  registryRows: CustomDlcCatalogItem[],
  wsId?: string,
) {
  for (const key of Object.keys(DLC_MAP)) {
    delete DLC_MAP[key];
  }
  for (const row of registryRows) {
    if (row.id) {
      DLC_MAP[row.id.toUpperCase()] = row.name || row.id;
    }
  }
  const overrides = getUserDlcOverrides(wsId);
  for (const custom of overrides.customCatalog) {
    if (custom.id && !DLC_MAP[custom.id.toUpperCase()]) {
      DLC_MAP[custom.id.toUpperCase()] = custom.name || custom.id;
    }
  }
  _dlcMapVersion++;
  _knownDlcCatalogCache.clear();
}

function getKnownDlcCatalogBundle(wsId?: string): CachedDlcCatalogBundle {
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  let rawRegistry: string | null = null;
  let rawOverrides: string | null = null;
  if (typeof localStorage !== "undefined") {
    try {
      rawRegistry = localStorage.getItem(`sanctuary_${targetWs}_dlc_registry_cache`);
      rawOverrides = localStorage.getItem(`sanctuary_${targetWs}_dlc_user_overrides`);
    } catch {}
  }
  const schemaCatalog = useStore.getState().activeGameSchema?.dlc_catalog;

  const cached = _knownDlcCatalogCache.get(targetWs);
  if (
    cached &&
    cached.rawRegistry === rawRegistry &&
    cached.rawOverrides === rawOverrides &&
    cached.schemaCatalog === schemaCatalog &&
    cached.dlcMapVersion === _dlcMapVersion
  ) {
    return cached;
  }

  const byId = new Map<string, KnownDlcCatalogEntry>();

  const cachedRows = parseDlcRegistryRowsRaw(rawRegistry);
  for (const row of cachedRows) {
    byId.set(row.id, {
      id: row.id,
      name: row.name,
      ...(row.type ? { type: row.type } : {}),
      isCustom: false,
    });
  }

  for (const [rawId, rawName] of Object.entries(DLC_MAP)) {
    const id = String(rawId || "").trim().toUpperCase();
    if (!id) continue;
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        name: String(rawName || id).trim() || id,
        isCustom: false,
      });
    }
  }

  if (schemaCatalog && typeof schemaCatalog === "object") {
    if (Array.isArray(schemaCatalog)) {
      for (const item of schemaCatalog) {
        const id = String(item?.id || item?.code || "").trim().toUpperCase();
        if (!id || byId.has(id)) continue;
        byId.set(id, {
          id,
          name: String(item?.name || item?.label || id).trim() || id,
          ...(item?.type ? { type: String(item.type).trim() } : {}),
          isCustom: false,
        });
      }
    } else {
      for (const [rawKey, rawVal] of Object.entries(schemaCatalog)) {
        const id = String(rawKey || "").trim().toUpperCase();
        if (!id || byId.has(id)) continue;
        const name =
          typeof rawVal === "string"
            ? rawVal.trim() || id
            : String((rawVal as any)?.name || (rawVal as any)?.label || id).trim() || id;
        byId.set(id, { id, name, isCustom: false });
      }
    }
  }

  const overrides = getUserDlcOverrides(targetWs);
  for (const custom of overrides.customCatalog) {
    const existing = byId.get(custom.id);
    byId.set(custom.id, {
      id: custom.id,
      name: custom.name || existing?.name || custom.id,
      ...(custom.type || existing?.type ? { type: custom.type || existing?.type } : {}),
      isCustom: !existing || existing.isCustom === true,
    });
  }

  const catalog = Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  const exactMap = new Map<string, string>();
  const compactMap = new Map<string, string>();
  for (const entry of catalog) {
    exactMap.set(entry.id, entry.name);
    exactMap.set(entry.id.toLowerCase(), entry.name);
    const compact = normalizeDlcCompactKey(entry.id);
    if (compact && !compactMap.has(compact)) {
      compactMap.set(compact, entry.name);
    }
  }

  const bundle: CachedDlcCatalogBundle = {
    rawRegistry,
    rawOverrides,
    schemaCatalog,
    dlcMapVersion: _dlcMapVersion,
    catalog,
    exactMap,
    compactMap,
  };
  _knownDlcCatalogCache.set(targetWs, bundle);
  return bundle;
}

export function getKnownDlcCatalog(wsId?: string): KnownDlcCatalogEntry[] {
  return getKnownDlcCatalogBundle(wsId).catalog;
}

export const loadDLCMap = async (wsId?: string) => {
  const targetWs = resolveEffectiveDlcWorkspaceId(wsId);
  const cachedRows = readCachedDlcRegistryRows(targetWs);
  if (cachedRows.length > 0 || Object.keys(DLC_MAP).length === 0) {
    syncInMemoryDlcMap(cachedRows, targetWs);
  }
  try {
    if (
      (typeof navigator !== "undefined" && !navigator.onLine) ||
      (typeof localStorage !== "undefined" &&
        localStorage.getItem("sanctuary_local_only") === "true")
    ) {
      return;
    }
    let { data, error } = await supabase
      .from("dlc_registry")
      .select("id, name, type")
      .order("id", { ascending: true });
    if (error && !data) {
      const fallbackRes = await supabase
        .from("dlc_registry")
        .select("id, name")
        .order("id", { ascending: true });
      data = fallbackRes.data as any;
    }
    if (Array.isArray(data) && data.length > 0) {
      const normalizedRows: CustomDlcCatalogItem[] = [];
      const seen = new Set<string>();
      for (const d of data) {
        const id = String(d?.id || "").trim().toUpperCase();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const name = String(d?.name || id).trim() || id;
        const type = d?.type ? String(d.type).trim() : undefined;
        normalizedRows.push(type ? { id, name, type } : { id, name });
      }
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.setItem(
            `sanctuary_${targetWs}_dlc_registry_cache`,
            JSON.stringify(normalizedRows),
          );
        } catch {}
      }
      syncInMemoryDlcMap(normalizedRows, targetWs);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("sanctuary-dlc-catalog-updated", {
            detail: { wsId: targetWs },
          }),
        );
      }
    }
  } catch (e) {
    console.error("Failed to load DLC map from DB", e);
  }
};

export const getLoadedDlcIds = (wsId?: string): string[] =>
  getKnownDlcCatalog(wsId).map((d) => d.id);

export const mapDlcCode = (code: string, wsId?: string): string => {
  if (!code) return "";
  const rawTrimmed = String(code).trim();
  if (!rawTrimmed) return "";
  const fullUpper = rawTrimmed.toUpperCase();

  if (DLC_MAP[fullUpper]) return DLC_MAP[fullUpper];

  const hasSpace = fullUpper.includes(" ");
  const firstToken = hasSpace ? (fullUpper.split(/\s+/)[0] || "") : fullUpper;
  if (firstToken) {
    if (DLC_MAP[firstToken]) return DLC_MAP[firstToken];
    if (!hasSpace) {
      const padded = firstToken.replace(/^([A-Z]+)(\d)$/, "$10$2");
      if (padded !== firstToken && DLC_MAP[padded]) return DLC_MAP[padded];
    }
  }

  const { exactMap, compactMap } = getKnownDlcCatalogBundle(wsId);
  if (exactMap.has(fullUpper)) return exactMap.get(fullUpper)!;

  if (firstToken) {
    if (exactMap.has(firstToken)) return exactMap.get(firstToken)!;
    if (!hasSpace) {
      const padded = firstToken.replace(/^([A-Z]+)(\d)$/, "$10$2");
      if (padded !== firstToken && exactMap.has(padded)) {
        return exactMap.get(padded)!;
      }
    }
  }

  const compactInput = normalizeDlcCompactKey(fullUpper);
  if (compactInput && compactMap.has(compactInput)) {
    return compactMap.get(compactInput)!;
  }

  return rawTrimmed;
};

export function extractMaskedDlcFromLaunchArgs(
  launchArgs?: string | null,
  template?: string | null,
): string[] {
  const rawArgs = String(launchArgs || "").trim();
  const rawTpl = String(template || "").trim();
  if (!rawArgs || !rawTpl) return [];
  if (!/\{(dlc_list|packs|dlc)\}/i.test(rawTpl)) return [];

  const pattern = rawTpl
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\{(dlc_list|packs|dlc)\\\}/gi, "([\\w,.-]+)")
    .replace(/\s+/g, "\\s+");

  try {
    const regex = new RegExp(pattern, "gi");
    const out: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(rawArgs)) !== null) {
      const captured = match[1];
      if (!captured) continue;
      for (const part of captured.split(",")) {
        const clean = part.trim().toUpperCase();
        if (clean && !out.includes(clean)) {
          out.push(clean);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function compileDlcMaskLaunchArgsPreview(
  maskedIds: string[],
  template?: string | null,
): string {
  const rawTpl = String(template || "").trim();
  if (!rawTpl) return "";
  const codes = normalizeDlcIdList(maskedIds).filter((c) =>
    /^[A-Z0-9_.-]+$/i.test(c),
  );
  if (codes.length === 0) return "";
  const joined = codes.join(",");
  return rawTpl
    .replace(/\{dlc_list\}/gi, joined)
    .replace(/\{packs\}/gi, joined)
    .replace(/\{dlc\}/gi, joined)
    .trim();
}
export const getModIcon = (mod: any, schema: any, t: any) => {
  if (
    mod.isParent &&
    mod.flavors?.some((f: any) =>
      ["twin", "beta", "addon", "flavor"].includes(f.relationshipType),
    )
  )
    return t("icon_account_tree", "account_tree") || "account_tree";
  if (mod.isParent || mod.isCollection) return t("icon_folder_open", "folder_open") || "folder_open";

  const name = (mod.name || "").toLowerCase();
  const rawType = (mod.type || mod.category_override || mod.category || "").toLowerCase();

  const registryCategories = getActiveModCategories();
  const categories: any[] =
    registryCategories.length > 0
      ? registryCategories
      : Array.isArray(schema?.mod_categories)
        ? schema.mod_categories
        : Array.isArray(schema?.taxonomy?.categories)
          ? schema.taxonomy.categories
          : [];
  const category = categories.find(
    (c: any) => String(c?.id || "").toLowerCase() === rawType,
  );
  if (category) {
    if (category.icon) {
      const glyph = String(category.icon).trim();
      if (glyph) return t(`icon_${glyph}`, glyph) || glyph;
    }
    if (category.icon_key) {
      const translation = t(category.icon_key, category.icon || category.icon_key);
      if (translation && translation !== category.icon_key) return translation;
    }
  }

  if (rawType.includes("script") || isScriptExtension(name, schema))
    return t("icon_receipt_long", "receipt_long") || "code";
  if (rawType.includes("anim") || name.includes("anim"))
    return t("icon_movie", "movie") || "animation";
  if (rawType.includes("collection") || name.includes("set"))
    return t("icon_folder_special", "folder_special") || "folder_special";
  return t("icon_extension", "extension") || "extension";
};
export const toHighlanderSlotSlug = (raw?: string | null): string => {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
};

export const formatHighlanderSlotLabel = (rawSlugOrName?: string | null): string => {
  const raw = String(rawSlugOrName || "").trim();
  if (!raw) return "";
  if (raw.includes(" ") || /[A-Z]/.test(raw)) return raw;
  return raw
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
};

export const resolveModHighlanderSlot = (
  mod: any
): { key: string; name: string; label: string; groupId?: string } | null => {
  if (!mod) return null;
  const rawRule =
    mod.highlanderSlotKey ||
    mod.highlander_slot_key ||
    mod.edgeHighlanderGroup ||
    mod.atomic_logic?.highlander_group ||
    mod.atomic_logic?.exclusive_slot ||
    mod.edgeManifest?.atomic_logic?.highlander_group ||
    mod.edgeManifest?.atomic_logic?.exclusive_slot;

  let slug = "";
  let name = String(mod.highlanderSlotName || mod.highlander_slot_name || "").trim();
  const groupId = mod.highlanderGroupId || mod.highlander_group_id || undefined;

  if (typeof rawRule === "string") {
    slug = toHighlanderSlotSlug(rawRule);
    if (!name) name = formatHighlanderSlotLabel(rawRule);
  } else if (rawRule && typeof rawRule === "object") {
    slug = toHighlanderSlotSlug(rawRule.slug || rawRule.id || rawRule.name || "");
    if (!name) {
      name = formatHighlanderSlotLabel(rawRule.name || rawRule.slug || rawRule.id || "");
    }
  } else if (name) {
    slug = toHighlanderSlotSlug(name);
  } else if (groupId) {
    slug = `group-${String(groupId).trim().toLowerCase()}`;
    name = slug;
  }

  if (!slug) return null;
  const resolvedLabel = name || formatHighlanderSlotLabel(slug);
  return {
    key: slug,
    name: resolvedLabel,
    label: resolvedLabel,
    ...(groupId ? { groupId: String(groupId) } : {}),
  };
};

export const processModsIntoCollections = (
  modsData: any[],
  flavorGroups: any[],
  collections: any[],
  relationships: any[],
  allFlavorMembers: any[],
  allSetMembers: any[],
) => {
  let allItems: any[] = [];
  const highlanderGroupMap = new Map<string, any>();
  if (Array.isArray(flavorGroups)) {
    for (const fg of flavorGroups) {
      if (fg?.id) highlanderGroupMap.set(String(fg.id), fg);
    }
  }
  const legacyHashToGroupId = new Map<string, string>();
  if (Array.isArray(allFlavorMembers)) {
    for (const fm of allFlavorMembers) {
      if (fm?.mod_hash && fm?.group_id && !legacyHashToGroupId.has(String(fm.mod_hash))) {
        legacyHashToGroupId.set(String(fm.mod_hash), String(fm.group_id));
      }
    }
  }

  const modsById = new Map<string, any>();
  if (modsData) {
    modsData.forEach((mod: any) => {
      let resolvedGroupId = mod.highlander_group_id ? String(mod.highlander_group_id) : "";
      if (!resolvedGroupId && Array.isArray(mod.mod_versions)) {
        for (const v of mod.mod_versions) {
          const hit = v?.dna_hash ? legacyHashToGroupId.get(String(v.dna_hash)) : undefined;
          if (hit) {
            resolvedGroupId = hit;
            break;
          }
        }
      }
      const groupObj = resolvedGroupId ? highlanderGroupMap.get(resolvedGroupId) : null;
      const slotKey = groupObj ? toHighlanderSlotSlug(groupObj.slug || groupObj.name) : "";
      const enrichedMod = groupObj
        ? {
            ...mod,
            highlanderGroupId: resolvedGroupId,
            highlanderSlotKey: slotKey,
            highlanderSlotName: groupObj.name || formatHighlanderSlotLabel(slotKey),
          }
        : mod;
      modsById.set(String(mod.id), enrichedMod);
    });
  }

  const familyMap = new Map<string, Set<string>>();
  const processedMods = new Set<string>();

  if (relationships) {
    relationships.forEach((rel: any) => {
      const parentId = String(rel.parent_id);
      const childId = String(rel.child_id);

      if (modsById.has(parentId) && modsById.has(childId)) {
        if (!familyMap.has(parentId)) {
          familyMap.set(parentId, new Set([parentId]));
        }
        familyMap.get(parentId)!.add(childId);
      }
    });

    familyMap.forEach((memberIds, parentId) => {
      if (memberIds.size > 1) {
        const members = Array.from(memberIds)
          .map((id) => modsById.get(id))
          .filter(Boolean);

        const parentMod = modsById.get(parentId);
        const isValidName =
          parentMod?.name &&
          !parentMod.name.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
          );

        if (members.length > 1 && parentMod && isValidName) {
          allItems.push({
            ...parentMod,
            isVirtual: true,
            isParent: true,
            familyId: parentId,
            flavors: members,
            familyCount: members.length,
            is_paid: parentMod.is_paid || members.some((m) => m.is_paid),
            is_early_access:
              parentMod.is_early_access ||
              members.some((m) => m.is_early_access),
          });
          memberIds.forEach((id) => processedMods.add(id));
        }
      }
    });
  }

  if (collections) {
    const membersBySet = new Map<string, any[]>();
    if (allSetMembers) {
      for (const sm of allSetMembers) {
        if (!membersBySet.has(sm.set_id)) membersBySet.set(sm.set_id, []);
        membersBySet.get(sm.set_id)!.push(sm);
      }
    }

    for (const set of collections) {
      const setMembers = membersBySet.get(set.id) || [];
      const members =
        setMembers
          .map((sm: any) => modsById.get(String(sm.mod_id)))
          .filter(Boolean) || [];

      if (setMembers.length > 0) {
        setMembers.forEach((sm: any) => processedMods.add(String(sm.mod_id)));
      }

      if (members.length > 0) {
        allItems.push({
          id: `collection_${set.id}`,
          name: set.name,
          category_override: "Collection",
          image_url: set.image_url || null,
          master_author: set.creator_name || "Unknown Creator",
          description: null,
          created_at: set.created_at,
          url: set.url || null,
          isCollection: true,
          collectionId: set.id,
          flavors: members,
          familyCount: members.length,
          isVirtual: true,
          isParent: true,
          is_paid: members.some((m) => m.is_paid),
          is_early_access: members.some((m) => m.is_early_access),
        });
      }
    }
  }

  modsById.forEach((mod, id) => {
    if (!processedMods.has(id)) {
      allItems.push(mod);
    }
  });

  const nameMap = new Map<string, any>();
  allItems.forEach((item) => {
    const name = item.name?.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!name) return;

    const existing = nameMap.get(name);
    if (!existing) {
      nameMap.set(name, item);
    } else {
      if (
        (existing.isVirtual || existing.isParent) &&
        (item.isVirtual || item.isParent)
      )
        return;
      if (item.isVirtual || item.isParent) {
        nameMap.set(name, item);
      } else if (existing.isVirtual || existing.isParent) {
        return;
      } else {
        const existingVersions = existing.compatible_versions || [];
        const itemVersions = item.compatible_versions || [];
        const mergedVersions = Array.from(
          new Set([...existingVersions, ...itemVersions]),
        );
        if (itemVersions.length > existingVersions.length) {
          nameMap.set(name, { ...item, compatible_versions: mergedVersions });
        } else {
          nameMap.set(name, {
            ...existing,
            compatible_versions: mergedVersions,
          });
        }
      }
    }
  });

  return Array.from(nameMap.values());
};
export const enrichBlueprintsWithPremiumStatus = async (
  supabase: any,
  blueprintsData: any[],
) => {
  let premiumMap: Record<string, any> = {};
  const allHashes = new Set<string>();
  blueprintsData.forEach((b: any) => {
    const artifacts = b.json_data?.artifacts || b.artifacts || [];
    artifacts.forEach((a: any) => {
      if (a.hash) allHashes.add(a.hash);
    });
  });

  if (allHashes.size > 0) {
    const hashes = Array.from(allHashes);
    const chunkSize = 100;
    const promises = [];
    for (let i = 0; i < hashes.length; i += chunkSize) {
      promises.push(
        supabase
          .from("mod_versions")
          .select("dna_hash, mods(id, is_paid, is_early_access)")
          .in("dna_hash", hashes.slice(i, i + chunkSize)),
      );
    }
    const results = await Promise.all(promises);
    const hashToPremium: Record<string, any> = {};
    results.forEach(({ data }) => {
      if (data) {
        data.forEach((d: any) => {
          const modRef = Array.isArray(d.mods) ? d.mods[0] : d.mods;
          if (modRef && (modRef.is_paid || modRef.is_early_access)) {
            hashToPremium[d.dna_hash] = {
              is_paid: modRef.is_paid,
              is_early_access: modRef.is_early_access,
            };
          }
        });
      }
    });

    // Fetch all premium mods for a quick fuzzy search fallback
    const { data: premiumMods } = await supabase
      .from("mods")
      .select("id, name, is_paid, is_early_access")
      .or("is_paid.eq.true,is_early_access.eq.true");
    const premiumNameMap = new Map();
    if (premiumMods) {
      premiumMods.forEach((m: any) => {
        if (m.name) premiumNameMap.set(cleanSearchName(m.name), m);
      });
    }

    blueprintsData.forEach((b: any) => {
      const artifacts = b.json_data?.artifacts || b.artifacts || [];
      let is_paid = false;
      let is_early_access = false;
      artifacts.forEach((a: any, index: number) => {
        const isStr = typeof a === "string";
        const aName = isStr ? a : a.name;
        const aHash = isStr ? undefined : a.hash;

        if (aHash && hashToPremium[aHash]) {
          if (hashToPremium[aHash].is_paid) {
            is_paid = true;
            if (isStr) {
              artifacts[index] = { name: a, is_paid: true };
            } else {
              a.is_paid = true;
            }
          }
          if (hashToPremium[aHash].is_early_access) {
            is_early_access = true;
            if (isStr) {
              if (typeof artifacts[index] === "string")
                artifacts[index] = { name: a, is_early_access: true };
              else artifacts[index].is_early_access = true;
            } else {
              a.is_early_access = true;
            }
          }
        } else if (aName) {
          const clean = cleanSearchName(aName);
          let pMod = premiumNameMap.get(clean);
          if (!pMod) {
            const superCleanTarget = clean
              .replace(/[^a-zA-Z0-9]/g, "")
              .toLowerCase();
            for (const [pName, pObj] of premiumNameMap.entries()) {
              const superCleanP = pName
                .replace(/[^a-zA-Z0-9]/g, "")
                .toLowerCase();
              if (
                superCleanP.length > 10 &&
                (superCleanTarget.includes(superCleanP) ||
                  superCleanP.includes(superCleanTarget))
              ) {
                pMod = pObj;
                break;
              }
            }
          }
          if (pMod) {
            if (pMod.is_paid) {
              is_paid = true;
              if (isStr) {
                artifacts[index] = { name: a, is_paid: true };
              } else {
                a.is_paid = true;
              }
            }
            if (pMod.is_early_access) {
              is_early_access = true;
              if (isStr) {
                if (typeof artifacts[index] === "string")
                  artifacts[index] = { name: a, is_early_access: true };
                else artifacts[index].is_early_access = true;
              } else {
                a.is_early_access = true;
              }
            }
          }
        }
      });
      if (is_paid || is_early_access) {
        premiumMap[b.id] = { is_paid, is_early_access };
      }
    });
  }
  return premiumMap;
};

export const openModDossier = (target: any) => {
  if (!target || typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("sanctuary-open-dossier", { detail: target })
  );
};

export const stripPriorityTierPrefix = (
  modPath: string,
  activeGameSchema?: any
): string => {
  if (!modPath || typeof modPath !== "string") return "";
  const schemaTiers = activeGameSchema?.load_order?.priority_tiers;
  const customFolders = new Set<string>();
  if (Array.isArray(schemaTiers) && schemaTiers.length > 0) {
    for (let i = 0; i < schemaTiers.length; i++) {
      const f = String(schemaTiers[i]?.folder || "").trim().toLowerCase();
      if (f) customFolders.add(f);
    }
  }
  if (customFolders.size === 0) return modPath.trim();

  let current = modPath.trim();
  while (current.length > 0) {
    const slashIdx = current.indexOf("/");
    const backIdx = current.indexOf("\\");
    const sepIdx =
      slashIdx >= 0 && backIdx >= 0
        ? Math.min(slashIdx, backIdx)
        : Math.max(slashIdx, backIdx);
    if (sepIdx <= 0) break;
    const firstSeg = current.slice(0, sepIdx).toLowerCase();
    if (customFolders.has(firstSeg)) {
      current = current.slice(sepIdx + 1);
    } else {
      break;
    }
  }
  return current;
};

export const isVirtualBlueprintMarker = (rawItem: any): boolean => {
  if (!rawItem) return true;
  if (typeof rawItem === "object" && rawItem.isVirtual === true) return true;
  const rawStr =
    typeof rawItem === "string"
      ? rawItem.trim()
      : String(rawItem?.name || rawItem?.path || rawItem?.id || "").trim();
  if (!rawStr) return true;
  return (
    rawStr.startsWith("FOLDER_") ||
    rawStr.startsWith("SET_") ||
    rawStr.startsWith("LOCAL_SET_")
  );
};

const getPriorityTierWeight = (rawStr: string, activeGameSchema?: any): number => {
  const slashIdx = rawStr.indexOf("/");
  const backIdx = rawStr.indexOf("\\");
  const sepIdx =
    slashIdx >= 0 && backIdx >= 0
      ? Math.min(slashIdx, backIdx)
      : Math.max(slashIdx, backIdx);
  if (sepIdx <= 0) return 0;
  const firstSeg = rawStr.slice(0, sepIdx).toLowerCase();
  const schemaTiers = activeGameSchema?.load_order?.priority_tiers;
  if (Array.isArray(schemaTiers)) {
    const foundIdx = schemaTiers.findIndex(
      (pt: any) => String(pt?.folder || "").toLowerCase() === firstSeg
    );
    if (foundIdx >= 0) return Number(schemaTiers[foundIdx]?.priority) || foundIdx + 1;
  }
  return 0;
};

interface CompiledBlueprintSchemaRules {
  pathManifest: string;
  loManifest: string;
  cacheFileSet: Set<string>;
  scriptExts: string[];
  ignoredExts: string[];
  vaultVisibleExts: string[];
  nonVisibleArchiveExts: string[];
  supportedExts: string[];
}

const compiledBlueprintSchemaCache = new WeakMap<object, CompiledBlueprintSchemaRules>();

function getCompiledBlueprintSchemaRules(schema: any): CompiledBlueprintSchemaRules {
  if (schema && typeof schema === "object") {
    const hit = compiledBlueprintSchemaCache.get(schema);
    if (hit) return hit;
  }
  const normExt = (ext: any): string => {
    const s = String(ext || "").trim().toLowerCase();
    if (!s) return "";
    return s.startsWith(".") ? s : `.${s}`;
  };
  const pathManifest =
    String(schema?.paths?.manifest_file || "")
      .split(/[\\/]/)
      .pop()
      ?.trim()
      .toLowerCase() || "";
  const loManifest =
    String(schema?.load_order?.manifest_file || "")
      .split(/[\\/]/)
      .pop()
      ?.trim()
      .toLowerCase() || "";
  const cacheFileSet = new Set<string>();
  const cacheFiles: any[] = Array.isArray(schema?.extensions?.cache_files)
    ? schema.extensions.cache_files
    : [];
  for (let i = 0; i < cacheFiles.length; i++) {
    const cf = String(cacheFiles[i] || "")
      .split(/[\\/]/)
      .pop()
      ?.trim()
      .toLowerCase();
    if (cf) cacheFileSet.add(cf);
  }
  const scriptExts: string[] = Array.isArray(schema?.extensions?.script_extensions)
    ? schema.extensions.script_extensions.map(normExt).filter(Boolean)
    : [];
  const ignoredExts: string[] = Array.isArray(schema?.extensions?.ignore_unidentified)
    ? schema.extensions.ignore_unidentified.map(normExt).filter(Boolean)
    : [];
  const vaultVisibleExts: string[] = Array.isArray(schema?.extensions?.vault_visible)
    ? schema.extensions.vault_visible.map(normExt).filter(Boolean)
    : [];
  const archiveExts: string[] = Array.isArray(schema?.extensions?.archive_containers)
    ? schema.extensions.archive_containers.map(normExt).filter(Boolean)
    : Array.isArray(schema?.archive_containers)
      ? schema.archive_containers.map(normExt).filter(Boolean)
      : [];
  const nonVisibleArchiveExts = archiveExts.filter(
    (ext) => !vaultVisibleExts.includes(ext)
  );
  const supportedExts: string[] = Array.isArray(schema?.extensions?.supported)
    ? schema.extensions.supported.map(normExt).filter(Boolean)
    : [];

  const compiled: CompiledBlueprintSchemaRules = {
    pathManifest,
    loManifest,
    cacheFileSet,
    scriptExts,
    ignoredExts,
    vaultVisibleExts,
    nonVisibleArchiveExts,
    supportedExts,
  };
  if (schema && typeof schema === "object") {
    compiledBlueprintSchemaCache.set(schema, compiled);
  }
  return compiled;
}

const HAS_FILE_EXT_RE = /\.[0-9]*[a-z][a-z0-9]*$/i;
const NO_SCHEMA_SENTINEL = {};
const filteredBlueprintArtifactsCache = new WeakMap<
  readonly any[],
  WeakMap<object, any[]>
>();

export const isBlueprintModArtifact = (
  rawItem: any,
  activeGameSchema?: any
): boolean => {
  if (isVirtualBlueprintMarker(rawItem)) return false;
  const rawStr =
    typeof rawItem === "string"
      ? rawItem.trim()
      : String(
          rawItem?.name ||
            rawItem?.path ||
            rawItem?.filename ||
            rawItem?.id ||
            ""
        ).trim();
  if (!rawStr) return false;

  const lastSlash = Math.max(rawStr.lastIndexOf("/"), rawStr.lastIndexOf("\\"));
  const cleanName = (
    lastSlash >= 0 ? rawStr.slice(lastSlash + 1) || rawStr : rawStr
  ).trim();
  if (!cleanName) return false;

  const lowerName = cleanName.toLowerCase();
  if (lowerName.includes(".sanctuary.") || lowerName === "override.json") {
    return false;
  }
  const baseNoExt = cleanName.replace(/\.[^/.]+$/, "").trim().toUpperCase();
  if (baseNoExt === "FILTERS") return false;

  const schema = activeGameSchema ?? useStore.getState().activeGameSchema;
  if (!schema) return true;

  const rules = getCompiledBlueprintSchemaRules(schema);
  if (rules.pathManifest && lowerName === rules.pathManifest) return false;
  if (rules.loManifest && lowerName === rules.loManifest) return false;
  if (rules.cacheFileSet.has(lowerName)) return false;

  const isScript = rules.scriptExts.some((ext) => lowerName.endsWith(ext));
  if (!isScript && rules.ignoredExts.some((ext) => lowerName.endsWith(ext))) {
    return false;
  }
  if (
    rules.nonVisibleArchiveExts.length > 0 &&
    rules.nonVisibleArchiveExts.some((ext) => lowerName.endsWith(ext))
  ) {
    return false;
  }

  const hasFileExt = HAS_FILE_EXT_RE.test(cleanName);
  if (rules.supportedExts.length > 0 && hasFileExt) {
    if (!rules.supportedExts.some((ext) => lowerName.endsWith(ext))) {
      return false;
    }
  }

  if (rules.vaultVisibleExts.length > 0 && hasFileExt && !isScript) {
    if (!rules.vaultVisibleExts.some((ext) => lowerName.endsWith(ext))) {
      return false;
    }
  }

  return true;
};

export function deduplicateBlueprintArtifacts<T = any>(
  rawList: T[] | undefined | null,
  activeGameSchema?: any
): T[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const schema = activeGameSchema ?? useStore.getState().activeGameSchema;
  const byCleanKey = new Map<string, { item: T; weight: number }>();

  for (let i = 0; i < rawList.length; i++) {
    const item: any = rawList[i];
    if (isVirtualBlueprintMarker(item)) continue;
    const rawStr =
      typeof item === "string"
        ? item.trim()
        : String(item?.name || item?.path || item?.id || "").trim();
    if (!rawStr) continue;
    const lastSlash = Math.max(rawStr.lastIndexOf("/"), rawStr.lastIndexOf("\\"));
    const cleanName = lastSlash >= 0 ? rawStr.slice(lastSlash + 1) || rawStr : rawStr;
    const key = cleanName.toLowerCase();
    if (!key) continue;

    const weight = getPriorityTierWeight(rawStr, schema);
    const existing = byCleanKey.get(key);
    if (!existing || weight > existing.weight) {
      byCleanKey.set(key, { item, weight });
    }
  }

  return Array.from(byCleanKey.values()).map((entry) => entry.item);
}

export function filterBlueprintModArtifacts<T = any>(
  rawList: T[] | undefined | null,
  activeGameSchema?: any
): T[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const schema = activeGameSchema ?? useStore.getState().activeGameSchema;
  const schemaKey: object =
    schema && typeof schema === "object" ? schema : NO_SCHEMA_SENTINEL;

  let bySchema = filteredBlueprintArtifactsCache.get(rawList);
  if (bySchema) {
    const cached = bySchema.get(schemaKey);
    if (cached) return cached as T[];
  }

  const deduped = deduplicateBlueprintArtifacts(rawList, schema);
  const result =
    deduped.length === 0
      ? []
      : deduped.filter((item) => isBlueprintModArtifact(item, schema));

  if (!bySchema) {
    bySchema = new WeakMap<object, any[]>();
    filteredBlueprintArtifactsCache.set(rawList, bySchema);
  }
  bySchema.set(schemaKey, result);
  return result;
}

export const countBlueprintArtifacts = (
  rawList: any[] | undefined | null,
  activeGameSchema?: any
): number => {
  return filterBlueprintModArtifacts(rawList, activeGameSchema).length;
};



