import { useState, useEffect, useCallback, useMemo } from 'react';
import { useLexicon } from '../LexiconContext';
import {
  SettingsToggle,
  TabContainer,
  SettingsGrid,
  SettingsBannerOverlay,
  SettingsTelemetryBanner,
  SettingsPickerCard,
  type SettingsTone,
} from './shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import {
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
} from '../components/universal/UniversalLayout';
import { LiquidGlassAlertCard } from '../components/BlueprintPatchReadiness';
import {
  ActionButton,
  SidePanel,
  ActionPill,
  InlineFilterGroup,
  HoverTooltip,
  PanelHeaderGroup,
  PanelHeaderButton,
  EmptyState,
  VAULT_CHIP_CLASS,
} from '../shared';
import { supabase, supabaseAuth } from '../supabase';
import { useStore } from '../store';
import { getSupporterState } from '../utils/supporterManager';
import { isDesktop } from '../utils/envUtils';
import {
  NotificationCategory,
  NotificationDeliveryMode,
  NotificationDeviceRouting,
  SystemNotificationPermissionState,
  ALL_NOTIFICATION_CATEGORIES,
  getNotificationMode,
  setNotificationMode,
  setAllNotificationModes,
  getNotificationDeviceRouting,
  setNotificationDeviceRouting,
  getCrossWorkspaceNotificationsEnabled,
  setCrossWorkspaceNotificationsEnabled,
  getAllowedCrossWorkspaceSpokes,
  setAllowedCrossWorkspaceSpokes,
  setNotificationScopePreference,
  clearSpokeNotificationOverrides,
  getAvailableSpokeWorkspaces,
  getSystemNotificationPermissionState,
  requestSystemNotificationPermission,
  notifyOS,
  getModAlertsBlueprintScope,
  setModAlertsBlueprintScope,
  getMutedSpokesForCategory,
  setMutedSpokesForCategory,
  syncCrossDeviceNotificationState,
  getNotificationLastSyncedAt,
} from '../utils/notificationHelper';

interface CategoryCardDescriptor {
  id: NotificationCategory;
  title: string;
  subtitle: string;
  sectionLabel: string;
  icon: string;
  isGlobalOnly?: boolean;
}

