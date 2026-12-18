import { useCallback, useEffect, useMemo, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  GlassCheckbox,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { SidePanelPillToggle } from "../components/universal/UniversalLayout";
import {
  cloneVirtualEntriesToSandbox,
  inspectVirtualContainerEntries,
  listVanillaAndSandboxContainers,
  previewVirtualContainerEntry,
  type CloneAndCompileResult,
  type VirtualContainerDescriptor,
  type VirtualContainerEntry,
  type VirtualEntryPreview,
} from "../utils/creatorStudioClient";

type SourceLaneFilter = "all" | "vanilla" | "sandbox";
type AssetCategoryFilter = "all" | "tuning" | "images" | "other";

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VirtualArchiveExplorerSidePanel({
  isOpen,
  onClose,
  vaultPath,
  initialProjectName,
  onCloneCompleted,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  initialProjectName?: string;
  onCloneCompleted?: (result: CloneAndCompileResult) => void;
}) {
  const { t } = useLexicon();
  const storeLivePath = useStore((s) => s.livePath);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const workspaces = useStore((s) => s.workspaces);

  const resolvedLivePath = useMemo(() => {
    if (storeLivePath && storeLivePath.trim()) return storeLivePath.trim();
    const ws = activeWorkspaceId ? (workspaces as any)?.[activeWorkspaceId] : null;
    return ws?.live_path || null;
  }, [storeLivePath, activeWorkspaceId, workspaces]);

  const [laneFilter, setLaneFilter] = useState<SourceLaneFilter>("all");
  const [assetCategory, setAssetCategory] = useState<AssetCategoryFilter>("all");
  const [showRawBytes, setShowRawBytes] = useState<boolean>(false);
  const [containers, setContainers] = useState<VirtualContainerDescriptor[]>([]);
  const [selectedRootContainer, setSelectedRootContainer] = useState<string>("");
  const [virtualPathStack, setVirtualPathStack] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [entries, setEntries] = useState<VirtualContainerEntry[]>([]);
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(new Set());
  const [focusedEntryId, setFocusedEntryId] = useState<string>("");
  const [entryPreview, setEntryPreview] = useState<VirtualEntryPreview | null>(null);

  const [isLoadingContainers, setIsLoadingContainers] = useState<boolean>(false);
  const [isLoadingEntries, setIsLoadingEntries] = useState<boolean>(false);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [isCloning, setIsCloning] = useState<boolean>(false);

  // Clone settings
  const [projectName, setProjectName] = useState<string>(initialProjectName || "");
  const [cloneMode, setCloneMode] = useState<"standalone_clone" | "vanilla_override">(
    "standalone_clone"
  );
  const [includeDependencies, setIncludeDependencies] = useState<boolean>(true);
  const [customSeed, setCustomSeed] = useState<string>("");

  useEffect(() => {
    if (initialProjectName) {
      setProjectName(initialProjectName);
    }
  }, [initialProjectName]);

  const currentVirtualContainerPath = useMemo(() => {
    if (virtualPathStack.length > 0) {
      return virtualPathStack[virtualPathStack.length - 1];
    }
    return selectedRootContainer;
  }, [selectedRootContainer, virtualPathStack]);

  const refreshContainers = useCallback(async () => {
    if (!isDesktop() || (!vaultPath && !resolvedLivePath)) return;
    setIsLoadingContainers(true);
    try {
      const list = await listVanillaAndSandboxContainers(vaultPath || "", resolvedLivePath);
      setContainers(list);
      if (list.length > 0 && !selectedRootContainer) {
        const preferred =
          list.find((c) => c.source_lane === "vanilla" && c.writable_compile_supported) ||
          list.find((c) => c.source_lane === "vanilla") ||
          list.find((c) => c.writable_compile_supported) ||
          list[0];
        setSelectedRootContainer(preferred.container_path);
        setVirtualPathStack([preferred.container_path]);
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsLoadingContainers(false);
    }
  }, [vaultPath, resolvedLivePath, selectedRootContainer]);

  useEffect(() => {
    if (!isOpen) return;
    void refreshContainers();
  }, [isOpen, refreshContainers]);

  const filteredContainers = useMemo(() => {
    if (laneFilter === "all") return containers;
    return containers.filter((c) => c.source_lane === laneFilter);
  }, [containers, laneFilter]);

  useEffect(() => {
    if (
      filteredContainers.length > 0 &&
      !filteredContainers.some((c) => c.container_path === selectedRootContainer)
    ) {
      const next = filteredContainers[0].container_path;
      setSelectedRootContainer(next);
      setVirtualPathStack([next]);
      setSelectedEntryIds(new Set());
      setFocusedEntryId("");
    }
  }, [filteredContainers, selectedRootContainer]);

  useEffect(() => {
    if (!isOpen || !currentVirtualContainerPath || !isDesktop()) {
      setEntries([]);
      return;
    }
    let active = true;
    setIsLoadingEntries(true);
    inspectVirtualContainerEntries({
      containerPath: currentVirtualContainerPath,
      searchQuery,
      limit: 500,
    })
      .then((rows) => {
        if (!active) return;
        setEntries(rows);
      })
      .catch((err) => {
        if (active) {
          useStore.getState().pushStatus(String(err?.message || err), "error");
        }
      })
      .finally(() => {
        if (active) setIsLoadingEntries(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, currentVirtualContainerPath, searchQuery]);

  const visibleEntries = useMemo(() => {
    return entries.filter((e) => {
      // Hide internal zero-instance archive headers unless explicitly searched
      if (e.asset_kind === "internal_index" && !searchQuery.trim()) {
        return false;
      }
      if (assetCategory === "images") {
        return e.asset_kind === "image";
      }
      if (assetCategory === "tuning") {
        return (
          e.asset_kind === "xml_or_text" ||
          e.asset_kind === "xml" ||
          e.asset_kind === "json" ||
          e.asset_kind === "text"
        );
      }
      if (assetCategory === "other") {
        return (
          e.asset_kind !== "image" &&
          e.asset_kind !== "xml_or_text" &&
          e.asset_kind !== "xml" &&
          e.asset_kind !== "json" &&
          e.asset_kind !== "text"
        );
      }
      return true;
    });
  }, [entries, assetCategory, searchQuery]);

  useEffect(() => {
    if (
      visibleEntries.length > 0 &&
      !visibleEntries.some((r) => r.entry_id === focusedEntryId)
    ) {
      setFocusedEntryId(visibleEntries[0].entry_id);
    }
  }, [visibleEntries, focusedEntryId]);

  useEffect(() => {
    if (!isOpen || !currentVirtualContainerPath || !focusedEntryId || !isDesktop()) {
      setEntryPreview(null);
      return;
    }
    let active = true;
    setIsLoadingPreview(true);
    setShowRawBytes(false);
    previewVirtualContainerEntry(currentVirtualContainerPath, focusedEntryId)
      .then((prev) => {
        if (active) setEntryPreview(prev);
      })
      .catch(() => {
        if (active) setEntryPreview(null);
      })
      .finally(() => {
        if (active) setIsLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, currentVirtualContainerPath, focusedEntryId]);

  const toggleSelectEntry = (entryId: string) => {
    setSelectedEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) {
        next.delete(entryId);
      } else {
        next.add(entryId);
      }
      return next;
    });
  };

  const handleDrillIntoNested = (nestedVirtualPath: string) => {
    setVirtualPathStack((prev) => [...prev, nestedVirtualPath]);
    setSelectedEntryIds(new Set());
    setFocusedEntryId("");
    setSearchQuery("");
  };

  const handleStepOutNested = () => {
    setVirtualPathStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    setSelectedEntryIds(new Set());
    setFocusedEntryId("");
  };

  const handleCloneAndCompile = async () => {
    if (!vaultPath || !currentVirtualContainerPath) return;
    const ids =
      selectedEntryIds.size > 0
        ? Array.from(selectedEntryIds)
        : focusedEntryId
          ? [focusedEntryId]
          : [];
    if (ids.length === 0) {
      useStore
        .getState()
        .pushStatus(
          t("varchive_err_select_entry", "Select at least one asset entry to clone."),
          "warning"
        );
      return;
    }
    const finalProjName = projectName.trim() || "Cloned_Asset_Project";
    setIsCloning(true);
    try {
      const res = await cloneVirtualEntriesToSandbox({
        vaultPath,
        projectName: finalProjName,
        containerPath: currentVirtualContainerPath,
        entryIds: ids,
        includeDependencies,
        cloneMode,
        customIdentifierSeed: customSeed.trim() || null,
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "varchive_clone_success_toast",
            "Cloned asset graph into Dev/Sandbox and compiled container!"
          ),
          "success"
        );
      onCloneCompleted?.(res);
      onClose();
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCloning(false);
    }
  };

  const formatAssetBadge = useCallback(
    (kind: string) => {
      switch (kind) {
        case "image":
          return {
            label: t("varchive_kind_texture", "Texture"),
            icon: t("icon_image", "image"),
            colorClass: "text-[var(--success)]",
          };
        case "xml_or_text":
        case "xml":
        case "text":
          return {
            label: t("varchive_kind_tuning", "Tuning"),
            icon: t("icon_tune", "tune"),
            colorClass: "text-[var(--accent)]",
          };
        case "json":
          return {
            label: t("varchive_kind_json", "JSON"),
            icon: t("icon_data_object", "data_object"),
            colorClass: "text-[var(--accent)]",
          };
        case "audio":
          return {
            label: t("varchive_kind_audio", "Audio"),
            icon: t("icon_graphic_eq", "graphic_eq"),
            colorClass: "text-[var(--warning)]",
          };
        case "nested_container":
          return {
            label: t("varchive_kind_archive", "Archive"),
            icon: t("icon_folder_zip", "folder_zip"),
            colorClass: "text-[var(--text)]",
          };
        default:
          return {
            label: t("varchive_kind_data", "Data"),
            icon: t("icon_deployed_code", "deployed_code"),
            colorClass: "text-[var(--subtext)]",
          };
      }
    },
    [t]
  );

  const containerOptions = useMemo(() => {
    return filteredContainers.map((c) => ({
      id: c.container_path,
      label: `[${
        c.source_lane === "vanilla"
          ? t("varchive_prefix_game", "Game")
          : t("varchive_prefix_sandbox", "Sandbox")
      }] ${c.relative_hint} (${formatCompactBytes(c.size_bytes)})`,
    }));
  }, [filteredContainers, t]);

  const vanillaCount = useMemo(
    () => containers.filter((c) => c.source_lane === "vanilla").length,
    [containers]
  );
  const sandboxCount = useMemo(
    () => containers.filter((c) => c.source_lane === "sandbox").length,
    [containers]
  );

  const focusedListEntry = useMemo(
    () => visibleEntries.find((e) => e.entry_id === focusedEntryId) || null,
    [visibleEntries, focusedEntryId]
  );

  const cloneCount =
    selectedEntryIds.size > 0 ? selectedEntryIds.size : focusedEntryId ? 1 : 0;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("varchive_title", "Game Asset Browser & Cloner")}
      subtitle={t(
        "varchive_sub",
        "Pick an item or texture from a game archive to copy into your own editable {mod} project"
      )}
      icon={t("icon_folder_zip", "folder_zip")}
      widthClass="w-[94vw] max-w-[1140px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
      headerActions={
        <PanelHeaderGroup>
          {virtualPathStack.length > 1 && (
            <PanelHeaderButton
              icon={t("icon_arrow_upward", "arrow_upward")}
              onClick={handleStepOutNested}
              tooltip={t("varchive_step_out_nested", "Step Out of Nested Container")}
            />
          )}
          <PanelHeaderButton
            icon={t("icon_refresh", "refresh")}
            onClick={() => void refreshContainers()}
            disabled={isLoadingContainers}
            tooltip={t("refresh", "Refresh")}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <SidePanelHeroCard
          icon={t("icon_account_tree", "account_tree")}
          title={t("varchive_hero_title", "Clone a Base Game Asset Into Your Studio")}
          subtitle={t(
            "varchive_hero_sub",
            "Your game installation is 100% read-only — cloning makes a safe copy inside your Sandbox"
          )}
          description={t(
            "varchive_hero_desc",
            "1. Choose a game archive below and click any item or texture to preview it. 2. Click Clone to Sandbox at the bottom — Sanctuary OS automatically brings along its linked textures/settings and gives your new {mod} unique IDs so it won't overwrite the base game."
          )}
          badge={
            virtualPathStack.length > 1
              ? t("varchive_badge_nested", "Nested Container")
              : t("varchive_badge_readonly", "Read-Only Baseline")
          }
          badgeIcon={t("icon_shield_lock", "shield_lock")}
          variant="accent"
        />

        <SidePanelFilterBar className="grid-cols-3 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={laneFilter === "all"}
            onClick={() => setLaneFilter("all")}
            icon={t("icon_inventory_2", "inventory_2")}
            value={String(containers.length)}
            label={t("all", "All")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={laneFilter === "vanilla"}
            onClick={() => setLaneFilter("vanilla")}
            icon={t("icon_verified", "verified")}
            value={String(vanillaCount)}
            label={t("varchive_lane_vanilla", "Vanilla Game Archives")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={laneFilter === "sandbox"}
            onClick={() => setLaneFilter("sandbox")}
            icon={t("icon_science", "science")}
            value={String(sandboxCount)}
            label={t("varchive_lane_sandbox", "Sandbox Containers")}
          />
        </SidePanelFilterBar>

        {!isDesktop() ? (
          <EmptyState
            icon={t("icon_desktop_windows", "desktop_windows")}
            title={t(
              "varchive_desktop_only",
              "Virtual Archive Explorer runs locally in the Sanctuary OS Desktop client"
            )}
          />
        ) : containers.length === 0 && !isLoadingContainers ? (
          <EmptyState
            icon={t("icon_folder_off", "folder_off")}
            title={t(
              "varchive_no_containers",
              "No compatible archives detected in Game Root or Dev/Sandbox yet"
            )}
          />
        ) : (
          <>
            <UniversalGroup
              title={t("varchive_source_group", "1. Browse & Preview Assets")}
              icon={t("icon_manage_search", "manage_search")}
            >
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("varchive_container_label", "Archive / Container File")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={selectedRootContainer}
                      onChange={(vals: string[]) => {
                        if (vals[0]) {
                          setSelectedRootContainer(vals[0]);
                          setVirtualPathStack([vals[0]]);
                          setSelectedEntryIds(new Set());
                          setFocusedEntryId("");
                        }
                      }}
                      options={containerOptions}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("search", "Search")}
                    </label>
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t(
                        "varchive_search_ph",
                        "Search by item name, texture, or ID..."
                      )}
                      className="h-11 glass-surface rounded-xl px-3.5 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                    />
                  </div>
                </div>

                {/* Quick Asset Type Filter Pills (Workbench-style smoked glass pills inside SidePanel) */}
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      {
                        id: "all" as const,
                        label: t("varchive_cat_all", "All Assets"),
                        icon: t("icon_apps", "apps"),
                      },
                      {
                        id: "tuning" as const,
                        label: t("varchive_cat_tuning", "Items & Rules"),
                        icon: t("icon_tune", "tune"),
                      },
                      {
                        id: "images" as const,
                        label: t("varchive_cat_images", "Images & Textures"),
                        icon: t("icon_image", "image"),
                      },
                      {
                        id: "other" as const,
                        label: t("varchive_cat_other", "Meshes & Engine Data"),
                        icon: t("icon_deployed_code", "deployed_code"),
                      },
                    ] as const
                  ).map((cat) => {
                    const active = assetCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setAssetCategory(cat.id)}
                        className={`h-8 px-3 rounded-lg glass-surface border text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all ${
                          active
                            ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--text)_32%,transparent)] text-[var(--text)]"
                            : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                        }`}
                      >
                        <span
                          className={`material-symbols-outlined !text-[14px] ${
                            active ? "text-[var(--accent)]" : ""
                          }`}
                        >
                          {cat.icon}
                        </span>
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                </div>

                {virtualPathStack.length > 1 && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="material-symbols-outlined !text-[16px] text-[var(--accent)]">
                        {t("icon_subdirectory_arrow_right", "subdirectory_arrow_right")}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--text)] truncate">
                        {currentVirtualContainerPath}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleStepOutNested}
                      className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer shrink-0`}
                    >
                      {t("back", "Back")}
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
                  {/* Left: Human-Readable Asset List */}
                  <div className="lg:col-span-6 flex flex-col gap-2 max-h-[380px] overflow-y-auto custom-scrollbar pr-1">
                    {isLoadingEntries ? (
                      <div className="py-10 text-center text-xs font-bold text-[var(--subtext)]">
                        {t("loading", "Loading...")}
                      </div>
                    ) : visibleEntries.length === 0 ? (
                      <div className="py-10 text-center text-xs font-bold text-[var(--subtext)]">
                        {t("varchive_no_matching_assets", "No matching assets in this category")}
                      </div>
                    ) : (
                      visibleEntries.map((entry) => {
                        const isChecked = selectedEntryIds.has(entry.entry_id);
                        const isFocused = focusedEntryId === entry.entry_id;
                        const badge = formatAssetBadge(entry.asset_kind);
                        const titleText =
                          entry.inferred_label ||
                          (entry as any).label ||
                          entry.display_key;
                        return (
                          <div
                            key={entry.entry_id}
                            onClick={() => setFocusedEntryId(entry.entry_id)}
                            className={`p-2.5 rounded-xl glass-surface border transition-all flex items-center gap-3 cursor-pointer ${
                              isFocused
                                ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--text)_34%,transparent)]"
                                : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)]"
                            }`}
                          >
                            {!entry.is_nested_container && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="shrink-0 flex items-center"
                              >
                                <GlassCheckbox
                                  checked={isChecked}
                                  onChange={() => toggleSelectEntry(entry.entry_id)}
                                  size="sm"
                                />
                              </div>
                            )}

                            <div className="flex flex-col min-w-0 flex-1">
                              <span className="text-xs font-bold text-[var(--text)] truncate">
                                {titleText}
                              </span>
                              <span className="text-[10px] font-mono text-[var(--subtext)] truncate">
                                {formatCompactBytes(entry.uncompressed_size)} • {entry.display_key}
                              </span>
                            </div>

                            {entry.is_nested_container && entry.nested_virtual_path ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDrillIntoNested(entry.nested_virtual_path!);
                                }}
                                className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer shrink-0`}
                              >
                                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                  {t("icon_folder_open", "folder_open")}
                                </span>
                                <span>{t("varchive_open_nested_btn", "Open")}</span>
                              </button>
                            ) : (
                              <span
                                className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-black uppercase tracking-widest shrink-0 flex items-center gap-1 ${badge.colorClass}`}
                              >
                                <span className="material-symbols-outlined !text-[12px]">
                                  {badge.icon}
                                </span>
                                <span>{badge.label}</span>
                              </span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Right: Visual Asset Preview & Plain-English Summary */}
                  <div className="lg:col-span-6 p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3 max-h-[380px] overflow-y-auto custom-scrollbar">
                    {isLoadingPreview ? (
                      <div className="py-12 text-center text-xs font-bold text-[var(--subtext)]">
                        {t("loading", "Loading...")}
                      </div>
                    ) : !entryPreview ? (
                      <div className="py-12 text-center text-xs font-bold text-[var(--subtext)]">
                        {t(
                          "varchive_preview_hint",
                          "Click any item on the left to preview its image, tuning values, and linked files"
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-black text-[var(--text)] truncate">
                              {focusedListEntry?.inferred_label ||
                                (focusedListEntry as any)?.label ||
                                entryPreview.inferred_label ||
                                (entryPreview as any).label}
                            </span>
                            <span className="text-[10px] font-mono text-[var(--subtext)] truncate">
                              {formatCompactBytes(entryPreview.size_bytes)} • {entryPreview.display_key}
                            </span>
                          </div>
                          {entryPreview.referenced_keys.length > 0 && (
                            <span
                              className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-0.5 text-[9px] font-black uppercase tracking-widest text-[var(--success)] shrink-0 flex items-center gap-1`}
                            >
                              <span className="material-symbols-outlined !text-[12px]">
                                {t("icon_hub", "hub")}
                              </span>
                              <span>
                                +{entryPreview.referenced_keys.length}{" "}
                                {t("varchive_linked_files_badge", "Linked Assets")}
                              </span>
                            </span>
                          )}
                        </div>

                        {entryPreview.image_data_url ? (
                          <div className="w-full rounded-xl glass-surface p-4 flex flex-col items-center justify-center gap-2 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] min-h-[210px]">
                            <img
                              src={entryPreview.image_data_url}
                              alt={
                                entryPreview.inferred_label ||
                                (entryPreview as any).label ||
                                "Preview"
                              }
                              className="max-h-[210px] max-w-full object-contain rounded-lg"
                            />
                            <span className="text-[10px] font-semibold text-[var(--subtext)]">
                              {t(
                                "varchive_image_ready_note",
                                "Cloning extracts this texture into your project so you can recolor or replace it."
                              )}
                            </span>
                          </div>
                        ) : entryPreview.text_preview ? (
                          <pre className="text-[11px] font-mono text-[var(--text)] glass-surface p-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] overflow-x-auto whitespace-pre-wrap break-words max-h-[230px] custom-scrollbar">
                            {entryPreview.text_preview}
                          </pre>
                        ) : (
                          <div className="flex flex-col gap-2.5">
                            <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-1.5">
                              <div className="flex items-center gap-2">
                                <span className="material-symbols-outlined !text-[16px] text-[var(--accent)]">
                                  {t("icon_info", "info")}
                                </span>
                                <span className="text-xs font-bold text-[var(--text)]">
                                  {t(
                                    "varchive_binary_summary_title",
                                    "Compiled Engine Data Resource"
                                  )}
                                </span>
                              </div>
                              <p className="text-[11px] text-[var(--subtext)] leading-relaxed">
                                {t(
                                  "varchive_binary_summary_desc",
                                  "This entry stores compiled game data (such as a 3D mesh, string table, or catalog record). You do not need to edit raw bytes — when you clone an item, Sanctuary OS automatically packs its linked data for you."
                                )}
                              </p>
                              <div>
                                <button
                                  type="button"
                                  onClick={() => setShowRawBytes((v) => !v)}
                                  className="mt-1 text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] flex items-center gap-1 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined !text-[13px]">
                                    {showRawBytes
                                      ? t("icon_expand_less", "expand_less")
                                      : t("icon_expand_more", "expand_more")}
                                  </span>
                                  <span>
                                    {showRawBytes
                                      ? t("varchive_hide_hex", "Hide Raw Bytes")
                                      : t("varchive_show_hex", "Show Raw Bytes (Advanced)")}
                                  </span>
                                </button>
                              </div>
                            </div>

                            {showRawBytes && (
                              <pre className="text-[10px] font-mono text-[var(--subtext)] glass-surface p-2.5 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] overflow-x-auto whitespace-pre max-h-[140px] custom-scrollbar">
                                {entryPreview.hex_preview}
                              </pre>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t("varchive_clone_group", "2. Clone Into Your Sandbox Project")}
              icon={t("icon_build_circle", "build_circle")}
            >
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("label_modname", "{Mod} Name")}
                    </label>
                    <input
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder={t("varchive_proj_ph", "My_Custom_Cloned_Item")}
                      className="h-11 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("varchive_clone_mode_label", "How Should This Work In-Game?")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={cloneMode}
                      onChange={(vals: string[]) => {
                        if (vals[0] === "standalone_clone" || vals[0] === "vanilla_override") {
                          setCloneMode(vals[0]);
                        }
                      }}
                      options={[
                        {
                          id: "standalone_clone",
                          label: t(
                            "varchive_mode_standalone",
                            "Create a Brand-New Item (Safe Unique IDs)"
                          ),
                        },
                        {
                          id: "vanilla_override",
                          label: t(
                            "varchive_mode_override",
                            "Replace Original Game Asset (Override)"
                          ),
                        },
                      ]}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("varchive_seed_label", "Creator Prefix (Optional)")}
                    </label>
                    <input
                      value={customSeed}
                      onChange={(e) => setCustomSeed(e.target.value)}
                      disabled={cloneMode !== "standalone_clone"}
                      placeholder={t("varchive_seed_ph", "your_name:item_name")}
                      className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)] disabled:opacity-50"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-[260px]">
                    <SidePanelPillToggle
                      checked={includeDependencies}
                      onChange={setIncludeDependencies}
                      label={t(
                        "varchive_include_deps_toggle",
                        "Automatically include linked textures, meshes & settings"
                      )}
                      icon={t("icon_hub", "hub")}
                      variant="accent"
                    />
                  </div>

                  <div className="ml-auto">
                    <ActionButton
                      variant="primary"
                      icon={t("icon_auto_fix_high", "auto_fix_high")}
                      disabled={isCloning || cloneCount === 0}
                      onClick={() => void handleCloneAndCompile()}
                    >
                      {isCloning
                        ? t("loading", "Loading...")
                        : `${t("varchive_clone_compile_btn", "Clone & Build in Sandbox")} (${cloneCount})`}
                    </ActionButton>
                  </div>
                </div>
              </div>
            </UniversalGroup>
          </>
        )}
      </div>
    </SidePanel>
  );
}
