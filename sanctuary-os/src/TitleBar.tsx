import React from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useLexicon } from "./LexiconContext";
import { useStore } from './store';
import { useModalStore } from './store/modalStore';
import {
  WorkspaceSidePanel,
  AddPartnerSpokeSidePanel,
  ExternalSpokeSetupSidePanel,
  LocalSandboxSetupSidePanel,
  type WorkspaceFilterMode,
  type WorkspaceDirectoryTab,
} from './side-panels/WorkspaceSidePanel';
import { SystemQueuesSidePanel } from './side-panels/SystemQueuesSidePanel';
import { isDesktop } from "./utils/envUtils";
import { isRootDomain } from "./utils/routingUtils";
import { isNativeLocalPasskeySupported } from "./utils/passkeyUtils";
import { HoverTooltip } from "./shared-components/alerts";
import { getCommandHotkeys } from "./side-panels/GlobalCommandPalette";
import { findWorkspaceByIdentifier, getActiveExternalWorkspace } from "./supabase";
import { getExternalHostname, isLocalSandboxWorkspace } from "./utils/externalWorkspaces";
import { VAULT_CHIP_CLASS } from "./shared";
import { RotatingBrandSubtitle } from "./utils/rotatingSubtitle";

export const TitleBar = React.memo(function TitleBar({
  unreadNotificationCount = 0,
  setIsNotificationSidebarOpen,
  onTriggerShelter,
}: any) {
  const { t, osLogoUrl } = useLexicon();

  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const session = useStore((state) => state.session);
  const workspaces = useStore((state) => state.workspaces);
  const activeWorkspace = findWorkspaceByIdentifier(workspaces, activeWorkspaceId);
  const isConfigured = useStore((state) => state.isConfigured);
  const view = useStore((state) => state.view);
  const setView = useStore((state) => state.setView);
  const defconLevel = useStore((state) => state.defconLevel);
  const isPatchDetected = useStore((state) => state.isPatchDetected);
  const nexusUpdatesCount = useStore((state) => state.nexusUpdatesCount);
  const volatileSignatureQueue = useModalStore((state) => state.volatileSignatureQueue);
  const volatileSignatureQueues = useModalStore((state) => state.volatileSignatureQueues);
  const stagingDraftItems = useModalStore((state) => state.stagingDraftItems);
  const stagingDraftRemovedItems = useModalStore((state) => state.stagingDraftRemovedItems);
  const showDefconAlert = useModalStore((state) => state.showDefconAlert);
  const scoutQueue = useModalStore((state) => state.scoutQueue);
  const updatePayload = useModalStore((state) => state.updatePayload);
  const pendingPasskeyHandshakes = useModalStore((state) => state.pendingPasskeyHandshakes);
  const isSideBrowserOpen = useModalStore((state) => state.isSideBrowserOpen);
  const isQueuesPanelOpen = useModalStore((state) => state.isQueuesPanelOpen);
  const setIsQueuesPanelOpen = useModalStore((state) => state.setIsQueuesPanelOpen);

  const [isWorkspacePanelOpen, setIsWorkspacePanelOpen] = React.useState(false);
  const [hasMountedWorkspacePanel, setHasMountedWorkspacePanel] = React.useState(false);
  const [workspacePanelFilter, setWorkspacePanelFilter] = React.useState<
    WorkspaceFilterMode | undefined
  >(undefined);
  const [workspacePanelTab, setWorkspacePanelTab] =
    React.useState<WorkspaceDirectoryTab>('partner');
  const [isAddPartnerPanelOpen, setIsAddPartnerPanelOpen] = React.useState(false);
  const [hasMountedAddPartnerPanel, setHasMountedAddPartnerPanel] = React.useState(false);
  const [isExternalSetupOpen, setIsExternalSetupOpen] = React.useState(false);
  const [hasMountedExternalSetup, setHasMountedExternalSetup] = React.useState(false);
  const [isSandboxSetupOpen, setIsSandboxSetupOpen] = React.useState(false);
  const [hasMountedSandboxSetup, setHasMountedSandboxSetup] = React.useState(false);
  const [hasMountedQueuesPanel, setHasMountedQueuesPanel] = React.useState(false);

  React.useEffect(() => {
    if (isWorkspacePanelOpen) setHasMountedWorkspacePanel(true);
  }, [isWorkspacePanelOpen]);
  React.useEffect(() => {
    if (isAddPartnerPanelOpen) setHasMountedAddPartnerPanel(true);
  }, [isAddPartnerPanelOpen]);
  React.useEffect(() => {
    if (isExternalSetupOpen) setHasMountedExternalSetup(true);
  }, [isExternalSetupOpen]);
  React.useEffect(() => {
    if (isSandboxSetupOpen) setHasMountedSandboxSetup(true);
  }, [isSandboxSetupOpen]);
  React.useEffect(() => {
    if (isQueuesPanelOpen) setHasMountedQueuesPanel(true);
  }, [isQueuesPanelOpen]);
  const [hasDomSidePanel, setHasDomSidePanel] = React.useState(false);
  const [isHubLockdownActive, setIsHubLockdownActive] = React.useState(false);
  const [isMobileHiddenOnScroll, setIsMobileHiddenOnScroll] = React.useState(false);
  const [cmdShortcutBadge, setCmdShortcutBadge] = React.useState(
    () => getCommandHotkeys().togglePalette
  );

  React.useEffect(() => {
    const handleHotkeysUpdated = (e: Event) => {
      const next = (e as CustomEvent)?.detail?.togglePalette;
      if (next) setCmdShortcutBadge(next);
    };
    window.addEventListener("sanctuary-hotkeys-updated", handleHotkeysUpdated);
    return () => window.removeEventListener("sanctuary-hotkeys-updated", handleHotkeysUpdated);
  }, []);

  React.useEffect(() => {
    const handleTourWorkspacePanel = (e: Event) => {
      const open = Boolean((e as CustomEvent)?.detail?.open);
      setIsWorkspacePanelOpen(open);
    };
    const handleOpenWorkspacePanel = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const filter = detail?.filter as WorkspaceFilterMode | undefined;
      const tab = detail?.tab as WorkspaceDirectoryTab | undefined;
      if (filter === 'inactive') {
        setIsWorkspacePanelOpen(false);
        setIsExternalSetupOpen(false);
        setIsAddPartnerPanelOpen(true);
        return;
      }
      setWorkspacePanelFilter(filter || 'all');
      setWorkspacePanelTab(
        tab === 'sandbox' || filter === 'sandbox'
          ? 'sandbox'
          : tab === 'external' || filter === 'external'
            ? 'external'
            : 'partner'
      );
      setIsAddPartnerPanelOpen(false);
      setIsExternalSetupOpen(false);
      setIsSandboxSetupOpen(false);
      setIsWorkspacePanelOpen(true);
    };
    const handleOpenAddPartnerPanel = () => {
      setIsExternalSetupOpen(false);
      setIsSandboxSetupOpen(false);
      setIsAddPartnerPanelOpen(true);
    };
    const handleOpenExternalSetup = () => {
      setIsAddPartnerPanelOpen(false);
      setIsSandboxSetupOpen(false);
      setIsExternalSetupOpen(true);
    };
    const handleOpenSandboxSetup = () => {
      setIsAddPartnerPanelOpen(false);
      setIsExternalSetupOpen(false);
      setIsSandboxSetupOpen(true);
    };
    window.addEventListener('sanctuary-tour-workspace-panel', handleTourWorkspacePanel);
    window.addEventListener('sanctuary-open-workspace-panel', handleOpenWorkspacePanel);
    window.addEventListener('sanctuary-open-add-partner-panel', handleOpenAddPartnerPanel);
    window.addEventListener('sanctuary-open-external-spoke-setup', handleOpenExternalSetup);
    window.addEventListener('sanctuary-open-sandbox-workspace-setup', handleOpenSandboxSetup);
    return () => {
      window.removeEventListener('sanctuary-tour-workspace-panel', handleTourWorkspacePanel);
      window.removeEventListener('sanctuary-open-workspace-panel', handleOpenWorkspacePanel);
      window.removeEventListener('sanctuary-open-add-partner-panel', handleOpenAddPartnerPanel);
      window.removeEventListener('sanctuary-open-external-spoke-setup', handleOpenExternalSetup);
      window.removeEventListener('sanctuary-open-sandbox-workspace-setup', handleOpenSandboxSetup);
    };
  }, []);

  // Automatically tuck the TitleBar capsule when any SidePanel drawer is open so it never gets sliced by a panel border
  React.useEffect(() => {
    const checkPanels = () => {
      const openPanels = document.querySelectorAll(
        '.sa-side-panel-wrapper.sa-panel-open:not([data-passthrough="true"])'
      );
      const nextHasOpen = openPanels.length > 0;
      setHasDomSidePanel((prev) => (prev === nextHasOpen ? prev : nextHasOpen));
      const lockdownPanels = document.querySelectorAll(
        '.sa-side-panel-wrapper.sa-panel-open[data-passthrough="true"]'
      );
      const nextLockdown = lockdownPanels.length > 0;
      setIsHubLockdownActive((prev) => (prev === nextLockdown ? prev : nextLockdown));
    };
    checkPanels();
    window.addEventListener('sa-side-panel-state', checkPanels);
    const portalRoot = document.getElementById('sa-portals') || document.body;
    const observer = new MutationObserver(checkPanels);
    observer.observe(portalRoot, {
      childList: true,
      subtree: false,
    });
    return () => {
      window.removeEventListener('sa-side-panel-state', checkPanels);
      observer.disconnect();
    };
  }, []);

  // Smoothly tuck the floating mobile top capsule when scrolling down and reveal on scroll up
  React.useEffect(() => {
    let lastScrollY = window.scrollY;
    const handleWindowScroll = () => {
      const currentY = window.scrollY;
      if (currentY <= 20) {
        setIsMobileHiddenOnScroll(false);
      } else if (currentY > lastScrollY + 8 && currentY > 48) {
        setIsMobileHiddenOnScroll(true);
      } else if (currentY < lastScrollY - 8) {
        setIsMobileHiddenOnScroll(false);
      }
      lastScrollY = currentY;
    };
    window.addEventListener('scroll', handleWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleWindowScroll);
  }, []);

  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const shelterActive = useStore((state) => state.shelterActive);
  const targetSchemaId =
    activeWorkspace?.schema_id ||
    activeGameSchema?.schema_id ||
    activeGameSchema?.id ||
    activeWorkspaceId;
  const activeGame = (workspaces || []).find(
    (g: any) =>
      g &&
      g.id !== "default_workspace" &&
      (String(g.schema_id || "").toLowerCase() === String(targetSchemaId || "").toLowerCase() ||
        String(g.id || "").toLowerCase() === String(targetSchemaId || "").toLowerCase())
  );
  const extWorkspace = getActiveExternalWorkspace();
  const isExternalStandalone = Boolean(extWorkspace);
  const isLocalSandbox =
    isLocalSandboxWorkspace(activeWorkspace) ||
    isLocalSandboxWorkspace(activeGame) ||
    isLocalSandboxWorkspace(activeWorkspaceId);
  const extHostname = extWorkspace ? getExternalHostname(extWorkspace.supabase_url) : "";
  const activeGameName =
    extWorkspace?.name ||
    activeGame?.name ||
    activeWorkspace?.name ||
    activeGameSchema?.display_name ||
    activeGameSchema?.name ||
    "Sanctuary OS";
  const activeGameIcon = activeGame?.icon || activeGameSchema?.icon || activeWorkspace?.icon;
  const isActiveIconImageUrl =
    typeof activeGameIcon === "string" &&
    /^(https?:\/\/|\/|data:|blob:)/i.test(activeGameIcon.trim());

  const sigQueueCount = Array.isArray(volatileSignatureQueues) && volatileSignatureQueues.length > 0
    ? volatileSignatureQueues.filter((q: any) => !q?.isCompletedLocally).length
    : (volatileSignatureQueue && !(volatileSignatureQueue as any)?.isCompletedLocally ? 1 : 0);
  const hasStagingDraft =
    (Array.isArray(stagingDraftItems) && stagingDraftItems.length > 0 && stagingDraftItems.length <= 200) ||
    (Array.isArray(stagingDraftRemovedItems) && stagingDraftRemovedItems.length > 0);
  const blueprintQueueCount = sigQueueCount + (hasStagingDraft ? 1 : 0);
  const isRoot = !isDesktop() && isRootDomain();
  const isOnLandingHub = view === 'landing' || (!isConfigured && !activeWorkspaceId) || isRoot;
  const hasDefconAlert =
    !isOnLandingHub &&
    Boolean(
      isPatchDetected ||
      showDefconAlert ||
      (typeof defconLevel === "number" && defconLevel > 0 && defconLevel < 5)
    );
  const scoutCount = Array.isArray(scoutQueue) ? scoutQueue.length : 0;
  const nexusCount = nexusUpdatesCount || 0;
  const hasAppUpdate = isDesktop() && Boolean(updatePayload);
  const passkeyHandshakeCount = Array.isArray(pendingPasskeyHandshakes)
    ? pendingPasskeyHandshakes.length
    : 0;
  const isVaultLockdownActive =
    !isOnLandingHub &&
    isDesktop() &&
    activeGameSchema?.features?.has_cc !== false &&
    Boolean(shelterActive);
  const totalQueueCount =
    (hasDefconAlert ? 1 : 0) +
    (isVaultLockdownActive ? 1 : 0) +
    passkeyHandshakeCount +
    (hasAppUpdate ? 1 : 0) +
    blueprintQueueCount +
    nexusCount +
    (scoutCount > 0 ? 1 : 0);

  const notifCount = unreadNotificationCount || 0;
  const isToolbarToolsVisible = !isRoot && !isSideBrowserOpen && !isHubLockdownActive;
  const isRootCompanionVisible =
    isRoot &&
    !isSideBrowserOpen &&
    !isHubLockdownActive &&
    Boolean(session?.user?.id) &&
    isNativeLocalPasskeySupported();
  const shouldTuckCapsule =
    hasDomSidePanel ||
    isHubLockdownActive ||
    isWorkspacePanelOpen ||
    isAddPartnerPanelOpen ||
    isExternalSetupOpen ||
    isQueuesPanelOpen ||
    isSideBrowserOpen;

  const queueIcon = hasDefconAlert
    ? t("icon_gpp_maybe", "gpp_maybe")
    : isVaultLockdownActive
      ? t("icon_lock", "lock")
      : t("icon_layers", "layers");

  const queueColorClass =
    totalQueueCount === 0
      ? "text-[var(--subtext)] hover:text-[var(--text)]"
      : hasDefconAlert || isVaultLockdownActive
        ? "text-[var(--danger)]"
        : passkeyHandshakeCount > 0
          ? "text-[var(--warning)]"
          : hasAppUpdate || blueprintQueueCount > 0
            ? "text-[var(--success)]"
            : "text-[var(--accent)]";

  const appTitleStr = String(t("sidebar_app_title", "Sanctuary OS") || "Sanctuary OS");
  const appTitleFirst = appTitleStr.split(" ")[0] || "Sanctuary";
  const appTitleRest = appTitleStr.split(" ").slice(1).join(" ") || "OS";

  const renderUpperRightCapsule = () => (
    <div className="pointer-events-auto glass-panel sa-floating-glass-pill rounded-2xl shadow-lg divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center h-11 shrink-0 overflow-hidden relative z-20">
      {/* Segment 1: Brand & Active Workspace Header (Sanctuary Logo + Title/Subtitle on Landing; Spoke Logo + Sanctuary OS / Spoke Name in Spoke) */}
      <button
        type="button"
        onClick={() => setIsWorkspacePanelOpen(true)}
        className="h-full px-3 md:px-3.5 flex items-center gap-2.5 cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-all text-[var(--text)] group/launcher relative shrink-0"
      >
        <div className="w-7 h-7 rounded-lg border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-transform duration-300 group-hover/launcher:scale-105 pointer-events-none">
          {isOnLandingHub ? (
            <img
              src={osLogoUrl || "/icon.png"}
              alt={appTitleStr}
              className="w-6 h-6 object-contain"
            />
          ) : isActiveIconImageUrl ? (
            <img
              src={activeGameIcon}
              alt=""
              className="w-5 h-5 object-contain opacity-95 group-hover/launcher:opacity-100 transition-opacity"
            />
          ) : (
            <span
              className={`material-symbols-outlined !text-[17px] opacity-95 group-hover/launcher:opacity-100 transition-opacity ${
                isLocalSandbox
                  ? "text-[var(--success)]"
                  : isExternalStandalone
                    ? "text-[var(--warning)]"
                    : "text-[var(--accent)]"
              }`}
            >
              {isLocalSandbox
                ? t("icon_science", "science")
                : isExternalStandalone
                  ? t("icon_hub", "hub")
                  : typeof activeGameIcon === "string" && activeGameIcon.trim()
                    ? activeGameIcon.trim()
                    : t("icon_sports_esports", "sports_esports")}
            </span>
          )}
        </div>

        <div className="flex flex-col justify-center items-start min-w-0 pointer-events-none text-left">
          {isOnLandingHub ? (
            <>
              <div className="text-[11.5px] md:text-xs tracking-tight capitalize leading-tight flex items-center gap-1 whitespace-nowrap">
                <span className="font-black text-[var(--text)]">{appTitleFirst}</span>
                <span className="font-light text-[var(--text)] opacity-75">{appTitleRest}</span>
              </div>
              <RotatingBrandSubtitle className="text-[7px] font-black tracking-[0.14em] text-[var(--accent)] opacity-85 capitalize leading-none mt-0.5 truncate max-w-[140px] sm:max-w-[180px]" />
            </>
          ) : (
            <>
              {/* Mobile Spoke Overline [Smaller text]: Sanctuary OS */}
              <div className="md:hidden text-[7px] tracking-[0.14em] capitalize leading-none flex items-center gap-1 whitespace-nowrap">
                <span className="font-black text-[var(--accent)]">{appTitleFirst}</span>
                <span className="font-semibold text-[var(--subtext)] opacity-85">{appTitleRest}</span>
              </div>
              {/* Desktop Spoke Overline [Smaller text]: Active Workspace */}
              <span className="hidden md:block text-[7px] font-black tracking-[0.14em] text-[var(--accent)] opacity-85 capitalize leading-none whitespace-nowrap">
                {t("landing_workspaces", "Active Workspaces")}
              </span>
              {/* Spoke Title [Larger text on both Desktop & Mobile] */}
              <span className="text-[11.5px] md:text-xs font-black tracking-tight capitalize text-[var(--text)] leading-tight mt-0.5 truncate max-w-[140px] sm:max-w-[180px]">
                {activeGameName}
              </span>
            </>
          )}
        </div>

        <HoverTooltip title={t("landing_workspaces", "Active Workspaces")} />
      </button>

      {/* Segment 2: Consolidated System Queues & Utilities */}
      {isToolbarToolsVisible && (
        <button
          type="button"
          onClick={() => setIsQueuesPanelOpen(true)}
          className={`h-full px-2.5 md:px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-all ${queueColorClass} group/queues relative shrink-0`}
        >
          <span
            className={`material-symbols-outlined !text-[17px] ${totalQueueCount > 0
              ? "opacity-100"
              : "opacity-80 group-hover/queues:opacity-100"
              } transition-opacity shrink-0 pointer-events-none`}
          >
            {queueIcon}
          </span>
          {totalQueueCount > 0 && (
            <span className="text-[11px] font-black leading-none pointer-events-none">
              {totalQueueCount}
            </span>
          )}
          <HoverTooltip
            title={
              totalQueueCount > 0
                ? `${totalQueueCount} ${t("system_queues_title", "System Queues & Updates")}`
                : t("system_queues_title", "System Queues & Updates")
            }
            variant={
              totalQueueCount === 0
                ? "default"
                : hasDefconAlert || isVaultLockdownActive
                  ? "danger"
                  : passkeyHandshakeCount > 0
                    ? "warning"
                    : hasAppUpdate || blueprintQueueCount > 0
                      ? "success"
                      : "accent"
            }
          />
        </button>
      )}

      {/* Segment 2b (Root Hub / Web & Mobile PWA): Companion Rig Passkey Handshake */}
      {isRootCompanionVisible && (
        <button
          type="button"
          onClick={() => {
            useModalStore.getState().setIsPasskeyHandshakePanelOpen(true);
            window.dispatchEvent(
              new CustomEvent("sanctuary-open-passkey-handshake")
            );
          }}
          className={`h-full px-2.5 md:px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-all ${
            passkeyHandshakeCount > 0
              ? "text-[var(--warning)]"
              : "text-[var(--subtext)] hover:text-[var(--text)]"
          } group/companion relative shrink-0`}
        >
          <span
            className={`material-symbols-outlined !text-[17px] ${
              passkeyHandshakeCount > 0
                ? "opacity-100"
                : "opacity-80 group-hover/companion:opacity-100 group-hover/companion:text-[var(--accent)]"
            } transition-all shrink-0 pointer-events-none`}
          >
            {t("icon_phonelink_lock", "phonelink_lock")}
          </span>
          {passkeyHandshakeCount > 0 && (
            <span className="text-[11px] font-black leading-none pointer-events-none">
              {passkeyHandshakeCount}
            </span>
          )}
          <HoverTooltip
            title={
              passkeyHandshakeCount > 0
                ? `${passkeyHandshakeCount} ${t(
                    "auth_pair_rig_drawer_title",
                    "Approve or Sign In Companion Rig"
                  )}`
                : t(
                    "auth_pair_rig_drawer_title",
                    "Approve or Sign In Companion Rig"
                  )
            }
            variant={passkeyHandshakeCount > 0 ? "warning" : "default"}
          />
        </button>
      )}

      {/* Segment 3: Real Notifications (Bell Icon) */}
      {isToolbarToolsVisible && (
        <button
          type="button"
          onClick={() => setIsNotificationSidebarOpen?.((prev: boolean) => !prev)}
          className={`h-full px-2.5 md:px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-all ${notifCount > 0
            ? "text-[var(--accent)]"
            : "text-[var(--subtext)] hover:text-[var(--text)]"
            } group/notifs relative shrink-0`}
        >
          <span
            className={`material-symbols-outlined !text-[17px] ${notifCount > 0
              ? "text-[var(--accent)] opacity-100"
              : "opacity-80 group-hover/notifs:opacity-100"
              } transition-opacity shrink-0 pointer-events-none`}
          >
            {notifCount > 0
              ? t("icon_notifications_active", "notifications_active") || "notifications_active"
              : t("icon_notifications", "notifications") || "notifications"}
          </span>
          {notifCount > 0 && (
            <span className="text-[11px] font-black leading-none text-[var(--accent)] pointer-events-none">
              {notifCount}
            </span>
          )}
          <HoverTooltip
            title={
              notifCount > 0
                ? `${notifCount} ${t("tab_notifs", "Notifications")}`
                : t("tab_notifs", "Notifications")
            }
            variant={notifCount > 0 ? "accent" : "default"}
          />
        </button>
      )}

      {/* Segment 4: Global Command Palette (Icon-Only >_) */}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent("sanctuary-open-command-palette"))}
        className="h-full px-2.5 md:px-3 flex items-center justify-center cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-all text-[var(--subtext)] hover:text-[var(--text)] group/cmd relative shrink-0"
      >
        <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] group-hover/cmd:text-[var(--accent)] opacity-85 group-hover/cmd:opacity-100 transition-all shrink-0 pointer-events-none">
          {t("icon_terminal", "terminal") || "terminal"}
        </span>
        <HoverTooltip
          title={`${t("cmd_palette_title", "Command Palette")} (${cmdShortcutBadge || t("cmd_palette_shortcut_badge", "Ctrl+K")})`}
        />
      </button>

      {/* Segment 5: Settings (⚙) */}
      {!isSideBrowserOpen && (
        <button
          type="button"
          onClick={() => setView("settings")}
          className={`flex h-full px-2.5 md:px-3 items-center justify-center cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-all ${view === "settings"
            ? "text-[var(--accent)]"
            : "text-[var(--subtext)] hover:text-[var(--text)]"
            } group/settings relative shrink-0`}
        >
          <span
            className={`material-symbols-outlined !text-[17px] ${view === "settings"
              ? "text-[var(--accent)] opacity-100"
              : "opacity-80 group-hover/settings:opacity-100"
              } transition-opacity shrink-0 pointer-events-none`}
          >
            {t("icon_settings", "settings") || "settings"}
          </span>
          <HoverTooltip
            title={t("tab_preferences", "Preferences") || "Settings"}
            variant={view === "settings" ? "accent" : "default"}
          />
        </button>
      )}

      {/* Segment 6: Desktop Window Controls (Minimize / Maximize / Close) */}
      {isDesktop() && (
        <div
          className="h-full px-1.5 flex items-center gap-0.5 shrink-0"
          data-tauri-drag-region
          onMouseDown={async (e) => {
            if (
              (e.target as HTMLElement).tagName !== "BUTTON" &&
              !(e.target as HTMLElement).closest("button")
            ) {
              try {
                await getCurrentWebviewWindow().startDragging();
              } catch (err) {
                console.error(err);
              }
            }
          }}
          onDoubleClick={(e) => {
            if (
              (e.target as HTMLElement).tagName !== "BUTTON" &&
              !(e.target as HTMLElement).closest("button")
            ) {
              (window as any).__sanc_manual_max = true;
              setTimeout(() => {
                (window as any).__sanc_manual_max = false;
              }, 1000);
            }
          }}
        >
          <button
            type="button"
            onClick={async () => {
              await getCurrentWebviewWindow().minimize();
            }}
            className="w-8 h-8 rounded-xl flex items-center justify-center bg-transparent border border-transparent transition-all duration-200 outline-none group/btn cursor-pointer relative"
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 10 10"
              fill="none"
              className="text-[var(--subtext)] group-hover/btn:text-[var(--accent)] transition-all group-active/btn:scale-90"
            >
              <path
                d="M2 5H8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <button
            type="button"
            onClick={async () => {
              (window as any).__sanc_manual_max = true;
              await getCurrentWebviewWindow().toggleMaximize();
              setTimeout(() => {
                (window as any).__sanc_manual_max = false;
              }, 1000);
            }}
            className="w-8 h-8 rounded-xl flex items-center justify-center bg-transparent border border-transparent transition-all duration-200 outline-none group/btn cursor-pointer relative"
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 10 10"
              fill="none"
              className="text-[var(--subtext)] group-hover/btn:text-[var(--warning)] transition-all group-active/btn:scale-90"
            >
              <rect
                x="2"
                y="2"
                width="6"
                height="6"
                rx="1.4"
                stroke="currentColor"
                strokeWidth="1.4"
              />
            </svg>
          </button>

          <button
            type="button"
            onClick={async () => {
              await getCurrentWebviewWindow().close();
            }}
            className="w-8 h-8 rounded-xl flex items-center justify-center bg-transparent border border-transparent transition-all duration-200 outline-none group/btn cursor-pointer relative"
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 10 10"
              fill="none"
              className="text-[var(--subtext)] group-hover/btn:text-[var(--danger)] transition-all group-active/btn:scale-90"
            >
              <path
                d="M2.5 2.5L7.5 7.5M7.5 2.5L2.5 7.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Invisible drag region across the very top (Desktop Tauri window only, behind SidePanels/modals) */}
      {isDesktop() && (
        <div
          data-tauri-drag-region
          style={{ WebkitAppRegion: 'drag' } as any}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).tagName !== 'BUTTON' && !(e.target as HTMLElement).closest('button')) {
              (window as any).__sanc_manual_max = true;
              setTimeout(() => { (window as any).__sanc_manual_max = false; }, 750);
            }
          }}
          className="fixed top-0 left-0 right-0 h-[24px] z-30 pointer-events-auto bg-[rgba(0,0,0,0.01)]"
        />
      )}

      {/* DESKTOP FLOATING UPPER-RIGHT CAPSULE & EXTERNAL LAWMAKER SHIELD */}
      <div
        data-tauri-drag-region={isDesktop() ? true : undefined}
        className="hidden md:flex fixed top-3.5 right-6 z-30 items-center justify-end gap-2 pointer-events-none select-none"
      >
        {isExternalStandalone && (
          <div className={`${VAULT_CHIP_CLASS} pointer-events-auto backdrop-blur-md shadow-md relative group/extshield`}>
            <span className="material-symbols-rounded !text-[13px] shrink-0 text-[var(--warning)]">
              {t("icon_public_off", "public_off")}
            </span>
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--warning)] whitespace-nowrap">
              {`${t("ext_shield_prefix", "EXTERNAL • UNVERIFIED SERVER")} (${extHostname})`}
            </span>
            <HoverTooltip
              title={t(
                "ext_shield_tooltip",
                "External standalone Spoke outside Keepers Core oversight & compliance tiers."
              )}
            />
          </div>
        )}
        <div
          className={`transition-all duration-300 ${shouldTuckCapsule ? "opacity-0 -translate-y-16 pointer-events-none" : "opacity-100 translate-y-0"
            }`}
        >
          {renderUpperRightCapsule()}
        </div>
      </div>

      {/* MOBILE FLOATING CENTERED CAPSULE & EXTERNAL LAWMAKER SHIELD */}
      <div className="md:hidden fixed top-[calc(env(safe-area-inset-top,0px)+10px)] inset-x-4 z-30 flex flex-col items-center justify-center gap-1.5 pointer-events-none">
        {isExternalStandalone && (
          <div className={`${VAULT_CHIP_CLASS} pointer-events-auto backdrop-blur-md shadow-md max-w-full`}>
            <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--warning)]">
              {t("icon_public_off", "public_off")}
            </span>
            <span className="text-[9px] font-black uppercase tracking-wider text-[var(--warning)] truncate">
              {`${t("ext_shield_prefix", "EXTERNAL • UNVERIFIED SERVER")} (${extHostname})`}
            </span>
          </div>
        )}
        <div
          className={`transition-all duration-300 ${shouldTuckCapsule || isMobileHiddenOnScroll
            ? "opacity-0 -translate-y-16 pointer-events-none"
            : "opacity-100 translate-y-0"
            }`}
        >
          {renderUpperRightCapsule()}
        </div>
      </div>

      {(hasMountedWorkspacePanel || isWorkspacePanelOpen) && (
        <WorkspaceSidePanel
          isOpen={isWorkspacePanelOpen}
          initialTab={workspacePanelTab}
          initialFilter={workspacePanelFilter}
          onClose={() => {
            setIsWorkspacePanelOpen(false);
            setWorkspacePanelFilter(undefined);
          }}
        />
      )}
      {(hasMountedAddPartnerPanel || isAddPartnerPanelOpen) && (
        <AddPartnerSpokeSidePanel
          isOpen={isAddPartnerPanelOpen}
          onClose={() => setIsAddPartnerPanelOpen(false)}
        />
      )}
      {(hasMountedExternalSetup || isExternalSetupOpen) && (
        <ExternalSpokeSetupSidePanel
          isOpen={isExternalSetupOpen}
          onClose={() => setIsExternalSetupOpen(false)}
        />
      )}
      {(hasMountedSandboxSetup || isSandboxSetupOpen) && (
        <LocalSandboxSetupSidePanel
          isOpen={isSandboxSetupOpen}
          onClose={() => setIsSandboxSetupOpen(false)}
        />
      )}
      {(hasMountedQueuesPanel || isQueuesPanelOpen) && (
        <SystemQueuesSidePanel
          isOpen={isQueuesPanelOpen}
          onClose={() => setIsQueuesPanelOpen(false)}
          onTriggerShelter={onTriggerShelter}
        />
      )}
    </>
  );
});



