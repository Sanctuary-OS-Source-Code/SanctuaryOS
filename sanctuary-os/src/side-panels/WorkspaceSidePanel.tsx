import React, { useState, useEffect, useMemo } from "react";
import { useStore, syncMasterSchemas, syncGameDatabases } from "../store";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../LexiconContext";
import { supabaseAuth } from "../supabase";
import { isGameVisibleToClient, resolveEffectiveLaunchStage } from "../utils/roleScopes";
import {
  getExternalHostname,
  listExternalWorkspaces,
  parseExternalUplinkBundle,
  removeExternalWorkspace,
  upsertExternalWorkspaceFromBundle,
} from "../utils/externalWorkspaces";
import { authenticateWithExternalSpoke } from "../utils/passkey/externalSovereignAuth";
import { buildSpokeRelinkToken } from "../utils/stagingCrypto";
import {
  SidePanel,
  ActionButton,
  EmptyState,
  ActionPill,
  DashboardStatTile,
  SidePanelFilterBar,
  PanelHeaderGroup,
  PanelHeaderButton,
  HoverTooltip,
  SidePanelHeroCard,
  UniversalGroup,
  GlassCheckbox,
  VAULT_CHIP_CLASS,
} from "../shared";
import { isDesktop } from "../utils/envUtils";
import {
  getPinnedWorkspaceIds,
  isWorkspacePinned,
  togglePinnedWorkspace,
  getWorkspaceRecentTimestamps,
  recordWorkspaceLoaded,
  isWorkspaceSetupConfigured,
  sortWorkspacesList,
  WORKSPACE_PREFS_EVENT,
} from "../utils/workspacePrefs";
import {
  healAndMatchLocalWorkspaces,
  findMatchingWorkspaceEntry,
  isPlaceholderWorkspaceKey,
  isWorkspaceRecordConfigured,
} from "../utils/workspaceConfigMatch";

export type WorkspaceFilterMode = "all" | "active" | "inactive" | "pinned" | "external";
export type WorkspaceDirectoryTab = "partner" | "external";

