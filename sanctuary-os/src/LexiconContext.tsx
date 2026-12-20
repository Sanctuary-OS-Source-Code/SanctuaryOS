import { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './utils/envUtils';
import { isRootDomain } from './utils/routingUtils';
import { mkdir, writeTextFile, remove, exists } from '@tauri-apps/plugin-fs';
import { joinLocalPath } from './utils/localTemplateInspector';
import enDefault from './lexicons/en-default.json';
import { supabase, supabaseAuth, isStandaloneFork, getBrandConfig } from './supabase';
import { useStore } from './store';
import { postDevCoreAssetSync } from './utils/devAssetSync';
import {
  applyThematicGlossaryToProse,
  getAutoTranslateDynamicPref,
  setAutoTranslateDynamicPref,
  getCachedDynamicTranslation,
  resolveTargetLanguageIso,
  translatePostedTextAsync,
} from './utils/translationEngine';
import { interpolateGlossaryTokens } from './utils/glossaryInterpolator';
export {
  CORE_GLOSSARY_TERMS,
  sanitizeLexiconMojibake,
  normalizeAllCapsForThemeCase,
  interpolateGlossaryTokens,
  type GlossaryTermDefinition,
} from './utils/glossaryInterpolator';

export const CORE_LEXICONS_CACHE_KEY = 'sanctuary_cached_core_lexicons_v1';
const MAX_CORE_LEXICON_CACHE_CHARS = 65_536;
const MAX_LEXICON_LOOKUP_CACHE_ENTRIES = 4000;

function setBoundedLexiconLookupCache<V>(cache: Map<string, V>, key: string, value: V): void {
  if (cache.size >= MAX_LEXICON_LOOKUP_CACHE_ENTRIES) {
    cache.clear();
  }
  cache.set(key, value);
}

function interpolateDynamicVars(text: string, vars?: Record<string, any>): string {
  if (!vars || typeof vars !== 'object' || typeof text !== 'string' || !text.includes('{')) {
    return text;
  }
  let out = text;
  for (const [k, v] of Object.entries(vars)) {
    if (v !== undefined && v !== null) {
      out = out.split(`{${k}}`).join(String(v));
    }
  }
  return out;
}

export function areFlatDictionariesEqual(
  a: Record<string, any> | null | undefined,
  b: Record<string, any> | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k) || a[k] !== b[k]) {
      return false;
    }
  }
  return true;
}

export function areNestedDictionariesEqual(
  a: Record<string, Record<string, any>> | null | undefined,
  b: Record<string, Record<string, any>> | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (
      !Object.prototype.hasOwnProperty.call(b, k) ||
      !areFlatDictionariesEqual(a[k], b[k])
    ) {
      return false;
    }
  }
  return true;
}

function extractSparseCoreLexiconDelta(
  dict: Record<string, any> | null | undefined,
  bundledBase: Record<string, any> | null | undefined
): Record<string, any> {
  const delta: Record<string, any> = {};
  if (!dict || typeof dict !== 'object') return delta;
  const base = bundledBase && typeof bundledBase === 'object' ? bundledBase : {};
  for (const [k, v] of Object.entries(dict)) {
    if (v === '' || v === null || v === undefined) continue;
    if (v !== base[k]) {
      delta[k] = v;
    }
  }
  return delta;
}

function buildSparseCoreLexiconCachePayload(
  entries: Record<string, Record<string, any>>,
  sanctuaryBase?: Record<string, any> | null
): Record<string, Record<string, any>> {
  const compact: Record<string, Record<string, any>> = {};
  if (entries['en-default']) {
    const defDelta = extractSparseCoreLexiconDelta(entries['en-default'], STATIC_BASE_DEFAULT);
    if (Object.keys(defDelta).length > 0) {
      compact['en-default'] = defDelta;
    }
  }
  if (entries['en-sanctuary']) {
    const baseSanc =
      sanctuaryBase && Object.keys(sanctuaryBase).length > 0
        ? sanctuaryBase
        : STATIC_BASE_DEFAULT;
    const sancDelta = extractSparseCoreLexiconDelta(entries['en-sanctuary'], baseSanc);
    if (Object.keys(sancDelta).length > 0) {
      compact['en-sanctuary'] = sancDelta;
    }
  }
  return compact;
}

const persistSparseCoreLexiconsCache = (
  entries: Record<string, Record<string, any>>,
  sanctuaryBase?: Record<string, any> | null
) => {
  try {
    const compact = buildSparseCoreLexiconCachePayload(entries, sanctuaryBase);
    if (Object.keys(compact).length === 0) {
      localStorage.removeItem(CORE_LEXICONS_CACHE_KEY);
      return;
    }
    localStorage.setItem(CORE_LEXICONS_CACHE_KEY, JSON.stringify(compact));
  } catch { }
};

