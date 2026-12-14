import { useState, useEffect, useMemo, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useLexicon, getLoadedBuiltinLexicon } from '../LexiconContext';
import { useTheme, DEFAULT_CORE_THEMES } from '../ThemeContext';
import { useStore } from '../store';
import { SANCTUARY_SUPABASE_GLOBAL_OPTIONS, supabaseAuth } from '../supabase';
import { isGameVisibleToClient } from '../utils/roleScopes';
import { listExternalWorkspaces } from '../utils/externalWorkspaces';

export interface AppearanceSpaceRow {
  wsKey: string;
  schemaKey: string;
  name: string;
  iconUrl?: string;
  isHub: boolean;
  isExternal: boolean;
  isActiveNow: boolean;
}

export interface SpokeLexiconMetaEntry {
  id: string;
  name: string;
  badge: string;
  version: number;
  lang: string;
  is_default: boolean;
  sample_terms?: Record<string, string>;
}

const getReadOnlySpokeClient = (url: string, anonKey: string, suffix: string) => {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const w = window as any;
  if (!w.__sanctuaryThemeClients) w.__sanctuaryThemeClients = new Map();
  const cacheKey = `${cleanUrl}::${anonKey.slice(0, 16)}`;
  if (w.__sanctuaryThemeClients.has(cacheKey)) {
    return w.__sanctuaryThemeClients.get(cacheKey);
  }
  const client = createClient(cleanUrl, anonKey.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `sb-lex-ro-${suffix}`,
    },
    global: SANCTUARY_SUPABASE_GLOBAL_OPTIONS,
  });
  w.__sanctuaryThemeClients.set(cacheKey, client);
  return client;
};

const isValidHttpUrl = (raw?: string) => {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.');
  } catch {
    return false;
  }
};

const extractSampleTerms = (rawLexData: any): Record<string, string> | undefined => {
  if (!rawLexData || typeof rawLexData !== 'object') return undefined;
  const sample: Record<string, string> = {};
  const keys = ['term_mod', 'term_vault', 'term_blueprint', 'term_mason', '_meta_language', '_meta_lang'];
  for (const k of keys) {
    if (typeof rawLexData[k] === 'string' && rawLexData[k].trim()) {
      sample[k] = rawLexData[k].trim();
    }
  }
  return Object.keys(sample).length > 0 ? sample : undefined;
};

export function cleanLexiconDisplayName(val: string): string {
  return val.includes(':') ? val.split(':')[1].trim() : val;
}

const APPEARANCE_CACHE_TTL_MS = 120_000;
let moduleCachedGames: any[] = [];
let moduleGamesFetchedAt = 0;
let moduleInflightGamesPromise: Promise<any[] | null> | null = null;
let moduleCachedSpokeMeta: Record<string, SpokeLexiconMetaEntry[]> = {};
let moduleCachedSpokeDicts: Record<string, Record<string, any>> = {};
const moduleSpokeFetchedAt = new Map<string, number>();

if (typeof window !== 'undefined') {
  window.addEventListener('sanctuary-games-updated', () => {
    moduleGamesFetchedAt = 0;
    moduleSpokeFetchedAt.clear();
  });
}

