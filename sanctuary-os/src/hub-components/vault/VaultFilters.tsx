import React from 'react';
import { ActionPill, getKnownDlcCatalog, mapDlcCode, resolveModHighlanderSlot } from "../../shared";
import { useStore } from "../../store";
import { useModalStore } from "../../store/modalStore";

function FilterSection({ title, options, value, onChange, t }: any) {
  if (!options || options.length === 0) return null;
  return (
    <div className="flex flex-col mb-4 w-full last:mb-0">
      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-90 mb-2.5 px-1.5 flex items-center gap-2">
        <span className="text-[var(--text)] opacity-90">{title}</span>
        <div className="h-px bg-gradient-to-r from-[color-mix(in_srgb,var(--accent)_30%,transparent)] via-[color-mix(in_srgb,var(--text)_12%,transparent)] to-transparent flex-1"></div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {options.map((opt: any) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              onClick={() => onChange(opt.id)}
              className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
                active ? "is-selected font-bold" : "font-semibold"
              }`}
            >
              <span className="truncate flex items-center gap-2 min-w-0">
                {opt.label}
              </span>
              {active && (
                <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                  {t ? t("icon_check", "check") : ""}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

let _cachedHighlanderSlotsRef: {
  displayModList: any;
  activeWorkspaceId: any;
  slots: Array<{ id: string; label: string }>;
} | null = null;

export const VaultFilters = React.memo(function VaultFilters({
  t,
  searchQuery,
  setSearchQuery,
  activeCategory,
  setActiveCategory,
  activeSubType,
  setActiveSubType,
  exclusiveSlotFilter = "ALL",
  setExclusiveSlotFilter,
  dlcFilter = "ALL",
  setDlcFilter,
  displayModList,
  activeGameSchema,
  filterSource = "ALL",
  setFilterSource,
  filterStatus,
  setFilterStatus,
  equipFilter,
  hideGhostCards,
  setHideGhostCards,
  vaultLayout,
  setVaultLayout,
  onCreateLocalFolder,
  emptyLocalNodeCount = 0,
  onClearEmptyLocalNodes,
  onOpenVersionPool,
  onOpenDlcManager,
  isBulkMode,
  setIsBulkMode,
  setSelectedMods
}: any) {
  const modCategories = useStore((s) => s.modCategories);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);

  const availableHighlanderSlots = React.useMemo(() => {
    if (
      _cachedHighlanderSlotsRef &&
      _cachedHighlanderSlotsRef.displayModList === displayModList &&
      _cachedHighlanderSlotsRef.activeWorkspaceId === activeWorkspaceId
    ) {
      return _cachedHighlanderSlotsRef.slots;
    }
    const slotMap = new Map<string, string>();
    const list = Array.isArray(displayModList) ? displayModList : [];
    for (const m of list) {
      if (!m) continue;
      const topSlot = resolveModHighlanderSlot(m);
      if (topSlot?.key && !slotMap.has(topSlot.key)) {
        slotMap.set(topSlot.key, topSlot.name);
      }
      if (Array.isArray(m.flavors)) {
        for (const fl of m.flavors) {
          const fSlot = resolveModHighlanderSlot(fl);
          if (fSlot?.key && !slotMap.has(fSlot.key)) {
            slotMap.set(fSlot.key, fSlot.name);
          }
        }
      }
    }
    const slots = Array.from(slotMap.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, label]) => ({ id, label }));
    _cachedHighlanderSlotsRef = { displayModList, activeWorkspaceId, slots };
    return slots;
  }, [displayModList, activeWorkspaceId]);

  const { knownDlcCatalog, dlcCategories } = React.useMemo(() => {
    const catalog = getKnownDlcCatalog(activeWorkspaceId || "default");
    const categories = Array.from(
      new Set(
        catalog
          .map((d) => String(d.type || "").trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    return { knownDlcCatalog: catalog, dlcCategories: categories };
  }, [displayModList, activeWorkspaceId]);

  const FilterContent = React.useMemo(() => {
    const activeSchemaCategory = modCategories.find((c: any) => c.id === activeCategory);
    const subcats = activeSchemaCategory?.subcategories || [];
    const activeSpecificDlcOption =
      typeof dlcFilter === "string" && dlcFilter.toUpperCase().startsWith("DLC:")
        ? (() => {
            const packId = dlcFilter.slice(4).trim().toUpperCase();
            return {
              id: `DLC:${packId}`,
              label: `${mapDlcCode(packId, activeWorkspaceId || "default")} (#${packId})`,
            };
          })()
        : null;

    return (
      <div className="flex flex-col w-[520px] p-4 max-w-[calc(100vw-40px)] max-h-[75vh] overflow-y-auto custom-scrollbar text-left">
        {setFilterSource && (
          <FilterSection
            t={t}
            title={t("filter_sync_source", "Sync Source")}
            value={filterSource}
            onChange={(val: string) => setFilterSource(val)}
            options={[
              { id: "ALL", label: t("filter_all", "All") },
              { id: "NEXUS", label: t("badge_source_nexus", "{Nexus}") },
              { id: "EDGE", label: t("badge_source_edge", "Edge") },
              { id: "LOCAL", label: t("badge_source_local", "Local") },
              { id: "SANDBOX", label: t("filter_dev", "Sandbox") },
              { id: "LOCAL_FOLDERS", label: t("local_folders", "Local Folders") },
            ]}
          />
        )}

        <FilterSection
          t={t}
          title={t("filter_category", "Filter Category")}
          value={activeCategory}
          onChange={(val: string) => { setActiveCategory(val); setActiveSubType("ALL"); }}
          options={[
            { id: "ALL", label: t("filter_all", "All") },
            ...(modCategories.map((cat: any) => ({
              id: cat.id,
              label: t(cat.lexicon_key || "", cat.label || cat.id)
            })) || [])
          ]}
        />

        {subcats.length > 0 && (
          <FilterSection
            t={t}
            title={t("filter_subtype", "Subtype")}
            value={activeSubType}
            onChange={(val: string) => setActiveSubType(val)}
            options={[
              { id: "ALL", label: t("filter_all", "All") },
              ...subcats.map((sub: any) => ({
                id: sub.id,
                label: t(sub.lexicon_key, sub.id)
              }))
            ]}
          />
        )}

        <FilterSection
          t={t}
          title={t("filter_status", "Filter Status")}
          value={filterStatus}
          onChange={(val: string) => setFilterStatus(val)}
          options={[
            { id: "ALL", label: t("filter_all", "All") },
            { id: "stable", label: t("status_stable", "Stable") },
            { id: "unstable", label: t("label_unstable", "Unstable") },
            { id: "corrupted", label: t("status_corrupted", "Broken") },
            { id: "outdated", label: t("badge_outdated", "Outdated") },
            { id: "unrated", label: t("status_unrated", "Unrated") },
            { id: "missing_lab", label: t("filter_missing_lab", "Missing {Lab} Report") },
            { id: "missing_deps", label: t("missing_artifacts", "Missing {Mods}") },
          ]}
        />

        {setDlcFilter && (knownDlcCatalog.length > 0 || dlcFilter !== "ALL") && (
          <FilterSection
            t={t}
            title={t("filter_required_dlc", "Required DLC")}
            value={dlcFilter}
            onChange={(val: string) => setDlcFilter(val)}
            options={[
              { id: "ALL", label: t("filter_all", "All") },
              { id: "BASE_ONLY", label: t("dlc_filter_base_only", "Base Game Only") },
              { id: "ANY_DLC", label: t("dlc_filter_any_dlc", "Requires Any DLC") },
              { id: "MISSING_DLC", label: t("missing_dlc", "Missing DLC") },
              ...dlcCategories.map((cat) => ({
                id: `TYPE:${cat}`,
                label: cat,
              })),
              ...(activeSpecificDlcOption ? [activeSpecificDlcOption] : []),
            ]}
          />
        )}

        {setExclusiveSlotFilter && (availableHighlanderSlots.length > 0 || exclusiveSlotFilter !== "ALL") && (
          <FilterSection
            t={t}
            title={t("highlander_exclusive_slot", "Exclusive Slot")}
            value={exclusiveSlotFilter}
            onChange={(val: string) => setExclusiveSlotFilter(val)}
            options={[
              { id: "ALL", label: t("filter_all", "All") },
              { id: "ANY_SLOT", label: t("highlander_exclusive_slots", "Exclusive Slots") },
              ...availableHighlanderSlots,
            ]}
          />
        )}
      </div>
    );
  }, [activeCategory, activeSubType, activeGameSchema, modCategories, activeWorkspaceId, filterSource, filterStatus, exclusiveSlotFilter, dlcFilter, availableHighlanderSlots, knownDlcCatalog, dlcCategories, setActiveCategory, setActiveSubType, setFilterSource, setFilterStatus, setExclusiveSlotFilter, setDlcFilter, t]);

  const actions = React.useMemo(() => {
    const list: any[] = [
      {
        id: "layout",
        icon: <span className="material-symbols-outlined !text-[20px] sm:!text-[20px]">{vaultLayout === "standard" ? t("icon_view_module", "view_module") : vaultLayout === "compact" ? t("icon_grid_view", "grid_view") : t("icon_view_list", "view_list")}</span>,
        label: t("layout_toggle", "Toggle Layout"),
        onClick: () => {
          if (vaultLayout === "standard") setVaultLayout("compact");
          else if (vaultLayout === "compact") setVaultLayout("list");
          else setVaultLayout("standard");
        }
      }
    ];

    if (setIsBulkMode) {
      list.push({
        id: "bulk_select",
        icon: (
          <span
            className={`material-symbols-outlined !text-[20px] sm:!text-[20px] ${
              isBulkMode ? "text-[var(--accent)]" : ""
            }`}
          >
            {isBulkMode
              ? t("icon_checklist_rtl", "checklist_rtl")
              : t("icon_checklist", "checklist")}
          </span>
        ),
        label: isBulkMode
          ? t("btn_cancel_selection", "Cancel Selection")
          : t("btn_select_assets", "Select Assets"),
        activeClassName: isBulkMode
          ? "sa-glass-active !text-[var(--accent)] !opacity-100"
          : "",
        onClick: () => {
          const next = !isBulkMode;
          setIsBulkMode(next);
          if (!next && setSelectedMods) setSelectedMods([]);
        },
      });
    }

    if (onCreateLocalFolder) {
      list.push({
        id: "create_node",
        icon: <span className="material-symbols-outlined !text-[20px] sm:!text-[20px]">{t("icon_add_circle", "add_circle")}</span>,
        label: t("btn_create_node", "New Node"),
        onClick: () => { setSelectedMods && setSelectedMods([]); onCreateLocalFolder(); }
      });
    }

    if (onClearEmptyLocalNodes && emptyLocalNodeCount > 0) {
      list.push({
        id: "clear_empty_nodes",
        icon: (
          <span className="material-symbols-outlined !text-[20px] sm:!text-[20px] text-[var(--warning)]">
            {t("icon_delete_sweep", "delete_sweep")}
          </span>
        ),
        label: `${t("vault_clear_empty_nodes", "Clear Empty Nodes")} (${emptyLocalNodeCount})`,
        onClick: () => onClearEmptyLocalNodes(),
      });
    }

    if (onOpenVersionPool) {
      list.push({
        id: "version_pool",
        icon: <span className="material-symbols-outlined !text-[20px] sm:!text-[20px]">{t("icon_history", "history")}</span>,
        label: t("version_pool_title", "{Mod} Version {Backups}"),
        onClick: () => onOpenVersionPool()
      });
    }

    list.push({
      id: "dlc_manager",
      icon: <span className="material-symbols-outlined !text-[20px] sm:!text-[20px]">{t("icon_extension", "extension")}</span>,
      label: t("dlc_manager_title", "DLC Manager"),
      onClick: () => {
        if (onOpenDlcManager) onOpenDlcManager();
        else useModalStore.getState().setIsDlcManagerOpen(true);
      },
    });

    if (equipFilter === "ALL" || equipFilter === "EQUIPPED" || equipFilter === "UNEQUIPPED") {
      list.push({
        id: "hide_ghosts",
        icon: <span className={`material-symbols-outlined !text-[20px] sm:!text-[20px] ${hideGhostCards ? 'text-[var(--success)]' : ''}`}>{hideGhostCards ? t("icon_visibility_off", "visibility_off") : t("icon_visibility", "visibility")}</span>,
        label: t("btn_hide_ghosts", "Only Show Eligible"),
        activeClassName: hideGhostCards ? 'sa-glass-active !text-[var(--success)] !opacity-100' : '',
        onClick: () => setHideGhostCards(!hideGhostCards)
      });
    }

    return list;
  }, [vaultLayout, setVaultLayout, isBulkMode, setIsBulkMode, onCreateLocalFolder, emptyLocalNodeCount, onClearEmptyLocalNodes, onOpenVersionPool, onOpenDlcManager, setSelectedMods, equipFilter, hideGhostCards, setHideGhostCards, t]);

  return (
    <ActionPill
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      searchPlaceholder={t("search_ph", "Search {mods}...")}
      primaryPopover={{
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        content: FilterContent
      }}
      actions={actions}
    />
  );
});