function useWorkspaceDirectoryData(isOpen: boolean) {
  const { t } = useLexicon();
  const workspaces = useStore((state) => state.workspaces);
  const osRole = useStore((state) => state.osRole);
  const isKeeper = osRole === "keeper";
  const setActiveWorkspaceId = useStore((state) => state.setActiveWorkspaceId);
  const setIsConfigured = useStore((state) => state.setIsConfigured);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const view = useStore((state) => state.view);
  const setView = useStore((state) => state.setView);
  const pushStatus = useStore((state) => state.pushStatus);

  const [globalGames, setGlobalGames] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() =>
    getPinnedWorkspaceIds(activeWorkspaceId ? [activeWorkspaceId] : undefined)
  );
  const [recentTimestamps, setRecentTimestamps] = useState<Record<string, number>>(() =>
    getWorkspaceRecentTimestamps()
  );

  useEffect(() => {
    const syncPrefs = () => {
      setPinnedIds(
        getPinnedWorkspaceIds(activeWorkspaceId ? [activeWorkspaceId] : undefined)
      );
      setRecentTimestamps(getWorkspaceRecentTimestamps());
    };
    syncPrefs();
    window.addEventListener(WORKSPACE_PREFS_EVENT, syncPrefs);
    window.addEventListener("storage", syncPrefs);
    return () => {
      window.removeEventListener(WORKSPACE_PREFS_EVENT, syncPrefs);
      window.removeEventListener("storage", syncPrefs);
    };
  }, [activeWorkspaceId, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const fetchGames = async () => {
      setIsLoading(true);
      const { data } = await supabaseAuth
        .from("sanctuary_games")
        .select(
          "id, name, schema_id, supabase_url, supabase_anon_key, icon, created_at, is_active, is_keepers_only, launch_stage, donation_url, payment_processor"
        )
        .order("name");
      if (active) {
        if (data) setGlobalGames(data);
        setIsLoading(false);
      }
    };
    fetchGames();
    return () => {
      active = false;
    };
  }, [isOpen, osRole]);

  const togglePin = (item: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const nextPins = togglePinnedWorkspace(item, pinnedIds);
    setPinnedIds(nextPins);
  };

  const selectWorkspace = async (workspace: any, onDone?: () => void) => {
    recordWorkspaceLoaded(workspace);
    const isExtWs =
      workspace?.is_external_spoke === true ||
      String(workspace?.id || "").trim().toLowerCase().startsWith("ext_");
    const targetSchemaId =
      (!isPlaceholderWorkspaceKey(workspace.schema_id) ? workspace.schema_id : "") ||
      (!isPlaceholderWorkspaceKey(workspace.id) ? workspace.id : "") ||
      workspace.schema_id ||
      workspace.id;
    const requestedWorkspaceId = isExtWs ? String(workspace.id) : targetSchemaId;
    const isSameWorkspace =
      String(requestedWorkspaceId || "").toLowerCase() ===
      String(activeWorkspaceId || "").toLowerCase();

    let globalConfig: any = null;
    let existingTarget: any = null;
    try {
      if (isDesktop()) {
        globalConfig = await invoke("get_global_config");
        if (!Array.isArray(globalConfig.workspaces)) {
          globalConfig.workspaces = [];
        }
        const { healedWorkspaces } = healAndMatchLocalWorkspaces(
          globalGames,
          globalConfig.workspaces,
          useStore.getState().activeGameSchema
        );
        globalConfig.workspaces = healedWorkspaces;

        existingTarget = isExtWs
          ? globalConfig.workspaces.find(
              (w: any) =>
                String(w?.id || "").trim().toLowerCase() ===
                String(workspace.id || "").trim().toLowerCase()
            )
          : findMatchingWorkspaceEntry(
              { id: targetSchemaId, schema_id: targetSchemaId },
              globalConfig.workspaces
            );
        const effectiveWorkspaceId = isExtWs
          ? String(workspace.id)
          : existingTarget?.id && !isPlaceholderWorkspaceKey(existingTarget.id)
            ? existingTarget.id
            : targetSchemaId;
        globalConfig.active_workspace_id = effectiveWorkspaceId;

        if (!existingTarget) {
          const masterVault = globalConfig.vault_path || "";
          const sep = masterVault.includes("/") ? "/" : "\\";
          existingTarget = {
            id: effectiveWorkspaceId,
            name: workspace.name || targetSchemaId,
            schema_id: targetSchemaId,
            live_path: "",
            mods_path: "",
            vault_path:
              masterVault && !isPlaceholderWorkspaceKey(effectiveWorkspaceId)
                ? `${masterVault}${sep}${effectiveWorkspaceId}`
                : "",
            master_vault_path: masterVault || "",
            supabase_url: workspace.supabase_url || null,
            supabase_anon_key: workspace.supabase_anon_key || null,
            ...(isExtWs ? { is_external_spoke: true } : {}),
          };
          globalConfig.workspaces.push(existingTarget);
        }
        await invoke("save_coordinates", { config: globalConfig });
      }
    } catch (err) {
      console.error("Desktop config save failed:", err);
    }

    const safeActiveId = isExtWs
      ? String(workspace.id)
      : (globalConfig?.active_workspace_id &&
        !isPlaceholderWorkspaceKey(globalConfig.active_workspace_id)
          ? globalConfig.active_workspace_id
          : null) ||
        (!isPlaceholderWorkspaceKey(workspace.id) ? workspace.id : null) ||
        targetSchemaId;

    const targetIsConfigured = isDesktop()
      ? isWorkspaceRecordConfigured(
          existingTarget ||
            (isExtWs
              ? (workspaces || []).find(
                  (w: any) =>
                    String(w?.id || "").toLowerCase() === String(workspace.id || "").toLowerCase()
                )
              : findMatchingWorkspaceEntry(workspace, workspaces)),
          globalConfig?.vault_path
        )
      : true;

    recordWorkspaceLoaded(safeActiveId);
    localStorage.setItem("sanctuary_last_active_workspace", safeActiveId);
    useStore.getState().hydrateWorkspaceState(safeActiveId);
    if (targetSchemaId && !isPlaceholderWorkspaceKey(targetSchemaId)) {
      syncMasterSchemas(targetSchemaId).catch(console.warn);
    }
    setActiveWorkspaceId(safeActiveId);

    if (targetIsConfigured) {
      useStore.getState().setPendingWorkspaceSetupId(null);
      setIsConfigured(true);
      if (view === "landing" || view === "workspace_setup") {
        setView("dashboard");
      }
      onDone?.();

      if (!isSameWorkspace) {
        if (isDesktop()) {
          setTimeout(() => window.location.reload(), 30);
        } else {
          setTimeout(() => (window.location.href = "/" + safeActiveId), 30);
        }
      }
      return;
    }

    useStore.getState().setPendingWorkspaceSetupId(safeActiveId);
    setIsConfigured(false);
    setView("dashboard");
    onDone?.();

    if (!isSameWorkspace) {
      setTimeout(() => window.location.reload(), 30);
    }
  };

  const handleDisconnectExternal = async (ws: any, e: React.MouseEvent) => {
    e.stopPropagation();
    removeExternalWorkspace(ws.id);
    await syncGameDatabases();
    pushStatus(
      t("ext_uplink_disconnected_toast", "Disconnected external community workspace."),
      "info"
    );
    if (String(activeWorkspaceId || "").toLowerCase() === String(ws.id || "").toLowerCase()) {
      setActiveWorkspaceId("default_workspace");
      if (isDesktop()) {
        setTimeout(() => window.location.reload(), 40);
      }
    }
  };

  const partnerCards = useMemo(() => {
    const activeGames = globalGames.filter((g: any) => isGameVisibleToClient(g, isKeeper));
    const list: any[] = [];
    activeGames.forEach((game: any) => {
      const gameKey = String(game.schema_id || game.id || "").toLowerCase();
      const gameWorkspaces = workspaces.filter(
        (ws: any) =>
          ws?.is_external_spoke !== true &&
          !String(ws?.id || "").trim().toLowerCase().startsWith("ext_") &&
          (String(ws.schema_id || "").toLowerCase() === gameKey ||
            String(ws.id || "").toLowerCase() === gameKey)
      );
      if (gameWorkspaces.length > 0) {
        gameWorkspaces.forEach((ws: any) => {
          list.push({ type: "workspace", workspace: ws, game });
        });
      } else {
        list.push({
          type: "workspace",
          workspace: {
            id: game.schema_id || game.id,
            name: game.name,
            schema_id: game.schema_id,
            supabase_url: game.supabase_url,
            supabase_anon_key: game.supabase_anon_key,
            is_keepers_only: Boolean(game.is_keepers_only),
            launch_stage: resolveEffectiveLaunchStage(game),
          },
          game,
        });
      }
    });

    workspaces.forEach((ws: any) => {
      if (
        ws?.is_external_spoke === true ||
        String(ws?.id || "").trim().toLowerCase().startsWith("ext_")
      ) {
        return;
      }
      const wsStage = resolveEffectiveLaunchStage(ws);
      if ((wsStage === "keepers_only" || wsStage === "hidden") && !isKeeper) return;
      const wsKey = String(ws.schema_id || ws.id || "").toLowerCase();
      const isRestrictedOrOffline = globalGames.some(
        (g: any) =>
          !isGameVisibleToClient(g, isKeeper) &&
          (String(g.schema_id || "").toLowerCase() === wsKey ||
            String(g.id || "").toLowerCase() === wsKey ||
            String(g.name || "").toLowerCase() === String(ws.name || "").toLowerCase())
      );
      if (isRestrictedOrOffline) return;
      if (!list.find((c) => c.workspace.id === ws.id)) {
        list.push({
          type: "workspace",
          workspace: ws,
          game: { name: ws.name || ws.id, schema_id: ws.schema_id },
        });
      }
    });
    return list;
  }, [globalGames, workspaces, isKeeper]);

  const externalCards = useMemo(() => {
    return listExternalWorkspaces().map((ext) => {
      const localExt = workspaces.find(
        (w: any) => String(w?.id || "").toLowerCase() === ext.id.toLowerCase()
      );
      return {
        type: "external_workspace",
        workspace: localExt ? { ...ext, ...localExt, is_external_spoke: true } : ext,
        game: { name: ext.name, schema_id: ext.schema_id, icon: ext.icon },
      };
    });
  }, [workspaces, isOpen]);

  const setupCards = useMemo(
    () =>
      partnerCards.filter((c) =>
        isWorkspaceSetupConfigured(c, workspaces, activeWorkspaceId)
      ),
    [partnerCards, workspaces, activeWorkspaceId]
  );

  const unconfiguredCards = useMemo(
    () =>
      partnerCards.filter(
        (c) => !isWorkspaceSetupConfigured(c, workspaces, activeWorkspaceId)
      ),
    [partnerCards, workspaces, activeWorkspaceId]
  );

  return {
    workspaces,
    isKeeper,
    activeWorkspaceId,
    view,
    setView,
    isLoading,
    pinnedIds,
    recentTimestamps,
    togglePin,
    selectWorkspace,
    handleDisconnectExternal,
    partnerCards,
    setupCards,
    unconfiguredCards,
    externalCards,
  };
}

