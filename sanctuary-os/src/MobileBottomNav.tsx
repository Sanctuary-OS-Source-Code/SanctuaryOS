import { useState, useEffect } from 'react';
import { useStore } from './store';
import { useModalStore } from './store/modalStore';
import { useLexicon } from './LexiconContext';
import { isRootDomain, scrollToLandingSection, getActiveLandingTab, normalizeLandingTab } from './utils/routingUtils';
import { isDesktop } from './utils/envUtils';
import { isNativeLocalPasskeySupported } from './utils/passkeyUtils';
import { usePwaInstall, PwaInstallPrompt } from './utils/pwaManager';
import { supabase, hasActiveGameDatabase, isStandaloneOrExternalActive } from './supabase';
import { getCachedMasonProfile } from './utils/hubCommandCache';
import { canAccessArchitectTab, canAccessOversightTab } from './utils/roleScopes';
import { openSanctuaryLogin } from './AuthWrapper';
import { RotatingBrandSubtitle } from './utils/rotatingSubtitle';

function MobileNavItem({
  active,
  onClick,
  icon,
  label,
  iconColorClass,
  badge,
}: {
  active?: boolean;
  onClick: () => void;
  icon: string;
  label: string;
  iconColorClass?: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-300 relative overflow-hidden group border-0 cursor-pointer ${
        active
          ? 'sa-glass-active text-[var(--text)] opacity-100'
          : 'text-[var(--text)] opacity-80 hover:opacity-100 hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]'
      }`}
    >
      <div
        className="w-8 h-8 rounded-xl glass-surface flex items-center justify-center shrink-0 border transition-transform duration-300 group-hover:scale-105"
        style={{
          backgroundColor: 'var(--glass-card-icon-bg)',
          borderColor: active
            ? 'color-mix(in srgb, var(--accent) 45%, var(--glass-card-icon-border, rgba(255,255,255,0.22)))'
            : 'var(--glass-card-icon-border)',
          boxShadow: 'var(--glass-card-icon-shadow)',
        }}
      >
        <span
          className={`material-symbols-outlined !text-[18px] transition-all duration-300 shrink-0 relative z-10 ${
            iconColorClass
              ? iconColorClass
              : active
                ? 'text-[var(--accent)] opacity-100'
                : 'text-[var(--text)] opacity-85 group-hover:opacity-100 group-hover:text-[var(--accent)]'
          }`}
        >
          {icon}
        </span>
      </div>
      <span
        className="font-black capitalize tracking-[0.08em] leading-snug line-clamp-2 break-words relative z-10 flex-1 text-left"
        style={{ fontSize: 'var(--fontSizeSidebar, 11px)' }}
      >
        {label}
      </span>
      {typeof badge === 'number' && badge > 0 && (
        <span className="px-2 py-0.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[9px] font-black text-[var(--text)] opacity-85 shrink-0 flex items-center justify-center leading-none">
          {badge}
        </span>
      )}
    </button>
  );
}

export function MobileBottomNav({
  view,
  setView,
}: {
  view: string;
  setView: (v: string) => void;
}) {
  const { t, osLogoUrl } = useLexicon();
  const session = useStore((state) => state.session);
  const userRole = useStore((state) => state.userRole);
  const userRoleScopes = useStore((state) => state.userRoleScopes);
  const osRole = useStore((state) => state.osRole);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const stagingDraftItems = useModalStore((state) => state.stagingDraftItems);
  const stagingDraftRemovedItems = useModalStore((state) => state.stagingDraftRemovedItems);
  const volatileSignatureQueue = useModalStore((state) => state.volatileSignatureQueue);
  const volatileSignatureQueues = useModalStore((state) => state.volatileSignatureQueues);
  const pendingPasskeyHandshakes = useModalStore((state) => state.pendingPasskeyHandshakes);
  const passkeyHandshakeCount = Array.isArray(pendingPasskeyHandshakes)
    ? pendingPasskeyHandshakes.length
    : 0;
  const masonActiveTab = useStore((state: any) => state.masonActiveTab);
  const setMasonActiveTab = useStore((state: any) => state.setMasonActiveTab);
  const architectActiveTab = useStore((state: any) => state.architectActiveTab);
  const setArchitectActiveTab = useStore((state: any) => state.setArchitectActiveTab);
  const oversightActiveTab = useStore((state: any) => state.oversightActiveTab);
  const setOversightActiveTab = useStore((state: any) => state.setOversightActiveTab);
  const wayfinderActiveTab = useStore((state: any) => state.wayfinderActiveTab);
  const setWayfinderActiveTab = useStore((state: any) => state.setWayfinderActiveTab);
  const keepersActiveTab = useStore((state: any) => state.keepersActiveTab);
  const setKeepersActiveTab = useStore((state: any) => state.setKeepersActiveTab);
  const isConfigured = useStore((state: any) => state.isConfigured);
  const isGameDatabasesSynced = useStore((state: any) => state.isGameDatabasesSynced);
  const workspacesCount = useStore((state: any) => Array.isArray(state.workspaces) ? state.workspaces.length : 0);
  const schemaFeatures = activeGameSchema?.features || { has_cc: true, has_saves: true };
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isHubNavOpen, setIsHubNavOpen] = useState(false);
  const [hasOpenSidePanel, setHasOpenSidePanel] = useState(false);
  const [activeLandingSection, setActiveLandingSection] = useState<string>(() => getActiveLandingTab());
  const { isStandalone, triggerInstall } = usePwaInstall();

  useEffect(() => {
    const checkPanels = () => {
      const openPanels = document.querySelectorAll('.sa-side-panel-wrapper.sa-panel-open');
      setHasOpenSidePanel(openPanels.length > 0);
    };
    checkPanels();
    const portalRoot = document.getElementById('sa-portals') || document.body;
    const observer = new MutationObserver(checkPanels);
    observer.observe(portalRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-passthrough'],
    });
    return () => observer.disconnect();
  }, []);

  const [isLandingContext, setIsLandingContext] = useState<boolean>(() =>
    view === 'landing' || !isConfigured || (!isDesktop() && isRootDomain())
  );
  const [hasLinkedMasonRecord, setHasLinkedMasonRecord] = useState(false);
  const [isMasonRecordVerified, setIsMasonRecordVerified] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const userId = session?.user?.id;
    const scopeKey = activeWorkspaceId || 'global';

    const syncMasonRecord = async () => {
      if (!userId) {
        if (!cancelled) {
          setHasLinkedMasonRecord(false);
          setIsMasonRecordVerified(false);
        }
        return;
      }

      const cached = getCachedMasonProfile(userId, scopeKey);
      if (cached !== undefined && !cancelled) {
        setHasLinkedMasonRecord(!cached?.isUnverifiedLocal && !!cached?.id);
        setIsMasonRecordVerified(!cached?.isUnverifiedLocal && cached?.is_verified === true);
      }

      if (!hasActiveGameDatabase()) {
        if (cached === undefined && !cancelled) {
          setHasLinkedMasonRecord(false);
          setIsMasonRecordVerified(false);
        }
        return;
      }

      const { data, error } = await supabase
        .from('masons')
        .select('id, is_verified')
        .eq('profile_id', userId)
        .maybeSingle();

      if (cancelled || error) return;
      setHasLinkedMasonRecord(Boolean(data));
      setIsMasonRecordVerified(Boolean(data?.is_verified));
    };

    syncMasonRecord();

    const handleRefresh = () => {
      syncMasonRecord();
    };
    window.addEventListener('sanctuary-games-updated', handleRefresh);
    window.addEventListener('sanctuary-mason-profile-updated', handleRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener('sanctuary-games-updated', handleRefresh);
      window.removeEventListener('sanctuary-mason-profile-updated', handleRefresh);
    };
  }, [session?.user?.id, activeWorkspaceId, isGameDatabasesSynced, workspacesCount]);

  const isVerifiedMason =
    (hasLinkedMasonRecord && isMasonRecordVerified) ||
    ['mason', 'architect', 'senior_architect', 'oversight', 'wayfinder', 'admin'].includes(userRole) ||
    ['core_dev', 'admin', 'keeper'].includes(osRole);

  useEffect(() => {
    if (view === 'landing' || !isConfigured || (!isDesktop() && isRootDomain())) {
      setIsLandingContext(true);
    } else if (view !== 'KeepersCore' && view !== 'settings') {
      setIsLandingContext(false);
    }
  }, [view, isConfigured]);

  useEffect(() => {
    const handleLandingTab = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const rawTab = typeof detail === 'string' ? detail : detail?.tab || detail?.sectionId;
      if (rawTab) {
        setActiveLandingSection(normalizeLandingTab(rawTab));
      }
    };
    const handleHashChange = () => {
      if (window.location.hash) {
        setActiveLandingSection(normalizeLandingTab(window.location.hash));
      }
    };
    window.addEventListener('sanctuary-landing-tab', handleLandingTab);
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('sanctuary-landing-tab', handleLandingTab);
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  const tabs: { id: string; icon: string; label: string; badge?: number }[] = [];

  let hubNavLabel = "";
  let hubNavIcon = "";

  if (isLandingContext) {
    tabs.push({ id: 'overview', icon: t("icon_dashboard", "dashboard"), label: t("overview", "Overview") });
    tabs.push({ id: 'workspaces', icon: t("icon_public", "public"), label: t("landing_workspaces", "Active Workspaces") });
    tabs.push({ id: 'news', icon: t("icon_newspaper", "newspaper"), label: t("landing_news_short", "News") });
    tabs.push({ id: 'directives', icon: t("icon_folder_special", "folder_special"), label: t("landing_directives_short", "Directives") });
    if (view === "KeepersCore") {
      hubNavLabel = t("sidebar_keepers_core", "Keepers Core");
      hubNavIcon = t("icon_admin_panel_settings", "admin_panel_settings");
      tabs.push({ id: 'hub_nav', icon: hubNavIcon, label: hubNavLabel });
    }
    tabs.push({ id: 'menu', icon: t("icon_menu", "menu"), label: t("ui_btn_more", "More") });
  } else {
    tabs.push({ id: 'dashboard', icon: t("icon_desktop_windows", "desktop_windows"), label: t("center_title", "Dashboard") });
    if (localStorage.getItem("sanctuary_blacklisted") !== "true") {
      tabs.push({ id: 'nexus', icon: t("icon_hub", "hub"), label: t("market_title", "The {Nexus}") });
      if (schemaFeatures.has_cc) {
        const hasLocalDraft =
          (Array.isArray(stagingDraftItems) &&
            stagingDraftItems.length > 0 &&
            stagingDraftItems.length <= 200) ||
          (Array.isArray(stagingDraftRemovedItems) &&
            stagingDraftRemovedItems.length > 0);
        const cloudQueuesCount =
          Array.isArray(volatileSignatureQueues) && volatileSignatureQueues.length > 0
            ? volatileSignatureQueues.filter((q: any) => !q?.isCompletedLocally).length
            : volatileSignatureQueue && !(volatileSignatureQueue as any)?.isCompletedLocally
              ? 1
              : 0;
        tabs.push({
          id: 'playsets',
          icon: t("icon_map", "map"),
          label: t("playsets_title", "{Blueprints}"),
          badge: (hasLocalDraft ? 1 : 0) + cloudQueuesCount,
        });
      }
      tabs.push({ id: 'GlobalFeed', icon: t("icon_satellite_alt", "satellite_alt"), label: t("feed_title", "Feed") });
    }

    if (view === "MasonHub") { hubNavLabel = t("sidebar_mason_hub", "Workshop"); hubNavIcon = t("icon_construction", "construction"); }
    else if (view === "ArchitectHub") { hubNavLabel = t("sidebar_architect_hub", "Console"); hubNavIcon = t("icon_analytics", "analytics"); }
    else if (view === "Oversight") { hubNavLabel = t("wf_tab_command", "Command"); hubNavIcon = t("icon_security", "security"); }
    else if (view === "WayfinderHub") { hubNavLabel = t("ui_btn_operations", "Operations"); hubNavIcon = t("icon_terminal", "terminal"); }
    else if (view === "KeepersCore") { hubNavLabel = t("sidebar_keepers_core", "Keepers Core"); hubNavIcon = t("icon_admin_panel_settings", "admin_panel_settings"); }

    if (hubNavLabel) {
      tabs.push({ id: 'hub_nav', icon: hubNavIcon, label: hubNavLabel });
    }

    // Everyone gets the "More" menu
    tabs.push({ id: 'menu', icon: t("icon_menu", "menu"), label: t("ui_btn_more", "More") });
  }

  const handleTabClick = (tabId: string) => {
    if (tabId === 'menu') {
      setIsMenuOpen(!isMenuOpen);
      setIsHubNavOpen(false);
    } else if (tabId === 'hub_nav') {
      setIsHubNavOpen(!isHubNavOpen);
      setIsMenuOpen(false);
    } else if (isLandingContext) {
      setIsMenuOpen(false);
      setIsHubNavOpen(false);
      if (['overview', 'workspaces', 'news', 'directives', 'system_directives', 'download', 'support', 'feedback', 'contact', 'partners', 'partner_spokes', 'legal', 'eula', 'donations', 'donate'].includes(tabId)) {
        const norm = normalizeLandingTab(tabId);
        setActiveLandingSection(norm);
        setView('landing');
        setTimeout(() => scrollToLandingSection(tabId), 60);
      } else {
        setView(tabId);
      }
    } else {
      setIsMenuOpen(false);
      setIsHubNavOpen(false);
      setView(tabId);
    }
  };

  useEffect(() => {
    (window as any).__sanctuaryRenderWebGLGlass?.(true);
    const timer = window.setTimeout(() => {
      (window as any).__sanctuaryRenderWebGLGlass?.(true);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isMenuOpen, isHubNavOpen, view, activeLandingSection]);

  const hasRoleHubs = Boolean(
    session &&
      ((!isLandingContext && !(!isDesktop() && isRootDomain()) && schemaFeatures.has_cc) ||
        ["core_dev", "admin", "keeper"].includes(osRole))
  );

  return (
    <>
      <PwaInstallPrompt />

      {/* Click-outside backdrop when Mobile Menu or Hub Navigation Drawer is open */}
      {(isMenuOpen || isHubNavOpen) && (
        <div
          className="md:hidden fixed inset-0 z-[8997] transition-opacity duration-300"
          style={{ backgroundColor: 'var(--glass-backdrop-dim, rgba(0, 0, 0, 0.28))' }}
          onClick={() => {
            setIsMenuOpen(false);
            setIsHubNavOpen(false);
          }}
        />
      )}

      {/* Transparent Safe-Area Edge-to-Edge Anchor for Mobile System Bars */}
      <div
        aria-hidden="true"
        className="md:hidden fixed bottom-0 left-0 right-0 pointer-events-none z-0"
        style={{
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          backgroundColor: 'transparent',
        }}
      />

      {/* Mobile Bottom Dock Wallpaper Underlay Mask — softly masks scrolling page cards/text behind the dock so nothing peeks out in the gap above the gesture pill while letting the crisp theme wallpaper shine through */}
      <div
        aria-hidden="true"
        className={`sa-mobile-dock-underlay md:hidden fixed bottom-0 left-0 right-0 h-[calc(0.625rem+env(safe-area-inset-bottom,0px)+48px)] pointer-events-none select-none z-[8995] overflow-hidden transition-all duration-300 ${
          hasOpenSidePanel ? "translate-y-28 opacity-0" : "translate-y-0 opacity-100"
        }`}
        style={{
          WebkitMaskImage:
            'linear-gradient(to top, #000000 0%, #000000 calc(100% - 26px), transparent 100%)',
          maskImage:
            'linear-gradient(to top, #000000 0%, #000000 calc(100% - 26px), transparent 100%)',
        }}
      >
        <canvas className="sa-mobile-dock-underlay-canvas absolute inset-0 w-full h-full pointer-events-none select-none" />
        <div
          className="sa-mobile-bottom-bar-feather absolute bottom-0 inset-x-0 h-[64px] pointer-events-none select-none"
          style={{
            background:
              'linear-gradient(to top, var(--sa-bottom-bar-blend, #0e2244) 0%, color-mix(in srgb, var(--sa-bottom-bar-blend, #0e2244) 62%, transparent) 45%, transparent 100%)',
          }}
        />
      </div>

      {/* Mobile Bottom Navigation Dock (WebGL2 3D Liquid Glass Engine) */}
      <div
        className={`sa-mobile-bottom-dock md:hidden fixed bottom-[calc(0.625rem+env(safe-area-inset-bottom,0px))] left-3.5 right-3.5 h-[68px] z-[9000] glass-panel sa-mobile-glass-overlay rounded-3xl border overflow-hidden transition-all duration-300 ${
          hasOpenSidePanel
            ? "translate-y-28 opacity-0 pointer-events-none"
            : "translate-y-0 opacity-100"
        }`}
        style={{
          backgroundColor: 'var(--glass-base-fill)',
          borderTopColor: 'var(--glass-border-top)',
          borderLeftColor: 'var(--glass-border-left)',
          borderRightColor: 'var(--glass-border-right)',
          borderBottomColor: 'var(--glass-border-bottom)',
          boxShadow: '0 8px 24px -6px rgba(0, 0, 0, 0.36), var(--glass-inset-highlight)',
        }}
      >
        <div className="relative z-10 w-full h-full flex items-center justify-around px-2 py-1.5 gap-1.5">
          {tabs.map(tab => {
            const isLandingView = isLandingContext && view !== 'settings' && view !== 'KeepersCore';
            const isActive =
              (tab.id === 'menu' && isMenuOpen) ||
              (tab.id === 'hub_nav' && (isHubNavOpen || ["MasonHub", "ArchitectHub", "Oversight", "WayfinderHub", "KeepersCore"].includes(view))) ||
              (isLandingView && !isMenuOpen ? activeLandingSection === tab.id : view === tab.id);
            return (
              <button
                key={tab.id}
                onClick={() => handleTabClick(tab.id)}
                className={`flex flex-col items-center justify-center h-full py-1.5 gap-1 rounded-2xl transition-all duration-300 relative cursor-pointer ${
                  isActive
                    ? 'sa-glass-active flex-[1.5] shrink-0 px-3 text-[var(--text)] opacity-100'
                    : 'flex-1 min-w-0 px-1 text-[var(--text)] opacity-70 hover:opacity-100'
                }`}
              >
                <div className="relative flex items-center justify-center">
                  <span
                    className={`material-symbols-outlined relative z-10 leading-none shrink-0 transition-all duration-300 !text-[20px] ${
                      isActive ? 'text-[var(--accent)] opacity-100' : 'text-[var(--text)] opacity-85'
                    }`}
                  >
                    {tab.icon}
                  </span>
                  {typeof tab.badge === "number" && tab.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--text)] text-[8px] font-black flex items-center justify-center shadow-sm z-20">
                      {tab.badge}
                    </span>
                  )}
                </div>
                {isActive && (
                  <span className="text-[9.5px] font-bold text-center leading-tight capitalize tracking-[0.04em] text-[var(--text)] opacity-95 whitespace-nowrap relative z-10">
                    {tab.label}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile "More" Menu Drawer (WebGL2 3D Liquid Glass Engine) */}
      <div
        className={`md:hidden fixed inset-x-0 bottom-[calc(82px+env(safe-area-inset-bottom,0px))] z-[8998] sa-mobile-drawer-wrapper transition-opacity duration-200 ${
          isMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          className={`mx-3.5 mb-2 glass-panel sa-mobile-glass-overlay rounded-3xl border overflow-hidden relative flex flex-col max-h-[68vh] ${
            isMenuOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          style={{
            backgroundColor: 'var(--glass-base-fill)',
            borderTopColor: 'var(--glass-border-top)',
            borderLeftColor: 'var(--glass-border-left)',
            borderRightColor: 'var(--glass-border-right)',
            borderBottomColor: 'var(--glass-border-bottom)',
            boxShadow: 'var(--glass-outer-shadow), var(--glass-inset-highlight)',
          }}
        >
          <div className="relative z-10 flex flex-col w-full max-h-[68vh] overflow-hidden">
            {/* Grabber Handle */}
            <div className="w-10 h-1 rounded-full bg-[color-mix(in_srgb,var(--sidebartext)_16%,transparent)] mx-auto mt-2.5 mb-1 shrink-0" />

            {/* Sculpted Liquid Glass Brand Header Capsule (matching Sidebar.tsx) */}
            <div className="relative flex items-center justify-between px-3 py-2.5 mx-3 mt-1 mb-2 glass-surface rounded-2xl border border-[color-mix(in_srgb,var(--sidebartext)_14%,rgba(255,255,255,0.18))] shrink-0 overflow-hidden">
              <img
                src={osLogoUrl || "/icon.png"}
                alt={t("sidebar_app_title", "Sanctuary OS") as string}
                className="absolute top-1/2 -translate-y-1/2 pointer-events-none w-20 h-20 -right-3 opacity-[0.06] grayscale object-contain"
              />
              <div className="flex items-center gap-2.5 min-w-0 relative z-10">
                <div className="w-9 h-9 rounded-xl glass-panel border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_rgba(0,0,0,0.2)] flex items-center justify-center shrink-0">
                  <img
                    src={osLogoUrl || "/icon.png"}
                    alt={t("sidebar_app_title", "Sanctuary OS") as string}
                    className="w-[30px] h-[30px] object-contain"
                  />
                </div>
                <div className="flex flex-col justify-center min-w-0">
                  <div className="text-[15px] tracking-tight capitalize leading-tight flex items-center gap-1 whitespace-nowrap">
                    <span className="font-black text-[var(--sidebartext)]">
                      {t("sidebar_app_title", "Sanctuary OS")?.split(' ')[0]}
                    </span>
                    <span className="font-light text-[var(--sidebartext)] opacity-75">
                      {t("sidebar_app_title", "Sanctuary OS")?.split(' ').slice(1).join(' ')}
                    </span>
                  </div>
                  <RotatingBrandSubtitle className="text-[7.5px] font-black tracking-[0.14em] text-[var(--accent)] opacity-85 capitalize leading-snug mt-0.5" />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsMenuOpen(false)}
                className="w-7 h-7 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--sidebartext)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] flex items-center justify-center text-[var(--sidebartext)] opacity-75 hover:opacity-100 hover:text-[var(--accent)] transition-all shrink-0 relative z-10 cursor-pointer"
              >
                <span className="material-symbols-outlined !text-[15px]">
                  {t("icon_close", "close")}
                </span>
              </button>
            </div>

            {/* Scrollable Navigation Items */}
            <div className="flex-1 overflow-y-auto custom-scrollbar px-3 pb-3.5 pt-0.5 flex flex-col gap-1">
              <MobileNavItem
                onClick={() => {
                  setIsMenuOpen(false);
                  window.dispatchEvent(new CustomEvent("sanctuary-open-command-palette"));
                }}
                icon={t("icon_terminal", "terminal")}
                label={t("cmd_palette_title", "Command Palette")}
              />

              {Boolean(session?.user?.id) && isNativeLocalPasskeySupported() && (
                <MobileNavItem
                  onClick={() => {
                    setIsMenuOpen(false);
                    useModalStore.getState().setIsPasskeyHandshakePanelOpen(true);
                    window.dispatchEvent(
                      new CustomEvent("sanctuary-open-passkey-handshake")
                    );
                  }}
                  icon={t("icon_phonelink_lock", "phonelink_lock")}
                  label={t(
                    "passkey_handshake_title",
                    "Companion Passkey Handshake"
                  )}
                  iconColorClass={
                    passkeyHandshakeCount > 0 ? "text-[var(--warning)]" : undefined
                  }
                  badge={
                    passkeyHandshakeCount > 0 ? passkeyHandshakeCount : undefined
                  }
                />
              )}

              {!isDesktop() && !isStandalone && (
                <MobileNavItem
                  onClick={() => {
                    setIsMenuOpen(false);
                    triggerInstall();
                  }}
                  icon={t("icon_add_to_home_screen", "add_to_home_screen")}
                  label={t("pwa_btn_install", "Install App")}
                />
              )}

              {isLandingContext && (
                <>
                  {(isDesktop() || !isRootDomain()) && (
                    <MobileNavItem
                      active={view === 'landing' && activeLandingSection === 'download'}
                      onClick={() => handleTabClick('download')}
                      icon={t("icon_download", "download")}
                      label={t("landing_download_sidebar", "Download Sanctuary OS")}
                    />
                  )}
                  <MobileNavItem
                    active={view === 'landing' && activeLandingSection === 'support'}
                    onClick={() => handleTabClick('support')}
                    icon={t("icon_support_agent", "support_agent")}
                    label={t("landing_nav_feedback", "Feedback & Support")}
                  />
                  <MobileNavItem
                    active={view === 'landing' && activeLandingSection === 'partners'}
                    onClick={() => handleTabClick('partners')}
                    icon={t("icon_handshake", "handshake")}
                    label={t("landing_partners_tab", "Partner Spokes")}
                  />
                  <MobileNavItem
                    active={view === 'landing' && activeLandingSection === 'legal'}
                    onClick={() => handleTabClick('legal')}
                    icon={t("icon_gavel", "gavel")}
                    label={t("landing_legal_tab", "Legal")}
                  />
                  <MobileNavItem
                    active={view === 'landing' && activeLandingSection === 'donations'}
                    onClick={() => handleTabClick('donations')}
                    icon={t("icon_volunteer_activism", "volunteer_activism")}
                    label={t("wf_tab_donations", "Donations")}
                  />
                </>
              )}

              {!isLandingContext && (
                <MobileNavItem
                  onClick={() => {
                    setIsMenuOpen(false);
                    if (isDesktop()) {
                      setView("landing");
                    } else {
                      window.location.href = "/";
                    }
                  }}
                  icon={t("icon_public", "public")}
                  label={t("return_to_hub", "Return to the Hub") || t("workspace_sidebar", "Workspaces")}
                />
              )}

              {!session?.user && (
                <MobileNavItem
                  onClick={() => {
                    setIsMenuOpen(false);
                    openSanctuaryLogin();
                  }}
                  icon={t("icon_key", "key")}
                  label={t("sidebar_signin", "Authenticate")}
                />
              )}

              <MobileNavItem
                active={view === 'settings'}
                onClick={() => {
                  setIsMenuOpen(false);
                  handleTabClick('settings');
                }}
                icon={t("icon_settings", "settings")}
                label={t("term_settings", "Settings")}
              />

              {hasRoleHubs && (
                <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_14%,transparent)] to-transparent my-1.5 shrink-0" />
              )}

              {session && !isLandingContext && !(!isDesktop() && isRootDomain()) && schemaFeatures.has_cc && (
                <MobileNavItem
                  active={view === 'MasonHub'}
                  onClick={() => handleTabClick('MasonHub')}
                  icon={t("icon_construction", "construction")}
                  label={t("mason_hub_title", "{Mason} Workshop")}
                />
              )}

              {session && ["architect", "senior_architect", "oversight", "wayfinder", "admin"].includes(userRole) && !isLandingContext && !(!isDesktop() && isRootDomain()) && schemaFeatures.has_cc && (
                <MobileNavItem
                  active={view === 'ArchitectHub'}
                  onClick={() => handleTabClick('ArchitectHub')}
                  icon={t("icon_analytics", "analytics")}
                  label={t("hub_title", "Moderator Console")}
                />
              )}

              {session && ["oversight", "wayfinder", "admin"].includes(userRole) && !isLandingContext && !(!isDesktop() && isRootDomain()) && schemaFeatures.has_cc && (
                <MobileNavItem
                  active={view === 'Oversight'}
                  onClick={() => handleTabClick('Oversight')}
                  icon={t("icon_security", "security")}
                  label={t("sa_title", "Admin Command")}
                />
              )}

              {session && (userRole === "wayfinder" || userRole === "admin") && !isLandingContext && !(!isDesktop() && isRootDomain()) && schemaFeatures.has_cc && (
                <MobileNavItem
                  active={view === 'WayfinderHub'}
                  onClick={() => handleTabClick('WayfinderHub')}
                  icon={t("icon_terminal", "terminal")}
                  label={t("wf_hub_title", "Wayfinder Operations")}
                />
              )}

              {session && !isStandaloneOrExternalActive() && ["core_dev", "admin", "keeper"].includes(osRole) && (
                <MobileNavItem
                  active={view === 'KeepersCore'}
                  onClick={() => handleTabClick('KeepersCore')}
                  icon={t("icon_admin_panel_settings", "admin_panel_settings")}
                  label={t("sidebar_keepers_core", "Keepers Core")}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Hub Navigation Drawer (WebGL2 3D Liquid Glass Engine) */}
      <div
        className={`md:hidden fixed inset-x-0 bottom-[calc(82px+env(safe-area-inset-bottom,0px))] z-[8998] sa-mobile-drawer-wrapper transition-opacity duration-200 ${
          isHubNavOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          className={`mx-3.5 mb-2 glass-panel sa-mobile-glass-overlay rounded-3xl border overflow-hidden relative flex flex-col max-h-[calc(100dvh-120px)] ${
            isHubNavOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          style={{
            backgroundColor: 'var(--glass-base-fill)',
            borderTopColor: 'var(--glass-border-top)',
            borderLeftColor: 'var(--glass-border-left)',
            borderRightColor: 'var(--glass-border-right)',
            borderBottomColor: 'var(--glass-border-bottom)',
            boxShadow: 'var(--glass-outer-shadow), var(--glass-inset-highlight)',
          }}
        >
          <div className="relative z-10 flex flex-col w-full max-h-[calc(100dvh-120px)] overflow-hidden">
            {/* Grabber Handle */}
            <div className="w-10 h-1 rounded-full bg-[color-mix(in_srgb,var(--sidebartext)_16%,transparent)] mx-auto mt-2.5 mb-1 shrink-0" />

            {/* Sculpted Hub Header Capsule */}
            <div className="relative flex items-center justify-between px-3 py-2.5 mx-3 mt-1 mb-2 glass-surface rounded-2xl border border-[color-mix(in_srgb,var(--sidebartext)_14%,rgba(255,255,255,0.18))] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl glass-panel border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_rgba(0,0,0,0.2)] flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[var(--accent)] !text-[18px]">
                    {hubNavIcon || t("icon_hub", "hub")}
                  </span>
                </div>
                <div className="flex flex-col justify-center min-w-0">
                  <span className="text-[14px] font-black tracking-wide capitalize text-[var(--sidebartext)] truncate">
                    {hubNavLabel}
                  </span>
                  <span className="text-[7.5px] font-black tracking-[0.14em] text-[var(--accent)] opacity-85 capitalize leading-snug">
                    {t("sidebar_app_title", "Sanctuary OS")}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsHubNavOpen(false)}
                className="w-7 h-7 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--sidebartext)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] flex items-center justify-center text-[var(--sidebartext)] opacity-75 hover:opacity-100 hover:text-[var(--accent)] transition-all shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined !text-[15px]">
                  {t("icon_close", "close")}
                </span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar px-3 pb-4 pt-0.5 flex flex-col gap-1 w-full">
              {view === "MasonHub" && [
                {
                  id: "command_center",
                  active: masonActiveTab === "command_center",
                  icon: t("icon_desktop_windows", "desktop_windows"),
                  label: (t("wf_tab_command", "Command") || "Command Center").replace(/^[^\w]*/, '').trim(),
                },
                {
                  id: "sandbox",
                  active: masonActiveTab === "sandbox" || masonActiveTab === "registry",
                  icon: isVerifiedMason ? t("icon_deployed_code", "deployed_code") : t("icon_handyman", "handyman"),
                  label: (isVerifiedMason ? (t("term_mods", "Mods") || "Registry") : (t("filter_dev", "Sandbox") || "Sandbox")).replace(/^[^\w]*/, '').trim(),
                },
                {
                  id: "nexus",
                  active: masonActiveTab === "nexus",
                  icon: t("icon_hub", "hub"),
                  label: (t("tab_nexus", "{Nexus}") || "Nexus").replace(/^[^\w]*/, '').trim(),
                },
                ...(isVerifiedMason
                  ? [
                      {
                        id: "collections",
                        active: masonActiveTab === "collections",
                        icon: t("icon_collections_bookmark", "collections_bookmark"),
                        label: (t("tab_cc", "Collections") || "Collections").replace(/^[^\w]*/, '').trim(),
                      },
                      {
                        id: "posts",
                        active: masonActiveTab === "posts",
                        icon: t("icon_edit_document", "edit_document"),
                        label: (t("tab_posts", "{Dispatches}") || "Posts").replace(/^[^\w]*/, '').trim(),
                      },
                      {
                        id: "bug_reports",
                        active: masonActiveTab === "bug_reports",
                        icon: t("icon_bug_report", "bug_report"),
                        label: (t("stat_bugs", "Reports") || "Bug Reports").replace(/^[^\w]*/, '').trim(),
                      },
                    ]
                  : []),
              ].map(tab => (
                <MobileNavItem
                  key={tab.id}
                  active={tab.active}
                  onClick={() => {
                    setMasonActiveTab(tab.id);
                    setIsHubNavOpen(false);
                  }}
                  icon={tab.icon}
                  label={tab.label}
                />
              ))}

              {view === "ArchitectHub" && [
                { id: "command_center", active: architectActiveTab === "command_center", icon: t("icon_desktop_windows", "desktop_windows"), label: (t("wf_tab_command", "Command") || "Command Center").replace(/^[^\w]*/, '').trim() },
                { id: "registry", active: architectActiveTab === "registry", icon: t("icon_inventory_2", "inventory_2"), label: (t("term_mods", "Mods") || "Registry").replace(/^[^\w]*/, '').trim() },
                { id: "queue", active: architectActiveTab === "queue", icon: t("icon_search", "search"), label: (t("tab_queue", "Scanner") || "Queue").replace(/^[^\w]*/, '').trim() },
                { id: "lab", active: architectActiveTab === "lab", icon: t("icon_monitor_heart", "monitor_heart"), label: (t("tab_diagnostics", "Diagnostics") || "Diagnostics").replace(/^[^\w]*/, '').trim() },
                { id: "collections", active: architectActiveTab === "collections", icon: t("icon_collections_bookmark", "collections_bookmark"), label: (t("tab_cc", "Collections") || "Collections").replace(/^[^\w]*/, '').trim() },
                { id: "mason_queue", active: architectActiveTab === "mason_queue", icon: t("icon_construction", "construction"), label: (t("mason", "{Mason}") || "Mason").replace(/^[^\w]*/, '').trim() },
                { id: "template_oversight", active: architectActiveTab === "template_oversight", icon: t("icon_data_object", "data_object"), label: (t("ql_templates", "Templates") || "Templates").replace(/^[^\w]*/, '').trim() },
                { id: "nexus_reports", active: architectActiveTab === "nexus_reports", icon: t("icon_flag", "flag"), label: (t("stat_bugs", "Reports") || "Bug Reports").replace(/^[^\w]*/, '').trim() },
                { id: "support_tickets", active: architectActiveTab === "support_tickets", icon: t("icon_local_activity", "local_activity"), label: (t("wf_tab_tickets", "Support") || "Tickets").replace(/^[^\w]*/, '').trim() },
              ].filter((tab) => canAccessArchitectTab(userRole, userRoleScopes, tab.id)).map(tab => (
                <MobileNavItem
                  key={tab.id}
                  active={tab.active}
                  onClick={() => {
                    setArchitectActiveTab(tab.id);
                    setIsHubNavOpen(false);
                  }}
                  icon={tab.icon}
                  label={tab.label}
                />
              ))}

              {view === "Oversight" && [
                { id: "command_center", active: oversightActiveTab === "command_center", icon: t("icon_desktop_windows", "desktop_windows"), label: (t("wf_tab_command", "Command") || "Command Center").replace(/^[^\w]*/, '').trim() },
                { id: "oversight_comms", active: oversightActiveTab === "oversight_comms", icon: t("icon_satellite_alt", "satellite_alt"), label: (t("wf_tab_dispatch", "Dispatch") || "Dispatch").replace(/^[^\w]*/, '').trim() },
                { id: "identities", active: oversightActiveTab === "identities" || oversightActiveTab === "linker", icon: t("icon_group", "group"), label: (t("tab_identities", "Identity") || "Identities").replace(/^[^\w]*/, '').trim() },
                { id: "compliance", active: oversightActiveTab === "compliance", icon: t("icon_policy", "policy"), label: (t("tab_compliance", "Compliance") || "Compliance").replace(/^[^\w]*/, '').trim() },
                { id: "malware_oversight", active: oversightActiveTab === "malware_oversight" || oversightActiveTab === "oversight_reports", icon: t("icon_coronavirus", "coronavirus"), label: (t("rating_malware", "Malware") || "Malware").replace(/^[^\w]*/, '').trim() },
                { id: "reports", active: oversightActiveTab === "reports", icon: t("icon_flag", "flag"), label: (t("stat_bugs", "Reports") || "Reports").replace(/^[^\w]*/, '').trim() },
                { id: "sanctuary_tickets", active: oversightActiveTab === "sanctuary_tickets" || oversightActiveTab === "support_settings", icon: t("icon_local_activity", "local_activity"), label: (t("wf_tab_tickets", "Support") || "Tickets").replace(/^[^\w]*/, '').trim() },
                { id: "mass_update", active: oversightActiveTab === "mass_update", icon: t("icon_dynamic_feed", "dynamic_feed"), label: (t("tab_mass_update", "Mass Update") || "Mass Update").replace(/^[^\w]*/, '').trim() },
                { id: "game_versions", active: oversightActiveTab === "game_versions", icon: t("icon_settings", "settings"), label: (t("tab_game_versions", "Management") || "Game Versions").replace(/^[^\w]*/, '').trim() },
                { id: "audit_logs", active: oversightActiveTab === "audit_logs", icon: t("icon_history", "history"), label: (t("tab_audit", "Logs") || "Audit Logs").replace(/^[^\w]*/, '').trim() },
              ].filter((tab) => canAccessOversightTab(userRole, userRoleScopes, tab.id)).map(tab => (
                <MobileNavItem
                  key={tab.id}
                  active={tab.active}
                  onClick={() => {
                    setOversightActiveTab(tab.id);
                    setIsHubNavOpen(false);
                  }}
                  icon={tab.icon}
                  label={tab.label}
                />
              ))}

              {view === "WayfinderHub" && [
                { id: "command_center", active: wayfinderActiveTab === "command_center", icon: t("icon_desktop_windows", "desktop_windows"), label: (t("wf_tab_command", "Command") || "Command Center").replace(/^[^\w]*/, '').trim() },
                { id: "wf_comms_title", active: wayfinderActiveTab === "wf_comms_title", icon: t("icon_satellite_alt", "satellite_alt"), label: (t("wf_tab_dispatch", "Dispatch") || "Dispatch").replace(/^[^\w]*/, '').trim() },
                { id: "sanctuary_tickets", active: wayfinderActiveTab === "sanctuary_tickets" || wayfinderActiveTab === "support_settings", icon: t("icon_local_activity", "local_activity"), label: (t("wf_tab_tickets", "Support") || "Tickets").replace(/^[^\w]*/, '').trim() },
                { id: "identities", active: wayfinderActiveTab === "identities" || wayfinderActiveTab === "linker", icon: t("icon_group", "group"), label: (t("tab_identities", "Identity") || "Identities").replace(/^[^\w]*/, '').trim() },
                { id: "compliance", active: wayfinderActiveTab === "compliance", icon: t("icon_policy", "policy"), label: (t("tab_compliance", "Compliance") || "Compliance").replace(/^[^\w]*/, '').trim() },
                { id: "malware_oversight", active: wayfinderActiveTab === "malware_oversight" || wayfinderActiveTab === "oversight_reports", icon: t("icon_coronavirus", "coronavirus"), label: (t("rating_malware", "Malware") || "Malware").replace(/^[^\w]*/, '').trim() },
                { id: "reports", active: wayfinderActiveTab === "reports", icon: t("icon_flag", "flag"), label: (t("stat_bugs", "Reports") || "Reports").replace(/^[^\w]*/, '').trim() },
                { id: "game_versions", active: wayfinderActiveTab === "game_versions", icon: t("icon_settings", "settings"), label: (t("tab_game_versions", "Management") || "Game Versions").replace(/^[^\w]*/, '').trim() },
                { id: "ide", active: ["ide", "schemas", "audit_logs", "spoke_setup", "spoke_sever", "forking_help", "donations", "keepers_support"].includes(wayfinderActiveTab), icon: t("icon_data_object", "data_object"), label: (t("wf_tab_spoke_control", "Spoke Control") || "Spoke Control").replace(/^[^\w]*/, '').trim() },
                { id: "chameleons", active: wayfinderActiveTab === "chameleons", icon: t("icon_palette", "palette"), label: (t("wf_tab_spoke_aesthetics", "Spoke Aesthetics") || "Spoke Aesthetics").replace(/^[^\w]*/, '').trim() },
              ].map(tab => (
                <MobileNavItem
                  key={tab.id}
                  active={tab.active}
                  onClick={() => {
                    setWayfinderActiveTab(tab.id);
                    setIsHubNavOpen(false);
                  }}
                  icon={tab.icon}
                  label={tab.label}
                />
              ))}

              {view === "KeepersCore" && [
                { id: "command_center", active: keepersActiveTab === "command_center", icon: t("icon_desktop_windows", "desktop_windows"), label: (t("wf_tab_command", "Command") || "Command Center").replace(/^[^\w]*/, '').trim() },
                { id: "keepers_comms", active: keepersActiveTab === "keepers_comms", icon: t("icon_satellite_alt", "satellite_alt"), label: (t("wf_tab_dispatch", "Dispatch") || "Dispatch").replace(/^[^\w]*/, '').trim() },
                { id: "web_directives", active: keepersActiveTab === "web_directives" || keepersActiveTab === "web_news" || keepersActiveTab === "web_legal", icon: t("icon_public", "public"), label: t("keepers_tab_web_landing", "Web Landing") },
                { id: "active_games", active: ["active_games", "ide", "schemas", "audit_logs"].includes(keepersActiveTab), icon: t("icon_dns", "dns"), label: t("keepers_tab_partner_spokes", "Partner Spokes") || "Partner Spokes" },
                { id: "identities", active: keepersActiveTab === "identities", icon: t("icon_group", "group"), label: t("citizen_oversight", "Oversight") || "Oversight" },
                { id: "heuristics", active: keepersActiveTab === "heuristics", icon: t("icon_shield_lock", "shield_lock"), label: t("core_heuristics_tab", "Core Heuristics") || "Core Heuristics" },
                { id: "spoke_support", active: keepersActiveTab === "spoke_support", icon: t("icon_hub", "hub"), label: t("keepers_tab_spoke_support", "Spoke Support") },
                { id: "platform_support", active: keepersActiveTab === "platform_support" || keepersActiveTab === "support" || keepersActiveTab === "support_settings", icon: t("icon_bug_report", "bug_report"), label: t("keepers_tab_platform_support", "Platform Support") },
                { id: "compliance_contact", active: keepersActiveTab === "compliance_contact" || keepersActiveTab === "support_dmca", icon: t("icon_gavel", "gavel"), label: t("keepers_tab_compliance_contact", "Compliance & Contact") },
                { id: "chameleons", active: keepersActiveTab === "chameleons", icon: t("icon_palette", "palette"), label: (t("keepers_tab_core_aesthetics", "Core Aesthetics") || "Core Aesthetics").replace(/^[^\w]*/, '').trim() },
              ].map(tab => (
                <MobileNavItem
                  key={tab.id}
                  active={tab.active}
                  onClick={() => {
                    setKeepersActiveTab(tab.id);
                    setIsHubNavOpen(false);
                  }}
                  icon={tab.icon}
                  label={tab.label}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
