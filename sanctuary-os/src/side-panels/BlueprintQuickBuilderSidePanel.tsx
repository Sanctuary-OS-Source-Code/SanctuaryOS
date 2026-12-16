import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionPill,
  CustomDropdown,
  DashboardStatTile,
  deduplicateBlueprintArtifacts,
  EmptyState,
  formatDisplayName,
  getModIcon,
  isScriptExtension,
  isVaultArtifactVisible,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  stripPriorityTierPrefix,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { formatCleanModTitle } from "./CommandIncompatiblePanel";
import { useVirtualWindow } from "../hooks/useVirtualWindow";

interface QuickBuilderCatalogEntry {
  key: string;
  cleanTitle: string;
  author: string;
  category: string;
  icon: string;
  imageUrl?: string;
  fileNames: string[];
  lowerFileNames: string[];
  moduleCount: number;
  searchText: string;
}

export interface BlueprintQuickBuilderSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  targetBlueprintName: string | null;
  onSelectBlueprintName?: (name: string) => void;
  playSets: any[];
  setPlaySets: (sets: any[]) => void;
  activeSetName?: string;
  equipPlaySet?: (name: string, overrideSets?: any[]) => void;
  modList: any[];
}

export function BlueprintQuickBuilderSidePanel({
  isOpen,
  onClose,
  targetBlueprintName,
  onSelectBlueprintName,
  playSets,
  setPlaySets,
  activeSetName,
  equipPlaySet,
  modList,
}: BlueprintQuickBuilderSidePanelProps) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const modCategories = useStore((s) => s.modCategories);

  const [equipScope, setEquipScope] = useState<"ALL" | "EQUIPPED" | "UNEQUIPPED">("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const lastClickedIdxRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery("");
    setCategoryFilter("ALL");
    setEquipScope("ALL");
    lastClickedIdxRef.current = null;
  }, [isOpen, targetBlueprintName]);

  const safePlaySets = useMemo(
    () =>
      (Array.isArray(playSets) ? playSets : []).filter(
        (s: any) =>
          s &&
          typeof s.name === "string" &&
          Boolean(s.name.trim()) &&
          !String(s.id || "").startsWith("f_") &&
          !Array.isArray(s.items)
      ),
    [playSets]
  );

  const targetSet = useMemo(() => {
    if (safePlaySets.length === 0) return null;
    if (targetBlueprintName) {
      const exact = safePlaySets.find((s: any) => s.name === targetBlueprintName);
      if (exact) return exact;
    }
    if (activeSetName) {
      const active = safePlaySets.find((s: any) => s.name === activeSetName);
      if (active) return active;
    }
    return safePlaySets[0];
  }, [safePlaySets, targetBlueprintName, activeSetName]);

  const equippedLookup = useMemo(() => {
    const set = new Set<string>();
    const mods = Array.isArray(targetSet?.mods) ? targetSet.mods : [];
    for (let i = 0; i < mods.length; i++) {
      const raw = mods[i];
      const name = typeof raw === "string" ? raw : String(raw?.name || raw?.path || "");
      if (!name) continue;
      const low = name.toLowerCase();
      set.add(low);
      const stripped = stripPriorityTierPrefix(name, activeGameSchema);
      if (stripped) set.add(stripped.toLowerCase());
      const base = (name.split(/[\\/]/).pop() || "").toLowerCase();
      if (base) set.add(base);
    }
    return set;
  }, [targetSet?.mods, activeGameSchema]);

  const catalogEntries = useMemo<QuickBuilderCatalogEntry[]>(() => {
    if (!isOpen) return [];
    const list = Array.isArray(modList) ? modList : [];
    const unknownAuthor = t("unknown", "Unknown");
    const entries: QuickBuilderCatalogEntry[] = [];
    const seenKeys = new Set<string>();

    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      const rawName = String(m.name || "");
      if (rawName.startsWith("LOCAL_SET_") || rawName.startsWith("SET_")) continue;

      let fileNames: string[] = [];
      if (m.isVirtual && Array.isArray(m.flavors) && m.flavors.length > 0) {
        for (let j = 0; j < m.flavors.length; j++) {
          const fn = String(m.flavors[j]?.name || "");
          if (
            fn &&
            !fn.startsWith("FOLDER_") &&
            !fn.startsWith("LOCAL_SET_") &&
            isVaultArtifactVisible(fn, activeGameSchema)
          ) {
            fileNames.push(fn);
          }
        }
      } else if (
        rawName &&
        !rawName.startsWith("FOLDER_") &&
        isVaultArtifactVisible(rawName, activeGameSchema)
      ) {
        fileNames = [rawName];
      }

      if (fileNames.length === 0) continue;
      const entryKey = String(m.hash || m.dbId || rawName || i);
      if (seenKeys.has(entryKey)) continue;
      seenKeys.add(entryKey);

      const rawDisp = formatDisplayName(m.displayName || m.meta_name || rawName);
      const cleanTitle = formatCleanModTitle(rawDisp) || rawDisp;
      const rawAuthor = m.author || m.meta_author || "";
      const author =
        !rawAuthor || String(rawAuthor).trim().toLowerCase() === "unknown"
          ? unknownAuthor
          : String(rawAuthor).trim();
      const rawCat = String(m.category_override || m.category || m.subType || "").trim();
      const isScript = isScriptExtension(fileNames[0], activeGameSchema);
      const category =
        rawCat && !/^(package|module|artifact|unknown|local)$/i.test(rawCat)
          ? rawCat
          : isScript
            ? "Script"
            : "Module";
      const icon = getModIcon(m, activeGameSchema, t);
      const rawImg = m.image_url || m.imageUrl || m.meta_image;
      const imageUrl =
        rawImg && String(rawImg) !== "null" && String(rawImg).trim() !== ""
          ? String(rawImg)
          : undefined;
      const lowerFileNames = fileNames.map((fn) => fn.toLowerCase());

      entries.push({
        key: entryKey,
        cleanTitle,
        author,
        category,
        icon,
        imageUrl,
        fileNames,
        lowerFileNames,
        moduleCount: fileNames.length,
        searchText: `${cleanTitle} ${author} ${category} ${fileNames.join(" ")}`.toLowerCase(),
      });
    }

    entries.sort((a, b) => a.cleanTitle.localeCompare(b.cleanTitle));
    return entries;
  }, [isOpen, modList, activeGameSchema, t]);

  const isEntryEquipped = useCallback(
    (entry: QuickBuilderCatalogEntry) => {
      for (let i = 0; i < entry.lowerFileNames.length; i++) {
        const fn = entry.lowerFileNames[i];
        const base = fn.split(/[\\/]/).pop() || fn;
        if (equippedLookup.has(fn) || equippedLookup.has(base)) return true;
      }
      return false;
    },
    [equippedLookup]
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < catalogEntries.length; i++) {
      if (catalogEntries[i].category) set.add(catalogEntries[i].category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [catalogEntries]);

  const equippedTotalCount = useMemo(() => {
    let c = 0;
    for (let i = 0; i < catalogEntries.length; i++) {
      if (isEntryEquipped(catalogEntries[i])) c++;
    }
    return c;
  }, [catalogEntries, isEntryEquipped]);

  const filteredEntries = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const out: QuickBuilderCatalogEntry[] = [];

    for (let i = 0; i < catalogEntries.length; i++) {
      const entry = catalogEntries[i];
      if (categoryFilter !== "ALL" && entry.category !== categoryFilter) continue;

      const eq = isEntryEquipped(entry);
      if (equipScope === "EQUIPPED" && !eq) continue;
      if (equipScope === "UNEQUIPPED" && eq) continue;

      if (tokens.length > 0) {
        let match = true;
        for (let k = 0; k < tokens.length; k++) {
          if (!entry.searchText.includes(tokens[k])) {
            match = false;
            break;
          }
        }
        if (!match) continue;
      }
      out.push(entry);
    }
    return out;
  }, [catalogEntries, categoryFilter, equipScope, deferredSearch, isEntryEquipped]);

  const { filteredEquippedCount, filteredUnequippedCount } = useMemo(() => {
    let eq = 0;
    let uneq = 0;
    for (let i = 0; i < filteredEntries.length; i++) {
      if (isEntryEquipped(filteredEntries[i])) eq++;
      else uneq++;
    }
    return { filteredEquippedCount: eq, filteredUnequippedCount: uneq };
  }, [filteredEntries, isEntryEquipped]);

  const virtual = useVirtualWindow({
    count: isOpen ? filteredEntries.length : 0,
    estimateSize: 118,
    gap: 12,
    overscan: 2,
    threshold: 20,
  });

  const visibleEntries = useMemo(
    () =>
      virtual.isVirtualized
        ? filteredEntries.slice(virtual.startIndex, virtual.endIndex)
        : filteredEntries,
    [filteredEntries, virtual.isVirtualized, virtual.startIndex, virtual.endIndex]
  );

  const commitBlueprintModsMutation = useCallback(
    (mutateMods: (existingMods: any[]) => any[]) => {
      if (!targetSet) return;
      const nextSets = (Array.isArray(playSets) ? playSets : []).map((s: any) => {
        if (s?.name !== targetSet.name) return s;
        const existing = Array.isArray(s.mods) ? s.mods : [];
        return {
          ...s,
          mods: deduplicateBlueprintArtifacts(mutateMods(existing)),
        };
      });
      setPlaySets(nextSets);
      if (activeSetName && targetSet.name === activeSetName && equipPlaySet) {
        equipPlaySet(targetSet.name, nextSets);
      }
    },
    [targetSet, playSets, setPlaySets, activeSetName, equipPlaySet]
  );

  const toggleEntriesBatch = useCallback(
    (entriesToToggle: QuickBuilderCatalogEntry[], shouldEquip: boolean) => {
      if (entriesToToggle.length === 0) return;
      if (shouldEquip) {
        const toAdd: string[] = [];
        for (let i = 0; i < entriesToToggle.length; i++) {
          toAdd.push(...entriesToToggle[i].fileNames);
        }
        commitBlueprintModsMutation((existing) => [...existing, ...toAdd]);
      } else {
        const removeLower = new Set<string>();
        for (let i = 0; i < entriesToToggle.length; i++) {
          for (const fn of entriesToToggle[i].lowerFileNames) {
            removeLower.add(fn);
            const base = fn.split(/[\\/]/).pop() || fn;
            if (base) removeLower.add(base);
          }
        }
        commitBlueprintModsMutation((existing) =>
          existing.filter((raw: any) => {
            const name = typeof raw === "string" ? raw : String(raw?.name || raw?.path || "");
            const low = name.toLowerCase();
            const stripped = stripPriorityTierPrefix(name, activeGameSchema).toLowerCase();
            const base = (low.split(/[\\/]/).pop() || "").toLowerCase();
            return (
              !removeLower.has(low) &&
              !removeLower.has(stripped) &&
              !removeLower.has(base)
            );
          })
        );
      }
    },
    [commitBlueprintModsMutation, activeGameSchema]
  );

  if (!isOpen || !targetSet) return null;

  const isActiveDeployed = Boolean(activeSetName && targetSet.name === activeSetName);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("bp_quick_builder_title", "Quick-Build {Blueprint}")}
      subtitle={t(
        "bp_quick_builder_sub",
        "Search, filter, and batch-toggle {Vault} {mods} into this {Blueprint}"
      )}
      icon={t("icon_playlist_add_check", "playlist_add_check")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[92vw] md:w-[760px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_check", "check")}
            tooltip={t("btn_done", "Done")}
            variant="accent"
            onClick={onClose}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-10 w-full">
        <SidePanelHeroCard
          icon={
            isActiveDeployed
              ? t("icon_verified_user", "verified_user")
              : t("icon_playlist_add_check", "playlist_add_check")
          }
          overline={
            isActiveDeployed
              ? t("btn_deployed", "Deployed")
              : t("term_blueprint", "{Blueprint}")
          }
          title={targetSet.name}
          description={t(
            "bp_quick_builder_hero_desc",
            "Click any card to toggle, Shift+Click to toggle a range, or batch-add entire filtered searches in one click."
          )}
          badge={`${equippedTotalCount} / ${catalogEntries.length} ${t("term_mods", "{Mods}")}`}
          badgeIcon={t("icon_extension", "extension")}
          variant={isActiveDeployed ? "success" : "accent"}
        >
          {safePlaySets.length > 1 && onSelectBlueprintName && (
            <div className="pt-1">
              <CustomDropdown
                disableTint={true}
                flat={true}
                variant="pill"
                value={targetSet.name}
                onChange={(vals: string[]) => {
                  if (vals[0]) onSelectBlueprintName(vals[0]);
                }}
                options={safePlaySets.map((s: any) => ({
                  id: s.name,
                  label:
                    s.name === activeSetName
                      ? `${s.name} (${t("active", "Active")})`
                      : s.name,
                }))}
              />
            </div>
          )}
        </SidePanelHeroCard>

        <SidePanelFilterBar className="grid-cols-3 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_apps", "apps")}
            label={t("filter_all", "All")}
            number={catalogEntries.length}
            isActive={equipScope === "ALL"}
            onClick={() => {
              setEquipScope("ALL");
              lastClickedIdxRef.current = null;
            }}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_check_circle", "check_circle")}
            label={t("filter_in_blueprint", "In {Blueprint}")}
            number={equippedTotalCount}
            colorClass="text-[var(--success)]"
            isActive={equipScope === "EQUIPPED"}
            onClick={() => {
              setEquipScope("EQUIPPED");
              lastClickedIdxRef.current = null;
            }}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_radio_button_unchecked", "radio_button_unchecked")}
            label={t("filter_not_equipped", "Not Equipped")}
            number={Math.max(0, catalogEntries.length - equippedTotalCount)}
            colorClass="text-[var(--subtext)]"
            isActive={equipScope === "UNEQUIPPED"}
            onClick={() => {
              setEquipScope("UNEQUIPPED");
              lastClickedIdxRef.current = null;
            }}
          />
        </SidePanelFilterBar>

        <ActionPill
          searchQuery={searchQuery}
          setSearchQuery={(v: string) => {
            setSearchQuery(v);
            lastClickedIdxRef.current = null;
          }}
          searchPlaceholder={t("search_ph", "Search {mods}...")}
          className="!w-full !max-w-full"
          primaryPopover={
            availableCategories.length > 1
              ? {
                  icon: t("icon_tune", "tune"),
                  label: t("filters", "Filters"),
                  content: (
                    <div className="flex flex-col w-[360px] max-w-[calc(100vw-48px)] p-4 text-left gap-2.5">
                      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-85 px-1">
                        {t("filter_category", "Filter Category")}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto custom-scrollbar pr-0.5">
                        {[
                          { id: "ALL", label: t("filter_all", "All") },
                          ...availableCategories.map((cat) => {
                            const schemaCat = (modCategories || []).find(
                              (c: any) =>
                                String(c.id).toLowerCase() === cat.toLowerCase() ||
                                String(c.label || "").toLowerCase() === cat.toLowerCase()
                            );
                            return {
                              id: cat,
                              label: schemaCat
                                ? t(schemaCat.lexicon_key || "", schemaCat.label || cat)
                                : cat === "Script"
                                  ? t("type_script", "Script")
                                  : cat === "Module"
                                    ? t("type_package", "Module")
                                    : cat,
                            };
                          }),
                        ].map((opt) => {
                          const active = categoryFilter === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setCategoryFilter(opt.id);
                                lastClickedIdxRef.current = null;
                              }}
                              className={`sa-dropdown-item flex items-center justify-between gap-2 px-3 py-2 text-[11px] capitalize text-left cursor-pointer ${
                                active ? "is-selected font-bold" : "font-semibold"
                              }`}
                            >
                              <span className="truncate">{opt.label}</span>
                              {active && (
                                <span className="material-symbols-outlined !text-[14px] text-[var(--accent)] shrink-0">
                                  {t("icon_check", "check")}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ),
                }
              : undefined
          }
        />

        <UniversalGroup
          title={`${t("vault_title", "Your {Vault}")} (${filteredEntries.length})`}
          icon={t("icon_inventory_2", "inventory_2")}
          headerActions={
            filteredEntries.length > 0 ? (
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {filteredUnequippedCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleEntriesBatch(
                        filteredEntries.filter((e) => !isEntryEquipped(e)),
                        true
                      )
                    }
                    className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--success)_45%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--success)] flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_done_all", "done_all")}
                    </span>
                    <span>
                      {t("ql_add", "Add")} {t("all", "All")} ({filteredUnequippedCount})
                    </span>
                  </button>
                )}
                {filteredEquippedCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleEntriesBatch(
                        filteredEntries.filter((e) => isEntryEquipped(e)),
                        false
                      )
                    }
                    className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--warning)_45%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--warning)] flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_remove_done", "remove_done")}
                    </span>
                    <span>
                      {t("btn_remove", "{Remove}")} ({filteredEquippedCount})
                    </span>
                  </button>
                )}
              </div>
            ) : undefined
          }
        >
          {filteredEntries.length === 0 ? (
            <EmptyState
              icon={t("icon_search_off", "search_off")}
              title={t("no_matches_found", "No matching {mods} found.")}
              minHeightClass="min-h-[180px]"
            />
          ) : (
            <div ref={virtual.containerRef} className="w-full">
              {virtual.topPadding > 0 && (
                <div style={{ height: virtual.topPadding }} aria-hidden="true" />
              )}
              <div
                ref={virtual.gridRef}
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              >
                {visibleEntries.map((entry, sliceIdx) => {
                  const absIdx = virtual.isVirtualized
                    ? virtual.startIndex + sliceIdx
                    : sliceIdx;
                  const equipped = isEntryEquipped(entry);

                  return (
                    <div
                      key={entry.key}
                      onClick={(e) => {
                        if (
                          e.shiftKey &&
                          lastClickedIdxRef.current !== null &&
                          lastClickedIdxRef.current !== absIdx
                        ) {
                          const start = Math.min(lastClickedIdxRef.current, absIdx);
                          const end = Math.max(lastClickedIdxRef.current, absIdx);
                          const slice = filteredEntries.slice(start, end + 1);
                          toggleEntriesBatch(slice, !equipped);
                        } else {
                          lastClickedIdxRef.current = absIdx;
                          toggleEntriesBatch([entry], !equipped);
                        }
                      }}
                      className={`flex flex-col justify-between gap-3 p-3.5 glass-panel rounded-2xl border text-left transition-colors cursor-pointer group/qbcard min-w-0 ${
                        equipped
                          ? "sa-glass-active border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
                          : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 overflow-hidden text-[var(--accent)]">
                          {entry.imageUrl ? (
                            <img
                              src={entry.imageUrl}
                              alt={entry.cleanTitle}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <span className="material-symbols-outlined !text-[20px]">
                              {entry.icon}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                          <span className="text-sm font-black text-[var(--text)] tracking-tight leading-snug truncate group-hover/qbcard:text-[var(--accent)] transition-colors">
                            {entry.cleanTitle}
                          </span>
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--subtext)] min-w-0">
                            <span className="truncate">{entry.author}</span>
                            <span className="opacity-40 shrink-0">•</span>
                            <span className="opacity-85 shrink-0">{entry.category}</span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          {entry.moduleCount > 1 ? (
                            <span className={VAULT_CHIP_CLASS}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                {t("icon_account_tree", "account_tree")}
                              </span>
                              <span>
                                +{entry.moduleCount} {t("badge_modules_count", "Modules")}
                              </span>
                            </span>
                          ) : (
                            <span className={VAULT_CHIP_CLASS}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                                {t("icon_deployed_code", "deployed_code")}
                              </span>
                              <span>{entry.category}</span>
                            </span>
                          )}
                        </div>

                        <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                          <span
                            className={`material-symbols-outlined !text-[12px] ${
                              equipped ? "text-[var(--success)]" : "text-[var(--accent)]"
                            }`}
                          >
                            {equipped
                              ? t("icon_check", "check")
                              : t("icon_add", "add")}
                          </span>
                          <span
                            className={
                              equipped ? "text-[var(--success)]" : "text-[var(--text)]"
                            }
                          >
                            {equipped
                              ? t("filter_in_blueprint", "In {Blueprint}")
                              : t("ql_add", "Add")}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {virtual.bottomPadding > 0 && (
                <div style={{ height: virtual.bottomPadding }} aria-hidden="true" />
              )}
            </div>
          )}
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}

export default BlueprintQuickBuilderSidePanel;
