import { useState, useEffect, useCallback, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import { useModalStore } from '../store/modalStore';
import {
  ActionButton,
  ActionPill,
  EmptyState,
  HoverTooltip,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from '../shared';
import { isDesktop } from '../utils/envUtils';
import {
  TabContainer,
  SettingsGrid,
  SettingsBannerOverlay,
  SettingsTelemetryBanner,
  SettingsPickerCard,
} from './shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import { LiquidGlassAlertCard } from '../components/BlueprintPatchReadiness';
import { useCloudSyncGuard, isCloudSyncFindingConsented } from '../utils/cloudSyncGuard';
import { VaultVersionPoolSidePanel } from '../side-panels/VaultSidePanels';

const obfuscatePath = (p: string, unsetLabel: string) =>
  p && p !== 'web'
    ? p
        .replace(/([A-Za-z]:\\[Uu]sers\\[^\\]+)/, (_match, p1) => {
          const parts = p1.split('\\');
          parts[2] = '***';
          return parts.join('\\');
        })
        .replace(/^(\/(?:home|Users)\/)[^/]+/, '$1***')
    : unsetLabel;

export default function VaultStorageTab({
  config,
  updateConfig,
  pickPath,
  masterVaultPath,
  anarchyRules,
  setAnarchyRules,
}: any) {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const openCloudSyncGuard = useModalStore((s) => s.openCloudSyncGuard);
  const cloudSyncGuard = useCloudSyncGuard(activeWorkspaceId);
  const vaultCloudFinding = isDesktop()
    ? cloudSyncGuard.findings.find(
        (f) => f.role === 'master_vault' || f.role === 'workspace_vault'
      )
    : undefined;
  const isVaultCloudUnconsented = Boolean(
    vaultCloudFinding && !isCloudSyncFindingConsented(vaultCloudFinding)
  );
  const patchFireDrillEnabled = useStore((state) => state.patchFireDrillEnabled);
  const setPatchFireDrillEnabled = useStore((state) => state.setPatchFireDrillEnabled);

  const [ingestFileMode, setIngestFileMode] = useState<'copy' | 'move'>(() => {
    const saved = localStorage.getItem('sanctuary_ingest_file_mode');
    if (saved === 'move' || saved === 'copy') return saved;
    if (config?.ingest_file_mode === 'move' || config?.ingest_file_mode === 'copy') {
      return config.ingest_file_mode;
    }
    return 'copy';
  });

  useEffect(() => {
    if (config?.ingest_file_mode && !localStorage.getItem('sanctuary_ingest_file_mode')) {
      const mode = config.ingest_file_mode === 'move' ? 'move' : 'copy';
      setIngestFileMode(mode);
      localStorage.setItem('sanctuary_ingest_file_mode', mode);
    }
  }, [config?.ingest_file_mode]);

  const handleIngestFileModeChange = (val: 'copy' | 'move') => {
    const mode = val === 'move' ? 'move' : 'copy';
    setIngestFileMode(mode);
    localStorage.setItem('sanctuary_ingest_file_mode', mode);
    if (typeof updateConfig === 'function') {
      updateConfig('ingest_file_mode', mode);
    }
  };

  const [ingestPanelState, setIngestPanelState] = useState<{
    open: boolean;
    mounted: boolean;
  }>({ open: false, mounted: false });

  const [workbenchPanelState, setWorkbenchPanelState] = useState<{
    open: boolean;
    mounted: boolean;
  }>({ open: false, mounted: false });
  const currentRevisions = Number(config?.timeline_retention_copies ?? 50) || 50;
  const currentStorageMb = Number(config?.timeline_retention_size_mb ?? 100) || 100;

  const [resetPanelState, setResetPanelState] = useState<{
    open: boolean;
    mounted: boolean;
  }>({ open: false, mounted: false });

  const [liveVaultWatcherEnabled, setLiveVaultWatcherEnabled] = useState<boolean>(() => {
    return localStorage.getItem('sanctuary_live_vault_watcher_enabled') !== 'false';
  });

  const handleToggleLiveVaultWatcher = () => {
    const next = !liveVaultWatcherEnabled;
    setLiveVaultWatcherEnabled(next);
    localStorage.setItem('sanctuary_live_vault_watcher_enabled', String(next));
  };

  const [archiveModVersions, setArchiveModVersions] = useState<boolean>(() => {
    return localStorage.getItem('sanctuary_archive_mod_versions') !== 'false';
  });
  const [legacyVersionCount, setLegacyVersionCount] = useState<number>(0);
  const [versionPoolState, setVersionPoolState] = useState<{
    open: boolean;
    mounted: boolean;
  }>({ open: false, mounted: false });
  const modList = useStore((state) => state.modList);

  const refreshPoolStatus = useCallback(() => {
    if (!isDesktop()) return;
    const vaultPath = config?.vault_path || useStore.getState().vaultPath;
    if (!vaultPath || vaultPath === 'web') return;
    invoke('get_mod_version_pool_status', { vaultPath })
      .then((res: any) => {
        if (res && typeof res.enabled === 'boolean') {
          setArchiveModVersions(res.enabled);
          setLegacyVersionCount(Number(res.older_versions) || 0);
          localStorage.setItem('sanctuary_archive_mod_versions', res.enabled ? 'true' : 'false');
        }
      })
      .catch(() => {});
  }, [config?.vault_path]);

  useEffect(() => {
    refreshPoolStatus();
  }, [refreshPoolStatus]);

  const handleToggleArchiveModVersions = async () => {
    const nextVal = !archiveModVersions;
    setArchiveModVersions(nextVal);
    localStorage.setItem('sanctuary_archive_mod_versions', nextVal ? 'true' : 'false');
    if (isDesktop()) {
      const vaultPath = config?.vault_path || useStore.getState().vaultPath;
      if (vaultPath && vaultPath !== 'web') {
        try {
          await invoke('set_mod_version_archiving_enabled', {
            vaultPath,
            enabled: nextVal,
          });
          const res: any = await invoke('get_mod_version_pool_status', { vaultPath });
          if (res) {
            setLegacyVersionCount(Number(res.older_versions) || 0);
          }
        } catch {}
      }
    }
  };

  const [overrideRefreshTick, setOverrideRefreshTick] = useState(0);
  const [overrideSearchQuery, setOverrideSearchQuery] = useState('');
  const [confirmPurgeAllOverrides, setConfirmPurgeAllOverrides] = useState(false);

  const localOverrideEntries = useMemo(() => {
    void overrideRefreshTick;
    let rawMap: Record<string, any> = {};
    try {
      rawMap = JSON.parse(localStorage.getItem('sanctuary_local_overrides') || '{}') || {};
    } catch {
      rawMap = {};
    }
    if (!rawMap || typeof rawMap !== 'object') return [];

    const modsByHash = new Map<string, any>();
    const modsByName = new Map<string, any>();
    const safeMods = Array.isArray(modList) ? modList : [];
    for (const m of safeMods) {
      if (!m) continue;
      if (m.hash) modsByHash.set(String(m.hash), m);
      if (m.name) modsByName.set(String(m.name), m);
      if (Array.isArray(m.flavors)) {
        for (const fl of m.flavors) {
          if (fl?.hash) modsByHash.set(String(fl.hash), fl);
          if (fl?.name) modsByName.set(String(fl.name), fl);
        }
      }
    }

    return Object.entries(rawMap)
      .filter(([, val]) => val && typeof val === 'object' && Object.keys(val).length > 0)
      .map(([key, ovr]: [string, any]) => {
        const matched = modsByHash.get(key) || modsByName.get(key) || null;
        const rawTitle =
          ovr.displayName ||
          matched?.displayName ||
          (matched?.name ? String(matched.name).split(/[\\/]/).pop() : '') ||
          key;

        const fieldBadges: string[] = [];
        if (ovr.displayName) fieldBadges.push(t('override_field_title', 'Title'));
        if (ovr.author) fieldBadges.push(`${t('author', 'Author')}: ${ovr.author}`);
        if (ovr.version) fieldBadges.push(`v${String(ovr.version).replace(/^v\.?/i, '')}`);
        if (ovr.category_override || ovr.category) {
          fieldBadges.push(String(ovr.category_override || ovr.category));
        }
        if (ovr.url) fieldBadges.push(t('override_field_url', 'URL'));
        if (ovr.manifest_url) fieldBadges.push(t('override_field_manifest', 'Manifest'));
        if (ovr.image_url) fieldBadges.push(t('override_field_image', 'Image'));
        if (ovr.description) fieldBadges.push(t('override_field_description', 'Description'));
        if (ovr.status) fieldBadges.push(`${t('status', 'Status')}: ${ovr.status}`);
        if (Array.isArray(ovr.requiredDLC) && ovr.requiredDLC.length > 0) {
          fieldBadges.push(`DLC (${ovr.requiredDLC.length})`);
        }
        if (ovr.is_paid) fieldBadges.push(t('badge_paid', 'Paid'));
        if (ovr.is_early_access) fieldBadges.push(t('badge_early_access', 'Early Access'));
        if (fieldBadges.length === 0) {
          fieldBadges.push(
            `${Object.keys(ovr).length} ${t('override_fields_generic', 'Fields')}`
          );
        }

        const isHashKey = /^[0-9a-f]{24,}$/i.test(key);
        const displayKey = isHashKey ? `${key.slice(0, 12)}…${key.slice(-6)}` : key;

        return {
          key,
          displayKey,
          title: String(rawTitle),
          subtitle: matched?.name ? String(matched.name) : displayKey,
          fieldBadges,
          searchHaystack: `${rawTitle} ${key} ${matched?.name || ''} ${fieldBadges.join(' ')}`.toLowerCase(),
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [modList, overrideRefreshTick, resetPanelState.open, t]);

  const filteredLocalOverrides = useMemo(() => {
    const q = overrideSearchQuery.trim().toLowerCase();
    if (!q) return localOverrideEntries;
    return localOverrideEntries.filter((entry) => entry.searchHaystack.includes(q));
  }, [localOverrideEntries, overrideSearchQuery]);

  const executeDeleteSingleLocalOverride = (overrideKey: string, label: string) => {
    try {
      const current = JSON.parse(localStorage.getItem('sanctuary_local_overrides') || '{}') || {};
      delete current[overrideKey];
      if (Object.keys(current).length === 0) {
        localStorage.removeItem('sanctuary_local_overrides');
      } else {
        localStorage.setItem('sanctuary_local_overrides', JSON.stringify(current));
      }
      const state = useStore.getState();
      if (Array.isArray(state.modList) && state.modList.length > 0) {
        state.setModList(
          state.modList.map((m: any) =>
            m?.hash === overrideKey || m?.name === overrideKey
              ? { ...m, isLocalOverride: false }
              : m
          )
        );
      }
      setOverrideRefreshTick((n) => n + 1);
      state.pushStatus(
        t('local_override_single_removed', 'Removed local override for {0}.').replace('{0}', label),
        'success'
      );
    } catch {
      useStore
        .getState()
        .pushStatus(t('error', 'Failed to remove local override.'), 'error');
    }
  };

  const executeResetAllLocalOverrides = () => {
    localStorage.removeItem('sanctuary_local_overrides');
    localStorage.removeItem('sanctuary_edge_logic');
    const state = useStore.getState();
    if (Array.isArray(state.modList) && state.modList.length > 0) {
      state.setModList(
        state.modList.map((m: any) =>
          m?.isLocalOverride ? { ...m, isLocalOverride: false } : m
        )
      );
    }
    window.dispatchEvent(new CustomEvent('sanctuary_reset_all_local_overrides'));
    setConfirmPurgeAllOverrides(false);
    setOverrideRefreshTick((n) => n + 1);
    state.pushStatus(
      t('local_overrides_cleared', 'All local metadata overrides have been cleared.'),
      'success'
    );
  };

  const rules = {
    highlander: anarchyRules?.highlander !== false,
    family: anarchyRules?.family !== false,
    dependencies: anarchyRules?.dependencies !== false,
    intercept: anarchyRules?.intercept !== false,
  };

  const activeSafeguardCount = [
    rules.highlander,
    rules.family,
    rules.dependencies,
    rules.intercept,
  ].filter(Boolean).length;
  const hasBypassedRule = activeSafeguardCount < 4;

  const toggleRule = (key: keyof typeof rules) => {
    if (setAnarchyRules) {
      setAnarchyRules({ ...rules, [key]: !rules[key] });
    }
  };

  const restoreAllSafeguards = () => {
    if (setAnarchyRules) {
      setAnarchyRules({
        highlander: true,
        family: true,
        dependencies: true,
        intercept: true,
      });
    }
  };

  const unsetLabel = t('path_not_set', 'Not Set');
  const isVaultUnset = !masterVaultPath || !String(masterVaultPath).trim() || masterVaultPath === 'web';
  const vaultLabel = t('vault_path', 'The {Vault} Path');
  const formattedStorageCap = (mb: number) => (mb >= 1024 ? `${Math.round(mb / 1024)} GB` : `${mb} MB`);

  const handleSelectIngestMode = (nextMode: 'copy' | 'move') => {
    if (nextMode === ingestFileMode) return;
    handleIngestFileModeChange(nextMode);
    useStore.getState().pushStatus(
      `${t('settings_ingest_file_mode_title', 'Drag & Drop File Behavior')}: ${
        nextMode === 'move'
          ? t('settings_ingest_mode_move', 'Move Original (Auto-Clean Source)')
          : t('settings_ingest_mode_copy', 'Copy Original (Keep Source File)')
      }`,
      'success'
    );
  };

  const handleSelectRevisions = (nextRevisions: number) => {
    if (nextRevisions === currentRevisions) return;
    if (typeof updateConfig === 'function') {
      updateConfig('timeline_retention_copies', nextRevisions);
    }
    useStore.getState().pushStatus(
      `${t('settings_workbench_revisions_title', 'Workbench Revisions Per File')}: ${nextRevisions}`,
      'success'
    );
  };

  const handleSelectStorageCap = (nextMb: number) => {
    if (nextMb === currentStorageMb) return;
    if (typeof updateConfig === 'function') {
      updateConfig('timeline_retention_size_mb', nextMb);
    }
    useStore.getState().pushStatus(
      `${t('settings_workbench_storage_title', 'Workbench History Storage Cap')}: ${formattedStorageCap(
        nextMb
      )}`,
      'success'
    );
  };

  const ingestOptions: {
    id: 'copy' | 'move';
    title: string;
    subtitle: string;
    chip: string;
    icon: string;
  }[] = [
    {
      id: 'copy',
      title: t('settings_ingest_mode_copy', 'Copy Original (Keep Source File)'),
      subtitle: t(
        'settings_ingest_mode_copy_card_desc',
        'Duplicates dropped {mod} files and archives into your {Vault} while leaving the original download untouched in its source folder.'
      ),
      chip: t('copy', 'Copy'),
      icon: t('icon_content_copy', 'content_copy'),
    },
    {
      id: 'move',
      title: t('settings_ingest_mode_move', 'Move Original (Auto-Clean Source)'),
      subtitle: t(
        'settings_ingest_mode_move_card_desc',
        'Imports dropped {mod} files and archives into your {Vault} and automatically removes the original file once verified.'
      ),
      chip: t('move', 'Move'),
      icon: t('icon_drive_file_move', 'drive_file_move'),
    },
  ];

  const revisionOptions = [
    {
      id: 10,
      title: t('timeline_10', 'Keep 10 Versions'),
      subtitle: t(
        'timeline_10_card_desc',
        'Lightweight undo history retaining the 10 most recent edits per config file.'
      ),
      barPercent: 22,
    },
    {
      id: 50,
      title: t('timeline_50', 'Keep 50 Versions (Default)'),
      subtitle: t(
        'timeline_50_card_desc',
        'Balanced snapshot retention for frequent INI, JSON, and manifest edits.'
      ),
      barPercent: 52,
    },
    {
      id: 100,
      title: t('timeline_100', 'Keep 100 Versions'),
      subtitle: t(
        'timeline_100_card_desc',
        'Extended rollback depth for active load-order tuning and config experimentation.'
      ),
      barPercent: 76,
    },
    {
      id: 500,
      title: t('timeline_500', 'Keep 500 Versions'),
      subtitle: t(
        'timeline_500_card_desc',
        'Deep archival revision trail for heavy {Mason} authoring and debugging.'
      ),
      barPercent: 100,
    },
  ];

  const storageCapOptions = [
    {
      id: 50,
      title: t('timeline_size_50', 'Storage cap: 50 MB'),
      subtitle: t(
        'timeline_size_50_card_desc',
        'Compact disk budget ideal for portable drives and handheld devices.'
      ),
      barPercent: 24,
    },
    {
      id: 100,
      title: t('timeline_size_100', 'Storage cap: 100 MB (Default)'),
      subtitle: t(
        'timeline_size_100_card_desc',
        'Recommended {Vault} budget storing thousands of compressed text revisions.'
      ),
      barPercent: 50,
    },
    {
      id: 500,
      title: t('timeline_size_500', 'Storage cap: 500 MB'),
      subtitle: t(
        'timeline_size_500_card_desc',
        'Expanded storage headroom for large manifest and schema workspaces.'
      ),
      barPercent: 78,
    },
    {
      id: 1024,
      title: t('timeline_size_1024', 'Storage cap: 1 GB'),
      subtitle: t(
        'timeline_size_1024_card_desc',
        'Maximum Workbench history retention across all managed workspaces.'
      ),
      barPercent: 100,
    },
  ];

  return (
    <div className="flex flex-col gap-12 w-full pb-32">
      {/* SECTION 1: OS-Wide Vault Storage, File Intake & Mod Version Pool */}
      <TabContainer
        title={t('settings_vault_storage_intake_section', '{Vault} Storage & Intake')}
        icon={t('icon_account_balance', 'account_balance')}
      >
        <SettingsGrid>
          {isDesktop() && isVaultUnset && (
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t('icon_folder_off', 'folder_off')}
              accentVar="var(--warning)"
              iconColorClass="text-[var(--warning)]"
              badgeIcon={t('icon_warning', 'warning')}
              badgeLabel={unsetLabel}
              overline={t('settings_vault_root_overline', 'OS-Wide Storage Root')}
              title={t('settings_vault_unset_title', 'Choose Your Master {Vault} Directory')}
              description={t(
                'settings_vault_root_clean_desc',
                'Unlike individual game folders, the Master {Vault} Path governs the entire Sanctuary OS—storing shared {Chameleons} and {Lexicons} at the root while maintaining isolated {Mod} subfolders, file intake rules, and version rollbacks for every workspace.'
              )}
              actionLabel={t('btn_calibrate', 'Select Folder')}
              actionIcon={t('icon_folder_open', 'folder_open')}
              actionVariant="warning"
              onAction={() => pickPath('vault_path', vaultLabel)}
            />
          )}

          {isDesktop() && !isVaultUnset && vaultCloudFinding && (
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t('icon_cloud_sync', 'cloud_sync')}
              accentVar="var(--warning)"
              iconColorClass="text-[var(--warning)]"
              badgeIcon={
                isVaultCloudUnconsented
                  ? t('icon_warning', 'warning')
                  : t('icon_verified_user', 'verified_user')
              }
              badgeLabel={
                isVaultCloudUnconsented
                  ? vaultCloudFinding.provider
                  : `${vaultCloudFinding.provider} • ${t('cloud_guard_badge_consented', 'Consented')}`
              }
              overline={t('cloud_guard_panel_title', 'Cloud-Sync Folder Guard')}
              title={
                isVaultCloudUnconsented
                  ? t('cloud_guard_vault_warn_title', '{Vault} Inside Cloud-Sync Root')
                  : t('cloud_guard_vault_consented_title', '{Vault} Cloud-Sync Folder (Consented)')
              }
              description={t(
                'cloud_guard_vault_warn_desc',
                'Your Master {Vault} sits inside {0}. Cloud dehydration or remote moves can break symlinks unless explicitly pinned locally or relocated. Nothing changes without your consent.'
              ).replace('{0}', vaultCloudFinding.provider)}
              actionLabel={t('cloud_guard_review_btn', 'Review Cloud-Sync Options')}
              actionIcon={t('icon_verified_user', 'verified_user')}
              actionVariant={isVaultCloudUnconsented ? 'warning' : 'glass'}
              onAction={() => openCloudSyncGuard()}
            />
          )}

          {isDesktop() && (
            <UniversalCard
              title={vaultLabel}
              subtitle={t(
                'settings_path_vault_desc',
                'OS-wide storage root for all {Mods}, {Chameleons}, {Lexicons}, and {Backups} across every game workspace.'
              )}
              isActive={!isVaultUnset}
              statusColor={isVaultUnset ? 'warning' : undefined}
              onClick={() => pickPath('vault_path', vaultLabel)}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_account_balance', 'account_balance')}
                  tone={isVaultUnset ? 'warning' : 'success'}
                  pathLabel={t('os_label', 'Core OS')}
                  pathValue={obfuscatePath(masterVaultPath, unsetLabel)}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={isVaultUnset ? 'warning' : 'success'}
                  statusIcon={
                    isVaultUnset
                      ? t('icon_warning', 'warning')
                      : t('icon_check_circle', 'check_circle')
                  }
                  statusLabel={
                    isVaultUnset
                      ? unsetLabel
                      : t('workspace_badge_configured', 'Configured')
                  }
                  actionIcon={t('icon_folder_open', 'folder_open')}
                  actionTooltip={t('btn_calibrate', 'Select Folder')}
                  onActionClick={() => pickPath('vault_path', vaultLabel)}
                />
              }
            />
          )}

          <UniversalCard
            title={t('settings_ingest_file_mode_title', 'Drag & Drop File Behavior')}
            subtitle={t(
              'settings_ingest_file_mode_desc',
              'Choose whether dragged and dropped {mod} files and archives are copied into your {Vault} or moved (automatically cleaning up the original source file after import).'
            )}
            onClick={() => setIngestPanelState({ open: true, mounted: true })}
            customIcon={
              <SettingsTelemetryBanner
                icon={
                  ingestFileMode === 'move'
                    ? t('icon_drive_file_move', 'drive_file_move')
                    : t('icon_content_copy', 'content_copy')
                }
                tone="accent"
                tileValue={
                  ingestFileMode === 'move'
                    ? t('move', 'Move')
                    : t('copy', 'Copy')
                }
                rows={[
                  {
                    label: t('mode', 'Action'),
                    value:
                      ingestFileMode === 'move'
                        ? t('move', 'Move')
                        : t('copy', 'Copy'),
                    tone: 'accent',
                  },
                  {
                    label: t('source', 'Source File'),
                    value:
                      ingestFileMode === 'move'
                        ? t('settings_ingest_clean_short', 'Auto-Clean')
                        : t('settings_ingest_keep_short', 'Keep Original'),
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone="accent"
                statusIcon={
                  ingestFileMode === 'move'
                    ? t('icon_drive_file_move', 'drive_file_move')
                    : t('icon_content_copy', 'content_copy')
                }
                statusLabel={
                  ingestFileMode === 'move'
                    ? t('move', 'Move')
                    : t('copy', 'Copy')
                }
                actionIcon={t('icon_open_in_new', 'open_in_new')}
                actionTooltip={t('settings_ingest_file_mode_title', 'Drag & Drop File Behavior')}
                onActionClick={() => setIngestPanelState({ open: true, mounted: true })}
              />
            }
          />

          {isDesktop() && (
            <UniversalCard
              title={t('settings_live_watcher_title', 'Live {Vault} Filesystem Auto-Sweep')}
              subtitle={t(
                'settings_live_watcher_clean_desc',
                'Monitors your {Vault} folder in real time and automatically refreshes your catalog and Conflict Radar whenever files change on disk.'
              )}
              isActive={liveVaultWatcherEnabled}
              onClick={handleToggleLiveVaultWatcher}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_radar', 'radar')}
                  tone={liveVaultWatcherEnabled ? 'success' : 'neutral'}
                  tileValue={liveVaultWatcherEnabled ? t('on', 'ON') : t('off', 'OFF')}
                  rows={[
                    {
                      label: t('term_vault', 'Library'),
                      value: liveVaultWatcherEnabled
                        ? t('settings_live_watch_short', 'Real-Time')
                        : t('manual', 'Manual'),
                      tone: liveVaultWatcherEnabled ? 'success' : 'neutral',
                    },
                    {
                      label: t('status', 'Status'),
                      value: liveVaultWatcherEnabled
                        ? t('enabled', 'Enabled')
                        : t('disabled', 'Disabled'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={liveVaultWatcherEnabled ? 'success' : 'neutral'}
                  statusIcon={
                    liveVaultWatcherEnabled
                      ? t('icon_radar', 'radar')
                      : t('icon_pause_circle', 'pause_circle')
                  }
                  statusLabel={
                    liveVaultWatcherEnabled
                      ? t('enabled', 'Enabled')
                      : t('disabled', 'Disabled')
                  }
                  toggleChecked={liveVaultWatcherEnabled}
                />
              }
            />
          )}

          {isDesktop() && (
            <UniversalCard
              title={t('version_pool_title', '{Mod} Version History')}
              subtitle={t(
                'version_pool_auto_archive_clean_desc',
                'Preserves older {mod} builds inside your {Vault} when updating so you can roll back or swap versions on demand.'
              )}
              isActive={archiveModVersions}
              statusColor={!archiveModVersions && legacyVersionCount > 0 ? 'warning' : undefined}
              onClick={() => setVersionPoolState({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_history', 'history')}
                  tone={archiveModVersions ? 'success' : 'neutral'}
                  tileValue={`${legacyVersionCount}`}
                  rows={[
                    {
                      label: t('archived', 'Archived'),
                      value: `${legacyVersionCount}`,
                      mono: true,
                      tone: archiveModVersions ? 'success' : 'neutral',
                    },
                    {
                      label: t('status', 'Status'),
                      value: archiveModVersions
                        ? t('enabled', 'Enabled')
                        : t('disabled', 'Disabled'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={archiveModVersions ? 'success' : 'neutral'}
                  statusIcon={t('icon_history', 'history')}
                  statusLabel={
                    legacyVersionCount > 0
                      ? `${legacyVersionCount} ${t('archived', 'Archived')}`
                      : archiveModVersions
                        ? t('enabled', 'Enabled')
                        : t('disabled', 'Disabled')
                  }
                  toggleChecked={archiveModVersions}
                  onToggleClick={() => {
                    void handleToggleArchiveModVersions();
                  }}
                />
              }
            />
          )}

          <UniversalCard
            title={t('btn_reset_all_local', 'Reset All Local Overrides')}
            subtitle={t(
              'reset_all_local_desc',
              'Permanently clear all locally saved metadata overrides for all {mods}.'
            )}
            statusColor="danger"
            onClick={() => setResetPanelState({ open: true, mounted: true })}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_delete_forever', 'delete_forever')}
                tone="danger"
                rows={[
                  {
                    label: t('scope', 'Scope'),
                    value: t('os_label', 'Core OS'),
                  },
                  {
                    label: t('action', 'Action'),
                    value: t('reset', 'Reset'),
                    tone: 'danger',
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone="danger"
                statusIcon={t('icon_delete_forever', 'delete_forever')}
                statusLabel={t('reset', 'Reset')}
                actionIcon={t('icon_open_in_new', 'open_in_new')}
                actionTooltip={t('btn_reset_all_local', 'Reset All Local Overrides')}
                onActionClick={() => setResetPanelState({ open: true, mounted: true })}
              />
            }
          />
        </SettingsGrid>
      </TabContainer>

      {/* SECTION 2: Blueprint Safeguards */}
      <TabContainer
        title={t('anarchy_title', '{Blueprint} Safeguards')}
        icon={t('icon_psychology', 'psychology')}
      >
        <SettingsGrid>
          {hasBypassedRule && (
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t('icon_warning', 'warning')}
              accentVar="var(--warning)"
              iconColorClass="text-[var(--warning)]"
              badgeIcon={t('icon_shield_question', 'shield_question')}
              badgeLabel={`${activeSafeguardCount}/4 ${t('active', 'Active')}`}
              overline={t('settings_bp_safeguards_overline', '{Blueprint} Load-Order Checks')}
              title={t('settings_logic_bypass_title', 'Safeguard Bypass Active')}
              description={t(
                'settings_bp_safeguards_clean_desc',
                'Automatic safety checks that run whenever you enable {mods} in your {Vault} or deploy a {Blueprint}. Keep all four on so multi-file {mods}, required frameworks, and exclusive replacements stay conflict-free.'
              )}
              actionLabel={t('settings_restore_safeguards', 'Restore All Safeguards')}
              actionIcon={t('icon_restart_alt', 'restart_alt')}
              actionVariant="warning"
              onAction={restoreAllSafeguards}
            />
          )}

          <UniversalCard
            title={t('anarchy_highlander', 'Swap Exclusive {Mods}')}
            subtitle={t(
              'anarchy_highlander_clean_desc',
              'Prompts to swap automatically when enabling two {mods} that target the same single-slot replacement feature.'
            )}
            isActive={rules.highlander}
            statusColor={!rules.highlander ? 'danger' : undefined}
            onClick={() => toggleRule('highlander')}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_sports_martial_arts', 'sports_martial_arts')}
                tone={rules.highlander ? 'success' : 'danger'}
                tileValue={rules.highlander ? t('on', 'ON') : t('off', 'OFF')}
                rows={[
                  {
                    label: t('check', 'Guardrail'),
                    value: t('settings_guard_exclusive_short', 'Exclusive Slot'),
                  },
                  {
                    label: t('status', 'Status'),
                    value: rules.highlander ? t('active', 'Active') : t('disabled', 'Disabled'),
                    tone: rules.highlander ? 'success' : 'danger',
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={rules.highlander ? 'success' : 'danger'}
                statusIcon={
                  rules.highlander
                    ? t('icon_verified_user', 'verified_user')
                    : t('icon_warning', 'warning')
                }
                statusLabel={rules.highlander ? t('active', 'Active') : t('disabled', 'Disabled')}
                toggleChecked={rules.highlander}
                toggleDanger={!rules.highlander}
              />
            }
          />

          <UniversalCard
            title={t('anarchy_family', 'Keep Companion Files Paired')}
            subtitle={t(
              'anarchy_family_clean_desc',
              "Enables and disables a {mod}'s linked script, asset, and module files together so multi-part packages never load half-installed."
            )}
            isActive={rules.family}
            statusColor={!rules.family ? 'danger' : undefined}
            onClick={() => toggleRule('family')}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_family_restroom', 'family_restroom')}
                tone={rules.family ? 'success' : 'danger'}
                tileValue={rules.family ? t('on', 'ON') : t('off', 'OFF')}
                rows={[
                  {
                    label: t('check', 'Guardrail'),
                    value: t('settings_guard_paired_short', 'Paired Modules'),
                  },
                  {
                    label: t('status', 'Status'),
                    value: rules.family ? t('active', 'Active') : t('disabled', 'Disabled'),
                    tone: rules.family ? 'success' : 'danger',
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={rules.family ? 'success' : 'danger'}
                statusIcon={
                  rules.family
                    ? t('icon_verified_user', 'verified_user')
                    : t('icon_warning', 'warning')
                }
                statusLabel={rules.family ? t('active', 'Active') : t('disabled', 'Disabled')}
                toggleChecked={rules.family}
                toggleDanger={!rules.family}
              />
            }
          />

          <UniversalCard
            title={t('anarchy_deps', 'Auto-Enable Required Dependencies')}
            subtitle={t(
              'anarchy_deps_clean_desc',
              'Automatically enables installed prerequisite {mods} and core frameworks whenever a dependent {mod} is activated.'
            )}
            isActive={rules.dependencies}
            statusColor={!rules.dependencies ? 'danger' : undefined}
            onClick={() => toggleRule('dependencies')}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_account_tree', 'account_tree')}
                tone={rules.dependencies ? 'success' : 'danger'}
                tileValue={rules.dependencies ? t('on', 'ON') : t('off', 'OFF')}
                rows={[
                  {
                    label: t('check', 'Guardrail'),
                    value: t('settings_guard_deps_short', 'Prerequisites'),
                  },
                  {
                    label: t('status', 'Status'),
                    value: rules.dependencies ? t('active', 'Active') : t('disabled', 'Disabled'),
                    tone: rules.dependencies ? 'success' : 'danger',
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={rules.dependencies ? 'success' : 'danger'}
                statusIcon={
                  rules.dependencies
                    ? t('icon_verified_user', 'verified_user')
                    : t('icon_warning', 'warning')
                }
                statusLabel={rules.dependencies ? t('active', 'Active') : t('disabled', 'Disabled')}
                toggleChecked={rules.dependencies}
                toggleDanger={!rules.dependencies}
              />
            }
          />

          <UniversalCard
            title={t('anarchy_intercept', 'Block Critical File Conflicts')}
            subtitle={t(
              'anarchy_intercept_clean_desc',
              'Warns and intercepts deployment when confirmed game-breaking binary or load-order collisions are detected in an active {Blueprint}.'
            )}
            isActive={rules.intercept}
            statusColor={!rules.intercept ? 'danger' : undefined}
            onClick={() => toggleRule('intercept')}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_gavel', 'gavel')}
                tone={rules.intercept ? 'success' : 'danger'}
                tileValue={rules.intercept ? t('on', 'ON') : t('off', 'OFF')}
                rows={[
                  {
                    label: t('check', 'Guardrail'),
                    value: t('settings_guard_conflict_short', 'Collision Shield'),
                  },
                  {
                    label: t('status', 'Status'),
                    value: rules.intercept ? t('active', 'Active') : t('disabled', 'Disabled'),
                    tone: rules.intercept ? 'success' : 'danger',
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={rules.intercept ? 'success' : 'danger'}
                statusIcon={
                  rules.intercept
                    ? t('icon_verified_user', 'verified_user')
                    : t('icon_warning', 'warning')
                }
                statusLabel={rules.intercept ? t('active', 'Active') : t('disabled', 'Disabled')}
                toggleChecked={rules.intercept}
                toggleDanger={!rules.intercept}
              />
            }
          />

          <UniversalCard
            title={t('patch_sim_title', '{Blueprint} Patch Readiness')}
            subtitle={t(
              'settings_patch_fire_drill_clean_desc',
              'Displays Patch Readiness simulations and compatibility meters across {Blueprints} and Command Center.'
            )}
            isActive={patchFireDrillEnabled}
            onClick={() => setPatchFireDrillEnabled(!patchFireDrillEnabled)}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_published_with_changes', 'published_with_changes')}
                tone={patchFireDrillEnabled ? 'success' : 'neutral'}
                tileValue={patchFireDrillEnabled ? t('on', 'ON') : t('off', 'OFF')}
                rows={[
                  {
                    label: t('term_blueprints', 'Play Sets'),
                    value: patchFireDrillEnabled
                      ? t('enabled', 'Enabled')
                      : t('disabled', 'Disabled'),
                    tone: patchFireDrillEnabled ? 'success' : 'neutral',
                  },
                  {
                    label: t('telemetry', 'Meters'),
                    value: patchFireDrillEnabled
                      ? t('visible', 'Visible')
                      : t('hidden', 'Hidden'),
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={patchFireDrillEnabled ? 'success' : 'neutral'}
                statusIcon={
                  patchFireDrillEnabled
                    ? t('icon_published_with_changes', 'published_with_changes')
                    : t('icon_visibility_off', 'visibility_off')
                }
                statusLabel={
                  patchFireDrillEnabled ? t('enabled', 'Enabled') : t('disabled', 'Disabled')
                }
                toggleChecked={patchFireDrillEnabled}
              />
            }
          />
        </SettingsGrid>
      </TabContainer>

      {/* SECTION 3: Workbench Config Editor History */}
      {isDesktop() && (
        <TabContainer
          title={t('settings_workbench_section', 'Workbench Config History')}
          icon={t('icon_construction', 'construction')}
        >
          <SettingsGrid>
            <UniversalCard
              title={t('settings_workbench_revisions_title', 'Workbench Revisions Per File')}
              subtitle={t(
                'timeline_copies_v2_desc',
                'Maximum number of Workbench file edit snapshots retained per configuration file before rotating the oldest revision.'
              )}
              onClick={() => setWorkbenchPanelState({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_content_copy', 'content_copy')}
                  tone="accent"
                  tileValue={`${currentRevisions}`}
                  rows={[
                    {
                      label: t('revisions', 'Revisions'),
                      value: `${currentRevisions}`,
                      mono: true,
                      tone: 'accent',
                    },
                    {
                      label: t('scope', 'Per Config File'),
                      value: t('active', 'Active'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_history', 'history')}
                  statusLabel={`${currentRevisions} ${t('revisions', 'Revisions')}`}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('settings_workbench_revisions_title', 'Workbench Revisions Per File')}
                  onActionClick={() => setWorkbenchPanelState({ open: true, mounted: true })}
                />
              }
            />

            <UniversalCard
              title={t('settings_workbench_storage_title', 'Workbench History Storage Cap')}
              subtitle={t(
                'timeline_size_v2_desc',
                'Total {Vault} disk budget allocated to Workbench config revision history before pruning the oldest snapshots.'
              )}
              onClick={() => setWorkbenchPanelState({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_hard_drive', 'hard_drive')}
                  tone="accent"
                  tileValue={formattedStorageCap(currentStorageMb)}
                  rows={[
                    {
                      label: t('storage', 'Storage Cap'),
                      value: formattedStorageCap(currentStorageMb),
                      mono: true,
                      tone: 'accent',
                    },
                    {
                      label: t('term_vault', 'Library'),
                      value: t('active', 'Active'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_hard_drive', 'hard_drive')}
                  statusLabel={formattedStorageCap(currentStorageMb)}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('settings_workbench_storage_title', 'Workbench History Storage Cap')}
                  onActionClick={() => setWorkbenchPanelState({ open: true, mounted: true })}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>
      )}

      {/* DRAG & DROP FILE BEHAVIOR SIDEPANEL */}
      {ingestPanelState.mounted && (
        <SidePanel
          isOpen={ingestPanelState.open}
          onClose={() => setIngestPanelState((prev) => ({ ...prev, open: false }))}
          title={t('settings_ingest_file_mode_title', 'Drag & Drop File Behavior')}
          subtitle={t('settings_vault_storage_intake_section', '{Vault} Storage & Intake')}
          icon={t('icon_drive_file_move', 'drive_file_move')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[660px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('settings_ingest_file_mode_title', 'Drag & Drop File Behavior')}
              icon={t('icon_folder_zip', 'folder_zip')}
              count={ingestOptions.length}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {ingestOptions.map((opt) => {
                  const isSelected = ingestFileMode === opt.id;
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={opt.icon}
                      isSelected={isSelected}
                      chipLabel={opt.chip}
                      tileValue={opt.chip}
                      rows={[
                        {
                          label: t('action', 'Action'),
                          value: opt.chip,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('source', 'Source File'),
                          value:
                            opt.id === 'move'
                              ? t('settings_ingest_clean_short', 'Auto-Clean')
                              : t('settings_ingest_keep_short', 'Keep Original'),
                        },
                      ]}
                      onClick={() => handleSelectIngestMode(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* WORKBENCH CONFIG HISTORY SIDEPANEL */}
      {workbenchPanelState.mounted && (
        <SidePanel
          isOpen={workbenchPanelState.open}
          onClose={() => setWorkbenchPanelState((prev) => ({ ...prev, open: false }))}
          title={t('settings_workbench_section', 'Workbench Config History')}
          subtitle={t(
            'settings_workbench_guide_desc',
            'Governs how many undo snapshots the Workbench editor keeps when you edit INI, JSON, or manifest config files. (Full game save and installation backups are configured separately in {Backups}.)'
          )}
          icon={t('icon_construction', 'construction')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[700px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('settings_workbench_revisions_title', 'Workbench Revisions Per File')}
              icon={t('icon_content_copy', 'content_copy')}
              count={`${currentRevisions}`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {revisionOptions.map((opt) => {
                  const isSelected = currentRevisions === opt.id;
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={t('icon_history', 'history')}
                      isSelected={isSelected}
                      chipLabel={`${opt.id}x`}
                      tileValue={`${opt.id}`}
                      rows={[
                        {
                          label: t('revisions', 'Revisions'),
                          value: `${opt.id}`,
                          barPercent: opt.barPercent,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('scope', 'Per Config File'),
                          value: t('active', 'Active'),
                        },
                      ]}
                      onClick={() => handleSelectRevisions(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t('settings_workbench_storage_title', 'Workbench History Storage Cap')}
              icon={t('icon_hard_drive', 'hard_drive')}
              count={formattedStorageCap(currentStorageMb)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {storageCapOptions.map((opt) => {
                  const isSelected = currentStorageMb === opt.id;
                  const capLabel = formattedStorageCap(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={t('icon_hard_drive', 'hard_drive')}
                      isSelected={isSelected}
                      chipLabel={capLabel}
                      tileValue={capLabel}
                      rows={[
                        {
                          label: t('storage', 'Storage Cap'),
                          value: capLabel,
                          barPercent: opt.barPercent,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('term_vault', 'Library'),
                          value: t('active', 'Active'),
                        },
                      ]}
                      onClick={() => handleSelectStorageCap(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* RESET & MANAGE LOCAL OVERRIDES SIDEPANEL */}
      {resetPanelState.mounted && (
        <SidePanel
          isOpen={resetPanelState.open}
          onClose={() => {
            setConfirmPurgeAllOverrides(false);
            setResetPanelState((prev) => ({ ...prev, open: false }));
          }}
          title={t('local_overrides_manager_title', 'Local Metadata Overrides')}
          subtitle={t('settings_vault_storage_intake_section', '{Vault} Storage & Intake')}
          icon={t('icon_tune', 'tune')}
          iconColorClass="text-[var(--danger)]"
          widthClass="w-[95vw] md:w-[760px]"
          headerActions={
            localOverrideEntries.length > 0 ? (
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t('icon_delete_forever', 'delete_forever')}
                  tooltip={t('btn_reset_all_local', 'Reset All Local Overrides')}
                  variant="danger"
                  onClick={() => setConfirmPurgeAllOverrides((prev) => !prev)}
                />
              </PanelHeaderGroup>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t('icon_delete_forever', 'delete_forever')}
              overline={t('settings_vault_storage_intake_section', '{Vault} Storage & Intake')}
              title={t('btn_reset_all_local', 'Reset All Local Overrides')}
              description={t(
                'reset_all_local_desc',
                'Permanently clear all locally saved metadata overrides for all {mods}.'
              )}
              badge={`${localOverrideEntries.length} ${t('saved', 'Saved')}`}
              badgeIcon={t('icon_edit_note', 'edit_note')}
              variant={localOverrideEntries.length > 0 ? 'danger' : 'accent'}
            >
              {localOverrideEntries.length > 0 && (
                <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] w-full">
                  {!confirmPurgeAllOverrides ? (
                    <ActionButton
                      variant="danger"
                      className="w-full"
                      icon={t('icon_delete_forever', 'delete_forever')}
                      label={`${t('btn_reset_all_local', 'Reset All Local Overrides')} (${localOverrideEntries.length})`}
                      onClick={() => setConfirmPurgeAllOverrides(true)}
                    />
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5 w-full">
                      <ActionButton
                        variant="danger"
                        className="w-full"
                        icon={t('icon_check', 'check')}
                        label={`${t('confirm_purge', 'Confirm Purge')} (${localOverrideEntries.length})`}
                        onClick={executeResetAllLocalOverrides}
                      />
                      <ActionButton
                        variant="glass"
                        className="w-full"
                        icon={t('icon_close', 'close')}
                        label={t('cancel', 'Cancel')}
                        onClick={() => setConfirmPurgeAllOverrides(false)}
                      />
                    </div>
                  )}
                </div>
              )}
            </SidePanelHeroCard>

            <UniversalGroup
              title={t('local_overrides_list_heading', 'Saved Local Overrides')}
              icon={t('icon_edit_note', 'edit_note')}
              count={filteredLocalOverrides.length}
            >
              {localOverrideEntries.length > 3 && (
                <ActionPill
                  searchQuery={overrideSearchQuery}
                  setSearchQuery={setOverrideSearchQuery}
                  searchPlaceholder={t(
                    'local_overrides_search_ph',
                    'Search overridden {mods}, authors, or hashes...'
                  )}
                />
              )}

              {filteredLocalOverrides.length === 0 ? (
                <EmptyState
                  icon={t('icon_check_circle', 'check_circle')}
                  title={
                    localOverrideEntries.length === 0
                      ? t('local_overrides_empty_title', 'No Local Overrides Saved')
                      : t('no_results', 'No Results Found')
                  }
                  subtitle={
                    localOverrideEntries.length === 0
                      ? t(
                          'local_overrides_empty_desc',
                          'All {mods} are currently using their canonical {Vault} and {Nexus} metadata.'
                        )
                      : undefined
                  }
                  minHeightClass="min-h-[220px]"
                />
              ) : (
                <div className="flex flex-col gap-2.5 w-full">
                  {filteredLocalOverrides.map((entry) => (
                    <div
                      key={entry.key}
                      className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_18%,transparent)] transition-colors flex items-start justify-between gap-3"
                    >
                      <div className="flex flex-col gap-2 min-w-0 flex-1">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="text-xs font-black text-[var(--text)] truncate">
                            {entry.title}
                          </span>
                          <span className="text-[10.5px] font-mono text-[var(--subtext)] opacity-75 no-text-case truncate">
                            {entry.subtitle}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {entry.fieldBadges.map((badge, idx) => (
                            <span key={`${entry.key}-b-${idx}`} className={VAULT_CHIP_CLASS}>
                              <span>{badge}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => executeDeleteSingleLocalOverride(entry.key, entry.title)}
                        className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center shrink-0 transition-colors cursor-pointer relative"
                      >
                        <span className="material-symbols-outlined !text-[16px]">
                          {t('icon_delete', 'delete')}
                        </span>
                        <HoverTooltip title={t('remove', '{Remove}')} variant="danger" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {versionPoolState.mounted && (
        <VaultVersionPoolSidePanel
          isOpen={versionPoolState.open}
          onClose={() => {
            setVersionPoolState((prev) => ({ ...prev, open: false }));
            refreshPoolStatus();
          }}
          setStatus={(msg: string) => useStore.getState().pushStatus(msg, 'info')}
          displayModList={modList || []}
        />
      )}
    </div>
  );
}
