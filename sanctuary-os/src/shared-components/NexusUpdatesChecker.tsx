import { useEffect, useRef } from 'react';
import { supabase } from '../supabase';
import { useStore } from '../store';
import { useLexicon } from '../LexiconContext';
import { useTheme } from '../ThemeContext';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from '../utils/envUtils';
import { loadInstalledTemplatesVersionMap } from '../utils/localTemplateInspector';
import { compareVersions } from '../shared';

export function NexusUpdatesChecker() {
  const activeWorkspaceId = useStore(state => state.activeWorkspaceId);
  const isGlobalConfigLoaded = useStore(state => state.isGlobalConfigLoaded);
  const setNexusUpdatesCount = useStore(state => state.setNexusUpdatesCount);
  const setNexusUpdateTabs = useStore(state => state.setNexusUpdateTabs);
  const setNexusAvailableUpdates = useStore(state => state.setNexusAvailableUpdates);
  const { registry } = useLexicon();
  const { CORE_THEMES, customThemes } = useTheme();

  const latestLocalAssetsRef = useRef({ registry, CORE_THEMES, customThemes });
  latestLocalAssetsRef.current = { registry, CORE_THEMES, customThemes };

  useEffect(() => {
    if (!isGlobalConfigLoaded) return;
    let cancelled = false;
    let idleId: number | null = null;

    const checkUpdates = async () => {
      if (cancelled) return;
      if (
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        localStorage.getItem('sanctuary_local_only') === 'true'
      ) {
        return;
      }
      try {
        // Fetch lightweight asset metadata without multi-megabyte json_data blobs
        const { data: assets, error } = await supabase
          .from('nexus_assets')
          .select('id, name, asset_type, version')
          .or('is_public.eq.true,is_public.is.null');
        if (cancelled || error || !assets) return;

        let templatesMap: Record<string, string> = {};
        if (isDesktop()) {
          try {
            const config: any = await invoke('get_saved_coordinates');
            templatesMap = await loadInstalledTemplatesVersionMap(config?.vault_path);
          } catch {}
        }

        const installedTemplateAssetIds = assets
          .filter((a: any) => a.asset_type === 'workbench_template' && Boolean(templatesMap[a.name]))
          .map((a: any) => a.id);

        const templateVersionOverrides = new Map<string, string>();
        if (installedTemplateAssetIds.length > 0) {
          const { data: tplRows } = await supabase
            .from('nexus_assets')
            .select('id, json_data')
            .in('id', installedTemplateAssetIds);
          if (Array.isArray(tplRows)) {
            for (const row of tplRows) {
              if (!row?.json_data) continue;
              try {
                const parsedRaw = typeof row.json_data === 'string' ? JSON.parse(row.json_data) : row.json_data;
                const parsed = Array.isArray(parsedRaw) ? parsedRaw[0] : parsedRaw;
                if (parsed?.template_version) {
                  templateVersionOverrides.set(row.id, String(parsed.template_version));
                }
              } catch {}
            }
          }
        }

        if (cancelled) return;
        const {
          registry: curRegistry,
          CORE_THEMES: curCoreThemes,
          customThemes: curCustomThemes,
        } = latestLocalAssetsRef.current;

        let updatesCount = 0;
        const updateTabs = new Set<string>();
        const availableUpdates: any[] = [];
        const allThemes = { ...curCoreThemes, ...curCustomThemes };

        for (const asset of assets) {
          let localVersion = null;
          let mappedTab = '';
          if (asset.asset_type === 'chameleon') {
            const theme = Object.values(allThemes).find((th: any) => th.name === asset.name) as any;
            if (theme) localVersion = theme.version || '1.0.0';
            mappedTab = 'CHAMELEONS';
          } else if (asset.asset_type === 'workbench_template') {
            localVersion = templatesMap[asset.name];
            mappedTab = 'TEMPLATES';
          } else if (asset.asset_type === 'lexicon') {
            const lex = curRegistry?.[asset.name];
            if (lex) localVersion = lex._meta_version || '1.0.0';
            mappedTab = 'LEXICONS';
          }

          if (localVersion) {
            const assetDisplayVersion =
              templateVersionOverrides.get(asset.id) || asset.version || '1.0.0';

            if (compareVersions(assetDisplayVersion, localVersion) > 0) {
              updatesCount++;
              updateTabs.add(mappedTab);
              availableUpdates.push({
                id: asset.id,
                name: asset.name,
                type: asset.asset_type,
                mappedTab,
                oldVersion: localVersion,
                newVersion: assetDisplayVersion,
              });
            }
          }
        }

        setNexusUpdatesCount(updatesCount);
        setNexusUpdateTabs(Array.from(updateTabs));
        setNexusAvailableUpdates(availableUpdates);
      } catch (err) {
        console.error('Failed to check for Nexus updates', err);
      }
    };

    const bootTimer = window.setTimeout(() => {
      const w = window as any;
      if (typeof w.requestIdleCallback === 'function') {
        idleId = w.requestIdleCallback(() => checkUpdates(), { timeout: 2500 });
      } else {
        checkUpdates();
      }
    }, 4000);

    const interval = window.setInterval(checkUpdates, 1000 * 60 * 60);
    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
      window.clearInterval(interval);
      if (idleId !== null && typeof (window as any).cancelIdleCallback === 'function') {
        (window as any).cancelIdleCallback(idleId);
      }
    };
  }, [activeWorkspaceId, isGlobalConfigLoaded]);

  return null;
}
