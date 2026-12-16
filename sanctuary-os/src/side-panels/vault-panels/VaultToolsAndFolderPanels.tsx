import React from "react";
import { useLexicon } from "../../LexiconContext";
import {
  SidePanel,
  CustomDropdown,
  formatDisplayName,
  HoverTooltip,
  ActionButton,
  getModIcon,
  isScriptExtension,
  openModDossier,
  ActionPill,
  PanelHeaderGroup,
  PanelHeaderButton,
  DashboardStatTile,
  SidePanelFilterBar,
  SidePanelHeroCard,
  SidePanelTitleInput,
  UniversalGroup,
  EmptyState,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { useStore } from "../../store";
import { formatCleanModTitle } from "../CommandIncompatiblePanel";
import { useVirtualWindow } from "../../hooks/useVirtualWindow";


export function VaultToolsSidePanel({
  isOpen,
  onClose,
  playSets,
  activePlaySetIndex,
  setActivePlaySetIndex,
  equipPlaySet,
  runRadarSweep,
  finalVisibleMods,
  equipFilter,
  setPurgeTargetFiles,
  activeLocalFolder,
  setActiveLocalFolder,
  setIsLocalFolderEditorOpen,
}: any) {
  const { t } = useLexicon();
  const setIsSidePanelOpen = (val: boolean) => !val && onClose();

  if (!isOpen) return null;

  const localSets = JSON.parse(
    localStorage.getItem(
      `sanctuary_${useStore.getState().activeWorkspaceId}_playsets`
    ) || "[]"
  );

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("vault_tools_title", "{Vault} Tools")}
      subtitle={t("vault_tools_subtitle", "Quick Actions & Folder Controls")}
      icon={t("icon_tune", "tune")}
      iconColorClass="theme-text-accent"
      widthClass="w-[90vw] md:w-[620px]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_tune", "tune")}
          overline={t("vault_tools_title", "{Vault} Tools")}
          description={t(
            "vault_tools_subtitle",
            "Switch active Blueprints, trigger a radar sweep, or manage custom local folders."
          )}
          variant="accent"
        />

        {playSets && playSets.length > 0 && (
          <UniversalGroup
            title={t("blueprint", "{Blueprint}")}
            icon={t("icon_layers", "layers")}
          >
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1 min-w-0">
                <CustomDropdown
                  disableTint={true}
                  value={activePlaySetIndex}
                  options={playSets.map((set: any, idx: number) => ({
                    id: idx,
                    label: set.name,
                  }))}
                  onChange={(val: any) =>
                    setActivePlaySetIndex && setActivePlaySetIndex(Number(val))
                  }
                />
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_check_circle", "check_circle")}
                label={t("hub_save", "Equip")}
                onClick={() =>
                  equipPlaySet &&
                  equipPlaySet(playSets[activePlaySetIndex]?.name)
                }
                className="shrink-0 !text-[var(--success)] !border-[color-mix(in_srgb,var(--success)_42%,transparent)]"
              />
            </div>
          </UniversalGroup>
        )}

        <UniversalGroup
          title={t("sidebar_actions", "System Actions")}
          icon={t("icon_bolt", "bolt")}
        >
          <div className="flex flex-col gap-2.5">
            <ActionButton
              variant="glass"
              icon={t("icon_refresh", "refresh")}
              label={t("btn_radar", "Run Radar Sweep")}
              onClick={() => {
                runRadarSweep(true);
                setIsSidePanelOpen(false);
              }}
              className="w-full"
            />
            {equipFilter === "ARCHIVES" && (
              <ActionButton
                variant="glass"
                icon={t("icon_delete_sweep", "delete_sweep")}
                label={t("btn_purge_folder", "{Delete} Archives")}
                onClick={() => {
                  const allFilesToPurge = new Set<string>();
                  finalVisibleMods.forEach((mod: any) => {
                    if (mod && mod.isVirtual && mod.flavors) {
                      mod.flavors.forEach((f: any) => {
                        if (f.name) allFilesToPurge.add(f.name);
                      });
                    } else if (mod && mod.name) {
                      allFilesToPurge.add(mod.name);
                    }
                  });
                  if (allFilesToPurge.size === 0) return;
                  setPurgeTargetFiles(Array.from(allFilesToPurge));
                  setIsSidePanelOpen(false);
                }}
                className="w-full !text-[var(--danger)] !border-[color-mix(in_srgb,var(--danger)_45%,transparent)]"
              />
            )}
          </div>
        </UniversalGroup>

        {localSets.length > 0 && (
          <UniversalGroup
            title={t("local_folders", "Local Folders")}
            icon={t("icon_folder", "folder")}
          >
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1 min-w-0">
                <CustomDropdown
                  disableTint={true}
                  value={activeLocalFolder || localSets[0]?.id}
                  options={localSets.map((set: any) => ({
                    id: set.id,
                    label: set.name,
                  }))}
                  onChange={(val: any) => setActiveLocalFolder(String(val))}
                />
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_edit", "edit")}
                label={t("btn_edit", "Edit")}
                onClick={() => {
                  const target = activeLocalFolder || localSets[0]?.id;
                  if (!target) return;
                  setIsLocalFolderEditorOpen(true);
                }}
                className="shrink-0"
              />
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}

interface RawFolderSearchMod {
  hash: string;
  fileName: string;
  rawDisplay: string;
  rawAuthor: string;
  rawType: string;
  imageUrl?: string;
  searchText: string;
  mod: any;
}

interface FormattedFolderModMeta {
  cleanTitle: string;
  author: string;
  isScript: boolean;
  typeLabel: string;
  icon: string;
}

const FolderAddModCard = React.memo(function FolderAddModCard({
  entry,
  meta,
  isCollection,
  hasCore,
  onAddWithRole,
  t,
}: {
  entry: RawFolderSearchMod;
  meta: FormattedFolderModMeta;
  isCollection: boolean;
  hasCore: boolean;
  onAddWithRole: (hash: string, role: "collection" | "core" | "twin" | "addon") => void;
  t: (k: string, fb: string) => string;
}) {
  return (
    <div
      onClick={() => {
        if (isCollection) {
          onAddWithRole(entry.hash, "collection");
        } else {
          onAddWithRole(entry.hash, hasCore ? "addon" : "core");
        }
      }}
      className="flex flex-col justify-between gap-3 p-3.5 glass-panel rounded-2xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-colors cursor-pointer group/addcard min-w-0"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 overflow-hidden text-[var(--accent)]">
          {entry.imageUrl ? (
            <img
              src={entry.imageUrl}
              alt={meta.cleanTitle}
              className="w-full h-full object-cover"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span className="material-symbols-outlined !text-[20px]">{meta.icon}</span>
          )}
        </div>
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <span className="text-sm font-black text-[var(--text)] tracking-tight leading-snug truncate group-hover/addcard:text-[var(--accent)] transition-colors">
            {meta.cleanTitle}
          </span>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--subtext)] min-w-0">
            <span className="truncate">{meta.author}</span>
            <span className="opacity-40 shrink-0">•</span>
            <span className="opacity-85 shrink-0">{meta.typeLabel}</span>
          </div>
        </div>
      </div>

      <div
        className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        {isCollection ? (
          <>
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {meta.isScript
                  ? t("icon_terminal", "terminal")
                  : t("icon_deployed_code", "deployed_code")}
              </span>
              <span>{meta.typeLabel}</span>
            </span>
            <button
              type="button"
              onClick={() => onAddWithRole(entry.hash, "collection")}
              className="h-7 px-3 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--accent)] flex items-center gap-1 text-[10px] font-black uppercase tracking-wider cursor-pointer ml-auto"
            >
              <span className="material-symbols-outlined !text-[13px]">
                {t("icon_add", "add")}
              </span>
              <span>{t("ql_add", "Add")}</span>
            </button>
          </>
        ) : (
          <div className="grid grid-cols-3 gap-1.5 w-full">
            <button
              type="button"
              onClick={() => onAddWithRole(entry.hash, "core")}
              className="h-7 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_stars", "stars")}
              </span>
              <span className="truncate">{t("folder_role_core", "Core")}</span>
            </button>
            <button
              type="button"
              onClick={() => onAddWithRole(entry.hash, "twin")}
              className="h-7 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--success)] flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_join_inner", "join_inner")}
              </span>
              <span className="truncate">{t("editor_twin", "Twin")}</span>
            </button>
            <button
              type="button"
              onClick={() => onAddWithRole(entry.hash, "addon")}
              className="h-7 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--warning)] flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                {t("icon_extension", "extension")}
              </span>
              <span className="truncate">{t("editor_addon", "Add-On")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

const FolderVaultModPickerSection = React.memo(function FolderVaultModPickerSection({
  searchableMods,
  addedHashesSet,
  isCollection,
  hasCore,
  isEmptyFolder,
  resolveModMeta,
  onAddWithRole,
  onAddAllHashes,
  t,
}: {
  searchableMods: RawFolderSearchMod[];
  addedHashesSet: Set<string>;
  isCollection: boolean;
  hasCore: boolean;
  isEmptyFolder: boolean;
  resolveModMeta: (entry: RawFolderSearchMod) => FormattedFolderModMeta;
  onAddWithRole: (hash: string, role: "collection" | "core" | "twin" | "addon") => void;
  onAddAllHashes: (hashes: string[]) => void;
  t: (k: string, fb: string) => string;
}) {
  const [searchToAdd, setSearchToAdd] = React.useState("");
  const deferredSearch = React.useDeferredValue(searchToAdd);
  const isActivelySearching = searchToAdd.trim().length > 0;

  const unaddedSearchResults = React.useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches: RawFolderSearchMod[] = [];
    for (let i = 0; i < searchableMods.length; i++) {
      const entry = searchableMods[i];
      if (addedHashesSet.has(entry.hash)) continue;
      let ok = true;
      for (let k = 0; k < tokens.length; k++) {
        if (!entry.searchText.includes(tokens[k])) {
          ok = false;
          break;
        }
      }
      if (ok) matches.push(entry);
    }
    return matches;
  }, [deferredSearch, searchableMods, addedHashesSet]);

  // Attach directly to the SidePanel's native .sa-side-panel-scroll so the grid expands
  // cleanly all the way to the bottom of the panel with zero nested scrollbars or height caps!
  const addCardsVirtual = useVirtualWindow({
    count: isActivelySearching ? unaddedSearchResults.length : 0,
    estimateSize: 122,
    gap: 12,
    overscan: 2,
    threshold: 16,
  });

  const visibleAddCards = React.useMemo(
    () =>
      addCardsVirtual.isVirtualized
        ? unaddedSearchResults.slice(addCardsVirtual.startIndex, addCardsVirtual.endIndex)
        : unaddedSearchResults,
    [
      unaddedSearchResults,
      addCardsVirtual.isVirtualized,
      addCardsVirtual.startIndex,
      addCardsVirtual.endIndex,
    ]
  );

  return (
    <>
      <UniversalGroup
        title={t("folder_add_mods_group", "Add {Mods} from {Vault}")}
        icon={t("icon_playlist_add", "playlist_add")}
        headerActions={
          isActivelySearching && unaddedSearchResults.length > 0 ? (
            <button
              type="button"
              onClick={() => onAddAllHashes(unaddedSearchResults.map((e) => e.hash))}
              className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--accent)] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[13px]">
                {t("icon_done_all", "done_all")}
              </span>
              <span>
                {t("ql_add", "Add")} {t("all", "All")} ({unaddedSearchResults.length})
              </span>
            </button>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-3 w-full">
          <ActionPill
            searchQuery={searchToAdd}
            setSearchQuery={setSearchToAdd}
            searchPlaceholder={t("btn_search", "Search {Vault} to add...")}
            className="!w-full !max-w-full"
          />

          {isActivelySearching &&
            (unaddedSearchResults.length === 0 ? (
              <div className="py-6 px-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-center text-[var(--subtext)] text-xs font-bold opacity-75">
                {t("no_matches_found", "No matching {mods} found.")}
              </div>
            ) : (
              <div ref={addCardsVirtual.containerRef} className="w-full">
                {addCardsVirtual.topPadding > 0 && (
                  <div style={{ height: addCardsVirtual.topPadding }} aria-hidden="true" />
                )}
                <div
                  ref={addCardsVirtual.gridRef}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                >
                  {visibleAddCards.map((entry) => (
                    <FolderAddModCard
                      key={entry.hash}
                      entry={entry}
                      meta={resolveModMeta(entry)}
                      isCollection={isCollection}
                      hasCore={hasCore}
                      onAddWithRole={onAddWithRole}
                      t={t}
                    />
                  ))}
                </div>
                {addCardsVirtual.bottomPadding > 0 && (
                  <div style={{ height: addCardsVirtual.bottomPadding }} aria-hidden="true" />
                )}
              </div>
            ))}
        </div>
      </UniversalGroup>

      {isEmptyFolder && !isActivelySearching && (
        <EmptyState
          icon={t("icon_inventory_2", "inventory_2")}
          title={t("local_folders_empty", "Folder Is Empty")}
          subtitle={t(
            "folder_empty_hint",
            "Search above to group {mods} into this local container."
          )}
          minHeightClass="min-h-[160px]"
        />
      )}
    </>
  );
});