const readCachedCoreLexicons = (): Record<string, Record<string, any>> => {
  try {
    const raw = localStorage.getItem(CORE_LEXICONS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    if (raw.length > MAX_CORE_LEXICON_CACHE_CHARS) {
      const compact = buildSparseCoreLexiconCachePayload(parsed, loadedEnSanctuary);
      if (Object.keys(compact).length === 0) {
        localStorage.removeItem(CORE_LEXICONS_CACHE_KEY);
      } else {
        try {
          localStorage.setItem(CORE_LEXICONS_CACHE_KEY, JSON.stringify(compact));
        } catch {
          localStorage.removeItem(CORE_LEXICONS_CACHE_KEY);
        }
      }
      return compact;
    }
    return parsed;
  } catch {
    return {};
  }
};

const readCachedSpokeBuiltinLexicons = (workspaceId: string): Record<string, Record<string, any>> => {
  try {
    if (!workspaceId || workspaceId === 'default' || workspaceId === 'default_workspace') return {};
    const raw = localStorage.getItem(`sanctuary_cached_spoke_lexicons_${workspaceId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const STATIC_BASE_DEFAULT: Record<string, any> = { ...enDefault };

let loadedEnSanctuary: Record<string, any> | null = null;
let loadedEnSims: Record<string, any> | null = null;
let loadedSimlish: Record<string, any> | null = null;

let enSanctuaryPromise: Promise<Record<string, any>> | null = null;
let enSimsPromise: Promise<Record<string, any>> | null = null;
let simlishPromise: Promise<Record<string, any>> | null = null;

export function getLoadedBuiltinLexicon(id: string): Record<string, any> | null {
  if (id === 'en-default') return STATIC_BASE_DEFAULT;
  if (id === 'en-sanctuary') return loadedEnSanctuary;
  if (id === 'en-sims') return loadedEnSims;
  if (id === 'Simlish') return loadedSimlish;
  return null;
}

export async function loadBuiltinLexiconAsync(id: string): Promise<Record<string, any>> {
  if (id === 'en-default') {
    return STATIC_BASE_DEFAULT;
  }
  if (id === 'en-sanctuary') {
    if (loadedEnSanctuary) return loadedEnSanctuary;
    if (!enSanctuaryPromise) {
      enSanctuaryPromise = import('./lexicons/en-sanctuary.json').then((mod: any) => {
        loadedEnSanctuary = (mod?.default || mod || {}) as Record<string, any>;
        return loadedEnSanctuary;
      });
    }
    return enSanctuaryPromise;
  }
  if (id === 'Simlish') {
    if (loadedSimlish && loadedEnSims) return loadedSimlish;
    if (!simlishPromise) {
      simlishPromise = Promise.all([
        import('./lexicons/en-sims.json'),
        import('./lexicons/Simlish.json'),
      ]).then(([simsMod, simlishMod]: [any, any]) => {
        if (!loadedEnSims) {
          loadedEnSims = (simsMod?.default || simsMod || {}) as Record<string, any>;
        }
        loadedSimlish = (simlishMod?.default || simlishMod || {}) as Record<string, any>;
        return loadedSimlish;
      });
    }
    return simlishPromise;
  }
  if (id === 'en-sims') {
    if (loadedEnSims) return loadedEnSims;
    if (!enSimsPromise) {
      enSimsPromise = import('./lexicons/en-sims.json').then((simsMod: any) => {
        loadedEnSims = (simsMod?.default || simsMod || {}) as Record<string, any>;
        return loadedEnSims;
      });
    }
    return enSimsPromise;
  }
  return {};
}

function buildActiveDictionary(
  lang: string,
  registry: Record<string, any>,
  builtinOverrides: Record<string, Record<string, any>>
): Record<string, any> {
  const defOvr = builtinOverrides['en-default'];
  const baseDefault = defOvr && Object.keys(defOvr).length > 0 ? { ...STATIC_BASE_DEFAULT, ...defOvr } : STATIC_BASE_DEFAULT;
  if (lang === 'en-default') {
    return baseDefault;
  }
  const sancOvr = builtinOverrides['en-sanctuary'];
  if (lang === 'en-sanctuary') {
    if (!loadedEnSanctuary && (!sancOvr || Object.keys(sancOvr).length === 0)) {
      return baseDefault;
    }
    return {
      ...baseDefault,
      ...(loadedEnSanctuary || {}),
      ...(sancOvr || {}),
    };
  }
  if (lang === 'en-sims' || lang === 'Simlish') {
    const cleanSpokeOverrides: Record<string, any> = {};
    for (const [k, v] of Object.entries(registry[lang] || {})) {
      if (v !== '' && v !== null && v !== undefined && !isKeeperLockedLexiconKey(k)) {
        cleanSpokeOverrides[k] = v;
      }
    }
    const simsOvr = builtinOverrides[lang];
    const baseSimsData =
      lang === 'Simlish'
        ? { ...(loadedEnSims || {}), ...(loadedSimlish || {}) }
        : (loadedEnSims || {});
    return {
      ...baseDefault,
      ...baseSimsData,
      ...(simsOvr || {}),
      ...cleanSpokeOverrides,
    };
  }
  if (registry[lang]) {
    const customDict = registry[lang];
    const nonEmptyCustom: Record<string, any> = {};
    for (const [k, v] of Object.entries(customDict)) {
      if (v !== '' && v !== null && v !== undefined && !isKeeperLockedLexiconKey(k)) {
        nonEmptyCustom[k] = v;
      }
    }
    return {
      ...baseDefault,
      ...nonEmptyCustom,
    };
  }
  return baseDefault;
}

export function applyBrandTextOverrides(
  text: string,
  appTitleOverride?: string
): string {
  if (typeof text !== "string" || !text) return text;
  const brand = getBrandConfig();
  const effectiveAppTitle = (appTitleOverride || brand.appTitle || "Sanctuary OS").trim();
  const effectiveOrgName = (brand.orgName || "Sanctuary Foundry").trim();
  const effectiveSupportEmail = (brand.supportEmail || "support@sanctuaryos.net").trim();
  const effectiveRpId = (brand.webauthnRpId || "sanctuaryos.net").trim();

  let out = text;
  if ((isStandaloneFork || effectiveOrgName !== "Sanctuary Foundry") && out.includes("Sanctuary Foundry")) {
    out = out.replace(/Sanctuary Foundry/g, effectiveOrgName);
  }
  if ((isStandaloneFork || effectiveAppTitle !== "Sanctuary OS") && effectiveAppTitle !== "Sanctuary OS" && out.includes("Sanctuary OS")) {
    out = out.replace(/Sanctuary OS/g, effectiveAppTitle);
  }
  if (effectiveSupportEmail && out.includes("support@sanctuaryos.gg")) {
    out = out.replace(/support@sanctuaryos\.gg/g, effectiveSupportEmail);
  }
  if (effectiveSupportEmail && effectiveSupportEmail !== "support@sanctuaryos.net" && out.includes("support@sanctuaryos.net")) {
    out = out.replace(/support@sanctuaryos\.net/g, effectiveSupportEmail);
  }
  if (effectiveRpId && effectiveRpId !== "sanctuaryos.net" && out.includes("sanctuaryos.net")) {
    out = out.replace(/sanctuaryos\.net/g, effectiveRpId);
  }
  return out;
}

export const DEFAULT_TITLE_AREA_SUBTITLES: string[] = [
  'Dont Be Evil',
  'Advise Never Dictate',
  'Chronological By Design',
  'Your System Your Sovereignty',
  'Control Your Code',
  'Cloud Not Required',
  'Your Personal Co-Pilot',
  'Update Not Required',
  "Yeeting Conflicts Since '26",
  'King Notepad++ Dethroned',
  'No Black Boxes',
  'Private By Design',
];

export interface CoreTitleAreaConfig {
  logoUrl: string;
  appTitle: string;
  subtitles: string[];
  lockedStrings: Record<string, string>;
  updatedAt?: string;
}

const INITIAL_BRAND = getBrandConfig();

export const DEFAULT_CORE_TITLE_AREA_CONFIG: CoreTitleAreaConfig = {
  logoUrl: INITIAL_BRAND.logoUrl || '/icon.png',
  appTitle: INITIAL_BRAND.appTitle || 'Sanctuary OS',
  subtitles: INITIAL_BRAND.subtitles.length > 0 ? [...INITIAL_BRAND.subtitles] : [...DEFAULT_TITLE_AREA_SUBTITLES],
  lockedStrings: {},
};

export const CORE_TITLE_AREA_STORAGE_KEY = 'sanctuary_core_title_area_config_v1';

export function readCoreTitleAreaConfig(): CoreTitleAreaConfig {
  const brand = getBrandConfig();
  const fallbackSubtitles = brand.subtitles.length > 0 ? brand.subtitles : DEFAULT_TITLE_AREA_SUBTITLES;
  try {
    const raw = localStorage.getItem(CORE_TITLE_AREA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CORE_TITLE_AREA_CONFIG, subtitles: [...fallbackSubtitles], lockedStrings: {} };
    const parsed = JSON.parse(raw);
    return {
      logoUrl: typeof parsed?.logoUrl === 'string' && parsed.logoUrl.trim() ? parsed.logoUrl.trim() : (brand.logoUrl || '/icon.png'),
      appTitle: typeof parsed?.appTitle === 'string' && parsed.appTitle.trim() ? parsed.appTitle.trim() : (brand.appTitle || 'Sanctuary OS'),
      subtitles: Array.isArray(parsed?.subtitles) && parsed.subtitles.length > 0
        ? parsed.subtitles.map((s: any) => String(s || '').trim()).filter(Boolean)
        : [...fallbackSubtitles],
      lockedStrings: parsed?.lockedStrings && typeof parsed.lockedStrings === 'object' ? { ...parsed.lockedStrings } : {},
      updatedAt: parsed?.updatedAt,
    };
  } catch {
    return { ...DEFAULT_CORE_TITLE_AREA_CONFIG, subtitles: [...fallbackSubtitles], lockedStrings: {} };
  }
}

export function isKeeperLockedLexiconKey(key: string): boolean {
  if (!key) return false;
  const k = key.toLowerCase();
  return k === 'sidebar_app_title' || k.startsWith('sidebar_app_subtitle');
}

const LexiconContext: ReturnType<typeof createContext<any>> =
  (globalThis as any).__SANCTUARY_LEXICON_CONTEXT__ ||
  ((globalThis as any).__SANCTUARY_LEXICON_CONTEXT__ = createContext<any>(null));

async function resolveVaultLexiconRoots(): Promise<{ masterVault: string; spokeVault: string }> {
  const [globalConfig, coords]: [any, any] = await Promise.all([
    invoke('get_global_config').catch(() => null),
    invoke('get_saved_coordinates').catch(() => null),
  ]);
  const spokeVault = String(coords?.vault_path || '').trim().replace(/[\\/]+$/, '');
  let masterVault = String(globalConfig?.vault_path || '').trim().replace(/[\\/]+$/, '');
  if (!masterVault && spokeVault) {
    const lastSep = Math.max(spokeVault.lastIndexOf('\\'), spokeVault.lastIndexOf('/'));
    masterVault = lastSep > 0 ? spokeVault.slice(0, lastSep) : spokeVault;
  }
  return { masterVault: masterVault || spokeVault, spokeVault };
}

export const LexiconProvider = ({ children }: any) => {
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const view = useStore((state) => state.view);
  const isConfigured = useStore((state) => state.isConfigured);
  const isWebHubRoot = !isDesktop() && isRootDomain();

  const [isHubSpaceContext, setIsHubSpaceContext] = useState<boolean>(() =>
    Boolean(
      isWebHubRoot ||
      view === 'landing' ||
      view === 'KeepersCore' ||
      !isConfigured ||
      !activeWorkspaceId ||
      activeWorkspaceId === 'default_workspace' ||
      activeWorkspaceId === 'default'
    )
  );

  useEffect(() => {
    if (
      isWebHubRoot ||
      view === 'landing' ||
      view === 'KeepersCore' ||
      !isConfigured ||
      !activeWorkspaceId ||
      activeWorkspaceId === 'default_workspace' ||
      activeWorkspaceId === 'default'
    ) {
      setIsHubSpaceContext(true);
    } else if (view !== 'settings') {
      setIsHubSpaceContext(false);
    }
  }, [isWebHubRoot, view, isConfigured, activeWorkspaceId]);

  const wsId = isHubSpaceContext
    ? 'default_workspace'
    : (activeWorkspaceId || localStorage.getItem('sanctuary_last_active_workspace') || 'default_workspace');

  const readWorkspaceStoredLexiconId = useCallback((targetWsId: string): string | null => {
    const cleanTarget = String(targetWsId || 'default_workspace').trim() || 'default_workspace';
    try {
      const direct = localStorage.getItem(`sanctuary_${cleanTarget}_lang`);
      if (direct) return direct;
      if (cleanTarget === 'default_workspace' || cleanTarget === 'default') {
        return (
          localStorage.getItem('sanctuary_default_workspace_lang') ||
          localStorage.getItem('sanctuary_default_lang') ||
          null
        );
      }
      return (
        localStorage.getItem(`sanctuary_${cleanTarget.toLowerCase()}_lang`) ||
        localStorage.getItem(`sanctuary_${cleanTarget.toUpperCase()}_lang`) ||
        null
      );
    } catch {
      return null;
    }
  }, []);

  const BUILTIN_LEXICON_IDS = new Set(['en-default', 'en-sanctuary', 'en-sims', 'Simlish']);

  const resolveGameDefaultLexicon = (schema: any, metaList?: any[]) => {
    const cleanSchemaId = String(schema?.id || '').toLowerCase().trim();
    if (
      isWebHubRoot ||
      wsId === 'default' ||
      wsId === 'default_workspace' ||
      !cleanSchemaId ||
      cleanSchemaId === 'default' ||
      cleanSchemaId === 'default_schema' ||
      cleanSchemaId === 'default_workspace'
    ) {
      return 'en-sanctuary';
    }
    if (schema?.default_lexicon) return schema.default_lexicon;
    if (schema?.lexicon_id) return schema.lexicon_id;
    if (schema?.schema_json?.default_lexicon) return schema.schema_json.default_lexicon;

    const spokeDefault = metaList?.find(
      (m: any) => m?.is_default || (!BUILTIN_LEXICON_IDS.has(m?.id) && m?.badge && m.badge !== 'Sanctuary')
    );
    if (spokeDefault?.id) {
      return spokeDefault.id;
    }

    return 'en-sanctuary';
  };

  const readRegistryFromStorage = (workspaceId: string) => {
    try {
      const globalRaw = JSON.parse(localStorage.getItem('sanctuary_global_lexicon_registry') || '{}');
      const key = `sanctuary_${workspaceId}_lexicon_registry`;
      const raw = localStorage.getItem(key);
      const wsParsed = raw ? JSON.parse(raw) : {};
      const parsed: Record<string, any> = {
        ...(typeof wsParsed === 'object' && wsParsed ? wsParsed : {}),
        ...(typeof globalRaw === 'object' && globalRaw ? globalRaw : {}),
      };
      let hadBuiltins = false;
      for (const id of BUILTIN_LEXICON_IDS) {
        if (id in parsed) {
          delete parsed[id];
          hadBuiltins = true;
        }
      }
      if (hadBuiltins) {
        try {
          localStorage.removeItem(key);
          if (Object.keys(parsed).length > 0) {
            const cleanedStr = JSON.stringify(parsed);
            localStorage.setItem(key, cleanedStr);
            localStorage.setItem('sanctuary_global_lexicon_registry', cleanedStr);
          }
        } catch { }
      }
      return parsed;
    } catch {
      return {};
    }
  };

  const saveRegistryToStorage = (workspaceId: string, reg: Record<string, any>) => {
    const key = `sanctuary_${workspaceId}_lexicon_registry`;
    const customOnly: Record<string, any> = {};
    for (const [k, v] of Object.entries(reg || {})) {
      if (!BUILTIN_LEXICON_IDS.has(k)) {
        customOnly[k] = v;
      }
    }
    if (Object.keys(customOnly).length === 0) {
      try {
        localStorage.removeItem(key);
        localStorage.removeItem('sanctuary_global_lexicon_registry');
      } catch { }
      return;
    }
    const serialized = JSON.stringify(customOnly);
    try {
      localStorage.setItem(key, serialized);
      localStorage.setItem('sanctuary_global_lexicon_registry', serialized);
    } catch (e) {
      // Free up space from any legacy bloated lexicon_registry keys across workspaces
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k.endsWith('_lexicon_registry')) {
            localStorage.removeItem(k);
          }
        }
        localStorage.setItem(key, serialized);
        localStorage.setItem('sanctuary_global_lexicon_registry', serialized);
      } catch (err) {
        console.warn('Could not persist custom lexicon registry to localStorage:', err);
      }
    }
  };

  const [useGlobalLexiconState, setUseGlobalLexiconState] = useState(() => localStorage.getItem('sanctuary_use_global_lexicon') === 'true');
  const [registry, setRegistry] = useState(() => readRegistryFromStorage(wsId));
  const [lexiconMeta, setLexiconMeta] = useState<any[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(`sanctuary_${wsId}_lexicon_meta`) || "[]");
    } catch {
      return [];
    }
  });
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const modCategories = useStore((state) => state.modCategories);
  const osRoleFromStore = useStore((state) => state.osRole);
  const [builtinOverrides, setBuiltinOverrides] = useState<Record<string, Record<string, any>>>(() => ({
    ...readCachedCoreLexicons(),
    ...readCachedSpokeBuiltinLexicons(wsId),
  }));
  const [titleAreaConfig, setTitleAreaConfig] = useState<CoreTitleAreaConfig>(() => readCoreTitleAreaConfig());

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = titleAreaConfig.appTitle || getBrandConfig().appTitle || 'Sanctuary OS';
    }
  }, [titleAreaConfig.appTitle]);
  const [previewSubtitleText, setPreviewSubtitleText] = useState<string | null>(null);
  const [previewLexiconState, setPreviewLexiconState] = useState<{
    id: string;
    name: string;
    dict: Record<string, any>;
  } | null>(null);
  const [workspaceLexiconRev, setWorkspaceLexiconRev] = useState(0);
  const [activeLangState, setActiveLangState] = useState(() => {
    const defaultLang = resolveGameDefaultLexicon(activeGameSchema, lexiconMeta);

    if (localStorage.getItem('sanctuary_use_global_lexicon') === 'true') {
      return localStorage.getItem('sanctuary_global_lang') || "en-sanctuary";
    }
    return readWorkspaceStoredLexiconId(wsId) || defaultLang;
  });
  const [builtinLoadTick, setBuiltinLoadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (
      activeLangState === 'en-sanctuary' ||
      activeLangState === 'en-sims' ||
      activeLangState === 'Simlish'
    ) {
      if (!getLoadedBuiltinLexicon(activeLangState)) {
        loadBuiltinLexiconAsync(activeLangState)
          .then(() => {
            if (!cancelled) setBuiltinLoadTick((v) => v + 1);
          })
          .catch(() => { });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [activeLangState]);

  const dictionary = useMemo(
    () => buildActiveDictionary(activeLangState, registry, builtinOverrides),
    [activeLangState, registry, builtinOverrides, builtinLoadTick]
  );

  const startLexiconPreview = useCallback(
    (id: string, name: string, rawJson: any) => {
      let parsed: any = rawJson;
      if (typeof rawJson === 'string') {
        try {
          parsed = JSON.parse(rawJson);
        } catch {
          parsed = {};
        }
      }
      if (parsed && typeof parsed.json_data === 'string') {
        try {
          parsed = JSON.parse(parsed.json_data);
        } catch { }
      } else if (parsed && parsed.json_data && typeof parsed.json_data === 'object') {
        parsed = parsed.json_data;
      } else if (parsed && parsed.lexicon_data && typeof parsed.lexicon_data === 'object') {
        parsed = parsed.lexicon_data;
      }
      const baseDefault = { ...enDefault, ...(builtinOverrides['en-default'] || {}) };
      const cleanPreview: Record<string, any> = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        if (v !== '' && v !== null && v !== undefined && !isKeeperLockedLexiconKey(k)) {
          cleanPreview[k] = v;
        }
      }
      setPreviewLexiconState({
        id: String(id),
        name: String(name || id),
        dict: { ...baseDefault, ...cleanPreview },
      });
    },
    [builtinOverrides]
  );

  const stopLexiconPreview = useCallback(() => {
    setPreviewLexiconState(null);
  }, []);

  const setUseGlobalLexicon = useCallback((val: boolean) => {
    setUseGlobalLexiconState(val);
    try { localStorage.setItem('sanctuary_use_global_lexicon', String(val)); } catch { }
    if (val) {
      const nextGlobal = localStorage.getItem('sanctuary_global_lang') || activeLangState || "en-sanctuary";
      try { localStorage.setItem('sanctuary_global_lang', nextGlobal); } catch { }
      setActiveLangState(nextGlobal);
    } else {
      const defaultLang = resolveGameDefaultLexicon(activeGameSchema, lexiconMeta);
      setActiveLangState(readWorkspaceStoredLexiconId(wsId) || defaultLang);
    }
    setWorkspaceLexiconRev((v) => v + 1);
  }, [activeGameSchema, lexiconMeta, wsId, activeLangState, readWorkspaceStoredLexiconId]);

  const setActiveLang = useCallback((lang: string) => {
    setPreviewLexiconState(null);
    setActiveLangState(lang);
    try {
      if (useGlobalLexiconState) {
        localStorage.setItem('sanctuary_global_lang', lang);
      } else {
        localStorage.setItem(`sanctuary_${wsId}_lang`, lang);
      }
    } catch { }
    setWorkspaceLexiconRev((v) => v + 1);
  }, [useGlobalLexiconState, wsId]);

  const setGlobalLexiconId = useCallback((lang: string) => {
    setPreviewLexiconState(null);
    try {
      localStorage.setItem('sanctuary_global_lang', lang);
    } catch { }
    if (useGlobalLexiconState) {
      setActiveLangState(lang);
    }
    setWorkspaceLexiconRev((v) => v + 1);
  }, [useGlobalLexiconState]);

  const getWorkspaceLexiconId = useCallback((targetWsId: string): string | null => {
    return readWorkspaceStoredLexiconId(targetWsId);
  }, [readWorkspaceStoredLexiconId, workspaceLexiconRev]);

  const setWorkspaceLexiconId = useCallback((targetWsId: string, lang: string | null) => {
    const cleanTarget = String(targetWsId || 'default_workspace').trim() || 'default_workspace';
    setPreviewLexiconState(null);
    try {
      if (!lang || lang === '__auto__') {
        localStorage.removeItem(`sanctuary_${cleanTarget}_lang`);
        if (cleanTarget === 'default_workspace' || cleanTarget === 'default') {
          localStorage.removeItem('sanctuary_default_workspace_lang');
          localStorage.removeItem('sanctuary_default_lang');
        } else {
          localStorage.removeItem(`sanctuary_${cleanTarget.toLowerCase()}_lang`);
          localStorage.removeItem(`sanctuary_${cleanTarget.toUpperCase()}_lang`);
        }
        if (!useGlobalLexiconState && cleanTarget.toLowerCase() === wsId.toLowerCase()) {
          const fallbackDefault =
            cleanTarget === 'default_workspace' || cleanTarget === 'default'
              ? 'en-sanctuary'
              : resolveGameDefaultLexicon(activeGameSchema, lexiconMeta);
          setActiveLangState(fallbackDefault);
        }
      } else {
        localStorage.setItem(`sanctuary_${cleanTarget}_lang`, lang);
        if (cleanTarget === 'default_workspace' || cleanTarget === 'default') {
          localStorage.setItem('sanctuary_default_workspace_lang', lang);
          localStorage.setItem('sanctuary_default_lang', lang);
        } else {
          if (localStorage.getItem(`sanctuary_${cleanTarget.toLowerCase()}_lang`) !== null) {
            localStorage.setItem(`sanctuary_${cleanTarget.toLowerCase()}_lang`, lang);
          }
          if (localStorage.getItem(`sanctuary_${cleanTarget.toUpperCase()}_lang`) !== null) {
            localStorage.setItem(`sanctuary_${cleanTarget.toUpperCase()}_lang`, lang);
          }
        }
        if (!useGlobalLexiconState && cleanTarget.toLowerCase() === wsId.toLowerCase()) {
          setActiveLangState(lang);
        }
      }
    } catch { }
    setWorkspaceLexiconRev((v) => v + 1);
  }, [useGlobalLexiconState, wsId, activeGameSchema, lexiconMeta]);

  // When workspace changes, hydrate from local storage
  useEffect(() => {
    const nextReg = readRegistryFromStorage(wsId);
    setRegistry((prev: any) => (JSON.stringify(prev) === JSON.stringify(nextReg) ? prev : nextReg));
    setBuiltinOverrides((prev) => {
      const nextBuiltins = {
        ...readCachedCoreLexicons(),
        ...readCachedSpokeBuiltinLexicons(wsId),
      };
      return JSON.stringify(prev) === JSON.stringify(nextBuiltins) ? prev : nextBuiltins;
    });
    let parsedMeta: any[] = [];
    try {
      parsedMeta = JSON.parse(localStorage.getItem(`sanctuary_${wsId}_lexicon_meta`) || "[]");
      setLexiconMeta((prev) => (JSON.stringify(prev) === JSON.stringify(parsedMeta) ? prev : parsedMeta));
    } catch {
      setLexiconMeta((prev) => (prev.length === 0 ? prev : []));
    }
    if (!useGlobalLexiconState) {
      const defaultLang = resolveGameDefaultLexicon(activeGameSchema, parsedMeta);
      const nextLang = readWorkspaceStoredLexiconId(wsId) || defaultLang;
      setActiveLangState((prev: string) => (prev === nextLang ? prev : nextLang));
    }
  }, [wsId, useGlobalLexiconState, activeGameSchema, readWorkspaceStoredLexiconId]);

  useEffect(() => {
    const handleLiveLexiconUpdate = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail?.id || !detail?.lexiconData) return;
      const { id, lexiconData } = detail;
      if (BUILTIN_LEXICON_IDS.has(id)) {
        setBuiltinOverrides((prev) => ({ ...prev, [id]: lexiconData }));
        try {
          if (id === 'en-default' || id === 'en-sanctuary') {
            const cachedCore = readCachedCoreLexicons();
            cachedCore[id] = lexiconData;
            if (id === 'en-sanctuary' && !loadedEnSanctuary) {
              void loadBuiltinLexiconAsync('en-sanctuary').then((bundled) =>
                persistSparseCoreLexiconsCache(cachedCore, bundled)
              );
            } else {
              persistSparseCoreLexiconsCache(cachedCore, loadedEnSanctuary);
            }
          } else if (wsId && wsId !== 'default' && wsId !== 'default_workspace') {
            const cachedSpoke = readCachedSpokeBuiltinLexicons(wsId);
            cachedSpoke[id] = lexiconData;
            localStorage.setItem(`sanctuary_cached_spoke_lexicons_${wsId}`, JSON.stringify(cachedSpoke));
          }
        } catch { }
      } else {
        setRegistry((prev: any) => {
          const next = { ...prev, [id]: lexiconData };
          saveRegistryToStorage(wsId, next);
          return next;
        });
      }
      setLexiconMeta((prev) => {
        const existsIdx = prev.findIndex((m: any) => m.id === id);
        const nextEntry = {
          id,
          name: lexiconData._meta_name || id,
          badge: lexiconData._meta_badge || "Sanctuary",
          version: lexiconData._meta_version || 1,
          lang: lexiconData._meta_lang || "English",
          is_default: Boolean(lexiconData._meta_default),
        };
        if (existsIdx >= 0) {
          const copy = [...prev];
          copy[existsIdx] = { ...copy[existsIdx], ...nextEntry };
          return copy;
        }
        return [...prev, nextEntry];
      });
    };
    window.addEventListener("sanctuary-lexicon-updated", handleLiveLexiconUpdate);
    return () => window.removeEventListener("sanctuary-lexicon-updated", handleLiveLexiconUpdate);
  }, [wsId]);

  // Sync Core OS Title Area & Brand Config from Keepers Hub (supabaseAuth) — isolated from Lexicons
  useEffect(() => {
    const syncCoreTitleAreaFromHub = async () => {
      try {
        if (!navigator.onLine || localStorage.getItem('sanctuary_local_only') === 'true') return;
        const client = supabaseAuth || supabase;
        const { data } = await client
          .from('keeper_system_broadcasts')
          .select('message, created_at')
          .eq('category', 'CoreTitleAreaConfig')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (data && data.message) {
          const parsed = JSON.parse(data.message);
          const nextConfig: CoreTitleAreaConfig = {
            logoUrl: typeof parsed?.logoUrl === 'string' && parsed.logoUrl.trim() ? parsed.logoUrl.trim() : '/icon.png',
            appTitle: typeof parsed?.appTitle === 'string' && parsed.appTitle.trim() ? parsed.appTitle.trim() : 'Sanctuary OS',
            subtitles: Array.isArray(parsed?.subtitles) && parsed.subtitles.length > 0
              ? parsed.subtitles.map((s: any) => String(s || '').trim()).filter(Boolean)
              : [...DEFAULT_TITLE_AREA_SUBTITLES],
            lockedStrings: parsed?.lockedStrings && typeof parsed.lockedStrings === 'object' ? { ...parsed.lockedStrings } : {},
            updatedAt: parsed?.updatedAt || data.created_at,
          };
          setTitleAreaConfig((prev) =>
            JSON.stringify({ ...prev, updatedAt: undefined }) ===
              JSON.stringify({ ...nextConfig, updatedAt: undefined })
              ? prev
              : nextConfig
          );
          try {
            localStorage.setItem(CORE_TITLE_AREA_STORAGE_KEY, JSON.stringify(nextConfig));
          } catch { }
        }
      } catch {
        // Fallback to cached/default Title Area config
      }
    };
    syncCoreTitleAreaFromHub();

    const handleTitleAreaEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && typeof detail === 'object') {
        setTitleAreaConfig(detail as CoreTitleAreaConfig);
      } else {
        setTitleAreaConfig(readCoreTitleAreaConfig());
      }
    };
    window.addEventListener('sanctuary-title-area-updated', handleTitleAreaEvent);
    return () => window.removeEventListener('sanctuary-title-area-updated', handleTitleAreaEvent);
  }, []);

  const saveTitleAreaConfig = useCallback(async (updates: Partial<CoreTitleAreaConfig>): Promise<CoreTitleAreaConfig> => {
    const current = readCoreTitleAreaConfig();
    const cleanedSubtitles = Array.isArray(updates.subtitles)
      ? updates.subtitles.map((s) => String(s || '').trim()).filter(Boolean)
      : current.subtitles;
    const nextConfig: CoreTitleAreaConfig = {
      logoUrl: updates.logoUrl !== undefined ? (String(updates.logoUrl || '').trim() || '/icon.png') : current.logoUrl,
      appTitle: updates.appTitle !== undefined ? (String(updates.appTitle || '').trim() || 'Sanctuary OS') : current.appTitle,
      subtitles: cleanedSubtitles.length > 0 ? cleanedSubtitles : [...DEFAULT_TITLE_AREA_SUBTITLES],
      lockedStrings: updates.lockedStrings !== undefined ? { ...updates.lockedStrings } : { ...current.lockedStrings },
      updatedAt: new Date().toISOString(),
    };

    setTitleAreaConfig(nextConfig);
    try {
      localStorage.setItem(CORE_TITLE_AREA_STORAGE_KEY, JSON.stringify(nextConfig));
    } catch { }
    window.dispatchEvent(new CustomEvent('sanctuary-title-area-updated', { detail: nextConfig }));

    try {
      const client = supabaseAuth || supabase;
      const payloadStr = JSON.stringify(nextConfig);
      const { data: existing } = await client
        .from('keeper_system_broadcasts')
        .select('id')
        .eq('category', 'CoreTitleAreaConfig')
        .limit(1)
        .maybeSingle();

      if (existing?.id) {
        await client
          .from('keeper_system_broadcasts')
          .update({
            title: 'CORE_OS_TITLE_AREA_CONFIG',
            message: payloadStr,
            target_audience: 'Internal_TitleArea',
            is_active: false,
            is_pinned: false,
          })
          .eq('id', existing.id);
      } else {
        await client.from('keeper_system_broadcasts').insert([
          {
            title: 'CORE_OS_TITLE_AREA_CONFIG',
            category: 'CoreTitleAreaConfig',
            message: payloadStr,
            target_audience: 'Internal_TitleArea',
            is_active: false,
            is_pinned: false,
          },
        ]);
      }
    } catch (err) {
      console.error('Failed to sync Core Title Area config to Hub:', err);
    }

    return nextConfig;
  }, []);


  useEffect(() => {
    const scanVault = async () => {
      try {
        if (!isDesktop()) return;
        const { masterVault, spokeVault } = await resolveVaultLexiconRoots();
        if (!masterVault) return;
        const lexiconsDir = joinLocalPath(masterVault, 'Data', 'Lexicons');
        const candidateBases = [
          masterVault,
          spokeVault && spokeVault.toLowerCase() !== masterVault.toLowerCase() ? spokeVault : null,
        ].filter((v): v is string => Boolean(v));

        let localUpdates: any = {};
        let hasLocalUpdates = false;

        for (const candidateBase of candidateBases) {
          const entries = await invoke<Array<{ file_name: string; path: string; content: string }>>(
            'scan_vault_lexicons',
            { vaultPath: candidateBase }
          ).catch(() => []);
          for (const entry of entries) {
            try {
              const langCode = entry.file_name.replace(/\.json$/i, '');
              const parsed = JSON.parse(entry.content);
              localUpdates[langCode] = parsed;
              hasLocalUpdates = true;
              if (candidateBase !== masterVault) {
                await mkdir(lexiconsDir, { recursive: true }).catch(() => { });
                await writeTextFile(joinLocalPath(lexiconsDir, entry.file_name), JSON.stringify(parsed, null, 2)).catch(() => { });
              }
            } catch {}
          }
        }

        if (hasLocalUpdates) {
          setRegistry((prev: any) => {
            const newReg = { ...prev, ...localUpdates };
            saveRegistryToStorage(wsId, newReg);
            return newReg;
          });
        }
      } catch (err) {
        console.error("Failed to scan vault lexicons:", err);
      }
    };
    scanVault();
  }, [wsId]);

  const lastLexiconSyncSigRef = useRef<string>("");

  useEffect(() => {
    const syncSig = `${wsId || 'default'}::${String(osRoleFromStore || 'citizen').toLowerCase()}`;
    if (lastLexiconSyncSigRef.current === syncSig) return;

    let cancelled = false;
    let idleId: number | null = null;

    const syncMasterLexicons = async () => {
      if (cancelled) return;
      try {
        if (!navigator.onLine || localStorage.getItem("sanctuary_local_only") === "true") return;

        const osRole = useStore.getState().osRole;
        const isKeeper = osRole === "keeper";
        const isSpokeWorkspace = Boolean(wsId && wsId !== "default" && wsId !== "default_workspace");

        // 1. Pull Core Hub Lexicons (en-default & en-sanctuary) for ALL users; bundled JSONs are strictly offline fallbacks.
        const osPromise = supabaseAuth
          .from('sanctuary_lexicons')
          .select('id, name, badge, version, lexicon_data')
          .in('id', ['en-default', 'en-sanctuary']);

        // 2. Pull Spoke Lexicons ONLY when mounted on a Spoke workspace (no dev auto-sync).
        const gamePromise = isSpokeWorkspace
          ? supabase.from('sanctuary_lexicons').select('id, name, badge, version, lexicon_data')
          : Promise.resolve({ data: [] as any[], error: null as any });

        const [osRes, gameRes] = await Promise.all([osPromise, gamePromise]);
        if (cancelled) return;
        lastLexiconSyncSigRef.current = syncSig;

        if (osRes.error && osRes.error.code !== '42P01') {
          console.warn("Core Hub lexicons fetch warning:", osRes.error);
        }
        if (gameRes.error && gameRes.error.code !== '42P01') {
          console.warn("Spoke lexicons fetch warning:", gameRes.error);
        }

        const coreRows = Array.isArray(osRes.data)
          ? osRes.data.filter((r: any) => r?.id === 'en-default' || r?.id === 'en-sanctuary')
          : [];
        const spokeRows = Array.isArray(gameRes.data)
          ? gameRes.data.filter((r: any) => r?.id && r.id !== 'en-default' && r.id !== 'en-sanctuary')
          : [];

        const coreOverridesUpdate: Record<string, Record<string, any>> = {
          ...readCachedCoreLexicons(),
        };

        for (const row of coreRows) {
          const cloudDict =
            row.lexicon_data && typeof row.lexicon_data === 'object'
              ? { ...row.lexicon_data }
              : {};

          if (import.meta.env.DEV) {
            const baseEnDefault = enDefault as Record<string, any>;
            const localBundled: Record<string, any> =
              row.id === 'en-default'
                ? baseEnDefault
                : await loadBuiltinLexiconAsync('en-sanctuary');

            const mergedDict: Record<string, any> = {};
            let cloudNeedsSync = false;

            if (row.id === 'en-default') {
              for (const [k, v] of Object.entries(localBundled)) {
                mergedDict[k] = k in cloudDict && cloudDict[k] !== '' && cloudDict[k] !== null ? cloudDict[k] : v;
                if (!(k in cloudDict)) cloudNeedsSync = true;
              }
              for (const [k, v] of Object.entries(cloudDict)) {
                if ((k.startsWith('_meta') || k.startsWith('term_')) && v !== '' && v !== null) {
                  mergedDict[k] = v;
                } else if (!(k in localBundled)) {
                  cloudNeedsSync = true;
                }
              }
            } else {
              // Sparse delta mode for en-sanctuary: store only genuine overrides over en-default
              const candidate = { ...localBundled, ...cloudDict };
              for (const [k, v] of Object.entries(candidate)) {
                if (v === '' || v === null || v === undefined) {
                  if (k in cloudDict) cloudNeedsSync = true;
                  continue;
                }
                if (k.startsWith('_meta') || k.startsWith('term_') || k.startsWith('icon_')) {
                  mergedDict[k] = v;
                  if (!(k in cloudDict)) cloudNeedsSync = true;
                  continue;
                }
                if (!(k in baseEnDefault) || v === baseEnDefault[k]) {
                  if (k in cloudDict) cloudNeedsSync = true;
                  continue;
                }
                mergedDict[k] = v;
                if (!(k in cloudDict)) cloudNeedsSync = true;
              }
            }

            if (cloudNeedsSync && isKeeper) {
              await supabaseAuth.from('sanctuary_lexicons').upsert({
                id: row.id,
                name: row.name || (row.id === 'en-default' ? 'Standard English' : 'Sanctuary OS'),
                badge: row.badge || 'Sanctuary',
                version: row.version || 1,
                lexicon_data: mergedDict,
                updated_at: new Date().toISOString(),
              } as any);
            }

            const diskPayload: Record<string, any> = { ...mergedDict };
            for (const k of Object.keys(diskPayload)) {
              if (k.startsWith('_meta') && !(k in localBundled)) {
                delete diskPayload[k];
              }
            }
            // Only POST 650KB core_lexicon payload to Vite disk sync if at least one key actually differs
            if (!areFlatDictionariesEqual(diskPayload, localBundled)) {
              await postDevCoreAssetSync({
                kind: 'core_lexicon',
                id: row.id,
                content: diskPayload,
              });
            }

            const bundledBase =
              row.id === 'en-default' ? STATIC_BASE_DEFAULT : localBundled;
            coreOverridesUpdate[row.id] = extractSparseCoreLexiconDelta(mergedDict, bundledBase);
          } else {
            const bundledBase =
              row.id === 'en-default'
                ? STATIC_BASE_DEFAULT
                : await loadBuiltinLexiconAsync('en-sanctuary');
            coreOverridesUpdate[row.id] = extractSparseCoreLexiconDelta(cloudDict, bundledBase);
          }
        }

        // In DEV mode, if Core Hub didn't have en-default or en-sanctuary yet and user is Keeper, seed from local template.
        if (import.meta.env.DEV && isKeeper) {
          for (const coreId of ['en-default', 'en-sanctuary'] as const) {
            if (!coreRows.some((r: any) => r.id === coreId)) {
              const localBundled: Record<string, any> =
                coreId === 'en-default'
                  ? (enDefault as Record<string, any>)
                  : await loadBuiltinLexiconAsync('en-sanctuary');
              if (Object.keys(localBundled).length > 0) {
                await supabaseAuth.from('sanctuary_lexicons').upsert({
                  id: coreId,
                  name: coreId === 'en-default' ? 'Standard English' : 'Sanctuary OS',
                  badge: 'Sanctuary',
                  version: 1,
                  lexicon_data: localBundled,
                  updated_at: new Date().toISOString(),
                } as any);
                coreOverridesUpdate[coreId] = {};
              }
            }
          }
        }

        const bundledSanctuaryForCache =
          loadedEnSanctuary ||
          (coreOverridesUpdate['en-sanctuary'] ? await loadBuiltinLexiconAsync('en-sanctuary') : null);
        persistSparseCoreLexiconsCache(coreOverridesUpdate, bundledSanctuaryForCache);

        const spokeBuiltinOverrides: Record<string, Record<string, any>> = isSpokeWorkspace
          ? { ...readCachedSpokeBuiltinLexicons(wsId) }
          : {};
        const cloudUpdates: Record<string, any> = {};

        for (const row of spokeRows) {
          if (!row?.id || !row.lexicon_data || typeof row.lexicon_data !== 'object') continue;
          if (BUILTIN_LEXICON_IDS.has(row.id)) {
            spokeBuiltinOverrides[row.id] = row.lexicon_data;
          } else {
            cloudUpdates[row.id] = row.lexicon_data;
          }
        }

        if (isSpokeWorkspace && Object.keys(spokeBuiltinOverrides).length > 0) {
          try {
            localStorage.setItem(
              `sanctuary_cached_spoke_lexicons_${wsId}`,
              JSON.stringify(spokeBuiltinOverrides)
            );
          } catch { }
        }

        if (cancelled) return;
        setBuiltinOverrides((prev) => {
          const next = {
            ...coreOverridesUpdate,
            ...spokeBuiltinOverrides,
          };
          return areNestedDictionariesEqual(prev, next) ? prev : next;
        });

        if (Object.keys(cloudUpdates).length > 0) {
          setRegistry((prev: any) => {
            const newReg = { ...prev, ...cloudUpdates };
            if (areNestedDictionariesEqual(prev, newReg)) return prev;
            saveRegistryToStorage(wsId, newReg);
            return newReg;
          });
        }

        const combinedRows = [...spokeRows, ...coreRows];
        if (combinedRows.length > 0) {
          const data = Array.from(new Map(combinedRows.map((item: any) => [item.id, item])).values());
          const meta = data.map((d: any) => ({
            id: d.id,
            name: d.name,
            badge: d.badge,
            version: d.version,
            lang: d.lexicon_data?._meta_lang || 'English',
            is_default: Boolean(d.lexicon_data?._meta_default || d.is_default),
          }));
          try {
            localStorage.setItem(`sanctuary_${wsId}_lexicon_meta`, JSON.stringify(meta));
          } catch { }
          setLexiconMeta((prev) => (JSON.stringify(prev) === JSON.stringify(meta) ? prev : meta));

          if (!useGlobalLexiconState && !readWorkspaceStoredLexiconId(wsId)) {
            const currentSchema = useStore.getState().activeGameSchema;
            const resolvedDefault = resolveGameDefaultLexicon(currentSchema, meta);
            if (resolvedDefault) {
              setActiveLangState(resolvedDefault);
            }
          }
        }
      } catch (err) {
        console.error("Failed to sync master lexicons:", err);
      }
    };

    // Defer cloud lexicon sync off critical first paint (bundled en-default + cached sparse deltas already render frame 0)
    const timer = window.setTimeout(() => {
      const w = window as any;
      if (typeof w.requestIdleCallback === 'function') {
        idleId = w.requestIdleCallback(() => syncMasterLexicons(), { timeout: 2000 });
      } else {
        syncMasterLexicons();
      }
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (idleId !== null && typeof (window as any).cancelIdleCallback === 'function') {
        (window as any).cancelIdleCallback(idleId);
      }
    };
  }, [wsId, osRoleFromStore]);

  const emojiRegex = /[\u{1F300}-\u{1F5FF}\u{1F900}-\u{1F9FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{1F191}-\u{1F251}\u{1F004}\u{1F0CF}\u{1F170}-\u{1F171}\u{1F17E}-\u{1F17F}\u{1F18E}\u{3030}\u{2B50}\u{2B55}\u{2934}\u{2935}\u{2B05}\u{2B06}\u{2B07}\u{2B1B}\u{2B1C}\u{2B50}\u{2B55}\u{231A}\u{231B}\u{2328}\u{23CF}\u{23E9}-\u{23F3}\u{23F8}-\u{23FA}\u{24C2}]/u;

  const schemaFallbackMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (activeGameSchema?.lexicon_defaults && typeof activeGameSchema.lexicon_defaults === 'object') {
      for (const [k, v] of Object.entries(activeGameSchema.lexicon_defaults)) {
        if (typeof v === 'string' && v.trim()) {
          map[k] = v;
        }
      }
    }
    const cats = Array.isArray(modCategories) ? modCategories : [];
    for (const c of cats) {
      if (!c || typeof c !== 'object') continue;
      const catLabel = c.label || c.id;
      if (c.lexicon_key && catLabel) {
        map[c.lexicon_key] = catLabel;
      }
      if (c.icon_key && c.icon) {
        map[c.icon_key] = c.icon;
      }
      if (Array.isArray(c.subcategories)) {
        for (const sub of c.subcategories) {
          if (!sub || typeof sub !== 'object') continue;
          const subLabel = sub.label || sub.id;
          if (sub.lexicon_key && subLabel) {
            map[sub.lexicon_key] = subLabel;
          }
        }
      }
    }
    return map;
  }, [activeGameSchema, modCategories]);

  const effectiveDictionary = previewLexiconState ? previewLexiconState.dict : dictionary;
  const effectiveLangState = previewLexiconState ? previewLexiconState.name : activeLangState;

  const tCache = useMemo(
    () => new Map<string, string>(),
    [effectiveDictionary, schemaFallbackMap, effectiveLangState, titleAreaConfig, previewSubtitleText]
  );

  const t = useCallback((key: string, fallback?: string, vars?: Record<string, any>) => {
    const cacheKey = `${key}\x00${fallback ?? ''}`;
    const cached = tCache.get(cacheKey);
    if (cached !== undefined) {
      return vars ? interpolateDynamicVars(cached, vars) : cached;
    }

    const commit = (rawRes: any) => {
      const strRes = typeof rawRes === 'string' ? rawRes : String(rawRes ?? '');
      setBoundedLexiconLookupCache(tCache, cacheKey, strRes);
      return vars ? interpolateDynamicVars(strRes, vars) : strRes;
    };

    if (!key) {
      const res = fallback ? applyBrandTextOverrides(interpolateGlossaryTokens(fallback, effectiveDictionary, effectiveLangState), titleAreaConfig.appTitle) : "";
      return commit(res);
    }

    // 1. Dedicated Core Title Area System (ONLY Title & Subtitles are isolated from Lexicon files & locked from Spokes)
    if (key === "sidebar_app_title") {
      const res = titleAreaConfig.appTitle || getBrandConfig().appTitle || "Sanctuary OS";
      return commit(res);
    }
    if (key.startsWith("sidebar_app_subtitle_")) {
      if (previewSubtitleText) return vars ? interpolateDynamicVars(previewSubtitleText, vars) : previewSubtitleText;
      const brandSubs = getBrandConfig().subtitles;
      const fallbackSubs = brandSubs.length > 0 ? brandSubs : DEFAULT_TITLE_AREA_SUBTITLES;
      const list =
        Array.isArray(titleAreaConfig.subtitles) && titleAreaConfig.subtitles.length > 0
          ? titleAreaConfig.subtitles
          : fallbackSubs;
      const num = parseInt(key.replace("sidebar_app_subtitle_", ""), 10);
      const idx = Number.isFinite(num) && num > 0 ? (num - 1) % list.length : 0;
      const res = list[idx] || fallbackSubs[0];
      return commit(res);
    }

    let val = effectiveDictionary[key];
    if (typeof val === "string" && val.startsWith("[") && val.endsWith("]")) {
      val = undefined;
    }

    if (val === undefined || val === "") {
      val = schemaFallbackMap[key];
    }
    if (val === undefined || val === "") {
      val = (enDefault as any)[key];
    }

    if (val !== undefined && val !== "") {
      if (key === "wf_hub_title" && val === "Dev Operations") {
        val = "Wayfinder Operations";
      } else if (key === "sidebar_wayfinder_tools" && (val === "Dev" || val === "Dev Tools")) {
        val = "Wayfinder";
      } else if (key === "supporter_keepers_title" && (val === "Sanctuary OS (Keepers Core)" || val === "Sanctuary Foundry (Keepers Core)")) {
        val = getBrandConfig().orgName || "Sanctuary Foundry";
      } else if (key === "sanctuary_foundry" && isStandaloneFork) {
        val = getBrandConfig().orgName || val;
      } else if (key === "icon_architecture" && val === "structure") {
        val = "architecture";
      }
      const isIconOrEmoteKey =
        key.startsWith('icon_') ||
        key.endsWith('_icon') ||
        key.includes('_icon_') ||
        key.startsWith('emote_');
      if (emojiRegex.test(val) && isIconOrEmoteKey) {
        return commit("");
      }
      const res =
        key === "forge_case_upper"
          ? String(val)
          : typeof val === "string"
            ? applyBrandTextOverrides(interpolateGlossaryTokens(val, effectiveDictionary, effectiveLangState), titleAreaConfig.appTitle)
            : val;
      return commit(res);
    }
    const isIconOrEmoteKey =
      key.startsWith('icon_') ||
      key.endsWith('_icon') ||
      key.includes('_icon_') ||
      key.startsWith('emote_');
    if (isIconOrEmoteKey) {
      const res =
        fallback && !emojiRegex.test(fallback)
          ? fallback
          : key.startsWith('icon_')
            ? key.slice(5)
            : "";
      return commit(res);
    }
    const resolvedFallback =
      fallback !== undefined
        ? fallback
        : /[\s{}]/.test(key)
          ? key
          : undefined;
    const res = resolvedFallback
      ? applyBrandTextOverrides(interpolateGlossaryTokens(resolvedFallback, effectiveDictionary, effectiveLangState), titleAreaConfig.appTitle)
      : resolvedFallback === "" || !key
        ? ""
        : `[${key}]`;
    return commit(res);
  }, [tCache, effectiveDictionary, schemaFallbackMap, effectiveLangState, titleAreaConfig, previewSubtitleText]);

  const importLexicon = useCallback((json: any, langCode: string) => {
    setPreviewLexiconState(null);
    setRegistry((prev: any) => {
      const updated = { ...prev, [langCode]: json };
      saveRegistryToStorage(wsId, updated);
      return updated;
    });
    setActiveLang(langCode);

    (async () => {
      try {
        if (!isDesktop()) return;
        const { masterVault } = await resolveVaultLexiconRoots();
        if (masterVault) {
          const lexiconsDir = joinLocalPath(masterVault, 'Data', 'Lexicons');
          await mkdir(lexiconsDir, { recursive: true });
          await writeTextFile(joinLocalPath(lexiconsDir, `${langCode}.json`), JSON.stringify(json, null, 2));
        }
      } catch (err) { console.error("Failed to save lexicon to vault:", err); }
    })();
  }, [wsId, setActiveLang]);

  const deleteLexicon = useCallback((langCode: string) => {
    setRegistry((prev: any) => {
      const { [langCode]: removed, ...remaining } = prev;
      saveRegistryToStorage(wsId, remaining);
      return remaining;
    });
    if (activeLangState === langCode) setActiveLang("en-sanctuary");

    (async () => {
      try {
        if (!isDesktop()) return;
        const { masterVault, spokeVault } = await resolveVaultLexiconRoots();
        for (const base of [masterVault, spokeVault].filter(Boolean)) {
          const filePath = joinLocalPath(base, 'Data', 'Lexicons', `${langCode}.json`);
          if (await exists(filePath)) await remove(filePath);
        }
      } catch (err) { console.error("Failed to delete lexicon from vault:", err); }
    })();
  }, [wsId, activeLangState, setActiveLang]);

  const rawLogoUrl = titleAreaConfig.logoUrl || '/icon.png';
  const osLogoUrl =
    rawLogoUrl === '/icon.png' || rawLogoUrl.startsWith('/icon.png?')
      ? '/icon.png?v=sovereign_v7'
      : rawLogoUrl;
  const [autoTranslateDynamic, setAutoTranslateDynamicState] = useState<boolean>(() =>
    getAutoTranslateDynamicPref()
  );
  const [translationTick, setTranslationTick] = useState(0);

  useEffect(() => {
    const onTranslationReady = () => {
      setTranslationTick((v) => v + 1);
    };
    window.addEventListener('sanctuary-dynamic-translation-ready', onTranslationReady);
    return () => window.removeEventListener('sanctuary-dynamic-translation-ready', onTranslationReady);
  }, []);

  const setAutoTranslateDynamic = useCallback((val: boolean) => {
    setAutoTranslateDynamicState(val);
    setAutoTranslateDynamicPref(val);
  }, []);

  const tdCache = useMemo(
    () => new Map<string, string>(),
    [effectiveDictionary, effectiveLangState, autoTranslateDynamic, lexiconMeta, translationTick]
  );

  const td = useCallback((
    rawText: string,
    options?: { forceTranslate?: boolean; targetIso?: string; vars?: Record<string, any> }
  ): string => {
    if (!rawText || typeof rawText !== 'string') return rawText;
    const cacheKey = `${options?.forceTranslate ? '1' : '0'}\x00${options?.targetIso || ''}\x00${rawText}`;
    const hit = tdCache.get(cacheKey);
    if (hit !== undefined) {
      return options?.vars ? interpolateDynamicVars(hit, options.vars) : hit;
    }

    const interpolated = interpolateGlossaryTokens(rawText, effectiveDictionary, effectiveLangState);
    const adapted = applyThematicGlossaryToProse(interpolated, effectiveDictionary, effectiveLangState);
    const shouldCloudTranslate = Boolean(options?.forceTranslate || autoTranslateDynamic);
    if (!shouldCloudTranslate) {
      setBoundedLexiconLookupCache(tdCache, cacheKey, adapted);
      return options?.vars ? interpolateDynamicVars(adapted, options.vars) : adapted;
    }

    const targetIso =
      options?.targetIso ||
      resolveTargetLanguageIso(
        effectiveLangState,
        effectiveDictionary,
        lexiconMeta,
        Boolean(options?.forceTranslate)
      );

    if (!targetIso || targetIso === 'en') {
      setBoundedLexiconLookupCache(tdCache, cacheKey, adapted);
      return options?.vars ? interpolateDynamicVars(adapted, options.vars) : adapted;
    }

    const cached = getCachedDynamicTranslation(adapted, targetIso);
    if (cached !== null) {
      setBoundedLexiconLookupCache(tdCache, cacheKey, cached);
      return options?.vars ? interpolateDynamicVars(cached, options.vars) : cached;
    }

    translatePostedTextAsync(adapted, targetIso);
    setBoundedLexiconLookupCache(tdCache, cacheKey, adapted);
    return options?.vars ? interpolateDynamicVars(adapted, options.vars) : adapted;
  }, [tdCache, effectiveDictionary, effectiveLangState, autoTranslateDynamic, lexiconMeta]);

  const translateDynamicAsync = useCallback(async (
    rawText: string,
    targetIso?: string
  ): Promise<string> => {
    if (!rawText || typeof rawText !== 'string') return rawText;
    const interpolated = interpolateGlossaryTokens(rawText, effectiveDictionary, effectiveLangState);
    const adapted = applyThematicGlossaryToProse(interpolated, effectiveDictionary, effectiveLangState);
    const resolvedIso =
      targetIso || resolveTargetLanguageIso(effectiveLangState, effectiveDictionary, lexiconMeta, true);
    if (!resolvedIso || resolvedIso === 'en') return adapted;
    return translatePostedTextAsync(adapted, resolvedIso);
  }, [effectiveDictionary, effectiveLangState, lexiconMeta]);

  const previewLexiconId = previewLexiconState?.id || null;
  const previewLexiconName = previewLexiconState?.name || null;
  const globalLexiconId = useMemo(
    () => localStorage.getItem('sanctuary_global_lang') || activeLangState || 'en-sanctuary',
    [activeLangState, workspaceLexiconRev]
  );

  const lexiconContextValue = useMemo(
    () => ({
      t,
      td,
      translateDynamicAsync,
      autoTranslateDynamic,
      setAutoTranslateDynamic,
      activeLang: activeLangState,
      setActiveLang,
      importLexicon,
      deleteLexicon,
      registry,
      lexiconMeta,
      useGlobalLexicon: useGlobalLexiconState,
      setUseGlobalLexicon,
      globalLexiconId,
      setGlobalLexiconId,
      getWorkspaceLexiconId,
      setWorkspaceLexiconId,
      activeSpaceKey: wsId,
      osLogoUrl,
      titleAreaConfig,
      saveTitleAreaConfig,
      previewSubtitleText,
      setPreviewSubtitleText,
      previewLexiconId,
      previewLexiconName,
      startLexiconPreview,
      stopLexiconPreview,
    }),
    [
      t,
      td,
      translateDynamicAsync,
      autoTranslateDynamic,
      setAutoTranslateDynamic,
      activeLangState,
      setActiveLang,
      importLexicon,
      deleteLexicon,
      registry,
      lexiconMeta,
      useGlobalLexiconState,
      setUseGlobalLexicon,
      globalLexiconId,
      setGlobalLexiconId,
      getWorkspaceLexiconId,
      setWorkspaceLexiconId,
      wsId,
      osLogoUrl,
      titleAreaConfig,
      saveTitleAreaConfig,
      previewSubtitleText,
      previewLexiconId,
      previewLexiconName,
      startLexiconPreview,
      stopLexiconPreview,
    ]
  );

  return (
    <LexiconContext.Provider value={lexiconContextValue}>
      {children}
    </LexiconContext.Provider>
  );
};

let _fallbackCtxDictRef: Record<string, any> | null = null;
const _fallbackCtxTCache = new Map<string, string>();
const _fallbackCtxTdCache = new Map<string, string>();

export const useLexicon = () => {
  const ctx = useContext(LexiconContext);
  if (!ctx) {
    const fallbackDict = loadedEnSanctuary || STATIC_BASE_DEFAULT;
    if (_fallbackCtxDictRef !== fallbackDict) {
      _fallbackCtxDictRef = fallbackDict;
      _fallbackCtxTCache.clear();
      _fallbackCtxTdCache.clear();
    }
    return {
      t: (key: string, fallback?: string, vars?: Record<string, any>) => {
        const cacheKey = `${key}\x00${fallback ?? ''}`;
        const hit = _fallbackCtxTCache.get(cacheKey);
        if (hit !== undefined) {
          return vars ? interpolateDynamicVars(hit, vars) : hit;
        }
        if (!key) {
          const res = fallback
            ? interpolateGlossaryTokens(fallback, fallbackDict, 'en-sanctuary')
            : '';
          setBoundedLexiconLookupCache(_fallbackCtxTCache, cacheKey, res);
          return vars ? interpolateDynamicVars(res, vars) : res;
        }
        const raw =
          fallbackDict[key] ||
          (enDefault as any)[key] ||
          fallback ||
          (key.startsWith('icon_') ? key.slice(5) : key.replace(/_/g, ' '));
        const res = typeof raw === 'string'
          ? interpolateGlossaryTokens(raw, fallbackDict, 'en-sanctuary')
          : String(raw ?? '');
        setBoundedLexiconLookupCache(_fallbackCtxTCache, cacheKey, res);
        return vars ? interpolateDynamicVars(res, vars) : res;
      },
      td: (rawText: string) => {
        if (typeof rawText !== 'string' || !rawText) return rawText;
        const hit = _fallbackCtxTdCache.get(rawText);
        if (hit !== undefined) return hit;
        const res = interpolateGlossaryTokens(rawText, fallbackDict, 'en-sanctuary');
        setBoundedLexiconLookupCache(_fallbackCtxTdCache, rawText, res);
        return res;
      },
      translateDynamicAsync: async (rawText: string) => rawText,
      autoTranslateDynamic: true,
      setAutoTranslateDynamic: () => { },
      activeLang: 'en-sanctuary',
      setActiveLang: () => { },
      importLexicon: () => { },
      deleteLexicon: () => { },
      registry: {},
      lexiconMeta: [],
      useGlobalLexicon: false,
      setUseGlobalLexicon: () => { },
      globalLexiconId: 'en-sanctuary',
      setGlobalLexiconId: () => { },
      getWorkspaceLexiconId: () => null,
      setWorkspaceLexiconId: () => { },
      activeSpaceKey: 'default_workspace',
      osLogoUrl: '/icon.png',
      titleAreaConfig: DEFAULT_CORE_TITLE_AREA_CONFIG,
      saveTitleAreaConfig: async () => DEFAULT_CORE_TITLE_AREA_CONFIG,
      previewSubtitleText: null,
      setPreviewSubtitleText: () => { },
    };
  }
  return ctx;
};
