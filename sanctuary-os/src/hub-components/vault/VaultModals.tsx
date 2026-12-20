import React from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionButton,
  HoverTooltip,
  VAULT_CHIP_CLASS,
  formatDisplayName,
  getModIcon,
  isScriptExtension,
  getHighestVersion,
  openModDossier,
  deduplicateBlueprintArtifacts,
} from "../../shared";
import { formatCleanModTitle } from "../../side-panels/CommandIncompatiblePanel";
import { useStore } from "../../store";
import ConflictResolutionSidebar from "../../side-panels/ConflictResolutionSidebar";

const EMPTY_NAMES: string[] = [];

export const VaultModals = React.memo(function VaultModals(props: any) {
  const {
    isBulkMode,
    setIsBulkMode,
    t,
    selectedMods,
    setSelectedMods,
    displayModList,
    finalVisibleMods,
    setBulkModal,
    setLocalFolderModal,
    setPurgeTargetFiles,
    purgeTargetFiles,
    isLocalFolderEditorOpen,
    setStatus,
    runRadarSweep,
    activeTier3Conflict,
    setActiveTier3Conflict,
    applyConflictOverride,
    playSets,
    setPlaySets,
    equipPlaySet,
    toggleInActiveSet,
    activePlaySetIndex,
    onDeleteLocalFolders,
  } = props;
  const activeGameSchema = useStore((s: any) => s.activeGameSchema);
  const [showBlueprintMenu, setShowBlueprintMenu] = React.useState(false);
  const [pendingLocalFolderDeletes, setPendingLocalFolderDeletes] = React.useState<string[]>([]);

  // Filter out local folder entries (`id: "f_..."` / `items: [...]` / blank names) stored in playSets
  const validBlueprintEntries = React.useMemo(() => {
    const list = Array.isArray(playSets) ? playSets : [];
    const out: Array<{ ps: any; originalIndex: number }> = [];
    for (let idx = 0; idx < list.length; idx++) {
      const ps = list[idx];
      if (!ps) continue;
      if (String(ps.id || "").startsWith("f_") || Array.isArray(ps.items)) continue;
      if (!String(ps.name || "").trim()) continue;
      out.push({ ps, originalIndex: idx });
    }
    return out;
  }, [playSets]);

  const activeBlueprintEntry = React.useMemo(
    () =>
      validBlueprintEntries.find((e) => e.originalIndex === activePlaySetIndex) ||
      validBlueprintEntries[0] ||
      null,
    [validBlueprintEntries, activePlaySetIndex]
  );

  React.useEffect(() => {
    if (!isBulkMode || isLocalFolderEditorOpen || purgeTargetFiles) {
      setShowBlueprintMenu(false);
    }
  }, [isBulkMode, isLocalFolderEditorOpen, purgeTargetFiles]);

  const resolveExpandedFileNames = React.useCallback(
    (modNames: string[]): string[] => {
      const list = Array.isArray(displayModList) ? displayModList : [];
      const byName = new Map<string, any>();
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m?.name) byName.set(m.name, m);
      }
      const resolved = new Set<string>();
      for (let i = 0; i < modNames.length; i++) {
        const modName = modNames[i];
        if (!modName) continue;
        const found = byName.get(modName);
        if (found?.isVirtual && Array.isArray(found.flavors) && found.flavors.length > 0) {
          for (let j = 0; j < found.flavors.length; j++) {
            const flName = found.flavors[j]?.name;
            if (
              flName &&
              !String(flName).startsWith("FOLDER_") &&
              !String(flName).startsWith("LOCAL_SET_")
            ) {
              resolved.add(flName);
            }
          }
        } else if (
          !String(modName).startsWith("FOLDER_") &&
          !String(modName).startsWith("LOCAL_SET_")
        ) {
          resolved.add(modName);
        }
      }
      return Array.from(resolved);
    },
    [displayModList]
  );

  const handleBulkAddToBlueprintIndex = (targetIdx: number) => {
    const expandedNames = resolveExpandedFileNames(selectedMods || []);
    if (expandedNames.length === 0 || !Array.isArray(playSets) || !playSets[targetIdx]) return;
    const targetPs = playSets[targetIdx];
    const nextSets = playSets.map((s: any, idx: number) => {
      if (idx !== targetIdx) return s;
      const existing = Array.isArray(s.mods) ? s.mods : [];
      return {
        ...s,
        mods: deduplicateBlueprintArtifacts([...existing, ...expandedNames]),
      };
    });
    if (setPlaySets) {
      setPlaySets(nextSets);
    } else {
      useStore.getState().setPlaySets(nextSets);
    }
    if (targetIdx === activePlaySetIndex && equipPlaySet) {
      equipPlaySet(targetPs.name, nextSets);
    }
    if (setStatus) {
      setStatus(
        `${t("add_to_blueprint", "Add to {Blueprint}")}: ${targetPs.name} (+${expandedNames.length})`
      );
    }
    setShowBlueprintMenu(false);
    setIsBulkMode(false);
    setSelectedMods([]);
  };

  const handleBulkRemoveFromActiveBlueprint = () => {
    const expandedNames = resolveExpandedFileNames(selectedMods || []);
    if (expandedNames.length === 0 || !Array.isArray(playSets) || !playSets[activePlaySetIndex]) {
      return;
    }
    const removeSet = new Set(expandedNames.map((n) => n.toLowerCase()));
    const targetPs = playSets[activePlaySetIndex];
    const nextSets = playSets.map((s: any, idx: number) => {
      if (idx !== activePlaySetIndex) return s;
      const existing = Array.isArray(s.mods) ? s.mods : [];
      return {
        ...s,
        mods: existing.filter((m: any) => {
          const raw = typeof m === "string" ? m : String(m?.name || m?.path || "");
          return !removeSet.has(raw.toLowerCase());
        }),
      };
    });
    if (setPlaySets) {
      setPlaySets(nextSets);
    } else if (toggleInActiveSet) {
      toggleInActiveSet(expandedNames, false);
    }
    if (equipPlaySet) {
      equipPlaySet(targetPs.name, nextSets);
    }
    setShowBlueprintMenu(false);
    setIsBulkMode(false);
    setSelectedMods([]);
  };

  const resolveSelectedLocalFolderIds = React.useCallback(
    (modNames: string[]): string[] => {
      const list = Array.isArray(displayModList) ? displayModList : [];
      const byName = new Map<string, any>();
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m?.name) byName.set(m.name, m);
      }
      const ids = new Set<string>();
      for (let i = 0; i < modNames.length; i++) {
        const modName = String(modNames[i] || "");
        if (!modName) continue;
        const found = byName.get(modName);
        if (modName.startsWith("LOCAL_SET_")) {
          const id = String(found?.dbId || modName.replace(/^LOCAL_SET_/, "")).trim();
          if (id) ids.add(id);
        } else if (found?.isVirtual && found?.isLocalOverride && !found?.isCollection && found?.dbId) {
          ids.add(String(found.dbId));
        }
      }
      return Array.from(ids);
    },
    [displayModList]
  );

  const executePurge = async () => {
    if (!purgeTargetFiles || purgeTargetFiles.length === 0) return;
    setStatus(t("status_purging_artifacts", "Deleting {mods}..."));
    try {
      const config: any = await invoke("get_saved_coordinates");
      const msg = await invoke("purge_vault_artifacts", {
        vaultPath: config.vault_path,
        filenames: purgeTargetFiles.map((f: any) => f.file),
      });
      if (pendingLocalFolderDeletes.length > 0 && onDeleteLocalFolders) {
        onDeleteLocalFolders(pendingLocalFolderDeletes);
        setPendingLocalFolderDeletes([]);
      }
      setStatus(`${t("icon_check_circle", "check_circle")} ${msg}`);
      setIsBulkMode(false);
      setSelectedMods([]);
      setPurgeTargetFiles(null);
      runRadarSweep(false);
    } catch (err) {
      setStatus(`${t("status_error", "Error: ")}${err}`);
    }
  };

  const resolvePurgeItemMeta = (target: any) => {
    const list = Array.isArray(displayModList) ? displayModList : [];
    const targetFile = String(target?.file || "");
    const targetBase = (targetFile.split(/[\\/]/).pop() || targetFile).toLowerCase();
    let matchedMod: any = null;
    let parentMod: any = null;

    for (const m of list) {
      if (!m) continue;
      if (
        m.name === targetFile ||
        (m.name && (String(m.name).split(/[\\/]/).pop() || "").toLowerCase() === targetBase)
      ) {
        matchedMod = m;
        break;
      }
      if (Array.isArray(m.flavors)) {
        const sub = m.flavors.find(
          (f: any) =>
            f?.name === targetFile ||
            (f?.name && (String(f.name).split(/[\\/]/).pop() || "").toLowerCase() === targetBase)
        );
        if (sub) {
          matchedMod = sub;
          parentMod = m;
          break;
        }
      }
    }

    const rawDisplay = formatDisplayName(
      matchedMod?.displayName || target?.name || targetBase || targetFile
    );
    const cleanTitle = formatCleanModTitle(rawDisplay) || rawDisplay;
    const rawAuthor = matchedMod?.author || parentMod?.author || "";
    const author =
      !rawAuthor || String(rawAuthor).trim().toLowerCase() === "unknown"
        ? t("unknown", "Unknown")
        : String(rawAuthor).trim();
    const isScript =
      isScriptExtension(targetFile, activeGameSchema) ||
      String(matchedMod?.type || "").toLowerCase().includes("script");
    const typeLabel = isScript
      ? t("type_script", "Script")
      : t("type_package", "Module");
    const rawCompat = matchedMod?.compatible_versions || parentMod?.compatible_versions;
    const compatArr = Array.isArray(rawCompat)
      ? rawCompat
      : typeof rawCompat === "string"
        ? rawCompat.split(",").map((s: string) => s.trim()).filter(Boolean)
        : [];
    const gameVer = compatArr.length > 0 ? getHighestVersion(compatArr) : null;
    const iconName = getModIcon(
      matchedMod || { name: targetFile, type: isScript ? "Script" : "Module" },
      activeGameSchema,
      t
    );

    return { cleanTitle, author, isScript, typeLabel, gameVer, iconName };
  };

  const visibleSelectableNames = React.useMemo(() => {
    if (!isBulkMode) return EMPTY_NAMES;
    return (Array.isArray(finalVisibleMods) ? finalVisibleMods : [])
      .map((m: any) => m?.name)
      .filter((n: any) => Boolean(n));
  }, [isBulkMode, finalVisibleMods]);
  const allVisibleSelected =
    visibleSelectableNames.length > 0 &&
    visibleSelectableNames.every((n: string) => selectedMods?.includes(n));

  const iconWellClass =
    "w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-colors";
  const menuBtnClass =
    "sa-dropdown-item w-full rounded-xl text-left px-2.5 py-2 hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-xs font-bold text-[var(--text)] flex items-center justify-between gap-2.5 transition-all cursor-pointer";

  return (
    <>
      {isBulkMode &&
        !isLocalFolderEditorOpen &&
        !purgeTargetFiles &&
        createPortal(
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[110000] max-w-[calc(100vw-24px)] pointer-events-auto">
            <div className="relative flex flex-col items-end">
              {/* Upward Sibling Flyout Menu (outside sa-floating-glass-pill so Chromium renders full 40px smoked Chameleon glass blur!) */}
              {showBlueprintMenu && (selectedMods?.length || 0) > 0 && (
                <div className="mb-2.5 mr-16 w-68 z-50 pointer-events-auto">
                  <div className="w-full glass-panel portal-glass-fix sa-dropdown-popover rounded-2xl p-2 flex flex-col gap-1 shadow-2xl">
                    <button
                      type="button"
                      onClick={() => {
                        const expanded = resolveExpandedFileNames(selectedMods);
                        if (expanded.length > 0) setSelectedMods(expanded);
                        setShowBlueprintMenu(false);
                        setBulkModal && setBulkModal(true);
                      }}
                      className={menuBtnClass}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`${iconWellClass} text-[var(--accent)]`}>
                          <span className="material-symbols-outlined !text-[15px]">
                            {t("icon_add", "add")}
                          </span>
                        </div>
                        <span className="truncate">
                          {t("context_new_blueprint", "New {Blueprint}")}
                        </span>
                      </div>
                    </button>

                    {activeBlueprintEntry && (
                      <button
                        type="button"
                        onClick={handleBulkRemoveFromActiveBlueprint}
                        className={menuBtnClass}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`${iconWellClass} text-[var(--warning)]`}>
                            <span className="material-symbols-outlined !text-[15px]">
                              {t("icon_do_not_disturb_on", "do_not_disturb_on")}
                            </span>
                          </div>
                          <span className="truncate text-[var(--warning)]">
                            {t("remove_from_blueprint", "{Remove} from {Blueprint}")}
                          </span>
                        </div>
                      </button>
                    )}

                    {validBlueprintEntries.length > 0 && (
                      <>
                        <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
                        <div className="flex flex-col gap-1 max-h-56 overflow-y-auto custom-scrollbar pr-0.5">
                          {validBlueprintEntries.map(({ ps, originalIndex }) => {
                            const isCurrentActive = originalIndex === activePlaySetIndex;
                            return (
                              <button
                                key={`${ps.name}-${originalIndex}`}
                                type="button"
                                onClick={() => handleBulkAddToBlueprintIndex(originalIndex)}
                                className={menuBtnClass}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div
                                    className={`${iconWellClass} ${
                                      isCurrentActive
                                        ? "text-[var(--success)]"
                                        : "text-[var(--accent)]"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined !text-[15px]">
                                      {isCurrentActive
                                        ? t("icon_check", "check")
                                        : t("icon_architecture", "architecture")}
                                    </span>
                                  </div>
                                  <span className="truncate">{ps.name}</span>
                                </div>
                                <span className="text-[10px] font-mono text-[var(--subtext)] opacity-75 shrink-0">
                                  {Array.isArray(ps.mods) ? ps.mods.length : 0}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Single-Row TitleBar / ActionPill-Style Divided WebGL2 Liquid Glass Capsule */}
              <div className="pointer-events-auto glass-panel sa-floating-glass-pill rounded-2xl shadow-2xl divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center h-12 shrink-0 overflow-hidden relative z-20">
                {/* Segment 1: Selection Counter */}
                <div className="h-full px-3.5 flex items-center gap-2.5 shrink-0">
                  <div className="w-7 h-7 rounded-lg border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                    <span className="material-symbols-outlined !text-[16px]">
                      {t("icon_checklist", "checklist")}
                    </span>
                  </div>
                  <div className="flex flex-col justify-center items-start text-left">
                    <span className="text-[7px] font-black tracking-[0.14em] text-[var(--accent)] opacity-85 uppercase leading-none whitespace-nowrap">
                      {t("bulk_shift_select_hint", "Shift+Click Range")}
                    </span>
                    <span className="text-xs font-black tracking-tight text-[var(--text)] leading-tight mt-0.5 whitespace-nowrap tabular-nums">
                      {selectedMods?.length || 0} {t("btn_selected", "Selected")}
                    </span>
                  </div>
                </div>

                {/* Segment 2: Select All / Clear */}
                <button
                  type="button"
                  onClick={() => {
                    if (allVisibleSelected) {
                      setSelectedMods([]);
                    } else {
                      setSelectedMods(visibleSelectableNames);
                    }
                  }}
                  className="relative group/bulkbtn h-full px-3.5 flex items-center gap-1.5 text-xs font-bold text-[var(--text)] hover:text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined !text-[17px]">
                    {allVisibleSelected
                      ? t("icon_deselect", "deselect")
                      : t("icon_select_all", "select_all")}
                  </span>
                  <span className="hidden sm:inline">
                    {allVisibleSelected
                      ? t("clear", "Clear")
                      : `${t("all", "All")} (${visibleSelectableNames.length})`}
                  </span>
                  <HoverTooltip
                    vAlign="top"
                    title={
                      allVisibleSelected
                        ? t("btn_deselect_all", "Deselect All")
                        : `${t("select_all", "Select All")} (${visibleSelectableNames.length})`
                    }
                  />
                </button>

                {/* Segment 3: Quick Equip into Active Blueprint */}
                {activeBlueprintEntry && (
                  <button
                    type="button"
                    disabled={!selectedMods || selectedMods.length === 0}
                    onClick={() => handleBulkAddToBlueprintIndex(activeBlueprintEntry.originalIndex)}
                    className="relative group/bulkbtn h-full px-3.5 flex items-center gap-1.5 text-xs font-bold text-[var(--success)] hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined !text-[17px]">
                      {t("icon_add_circle", "add_circle")}
                    </span>
                    <span className="hidden sm:inline">{t("playsets_btn_equip", "Equip")}</span>
                    <HoverTooltip
                      vAlign="top"
                      variant="success"
                      title={`${t("playsets_btn_equip", "Equip")} • ${activeBlueprintEntry.ps.name}`}
                    />
                  </button>
                )}

                {/* Segment 4: Add to Blueprint Flyout */}
                <button
                  type="button"
                  disabled={!selectedMods || selectedMods.length === 0}
                  onClick={() => setShowBlueprintMenu((v) => !v)}
                  className={`relative group/bulkbtn h-full px-3.5 flex items-center gap-1.5 text-xs font-bold hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                    showBlueprintMenu ? "sa-glass-active text-[var(--accent)]" : "text-[var(--text)] hover:text-[var(--accent)]"
                  }`}
                >
                  <span className="material-symbols-outlined !text-[17px] text-[var(--accent)]">
                    {t("icon_architecture", "architecture")}
                  </span>
                  <span className="hidden sm:inline">{t("term_blueprint", "{Blueprint}")}</span>
                  <span className="material-symbols-outlined !text-[14px] opacity-65">
                    {t("icon_expand_less", "expand_less")}
                  </span>
                  <HoverTooltip
                    vAlign="top"
                    title={t("add_to_blueprint", "Add to {Blueprint}")}
                  />
                </button>

                {/* Segment 5: Add to Local Folder */}
                {setLocalFolderModal && (
                  <button
                    type="button"
                    disabled={!selectedMods || selectedMods.length === 0}
                    onClick={() => setLocalFolderModal(true)}
                    className="relative group/bulkbtn h-full w-11 flex items-center justify-center text-[var(--subtext)] hover:text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                  >
                    <span className="material-symbols-outlined !text-[18px]">
                      {t("icon_create_new_folder", "create_new_folder")}
                    </span>
                    <HoverTooltip
                      vAlign="top"
                      title={t("btn_group_folder", "Add to Local Folder")}
                    />
                  </button>
                )}

                {/* Segment 6: Delete Selected */}
                <button
                  type="button"
                  disabled={!selectedMods || selectedMods.length === 0}
                  onClick={() => {
                    const folderIds = resolveSelectedLocalFolderIds(selectedMods || []);
                    const files = resolveExpandedFileNames(selectedMods || []);
                    if (files.length === 0 && folderIds.length > 0 && onDeleteLocalFolders) {
                      onDeleteLocalFolders(folderIds);
                      setIsBulkMode(false);
                      setSelectedMods([]);
                      return;
                    }
                    if (files.length === 0) return;
                    setPendingLocalFolderDeletes(folderIds);
                    setPurgeTargetFiles(
                      files.map((file) => ({ file, name: file }))
                    );
                  }}
                  className="relative group/bulkbtn h-full w-11 flex items-center justify-center text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_delete_forever", "delete_forever")}
                  </span>
                  <HoverTooltip
                    vAlign="top"
                    variant="danger"
                    title={t("btn_purge_selected", "{Delete} Selected")}
                  />
                </button>

                {/* Segment 7: Exit Selection Mode */}
                <button
                  type="button"
                  onClick={() => {
                    setShowBlueprintMenu(false);
                    setIsBulkMode(false);
                    setSelectedMods([]);
                  }}
                  aria-label={t("close", "Close")}
                  className="relative group/bulkbtn h-full w-11 flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] transition-colors cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_close", "close")}
                  </span>
                  <HoverTooltip
                    vAlign="top"
                    title={t("btn_cancel_selection", "Cancel Selection")}
                  />
                </button>
              </div>
            </div>
          </div>,
          document.getElementById("sa-portals") || document.body
        )}

      {purgeTargetFiles && (
        <SidePanel
          isOpen={true}
          onClose={() => setPurgeTargetFiles(null)}
          title={
            !isBulkMode || selectedMods.length === 0
              ? t("btn_purge_folder", "{Delete} Archives")
              : t("btn_purge_selected", "{Delete} Selected")
          }
          subtitle={t("confirm_mass_purge_archive", "Confirm permanent deletion from Vault")}
          icon={t("icon_delete_forever", "delete_forever")}
          iconColorClass="text-[var(--danger)]"
          widthClass="w-[90vw] md:w-[720px]"
          backdropZ="z-[15000]"
          panelZ="z-[15001]"
          ambientGlows={
            <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-[var(--danger)] opacity-10 blur-[120px] rounded-full pointer-events-none" />
          }
          headerActions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_delete_forever", "delete_forever")}
                tooltip={t("btn_purge_folder", "{Delete} Archives")}
                variant="danger"
                onClick={executePurge}
              />
            </PanelHeaderGroup>
          }
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t("icon_delete_forever", "delete_forever")}
              overline={t("purge", "Permanent Deletion")}
              title={
                !isBulkMode || selectedMods.length === 0
                  ? t("btn_purge_folder", "{Delete} Archives")
                  : t("btn_purge_selected", "{Delete} Selected")
              }
              description={t(
                "confirm_mass_purge_archive",
                "Review the artifacts queued for permanent removal from your local Vault."
              )}
              badge={`${purgeTargetFiles.length} ${t("term_mods", "Items")}`}
              badgeIcon={t("icon_inventory_2", "inventory_2")}
              variant="danger"
            >
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <ActionButton
                  variant="glass"
                  icon={t("icon_close", "close")}
                  label={t("cancel", "Cancel")}
                  onClick={() => setPurgeTargetFiles(null)}
                />
                <ActionButton
                  variant="danger"
                  icon={t("icon_delete_forever", "delete_forever")}
                  label={
                    !isBulkMode || selectedMods.length === 0
                      ? t("btn_purge_folder", "{Delete} Archives")
                      : t("btn_purge_selected", "{Delete} Selected")
                  }
                  onClick={executePurge}
                />
              </div>
            </SidePanelHeroCard>

            <UniversalGroup
              title={`${t("btn_purge_selected", "{Delete} Selected")} (${purgeTargetFiles.length})`}
              icon={t("icon_delete", "delete")}
              headerColorClass="text-[var(--danger)]"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[460px] overflow-y-auto custom-scrollbar pr-1">
                {purgeTargetFiles.map((target: any) => {
                  const meta = resolvePurgeItemMeta(target);
                  return (
                    <div
                      key={target.file}
                      onClick={() => openModDossier(target.file)}
                      className="flex flex-col justify-between gap-3 p-3.5 glass-panel rounded-2xl border border-[color-mix(in_srgb,var(--danger)_24%,rgba(255,255,255,0.12))] hover:border-[color-mix(in_srgb,var(--danger)_50%,transparent)] transition-all cursor-pointer group"
                    >
                      {/* Top Row: Liquid Glass Icon Well + Clean Title & Subtitle */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--danger)] flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined !text-[20px]">
                            {meta.iconName}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                          <span className="text-sm font-black text-[var(--text)] tracking-tight leading-snug truncate group-hover:text-[var(--danger)] transition-colors">
                            {meta.cleanTitle}
                          </span>
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--subtext)] min-w-0">
                            <span className="truncate">{meta.author}</span>
                            <span className="opacity-40 shrink-0">•</span>
                            <span className="opacity-85 shrink-0">{meta.typeLabel}</span>
                          </div>
                        </div>
                      </div>

                      {/* Bottom Status & Action Bar */}
                      <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--subtext)]">
                              {meta.isScript
                                ? t("icon_terminal", "terminal")
                                : t("icon_deployed_code", "deployed_code")}
                            </span>
                            <span>{meta.typeLabel}</span>
                          </span>
                          {meta.gameVer && meta.gameVer !== "Unknown" && (
                            <span className={VAULT_CHIP_CLASS}>
                              <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--danger)]">
                                {t("icon_sports_esports", "sports_esports")}
                              </span>
                              <span>{meta.gameVer}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openModDossier(target.file);
                            }}
                            className="relative group/actionbtn w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[var(--accent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all cursor-pointer shrink-0"
                          >
                            <span className="material-symbols-outlined !text-[15px]">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              className="z-[100] !right-0 !translate-x-0 !left-auto"
                              title={t("btn_inspect", "Inspect {Mod}")}
                              icon={t("icon_open_in_new", "open_in_new")}
                            />
                          </button>
                          {purgeTargetFiles.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = purgeTargetFiles.filter(
                                  (p: any) => p.file !== target.file
                                );
                                setPurgeTargetFiles(next.length > 0 ? next : null);
                              }}
                              className="relative group/actionbtn w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[var(--warning)] text-[var(--subtext)] hover:text-[var(--warning)] flex items-center justify-center transition-all cursor-pointer shrink-0"
                            >
                              <span className="material-symbols-outlined !text-[15px]">
                                {t("icon_close", "close")}
                              </span>
                              <HoverTooltip
                                className="z-[100] !right-0 !translate-x-0 !left-auto"
                                title={t("btn_remove", "{Remove}")}
                                icon={t("icon_close", "close")}
                              />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {activeTier3Conflict && (
        <div className="z-[9999] relative">
          <ConflictResolutionSidebar
            conflict={activeTier3Conflict}
            onClose={() => setActiveTier3Conflict(null)}
            onVault={() => { }}
            onOverride={(winnerName, modPair) => {
              applyConflictOverride(winnerName, modPair, playSets[activePlaySetIndex]?.name);
            }}
          />
        </div>
      )}
    </>
  );
});