export default function NotificationsTab() {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((state: any) => state.activeWorkspaceId);
  const workspaces = useStore((state: any) => state.workspaces);
  const playSets = useStore((state: any) => state.playSets);
  const session = useStore((state: any) => state.session);
  const localOnly = useStore((state: any) => state.localOnly);

  const [modAlertsBpScope, setModAlertsBpScopeState] = useState<string>(() =>
    getModAlertsBlueprintScope()
  );

  const [availableSpokes, setAvailableSpokes] = useState<
    Array<{ id: string; schema_id: string; name: string; icon?: string }>
  >([]);

  const [crossWorkspaceEnabled, setCrossWorkspaceEnabledState] = useState<boolean>(() =>
    getCrossWorkspaceNotificationsEnabled()
  );
  const [deviceRouting, setDeviceRoutingState] = useState<NotificationDeviceRouting>(() =>
    getNotificationDeviceRouting()
  );

  const readGlobalModes = useCallback(() => {
    return {
      keepers_news: getNotificationMode('keepers_news', 'global'),
      patch_update_logs: getNotificationMode('patch_update_logs', 'global'),
      defcon: getNotificationMode('defcon', 'global'),
      alert_banner: getNotificationMode('alert_banner', 'global'),
      system_dispatch: getNotificationMode('system_dispatch', 'global'),
      mod_alerts: getNotificationMode('mod_alerts', 'global'),
      new_posts: getNotificationMode('new_posts', 'global'),
      replies: getNotificationMode('replies', 'global'),
      support: getNotificationMode('support', 'global'),
    };
  }, []);

  const [modes, setModes] = useState<Record<NotificationCategory, NotificationDeliveryMode>>(() =>
    readGlobalModes()
  );

  const [permissionState, setPermissionState] = useState<SystemNotificationPermissionState>(() =>
    isDesktop() ||
    (typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted')
      ? 'granted'
      : 'prompt'
  );

  // Lazy-mounted SidePanel states
  const [systemPanelState, setSystemPanelState] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [bulkPanelState, setBulkPanelState] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [categoryPanelState, setCategoryPanelState] = useState<{
    open: boolean;
    mounted: boolean;
    categoryId: NotificationCategory | null;
  }>({ open: false, mounted: false, categoryId: null });
  const [masonPanelState, setMasonPanelState] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });

  const [masonAlerts, setMasonAlerts] = useState<Record<string, boolean>>(() =>
    JSON.parse(localStorage.getItem('sanctuary_mason_alerts') || '{}')
  );
  const [followedMasons, setFollowedMasons] = useState<any[]>([]);
  const [masonSearchQuery, setMasonSearchQuery] = useState('');
  const [masonAlertFilter, setMasonAlertFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [masonVerifiedFilter, setMasonVerifiedFilter] = useState<'all' | 'verified' | 'standard'>('all');

  useEffect(() => {
    setNotificationScopePreference('global');
    let mounted = true;
    getAvailableSpokeWorkspaces(supabaseAuth, workspaces).then((list) => {
      if (mounted) {
        setAvailableSpokes(list);
      }
    });
    return () => {
      mounted = false;
    };
  }, [workspaces, activeWorkspaceId]);

  const readMutedSpokesMap = useCallback(() => {
    const map = {} as Record<NotificationCategory, string[]>;
    ALL_NOTIFICATION_CATEGORIES.forEach((cat) => {
      map[cat] = getMutedSpokesForCategory(cat);
    });
    return map;
  }, []);

  const [mutedSpokesByCat, setMutedSpokesByCat] = useState<Record<NotificationCategory, string[]>>(
    () => readMutedSpokesMap()
  );
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() =>
    getNotificationLastSyncedAt()
  );

  const syncState = useCallback(async () => {
    setModAlertsBpScopeState(getModAlertsBlueprintScope());
    setCrossWorkspaceEnabledState(getCrossWorkspaceNotificationsEnabled());
    setDeviceRoutingState(getNotificationDeviceRouting());
    setModes(readGlobalModes());
    setMutedSpokesByCat(readMutedSpokesMap());
    setLastSyncedAt(getNotificationLastSyncedAt());
    const perm = await getSystemNotificationPermissionState();
    setPermissionState(perm);
  }, [readGlobalModes, readMutedSpokesMap]);

  useEffect(() => {
    syncState();
    const handleSyncCompleted = () => setLastSyncedAt(getNotificationLastSyncedAt());
    window.addEventListener('sanctuary_notification_prefs_changed', syncState);
    window.addEventListener('sanctuary_notification_sync_completed', handleSyncCompleted);
    return () => {
      window.removeEventListener('sanctuary_notification_prefs_changed', syncState);
      window.removeEventListener('sanctuary_notification_sync_completed', handleSyncCompleted);
    };
  }, [syncState]);

  const handleManualCloudSync = async () => {
    if (!session?.user?.id || localOnly || isSyncingCloud) return;
    setIsSyncingCloud(true);
    try {
      const ok = await syncCrossDeviceNotificationState(session, { force: true });
      setLastSyncedAt(getNotificationLastSyncedAt());
      if (ok) {
        useStore
          .getState()
          .pushStatus(
            t(
              'notify_cloud_sync_complete',
              'Zero-PII alert & notification state synced across devices.'
            )
          );
      }
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const fetchFollows = useCallback(async () => {
    const mergedMap = new Map<string, any>();

    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.user?.id) {
      const { data } = await supabase
        .from('mason_followers')
        .select('mason_id, masons(*)')
        .eq('user_id', session.user.id);
      if (data) {
        for (const row of data as any[]) {
          const m = Array.isArray(row.masons) ? row.masons[0] : row.masons;
          if (m && m.id) {
            mergedMap.set(String(m.id), {
              id: String(m.id),
              name: m.name || t('unknown_architect', 'Unknown'),
              avatar_url: m.avatar_url || null,
              is_verified: Boolean(m.is_verified),
              tagline:
                m.tagline && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(m.tagline).replace(/^@/, ''))
                  ? String(m.tagline)
                  : '',
            });
          }
        }
      }
    }

    try {
      const localState = await getSupporterState();
      const localFollows = localState?.follows || [];
      const missingIds = localFollows
        .map((f) => String(f.mason_id))
        .filter((id) => id && !mergedMap.has(id));

      if (missingIds.length > 0) {
        const { data: extraMasons } = await supabase
          .from('masons')
          .select('*')
          .in('id', missingIds);
        if (extraMasons) {
          for (const m of extraMasons as any[]) {
            if (m && m.id) {
              mergedMap.set(String(m.id), {
                id: String(m.id),
                name: m.name || t('unknown_architect', 'Unknown'),
                avatar_url: m.avatar_url || null,
                is_verified: Boolean(m.is_verified),
                tagline:
                  m.tagline && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(m.tagline).replace(/^@/, ''))
                    ? String(m.tagline)
                    : '',
              });
            }
          }
        }
      }

      for (const f of localFollows) {
        const id = String(f.mason_id || '');
        if (id && !mergedMap.has(id)) {
          mergedMap.set(id, {
            id,
            name: f.mason_name || t('unknown_architect', 'Unknown'),
            avatar_url: null,
            is_verified: false,
            tagline: '',
          });
        }
      }
    } catch {
      // Ignore if local supporter vault unavailable
    }

    setFollowedMasons(
      Array.from(mergedMap.values()).sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || ''))
      )
    );
  }, [t]);

  useEffect(() => {
    fetchFollows();
  }, [fetchFollows, masonPanelState.open]);

  const filteredFollowedMasons = useMemo(() => {
    const q = masonSearchQuery.trim().toLowerCase();
    return followedMasons.filter((m) => {
      if (q) {
        const matchName = String(m.name || '').toLowerCase().includes(q);
        const matchTagline = String(m.tagline || '').toLowerCase().includes(q);
        if (!matchName && !matchTagline) return false;
      }
      const isAlertOn = Boolean(masonAlerts[m.id]);
      if (masonAlertFilter === 'enabled' && !isAlertOn) return false;
      if (masonAlertFilter === 'disabled' && isAlertOn) return false;
      if (masonVerifiedFilter === 'verified' && !m.is_verified) return false;
      if (masonVerifiedFilter === 'standard' && m.is_verified) return false;
      return true;
    });
  }, [followedMasons, masonSearchQuery, masonAlertFilter, masonVerifiedFilter, masonAlerts]);

  const toggleMasonAlert = (id: string) => {
    const newVal = { ...masonAlerts, [id]: !masonAlerts[id] };
    setMasonAlerts(newVal);
    localStorage.setItem('sanctuary_mason_alerts', JSON.stringify(newVal));
  };

  const setAllMasonAlerts = (enabled: boolean) => {
    const next: Record<string, boolean> = { ...masonAlerts };
    followedMasons.forEach((m) => {
      next[m.id] = enabled;
    });
    setMasonAlerts(next);
    localStorage.setItem('sanctuary_mason_alerts', JSON.stringify(next));
  };

  const toggleCrossWorkspace = () => {
    const nextVal = !crossWorkspaceEnabled;
    const allIds = availableSpokes.map((s) => s.schema_id);
    if (nextVal) {
      setCrossWorkspaceEnabledState(true);
      setCrossWorkspaceNotificationsEnabled(true);
      const existing = getAllowedCrossWorkspaceSpokes(allIds);
      setAllowedCrossWorkspaceSpokes(existing.length > 0 ? existing : allIds);
    } else {
      setCrossWorkspaceEnabledState(false);
      setCrossWorkspaceNotificationsEnabled(false);
    }
  };

  const clearAnyLegacySpokeOverrides = () => {
    availableSpokes.forEach((sp) => {
      if (sp?.schema_id) clearSpokeNotificationOverrides(sp.schema_id);
      if (sp?.id) clearSpokeNotificationOverrides(sp.id);
    });
  };

  const handleModeChange = async (
    category: NotificationCategory,
    nextMode: NotificationDeliveryMode
  ) => {
    if (nextMode === 'OS' && permissionState !== 'granted') {
      const perm = await requestSystemNotificationPermission();
      setPermissionState(perm);
      if (perm === 'denied') {
        useStore
          .getState()
          .pushStatus(
            t(
              'notif_os_banner_desc_denied',
              'System notifications are blocked by your browser or device settings.'
            ),
            'warning'
          );
      }
    }
    clearAnyLegacySpokeOverrides();
    setNotificationMode(category, nextMode);
    setModes((prev) => ({ ...prev, [category]: nextMode }));
  };

  const handleEnableSystemNotifications = async () => {
    const perm = await requestSystemNotificationPermission();
    setPermissionState(perm);
    if (perm === 'granted') {
      clearAnyLegacySpokeOverrides();
      ALL_NOTIFICATION_CATEGORIES.forEach((cat) => {
        if (getNotificationMode(cat, 'global') !== 'NONE') {
          setNotificationMode(cat, 'OS');
        }
      });
      await syncState();
      await notifyOS(
        t('notif_test_title', 'Sanctuary OS — System Notification'),
        t(
          'notif_test_body',
          'System notifications are connected and ready. Alerts will only be sent once.'
        ),
        'TEST_PULSE',
        true,
        `test_optin_${Date.now()}`
      );
    }
  };

  const handleSendTestNotification = async () => {
    const perm = await requestSystemNotificationPermission();
    setPermissionState(perm);
    const sent = await notifyOS(
      t('notif_test_title', 'Sanctuary OS — System Notification'),
      t(
        'notif_test_body',
        'System notifications are connected and ready. Alerts will only be sent once.'
      ),
      'TEST_PULSE',
      true,
      `test_manual_${Date.now()}`
    );
    if (sent) {
      useStore
        .getState()
        .pushStatus(
          `${t('icon_check_circle', 'check_circle')} ${t('notif_test_title', 'Sanctuary OS — System Notification')}`,
          'success'
        );
    }
  };

  const handleSetAllModes = async (targetMode: NotificationDeliveryMode) => {
    if (targetMode === 'OS' && permissionState !== 'granted') {
      const perm = await requestSystemNotificationPermission();
      setPermissionState(perm);
    }
    clearAnyLegacySpokeOverrides();
    setAllNotificationModes(targetMode);
    await syncState();
  };

  const bulkModeValue = useMemo(() => {
    const uniqueModes = new Set(ALL_NOTIFICATION_CATEGORIES.map((cat) => modes[cat]));
    if (uniqueModes.size === 1) {
      return Array.from(uniqueModes)[0] as NotificationDeliveryMode;
    }
    return 'CUSTOM';
  }, [modes]);

  const deliveryCards: Array<{
    id: NotificationDeliveryMode;
    title: string;
    shortCode: string;
    subtitle: string;
    icon: string;
  }> = [
    {
      id: 'OS',
      title: t('notif_mode_os', 'System (OS)'),
      shortCode: t('notif_short_os', 'OS'),
      subtitle: t(
        'notif_mode_os_card_desc',
        'Delivers native desktop or device notifications plus in-app alerts (deduplicated across rigs).'
      ),
      icon: t('icon_notifications_active', 'notifications_active'),
    },
    {
      id: 'APP',
      title: t('notif_mode_app', 'In-App Only'),
      shortCode: t('notif_short_app', 'APP'),
      subtitle: t(
        'notif_mode_app_card_desc',
        'Shows notifications inside Sanctuary OS without triggering desktop or phone popups.'
      ),
      icon: t('icon_inbox', 'inbox'),
    },
    {
      id: 'NONE',
      title: t('notif_mode_none', 'None (Muted)'),
      shortCode: t('off', 'OFF'),
      subtitle: t(
        'notif_mode_none_card_desc',
        'Silences notifications for this alert type across all popups and feeds.'
      ),
      icon: t('icon_notifications_off', 'notifications_off'),
    },
  ];

  const getModeLabel = (mode: NotificationDeliveryMode | 'CUSTOM') => {
    if (mode === 'OS') return t('notif_mode_os', 'System (OS)');
    if (mode === 'APP') return t('notif_mode_app', 'In-App Only');
    if (mode === 'NONE') return t('notif_mode_none', 'None (Muted)');
    return t('notif_mode_custom', 'Custom (Per-Category)');
  };

  const getModeIcon = (mode: NotificationDeliveryMode | 'CUSTOM') => {
    if (mode === 'OS') return t('icon_notifications_active', 'notifications_active');
    if (mode === 'APP') return t('icon_inbox', 'inbox');
    if (mode === 'NONE') return t('icon_notifications_off', 'notifications_off');
    return t('icon_tune', 'tune');
  };

  const isGranted = permissionState === 'granted';
  const isDenied = permissionState === 'denied';
  const enabledMasonCount = followedMasons.filter((m) => Boolean(masonAlerts[m.id])).length;
  const isCloudSyncReady = Boolean(session?.user?.id && !localOnly);

  const foundryCards: CategoryCardDescriptor[] = [
    {
      id: 'keepers_news',
      title: t('notify_keepers_news', 'Keepers News'),
      subtitle: t(
        'notify_keepers_news_desc',
        'Official news, announcements, and platform dispatches from Sanctuary Foundry.'
      ),
      sectionLabel: t('notif_section_foundry', 'Sanctuary Foundry (Core OS)'),
      icon: t('icon_campaign', 'campaign'),
      isGlobalOnly: true,
    },
    {
      id: 'patch_update_logs',
      title: t('notify_patch_update_logs', 'Patch Update Logs'),
      subtitle: t(
        'notify_patch_update_logs_desc',
        'Sanctuary OS Public and Dev Build release notes and patch logs.'
      ),
      sectionLabel: t('notif_section_foundry', 'Sanctuary Foundry (Core OS)'),
      icon: t('icon_new_releases', 'new_releases'),
      isGlobalOnly: true,
    },
  ];

  const gameModCards: CategoryCardDescriptor[] = [
    {
      id: 'alert_banner',
      title: t('notify_alert_banner', 'Global Alerts (Spoke Wayfinders)'),
      subtitle: t(
        'notify_alert_banner_desc',
        'Urgent network-wide security advisories and pinned alerts broadcast by Spoke Wayfinders.'
      ),
      sectionLabel: t('notif_section_game_mod_alerts', 'Game & {Mod} Alerts'),
      icon: t('icon_warning', 'warning'),
    },
    {
      id: 'system_dispatch',
      title: t('notify_system_dispatch', 'System Dispatches'),
      subtitle: t(
        'notify_system_dispatch_desc',
        'Official community announcements, maintenance notices, and updates from Spoke Wayfinders.'
      ),
      sectionLabel: t('notif_section_game_mod_alerts', 'Game & {Mod} Alerts'),
      icon: t('icon_admin_panel_settings', 'admin_panel_settings'),
    },
    {
      id: 'defcon',
      title: t('notify_defcon_title', 'Game Update & Lockdown Alerts'),
      subtitle: t(
        'notify_defcon_desc',
        'Emergency alerts when a new game update is detected or a safety lockdown is triggered.'
      ),
      sectionLabel: t('notif_section_game_mod_alerts', 'Game & {Mod} Alerts'),
      icon: t('icon_shield', 'shield'),
    },
    {
      id: 'mod_alerts',
      title: t('notify_mod_alerts_title', '{Mod} Alerts & Patch Casualties'),
      subtitle: t(
        'notify_mod_alerts_desc',
        'Alerts when installed {mods} in your {Vault} or {Blueprints} have updates available, compatibility warnings, or patch casualties.'
      ),
      sectionLabel: t('notif_section_game_mod_alerts', 'Game & {Mod} Alerts'),
      icon: t('icon_radar', 'radar'),
    },
  ];

  const commLinkCards: CategoryCardDescriptor[] = [
    {
      id: 'new_posts',
      title: t('btn_new_posts', 'Comm-Link Posts'),
      subtitle: t('notify_new_posts_desc', 'Notify when followed {Masons} publish new posts.'),
      sectionLabel: t('notif_section_commlink', 'Comm-Link & Support'),
      icon: t('icon_post_add', 'post_add'),
    },
    {
      id: 'support',
      title: t('notify_support', 'Support Alerts'),
      subtitle: t('notify_support_desc', 'Replies and updates on your support tickets.'),
      sectionLabel: t('notif_section_commlink', 'Comm-Link & Support'),
      icon: t('icon_contact_support', 'contact_support'),
    },
  ];

  const allCategoryDescriptors = [...foundryCards, ...gameModCards, ...commLinkCards];

  const modAlertsScopeOptions = useMemo(() => {
    return [
      {
        id: 'ACTIVE',
        label: t('staging_desktop_bp_active_badge', 'Active {Blueprint}'),
        subtitle: t(
          'notify_bp_scope_active_desc',
          'Only alert when {mods} inside your currently deployed {Blueprint} receive updates or warnings.'
        ),
        icon: t('icon_bolt', 'bolt'),
      },
      {
        id: 'ALL_VAULT',
        label: t('filter_all_vault_scope', 'All {Vault}'),
        subtitle: t(
          'notify_bp_scope_vault_desc',
          'Monitor every installed {mod} across your entire {Vault}, including inactive items.'
        ),
        icon: t('icon_account_balance', 'account_balance'),
      },
      ...(Array.isArray(playSets)
        ? playSets.map((ps: any) => {
            const bpName = String(ps?.name || 'Blueprint');
            return {
              id: bpName,
              label: `${t('term_blueprint', '{Blueprint}')}: ${bpName}`,
              subtitle: t(
                'notify_bp_scope_named_desc',
                'Monitor updates and patch casualties strictly for {mods} assigned to this {Blueprint}.'
              ),
              icon: t('icon_map', 'map'),
            };
          })
        : []),
    ];
  }, [playSets, t]);

  const openCategoryDrawer = (catId: NotificationCategory) => {
    setCategoryPanelState({ open: true, mounted: true, categoryId: catId });
  };

  const activeCatDescriptor = categoryPanelState.categoryId
    ? allCategoryDescriptors.find((c) => c.id === categoryPanelState.categoryId) || null
    : null;

  const handleSelectBulkMode = async (targetMode: NotificationDeliveryMode) => {
    await handleSetAllModes(targetMode);
    useStore
      .getState()
      .pushStatus(
        `${t('notif_bulk_preset_title', 'Bulk Delivery Preset')}: ${getModeLabel(targetMode)}`,
        'success'
      );
  };

  const handleSelectCategoryMode = async (
    catDescriptor: CategoryCardDescriptor,
    nextMode: NotificationDeliveryMode
  ) => {
    if (modes[catDescriptor.id] === nextMode) return;
    await handleModeChange(catDescriptor.id, nextMode);
    useStore
      .getState()
      .pushStatus(`${catDescriptor.title}: ${getModeLabel(nextMode)}`, 'success');
  };

  const handleToggleCategorySpokeMute = (catId: NotificationCategory, spokeSchemaId: string) => {
    const current = mutedSpokesByCat[catId] || [];
    const next = current.includes(spokeSchemaId)
      ? current.filter((id) => id !== spokeSchemaId)
      : [...current, spokeSchemaId];
    setMutedSpokesForCategory(catId, next);
    setMutedSpokesByCat((prev) => ({ ...prev, [catId]: next }));
  };

  const handleSetAllCategorySpokesMuted = (
    catId: NotificationCategory,
    muteAll: boolean
  ) => {
    const next = muteAll ? availableSpokes.map((s) => s.schema_id) : [];
    setMutedSpokesForCategory(catId, next);
    setMutedSpokesByCat((prev) => ({ ...prev, [catId]: next }));
  };

  const handleSelectBlueprintScope = (nextScope: string) => {
    if (nextScope === modAlertsBpScope) return;
    setModAlertsBpScopeState(nextScope);
    setModAlertsBlueprintScope(nextScope);
  };

  const getModeTone = (mode: NotificationDeliveryMode | 'CUSTOM'): SettingsTone => {
    if (mode === 'OS') return 'success';
    if (mode === 'APP') return 'accent';
    if (mode === 'NONE') return 'warning';
    return 'accent';
  };

  const renderCategoryCard = (card: CategoryCardDescriptor) => {
    const allSpokeIds = availableSpokes.map((s) => s.schema_id);
    const mutedSet = new Set(mutedSpokesByCat[card.id] || []);
    const activeSpokeIdsForCat = allSpokeIds.filter((id) => !mutedSet.has(id));
    const mutedCount = allSpokeIds.length - activeSpokeIdsForCat.length;
    const currentMode = modes[card.id];
    const isMutedGlobally = currentMode === 'NONE';
    const allWorkspacesMuted =
      !card.isGlobalOnly && allSpokeIds.length > 0 && activeSpokeIdsForCat.length === 0;
    const cardTone: SettingsTone =
      isMutedGlobally || allWorkspacesMuted ? 'warning' : getModeTone(currentMode);

    const scopeSummaryLabel = card.isGlobalOnly
      ? t('notify_scope_global_short', 'Global')
      : allSpokeIds.length === 0 || mutedCount === 0
        ? t('notify_spokes_all_active', 'All Workspaces Active')
        : activeSpokeIdsForCat.length === 0
          ? t('notify_all_spokes_muted', 'All Workspaces Muted')
          : `${activeSpokeIdsForCat.length} ${t('active', 'Active')} • ${mutedCount} ${t('notify_mode_muted', 'Muted')}`;

    const bpScopeLabel =
      modAlertsScopeOptions.find((o) => o.id === modAlertsBpScope)?.label || modAlertsBpScope;

    const secondaryRow =
      card.id === 'mod_alerts'
        ? {
            label: t('term_blueprint', 'Play Set'),
            value: bpScopeLabel,
          }
        : card.id === 'new_posts'
          ? {
              label: t('term_masons', 'Creators'),
              value: `${enabledMasonCount}/${followedMasons.length}`,
              mono: true,
            }
          : {
                label: t('scope', 'Scope'),
                value: scopeSummaryLabel,
                tone: mutedCount > 0 && !card.isGlobalOnly ? ('warning' as SettingsTone) : undefined,
              };

    return (
      <UniversalCard
        key={card.id}
        title={card.title}
        subtitle={card.subtitle}
        isActive={!isMutedGlobally && !allWorkspacesMuted}
        statusColor={isMutedGlobally || allWorkspacesMuted ? 'warning' : undefined}
        onClick={() => openCategoryDrawer(card.id)}
        customIcon={
          <SettingsTelemetryBanner
            icon={card.icon}
            tone={cardTone}
            tileValue={
              currentMode === 'OS'
                ? t('notif_short_os', 'OS')
                : currentMode === 'APP'
                  ? t('notif_short_app', 'APP')
                  : t('off', 'OFF')
            }
            rows={[
              {
                label: t('notify_delivery_channel_group', 'Delivery Channel'),
                value: getModeLabel(currentMode),
                tone: cardTone,
              },
              secondaryRow,
            ]}
          />
        }
        imageOverlay={
          <SettingsBannerOverlay
            tone={cardTone}
            statusIcon={getModeIcon(currentMode)}
            statusLabel={getModeLabel(currentMode)}
            actionIcon={t('icon_open_in_new', 'open_in_new')}
            actionTooltip={card.title}
            onActionClick={() => openCategoryDrawer(card.id)}
          />
        }
      />
    );
  };

  return (
    <div className="flex flex-col gap-12 w-full pb-32">
      {/* SECTION 1: Delivery Setup & Cross-Device Sync */}
      <TabContainer
        title={t('notif_section_setup_sync', 'Notification Setup & Sync')}
        icon={t('icon_notifications_active', 'notifications_active')}
        actions={
          isCloudSyncReady ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t('icon_sync', 'sync')}
                tooltip={t('notify_btn_sync_now', 'Sync Alert State Now')}
                disabled={isSyncingCloud}
                onClick={() => void handleManualCloudSync()}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <SettingsGrid>
          {isDenied && (
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t('icon_notifications_off', 'notifications_off')}
              accentVar="var(--danger)"
              iconColorClass="text-[var(--danger)]"
              badgeIcon={t('icon_block', 'block')}
              badgeLabel={t('notif_os_status_blocked', 'Permission Blocked')}
              overline={t('notif_section_setup_sync', 'Notification Setup & Sync')}
              title={t('notif_os_status_blocked', 'Permission Blocked')}
              description={t(
                'notif_os_banner_desc_denied',
                'System notifications are blocked by your browser or device settings. Enable notification permissions in your OS or browser to use System (OS) alerts.'
              )}
              actionLabel={t('notif_os_btn_enable', 'Enable System Notifications')}
              actionIcon={t('icon_notifications_active', 'notifications_active')}
              actionVariant="danger"
              onAction={handleEnableSystemNotifications}
            />
          )}

          {/* Card 1: System & PWA Notifications + Cross-Device Sync */}
          <UniversalCard
            title={t('notif_os_banner_title', 'System & PWA Notifications')}
            subtitle={
              isGranted
                ? t(
                    'notif_os_banner_desc_granted',
                    'System notifications are active. Each alert is delivered once according to your per-category routing rules below.'
                  )
                : isDenied
                  ? t(
                      'notif_os_banner_desc_denied',
                      'System notifications are blocked by your browser or device settings. Enable notification permissions in your OS or browser to use System (OS) alerts.'
                    )
                  : t(
                      'notif_os_banner_desc_prompt',
                      'Opt in to receive real desktop or phone notifications for Game Updates, Creator Posts, Support Replies, and Global Alerts.'
                    )
            }
            isActive={isGranted}
            statusColor={isDenied ? 'danger' : undefined}
            onClick={() => setSystemPanelState({ open: true, mounted: true })}
            customIcon={
              <SettingsTelemetryBanner
                icon={
                  isGranted
                    ? t('icon_notifications_active', 'notifications_active')
                    : isDenied
                      ? t('icon_notifications_off', 'notifications_off')
                      : t('icon_notifications', 'notifications')
                }
                tone={isGranted ? 'success' : isDenied ? 'danger' : 'accent'}
                rows={[
                  {
                    label: t('permission', 'Permission'),
                    value: isGranted
                      ? t('active', 'Active')
                      : isDenied
                        ? t('notif_os_status_blocked', 'Permission Blocked')
                        : t('status', 'Status'),
                    tone: isGranted ? 'success' : isDenied ? 'danger' : 'accent',
                  },
                  {
                    label: t('sync', 'Deduplication'),
                    value: isCloudSyncReady
                      ? t('notify_zero_pii_synced_badge', 'Zero-PII Synced')
                      : t('notify_local_device_badge', 'Local Device'),
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={isGranted ? 'success' : isDenied ? 'danger' : 'accent'}
                statusIcon={
                  isGranted
                    ? t('icon_check_circle', 'check_circle')
                    : isDenied
                      ? t('icon_block', 'block')
                      : t('icon_notifications', 'notifications')
                }
                statusLabel={
                  isGranted
                    ? t('active', 'Active')
                    : isDenied
                      ? t('notif_os_status_blocked', 'Permission Blocked')
                      : t('status', 'Status')
                }
                actionIcon={t('icon_open_in_new', 'open_in_new')}
                actionTooltip={t('notif_os_banner_title', 'System & PWA Notifications')}
                onActionClick={() => setSystemPanelState({ open: true, mounted: true })}
              />
            }
          />

          {/* Card 2: Bulk Delivery Preset */}
          <UniversalCard
            title={t('notif_bulk_preset_title', 'Bulk Delivery Preset')}
            subtitle={t(
              'notif_bulk_preset_clean_desc',
              'Quickly switch every alert category below to System (OS), In-App Only, or Muted all at once.'
            )}
            onClick={() => setBulkPanelState({ open: true, mounted: true })}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_done_all', 'done_all')}
                tone={getModeTone(bulkModeValue)}
                tileValue={`${ALL_NOTIFICATION_CATEGORIES.length}`}
                rows={[
                  {
                    label: t('mode', 'Preset'),
                    value: getModeLabel(bulkModeValue),
                    tone: getModeTone(bulkModeValue),
                  },
                  {
                    label: t('categories', 'Categories'),
                    value: `${ALL_NOTIFICATION_CATEGORIES.length}`,
                    mono: true,
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={getModeTone(bulkModeValue)}
                statusIcon={getModeIcon(bulkModeValue)}
                statusLabel={getModeLabel(bulkModeValue)}
                actionIcon={t('icon_open_in_new', 'open_in_new')}
                actionTooltip={t('notif_bulk_preset_title', 'Bulk Delivery Preset')}
                onActionClick={() => setBulkPanelState({ open: true, mounted: true })}
              />
            }
          />

          {/* Card 3: Background Workspace Alerts */}
          <UniversalCard
            title={t('notify_background_workspaces_title', 'Background Workspace Alerts')}
            subtitle={t(
              'notify_background_workspaces_clean_desc',
              'Delivers notifications from your other unmuted game workspaces in the background even when another space is currently open.'
            )}
            isActive={crossWorkspaceEnabled}
            onClick={toggleCrossWorkspace}
            customIcon={
              <SettingsTelemetryBanner
                icon={t('icon_workspaces', 'workspaces')}
                tone={crossWorkspaceEnabled ? 'success' : 'neutral'}
                tileValue={crossWorkspaceEnabled ? t('on', 'ON') : t('off', 'OFF')}
                rows={[
                  {
                    label: t('scope', 'Scope'),
                    value: crossWorkspaceEnabled
                      ? t('notify_spokes_all_active', 'All Workspaces Active')
                      : t('scope_workspace', 'Active Space Only'),
                    tone: crossWorkspaceEnabled ? 'success' : 'neutral',
                  },
                  {
                    label: t('status', 'Status'),
                    value: crossWorkspaceEnabled
                      ? t('enabled', 'Enabled')
                      : t('disabled', 'Disabled'),
                  },
                ]}
              />
            }
            imageOverlay={
              <SettingsBannerOverlay
                tone={crossWorkspaceEnabled ? 'success' : 'neutral'}
                statusIcon={
                  crossWorkspaceEnabled
                    ? t('icon_workspaces', 'workspaces')
                    : t('icon_filter_center_focus', 'filter_center_focus')
                }
                statusLabel={
                  crossWorkspaceEnabled ? t('enabled', 'Enabled') : t('disabled', 'Disabled')
                }
                toggleChecked={crossWorkspaceEnabled}
              />
            }
          />
        </SettingsGrid>
      </TabContainer>

      {/* SECTION 2: Sanctuary Foundry (Core OS) */}
      <TabContainer
        title={t('notif_section_foundry', 'Sanctuary Foundry (Core OS)')}
        icon={t('icon_shield', 'shield')}
      >
        <SettingsGrid>{foundryCards.map((card) => renderCategoryCard(card))}</SettingsGrid>
      </TabContainer>

      {/* SECTION 3: Game & Mod Alerts */}
      <TabContainer
        title={t('notif_section_game_mod_alerts', 'Game & {Mod} Alerts')}
        icon={t('icon_warning', 'warning')}
      >
        <SettingsGrid>{gameModCards.map((card) => renderCategoryCard(card))}</SettingsGrid>
      </TabContainer>

      {/* SECTION 4: Comm-Link & Support */}
      <TabContainer
        title={t('notif_section_commlink', 'Comm-Link & Support')}
        icon={t('icon_forum', 'forum')}
      >
        <SettingsGrid>{commLinkCards.map((card) => renderCategoryCard(card))}</SettingsGrid>
      </TabContainer>

      {/* SIDEPANEL 1: SYSTEM & PWA NOTIFICATIONS + CROSS-DEVICE SYNC */}
      {systemPanelState.mounted && (
        <SidePanel
          isOpen={systemPanelState.open}
          onClose={() => setSystemPanelState((prev) => ({ ...prev, open: false }))}
          title={t('notif_os_banner_title', 'System & PWA Notifications')}
          subtitle={t('notif_section_setup_sync', 'Notification Setup & Sync')}
          icon={t('icon_notifications_active', 'notifications_active')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[640px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={
                isGranted
                  ? t('icon_notifications_active', 'notifications_active')
                  : isDenied
                    ? t('icon_notifications_off', 'notifications_off')
                    : t('icon_notifications', 'notifications')
              }
              overline={t('notify_sync_guide_overline', 'Cross-Device Deduplication')}
              title={
                isGranted
                  ? t('notify_sync_guide_title', 'Once Per Alert Across All Rigs')
                  : isDenied
                    ? t('notif_os_status_blocked', 'Permission Blocked')
                    : t('notif_os_banner_title', 'System & PWA Notifications')
              }
              description={t(
                'notify_sync_clean_desc',
                'Seen or dismissed alerts—including the Command Center Global Alert Tile—sync automatically across Desktop, Steam Deck, Web, and Mobile with zero-PII encryption so each alert notifies you at most once.'
              )}
              badge={
                isGranted
                  ? t('active', 'Active')
                  : isDenied
                    ? t('notif_os_status_blocked', 'Permission Blocked')
                    : t('status', 'Status')
              }
              badgeIcon={
                isGranted
                  ? t('icon_check_circle', 'check_circle')
                  : isDenied
                    ? t('icon_block', 'block')
                    : t('icon_notifications', 'notifications')
              }
              variant={isDenied ? 'danger' : isGranted ? 'success' : 'accent'}
            >
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                {!isGranted && (
                  <ActionButton
                    variant={isDenied ? 'danger' : 'primary'}
                    icon={t('icon_notifications_active', 'notifications_active')}
                    label={t('notif_os_btn_enable', 'Enable System Notifications')}
                    onClick={() => void handleEnableSystemNotifications()}
                  />
                )}
                <ActionButton
                  variant="glass"
                  icon={t('icon_send', 'send')}
                  label={t('notif_os_btn_test', 'Send Test Notification')}
                  onClick={() => void handleSendTestNotification()}
                />
              </div>
            </SidePanelHeroCard>

            <UniversalGroup
              title={t('notif_device_routing_title', 'Single-Device Delivery Routing')}
              icon={t('icon_devices', 'devices')}
            >
              <div className="flex flex-col gap-2.5">
                <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                  {t(
                    'notif_device_routing_desc',
                    'Control how alerts route across your PC and Phone so you are only notified once per account.'
                  )}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                  {[
                    {
                      id: 'desktop_first' as NotificationDeviceRouting,
                      icon: t('icon_desktop_windows', 'desktop_windows'),
                      title: t('notif_routing_desktop_first', 'Desktop-First (PC Active → Phone Fallback)'),
                      subtitle: t(
                        'notif_routing_desktop_first_sub',
                        'Deliver on PC when Desktop is active; automatically fall back to Phone push when you are away.'
                      ),
                    },
                    {
                      id: 'all_devices' as NotificationDeviceRouting,
                      icon: t('icon_devices', 'devices'),
                      title: t('notif_routing_all_devices', 'All Signed-In Devices'),
                      subtitle: t(
                        'notif_routing_all_devices_sub',
                        'Deliver alerts to every active PC and Phone linked to your account.'
                      ),
                    },
                    {
                      id: 'this_device_only' as NotificationDeviceRouting,
                      icon: t('icon_smartphone', 'smartphone'),
                      title: t('notif_routing_this_device', 'This Device Only'),
                      subtitle: t(
                        'notif_routing_this_device_sub',
                        'Keep alerts local to this device without forwarding cross-device pushes.'
                      ),
                    },
                  ].map((opt) => {
                    const active = deviceRouting === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setDeviceRoutingState(opt.id);
                          setNotificationDeviceRouting(opt.id);
                        }}
                        className={`w-full text-left rounded-2xl p-3.5 border transition-all flex flex-col justify-between gap-3 min-w-0 cursor-pointer ${
                          active
                            ? 'bg-[color-mix(in_srgb,var(--text)_12%,transparent)] border-[color-mix(in_srgb,var(--text)_24%,transparent)]'
                            : 'glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] opacity-80 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 ${
                              active ? 'text-[var(--accent)]' : 'text-[var(--subtext)]'
                            }`}
                          >
                            <span className="material-symbols-outlined !text-[16px]">
                              {active ? t('icon_check_circle', 'check_circle') : opt.icon}
                            </span>
                          </div>
                          <div className="flex flex-col gap-1 min-w-0 flex-1">
                            <span className="text-xs font-black text-[var(--text)] leading-snug break-words">
                              {opt.title}
                            </span>
                            <span className="text-[11px] font-medium text-[var(--subtext)] leading-snug break-words">
                              {opt.subtitle}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-end">
                          <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                            <span
                              className={`material-symbols-outlined !text-[12px] ${
                                active ? 'text-[var(--accent)]' : 'text-[var(--subtext)]'
                              }`}
                            >
                              {active
                                ? t('icon_check_circle', 'check_circle')
                                : t('icon_radio_button_unchecked', 'radio_button_unchecked')}
                            </span>
                            <span
                              className={
                                active ? 'text-[var(--accent)]' : 'text-[var(--subtext)]'
                              }
                            >
                              {active ? t('active', 'Active') : t('available', 'Available')}
                            </span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t('notify_sync_guide_overline', 'Cross-Device Deduplication')}
              icon={t('icon_cloud_done', 'cloud_done')}
            >
              <UniversalCard
                layout="vertical-compact"
                isActive={isCloudSyncReady}
                title={
                  isCloudSyncReady
                    ? t('notify_zero_pii_synced_badge', 'Zero-PII Synced')
                    : t('notify_local_device_badge', 'Local Device')
                }
                subtitle={t(
                  'notify_sync_clean_desc',
                  'Seen or dismissed alerts—including the Command Center Global Alert Tile—sync automatically across Desktop, Steam Deck, Web, and Mobile with zero-PII encryption so each alert notifies you at most once.'
                )}
                onClick={isCloudSyncReady ? () => void handleManualCloudSync() : undefined}
                customIcon={
                  <SettingsTelemetryBanner
                    compact={true}
                    icon={
                      isCloudSyncReady
                        ? t('icon_enhanced_encryption', 'enhanced_encryption')
                        : t('icon_devices', 'devices')
                    }
                    tone={isCloudSyncReady ? 'success' : 'neutral'}
                    rows={[
                      {
                        label: t('status', 'Status'),
                        value: isCloudSyncReady
                          ? isSyncingCloud
                            ? t('loading', 'Loading')
                            : t('active', 'Active')
                          : t('notify_local_device_badge', 'Local Device'),
                        tone: isCloudSyncReady ? 'success' : 'neutral',
                      },
                      {
                        label: t('notify_last_synced_prefix', 'Last synced'),
                        value:
                          lastSyncedAt && isCloudSyncReady
                            ? new Date(lastSyncedAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '—',
                        mono: true,
                      },
                    ]}
                  />
                }
                imageOverlay={
                  <SettingsBannerOverlay
                    tone={isCloudSyncReady ? 'success' : 'neutral'}
                    statusIcon={
                      isCloudSyncReady
                        ? t('icon_sync', 'sync')
                        : t('icon_devices', 'devices')
                    }
                    statusLabel={
                      isCloudSyncReady
                        ? isSyncingCloud
                          ? t('loading', 'Loading')
                          : t('notify_btn_sync_now', 'Sync Alert State Now')
                        : t('notify_local_device_badge', 'Local Device')
                    }
                  />
                }
              />
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* SIDEPANEL 2: BULK DELIVERY PRESET */}
      {bulkPanelState.mounted && (
        <SidePanel
          isOpen={bulkPanelState.open}
          onClose={() => setBulkPanelState((prev) => ({ ...prev, open: false }))}
          title={t('notif_bulk_preset_title', 'Bulk Delivery Preset')}
          subtitle={t(
            'notif_bulk_preset_clean_desc',
            'Quickly switch every alert category below to System (OS), In-App Only, or Muted all at once.'
          )}
          icon={t('icon_done_all', 'done_all')}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[680px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t('notif_bulk_preset_title', 'Bulk Delivery Preset')}
              icon={t('icon_notifications', 'notifications')}
              count={`${ALL_NOTIFICATION_CATEGORIES.length} ${t('categories', 'Categories')}`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {deliveryCards.map((opt) => {
                  const isSelected = bulkModeValue === opt.id;
                  const optTone = getModeTone(opt.id);
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={opt.icon}
                      isSelected={isSelected}
                      tone={optTone}
                      chipLabel={opt.shortCode}
                      tileValue={opt.shortCode}
                      rows={[
                        {
                          label: t('notify_delivery_channel_group', 'Delivery Channel'),
                          value: opt.shortCode,
                          tone: isSelected ? optTone : 'neutral',
                        },
                        {
                          label: t('categories', 'Categories'),
                          value: `${ALL_NOTIFICATION_CATEGORIES.length}`,
                          mono: true,
                        },
                      ]}
                      onClick={() => void handleSelectBulkMode(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* SIDEPANEL 3: PER-CATEGORY NOTIFICATION ROUTING & WORKSPACE CARDS */}
      {categoryPanelState.mounted && activeCatDescriptor && (() => {
        const activeCatId = activeCatDescriptor.id;
        const activeCatMode = modes[activeCatId];
        const activeCatMutedSpokes = mutedSpokesByCat[activeCatId] || [];
        return (
          <SidePanel
            isOpen={categoryPanelState.open}
            onClose={() => setCategoryPanelState((prev) => ({ ...prev, open: false }))}
            title={activeCatDescriptor.title}
            subtitle={activeCatDescriptor.subtitle}
            icon={activeCatDescriptor.icon}
            iconColorClass="text-[var(--accent)]"
            widthClass="w-full md:w-[740px]"
          >
            <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
              {/* Group 1: Delivery Mode Cards */}
              <UniversalGroup
                title={t('notify_delivery_channel_group', 'Delivery Channel')}
                icon={t('icon_notifications', 'notifications')}
                count={getModeLabel(activeCatMode)}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                  {deliveryCards.map((opt) => {
                    const isSelected = activeCatMode === opt.id;
                    const optTone = getModeTone(opt.id);
                    return (
                      <SettingsPickerCard
                        key={opt.id}
                        title={opt.title}
                        subtitle={opt.subtitle}
                        icon={opt.icon}
                        isSelected={isSelected}
                        tone={optTone}
                        chipLabel={opt.shortCode}
                        tileValue={opt.shortCode}
                        rows={[
                          {
                            label: t('notify_delivery_channel_group', 'Delivery Channel'),
                            value: opt.shortCode,
                            tone: isSelected ? optTone : 'neutral',
                          },
                          {
                            label: t('scope', 'Scope'),
                            value: activeCatDescriptor.isGlobalOnly
                              ? t('notify_scope_global_short', 'Global')
                              : t('term_workspaces', 'Workspaces'),
                          },
                        ]}
                        onClick={() => void handleSelectCategoryMode(activeCatDescriptor, opt.id)}
                      />
                    );
                  })}
                </div>
              </UniversalGroup>

              {/* Category-Specific Group: Monitored Mods Blueprint Cards */}
              {activeCatId === 'mod_alerts' && activeCatMode !== 'NONE' && (
                <UniversalGroup
                  title={t('notify_mod_alerts_scope_short', 'Monitored {Mods}')}
                  icon={t('icon_map', 'map')}
                  count={modAlertsScopeOptions.length}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                    {modAlertsScopeOptions.map((opt) => {
                      const isSelected = modAlertsBpScope === opt.id;
                      return (
                        <SettingsPickerCard
                          key={opt.id}
                          title={opt.label}
                          subtitle={opt.subtitle}
                          icon={opt.icon}
                          isSelected={isSelected}
                          chipLabel={
                            opt.id === 'ACTIVE'
                              ? t('active', 'Active')
                              : opt.id === 'ALL_VAULT'
                                ? t('term_vault', 'Library')
                                : t('term_blueprint', 'Play Set')
                          }
                          rows={[
                            {
                              label: t('scope', 'Scope'),
                              value: opt.label,
                              tone: isSelected ? 'accent' : 'neutral',
                            },
                            {
                              label: t('status', 'Status'),
                              value: isSelected
                                ? t('selected', 'Selected')
                                : t('available', 'Available'),
                            },
                          ]}
                          onClick={() => handleSelectBlueprintScope(opt.id)}
                        />
                      );
                    })}
                  </div>
                </UniversalGroup>
              )}

              {/* Category-Specific Group: Followed Masons Launcher Card (Opens Stacked Child Drawer) */}
              {activeCatId === 'new_posts' && activeCatMode !== 'NONE' && (
                <UniversalGroup
                  title={t('notif_per_mason', 'Per-{Mason} Post Alerts')}
                  icon={t('icon_group', 'group')}
                >
                  <UniversalCard
                    layout="vertical-compact"
                    isActive={enabledMasonCount > 0}
                    title={t('notif_per_mason_btn', 'Manage {Mason} Alerts')}
                    subtitle={t(
                      'notif_per_mason_desc',
                      'Enable specific post alerts for {Masons} you follow.'
                    )}
                    onClick={() => setMasonPanelState({ open: true, mounted: true })}
                    customIcon={
                      <SettingsTelemetryBanner
                        compact={true}
                        icon={t('icon_notifications_active', 'notifications_active')}
                        tone={enabledMasonCount > 0 ? 'success' : 'accent'}
                        tileValue={`${enabledMasonCount}/${followedMasons.length}`}
                        rows={[
                          {
                            label: t('term_masons', 'Creators'),
                            value: `${followedMasons.length}`,
                            mono: true,
                          },
                          {
                            label: t('comp_enabled', 'Alerts Enabled'),
                            value: `${enabledMasonCount}`,
                            mono: true,
                            tone: enabledMasonCount > 0 ? 'success' : 'neutral',
                          },
                        ]}
                      />
                    }
                    imageOverlay={
                      <SettingsBannerOverlay
                        tone={enabledMasonCount > 0 ? 'success' : 'accent'}
                        statusIcon={t('icon_group', 'group')}
                        statusLabel={`${enabledMasonCount} / ${followedMasons.length}`}
                        actionIcon={t('icon_open_in_new', 'open_in_new')}
                        actionTooltip={t('notif_per_mason_btn', 'Manage {Mason} Alerts')}
                        onActionClick={() => setMasonPanelState({ open: true, mounted: true })}
                      />
                    }
                  />
                </UniversalGroup>
              )}

              {/* Group 3: Enabled Workspaces Visual Cards */}
              {!activeCatDescriptor.isGlobalOnly &&
                availableSpokes.length > 0 &&
                activeCatMode !== 'NONE' && (
                  <UniversalGroup
                    title={t('notify_enabled_workspaces_label', 'Enabled Workspaces')}
                    icon={t('icon_workspaces', 'workspaces')}
                    count={`${
                      availableSpokes.length - activeCatMutedSpokes.length
                    }/${availableSpokes.length}`}
                    headerAction={
                      <div className="flex items-center gap-1.5">
                        {activeCatMutedSpokes.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleSetAllCategorySpokesMuted(activeCatId, false)}
                            className={`${VAULT_CHIP_CLASS} cursor-pointer bg-transparent hover:text-[var(--accent)]`}
                          >
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t('icon_done_all', 'done_all')}
                            </span>
                            <span>{t('notify_unmute_all_spokes', 'Unmute All')}</span>
                          </button>
                        )}
                        {activeCatMutedSpokes.length < availableSpokes.length && (
                          <button
                            type="button"
                            onClick={() => handleSetAllCategorySpokesMuted(activeCatId, true)}
                            className={`${VAULT_CHIP_CLASS} cursor-pointer bg-transparent hover:text-[var(--warning)]`}
                          >
                            <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                              {t('icon_notifications_paused', 'notifications_paused')}
                            </span>
                            <span>{t('notif_per_mason_disable_all', 'Mute All')}</span>
                          </button>
                        )}
                      </div>
                    }
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                      {availableSpokes.map((spoke) => {
                        const isMuted = activeCatMutedSpokes.includes(spoke.schema_id);
                        const isCurrent =
                          spoke.schema_id === activeWorkspaceId || spoke.id === activeWorkspaceId;
                        return (
                          <UniversalCard
                            key={spoke.schema_id}
                            layout="vertical-compact"
                            isActive={!isMuted}
                            statusColor={isMuted ? 'warning' : undefined}
                            title={spoke.name}
                            subtitle={
                              isCurrent
                                ? t('active', 'Active')
                                : !isMuted
                                  ? t('enabled', 'Enabled')
                                  : t('notify_mode_muted', 'Muted')
                            }
                            onClick={() =>
                              handleToggleCategorySpokeMute(activeCatId, spoke.schema_id)
                            }
                            customIcon={
                              <SettingsTelemetryBanner
                                compact={true}
                                icon={spoke.icon || t('icon_sports_esports', 'sports_esports')}
                                tone={isMuted ? 'warning' : 'success'}
                                tileValue={isMuted ? t('off', 'OFF') : t('on', 'ON')}
                                rows={[
                                  {
                                    label: t('scope_workspace', 'Workspace'),
                                    value: isCurrent
                                      ? t('active', 'Active')
                                      : t('installed', 'Installed'),
                                  },
                                  {
                                    label: t('status', 'Status'),
                                    value: isMuted
                                      ? t('notify_mode_muted', 'Muted')
                                      : t('enabled', 'Enabled'),
                                    tone: isMuted ? 'warning' : 'success',
                                  },
                                ]}
                              />
                            }
                            imageOverlay={
                              <SettingsBannerOverlay
                                tone={isMuted ? 'warning' : 'success'}
                                statusIcon={
                                  isMuted
                                    ? t('icon_notifications_paused', 'notifications_paused')
                                    : t('icon_notifications_active', 'notifications_active')
                                }
                                statusLabel={
                                  isMuted
                                    ? t('notify_mode_muted', 'Muted')
                                    : t('enabled', 'Enabled')
                                }
                                toggleChecked={!isMuted}
                              />
                            }
                          />
                        );
                      })}
                    </div>
                  </UniversalGroup>
                )}
            </div>
          </SidePanel>
        );
      })()}

      {/* OVERLAPPING STACKED CHILD SIDEPANEL: PER-MASON POST ALERTS */}
      {masonPanelState.mounted && (
        <SidePanel
          isOpen={masonPanelState.open}
          onClose={() => setMasonPanelState((prev) => ({ ...prev, open: false }))}
          title={t('notif_per_mason', 'Per-{Mason} Post Alerts')}
          subtitle={t('notif_per_mason_desc', 'Enable specific post alerts for {Masons} you follow.')}
          icon={t('icon_notifications_active', 'notifications_active')}
          iconColorClass="theme-text-accent"
          widthClass="w-[90vw] md:w-[680px]"
          headerActions={
            <PanelHeaderGroup>
              {followedMasons.length > 0 && (
                <>
                  <PanelHeaderButton
                    icon={t('icon_notifications_active', 'notifications_active')}
                    tooltip={t('notif_per_mason_enable_all', 'Enable All')}
                    onClick={() => setAllMasonAlerts(true)}
                  />
                  <PanelHeaderButton
                    icon={t('icon_notifications_off', 'notifications_off')}
                    tooltip={t('notif_per_mason_disable_all', 'Mute All')}
                    onClick={() => setAllMasonAlerts(false)}
                  />
                </>
              )}
              <PanelHeaderButton
                icon={t('icon_check', 'check')}
                tooltip={t('done', 'Done')}
                variant="success"
                onClick={() => setMasonPanelState((prev) => ({ ...prev, open: false }))}
              />
            </PanelHeaderGroup>
          }
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t('icon_notifications_active', 'notifications_active')}
              overline={t('btn_new_posts', 'Comm-Link Posts')}
              title={t('notif_per_mason', 'Per-{Mason} Post Alerts')}
              description={t(
                'notif_per_mason_desc',
                'Enable specific post alerts for {Masons} you follow.'
              )}
              badge={`${enabledMasonCount} / ${followedMasons.length}`}
              variant="accent"
            >
              <div className="grid grid-cols-2 gap-3">
                <StatBox
                  icon={t('icon_group', 'group')}
                  iconColorClass="text-[var(--accent)]"
                  label={t('notif_per_mason', 'Per-{Mason} Post Alerts')}
                  value={followedMasons.length}
                />
                <StatBox
                  icon={t('icon_notifications_active', 'notifications_active')}
                  iconColorClass="text-[var(--success)]"
                  label={t('comp_enabled', 'Alerts Enabled')}
                  value={enabledMasonCount}
                />
              </div>
            </SidePanelHeroCard>

            <ActionPill
              searchQuery={masonSearchQuery}
              setSearchQuery={setMasonSearchQuery}
              searchPlaceholder={t('nav_search', 'Search...')}
              primaryPopover={{
                icon: t('icon_tune', 'tune'),
                label: t('filters', 'Filters'),
                content: (
                  <div className="flex flex-col gap-4 w-[280px] p-3">
                    <div className="flex flex-col gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                        {t('status', 'Status')}
                      </span>
                      <InlineFilterGroup
                        value={masonAlertFilter}
                        onChange={(v: string) => setMasonAlertFilter(v as any)}
                        options={[
                          { id: 'all', label: t('filter_all', 'All') },
                          { id: 'enabled', label: t('comp_enabled', 'Enabled') },
                          { id: 'disabled', label: t('comp_disabled', 'Disabled') },
                        ]}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                        {t('verified', 'Verified')}
                      </span>
                      <InlineFilterGroup
                        value={masonVerifiedFilter}
                        onChange={(v: string) => setMasonVerifiedFilter(v as any)}
                        options={[
                          { id: 'all', label: t('filter_all', 'All') },
                          { id: 'verified', label: t('verified', 'Verified') },
                          {
                            id: 'standard',
                            label: t('status_standard_clearance', 'Standard Clearance'),
                          },
                        ]}
                      />
                    </div>
                  </div>
                ),
              }}
            />

            <UniversalGroup
              title={t('notif_per_mason', 'Per-{Mason} Post Alerts')}
              icon={t('icon_group', 'group')}
              count={filteredFollowedMasons.length}
            >
              {filteredFollowedMasons.length === 0 ? (
                <div className="py-6">
                  <EmptyState
                    icon={t('icon_person_search', 'person_search')}
                    title={t('settings_no_masons', 'No {Masons} Followed')}
                    subtitle={t(
                      'notif_per_mason_desc',
                      'Enable specific post alerts for {Masons} you follow.'
                    )}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                  {filteredFollowedMasons.map((m) => {
                    const isAlertEnabled = Boolean(masonAlerts[m.id]);
                    return (
                      <UniversalCard
                        key={m.id}
                        image={m.avatar_url || undefined}
                        icon={t('icon_person', 'person')}
                        isActive={isAlertEnabled}
                        title={
                          <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
                            <span className="truncate">{m.name}</span>
                            {m.is_verified && (
                              <span className="relative inline-flex items-center shrink-0 cursor-default">
                                <span className="material-symbols-outlined !text-[16px] text-emerald-400 drop-shadow-[0_0_8px_rgba(16,185,129,0.45)]">
                                  {t('icon_verified_user', 'verified_user')}
                                </span>
                                <HoverTooltip
                                  title={t('verified', 'Verified')}
                                  icon={t('icon_verified_user', 'verified_user')}
                                  variant="success"
                                />
                              </span>
                            )}
                          </span>
                        }
                        subtitle={
                          m.tagline ||
                          t(
                            'notif_per_mason_card_fallback_sub',
                            'Receive notifications when this {mason} publishes new {dispatches} or updates.'
                          )
                        }
                        onClick={() => toggleMasonAlert(m.id)}
                        actions={<SettingsToggle checked={isAlertEnabled} />}
                      />
                    );
                  })}
                </div>
              )}
            </UniversalGroup>
          </div>
        </SidePanel>
      )}
    </div>
  );
}
