import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useDeferredValue,
} from "react";
import { useLexicon } from "../LexiconContext";
import { useTheme, DEFAULT_CORE_THEMES } from "../ThemeContext";
import { useStore } from "../store";
import {
  SidePanel,
  SidePanelHeroCard,
  SidePanelFilterBar,
  DashboardStatTile,
  UniversalGroup,
  CustomDropdown,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionPill,
  ActionButton,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { ChameleonEditorPanel } from "./ChameleonEditorPanel";
import {
  ThemeCard,
  DynamicThemePreviewBanner,
} from "../chameleon-components/ThemeCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import {
  getLuminance,
  exportThemeWithAssets,
  importThemeWithAssets,
} from "../chameleon-components/ChameleonShared";
import { useAppearanceSpaces } from "../hooks/useAppearanceSpaces";

export type ChameleonPanelView = "vault" | "workspaces";

export default function ChameleonSidePanel({
  config,
  isOpen,
  onClose,
  initialView = "vault",
}: {
  config?: any;
  isOpen: boolean;
  onClose: () => void;
  initialView?: ChameleonPanelView;
}) {
  const { t } = useLexicon();
  const {
    activeThemeId,
    setActiveThemeId,
    CORE_THEMES,
    customThemes,
    devThemes,
    gameThemes,
    renameTheme,
    createNewTheme,
    importTheme,
    updateActiveTheme,
    deleteTheme,
    useGlobalTheme,
    setUseGlobalTheme,
    globalThemeId,
    setGlobalThemeId,
    setWorkspaceThemeId,
    startThemePreview,
    stopThemePreview,
  } = useTheme();
  const setView = useStore((state) => state.setView);
  const setMarketTab = useStore((state) => state.setMarketTab);
  const pushStatus = useStore((state) => state.pushStatus);
  const osRole = useStore((state) => state.osRole);
  const isKeeper = osRole === "keeper";

  const {
    spaceRows,
    getThemeIdsForTarget,
    getAssignedThemeForSpace,
  } = useAppearanceSpaces(isOpen);

  const [panelView, setPanelView] = useState<ChameleonPanelView>(initialView);

  // Overlapping Picker Drawer State (keeps underlying Active Workspaces panel open in place)
  const [pickerTargetKey, setPickerTargetKey] = useState<string | null>(null);
  const [pendingThemeId, setPendingThemeId] = useState<string>("");
  const [pickerSearch, setPickerSearch] = useState("");
  const deferredPickerSearch = useDeferredValue(pickerSearch);
  const [pickerCommunity, setPickerCommunity] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPanelView(initialView);
      setPickerTargetKey(null);
      setThemeSearch("");
      setPickerSearch("");
    } else {
      stopThemePreview?.();
    }
  }, [isOpen, initialView, stopThemePreview]);

  useEffect(() => {
    return () => {
      stopThemePreview?.();
    };
  }, [stopThemePreview]);

  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | false>(false);
  const [newThemeName, setNewThemeName] = useState("");

  const [themeSearch, setThemeSearch] = useState("");
  const deferredThemeSearch = useDeferredValue(themeSearch);
  const [selectedCommunity, setSelectedCommunity] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);

  const [favoriteThemes, setFavoriteThemes] = useState<string[]>(() =>
    JSON.parse(
      localStorage.getItem("sanctuary_favorite_themes") ||
        '["architect", "aurora", "radiant"]'
    )
  );

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [hasOpenedEditor, setHasOpenedEditor] = useState(false);

  const openThemeForge = useCallback(() => {
    setHasOpenedEditor(true);
    setIsEditorOpen(true);
  }, []);

  const toggleFavoriteTheme = useCallback((id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFavoriteThemes((prev) => {
      const updated = prev.includes(id)
        ? prev.filter((c: string) => c !== id)
        : [...prev, id];
      localStorage.setItem("sanctuary_favorite_themes", JSON.stringify(updated));
      return updated;
    });
  }, []);

  const handleExportTheme = useCallback(
    async (e: React.MouseEvent, themeObj: any) => {
      e.stopPropagation();
      await exportThemeWithAssets(themeObj, {
        vaultPath: config?.vault_path,
        t,
        pushStatus: useStore.getState().pushStatus,
      });
    },
    [config?.vault_path, t]
  );

  const handleImportTheme = useCallback(async () => {
    const res = await importThemeWithAssets({
      t,
      pushStatus: useStore.getState().pushStatus,
    });
    if (res?.theme) {
      importTheme(res.theme);
    } else if (res?.imageOnlyDataUrl) {
      updateActiveTheme({ bgImage: res.imageOnlyDataUrl });
    }
  }, [t, importTheme, updateActiveTheme]);

  const getThemeBadge = useCallback(
    (id: string, data: any) => {
      if (data?.badgeKey) return t(data.badgeKey, "Community");
      if (data?.badge) return data.badge;
      if (CORE_THEMES?.[id]) return t("badge_sanctuary", "Sanctuary");
      return t("badge_custom", "Custom");
    },
    [CORE_THEMES, t]
  );

  const getThemeMode = useCallback(
    (data: any) => {
      return getLuminance(data?.bg || "#060b14") < 0.5
        ? t("mode_dark", "Dark")
        : t("mode_light", "Light");
    },
    [t]
  );

  const handleEditClick = useCallback(
    (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      setActiveThemeId(id);
      setHasOpenedEditor(true);
      setIsEditorOpen(true);
    },
    [setActiveThemeId]
  );

  const allThemes: Record<string, any> = useMemo(
    () => ({
      ...CORE_THEMES,
      ...(gameThemes || {}),
      ...(isKeeper ? devThemes || {} : {}),
      ...customThemes,
    }),
    [CORE_THEMES, gameThemes, isKeeper, devThemes, customThemes]
  );

  const allThemeIds = useMemo(
    () =>
      Object.keys(allThemes).filter(
        (id) => !String(allThemes[id]?.name || "").toLowerCase().includes("performance")
      ),
    [allThemes]
  );

  const uniqueCommunities = useMemo(
    () =>
      Array.from(
        new Set(allThemeIds.map((id) => getThemeBadge(id, allThemes[id])))
      ),
    [allThemeIds, allThemes, getThemeBadge]
  );
  const uniqueModes = useMemo(
    () => [t("mode_dark", "Dark"), t("mode_light", "Light")],
    [t]
  );

  const matchesVaultThemeFilters = useCallback(
    (id: string) => {
      const themeData = allThemes[id];
      if (!themeData) return false;
      if (String(themeData.name || "").toLowerCase().includes("performance")) return false;
      if (selectedCommunity && getThemeBadge(id, themeData) !== selectedCommunity) {
        return false;
      }
      if (selectedMode && getThemeMode(themeData) !== selectedMode) return false;
      if (deferredThemeSearch.trim()) {
        const q = deferredThemeSearch.toLowerCase().trim();
        const nameMatch = String(themeData.name || "").toLowerCase().includes(q);
        const idMatch = id.toLowerCase().includes(q);
        if (!nameMatch && !idMatch) return false;
      }
      return true;
    },
    [allThemes, selectedCommunity, selectedMode, deferredThemeSearch, getThemeBadge, getThemeMode]
  );

  const matchesPickerThemeFilters = useCallback(
    (id: string) => {
      const themeData = allThemes[id];
      if (!themeData) return false;
      if (String(themeData.name || "").toLowerCase().includes("performance")) return false;
      if (pickerCommunity && getThemeBadge(id, themeData) !== pickerCommunity) {
        return false;
      }
      if (pickerMode && getThemeMode(themeData) !== pickerMode) return false;
      if (deferredPickerSearch.trim()) {
        const q = deferredPickerSearch.toLowerCase().trim();
        const nameMatch = String(themeData.name || "").toLowerCase().includes(q);
        const idMatch = id.toLowerCase().includes(q);
        if (!nameMatch && !idMatch) return false;
      }
      return true;
    },
    [allThemes, pickerCommunity, pickerMode, deferredPickerSearch, getThemeBadge, getThemeMode]
  );

  const handleDraftSelectTheme = useCallback(
    (pickedId: string) => {
      setPendingThemeId(pickedId);
      const pickedData = allThemes[pickedId];
      if (pickedData && typeof startThemePreview === "function") {
        startThemePreview(pickedId, pickedData.name || pickedId, pickedData);
      }
    },
    [allThemes, startThemePreview]
  );

  useEffect(() => {
    if (!isOpen) return;
    const tmr = window.setTimeout(() => {
      (window as any).__sanctuaryPrewarmThemeWallpapers?.(
        Object.values(allThemes)
      );
    }, 450);
    return () => window.clearTimeout(tmr);
  }, [isOpen, allThemes]);

  const renderVaultThemeCard = (id: string) => {
    const data = allThemes[id];
    if (!data) return null;
    const isFav = favoriteThemes.includes(id);

    return (
      <ThemeCard
        key={id}
        id={id}
        data={data}
        isDev={false}
        isFav={isFav}
        isSelected={id === activeThemeId}
        setActiveThemeId={setActiveThemeId}
        CORE_THEMES={CORE_THEMES}
        handleOpenThemeEditor={handleEditClick}
        toggleFavoriteTheme={toggleFavoriteTheme}
        handleExportTheme={handleExportTheme}
        setNewThemeName={setNewThemeName}
        setEditingThemeId={setEditingThemeId}
        editingThemeId={editingThemeId === id ? editingThemeId : null}
        newThemeName={editingThemeId === id ? newThemeName : ""}
        renameTheme={renameTheme}
        confirmDelete={confirmDelete === id ? confirmDelete : false}
        setConfirmDelete={setConfirmDelete}
        deleteTheme={deleteTheme}
      />
    );
  };

  const renderPickerThemeCard = (id: string, selectedId: string) => {
    const data = allThemes[id];
    if (!data) return null;
    const isFav = favoriteThemes.includes(id);

    return (
      <ThemeCard
        key={id}
        id={id}
        data={data}
        isDev={false}
        isFav={isFav}
        isSelected={id === selectedId}
        setActiveThemeId={handleDraftSelectTheme}
        CORE_THEMES={CORE_THEMES}
        toggleFavoriteTheme={toggleFavoriteTheme}
      />
    );
  };

  const filteredFavoriteIds = useMemo(
    () => favoriteThemes.filter(matchesVaultThemeFilters),
    [favoriteThemes, matchesVaultThemeFilters]
  );
  const filteredVaultIds = useMemo(
    () =>
      allThemeIds
        .filter((id) => !favoriteThemes.includes(id))
        .filter(matchesVaultThemeFilters),
    [allThemeIds, favoriteThemes, matchesVaultThemeFilters]
  );

  const activeThemeObj =
    allThemes[activeThemeId] || CORE_THEMES?.architect || DEFAULT_CORE_THEMES.architect;

  const resolvedGlobalId = globalThemeId || activeThemeId || "architect";
  const globalThemeObj =
    allThemes[resolvedGlobalId] || CORE_THEMES?.architect || DEFAULT_CORE_THEMES.architect;

  const openWorkspacePicker = useCallback(
    (targetKey: string) => {
      const currentSavedId =
        targetKey === "__global__"
          ? resolvedGlobalId
          : getAssignedThemeForSpace(targetKey).storedId;
      setPendingThemeId(currentSavedId);
      setPickerSearch("");
      setPickerCommunity(null);
      setPickerMode(null);
      setPickerTargetKey(targetKey);
    },
    [resolvedGlobalId, getAssignedThemeForSpace]
  );

  const closeWorkspacePicker = useCallback(() => {
    stopThemePreview?.();
    setPickerTargetKey(null);
  }, [stopThemePreview]);

  const targetSpaceRow = useMemo(
    () =>
      pickerTargetKey && pickerTargetKey !== "__global__"
        ? spaceRows.find(
            (s) => s.wsKey.toLowerCase() === pickerTargetKey.toLowerCase()
          ) || null
        : null,
    [pickerTargetKey, spaceRows]
  );

  const isGlobalPickerTarget = pickerTargetKey === "__global__";
  const effectivePickerTargetKey = isGlobalPickerTarget
    ? "__global__"
    : targetSpaceRow?.wsKey || "default_workspace";

  const currentSavedForPicker = pickerTargetKey
    ? isGlobalPickerTarget
      ? resolvedGlobalId
      : getAssignedThemeForSpace(effectivePickerTargetKey).storedId
    : resolvedGlobalId;

  const effectivePendingThemeId = pendingThemeId || currentSavedForPicker;
  const pendingThemeObj =
    allThemes[effectivePendingThemeId] ||
    CORE_THEMES?.architect ||
    DEFAULT_CORE_THEMES.architect;

  const handleSaveWorkspacePicker = useCallback(() => {
    if (!pickerTargetKey) return;
    const chosenId = effectivePendingThemeId;
    const chosenName = allThemes[chosenId]?.name || chosenId;
    stopThemePreview?.();

    if (pickerTargetKey === "__global__") {
      setGlobalThemeId(chosenId);
      if (!useGlobalTheme) {
        setUseGlobalTheme(true);
      }
      pushStatus?.(
        t(
          "appearance_toast_global_chameleon_set",
          "Locked {0} across all workspaces."
        ).replace("{0}", String(chosenName)),
        "success"
      );
    } else if (targetSpaceRow) {
      setWorkspaceThemeId(targetSpaceRow.wsKey, chosenId);
      if (useGlobalTheme) {
        setUseGlobalTheme(false);
      }
      pushStatus?.(
        t("appearance_toast_ws_chameleon_set", "Assigned {0} to {1}.")
          .replace("{0}", String(chosenName))
          .replace("{1}", String(targetSpaceRow.name)),
        "success"
      );
    }
    setPickerTargetKey(null);
  }, [
    pickerTargetKey,
    effectivePendingThemeId,
    allThemes,
    stopThemePreview,
    setGlobalThemeId,
    useGlobalTheme,
    setUseGlobalTheme,
    pushStatus,
    t,
    targetSpaceRow,
    setWorkspaceThemeId,
  ]);

  const pickerAllowedIds = useMemo(() => {
    if (!pickerTargetKey) return [];
    return getThemeIdsForTarget(effectivePickerTargetKey).filter(
      matchesPickerThemeFilters
    );
  }, [
    pickerTargetKey,
    effectivePickerTargetKey,
    getThemeIdsForTarget,
    matchesPickerThemeFilters,
  ]);

  const pickerFavIds = useMemo(
    () => pickerAllowedIds.filter((id) => favoriteThemes.includes(id)),
    [pickerAllowedIds, favoriteThemes]
  );
  const pickerOtherIds = useMemo(
    () => pickerAllowedIds.filter((id) => !favoriteThemes.includes(id)),
    [pickerAllowedIds, favoriteThemes]
  );

  const renderFilterBar = (
    query: string,
    setQuery: (v: string) => void,
    comm: string | null,
    setComm: (v: string | null) => void,
    mode: string | null,
    setMode: (v: string | null) => void
  ) => (
    <ActionPill
      searchQuery={query}
      setSearchQuery={setQuery}
      searchPlaceholder={t("ui_search_chameleons", "Search {Chameleons}...")}
      primaryPopover={{
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        isActive: Boolean(comm || mode),
        content: (
          <div className="flex flex-col gap-3 w-[260px] p-2">
            <div className="w-full h-10">
              <CustomDropdown
                className="h-full w-full text-xs"
                value={comm}
                options={[
                  { id: null, label: t("filter_all", "All") },
                  ...uniqueCommunities.map((community) => ({
                    id: community,
                    label:
                      typeof community === "string"
                        ? community.toUpperCase()
                        : community,
                  })),
                ]}
                onChange={(val: any) => setComm(val?.[0] ?? null)}
                placeholder={t("filter_all", "All")}
              />
            </div>

            <div className="w-full h-10">
              <CustomDropdown
                className="h-full w-full text-xs"
                value={mode}
                options={[
                  { id: null, label: t("filter_all", "All") },
                  ...uniqueModes.map((m) => ({
                    id: m,
                    label: typeof m === "string" ? m.toUpperCase() : m,
                  })),
                ]}
                onChange={(val: any) => setMode(val?.[0] ?? null)}
                placeholder={t("filter_all", "All")}
              />
            </div>
          </div>
        ),
      }}
    />
  );

  const renderSwatches = (themeObj: any) => {
    const dots = [
      themeObj?.bg && themeObj.bg !== "transparent" ? themeObj.bg : "#060b14",
      themeObj?.sidebar || "#050914",
      themeObj?.accent || "#38bdf8",
      themeObj?.text || "#f8fafc",
      themeObj?.success || "#10b981",
    ];
    return (
      <div className="flex items-center gap-1">
        {dots.map((hex, idx) => (
          <span
            key={idx}
            className="w-2.5 h-2.5 rounded-full border border-white/30 shadow-xs"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
    );
  };

  const renderWorkspacesOverview = () => (
    <>
      <SidePanelHeroCard
        icon={
          useGlobalTheme
            ? t("icon_public", "public")
            : t("icon_workspaces", "workspaces")
        }
        overline={t(
          "settings_chameleon_assignment_title",
          "Workspace {Chameleon} Assignment"
        )}
        title={
          useGlobalTheme
            ? `${t("scope_global", "Global Scope")} • ${globalThemeObj?.name || resolvedGlobalId}`
            : t("appearance_per_workspace_chameleons_title", "Independent Workspace {Chameleons}")
        }
        description={
          useGlobalTheme
            ? t(
                "appearance_global_chameleon_hero_desc",
                "One master {Chameleon} is currently locked across Keepers Core and every game workspace. Toggle off Global Lock below to use per-workspace cards."
              )
            : t(
                "appearance_ws_chameleon_hero_desc",
                "Click any workspace card below to pick its {Chameleon} visually without loading into that space, or lock one master {Chameleon} everywhere."
              )
        }
        badge={
          useGlobalTheme
            ? t("scope_global", "Global Scope")
            : `${spaceRows.length} ${t("appearance_spaces_count_label", "Spaces")}`
        }
        badgeIcon={
          useGlobalTheme
            ? t("icon_lock", "lock")
            : t("icon_view_quilt", "view_quilt")
        }
        variant="accent"
      />

      {/* MASTER GLOBAL OVERRIDE CARD */}
      <UniversalGroup
        title={t("settings_global_chameleon_label", "Global {Chameleon}")}
        icon={t("icon_public", "public")}
        headerAction={
          <button
            type="button"
            onClick={() => setUseGlobalTheme(!useGlobalTheme)}
            className="flex items-center gap-2.5 px-3 py-1.5 my-1.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] cursor-pointer transition-all"
          >
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)]">
              {t("appearance_lock_all_spaces", "Lock All Spaces")}
            </span>
            <div className={`sa-glass-toggle ${useGlobalTheme ? "is-on" : ""}`}>
              <div className="sa-glass-toggle-thumb" />
            </div>
          </button>
        }
      >
        <UniversalCard
          layout="vertical"
          isActive={useGlobalTheme}
          onClick={() => openWorkspacePicker("__global__")}
          title={
            <span className={useGlobalTheme ? "text-[var(--accent)]" : ""}>
              {globalThemeObj?.name || resolvedGlobalId}
            </span>
          }
          subtitle={
            useGlobalTheme
              ? t(
                  "appearance_global_chameleon_card_on",
                  "Locked across Keepers Core and all game workspaces. Click to choose a different global {Chameleon}."
                )
              : t(
                  "appearance_global_chameleon_card_off",
                  "Global lock is off—each workspace below uses its own {Chameleon}. Click to choose and lock a global {Chameleon}."
                )
          }
          customIcon={
            <DynamicThemePreviewBanner data={globalThemeObj} heightClass="h-full" />
          }
          imageOverlay={
            <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
              <span className={VAULT_CHIP_CLASS}>
                <span
                  className={`material-symbols-outlined !text-[12px] ${
                    useGlobalTheme ? "text-[var(--accent)]" : "text-[var(--subtext)]"
                  }`}
                >
                  {useGlobalTheme
                    ? t("icon_lock", "lock")
                    : t("icon_lock_open", "lock_open")}
                </span>
                <span>
                  {useGlobalTheme
                    ? t("appearance_locked_everywhere", "Locked Everywhere")
                    : t("appearance_per_space_mode_chip", "Per-Workspace Active")}
                </span>
              </span>

              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_palette", "palette")}
                </span>
                <span>{t("appearance_choose_pack", "Choose {Chameleon}")}</span>
              </span>
            </div>
          }
          badges={
            <>
              <div className={VAULT_CHIP_CLASS}>{renderSwatches(globalThemeObj)}</div>
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {getLuminance(globalThemeObj?.bg || "#060b14") < 0.5
                    ? t("icon_dark_mode", "dark_mode")
                    : t("icon_light_mode", "light_mode")}
                </span>
                <span>{getThemeMode(globalThemeObj)}</span>
              </div>
            </>
          }
        />
      </UniversalGroup>

      {/* VISUAL WORKSPACE CARDS GRID */}
      <UniversalGroup
        title={t("landing_workspaces", "Active Workspaces")}
        icon={t("icon_workspaces", "workspaces")}
        count={spaceRows.length}
        headerAction={
          useGlobalTheme ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                variant="accent"
                icon={t("icon_lock_open", "lock_open")}
                tooltip={t("appearance_use_per_workspace_btn", "Use Per-Workspace")}
                onClick={() => setUseGlobalTheme(false)}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
          {spaceRows.map((space) => {
            const assigned = getAssignedThemeForSpace(space.wsKey);
            const displayTheme = assigned.storedData;
            const displayName = displayTheme?.name || assigned.storedId;
            const modeLabel = getThemeMode(displayTheme);

            return (
              <UniversalCard
                key={space.wsKey}
                layout="vertical"
                isActive={!useGlobalTheme && space.isActiveNow}
                isGhosted={useGlobalTheme}
                onClick={() => openWorkspacePicker(space.wsKey)}
                title={
                  <span
                    className={
                      !useGlobalTheme && space.isActiveNow ? "text-[var(--accent)]" : ""
                    }
                  >
                    {space.name}
                  </span>
                }
                subtitle={
                  useGlobalTheme
                    ? `${t("appearance_overridden_by_global", "Global Override")} (${globalThemeObj?.name || resolvedGlobalId}) • ${displayName}`
                    : `${displayName} • ${modeLabel}`
                }
                customIcon={
                  <DynamicThemePreviewBanner data={displayTheme} heightClass="h-full" />
                }
                imageOverlay={
                  <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
                    <span className={VAULT_CHIP_CLASS}>
                      {space.iconUrl ? (
                        <img
                          src={space.iconUrl}
                          alt=""
                          className="w-3.5 h-3.5 object-contain shrink-0"
                        />
                      ) : (
                        <span
                          className={`material-symbols-outlined !text-[12px] ${
                            space.isActiveNow
                              ? "text-[var(--success)]"
                              : "text-[var(--accent)]"
                          }`}
                        >
                          {space.isHub
                            ? t("icon_shield", "shield")
                            : space.isExternal
                              ? t("icon_hub", "hub")
                              : t("icon_sports_esports", "sports_esports")}
                        </span>
                      )}
                      <span className="truncate max-w-[120px]">
                        {space.isActiveNow
                          ? t("active", "Active")
                          : space.isHub
                            ? t("audit_scope_core", "Core OS")
                            : t("tab_workspace", "Workspace")}
                      </span>
                    </span>

                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_palette", "palette")}
                      </span>
                      <span className="truncate max-w-[115px]">{displayName}</span>
                    </span>
                  </div>
                }
                badges={
                  <>
                    <div className={VAULT_CHIP_CLASS}>{renderSwatches(displayTheme)}</div>
                    <div className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                        {getLuminance(displayTheme?.bg || "#060b14") < 0.5
                          ? t("icon_dark_mode", "dark_mode")
                          : t("icon_light_mode", "light_mode")}
                      </span>
                      <span>{modeLabel}</span>
                    </div>
                  </>
                }
                footer={
                  <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest">
                    <span className="font-mono text-[var(--subtext)] opacity-75 truncate">
                      {space.isHub ? "core" : space.schemaKey}
                    </span>
                    <span className="text-[var(--subtext)] group-hover/card:text-[var(--accent)] flex items-center gap-1 shrink-0 transition-colors">
                      <span>{t("appearance_change_chameleon_cta", "Assign {Chameleon}")}</span>
                      <span className="material-symbols-outlined !text-[13px]">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  </div>
                }
              />
            );
          })}
        </div>
      </UniversalGroup>
    </>
  );

  const handleCloseParentPanel = useCallback(() => {
    stopThemePreview?.();
    setPickerTargetKey(null);
    onClose();
  }, [stopThemePreview, onClose]);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={handleCloseParentPanel}
      title={t("chameleon_title", "{Chameleon} {Vault}")}
      subtitle={t(
        "chameleon_desc",
        "Customize the visual theme, Liquid Glass optics, and color palette."
      )}
      icon={t("icon_palette", "palette")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-full md:w-[840px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_tune", "tune")}
            tooltip={t("btn_open_theme_forge", "Open Theme Forge")}
            variant="accent"
            onClick={openThemeForge}
          />
          <PanelHeaderButton
            icon={t("icon_explore", "explore")}
            tooltip={t("tab_nexus", "{Nexus}")}
            onClick={() => {
              setMarketTab("CHAMELEONS");
              setView("nexus");
              onClose();
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelFilterBar className="grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_palette", "palette")}
            label={t("chameleon_title", "{Chameleon} {Vault}")}
            value={allThemeIds.length}
            colorClass="text-[var(--accent)]"
            active={panelView === "vault"}
            onClick={() => setPanelView("vault")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={
              useGlobalTheme
                ? t("icon_public", "public")
                : t("icon_workspaces", "workspaces")
            }
            label={t("landing_workspaces", "Active Workspaces")}
            value={
              useGlobalTheme ? t("global", "Global") : spaceRows.length
            }
            colorClass="text-[var(--accent)]"
            active={panelView === "workspaces"}
            onClick={() => setPanelView("workspaces")}
          />
        </SidePanelFilterBar>

        {panelView === "workspaces" ? (
          renderWorkspacesOverview()
        ) : (
          <>
            <SidePanelHeroCard
              icon={t("icon_palette", "palette")}
              overline={t("chameleon_title", "{Chameleon} {Vault}")}
              title={activeThemeObj?.name || activeThemeId}
              description={t(
                "chameleon_desc",
                "Customize the visual theme, Liquid Glass optics, and color palette."
              )}
              badge={
                activeThemeObj
                  ? getThemeMode(activeThemeObj)
                  : t("mode_dark", "Dark")
              }
              badgeIcon={t("icon_auto_awesome", "auto_awesome")}
              variant="accent"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <div className="flex items-center gap-1.5">
                  {[
                    activeThemeObj?.bg || "#000000",
                    activeThemeObj?.sidebar || "#050914",
                    activeThemeObj?.accent || "#38bdf8",
                    activeThemeObj?.text || "#f8fafc",
                    activeThemeObj?.success || "#10b981",
                  ].map((hex, idx) => (
                    <span
                      key={idx}
                      className="w-3.5 h-3.5 rounded-full border border-white/30 shadow-xs"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_tune", "tune")}
                    label={t("btn_open_theme_forge", "Open Theme Forge")}
                    onClick={openThemeForge}
                  />
                </div>
              </div>
            </SidePanelHeroCard>

            {renderFilterBar(
              themeSearch,
              setThemeSearch,
              selectedCommunity,
              setSelectedCommunity,
              selectedMode,
              setSelectedMode
            )}

            {filteredFavoriteIds.length > 0 && (
              <UniversalGroup
                title={t("installed_themes", "Installed {Chameleons}")}
                icon={t("icon_keep", "keep")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {filteredFavoriteIds.map(renderVaultThemeCard)}
                </div>
              </UniversalGroup>
            )}

            <UniversalGroup
              title={t("tab_vault", "{Vault}")}
              icon={t("icon_grid_view", "grid_view")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {!themeSearch.trim() && !selectedCommunity && !selectedMode && (
                  <LiquidGlassAlertCard
                    isAlertCard={true}
                    tintedBorder={true}
                    icon={t("icon_add_circle", "add_circle")}
                    accentVar="var(--warning)"
                    iconColorClass="text-[var(--warning)]"
                    badgeIcon={t("icon_palette", "palette")}
                    badgeLabel={t("term_chameleons", "{Chameleons}")}
                    overline={t("chameleon_title", "{Chameleon} {Vault}")}
                    title={t("btn_create_theme", "Create {Chameleon}")}
                    description={t(
                      "chameleon_lead_card_desc",
                      "Design a custom {chameleon} in Theme Forge or import a theme file."
                    )}
                    actionLabel={t("auto_create_file", "Create")}
                    actionIcon={t("icon_add", "add")}
                    actionVariant="glass"
                    onAction={() => {
                      createNewTheme();
                      openThemeForge();
                    }}
                    secondaryActionLabel={t("btn_import", "Import")}
                    secondaryActionIcon={t("icon_upload", "upload")}
                    onSecondaryAction={handleImportTheme}
                    onClick={() => {
                      createNewTheme();
                      openThemeForge();
                    }}
                  />
                )}
                {filteredVaultIds.map(renderVaultThemeCard)}
              </div>
            </UniversalGroup>
          </>
        )}

        {/* OVERLAPPING WORKSPACE CHAMELEON PICKER PANEL (Stays stacked over Active Workspaces) */}
        <SidePanel
          isOpen={Boolean(pickerTargetKey)}
          onClose={closeWorkspacePicker}
          title={
            isGlobalPickerTarget
              ? t("appearance_pick_global_chameleon_title", "Choose Global Master {Chameleon}")
              : targetSpaceRow?.name || t("tab_workspace", "Workspace")
          }
          subtitle={
            isGlobalPickerTarget
              ? t("settings_global_chameleon_label", "Global {Chameleon}")
              : t("appearance_assigning_for_overline", "Assigning Workspace {Chameleon}")
          }
          icon={
            isGlobalPickerTarget
              ? t("icon_public", "public")
              : targetSpaceRow?.isHub
                ? t("icon_shield", "shield")
                : targetSpaceRow?.isExternal
                  ? t("icon_hub", "hub")
                  : t("icon_sports_esports", "sports_esports")
          }
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[720px]"
          headerActions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_check", "check")}
                tooltip={t("save", "Save")}
                variant="success"
                onClick={handleSaveWorkspacePicker}
              />
            </PanelHeaderGroup>
          }
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t("icon_palette", "palette")}
              overline={
                isGlobalPickerTarget
                  ? t("settings_global_chameleon_label", "Global {Chameleon}")
                  : targetSpaceRow?.name || t("tab_workspace", "Workspace")
              }
              title={pendingThemeObj?.name || effectivePendingThemeId}
              description={
                isGlobalPickerTarget
                  ? t(
                      "appearance_overlay_pick_global_chameleon_desc",
                      "Select a {Chameleon} card below to preview it live across the OS, then click Save to lock it across all workspaces."
                    )
                  : t(
                      "appearance_overlay_pick_ws_chameleon_desc",
                      "Select a {Chameleon} card below to preview it live across the OS, then click Save to assign it to this workspace."
                    )
              }
              badge={
                effectivePendingThemeId !== currentSavedForPicker
                  ? t("appearance_live_preview_badge", "Live Preview")
                  : t("selected", "Selected")
              }
              badgeIcon={
                effectivePendingThemeId !== currentSavedForPicker
                  ? t("icon_visibility", "visibility")
                  : t("icon_check_circle", "check_circle")
              }
              variant={
                effectivePendingThemeId !== currentSavedForPicker
                  ? "warning"
                  : "accent"
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                {renderSwatches(pendingThemeObj)}
                <div className="flex items-center gap-2 ml-auto">
                  <ActionButton
                    variant="primary"
                    icon={t("icon_check", "check")}
                    label={t("save", "Save")}
                    onClick={handleSaveWorkspacePicker}
                  />
                </div>
              </div>
            </SidePanelHeroCard>

            {renderFilterBar(
              pickerSearch,
              setPickerSearch,
              pickerCommunity,
              setPickerCommunity,
              pickerMode,
              setPickerMode
            )}

            {pickerFavIds.length > 0 && (
              <UniversalGroup
                title={t("installed_themes", "Installed {Chameleons}")}
                icon={t("icon_keep", "keep")}
                count={pickerFavIds.length}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {pickerFavIds.map((id) =>
                    renderPickerThemeCard(id, effectivePendingThemeId)
                  )}
                </div>
              </UniversalGroup>
            )}

            {pickerOtherIds.length > 0 && (
              <UniversalGroup
                title={t("tab_vault", "{Vault}")}
                icon={t("icon_grid_view", "grid_view")}
                count={pickerOtherIds.length}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                  {pickerOtherIds.map((id) =>
                    renderPickerThemeCard(id, effectivePendingThemeId)
                  )}
                </div>
              </UniversalGroup>
            )}
          </div>
        </SidePanel>

        {hasOpenedEditor && (
          <ChameleonEditorPanel
            isOpen={isEditorOpen}
            onClose={() => setIsEditorOpen(false)}
          />
        )}
      </div>
    </SidePanel>
  );
}