function WorkspaceCardItem({
  card,
  activeWorkspaceId,
  workspaces,
  view,
  isKeeper,
  pinnedIds,
  onSelect,
  onTogglePin,
  onDisconnectExternal,
  showPin = true,
}: {
  card: any;
  activeWorkspaceId: string | null;
  workspaces: any[];
  view: string;
  isKeeper: boolean;
  pinnedIds: string[];
  onSelect: (ws: any) => void;
  onTogglePin: (card: any, e: React.MouseEvent) => void;
  onDisconnectExternal?: (ws: any, e: React.MouseEvent) => void;
  showPin?: boolean;
}) {
  const { t } = useLexicon();
  const ws = card.workspace;
  const game = card.game;
  const isExtWs =
    ws?.is_external_spoke === true ||
    String(ws?.id || "").trim().toLowerCase().startsWith("ext_");
  const isActive =
    String(ws.id || "").toLowerCase() === String(activeWorkspaceId || "").toLowerCase() ||
    (!isExtWs &&
      isDesktop() &&
      String(ws.schema_id || "").toLowerCase() ===
        String(activeWorkspaceId || "").toLowerCase());
  const isPinned = isWorkspacePinned(card, pinnedIds);
  const isWorkspaceConfigured = isExtWs
    ? true
    : isWorkspaceSetupConfigured(card, workspaces, activeWorkspaceId);
  const showKeepersChip = isKeeper && Boolean(game?.is_keepers_only || ws?.is_keepers_only);
  const showStaffTestingChip =
    resolveEffectiveLaunchStage(game ?? ws) === "staff_testing";
  const hasSecondaryTags = isExtWs || showKeepersChip || showStaffTestingChip;
  const extHostname = isExtWs ? getExternalHostname(ws.supabase_url) : "";

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(ws)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(ws);
        }
      }}
      className={`relative overflow-hidden min-w-0 glass-panel p-5 rounded-2xl flex flex-col gap-3 border text-left group cursor-pointer transition-all duration-300 ${
        isActive
          ? "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_65%,transparent)]"
          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)]"
      }`}
    >
      {/* Top Row: Icon Box on Left + Primary Status Chip & Pin Button on Right */}
      <div className="flex justify-between items-start gap-2.5 min-w-0 relative z-10">
        <div
          className={`w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-colors duration-300 ${
            isActive
              ? "text-[var(--accent)]"
              : "text-[var(--subtext)] group-hover:text-[var(--accent)]"
          }`}
        >
          {game?.icon ? (
            <img src={game.icon} alt="" className="w-6 h-6 object-contain drop-shadow-sm" />
          ) : (
            <span className="material-symbols-outlined !text-[22px]">
              {isExtWs ? t("icon_hub", "hub") : t("icon_sports_esports", "sports_esports")}
            </span>
          )}
        </div>

        <div className="flex items-center justify-end gap-1.5 min-w-0 max-w-[calc(100%-3.25rem)]">
          {isActive ? (
            <span className={`${VAULT_CHIP_CLASS} min-w-0 max-w-full`}>
              <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--accent)]">
                {t("icon_check_circle", "check_circle")}
              </span>
              <span className="truncate">{t("active", "Active")}</span>
            </span>
          ) : isWorkspaceConfigured ? (
            <span className={`${VAULT_CHIP_CLASS} min-w-0 max-w-full`}>
              <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--success)]">
                {t("icon_check_circle", "check_circle")}
              </span>
              <span className="truncate">
                {t("workspace_badge_configured", "Configured")}
              </span>
            </span>
          ) : (
            <span className={`${VAULT_CHIP_CLASS} min-w-0 max-w-full`}>
              <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--subtext)]">
                {t("icon_pending", "pending")}
              </span>
              <span className="truncate">{t("workspace_badge_not_setup", "Not Setup")}</span>
            </span>
          )}

          {showPin && (
            <button
              type="button"
              onClick={(e) => onTogglePin(card, e)}
              className="h-6 w-6 shrink-0 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] flex items-center justify-center transition-all relative group/pin cursor-pointer"
            >
              <span
                className={`material-symbols-outlined !text-[13px] transition-colors ${
                  isPinned
                    ? "text-[var(--accent)] opacity-90 group-hover/pin:opacity-100"
                    : "text-[var(--subtext)] opacity-55 group-hover/pin:opacity-100 group-hover/pin:text-[var(--text)]"
                }`}
                style={{
                  fontVariationSettings: isPinned ? '"FILL" 1' : '"FILL" 0',
                }}
              >
                {t("icon_keep", "keep")}
              </span>
              <HoverTooltip
                title={
                  isPinned
                    ? t("workspace_btn_unpin", "Unpin Workspace")
                    : t("workspace_btn_pin", "Pin Workspace")
                }
              />
            </button>
          )}
        </div>
      </div>

      {/* Middle Block: Overline + Title + Description */}
      <div className="flex flex-col gap-1 min-w-0 relative z-10 mt-0.5">
        <span
          className={`text-[10px] font-black uppercase tracking-[0.2em] transition-colors ${
            isActive
              ? "text-[var(--accent)]"
              : isExtWs
                ? "text-[var(--warning)] opacity-90"
                : "text-[var(--subtext)] opacity-75 group-hover:text-[var(--accent)] group-hover:opacity-100"
          }`}
        >
          {isExtWs
            ? t("ext_badge_external", "External Spoke")
            : t("workspace_card_overline", "Game Workspace")}
        </span>
        <h3 className="text-lg font-black text-[var(--text)] tracking-tight leading-snug group-hover:text-[var(--accent)] transition-colors truncate m-0">
          {game?.name || ws.name || ws.id}
        </h3>
        <p className="text-[11px] font-medium text-[var(--subtext)] opacity-80 leading-relaxed m-0">
          {isExtWs
            ? t(
                "ext_workspace_card_desc",
                "Standalone airgapped community server outside Keepers Core hub moderation."
              )
            : isActive
              ? t(
                  "workspace_card_desc_active",
                  "Currently active environment for {mod} deployment, diagnostics, and backups."
                )
              : t(
                  "workspace_card_desc_available",
                  "Select to mount this game workspace and load its {vault}, {blueprints}, and tools."
                )}
        </p>
      </div>

      {/* Secondary Classification Badges Row (Wrapped inside card bounds so tags never clip) */}
      {hasSecondaryTags && (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 relative z-10">
          {isExtWs && (
            <span className={`${VAULT_CHIP_CLASS} max-w-full`}>
              <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--warning)]">
                {t("icon_public_off", "public_off")}
              </span>
              <span className="truncate text-[var(--warning)]">
                {t("ext_badge_external", "EXTERNAL")}
              </span>
            </span>
          )}
          {showKeepersChip && (
            <span className={`${VAULT_CHIP_CLASS} max-w-full`}>
              <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--warning)]">
                {t("icon_visibility_off", "visibility_off")}
              </span>
              <span className="truncate">
                {t("lex_studio_keepers_only_short", "Keepers Only")}
              </span>
            </span>
          )}
          {showStaffTestingChip && (
            <span className={`${VAULT_CHIP_CLASS} max-w-full`}>
              <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--accent)]">
                {t("icon_science", "science")}
              </span>
              <span className="truncate">
                {t("launch_stage_staff_testing_short", "Pre-Launch Testing")}
              </span>
            </span>
          )}
        </div>
      )}

      {/* Bottom Footer Row: Schema / Hostname + Action Label */}
      <div className="pt-3 mt-auto border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2 min-w-0 relative z-10">
        <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-[var(--subtext)] opacity-70 truncate min-w-0">
          {isExtWs
            ? extHostname || ws.schema_id || ws.id
            : ws.schema_id || game?.schema_id || ws.id}
        </span>
        <div className="flex items-center gap-2.5 shrink-0">
          {isExtWs && onDisconnectExternal && (
            <button
              type="button"
              onClick={(e) => onDisconnectExternal(ws, e)}
              className="text-[10px] font-bold uppercase tracking-wider text-[var(--danger)] hover:underline cursor-pointer shrink-0"
            >
              {t("ext_disconnect_btn", "Disconnect")}
            </button>
          )}
          <span
            className={`text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 shrink-0 transition-colors ${
              isActive
                ? "text-[var(--accent)]"
                : "text-[var(--subtext)] opacity-75 group-hover:text-[var(--accent)] group-hover:opacity-100"
            }`}
          >
            <span>
              {isActive && view !== "landing"
                ? t("active", "Active")
                : isActive
                  ? t("workspace_btn_enter", "Enter Workspace")
                  : t("workspace_btn_switch", "Switch Workspace")}
            </span>
            <span className="material-symbols-outlined !text-[14px]">
              {isActive && view !== "landing"
                ? t("icon_check_circle", "check_circle")
                : t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceSidePanel({
  isOpen,
  onClose,
  initialTab,
  initialFilter,
}: {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: WorkspaceDirectoryTab;
  initialFilter?: WorkspaceFilterMode;
}) {
  const { t } = useLexicon();
  const {
    workspaces,
    isKeeper,
    activeWorkspaceId,
    view,
    setView,
    isLoading,
    pinnedIds,
    recentTimestamps,
    togglePin,
    selectWorkspace,
    handleDisconnectExternal,
    setupCards,
    externalCards,
  } = useWorkspaceDirectoryData(isOpen);

  const [activeTab, setActiveTab] = useState<WorkspaceDirectoryTab>(
    initialTab || (initialFilter === "external" ? "external" : "partner")
  );
  const [pinnedOnly, setPinnedOnly] = useState(initialFilter === "pinned");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<"recent" | "name">("recent");

  useEffect(() => {
    if (!isOpen) return;
    if (initialTab === "external" || initialFilter === "external") {
      setActiveTab("external");
    } else if (initialTab === "partner" || initialFilter) {
      setActiveTab("partner");
    }
    setPinnedOnly(initialFilter === "pinned");
  }, [isOpen, initialTab, initialFilter]);

  const filteredPartnerCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortWorkspacesList(
      setupCards.filter((c) => {
        if (pinnedOnly && !isWorkspacePinned(c, pinnedIds)) return false;
        if (!q) return true;
        return (
          (c.workspace.name || c.workspace.id).toLowerCase().includes(q) ||
          (c.game?.name || "").toLowerCase().includes(q) ||
          (c.workspace.schema_id || "").toLowerCase().includes(q)
        );
      }),
      {
        pinnedIds,
        recentTimestamps,
        workspaces,
        activeWorkspaceId,
        sortBy: sortMode,
        prioritizePinned: true,
      }
    );
  }, [setupCards, pinnedOnly, searchQuery, sortMode, pinnedIds, recentTimestamps, workspaces, activeWorkspaceId]);

  const filteredExternalCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortWorkspacesList(
      externalCards.filter((c) => {
        if (pinnedOnly && !isWorkspacePinned(c, pinnedIds)) return false;
        if (!q) return true;
        return (
          (c.workspace.name || c.workspace.id).toLowerCase().includes(q) ||
          getExternalHostname(c.workspace.supabase_url).toLowerCase().includes(q) ||
          (c.workspace.schema_id || "").toLowerCase().includes(q)
        );
      }),
      {
        pinnedIds,
        recentTimestamps,
        workspaces,
        activeWorkspaceId,
        sortBy: sortMode,
        prioritizePinned: true,
      }
    );
  }, [externalCards, pinnedOnly, searchQuery, sortMode, pinnedIds, recentTimestamps, workspaces, activeWorkspaceId]);

  const activeList = activeTab === "partner" ? filteredPartnerCards : filteredExternalCards;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("landing_workspaces", "Active Workspaces")}
      subtitle={t("workspace_select_subtitle", "Select Your Workspace")}
      icon={t("icon_view_quilt", "view_quilt")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] md:w-[680px]"
      backdropZ="z-[100000]"
      panelZ="z-[100001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_add_circle", "add_circle")}
            tooltip={t("ws_card_add_partner_title", "Add Partner Spoke")}
            onClick={() => {
              onClose();
              window.dispatchEvent(new CustomEvent("sanctuary-open-add-partner-panel"));
            }}
          />
          <PanelHeaderButton
            icon={t("icon_add_link", "add_link")}
            tooltip={t("ext_setup_panel_title", "Connect External Spoke")}
            onClick={() => {
              onClose();
              window.dispatchEvent(new CustomEvent("sanctuary-open-external-spoke-setup"));
            }}
          />
          <PanelHeaderButton
            icon={t("icon_public", "public")}
            tooltip={t("workspace_all", "Return to Hub")}
            onClick={() => {
              if (isDesktop()) {
                setView("landing");
              } else {
                window.location.href = "/";
              }
              onClose();
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-8 relative z-10 w-full">
        <SidePanelHeroCard
          icon={t("icon_view_quilt", "view_quilt")}
          overline={t("workspace_info_title", "Workspace Directory")}
          title={t("workspace_select_subtitle", "Select Your Workspace")}
          description={t(
            "workspace_info_desc",
            "Switch between active game environments, manage pinned workspaces, or return to the central Sanctuary hub."
          )}
          badge={`${setupCards.length + externalCards.length}`}
          variant="accent"
        />

        {/* Roomy 2-Column Filter Tiles (Zero Label Truncation) */}
        <SidePanelFilterBar className="grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_check_circle", "check_circle")}
            label={t("landing_partners_tab", "Partner Spokes")}
            value={setupCards.length}
            colorClass="text-[var(--accent)]"
            active={activeTab === "partner"}
            onClick={() => setActiveTab("partner")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_hub", "hub")}
            label={t("ext_badge_external", "External")}
            value={externalCards.length}
            colorClass="text-[var(--warning)]"
            active={activeTab === "external"}
            onClick={() => setActiveTab("external")}
          />
        </SidePanelFilterBar>

        {/* Search & Filter Bar */}
        <ActionPill
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          searchPlaceholder={t("workspace_search", "Search Workspaces...")}
          primaryPopover={{
            icon: t("icon_tune", "tune"),
            label: t("filters", "Filters"),
            content: (
              <div className="flex flex-col w-[460px] p-4 max-w-[calc(100vw-40px)] text-left">
                <div className="flex flex-col mb-5 w-full">
                  <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2 px-1 flex items-center gap-2">
                    {t("filter_status", "Filter Status")}
                    <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {[
                      { id: "all", label: t("filter_all", "All") },
                      { id: "pinned", label: t("pinned", "Pinned") },
                    ].map((opt) => {
                      const active = (opt.id === "pinned") === pinnedOnly;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPinnedOnly(opt.id === "pinned")}
                          className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
                            active ? "is-selected font-bold" : "font-semibold"
                          }`}
                        >
                          <span className="truncate flex items-center gap-2 min-w-0">
                            {opt.label}
                          </span>
                          {active && (
                            <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                              {t("icon_check", "check")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col w-full">
                  <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2 px-1 flex items-center gap-2">
                    {t("filters", "Filters")}
                    <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {[
                      {
                        id: "recent",
                        label: t("workspace_sort_recent", "Recently Loaded"),
                      },
                      {
                        id: "name",
                        label: t("sort_alphabetical", "Alphabetical"),
                      },
                    ].map((opt) => {
                      const active = sortMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSortMode(opt.id as "recent" | "name")}
                          className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
                            active ? "is-selected font-bold" : "font-semibold"
                          }`}
                        >
                          <span className="truncate flex items-center gap-2 min-w-0">
                            {opt.label}
                          </span>
                          {active && (
                            <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                              {t("icon_check", "check")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ),
          }}
        />

        {activeTab === "partner" && isLoading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("workspace_loading", "Loading Workspaces...")}
            className="py-12 animate-pulse"
          />
        ) : activeList.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <EmptyState
              icon={
                activeTab === "external"
                  ? t("icon_hub", "hub")
                  : t("icon_sports_esports", "sports_esports")
              }
              title={
                activeTab === "external"
                  ? t("ext_none_connected", "No external standalone communities connected.")
                  : pinnedOnly || searchQuery.trim()
                    ? t("no_matches", "No Matches Found")
                    : t("ws_no_active_setup_title", "No Active Partner Spokes")
              }
              subtitle={
                activeTab === "partner" && !pinnedOnly && !searchQuery.trim()
                  ? t(
                      "ws_no_active_setup_desc",
                      "Mount an inactive partner game workspace to configure its {vault} and {blueprints}."
                    )
                  : undefined
              }
              className="py-4"
            />
            {activeTab === "partner" ? (
              <ActionButton
                variant="glass"
                icon={t("icon_add_circle", "add_circle")}
                label={t("ws_card_add_partner_title", "Add Partner Spoke")}
                onClick={() => {
                  onClose();
                  window.dispatchEvent(new CustomEvent("sanctuary-open-add-partner-panel"));
                }}
              />
            ) : (
              <ActionButton
                variant="glass"
                icon={t("icon_add_link", "add_link")}
                label={t("ext_setup_panel_title", "Connect External Spoke")}
                onClick={() => {
                  onClose();
                  window.dispatchEvent(new CustomEvent("sanctuary-open-external-spoke-setup"));
                }}
              />
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
            {activeList.map((card, idx) => (
              <WorkspaceCardItem
                key={`ws-active-${card.workspace.id || card.workspace.schema_id}-${idx}`}
                card={card}
                activeWorkspaceId={activeWorkspaceId}
                workspaces={workspaces}
                view={view}
                isKeeper={isKeeper}
                pinnedIds={pinnedIds}
                onSelect={(ws) => selectWorkspace(ws, onClose)}
                onTogglePin={togglePin}
                onDisconnectExternal={
                  activeTab === "external" ? handleDisconnectExternal : undefined
                }
              />
            ))}
          </div>
        )}
      </div>
    </SidePanel>
  );
}

export function AddPartnerSpokeSidePanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const {
    workspaces,
    isKeeper,
    activeWorkspaceId,
    view,
    isLoading,
    pinnedIds,
    recentTimestamps,
    togglePin,
    selectWorkspace,
    unconfiguredCards,
  } = useWorkspaceDirectoryData(isOpen);

  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<"name" | "recent">("name");

  const filteredUnconfigured = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortWorkspacesList(
      unconfiguredCards.filter((c) => {
        if (!q) return true;
        return (
          (c.workspace.name || c.workspace.id).toLowerCase().includes(q) ||
          (c.game?.name || "").toLowerCase().includes(q) ||
          (c.workspace.schema_id || "").toLowerCase().includes(q)
        );
      }),
      {
        pinnedIds,
        recentTimestamps,
        workspaces,
        activeWorkspaceId,
        sortBy: sortMode,
        prioritizePinned: false,
      }
    );
  }, [unconfiguredCards, searchQuery, sortMode, pinnedIds, recentTimestamps, workspaces, activeWorkspaceId]);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("ws_card_add_partner_title", "Add Partner Spoke")}
      subtitle={t("workspace_section_inactive_unconfigured", "Inactive Workspaces (Not Yet Setup)")}
      icon={t("icon_add_circle", "add_circle")}
      iconColorClass="text-[var(--warning)]"
      widthClass="w-[90vw] md:w-[680px]"
      backdropZ="z-[100000]"
      panelZ="z-[100001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_view_quilt", "view_quilt")}
            tooltip={t("landing_workspaces", "Active Workspaces")}
            onClick={() => {
              onClose();
              window.dispatchEvent(
                new CustomEvent("sanctuary-open-workspace-panel", {
                  detail: { tab: "partner" },
                })
              );
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-8 relative z-10 w-full">
        <SidePanelHeroCard
          icon={t("icon_add_circle", "add_circle")}
          overline={t("landing_partners_tab", "Partner Spokes")}
          title={t("ws_card_add_partner_title", "Add Partner Spoke")}
          description={t(
            "ws_card_add_partner_desc",
            "Browse inactive partner game workspaces and mount a new instance to configure its {vault}."
          )}
          badge={`${unconfiguredCards.length}`}
          variant="warning"
        />

        <ActionPill
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          searchPlaceholder={t("workspace_search", "Search Workspaces...")}
          primaryPopover={{
            icon: t("icon_tune", "tune"),
            label: t("filters", "Filters"),
            content: (
              <div className="flex flex-col w-[360px] p-4 max-w-[calc(100vw-40px)] text-left">
                <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2 px-1 flex items-center gap-2">
                  {t("filters", "Filters")}
                  <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {[
                    { id: "name", label: t("sort_alphabetical", "Alphabetical") },
                    { id: "recent", label: t("workspace_sort_recent", "Recently Loaded") },
                  ].map((opt) => {
                    const active = sortMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSortMode(opt.id as "name" | "recent")}
                        className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
                          active ? "is-selected font-bold" : "font-semibold"
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {active && (
                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                            {t("icon_check", "check")}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ),
          }}
        />

        {isLoading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("workspace_loading", "Loading Workspaces...")}
            className="py-12 animate-pulse"
          />
        ) : filteredUnconfigured.length === 0 ? (
          <EmptyState
            icon={searchQuery.trim() ? t("icon_search", "search") : t("icon_check_circle", "check_circle")}
            title={
              searchQuery.trim()
                ? t("no_matches", "No Matches Found")
                : t("workspace_none_unconfigured", "All Partner Spokes Configured")
            }
            className="py-10"
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
            {filteredUnconfigured.map((card, idx) => (
              <WorkspaceCardItem
                key={`ws-add-${card.workspace.id || card.workspace.schema_id}-${idx}`}
                card={card}
                activeWorkspaceId={activeWorkspaceId}
                workspaces={workspaces}
                view={view}
                isKeeper={isKeeper}
                pinnedIds={pinnedIds}
                onSelect={(ws) => selectWorkspace(ws, onClose)}
                onTogglePin={togglePin}
                showPin={false}
              />
            ))}
          </div>
        )}
      </div>
    </SidePanel>
  );
}

export function ExternalSpokeSetupSidePanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((state) => state.pushStatus);
  const session = useStore((state) => state.session);
  const setActiveWorkspaceId = useStore((state) => state.setActiveWorkspaceId);
  const setIsConfigured = useStore((state) => state.setIsConfigured);
  const setView = useStore((state) => state.setView);

  const [bundleInput, setBundleInput] = useState("");
  const [provenanceConfirmed, setProvenanceConfirmed] = useState(false);
  const [enableSovereignLogin, setEnableSovereignLogin] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassphrase, setLoginPassphrase] = useState("");
  const [loginUsername, setLoginUsername] = useState("");
  const [relinkToken, setRelinkToken] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);

  const parsedPreview = parseExternalUplinkBundle(bundleInput);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg("");
  }, [isOpen]);

  const handleMountAndEnterExternal = async () => {
    setErrorMsg("");
    if (!parsedPreview) {
      setErrorMsg(
        t("ext_uplink_invalid_bundle", "Paste a valid SANCTUARY-UPLINK:// invite bundle first.")
      );
      return;
    }
    if (!provenanceConfirmed) {
      setErrorMsg(
        t(
          "ext_uplink_confirm_provenance_err",
          "Confirm external server provenance before connecting."
        )
      );
      return;
    }

    setIsConnecting(true);
    try {
      const created = upsertExternalWorkspaceFromBundle(bundleInput, {
        confirmProvenance: true,
      });
      if (!created) {
        throw new Error(
          t("ext_uplink_invalid_bundle", "Paste a valid SANCTUARY-UPLINK:// invite bundle first.")
        );
      }

      if (enableSovereignLogin && loginEmail.trim() && loginPassphrase) {
        let derivedRelinkToken = relinkToken.trim();
        if (!derivedRelinkToken && session?.user?.id) {
          try {
            derivedRelinkToken = await buildSpokeRelinkToken(session.user.id, {
              spokeScope: created.supabase_url || created.id,
            });
          } catch {}
        }
        await authenticateWithExternalSpoke({
          extWs: created,
          email: loginEmail.trim(),
          passphrase: loginPassphrase,
          username: loginUsername.trim() || undefined,
          hubUserId: session?.user?.id,
          explicitRelinkToken: derivedRelinkToken || undefined,
        });
      }

      await syncGameDatabases();
      recordWorkspaceLoaded(created);
      localStorage.setItem("sanctuary_last_active_workspace", created.id);

      let isExtConfigured = !isDesktop();
      if (isDesktop()) {
        try {
          const globalConfig: any = await invoke("get_global_config");
          const list = Array.isArray(globalConfig.workspaces) ? globalConfig.workspaces : [];
          let existing = list.find(
            (w: any) =>
              String(w?.id || "").trim().toLowerCase() === created.id.toLowerCase()
          );
          if (!existing) {
            const masterVault = globalConfig.vault_path || "";
            const sep = masterVault.includes("/") ? "/" : "\\";
            existing = {
              id: created.id,
              name: created.name || created.schema_id,
              schema_id: created.schema_id,
              live_path: "",
              mods_path: "",
              vault_path: masterVault ? `${masterVault}${sep}${created.id}` : "",
              master_vault_path: masterVault || "",
              supabase_url: created.supabase_url,
              supabase_anon_key: created.supabase_anon_key,
              is_external_spoke: true,
            };
            list.push(existing);
          }
          globalConfig.workspaces = list;
          globalConfig.active_workspace_id = created.id;
          await invoke("save_coordinates", { config: globalConfig });
          isExtConfigured = isWorkspaceRecordConfigured(existing, globalConfig.vault_path);
        } catch {}
      }

      useStore.getState().hydrateWorkspaceState(created.id);
      setActiveWorkspaceId(created.id);
      if (created.schema_id && !isPlaceholderWorkspaceKey(created.schema_id)) {
        syncMasterSchemas(created.schema_id).catch(console.warn);
      }

      pushStatus(
        t("ext_uplink_connected_toast", "External standalone community connected!"),
        "success"
      );

      if (isExtConfigured) {
        useStore.getState().setPendingWorkspaceSetupId(null);
        setIsConfigured(true);
        setView("dashboard");
      } else {
        useStore.getState().setPendingWorkspaceSetupId(created.id);
        setIsConfigured(false);
        setView("dashboard");
      }

      setBundleInput("");
      setProvenanceConfirmed(false);
      setLoginPassphrase("");
      onClose();
      if (isDesktop()) {
        setTimeout(() => window.location.reload(), 40);
      } else {
        setTimeout(() => (window.location.href = "/" + created.id), 40);
      }
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          t("ext_connect_failed", "Failed to link external community workspace.")
      );
    } finally {
      setIsConnecting(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("ext_setup_panel_title", "Connect External Spoke")}
      subtitle={t("ext_setup_panel_subtitle", "Standalone & Airgapped Community Setup")}
      icon={t("icon_add_link", "add_link")}
      iconColorClass="text-[var(--warning)]"
      widthClass="w-[90vw] md:w-[620px]"
      backdropZ="z-[100000]"
      panelZ="z-[100001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_hub", "hub")}
            tooltip={t("ext_show_all_title", "Show All External")}
            onClick={() => {
              onClose();
              window.dispatchEvent(
                new CustomEvent("sanctuary-open-workspace-panel", {
                  detail: { tab: "external" },
                })
              );
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-8 relative z-10 w-full">
        <SidePanelHeroCard
          icon={t("icon_add_link", "add_link")}
          overline={t("workspace_section_external", "External & Standalone Communities")}
          title={t("ext_setup_panel_title", "Connect External Spoke")}
          description={t(
            "ext_connect_desc",
            "Paste a SANCTUARY-UPLINK:// invite bundle from an independent or severed standalone community. Sanctuary OS runs in airgapped standalone mode with isolated auth when visiting external servers."
          )}
          badge={t("ext_badge_external", "EXTERNAL")}
          variant="warning"
        />

        <UniversalGroup
          title={t("ext_uplink_bundle_group", "SANCTUARY-UPLINK:// Invite Bundle")}
          icon={t("icon_hub", "hub")}
        >
          <div className="flex flex-col gap-3 w-full">
            <input
              type="text"
              value={bundleInput}
              onChange={(e) => {
                setBundleInput(e.target.value);
                setErrorMsg("");
              }}
              placeholder={t("ext_bundle_placeholder", "SANCTUARY-UPLINK://...")}
              className="w-full glass-surface rounded-xl px-4 py-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--warning)]"
            />

            {parsedPreview && (
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-xs font-black text-[var(--text)] truncate">
                    {parsedPreview.name}
                  </span>
                  <span className="text-[11px] font-mono text-[var(--subtext)] truncate">
                    {getExternalHostname(parsedPreview.supabase_url)}
                  </span>
                </div>
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-rounded !text-[12px] text-[var(--warning)]">
                    {t("icon_public_off", "public_off")}
                  </span>
                  <span className="text-[var(--warning)]">{parsedPreview.schema_id}</span>
                </span>
              </div>
            )}

            <label className="flex items-start gap-2.5 cursor-pointer text-xs text-[var(--subtext)] select-none pt-0.5">
              <GlassCheckbox
                checked={provenanceConfirmed}
                onChange={setProvenanceConfirmed}
                variant="warning"
                size="sm"
                className="mt-0.5"
                ariaLabel={t(
                  "ext_provenance_confirm_label",
                  "I acknowledge this server is external and unverified by Keepers Core, and operates under its own standalone community rules."
                )}
              />
              <span>
                {t(
                  "ext_provenance_confirm_label",
                  "I acknowledge this server is external and unverified by Keepers Core, and operates under its own standalone community rules."
                )}
              </span>
            </label>
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("ext_sovereign_auth_optional", "Zero-PII Sovereign Login (Optional)")}
          icon={t("icon_passkey", "passkey")}
          headerAction={
            <label className="flex items-center gap-2 cursor-pointer text-[11px] font-bold text-[var(--subtext)]">
              <GlassCheckbox
                checked={enableSovereignLogin}
                onChange={setEnableSovereignLogin}
                variant="accent"
                size="sm"
              />
              <span>{t("enabled", "Enabled")}</span>
            </label>
          }
        >
          <div className="flex flex-col gap-3 w-full">
            <p className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed m-0">
              {t(
                "ext_sovereign_auth_hint",
                "Optional: sign in or create an origin-isolated identity on the external server right now using client-side HKDF-SHA-384 key derivation, or skip to connect anonymously."
              )}
            </p>
            {enableSovereignLogin && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <input
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder={t("email_placeholder", "Email (blinded locally)")}
                  className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="password"
                  value={loginPassphrase}
                  onChange={(e) => setLoginPassphrase(e.target.value)}
                  placeholder={t("password_placeholder", "Passphrase")}
                  className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="text"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  placeholder={t("username_optional_placeholder", "Display Handle (Optional)")}
                  className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="text"
                  value={relinkToken}
                  onChange={(e) => setRelinkToken(e.target.value)}
                  placeholder={t("relink_token_optional_ph", "Spoke Relink Token SRK1... (Optional)")}
                  className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            )}
          </div>
        </UniversalGroup>

        {errorMsg && (
          <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] text-xs font-bold text-[var(--danger)]">
            {errorMsg}
          </div>
        )}

        <ActionButton
          variant="accent"
          icon={t("icon_link", "link")}
          onClick={handleMountAndEnterExternal}
          disabled={isConnecting || !parsedPreview || !provenanceConfirmed}
          className="w-full justify-center !py-3"
        >
          {isConnecting
            ? t("loading", "Loading...")
            : t("ext_confirm_connect_btn", "Connect External Community")}
        </ActionButton>
      </div>
    </SidePanel>
  );
}