export function VaultLocalFolderEditorSidePanel({
  isOpen,
  onClose,
  activeLocalFolder,
  renameFolderInput,
  setRenameFolderInput,
  runRadarSweep,
  displayModList,
}: any) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);

  const [localSets, setLocalSets] = React.useState<any[]>([]);
  const [deleteConfirm, setDeleteConfirm] = React.useState(false);
  const hasDirtyChangesRef = React.useRef(false);
  const metaCacheRef = React.useRef<Map<string, FormattedFolderModMeta>>(new Map());

  const storageKey = `sanctuary_${activeWorkspaceId}_playsets`;

  React.useEffect(() => {
    metaCacheRef.current.clear();
  }, [activeGameSchema, t]);

  // Load merged local folders once when opened (injecting an in-memory draft only if activeLocalFolder is brand-new)
  React.useEffect(() => {
    if (!isOpen) return;
    hasDirtyChangesRef.current = false;
    setDeleteConfirm(false);
    let parsed: any[] = [];
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(raw)) parsed = raw;
    } catch {}
    const storeSets = useStore.getState().playSets || [];
    const seenIds = new Set(parsed.map((s: any) => String(s?.id || "")).filter(Boolean));
    const merged = [
      ...parsed,
      ...storeSets.filter((s: any) => s?.id && !seenIds.has(String(s.id))),
    ];
    if (
      activeLocalFolder &&
      String(activeLocalFolder).startsWith("f_") &&
      !merged.some((s: any) => String(s?.id || "") === String(activeLocalFolder))
    ) {
      merged.push({
        id: activeLocalFolder,
        name: "",
        items: [],
        isCollection: false,
        archetypes: { core: null, twins: [], addons: [] },
      });
    }
    setLocalSets(merged);
  }, [isOpen, activeLocalFolder, storageKey]);

  const commitLocalSets = React.useCallback(
    (updater: (prev: any[]) => any[]) => {
      hasDirtyChangesRef.current = true;
      setLocalSets((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {}
        useStore.getState().setPlaySets(next);
        return next;
      });
    },
    [storageKey]
  );

  const handleCloseEditor = React.useCallback(() => {
    const pendingName = renameFolderInput ? renameFolderInput.trim() : "";
    setLocalSets((prev) => {
      const targetId = activeLocalFolder || prev[0]?.id;
      let next = prev;
      if (pendingName) {
        const current = next.find((s: any) => s.id === targetId);
        if (current && current.name !== pendingName) {
          hasDirtyChangesRef.current = true;
          next = next.map((s: any) =>
            s.id === targetId ? { ...s, name: pendingName } : s
          );
        }
      }
      // Auto-prune abandoned blank local folder drafts (`id: "f_..."`, empty name, 0 items)
      const cleaned = next.filter((s: any) => {
        if (!String(s?.id || "").startsWith("f_")) return true;
        const hasName = Boolean(String(s?.name || "").trim());
        const hasItems = Array.isArray(s?.items) && s.items.length > 0;
        return hasName || hasItems;
      });
      if (cleaned.length !== prev.length || next !== prev) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(cleaned));
        } catch {}
        useStore.getState().setPlaySets(cleaned);
      }
      return cleaned;
    });
    if (pendingName) setRenameFolderInput("");
    if (hasDirtyChangesRef.current) {
      React.startTransition(() => {
        runRadarSweep(true);
      });
    }
    onClose();
  }, [activeLocalFolder, onClose, renameFolderInput, runRadarSweep, setRenameFolderInput, storageKey]);

  // Ultra-fast (<2ms) raw index build — defers regex title/icon formatting lazily to visible cards only!
  const { modByHash, searchableMods } = React.useMemo(() => {
    const byHash = new Map<string, RawFolderSearchMod>();
    const searchable: RawFolderSearchMod[] = [];
    if (!isOpen) return { modByHash: byHash, searchableMods: searchable };

    const registerItem = (m: any, parentAuthor?: string, parentImg?: string) => {
      const rawHash = m?.hash;
      if (!rawHash) return;
      const hash = String(rawHash);
      if (hash.startsWith("virtual_") || hash.startsWith("local_set_")) return;
      if (byHash.has(hash)) return;

      const fileName = String(m.name || "");
      const rawDisplay = String(m.displayName || m.meta_name || fileName);
      const rawAuthor = String(m.author || m.meta_author || parentAuthor || "");
      const rawImg = m.image_url || m.imageUrl || parentImg;
      const imageUrl =
        rawImg && String(rawImg) !== "null" && String(rawImg).trim() !== ""
          ? String(rawImg)
          : undefined;
      const entry: RawFolderSearchMod = {
        hash,
        fileName,
        rawDisplay,
        rawAuthor,
        rawType: String(m.type || ""),
        imageUrl,
        searchText: `${rawDisplay} ${fileName} ${rawAuthor}`.toLowerCase(),
        mod: m,
      };
      byHash.set(hash, entry);
      searchable.push(entry);
    };

    const list = Array.isArray(displayModList) ? displayModList : [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item) continue;
      if (item.isVirtual && Array.isArray(item.flavors) && item.flavors.length > 0) {
        const pImg = item.image_url || item.imageUrl;
        for (let j = 0; j < item.flavors.length; j++) {
          registerItem(item.flavors[j], item.author, pImg);
        }
      } else {
        registerItem(item);
      }
    }

    return { modByHash: byHash, searchableMods: searchable };
  }, [isOpen, displayModList]);

  const resolveModMeta = React.useCallback(
    (entry: RawFolderSearchMod): FormattedFolderModMeta => {
      const hit = metaCacheRef.current.get(entry.hash);
      if (hit) return hit;
      const formattedDisp = formatDisplayName(entry.rawDisplay || entry.fileName);
      const cleanTitle = formatCleanModTitle(formattedDisp) || formattedDisp;
      const trimmedAuthor = entry.rawAuthor.trim();
      const author =
        !trimmedAuthor || trimmedAuthor.toLowerCase() === "unknown"
          ? t("unknown", "Unknown")
          : trimmedAuthor;
      const isScript =
        isScriptExtension(entry.fileName, activeGameSchema) ||
        entry.rawType.toLowerCase().includes("script");
      const typeLabel = isScript
        ? t("type_script", "Script")
        : t("type_package", "Module");
      const icon = getModIcon(entry.mod, activeGameSchema, t);
      const computed: FormattedFolderModMeta = {
        cleanTitle,
        author,
        isScript,
        typeLabel,
        icon,
      };
      metaCacheRef.current.set(entry.hash, computed);
      return computed;
    },
    [activeGameSchema, t]
  );

  const target = activeLocalFolder || localSets[0]?.id;
  const rawTargetSet = localSets.find((s: any) => s.id === target) || {
    id: target || "default",
    name: "",
    items: [],
    isCollection: false,
    archetypes: { core: null, twins: [], addons: [] },
  };
  const targetSet = {
    ...rawTargetSet,
    items: Array.isArray(rawTargetSet.items) ? rawTargetSet.items : [],
    archetypes: {
      core: rawTargetSet.archetypes?.core || null,
      twins: Array.isArray(rawTargetSet.archetypes?.twins) ? rawTargetSet.archetypes.twins : [],
      addons: Array.isArray(rawTargetSet.archetypes?.addons) ? rawTargetSet.archetypes.addons : [],
    },
  };

  const addedHashesSet = React.useMemo(
    () => new Set<string>(targetSet.items),
    [targetSet.items]
  );

  const addHashWithRole = React.useCallback(
    (hash: string, role: "collection" | "core" | "twin" | "addon") => {
      commitLocalSets((prev) =>
        prev.map((s: any) => {
          if (s.id !== target) return s;
          const prevItems: string[] = Array.isArray(s.items) ? s.items : [];
          const nextItems = prevItems.includes(hash) ? prevItems : [...prevItems, hash];
          if (s.isCollection || role === "collection") {
            return { ...s, items: nextItems };
          }
          const prevArch = s.archetypes || { core: null, twins: [], addons: [] };
          const prevTwins = (prevArch.twins || []).filter((h: string) => h !== hash);
          const prevAddons = (prevArch.addons || []).filter((h: string) => h !== hash);
          if (role === "core") {
            const demotedAddons =
              prevArch.core && prevArch.core !== hash && !prevAddons.includes(prevArch.core)
                ? [prevArch.core, ...prevAddons]
                : prevAddons;
            return {
              ...s,
              items: nextItems,
              archetypes: { core: hash, twins: prevTwins, addons: demotedAddons },
            };
          }
          if (role === "twin") {
            return {
              ...s,
              items: nextItems,
              archetypes: {
                core: prevArch.core === hash ? null : prevArch.core,
                twins: [...prevTwins, hash],
                addons: prevAddons,
              },
            };
          }
          return {
            ...s,
            items: nextItems,
            archetypes: {
              core: prevArch.core === hash ? null : prevArch.core,
              twins: prevTwins,
              addons: [...prevAddons, hash],
            },
          };
        })
      );
    },
    [commitLocalSets, target]
  );

  const handleAddAllHashes = React.useCallback(
    (hashes: string[]) => {
      if (hashes.length === 0) return;
      commitLocalSets((prev) =>
        prev.map((s: any) => {
          if (s.id !== target) return s;
          const prevItems: string[] = Array.isArray(s.items) ? s.items : [];
          const nextItems = Array.from(new Set([...prevItems, ...hashes]));
          if (s.isCollection) {
            return { ...s, items: nextItems };
          }
          const prevArch = s.archetypes || { core: null, twins: [], addons: [] };
          let nextCore = prevArch.core || null;
          let restHashes = hashes;
          if (!nextCore && hashes.length > 0) {
            nextCore = hashes[0];
            restHashes = hashes.slice(1);
          }
          const nextAddons = Array.from(new Set([...(prevArch.addons || []), ...restHashes]));
          return {
            ...s,
            items: nextItems,
            archetypes: {
              core: nextCore,
              twins: prevArch.twins || [],
              addons: nextAddons,
            },
          };
        })
      );
    },
    [commitLocalSets, target]
  );

  if (!isOpen) return null;

  const typeIcon = targetSet.isCollection
    ? t("icon_category", "category")
    : t("icon_folder", "folder");

  const removeHashFromFolder = (hash: string) => {
    commitLocalSets((prev) =>
      prev.map((s: any) => {
        if (s.id !== target) return s;
        const nextItems = (s.items || []).filter((h: string) => h !== hash);
        const prevArch = s.archetypes || { core: null, twins: [], addons: [] };
        return {
          ...s,
          items: nextItems,
          archetypes: {
            core: prevArch.core === hash ? null : prevArch.core,
            twins: (prevArch.twins || []).filter((h: string) => h !== hash),
            addons: (prevArch.addons || []).filter((h: string) => h !== hash),
          },
        };
      })
    );
  };

  const renderMemberCard = (
    hash: string,
    roleBadge?: { label: string; icon: string; colorClass: string }
  ) => {
    const entry = modByHash.get(hash);
    if (!entry) return null;
    const meta = resolveModMeta(entry);
    return (
      <div
        key={hash}
        onClick={() => entry.fileName && openModDossier(entry.fileName)}
        className="flex flex-col justify-between gap-3 p-3.5 glass-panel rounded-2xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-colors cursor-pointer group min-w-0"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 overflow-hidden text-[var(--accent)]">
            {entry.imageUrl ? (
              <img
                src={entry.imageUrl}
                alt={meta.cleanTitle}
                className="w-full h-full object-cover"
                loading="lazy"
                decoding="async"
              />
            ) : (
              <span className="material-symbols-outlined !text-[20px]">{meta.icon}</span>
            )}
          </div>
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            <span className="text-sm font-black text-[var(--text)] tracking-tight leading-snug truncate group-hover:text-[var(--accent)] transition-colors">
              {meta.cleanTitle}
            </span>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--subtext)] min-w-0">
              <span className="truncate">{meta.author}</span>
              <span className="opacity-40 shrink-0">•</span>
              <span className="opacity-85 shrink-0">{meta.typeLabel}</span>
            </div>
          </div>
        </div>

        <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {roleBadge ? (
              <span className={VAULT_CHIP_CLASS}>
                <span className={`material-symbols-outlined !text-[12px] ${roleBadge.colorClass}`}>
                  {roleBadge.icon}
                </span>
                <span className={roleBadge.colorClass}>{roleBadge.label}</span>
              </span>
            ) : (
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {meta.isScript
                    ? t("icon_terminal", "terminal")
                    : t("icon_deployed_code", "deployed_code")}
                </span>
                <span>{meta.typeLabel}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeHashFromFolder(hash);
              }}
              aria-label={t("remove", "Remove")}
              className="relative group/rmbtn w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined !text-[15px]">
                {t("icon_close", "close")}
              </span>
              <HoverTooltip
                className="z-[100] !right-0 !translate-x-0 !left-auto"
                variant="danger"
                title={t("btn_remove", "{Remove}")}
              />
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Unassigned items fallback: any hash in targetSet.items not in core/twins/addons renders in addons
  const assignedArchSet = new Set<string>([
    ...(targetSet.archetypes.core ? [targetSet.archetypes.core] : []),
    ...targetSet.archetypes.twins,
    ...targetSet.archetypes.addons,
  ]);
  const effectiveAddons = [
    ...targetSet.archetypes.addons,
    ...targetSet.items.filter((h: string) => !assignedArchSet.has(h)),
  ];

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={handleCloseEditor}
      title={t("local_folders_edit", "Edit Local Folder")}
      subtitle={t(
        "local_folder_desc",
        "Group these {mods} locally. This does not affect the global database."
      )}
      icon={typeIcon}
      iconColorClass={
        targetSet.isCollection ? "text-[var(--accent)]" : "text-[var(--success)]"
      }
      widthClass="w-[90vw] md:w-[680px]"
      backdropZ="z-[115000]"
      panelZ="z-[115001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={deleteConfirm ? t("icon_warning", "warning") : t("icon_delete", "delete")}
            tooltip={
              deleteConfirm
                ? t("btn_confirm_delete", "Confirm {Delete}")
                : t("local_folders_delete", "{Delete} Folder")
            }
            variant="danger"
            onClick={() => {
              if (deleteConfirm) {
                commitLocalSets((prev) => prev.filter((s: any) => s.id !== target));
                setDeleteConfirm(false);
                React.startTransition(() => {
                  runRadarSweep(true);
                });
                onClose();
              } else {
                setDeleteConfirm(true);
                setTimeout(() => setDeleteConfirm(false), 3000);
              }
            }}
          />
          <PanelHeaderButton
            icon={t("icon_check", "check")}
            tooltip={t("btn_done", "Done")}
            variant="accent"
            onClick={() => {
              if (deleteConfirm) setDeleteConfirm(false);
              else handleCloseEditor();
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-12">
        <SidePanelHeroCard
          icon={typeIcon}
          overline={
            targetSet.isCollection
              ? t("collection", "Collection")
              : t("folder", "Local Folder")
          }
          title={
            (renameFolderInput !== "" ? renameFolderInput : targetSet.name) ||
            t("local_folders_edit", "Local Folder")
          }
          description={t(
            "local_folder_desc",
            "Group these {mods} locally. This does not affect the global database."
          )}
          badge={`${targetSet.items.length} ${t("term_mods", "Items")}`}
          badgeIcon={t("icon_inventory_2", "inventory_2")}
          variant={targetSet.isCollection ? "accent" : "success"}
        />

        <SidePanelFilterBar className="grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_folder", "folder")}
            label={t("local_folder_title", "Container Type")}
            value={t("folder", "Folder")}
            isActive={!targetSet.isCollection}
            onClick={() => {
              commitLocalSets((prev) =>
                prev.map((s: any) =>
                  s.id === target ? { ...s, isCollection: false } : s
                )
              );
            }}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_category", "category")}
            label={t("local_folder_title", "Container Type")}
            value={t("collection", "Collection")}
            isActive={Boolean(targetSet.isCollection)}
            onClick={() => {
              commitLocalSets((prev) =>
                prev.map((s: any) =>
                  s.id === target ? { ...s, isCollection: true } : s
                )
              );
            }}
          />
        </SidePanelFilterBar>

        {/* Dedicated Name Input Section */}
        <SidePanelTitleInput
          label={
            targetSet.isCollection
              ? t("ph_collection_name", "Collection Name")
              : t("ph_folder_name", "Folder Name")
          }
          value={renameFolderInput === "" ? targetSet.name : renameFolderInput}
          onChange={setRenameFolderInput}
          onBlur={() => {
            const val = renameFolderInput === "" ? targetSet.name : renameFolderInput;
            if (val.trim() && val.trim() !== targetSet.name) {
              commitLocalSets((prev) =>
                prev.map((s: any) =>
                  s.id === target ? { ...s, name: val.trim() } : s
                )
              );
              setRenameFolderInput("");
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder={
            targetSet.isCollection
              ? t("ph_collection_name", "Collection Name...")
              : t("ph_folder_name", "Folder Name...")
          }
        />

        {/* Isolated Zero-Lag Full-Height 2-Column Vault Card Picker */}
        <FolderVaultModPickerSection
          searchableMods={searchableMods}
          addedHashesSet={addedHashesSet}
          isCollection={Boolean(targetSet.isCollection)}
          hasCore={Boolean(targetSet.archetypes.core)}
          isEmptyFolder={targetSet.items.length === 0}
          resolveModMeta={resolveModMeta}
          onAddWithRole={addHashWithRole}
          onAddAllHashes={handleAddAllHashes}
          t={t}
        />

        {/* Folder / Collection Contents (2-Column Chameleon Glass Cards) */}
        {targetSet.items.length === 0 ? null : targetSet.isCollection ? (
          <UniversalGroup
            title={`${t("collection_contents", "Collection Contents")} (${targetSet.items.length})`}
            icon={t("icon_category", "category")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {targetSet.items.map((hash: string) => renderMemberCard(hash))}
            </div>
          </UniversalGroup>
        ) : (
          <div className="flex flex-col gap-4">
            <UniversalGroup
              title={t("core_artifact", "Core {Mod}")}
              icon={t("icon_stars", "stars")}
              headerColorClass="text-[var(--accent)]"
            >
              {targetSet.archetypes.core ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {renderMemberCard(targetSet.archetypes.core, {
                    label: t("folder_role_core", "Core"),
                    icon: t("icon_stars", "stars"),
                    colorClass: "text-[var(--accent)]",
                  })}
                </div>
              ) : (
                <div className="w-full p-3.5 rounded-xl border border-dashed border-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[var(--subtext)] text-xs font-bold text-center">
                  {t("editor_no_core_selected", "No Core {Mod} Selected")}
                </div>
              )}
            </UniversalGroup>

            {targetSet.archetypes.twins.length > 0 && (
              <UniversalGroup
                title={`${t("twin_artifacts", "Twin {Mods}")} (${targetSet.archetypes.twins.length})`}
                icon={t("icon_join_inner", "join_inner")}
                headerColorClass="text-[var(--success)]"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {targetSet.archetypes.twins.map((hash: string) =>
                    renderMemberCard(hash, {
                      label: t("editor_twin", "Twin"),
                      icon: t("icon_join_inner", "join_inner"),
                      colorClass: "text-[var(--success)]",
                    })
                  )}
                </div>
              </UniversalGroup>
            )}

            {effectiveAddons.length > 0 && (
              <UniversalGroup
                title={`${t("addon_artifacts", "Addon {Mods}")} (${effectiveAddons.length})`}
                icon={t("icon_extension", "extension")}
                headerColorClass="text-[var(--warning)]"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {effectiveAddons.map((hash: string) =>
                    renderMemberCard(hash, {
                      label: t("editor_addon", "Add-On"),
                      icon: t("icon_extension", "extension"),
                      colorClass: "text-[var(--warning)]",
                    })
                  )}
                </div>
              </UniversalGroup>
            )}
          </div>
        )}
      </div>
    </SidePanel>
  );
}
