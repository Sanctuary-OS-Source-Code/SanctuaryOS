import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import { useModalStore } from '../store/modalStore';
import {
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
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
import { SchemaChannelPreferenceCard } from '../components/SchemaChannelPreferenceCard';
import {
  useCloudSyncGuard,
  normalizeCloudPathKey,
  isCloudSyncFindingConsented,
  getCloudSessionCleanMods,
  setCloudSessionCleanMods,
} from '../utils/cloudSyncGuard';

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

export default function EngineTab({
  config,
  pickPath,
  updateConfig,
  gamePathMap,
  activeSpokeName,
}: any) {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const openCloudSyncGuard = useModalStore((s) => s.openCloudSyncGuard);
  const cloudSyncGuard = useCloudSyncGuard(activeWorkspaceId);
  const unconsentedEngineFindings = isDesktop()
    ? cloudSyncGuard.unconsentedFindings.filter(
        (f) =>
          f.role === 'mods_target' ||
          f.role === 'user_data' ||
          f.role === 'game_root' ||
          f.role === 'install_route'
      )
    : [];
  const findCloudFindingForDir = (dir: any) => {
    const dirNorm = normalizeCloudPathKey(dir?.value);
    if (!dirNorm || dirNorm === 'web') return undefined;
    return cloudSyncGuard.findings.find((f) => {
      if (
        normalizeCloudPathKey(f.configured_path) === dirNorm ||
        normalizeCloudPathKey(f.resolved_path) === dirNorm
      ) {
        return true;
      }
      if (dir?.rustKey === 'mods_path') {
        return f.role === 'mods_target' || f.role === 'install_route';
      }
      if (dir?.rustKey === 'docs_path') return f.role === 'user_data';
      if (dir?.rustKey === 'live_path') return f.role === 'game_root';
      return false;
    });
  };

  const currentAgencyLevel = Number(config?.engine_agency_level ?? 2);
  const currentBackupTarget = Number(config?.defcon_backup_target ?? 0);
  const currentEngineRetention = Number(config?.engine_retention_cycles ?? 5) || 5;
  const currentWorldRetention = Number(config?.world_retention_cycles ?? 5) || 5;
  const isDefconDisabled = currentAgencyLevel === 0;
  const capacityGb = Number(config?.vault_capacity_gb ?? 0);

  const [postLaunchAction, setPostLaunchAction] = useState<string>(() => {
    return localStorage.getItem('sanctuary_post_launch_action') || 'keep_open';
  });
  const [autoPurgeCachesOnLaunch, setAutoPurgeCachesOnLaunch] = useState<boolean>(() => {
    return localStorage.getItem('sanctuary_auto_purge_caches_on_launch') !== 'false';
  });
  const [sessionCleanModsOnExit, setSessionCleanModsOnExit] = useState<boolean>(() => {
    return getCloudSessionCleanMods(activeWorkspaceId);
  });
  const [detectingPaths, setDetectingPaths] = useState(false);

  // Lazy-mounted SidePanel states
  const [postLaunchPanel, setPostLaunchPanel] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [patchShieldPanel, setPatchShieldPanel] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [retentionPanel, setRetentionPanel] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [capacityPanel, setCapacityPanel] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });

  useEffect(() => {
    const syncCleanMods = () => {
      setSessionCleanModsOnExit(getCloudSessionCleanMods(activeWorkspaceId));
    };
    syncCleanMods();
    window.addEventListener('sanctuary-cloud-sync-consent-changed', syncCleanMods);
    return () => {
      window.removeEventListener('sanctuary-cloud-sync-consent-changed', syncCleanMods);
    };
  }, [activeWorkspaceId]);

  const handleToggleSessionCleanMods = () => {
    const next = !sessionCleanModsOnExit;
    setSessionCleanModsOnExit(next);
    setCloudSessionCleanMods(next, activeWorkspaceId);
  };

  const handlePostLaunchActionChange = (val: string) => {
    const clean = val === 'minimize' || val === 'close' ? val : 'keep_open';
    setPostLaunchAction(clean);
    localStorage.setItem('sanctuary_post_launch_action', clean);
  };

  const handleToggleAutoPurgeCaches = () => {
    const next = !autoPurgeCachesOnLaunch;
    setAutoPurgeCachesOnLaunch(next);
    localStorage.setItem('sanctuary_auto_purge_caches_on_launch', String(next));
  };

  // Strictly detects ONLY game-specific paths from the active GameSchema — NEVER modifies Master Vault Path
  const handleAutoDetectGamePaths = async () => {
    if (detectingPaths) return;
    setDetectingPaths(true);
    try {
      const activeGameSchema = useStore.getState().activeGameSchema;
      if (activeGameSchema) {
        await invoke('update_active_game_schema', { schema: activeGameSchema }).catch(() => {});
      }
      const detected: any = await invoke(
        'auto_detect_paths',
        config?.live_path && !config?.mods_path ? { livePathHint: config.live_path } : {}
      );
      const patch: Record<string, string> = {};
      if (detected?.live_path) patch.live_path = detected.live_path;
      if (detected?.mods_path) patch.mods_path = detected.mods_path;
      if (detected?.docs_path || detected?.user_data_path) {
        patch.docs_path = detected.docs_path || detected.user_data_path;
      }
      if (Object.keys(patch).length > 0) {
        await updateConfig(patch);
        useStore.getState().pushStatus(
          t('settings_auto_detect_success', 'Paths Auto-Detected Successfully!'),
          'success'
        );
      } else {
        useStore.getState().pushStatus(
          t('settings_auto_detect_fail', 'Failed to auto-detect paths.'),
          'warning'
        );
      }
    } catch {
      useStore.getState().pushStatus(
        t('settings_auto_detect_fail', 'Failed to auto-detect paths.'),
        'error'
      );
    } finally {
      setDetectingPaths(false);
    }
  };

  const unsetLabel = t('path_not_set', 'Not Set');
  const safeGamePaths = Array.isArray(gamePathMap) ? gamePathMap : [];
  const missingGamePathsCount = safeGamePaths.filter(
    (dir: any) => !dir?.value || !String(dir.value).trim() || dir.value === 'web'
  ).length;

  const getPostLaunchLabel = (val: string) =>
    val === 'minimize'
      ? t('settings_post_launch_minimize_short', 'Minimize')
      : val === 'close'
        ? t('close', 'Close')
        : t('settings_post_launch_keep_short', 'Stay Open');

  const postLaunchBadgeLabel = getPostLaunchLabel(postLaunchAction);

  const getAgencyChip = (lvl: number) =>
    lvl === 2
      ? t('active', 'Active')
      : lvl === 1
        ? t('agency_basic', 'Alert Only')
        : t('disabled', 'Disabled');

  const getTargetLabel = (tgt: number) =>
    tgt === 1
      ? t('target_world', 'Save Files Only')
      : tgt === 2
        ? t('target_engine', 'Game Files Only')
        : t('target_both_short', 'Both');

  const formatRetentionChip = (cycles: number) =>
    cycles >= 999 ? t('capacity_unlimited', 'Unlimited') : `${cycles}x`;

  const formatCapacityChip = (gb: number) =>
    gb > 0 ? `${gb} GB` : t('capacity_unlimited', 'Unlimited');

  const postLaunchOptions = [
    {
      id: 'keep_open',
      title: t('settings_post_launch_keep', 'Stay Open (Default)'),
      subtitle: t(
        'settings_post_launch_keep_card_desc',
        'Keeps Sanctuary OS visible on your desktop for live diagnostics, {Mod} notes, and post-session logs.'
      ),
      icon: t('icon_desktop_windows', 'desktop_windows'),
    },
    {
      id: 'minimize',
      title: t('settings_post_launch_minimize', 'Minimize Window on Launch'),
      subtitle: t(
        'settings_post_launch_minimize_card_desc',
        'Minimizes Sanctuary OS cleanly to your taskbar as soon as Quick Launch hands off to your game.'
      ),
      icon: t('icon_minimize', 'minimize'),
    },
    {
      id: 'close',
      title: t('settings_post_launch_close', 'Close Sanctuary OS on Launch'),
      subtitle: t(
        'settings_post_launch_close_card_desc',
        'Exits Sanctuary OS after launching your game to free all desktop window resources.'
      ),
      icon: t('icon_power_settings_new', 'power_settings_new'),
    },
  ];

  const agencyOptions = [
    {
      id: 2,
      title: t('agency_adv', 'Auto Backup (Recommended)'),
      subtitle: t(
        'agency_adv_card_desc',
        'Automatically seals a Copy-on-Write snapshot before game patches modify your binaries or save data.'
      ),
      icon: t('icon_bolt', 'bolt'),
    },
    {
      id: 1,
      title: t('agency_basic', 'Alert Only'),
      subtitle: t(
        'agency_basic_card_desc',
        'Notifies you when an upstream game update is detected without running automatic snapshots.'
      ),
      icon: t('icon_notifications_active', 'notifications_active'),
    },
    {
      id: 0,
      title: t('agency_none', 'Lone Wolf (No Alerts)'),
      subtitle: t(
        'agency_none_card_desc',
        'Disables automatic patch interception and pre-patch snapshots; manual {Backups} remain available.'
      ),
      icon: t('icon_shield_question', 'shield_question'),
    },
  ];

  const targetOptions = [
    {
      id: 0,
      title: t('target_both', 'Both (Recommended)'),
      subtitle: t(
        'target_both_card_desc',
        'Protects both Save Files and Game Engine binaries together in one atomic snapshot.'
      ),
      icon: t('icon_verified_user', 'verified_user'),
    },
    {
      id: 1,
      title: t('target_world', 'Save Files Only'),
      subtitle: t(
        'target_world_card_desc',
        'Snapshots only user save data and configuration folders during emergency patch lockdowns.'
      ),
      icon: t('icon_save', 'save'),
    },
    {
      id: 2,
      title: t('target_engine', 'Game Files Only'),
      subtitle: t(
        'target_engine_card_desc',
        'Snapshots only game installation binaries so you can roll back an incompatible engine update.'
      ),
      icon: t('icon_memory', 'memory'),
    },
  ];

  const retentionChoices = [
    {
      id: 1,
      title: t('keep_1', 'Keep Last 1'),
      subtitle: t(
        'retention_keep_1_desc',
        'Minimal footprint — retains only the latest verified snapshot.'
      ),
      barPercent: 18,
    },
    {
      id: 3,
      title: t('keep_3', 'Keep Last 3'),
      subtitle: t(
        'retention_keep_3_desc',
        'Compact 3-snapshot rollback window for lighter disk budgets.'
      ),
      barPercent: 36,
    },
    {
      id: 5,
      title: t('keep_5', 'Keep Last 5 (Default)'),
      subtitle: t(
        'retention_keep_5_desc',
        'Balanced 5-snapshot safety net across recent updates and sessions.'
      ),
      barPercent: 56,
    },
    {
      id: 10,
      title: t('keep_10', 'Keep Last 10'),
      subtitle: t(
        'retention_keep_10_desc',
        'Extended 10-snapshot archive for frequent patching and testing.'
      ),
      barPercent: 80,
    },
    {
      id: 999,
      title: t('keep_all', 'Never Auto-Purge'),
      subtitle: t(
        'retention_keep_all_desc',
        'Preserves every snapshot indefinitely without automatic rotation.'
      ),
      barPercent: 100,
    },
  ];

  const capacityChoices = [
    {
      id: 0,
      title: t('capacity_unlimited', 'Unlimited'),
      subtitle: t(
        'capacity_unlimited_card_desc',
        'No fixed disk cap; snapshot rotation is governed purely by your Save and Game retention counts.'
      ),
      barPercent: 100,
    },
    {
      id: 10,
      title: t('capacity_10_gb', '10 GB'),
      subtitle: t(
        'capacity_10_gb_card_desc',
        'Compact delta budget suited for lightweight games and handheld storage.'
      ),
      barPercent: 20,
    },
    {
      id: 25,
      title: t('capacity_25_gb', '25 GB'),
      subtitle: t(
        'capacity_25_gb_card_desc',
        'Balanced {Backups} budget for medium-sized installations and frequent save snapshots.'
      ),
      barPercent: 42,
    },
    {
      id: 50,
      title: t('capacity_50_gb', '50 GB'),
      subtitle: t(
        'capacity_50_gb_card_desc',
        'Generous delta capacity for multi-build engine rollbacks and large save histories.'
      ),
      barPercent: 68,
    },
    {
      id: 100,
      title: t('capacity_100_gb', '100 GB'),
      subtitle: t(
        'capacity_100_gb_card_desc',
        'Archival delta capacity for full AAA engine binary rollbacks.'
      ),
      barPercent: 88,
    },
  ];

  const handleSelectPostLaunch = (nextAction: string) => {
    if (nextAction === postLaunchAction) return;
    handlePostLaunchActionChange(nextAction);
    useStore.getState().pushStatus(
      `${t('settings_post_launch_title', 'Post-Launch Window Behavior')}: ${getPostLaunchLabel(
        nextAction
      )}`,
      'success'
    );
  };

  const handleSelectAgencyLevel = (nextLevel: number) => {
    if (nextLevel === currentAgencyLevel) return;
    updateConfig('engine_agency_level', nextLevel);
    useStore.getState().pushStatus(
      `${t('engine_agency', 'Emergency Backup Level')}: ${getAgencyChip(nextLevel)}`,
      'success'
    );
  };

  const handleSelectBackupTarget = (nextTarget: number) => {
    if (nextTarget === currentBackupTarget) return;
    updateConfig('defcon_backup_target', nextTarget);
    useStore.getState().pushStatus(
      `${t('defcon_target', 'Emergency Backup Target')}: ${getTargetLabel(nextTarget)}`,
      'success'
    );
  };

  const handleSelectEngineRetention = (nextCycles: number) => {
    if (nextCycles === currentEngineRetention) return;
    updateConfig('engine_retention_cycles', nextCycles);
    useStore.getState().pushStatus(
      `${t('engine_retention', 'Game Files Retention Policy')}: ${formatRetentionChip(nextCycles)}`,
      'success'
    );
  };

  const handleSelectWorldRetention = (nextCycles: number) => {
    if (nextCycles === currentWorldRetention) return;
    updateConfig('world_retention_cycles', nextCycles);
    useStore.getState().pushStatus(
      `${t('world_retention', 'Save Files Retention Policy')}: ${formatRetentionChip(nextCycles)}`,
      'success'
    );
  };

  const handleSelectCapacity = (nextGb: number) => {
    if (nextGb === capacityGb) return;
    updateConfig('vault_capacity_gb', nextGb);
    useStore.getState().pushStatus(
      `${t('vault_capacity', '{Backups} Limit')}: ${formatCapacityChip(nextGb)}`,
      'success'
    );
  };

  return (
    <div className="flex flex-col gap-12 w-full pb-32">
      {/* SECTION 1: Active Game Workspace Paths (Game-Only Auto Detect) */}
      {isDesktop() && safeGamePaths.length > 0 && (
        <TabContainer
          title={
            activeSpokeName
              ? `${activeSpokeName} • ${t('settings_game_paths_section', 'Game Paths')}`
              : t('settings_game_paths_section', 'Game Paths')
          }
          icon={t('icon_folder_managed', 'folder_managed')}
          actions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={detectingPaths ? t('icon_sync', 'sync') : t('icon_troubleshoot', 'troubleshoot')}
                tooltip={t('auto_detect', 'Auto Detect')}
                disabled={detectingPaths}
                onClick={() => void handleAutoDetectGamePaths()}
              />
            </PanelHeaderGroup>
          }
        >
          <SettingsGrid>
            {missingGamePathsCount > 0 && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t('icon_folder_off', 'folder_off')}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t('icon_warning', 'warning')}
                badgeLabel={`${missingGamePathsCount} ${unsetLabel}`}
                overline={activeSpokeName || t('scope_workspace', 'Workspace Scope')}
                title={t('settings_coords_missing_title', 'Workspace Paths Incomplete')}
                description={t(
                  'settings_game_paths_guide_desc',
                  'These folders bind strictly to the active game workspace so Quick Launch, {Blueprint} deployment, and {Backups} target the right installation. Auto Detect scans schema locations for this game without altering your OS-wide Master {Vault} Path.'
                )}
                actionLabel={t('auto_detect', 'Auto Detect')}
                actionIcon={t('icon_troubleshoot', 'troubleshoot')}
                actionVariant="warning"
                onAction={handleAutoDetectGamePaths}
              />
            )}

            {unconsentedEngineFindings.length > 0 && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                icon={t('icon_cloud_sync', 'cloud_sync')}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t('icon_warning', 'warning')}
                badgeLabel={Array.from(
                  new Set(unconsentedEngineFindings.map((f) => f.provider))
                ).join(', ')}
                overline={t('cloud_guard_panel_title', 'Cloud-Sync Folder Guard')}
                title={t(
                  'cloud_guard_engine_warn_title',
                  'Cloud Sync Detected In Game Paths'
                )}
                description={t(
                  'cloud_guard_engine_warn_desc',
                  'One or more active workspace paths resolve inside a cloud-synced folder. Review hydration pinning, local relocation, or explicit consent—nothing changes automatically.'
                )}
                actionLabel={t('cloud_guard_review_btn', 'Review Cloud-Sync Options')}
                actionIcon={t('icon_verified_user', 'verified_user')}
                actionVariant="warning"
                onAction={() => openCloudSyncGuard()}
              />
            )}

            {safeGamePaths.map((dir: any) => {
              const isUnset = !dir.value || !String(dir.value).trim() || dir.value === 'web';
              const dirCloudFinding = isDesktop() ? findCloudFindingForDir(dir) : undefined;
              const isDirCloudUnconsented = Boolean(
                dirCloudFinding && !isCloudSyncFindingConsented(dirCloudFinding)
              );
              const maskedPath = obfuscatePath(dir.value, unsetLabel);
              const pathTone = isUnset || isDirCloudUnconsented ? 'warning' : 'success';
              return (
                <UniversalCard
                  key={dir.rustKey}
                  title={dir.label}
                  subtitle={dir.description}
                  isActive={!isUnset && !isDirCloudUnconsented}
                  statusColor={isUnset || isDirCloudUnconsented ? 'warning' : undefined}
                  onClick={() => pickPath(dir.rustKey, dir.label)}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={dir.icon || t('icon_folder', 'folder')}
                      tone={pathTone}
                      pathLabel={activeSpokeName || t('scope_workspace', 'Workspace')}
                      pathValue={maskedPath}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone={pathTone}
                      statusIcon={
                        isUnset
                          ? t('icon_warning', 'warning')
                          : t('icon_check_circle', 'check_circle')
                      }
                      statusLabel={
                        isUnset
                          ? unsetLabel
                          : t('workspace_badge_configured', 'Configured')
                      }
                      extraChip={
                        dirCloudFinding ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openCloudSyncGuard();
                            }}
                            className={`${VAULT_CHIP_CLASS} cursor-pointer bg-transparent`}
                          >
                            <span
                              className={`material-symbols-outlined !text-[12px] ${
                                isDirCloudUnconsented
                                  ? 'text-[var(--warning)]'
                                  : 'text-[var(--success)]'
                              }`}
                            >
                              {t('icon_cloud_sync', 'cloud_sync')}
                            </span>
                            <span
                              className={
                                isDirCloudUnconsented
                                  ? 'text-[var(--warning)]'
                                  : 'text-[var(--success)]'
                              }
                            >
                              {dirCloudFinding.provider}
                            </span>
                          </button>
                        ) : undefined
                      }
                      actionIcon={t('icon_folder_open', 'folder_open')}
                      actionTooltip={t('btn_calibrate', 'Select Folder')}
                      onActionClick={() => pickPath(dir.rustKey, dir.label)}
                    />
                  }
                />
              );
            })}
            <SchemaChannelPreferenceCard />
          </SettingsGrid>
        </TabContainer>
      )}

      {/* SECTION 2: Quick Launch Behavior */}
      {isDesktop() && (
        <TabContainer
          title={t('settings_quick_launch_section', 'Quick Launch')}
          icon={t('icon_rocket_launch', 'rocket_launch')}
        >
          <SettingsGrid>
            <UniversalCard
              title={t('settings_post_launch_title', 'Post-Launch Window Behavior')}
              subtitle={t(
                'settings_post_launch_desc',
                'Choose whether Sanctuary OS stays open, minimizes to the taskbar, or closes automatically after Quick Launch starts your game.'
              )}
              onClick={() => setPostLaunchPanel({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={
                    postLaunchAction === 'minimize'
                      ? t('icon_minimize', 'minimize')
                      : postLaunchAction === 'close'
                        ? t('icon_power_settings_new', 'power_settings_new')
                        : t('icon_desktop_windows', 'desktop_windows')
                  }
                  tone="accent"
                  rows={[
                    {
                      label: t('settings_quick_launch_section', 'Quick Launch'),
                      value: postLaunchBadgeLabel,
                      tone: 'accent',
                    },
                    {
                      label: t('window', 'Window'),
                      value:
                        postLaunchOptions.find((o) => o.id === postLaunchAction)?.title ||
                        postLaunchBadgeLabel,
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_rocket_launch', 'rocket_launch')}
                  statusLabel={postLaunchBadgeLabel}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('settings_post_launch_title', 'Post-Launch Window Behavior')}
                  onActionClick={() => setPostLaunchPanel({ open: true, mounted: true })}
                />
              }
            />

            <UniversalCard
              title={t('settings_auto_purge_cache_title', 'Purge Stale Game Caches on Launch')}
              subtitle={t(
                'settings_auto_purge_cache_clean_desc',
                'Automatically clears temporary game cache files right before Quick Launch starts so updated {mods} load cleanly without stale cache data.'
              )}
              isActive={autoPurgeCachesOnLaunch}
              onClick={handleToggleAutoPurgeCaches}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_cleaning_services', 'cleaning_services')}
                  tone={autoPurgeCachesOnLaunch ? 'success' : 'neutral'}
                  tileValue={autoPurgeCachesOnLaunch ? t('on', 'ON') : t('off', 'OFF')}
                  rows={[
                    {
                      label: t('trigger', 'Trigger'),
                      value: t('settings_quick_launch_section', 'Quick Launch'),
                    },
                    {
                      label: t('status', 'Status'),
                      value: autoPurgeCachesOnLaunch
                        ? t('enabled', 'Enabled')
                        : t('disabled', 'Disabled'),
                      tone: autoPurgeCachesOnLaunch ? 'success' : 'neutral',
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={autoPurgeCachesOnLaunch ? 'success' : 'neutral'}
                  statusIcon={
                    autoPurgeCachesOnLaunch
                      ? t('icon_cleaning_services', 'cleaning_services')
                      : t('icon_block', 'block')
                  }
                  statusLabel={
                    autoPurgeCachesOnLaunch ? t('enabled', 'Enabled') : t('disabled', 'Disabled')
                  }
                  toggleChecked={autoPurgeCachesOnLaunch}
                />
              }
            />

            <UniversalCard
              title={t('settings_session_clean_mods_title', 'Clean {Mods} Symlinks When Game Closes')}
              subtitle={t(
                'settings_session_clean_mods_clean_desc',
                'Removes deployed {Blueprint} symlinks after your game exits so cloud-sync folders stay clear at rest, then redeploys cleanly on next launch.'
              )}
              isActive={sessionCleanModsOnExit}
              onClick={handleToggleSessionCleanMods}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_auto_delete', 'auto_delete')}
                  tone={sessionCleanModsOnExit ? 'success' : 'neutral'}
                  tileValue={sessionCleanModsOnExit ? t('on', 'ON') : t('off', 'OFF')}
                  rows={[
                    {
                      label: t('cloud_guard_panel_title', 'Cloud Guard'),
                      value: sessionCleanModsOnExit
                        ? t('active', 'Active')
                        : t('disabled', 'Disabled'),
                      tone: sessionCleanModsOnExit ? 'success' : 'neutral',
                    },
                    {
                      label: t('term_blueprints', 'Play Sets'),
                      value: sessionCleanModsOnExit
                        ? t('settings_session_clean_short', 'Clean On Exit')
                        : t('settings_session_persist_short', 'Keep Deployed'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={sessionCleanModsOnExit ? 'success' : 'neutral'}
                  statusIcon={
                    sessionCleanModsOnExit
                      ? t('icon_cloud_done', 'cloud_done')
                      : t('icon_link', 'link')
                  }
                  statusLabel={
                    sessionCleanModsOnExit ? t('enabled', 'Enabled') : t('disabled', 'Disabled')
                  }
                  toggleChecked={sessionCleanModsOnExit}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>
      )}

      {/* SECTION 3: Backups / Time Capsule (Save & Game Engine Protection) */}
      {isDesktop() && (
        <TabContainer
          title={
            activeSpokeName
              ? `${activeSpokeName} • ${t('term_backups', 'Backups')}`
              : t('term_backups', 'Backups')
          }
          icon={t('icon_history', 'history')}
        >
          <SettingsGrid>
            {isDefconDisabled && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t('icon_shield_question', 'shield_question')}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t('icon_warning', 'warning')}
                badgeLabel={t('disabled', 'Disabled')}
                overline={t('settings_backups_guide_overline', 'Copy-on-Write Protection')}
                title={t('settings_backups_manual_title', 'Autonomous Patch Backups Disabled')}
                description={t(
                  'settings_backups_guide_desc',
                  '{Backups} seals Copy-on-Write / hardlinked snapshots of your Save Files and Game Engine binaries—only changed files consume new disk space. Storage limits and retention counts automatically prune older snapshots while always preserving your newest baseline.'
                )}
                actionLabel={t('settings_enable_auto_backup', 'Enable Auto Backup')}
                actionIcon={t('icon_bolt', 'bolt')}
                actionVariant="warning"
                onAction={() => updateConfig('engine_agency_level', 2)}
              />
            )}

            {/* Card 1: Emergency Patch Shield (Level + Target) */}
            <UniversalCard
              title={t('engine_agency', 'Emergency Backup Level')}
              subtitle={t(
                'engine_agency_desc',
                'How Sanctuary OS responds on Desktop open or live DEFCON when a game patch is detected.'
              )}
              isActive={!isDefconDisabled}
              statusColor={isDefconDisabled ? 'warning' : undefined}
              onClick={() => setPatchShieldPanel({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_security', 'security')}
                  tone={isDefconDisabled ? 'warning' : 'success'}
                  rows={[
                    {
                      label: t('mode', 'Response'),
                      value: getAgencyChip(currentAgencyLevel),
                      tone: isDefconDisabled ? 'warning' : 'success',
                    },
                    {
                      label: t('target', 'Target'),
                      value: getTargetLabel(currentBackupTarget),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={isDefconDisabled ? 'warning' : 'success'}
                  statusIcon={
                    isDefconDisabled
                      ? t('icon_warning', 'warning')
                      : t('icon_bolt', 'bolt')
                  }
                  statusLabel={getAgencyChip(currentAgencyLevel)}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('engine_agency', 'Emergency Backup Level')}
                  onActionClick={() => setPatchShieldPanel({ open: true, mounted: true })}
                />
              }
            />

            {/* Card 2: Snapshot Retention Policy (Game Files + Save Files) */}
            <UniversalCard
              title={t('settings_snapshot_retention_card_title', 'Snapshot Retention Policy')}
              subtitle={t(
                'settings_snapshot_retention_card_desc',
                'Choose how many Game Engine binary and Save File snapshots {Backups} retains before rotating older copies.'
              )}
              onClick={() => setRetentionPanel({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_history', 'history')}
                  tone="accent"
                  rows={[
                    {
                      label: t('target_engine', 'Game Files Only'),
                      value: formatRetentionChip(currentEngineRetention),
                      icon: t('icon_memory', 'memory'),
                      mono: true,
                      tone: 'accent',
                    },
                    {
                      label: t('target_world', 'Save Files Only'),
                      value: formatRetentionChip(currentWorldRetention),
                      icon: t('icon_save', 'save'),
                      mono: true,
                      tone: 'accent',
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_history', 'history')}
                  statusLabel={`${formatRetentionChip(currentEngineRetention)} / ${formatRetentionChip(
                    currentWorldRetention
                  )}`}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('settings_snapshot_retention_card_title', 'Snapshot Retention Policy')}
                  onActionClick={() => setRetentionPanel({ open: true, mounted: true })}
                />
              }
            />

            {/* Card 3: Backups Storage Limit */}
            <UniversalCard
              title={t('vault_capacity', '{Backups} Limit')}
              subtitle={t(
                'vault_capacity_v2_desc',
                'Maximum physical delta storage allocated to {Backups} snapshots in this workspace before auto-pruning oldest backups.'
              )}
              onClick={() => setCapacityPanel({ open: true, mounted: true })}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_inventory_2', 'inventory_2')}
                  tone="accent"
                  tileValue={capacityGb > 0 ? `${capacityGb}G` : '∞'}
                  rows={[
                    {
                      label: t('vault_capacity', '{Backups} Limit'),
                      value: formatCapacityChip(capacityGb),
                      mono: true,
                      tone: 'accent',
                    },
                    {
                      label: t('storage', 'Storage'),
                      value: t('settings_cow_short', 'Copy-on-Write'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_storage', 'storage')}
                  statusLabel={formatCapacityChip(capacityGb)}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('vault_capacity', '{Backups} Limit')}
                  onActionClick={() => setCapacityPanel({ open: true, mounted: true })}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>
      )}

      {/* SIDEPANEL 1: POST-LAUNCH WINDOW BEHAVIOR */}
      {postLaunchPanel.mounted && (
        <SidePanel
          isOpen={postLaunchPanel.open}
          onClose={() => setPostLaunchPanel((prev) => ({ ...prev, open: false }))}
          title={t('settings_post_launch_title', 'Post-Launch Window Behavior')}
          subtitle={t('settings_quick_launch_section', 'Quick Launch')}
          icon={t('icon_rocket_launch', 'rocket_launch')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[660px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('settings_post_launch_title', 'Post-Launch Window Behavior')}
              icon={t('icon_desktop_windows', 'desktop_windows')}
              count={postLaunchOptions.length}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {postLaunchOptions.map((opt) => {
                  const isSelected = postLaunchAction === opt.id;
                  const shortLabel = getPostLaunchLabel(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={opt.icon}
                      isSelected={isSelected}
                      chipLabel={shortLabel}
                      rows={[
                        {
                          label: t('window', 'Window'),
                          value: shortLabel,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('trigger', 'Trigger'),
                          value: t('settings_quick_launch_section', 'Quick Launch'),
                        },
                      ]}
                      onClick={() => handleSelectPostLaunch(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* SIDEPANEL 2: EMERGENCY PATCH SHIELD (AGENCY LEVEL + TARGET) */}
      {patchShieldPanel.mounted && (
        <SidePanel
          isOpen={patchShieldPanel.open}
          onClose={() => setPatchShieldPanel((prev) => ({ ...prev, open: false }))}
          title={t('engine_agency', 'Emergency Backup Level')}
          subtitle={t('term_backups', 'Backups')}
          icon={t('icon_security', 'security')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[680px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('engine_agency', 'Emergency Backup Level')}
              icon={t('icon_bolt', 'bolt')}
              count={agencyOptions.length}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {agencyOptions.map((opt) => {
                  const isSelected = currentAgencyLevel === opt.id;
                  const chip = getAgencyChip(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={opt.icon}
                      isSelected={isSelected}
                      tone={opt.id === 0 ? 'warning' : opt.id === 2 ? 'success' : 'accent'}
                      chipLabel={chip}
                      rows={[
                        {
                          label: t('mode', 'Response'),
                          value: chip,
                          tone: isSelected
                            ? opt.id === 0
                              ? 'warning'
                              : opt.id === 2
                                ? 'success'
                                : 'accent'
                            : 'neutral',
                        },
                        {
                          label: t('term_backups', 'Backups'),
                          value:
                            opt.id === 2
                              ? t('settings_cow_short', 'Copy-on-Write')
                              : opt.id === 1
                                ? t('agency_basic', 'Alert Only')
                                : t('manual', 'Manual'),
                        },
                      ]}
                      onClick={() => handleSelectAgencyLevel(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t('defcon_target', 'Emergency Backup Target')}
              icon={t('icon_shield', 'shield')}
              count={targetOptions.length}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {targetOptions.map((opt) => {
                  const isSelected = currentBackupTarget === opt.id;
                  const tgtLabel = getTargetLabel(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={opt.icon}
                      isSelected={isSelected}
                      chipLabel={tgtLabel}
                      rows={[
                        {
                          label: t('target', 'Target'),
                          value: tgtLabel,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('storage', 'Storage'),
                          value: t('settings_cow_short', 'Copy-on-Write'),
                        },
                      ]}
                      onClick={() => handleSelectBackupTarget(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* SIDEPANEL 3: SNAPSHOT RETENTION POLICY (GAME FILES + SAVE FILES) */}
      {retentionPanel.mounted && (
        <SidePanel
          isOpen={retentionPanel.open}
          onClose={() => setRetentionPanel((prev) => ({ ...prev, open: false }))}
          title={t('settings_snapshot_retention_card_title', 'Snapshot Retention Policy')}
          subtitle={t(
            'settings_snapshot_retention_card_desc',
            'Choose how many Game Engine binary and Save File snapshots {Backups} retains before rotating older copies.'
          )}
          icon={t('icon_history', 'history')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[700px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('engine_retention', 'Game Files Retention Policy')}
              icon={t('icon_memory', 'memory')}
              count={formatRetentionChip(currentEngineRetention)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {retentionChoices.map((opt) => {
                  const isSelected = currentEngineRetention === opt.id;
                  const chip = formatRetentionChip(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={t('icon_memory', 'memory')}
                      isSelected={isSelected}
                      chipLabel={chip}
                      tileValue={opt.id >= 999 ? '∞' : `${opt.id}x`}
                      rows={[
                        {
                          label: t('depth', 'Depth'),
                          value: chip,
                          barPercent: opt.barPercent,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('target', 'Target'),
                          value: t('target_engine', 'Game Files Only'),
                        },
                      ]}
                      onClick={() => handleSelectEngineRetention(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t('world_retention', 'Save Files Retention Policy')}
              icon={t('icon_save', 'save')}
              count={formatRetentionChip(currentWorldRetention)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {retentionChoices.map((opt) => {
                  const isSelected = currentWorldRetention === opt.id;
                  const chip = formatRetentionChip(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={t('icon_save', 'save')}
                      isSelected={isSelected}
                      chipLabel={chip}
                      tileValue={opt.id >= 999 ? '∞' : `${opt.id}x`}
                      rows={[
                        {
                          label: t('depth', 'Depth'),
                          value: chip,
                          barPercent: opt.barPercent,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('target', 'Target'),
                          value: t('target_world', 'Save Files Only'),
                        },
                      ]}
                      onClick={() => handleSelectWorldRetention(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* SIDEPANEL 4: BACKUPS STORAGE LIMIT */}
      {capacityPanel.mounted && (
        <SidePanel
          isOpen={capacityPanel.open}
          onClose={() => setCapacityPanel((prev) => ({ ...prev, open: false }))}
          title={t('vault_capacity', '{Backups} Limit')}
          subtitle={t(
            'vault_capacity_v2_desc',
            'Maximum physical delta storage allocated to {Backups} snapshots in this workspace before auto-pruning oldest backups.'
          )}
          icon={t('icon_inventory_2', 'inventory_2')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[680px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('vault_capacity', '{Backups} Limit')}
              icon={t('icon_storage', 'storage')}
              count={formatCapacityChip(capacityGb)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {capacityChoices.map((opt) => {
                  const isSelected = capacityGb === opt.id;
                  const chip = formatCapacityChip(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={t('icon_hard_drive', 'hard_drive')}
                      isSelected={isSelected}
                      chipLabel={chip}
                      tileValue={opt.id > 0 ? `${opt.id}G` : '∞'}
                      rows={[
                        {
                          label: t('vault_capacity', '{Backups} Limit'),
                          value: chip,
                          barPercent: opt.barPercent,
                          tone: isSelected ? 'accent' : 'neutral',
                        },
                        {
                          label: t('storage', 'Storage'),
                          value: t('settings_cow_short', 'Copy-on-Write'),
                        },
                      ]}
                      onClick={() => handleSelectCapacity(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}
    </div>
  );
}