export function useAppearanceSpaces(enabled = true) {
  const {
    t,
    activeLang,
    registry,
    lexiconMeta,
    useGlobalLexicon,
    globalLexiconId,
    getWorkspaceLexiconId,
    activeSpaceKey: activeLexSpaceKey,
  } = useLexicon();

  const {
    currentTheme,
    activeThemeId,
    allThemes,
    CORE_THEMES,
    customThemes,
    devThemes,
    gameThemes,
    useGlobalTheme,
    globalThemeId,
    getWorkspaceThemeId,
    activeSpaceKey: activeThemeSpaceKey,
  } = useTheme();

  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const workspaces = useStore((state) => state.workspaces);
  const osRole = useStore((state) => state.osRole);
  const localOnly = useStore((state) => state.localOnly);

  const isKeeper = osRole === 'keeper';
  const currentSpaceKey = activeThemeSpaceKey || activeLexSpaceKey || 'default_workspace';

  const [globalGames, setGlobalGames] = useState<any[]>(() => moduleCachedGames);
  const [spokeLexiconMetaMap, setSpokeLexiconMetaMap] = useState<
    Record<string, SpokeLexiconMetaEntry[]>
  >(() => moduleCachedSpokeMeta);
  const [spokeFullDictMap, setSpokeFullDictMap] = useState<
    Record<string, Record<string, any>>
  >(() => moduleCachedSpokeDicts);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const now = Date.now();
    if (
      moduleCachedGames.length > 0 &&
      now - moduleGamesFetchedAt < APPEARANCE_CACHE_TTL_MS
    ) {
      if (globalGames !== moduleCachedGames) {
        setGlobalGames(moduleCachedGames);
      }
      return;
    }
    if (localOnly || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    if (!moduleInflightGamesPromise) {
      moduleInflightGamesPromise = Promise.resolve(
        supabaseAuth
          .from('sanctuary_games')
          .select(
            'id, name, schema_id, supabase_url, supabase_anon_key, icon, is_active, is_keepers_only, launch_stage'
          )
          .eq('is_active', true)
          .order('name')
      )
        .then(({ data }) => {
          moduleInflightGamesPromise = null;
          if (Array.isArray(data)) {
            moduleCachedGames = data;
            moduleGamesFetchedAt = Date.now();
            return data;
          }
          return null;
        })
        .catch(() => {
          moduleInflightGamesPromise = null;
          return null;
        });
    }
    moduleInflightGamesPromise.then((data) => {
      if (!cancelled && Array.isArray(data)) {
        setGlobalGames(data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, osRole, localOnly]);

  const spokeSpaces = useMemo(() => {
    const list: Array<{
      wsKey: string;
      schemaKey: string;
      name: string;
      iconUrl?: string;
      isExternal: boolean;
      supabaseUrl?: string;
      supabaseAnonKey?: string;
    }> = [];
    const seen = new Set<string>();
    const safeWorkspaces = Array.isArray(workspaces) ? workspaces : [];

    for (const game of globalGames) {
      const schemaRaw = String(game?.schema_id || game?.id || '').trim();
      if (!schemaRaw || schemaRaw === 'default_workspace' || schemaRaw === 'default_schema') continue;
      const isCurrentlyMounted =
        String(activeWorkspaceId || '').toLowerCase() === schemaRaw.toLowerCase() ||
        String(activeWorkspaceId || '').toLowerCase() === String(game?.id || '').toLowerCase();
      if (!isCurrentlyMounted && !isGameVisibleToClient(game, isKeeper)) continue;

      const matchedWs = safeWorkspaces.find(
        (w: any) =>
          w?.id !== 'default_workspace' &&
          w?.is_external_spoke !== true &&
          (String(w?.schema_id || '').toLowerCase() === schemaRaw.toLowerCase() ||
            String(w?.id || '').toLowerCase() === schemaRaw.toLowerCase())
      );
      const resolvedKey = String(matchedWs?.id || schemaRaw).trim();
      const norm = resolvedKey.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      list.push({
        wsKey: resolvedKey,
        schemaKey: schemaRaw.toLowerCase(),
        name: game?.name || matchedWs?.name || resolvedKey,
        iconUrl: game?.icon || matchedWs?.icon || undefined,
        isExternal: false,
        supabaseUrl: game?.supabase_url || matchedWs?.supabase_url,
        supabaseAnonKey: game?.supabase_anon_key || matchedWs?.supabase_anon_key,
      });
    }

    for (const ws of safeWorkspaces) {
      if (!ws || ws.id === 'default_workspace' || ws.id === 'default' || ws.id === 'web') continue;
      const resolvedKey = String(ws.id || ws.schema_id || '').trim();
      if (!resolvedKey) continue;
      const isExt =
        ws?.is_external_spoke === true || resolvedKey.toLowerCase().startsWith('ext_');
      const isCurrentlyMounted =
        String(activeWorkspaceId || '').toLowerCase() === resolvedKey.toLowerCase();
      if (!isExt && ws.is_keepers_only === true && !isKeeper && !isCurrentlyMounted) continue;
      const norm = resolvedKey.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      list.push({
        wsKey: resolvedKey,
        schemaKey: String(ws.schema_id || resolvedKey).toLowerCase(),
        name: ws.name || ws.display_name || resolvedKey,
        iconUrl: ws.icon || undefined,
        isExternal: isExt,
        supabaseUrl: ws.supabase_url,
        supabaseAnonKey: ws.supabase_anon_key,
      });
    }

    for (const ext of listExternalWorkspaces()) {
      const resolvedKey = String(ext?.id || '').trim();
      if (!resolvedKey) continue;
      const norm = resolvedKey.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      list.push({
        wsKey: resolvedKey,
        schemaKey: String(ext.schema_id || resolvedKey).toLowerCase(),
        name: ext.name || resolvedKey,
        iconUrl: ext.icon || undefined,
        isExternal: true,
        supabaseUrl: ext.supabase_url,
        supabaseAnonKey: ext.supabase_anon_key,
      });
    }

    return list;
  }, [globalGames, workspaces, activeWorkspaceId, isKeeper]);

  useEffect(() => {
    if (!enabled || spokeSpaces.length === 0) return;
    let cancelled = false;
    const initialCached: Record<string, SpokeLexiconMetaEntry[]> = {};
    for (const sp of spokeSpaces) {
      if (moduleCachedSpokeMeta[sp.wsKey]) continue;
      try {
        const raw =
          localStorage.getItem(`sanctuary_${sp.wsKey}_lexicon_meta`) ||
          localStorage.getItem(`sanctuary_${sp.wsKey.toUpperCase()}_lexicon_meta`) ||
          localStorage.getItem(`sanctuary_${sp.wsKey.toLowerCase()}_lexicon_meta`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) initialCached[sp.wsKey] = parsed;
        }
      } catch {}
    }
    if (Object.keys(initialCached).length > 0) {
      moduleCachedSpokeMeta = { ...initialCached, ...moduleCachedSpokeMeta };
      setSpokeLexiconMetaMap(moduleCachedSpokeMeta);
    }

    if (localOnly || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }

    const now = Date.now();
    const staleSpokes = spokeSpaces.filter((sp) => {
      if (!isValidHttpUrl(sp.supabaseUrl) || !sp.supabaseAnonKey) return false;
      const last = moduleSpokeFetchedAt.get(sp.wsKey) || 0;
      return now - last >= APPEARANCE_CACHE_TTL_MS;
    });

    if (staleSpokes.length === 0) {
      return;
    }

    Promise.allSettled(
      staleSpokes.map(async (sp) => {
        moduleSpokeFetchedAt.set(sp.wsKey, Date.now());
        const client = getReadOnlySpokeClient(sp.supabaseUrl!, sp.supabaseAnonKey!, sp.wsKey);
        const { data, error } = await client
          .from('sanctuary_lexicons')
          .select('id, name, badge, version, lexicon_data');
        if (error || !Array.isArray(data)) return null;
        const dictByCode: Record<string, Record<string, any>> = {};
        const meta: SpokeLexiconMetaEntry[] = data
          .filter((d: any) => d?.id && d.id !== 'en-default' && d.id !== 'en-sanctuary')
          .map((d: any) => {
            if (d.lexicon_data && typeof d.lexicon_data === 'object') {
              dictByCode[`${sp.wsKey}::${d.id}`] = d.lexicon_data;
              dictByCode[d.id] = d.lexicon_data;
            }
            return {
              id: d.id,
              name: d.name || d.id,
              badge: d.badge || sp.name,
              version: d.version || 1,
              lang: d.lexicon_data?._meta_lang || d.lexicon_data?._meta_language || 'English',
              is_default: Boolean(d.lexicon_data?._meta_default),
              sample_terms: extractSampleTerms(d.lexicon_data),
            };
          });
        try {
          if (meta.length > 0) {
            localStorage.setItem(`sanctuary_${sp.wsKey}_lexicon_meta`, JSON.stringify(meta));
          }
        } catch {}
        return { wsKey: sp.wsKey, meta, dictByCode };
      })
    ).then((results) => {
      const updates: Record<string, SpokeLexiconMetaEntry[]> = {};
      const dictUpdates: Record<string, Record<string, any>> = {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value && r.value.meta.length > 0) {
          updates[r.value.wsKey] = r.value.meta;
          Object.assign(dictUpdates, r.value.dictByCode);
        }
      }
      if (Object.keys(updates).length > 0) {
        moduleCachedSpokeMeta = { ...moduleCachedSpokeMeta, ...updates };
        if (!cancelled) setSpokeLexiconMetaMap(moduleCachedSpokeMeta);
      }
      if (Object.keys(dictUpdates).length > 0) {
        moduleCachedSpokeDicts = { ...moduleCachedSpokeDicts, ...dictUpdates };
        if (!cancelled) setSpokeFullDictMap(moduleCachedSpokeDicts);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, spokeSpaces, localOnly]);

  const spaceRows: AppearanceSpaceRow[] = useMemo(() => {
    const normCurrent = String(currentSpaceKey || 'default_workspace').toLowerCase();
    const hubRow: AppearanceSpaceRow = {
      wsKey: 'default_workspace',
      schemaKey: 'default_workspace',
      name: t('keepers_title', 'Keepers Core'),
      isHub: true,
      isExternal: false,
      isActiveNow: normCurrent === 'default_workspace' || normCurrent === 'default',
    };
    const spokeRows: AppearanceSpaceRow[] = spokeSpaces.map((sp) => ({
      wsKey: sp.wsKey,
      schemaKey: sp.schemaKey,
      name: sp.name,
      iconUrl: sp.iconUrl,
      isHub: false,
      isExternal: sp.isExternal,
      isActiveNow:
        sp.wsKey.toLowerCase() === normCurrent || sp.schemaKey.toLowerCase() === normCurrent,
    }));
    return [hubRow, ...spokeRows];
  }, [spokeSpaces, currentSpaceKey, t]);

  // Hub-safe Chameleon IDs (Core + Custom + Keeper Dev — strictly excludes Spoke themes)
  const hubSafeThemeIds = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const pushKeys = (map: Record<string, any> | undefined) => {
      if (!map || typeof map !== 'object') return;
      for (const [id, th] of Object.entries(map)) {
        if (!id || seen.has(id) || !th) continue;
        if (String(th.name || '').toLowerCase().includes('performance')) continue;
        seen.add(id);
        ids.push(id);
      }
    };
    pushKeys(CORE_THEMES);
    pushKeys(customThemes);
    if (isKeeper) {
      pushKeys(devThemes);
    }
    return ids;
  }, [CORE_THEMES, customThemes, devThemes, isKeeper]);

  // All Chameleon IDs (Core + Spoke + Custom + Keeper Dev) for Spoke workspaces & Global Master
  const allSpokeThemeIds = useMemo(() => {
    const ids = [...hubSafeThemeIds];
    const seen = new Set(ids);
    if (gameThemes && typeof gameThemes === 'object') {
      for (const [id, th] of Object.entries(gameThemes as Record<string, any>)) {
        if (!id || seen.has(id) || !th) continue;
        if (String(th.name || '').toLowerCase().includes('performance')) continue;
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }, [hubSafeThemeIds, gameThemes]);

  const getThemeIdsForTarget = useCallback(
    (targetKey: string): string[] => {
      if (targetKey === 'default_workspace') {
        return hubSafeThemeIds;
      }
      return allSpokeThemeIds;
    },
    [hubSafeThemeIds, allSpokeThemeIds]
  );

  const getAssignedThemeForSpace = useCallback(
    (wsKey: string) => {
      const storedId = getWorkspaceThemeId(wsKey) || 'architect';
      const effectiveId = useGlobalTheme ? globalThemeId || activeThemeId || 'architect' : storedId;
      const storedData =
        allThemes?.[storedId] || CORE_THEMES?.architect || DEFAULT_CORE_THEMES.architect || currentTheme;
      const effectiveData =
        allThemes?.[effectiveId] || CORE_THEMES?.architect || DEFAULT_CORE_THEMES.architect || currentTheme;
      return {
        storedId,
        effectiveId,
        storedData,
        effectiveData,
        isGlobalLocked: Boolean(useGlobalTheme),
      };
    },
    [getWorkspaceThemeId, useGlobalTheme, globalThemeId, activeThemeId, allThemes, CORE_THEMES, currentTheme]
  );

  // Hub-safe Lexicon codes (Core + Custom user packs — never Spoke packs)
  const hubSafeLexiconCodes = useMemo(() => {
    const codes: string[] = ['en-sanctuary', 'en-default'];
    const seen = new Set(codes);
    const spokeIds = new Set(
      Object.values(spokeLexiconMetaMap)
        .flat()
        .map((m) => m?.id)
        .filter(Boolean)
    );
    if (registry && typeof registry === 'object') {
      for (const id of Object.keys(registry)) {
        if (!id || seen.has(id) || spokeIds.has(id)) continue;
        if (getLoadedBuiltinLexicon(id) && id !== 'en-sanctuary' && id !== 'en-default') continue;
        seen.add(id);
        codes.push(id);
      }
    }
    return codes;
  }, [registry, spokeLexiconMetaMap]);

  const allGlobalLexiconCodes = useMemo(() => {
    const codes = [...hubSafeLexiconCodes];
    const seen = new Set(codes);
    for (const meta of [...(lexiconMeta || []), ...Object.values(spokeLexiconMetaMap).flat()]) {
      if (!meta?.id || seen.has(meta.id)) continue;
      seen.add(meta.id);
      codes.push(meta.id);
    }
    return codes;
  }, [hubSafeLexiconCodes, lexiconMeta, spokeLexiconMetaMap]);

  const getLexiconCodesForTarget = useCallback(
    (targetKey: string): string[] => {
      if (targetKey === '__global__') {
        return allGlobalLexiconCodes;
      }
      if (targetKey === 'default_workspace') {
        return hubSafeLexiconCodes;
      }
      const codes = [...hubSafeLexiconCodes];
      const seen = new Set(codes);
      const spokeMetas = spokeLexiconMetaMap[targetKey] || [];
      for (const m of spokeMetas) {
        if (m?.id && !seen.has(m.id)) {
          seen.add(m.id);
          codes.push(m.id);
        }
      }
      const currentStored = getWorkspaceLexiconId(targetKey);
      if (currentStored && !seen.has(currentStored)) {
        seen.add(currentStored);
        codes.push(currentStored);
      }
      return codes;
    },
    [allGlobalLexiconCodes, hubSafeLexiconCodes, spokeLexiconMetaMap, getWorkspaceLexiconId]
  );

  const getLexiconMetadata = useCallback(
    (code: string, wsKeyHint?: string) => {
      if (code === 'en-sanctuary') {
        return {
          community: t('badge_sanctuary', 'Sanctuary'),
          language: 'English',
          name: cleanLexiconDisplayName(t('lang_sanctuary', 'Sanctuary')),
          jsonData:
            getLoadedBuiltinLexicon('en-sanctuary') ||
            registry?.['en-sanctuary'] || {
              term_mod: 'Artifact',
              term_vault: 'Vault',
              term_blueprint: 'Blueprint',
              term_mason: 'Mason',
            },
        };
      }
      if (code === 'en-default') {
        return {
          community: t('badge_sanctuary', 'Sanctuary'),
          language: 'English',
          name: cleanLexiconDisplayName(t('lang_standard', 'Standard English')),
          jsonData:
            getLoadedBuiltinLexicon('en-default') ||
            registry?.['en-default'] || {
              term_mod: 'Mod',
              term_vault: 'Library',
              term_blueprint: 'Play Set',
              term_mason: 'Creator',
            },
        };
      }

      const hintedList = wsKeyHint ? spokeLexiconMetaMap[wsKeyHint] || [] : [];
      const metaFromHint = hintedList.find((m) => m?.id === code);
      const metaFromActive = lexiconMeta?.find((m: any) => m.id === code);
      const metaFromSpokes = Object.values(spokeLexiconMetaMap)
        .flat()
        .find((m) => m?.id === code);
      const meta = metaFromHint || metaFromActive || metaFromSpokes;

      let cachedSpokeLexData: Record<string, any> | undefined;
      if (wsKeyHint && wsKeyHint !== 'default_workspace') {
        try {
          const rawCached = localStorage.getItem(`sanctuary_cached_spoke_lexicons_${wsKeyHint}`);
          if (rawCached) {
            const parsed = JSON.parse(rawCached);
            if (parsed?.[code] && typeof parsed[code] === 'object') {
              cachedSpokeLexData = parsed[code];
            }
          }
        } catch {}
      }

      const resolvedJsonData =
        registry?.[code] ||
        (wsKeyHint ? spokeFullDictMap[`${wsKeyHint}::${code}`] : undefined) ||
        spokeFullDictMap[code] ||
        cachedSpokeLexData ||
        getLoadedBuiltinLexicon(code) ||
        (meta as SpokeLexiconMetaEntry | undefined)?.sample_terms ||
        undefined;

      if (meta) {
        return {
          community: meta.badge || t('badge_community', 'Community'),
          language: meta.lang || 'English',
          name: meta.name || registry?.[code]?._meta_name || code,
          jsonData: resolvedJsonData,
        };
      }

      return {
        community:
          registry?.[code]?._meta_badge ||
          activeGameSchema?.display_name ||
          t('badge_custom', 'Custom'),
        language: registry?.[code]?._meta_lang || 'English',
        name: registry?.[code]?._meta_name || code,
        jsonData: resolvedJsonData,
      };
    },
    [t, registry, spokeLexiconMetaMap, spokeFullDictMap, lexiconMeta, activeGameSchema]
  );

  const getAssignedLexiconForSpace = useCallback(
    (wsKey: string, isHub: boolean) => {
      const storedCode = getWorkspaceLexiconId(wsKey);
      const spokeMetas = spokeLexiconMetaMap[wsKey] || [];
      const defaultSpokeMeta =
        spokeMetas.find((m) => m.is_default) || spokeMetas[0] || null;
      const isAuto = !isHub && (!storedCode || storedCode === '__auto__');
      const resolvedWorkspaceCode = isHub
        ? storedCode || 'en-sanctuary'
        : isAuto
          ? defaultSpokeMeta?.id || 'en-sanctuary'
          : storedCode!;
      const effectiveCode = useGlobalLexicon
        ? globalLexiconId || activeLang || 'en-sanctuary'
        : resolvedWorkspaceCode;

      return {
        storedCode,
        isAuto,
        resolvedWorkspaceCode,
        effectiveCode,
        defaultSpokeMeta,
        storedMeta: getLexiconMetadata(resolvedWorkspaceCode, wsKey),
        effectiveMeta: getLexiconMetadata(effectiveCode, wsKey),
        isGlobalLocked: Boolean(useGlobalLexicon),
      };
    },
    [
      getWorkspaceLexiconId,
      spokeLexiconMetaMap,
      useGlobalLexicon,
      globalLexiconId,
      activeLang,
      getLexiconMetadata,
    ]
  );

  return {
    currentSpaceKey,
    spaceRows,
    spokeLexiconMetaMap,
    hubSafeThemeIds,
    allSpokeThemeIds,
    getThemeIdsForTarget,
    getAssignedThemeForSpace,
    hubSafeLexiconCodes,
    allGlobalLexiconCodes,
    getLexiconCodesForTarget,
    getLexiconMetadata,
    getAssignedLexiconForSpace,
  };
}
