import React from 'react';
import { createPortal } from 'react-dom';
import { ViewHeader, formatDisplayName, isVersionMatch, getHighestVersion, getExtensionRegex, getModIcon, isVaultArtifactVisible, stripPriorityTierPrefix, deduplicateBlueprintArtifacts, resolveModHighlanderSlot } from "../shared";
import { formatCleanModTitle, evaluateModIssues, groupBrokenMods, resolveActiveBlueprintMods, resolveBlueprintConflicts } from "../side-panels/CommandIncompatiblePanel";
import { ensureBlueprintRadarCacheFresh } from "../hooks/playset/conflictPrecomputer";
import { groupUpdateMods } from "../side-panels/CommandCenterSidePanels";
import { getCachedCertificatesMap } from "../components/LabVerificationGate";
import { isSandboxVaultArtifact, isVaultModLabVerified, useModFiltering } from "../hooks/useModFiltering";
import { useModalStore } from "../store/modalStore";
import { ModCard } from "../shared-components/ModCard";
import { isDesktop } from "../utils/envUtils";
import type { VaultOverviewDrawerGroup } from "../side-panels/VaultOverviewAlertsSidePanel";
import { useLexicon } from '../LexiconContext';
import { CommandScreenLayout, CommandScreenBody, CommandScreenMain, CommandScreenSectionHeading, CommandScreenSidebar, CommandScreenQuickLink, CommandScreenMetricTile } from "../hub-components/SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import {
  resolveModHealthStatus,
  resolveModSyncSource,
} from "../utils/modSyncAndStatus";

import { VaultFilters } from "../hub-components/vault/VaultFilters";
import { VaultGrid } from "../hub-components/vault/VaultGrid";
import { VaultTabs } from "../hub-components/vault/VaultTabs";
import { VaultModals } from "../hub-components/vault/VaultModals";
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../store';
import {
  VaultToolsSidePanel,
  VaultLocalFolderEditorSidePanel,
  VaultVersionPoolSidePanel,
  ModVersionHistorySidePanel,
  ModVersionBinaryGroup,
  groupModVersionPoolItems,
  matchVersionGroupsForMod,
} from '../side-panels/VaultSidePanels';
import { useConflictOverride } from "../hooks/usePlaySetLogic";
import { supabase } from "../supabase";
import {
  ungroupLocalCollectionOrFamily,
  regroupLocalCollectionOrFamily,
  LOCAL_UNGROUP_CHANGED_EVENT,
} from "../utils/localUngroupedCollections";


const CommandAlertsPanel = React.lazy(() => import("../side-panels/CommandAlertsPanel"));
const VaultOverviewAlertsSidePanel = React.lazy(() => import("../side-panels/VaultOverviewAlertsSidePanel"));

let _cachedPlaysetsStorageKey = "";
let _cachedPlaysetsRaw: string | null = null;
let _cachedPlaysetsParsed: any[] = [];

function readCachedWorkspacePlaysets(storageKey: string): any[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (_cachedPlaysetsStorageKey === storageKey && _cachedPlaysetsRaw === raw) {
      return _cachedPlaysetsParsed;
    }
    if (!raw) {
      _cachedPlaysetsStorageKey = storageKey;
      _cachedPlaysetsRaw = null;
      _cachedPlaysetsParsed = [];
      return _cachedPlaysetsParsed;
    }
    const parsed = JSON.parse(raw);
    const normalized = Array.isArray(parsed) ? parsed : [];
    _cachedPlaysetsStorageKey = storageKey;
    _cachedPlaysetsRaw = raw;
    _cachedPlaysetsParsed = normalized;
    return normalized;
  } catch {
    return [];
  }
}

const Vault = React.memo(function Vault(props: any) {
  const activeGameSchema = useStore((state: any) => state.activeGameSchema);
  const applyConflictOverride = useConflictOverride();
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((state: any) => state.activeWorkspaceId);
  const { isBulkMode, setIsBulkMode, selectedMods, setSelectedMods, setStatus, runRadarSweep, setIsDropzoneOpen, setLocalFolderModal, playSets, setPlaySets, equipPlaySet, displayModList, activePlaySetIndex, toggleInActiveSet, setMetaNameInput, setMetaAuthorInput, setMetaVersionInput, setMetaUrlInput, setActiveDossier, setDrawerConfirmHash, ownedDLC, maskedDLC, setMetaDescInput, setMetaImageInput, setMetaAllowWriteInput, modList, anarchyRules, setBulkModal } = props;

  const localFiltering = useModFiltering(
    displayModList,
    playSets,
    playSets?.[activePlaySetIndex]?.name || "",
    activeGameSchema,
    t,
    true
  );
  const equipFilter = props.equipFilter ?? localFiltering.equipFilter;
  const setEquipFilter = props.setEquipFilter ?? localFiltering.setEquipFilter;
  const searchQuery = props.searchQuery ?? localFiltering.searchQuery;
  const setSearchQuery = props.setSearchQuery ?? localFiltering.setSearchQuery;
  const filterSource = props.filterSource ?? localFiltering.filterSource;
  const setFilterSource = props.setFilterSource ?? localFiltering.setFilterSource;
  const filterStatus = props.filterStatus ?? localFiltering.filterStatus;
  const setFilterStatus = props.setFilterStatus ?? localFiltering.setFilterStatus;
  const activeCategory = props.activeCategory ?? localFiltering.activeCategory;
  const setActiveCategory = props.setActiveCategory ?? localFiltering.setActiveCategory;
  const activeSubType = props.activeSubType ?? localFiltering.activeSubType;
  const setActiveSubType = props.setActiveSubType ?? localFiltering.setActiveSubType;
  const exclusiveSlotFilter = props.exclusiveSlotFilter ?? localFiltering.exclusiveSlotFilter;
  const setExclusiveSlotFilter = props.setExclusiveSlotFilter ?? localFiltering.setExclusiveSlotFilter;
  const dlcFilter = props.dlcFilter ?? localFiltering.dlcFilter;
  const setDlcFilter = props.setDlcFilter ?? localFiltering.setDlcFilter;
  const expandedFolder = props.expandedFolder !== undefined ? props.expandedFolder : localFiltering.expandedFolder;
  const setExpandedFolder = props.setExpandedFolder ?? localFiltering.setExpandedFolder;
  const visibleMods = props.visibleMods ?? localFiltering.filteredMods;

  const [activeTier3Conflict, setActiveTier3Conflict] = React.useState<any>(null);
  const [alertsPanelMode, setAlertsPanelMode] = React.useState<"critical" | "alert" | null>(null);
  const [overviewDrawer, setOverviewDrawer] = React.useState<{
    group: VaultOverviewDrawerGroup;
    subTab: string;
  } | null>(null);
  const [radarCacheTick, setRadarCacheTick] = React.useState(0);
  const equipFilterRef = React.useRef<string>(equipFilter);
  const pendingRadarCacheBumpRef = React.useRef(false);

  React.useEffect(() => {
    equipFilterRef.current = equipFilter;
    if (equipFilter === "OVERVIEW" && pendingRadarCacheBumpRef.current) {
      pendingRadarCacheBumpRef.current = false;
      setRadarCacheTick((c) => c + 1);
    }
  }, [equipFilter]);

  React.useEffect(() => {
    const onRadarCacheUpdated = () => {
      if (equipFilterRef.current === "OVERVIEW") {
        setRadarCacheTick((c) => c + 1);
      } else {
        pendingRadarCacheBumpRef.current = true;
      }
    };
    window.addEventListener("sanctuary-radar-cache-updated", onRadarCacheUpdated);
    return () => window.removeEventListener("sanctuary-radar-cache-updated", onRadarCacheUpdated);
  }, []);
  const syncLocalFolderStore = React.useCallback((updater: (prevList: any[]) => any[]) => {
    const wsId = useStore.getState().activeWorkspaceId;
    const storageKey = `sanctuary_${wsId}_playsets`;
    const fromLs = readCachedWorkspacePlaysets(storageKey);
    const currentSets = useStore.getState().playSets || playSets || [];
    const seenIds = new Set(currentSets.map((s: any) => String(s?.id || "")).filter(Boolean));
    const mergedBase = [
      ...currentSets,
      ...fromLs.filter((s: any) => s?.id && !seenIds.has(String(s.id))),
    ];
    const nextMerged = updater(mergedBase);
    if (setPlaySets) {
      setPlaySets(nextMerged);
    } else {
      useStore.getState().setPlaySets(nextMerged);
    }
    try {
      const serialized = JSON.stringify(nextMerged);
      localStorage.setItem(storageKey, serialized);
      _cachedPlaysetsStorageKey = storageKey;
      _cachedPlaysetsRaw = serialized;
      _cachedPlaysetsParsed = nextMerged;
    } catch {}
  }, [playSets, setPlaySets]);

  const readMergedLocalFolders = React.useCallback(() => {
    const wsId = useStore.getState().activeWorkspaceId || activeWorkspaceId;
    const storageKey = `sanctuary_${wsId}_playsets`;
    const fromLs = readCachedWorkspacePlaysets(storageKey);
    const currentSets = playSets || [];
    const byId = new Map<string, any>();
    for (const s of [...currentSets, ...fromLs]) {
      if (
        s &&
        s.id &&
        (String(s.id).startsWith("f_") || String(s.id).startsWith("local_")) &&
        Array.isArray(s.items) &&
        !Array.isArray(s.mods) &&
        !s.isCollection
      ) {
        byId.set(String(s.id), s);
      }
    }
    return Array.from(byId.values());
  }, [activeWorkspaceId, playSets]);

  // Auto-prune unnamed 0-item `f_*` local folder drafts left behind from abandoned edits
  React.useEffect(() => {
    const folders = readMergedLocalFolders();
    const unnamedEmptyIds = folders
      .filter(
        (f: any) =>
          String(f?.id || "").startsWith("f_") &&
          !String(f?.name || "").trim() &&
          (!Array.isArray(f?.items) || f.items.length === 0)
      )
      .map((f: any) => String(f.id));
    if (unnamedEmptyIds.length === 0) return;
    const dropSet = new Set(unnamedEmptyIds);
    syncLocalFolderStore((prev) =>
      prev.filter((s: any) => !dropSet.has(String(s?.id || "")))
    );
    runRadarSweep(true);
  }, [activeWorkspaceId]);

  const { localFolderCount, emptyLocalFolderIds } = React.useMemo(() => {
    const folders = readMergedLocalFolders();
    if (folders.length === 0) {
      return { localFolderCount: 0, emptyLocalFolderIds: [] as string[] };
    }
    const activeHashes = new Set<string>();
    const scanList = Array.isArray(modList) && modList.length > 0 ? modList : displayModList || [];
    for (let i = 0; i < scanList.length; i++) {
      const m = scanList[i];
      if (!m) continue;
      if (!m.isVirtual && m.hash) activeHashes.add(String(m.hash));
      if (Array.isArray(m.flavors)) {
        for (let j = 0; j < m.flavors.length; j++) {
          const fh = m.flavors[j]?.hash;
          if (fh) activeHashes.add(String(fh));
        }
      }
    }
    const emptyIds = folders
      .filter((f: any) => {
        const items: string[] = Array.isArray(f?.items) ? f.items : [];
        if (items.length === 0) return true;
        return activeHashes.size > 0 && !items.some((h) => activeHashes.has(String(h)));
      })
      .map((f: any) => String(f.id));
    return { localFolderCount: folders.length, emptyLocalFolderIds: emptyIds };
  }, [readMergedLocalFolders, modList, displayModList]);

  const handleDeleteLocalFolders = React.useCallback(
    (folderIds: string[]) => {
      const cleanIds = folderIds.map((id) => String(id || "").trim()).filter(Boolean);
      if (cleanIds.length === 0) return;
      const dropSet = new Set(cleanIds);
      syncLocalFolderStore((prev) =>
        prev.filter((s: any) => !dropSet.has(String(s?.id || "")))
      );
      useStore
        .getState()
        .pushStatus(
          `${t("vault_deleted_local_nodes_toast", "Removed local nodes:")} ${cleanIds.length}`,
          "info"
        );
      runRadarSweep(true);
    },
    [syncLocalFolderStore, runRadarSweep, t]
  );

  const handleClearEmptyLocalFolders = React.useCallback(() => {
    if (emptyLocalFolderIds.length === 0) return;
    handleDeleteLocalFolders(emptyLocalFolderIds);
  }, [emptyLocalFolderIds, handleDeleteLocalFolders]);
  const selectedVersion = useStore((state) => state.selectedVersion);
  const backupList = useStore((state: any) => state.backupList);
  const ignoredGlobal = useStore((state: any) => state.ignoredGlobal);
  const networkUpdates = useStore((state: any) => state.networkUpdates);
  const activeSetName = useStore((state: any) => state.activeSetName);
  const storeConflictCount = useStore((state: any) => state.activeConflictCount);
  const storeBrokenCounts = useStore((state: any) => state.activeBrokenCounts);
  const session = useStore((state: any) => state.session);

  const availableGameVersions = React.useMemo(() => {
    const versions = new Set<string>();
    if (selectedVersion && String(selectedVersion).trim()) {
      versions.add(String(selectedVersion).trim());
    }
    if (Array.isArray(backupList)) {
      for (const b of backupList) {
        const bName = String(b?.name || "");
        if (bName.toLowerCase().includes("engine") && bName.includes("--")) {
          const parts = bName.split("--");
          const ver = String(parts[1] || "").trim();
          if (ver) versions.add(ver);
        }
      }
    }
    return Array.from(versions);
  }, [selectedVersion, backupList]);

  React.useEffect(() => {
    if (equipFilter === "DEV") {
      setEquipFilter("ALL");
      if (typeof setFilterSource === "function") {
        setFilterSource("SANDBOX");
      }
    }
  }, [equipFilter, setEquipFilter, setFilterSource]);

  const [currentPage, setCurrentPage] = React.useState(1);
  const [hideGhostCards, setHideGhostCards] = React.useState(false);
  const [vaultLayout, setVaultLayout] = React.useState<"standard" | "compact" | "list">("standard");
  const [purgeTargetFiles, setPurgeTargetFiles] = React.useState<{ file: string, name: string }[] | null>(null);
  const [activeLocalFolder, setActiveLocalFolder] = React.useState<string>("");
  const [bulkAddTarget, setBulkAddTarget] = React.useState<string | null>(null);
  const [isLocalFolderEditorOpen, setIsLocalFolderEditorOpen] = React.useState(false);
  const [isVersionPoolOpen, setIsVersionPoolOpen] = React.useState(false);
  const [contextVersionTarget, setContextVersionTarget] = React.useState<any | null>(null);
  const [contextVersionGroups, setContextVersionGroups] = React.useState<ModVersionBinaryGroup[]>([]);
  const [vaultContextMenu, setVaultContextMenu] = React.useState<{ x: number, y: number, mod: any } | null>(null);
  const [activeSubmenu, setActiveSubmenu] = React.useState<'blueprint' | 'folder' | null>(null);
  const [vaultSubmenuTop, setVaultSubmenuTop] = React.useState<number>(0);
  const vaultContextMenuRef = React.useRef<HTMLDivElement | null>(null);

  const openVersionsForMod = React.useCallback(async (targetMod: any) => {
    try {
      let vPath = useStore.getState().vaultPath;
      if (!vPath) {
        const cfg: any = await invoke("get_saved_coordinates");
        vPath = cfg?.vault_path || "";
      }
      if (!vPath) return;
      const res: any = await invoke("get_mod_version_pool_status", { vaultPath: vPath });
      const allGroups = groupModVersionPoolItems(res?.items || [], t);
      const matched = matchVersionGroupsForMod(targetMod, allGroups);
      if (matched.length > 0) {
        setContextVersionTarget(targetMod);
        setContextVersionGroups(matched);
      } else {
        setIsVersionPoolOpen(true);
      }
    } catch {
      setIsVersionPoolOpen(true);
    }
  }, [t]);

  const handleActivateContextVersion = React.useCallback(async (relPath: string, dnaHash: string) => {
    try {
      let vPath = useStore.getState().vaultPath;
      if (!vPath) {
        const cfg: any = await invoke("get_saved_coordinates");
        vPath = cfg?.vault_path || "";
      }
      if (!vPath) return;
      await invoke("activate_archived_mod_version", { vaultPath: vPath, relPath, dnaHash });
      if (contextVersionTarget) {
        await openVersionsForMod(contextVersionTarget);
      }
      runRadarSweep(false);
    } catch {}
  }, [contextVersionTarget, openVersionsForMod, runRadarSweep]);

  const handleDeleteContextVersion = React.useCallback(async (relPath: string, dnaHash: string) => {
    try {
      let vPath = useStore.getState().vaultPath;
      if (!vPath) {
        const cfg: any = await invoke("get_saved_coordinates");
        vPath = cfg?.vault_path || "";
      }
      if (!vPath) return;
      await invoke("delete_archived_mod_version", { vaultPath: vPath, relPath, dnaHash });
      if (contextVersionTarget) {
        const res: any = await invoke("get_mod_version_pool_status", { vaultPath: vPath });
        const allGroups = groupModVersionPoolItems(res?.items || [], t);
        const matched = matchVersionGroupsForMod(contextVersionTarget, allGroups);
        setContextVersionGroups(matched);
        if (matched.length === 0) setContextVersionTarget(null);
      }
    } catch {}
  }, [contextVersionTarget, t]);

  React.useEffect(() => {
    const handleOpenEditor = (e: any) => {
      setActiveLocalFolder(e.detail);
      setIsLocalFolderEditorOpen(true);
    };
    const handleOpenContextMenu = (e: any) => {
      setActiveSubmenu(null);
      setVaultContextMenu({ mod: e.detail.mod, x: e.detail.x, y: e.detail.y });
    };
    const handleOpenVersionPool = () => {
      setIsVersionPoolOpen(true);
    };
    const handleVaultNavigate = (e: any) => {
      if (e?.detail?.equipFilter && typeof setEquipFilter === "function") {
        setEquipFilter(e.detail.equipFilter);
      }
    };
    const handleLocalUngroupChanged = () => {
      if (typeof setExpandedFolder === "function") {
        setExpandedFolder(null);
      }
      if (typeof runRadarSweep === "function") {
        runRadarSweep(true);
      }
    };

    window.addEventListener('openLocalFolderEditor', handleOpenEditor);
    window.addEventListener('openVaultContextMenu', handleOpenContextMenu);
    window.addEventListener('sanctuary-open-version-pool', handleOpenVersionPool);
    window.addEventListener('sanctuary-vault-navigate', handleVaultNavigate);
    window.addEventListener(LOCAL_UNGROUP_CHANGED_EVENT, handleLocalUngroupChanged);

    const handleGlobalMouseDown = (e: MouseEvent) => {
      if (
        vaultContextMenuRef.current &&
        e.target instanceof Node &&
        vaultContextMenuRef.current.contains(e.target)
      ) {
        return;
      }
      setActiveSubmenu(null);
      setVaultContextMenu(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveSubmenu(null);
        setVaultContextMenu(null);
      }
    };
    window.addEventListener('mousedown', handleGlobalMouseDown, true);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('openLocalFolderEditor', handleOpenEditor);
      window.removeEventListener('openVaultContextMenu', handleOpenContextMenu);
      window.removeEventListener('sanctuary-open-version-pool', handleOpenVersionPool);
      window.removeEventListener('sanctuary-vault-navigate', handleVaultNavigate);
      window.removeEventListener(LOCAL_UNGROUP_CHANGED_EVENT, handleLocalUngroupChanged);
      window.removeEventListener('mousedown', handleGlobalMouseDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [setEquipFilter, setExpandedFolder, runRadarSweep]);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);
  const [renameFolderInput, setRenameFolderInput] = React.useState("");
  const itemsPerPage = 50;

  React.useEffect(() => {
    setCurrentPage(1);
  }, [equipFilter, activeCategory, activeSubType, exclusiveSlotFilter, dlcFilter, searchQuery, filterSource, filterStatus, isBulkMode]);

  const activeSetModsMemo = React.useMemo(() => {
    return playSets[activePlaySetIndex]?.mods || [];
  }, [playSets, activePlaySetIndex]);

  const equippedDisplayMods = React.useMemo(() => {
    const normalSet = new Set(activeSetModsMemo);
    const cleanedSet = new Set<string>();
    const cleanFileLowerSet = new Set<string>();
    for (let i = 0; i < activeSetModsMemo.length; i++) {
      const sm = activeSetModsMemo[i];
      if (!sm || typeof sm !== "string") continue;
      const stripped = stripPriorityTierPrefix(sm, activeGameSchema);
      if (stripped) cleanedSet.add(stripped);
      const baseFile = (sm.split(/[\\/]/).pop() || sm).toLowerCase();
      if (baseFile) cleanFileLowerSet.add(baseFile);
    }

    const parentTitleByChildName = new Map<string, string>();
    displayModList.forEach((dm: any) => {
      if (dm?.isVirtual && dm.displayName && Array.isArray(dm.flavors)) {
        dm.flavors.forEach((child: any) => {
          if (child?.name && !parentTitleByChildName.has(child.name)) {
            parentTitleByChildName.set(child.name, dm.displayName);
          }
        });
      }
    });

    const sourceMods =
      Array.isArray(modList) && modList.length > 0 ? modList : displayModList;

    return sourceMods
      .filter((m: any) => {
        if (!m?.name || m.isVirtual) return false;
        if (!isVaultArtifactVisible(m.name, activeGameSchema)) return false;
        if (normalSet.has(m.name) || cleanedSet.has(m.name)) return true;
        const mFileLower = (m.name.split(/[\\/]/).pop() || m.name).toLowerCase();
        return Boolean(mFileLower && cleanFileLowerSet.has(mFileLower));
      })
      .map((m: any) => {
        const parentTitle = parentTitleByChildName.get(m.name);
        return parentTitle && parentTitle !== m.displayName
          ? { ...m, _parentDisplayName: parentTitle }
          : m;
      });
  }, [modList, displayModList, activeSetModsMemo, activeGameSchema]);

  const virtualFolderIds = React.useMemo(() => {
    const ids = new Set<string>();
    displayModList.forEach((v: any) => {
      if (!v?.isVirtual || !v.dbId) return;
      const dbIdStr = String(v.dbId);
      if (dbIdStr === "undefined" || dbIdStr === "null") return;
      if (
        (v.hash?.startsWith("local_set_") || v.name?.startsWith("LOCAL_SET_")) &&
        !dbIdStr.startsWith("f_") &&
        !dbIdStr.startsWith("local_")
      ) {
        return;
      }
      ids.add(dbIdStr);
    });
    return ids;
  }, [displayModList]);

  const uppercaseEquippedMods = React.useMemo(() => {
    return equippedDisplayMods.map((mData: any) => {
      const nameRaw = String(mData.name || "").toUpperCase();
      const emBaseClean = nameRaw.split(/[\\/]/).pop()?.replace(/\.[^/.]+$/i, "") || nameRaw;
      const emDisp = String(mData.displayName || "").toUpperCase();
      return {
        mData,
        emClean: nameRaw,
        emBaseClean,
        emBaseNoScript: emBaseClean.replace(/_SCRIPT(S)?$/i, ""),
        emDisp,
        emDispNoScript: emDisp.replace(/_SCRIPT(S)?$/i, ""),
      };
    });
  }, [equippedDisplayMods]);

  const modListIndex = React.useMemo(() => {
    const byDbId = new Map();
    const byHash = new Map();
    const byInterchangeableId = new Map();
    const byName = new Map();
    const byCleanLookup = new Map<string, any>();
    const byFileLower = new Map<string, any>();
    const namesAndDisplayNames: { name: string, displayNameUpper: string, displayNameSpaced: string, orig: any, hash: string }[] = [];

    modList.forEach((ml: any) => {
      if (!ml.isVirtual) {
        if (ml.dbId) byDbId.set(String(ml.dbId), ml);
        if (ml.hash) byHash.set(ml.hash, ml);
        if (ml.name) {
          byName.set(ml.name, ml);
          const cleanLookup = stripPriorityTierPrefix(ml.name, activeGameSchema);
          if (cleanLookup && !byCleanLookup.has(cleanLookup)) {
            byCleanLookup.set(cleanLookup, ml);
          }
          const cleanFile = (ml.name.split(/[\\/]/).pop() || ml.name).toLowerCase();
          if (cleanFile && !byFileLower.has(cleanFile)) {
            byFileLower.set(cleanFile, ml);
          }
        }
        if (ml.interchangeableIds) {
          ml.interchangeableIds.forEach((id: string) => {
            byInterchangeableId.set(String(id), ml);
          });
        }

        const dn = ml.displayName || "";
        namesAndDisplayNames.push({
          name: ml.name || "",
          displayNameUpper: dn.toUpperCase(),
          displayNameSpaced: dn.toUpperCase().replace(/_/g, " "),
          hash: ml.hash,
          orig: ml
        });
      }
    });

    return { byDbId, byHash, byInterchangeableId, byName, byCleanLookup, byFileLower, namesAndDisplayNames };
  }, [modList, activeGameSchema]);


  const activeSetEquipContext = React.useMemo(() => {
    const activeSetMods = playSets[activePlaySetIndex]?.mods || [];
    const extRegex = getExtensionRegex(activeGameSchema);

    const parsedActiveSetModIds = new Set<string>();
    const parsedActiveSetModNames = new Set<string>();
    const parsedActiveSetModNamespaces = new Set<string>();

    activeSetMods.forEach((n: string) => {
      if (!n || typeof n !== "string") return;
      const cleanNLookup = stripPriorityTierPrefix(n, activeGameSchema);
      const cleanFile = n.split(/[\\/]/).pop() || n;
      const mData =
        modListIndex.byName.get(cleanNLookup) ||
        modListIndex.byName.get(n) ||
        modListIndex.byCleanLookup.get(cleanNLookup) ||
        modListIndex.byFileLower.get(cleanFile.toLowerCase());
      const cleanN = cleanFile.replace(extRegex, "").toUpperCase();

      if (mData?.dbId) parsedActiveSetModIds.add(String(mData.dbId));
      if (cleanN) parsedActiveSetModNames.add(cleanN);
      if (mData?.displayName) parsedActiveSetModNames.add(mData.displayName.toUpperCase());

      parsedActiveSetModNamespaces.add(n);
      parsedActiveSetModNamespaces.add(cleanNLookup);
      if (mData?.name) parsedActiveSetModNamespaces.add(mData.name);
    });

    const normalizeFamKey = (val: any): string => {
      const s = String(val || "").split("@")[0].trim().toLowerCase();
      if (
        !s ||
        s === "undefined" ||
        s === "null" ||
        s.startsWith("f_") ||
        s.startsWith("local_")
      ) {
        return "";
      }
      return s;
    };

    const equippedDisplayModFamilies = new Set<string>();
    const equippedDisplayModDbIds = new Set<string>();
    const equippedDisplayModSetIds = new Set<string>();
    const equippedDisplayModLocalFolderIds = new Set<string>();
    const equippedBaseFamilyKeys = new Set<string>();
    const equippedCommunityGroupIds = new Set<string>();
    equippedDisplayMods.forEach((m: any) => {
      if (!m.isVirtual && m.name) {
        if (m.familyId) equippedDisplayModFamilies.add(String(m.familyId));
        if (m.dbId) equippedDisplayModDbIds.add(String(m.dbId));
        if (m.setId) equippedDisplayModSetIds.add(String(m.setId));
        if (m.localFolderId) equippedDisplayModLocalFolderIds.add(String(m.localFolderId));
        [m.baseFamilyId, m.familyId, m.dbId].forEach((k) => {
          const nk = normalizeFamKey(k);
          if (nk) equippedBaseFamilyKeys.add(nk);
        });
        if (m.communityGroupId != null) {
          equippedCommunityGroupIds.add(String(m.communityGroupId));
        }
      }
    });

    const isModCardEquipped = (mod: any): boolean => {
      if (mod.isParent || mod.isVirtual) {
        if (
          Array.isArray(mod.flavors) &&
          mod.flavors.some((f: any) => f?.name && parsedActiveSetModNamespaces.has(f.name))
        ) {
          return true;
        }
        const anchor = mod.dbId || mod.familyId || mod.setId;
        if (anchor) {
          const sAnchor = String(anchor);
          if (
            equippedDisplayModFamilies.has(sAnchor) ||
            equippedDisplayModDbIds.has(sAnchor) ||
            equippedDisplayModSetIds.has(sAnchor) ||
            equippedDisplayModLocalFolderIds.has(sAnchor)
          ) {
            return true;
          }
        }
        return false;
      }
      return Boolean(mod.name && parsedActiveSetModNamespaces.has(mod.name));
    };

    const hasEquippedFamilyVariant = (mod: any): boolean => {
      const checkSingle = (item: any): boolean => {
        if (!item) return false;
        for (const candidate of [item.baseFamilyId, item.familyId, item.dbId]) {
          const nk = normalizeFamKey(candidate);
          if (nk && equippedBaseFamilyKeys.has(nk)) return true;
        }
        if (
          item.communityGroupId != null &&
          equippedCommunityGroupIds.has(String(item.communityGroupId))
        ) {
          return true;
        }
        return false;
      };
      if (checkSingle(mod)) return true;
      if (mod.isVirtual && Array.isArray(mod.flavors)) {
        return mod.flavors.some((f: any) => checkSingle(f));
      }
      return false;
    };

    return {
      parsedActiveSetModIds,
      parsedActiveSetModNames,
      parsedActiveSetModNamespaces,
      isModCardEquipped,
      hasEquippedFamilyVariant,
    };
  }, [playSets, activePlaySetIndex, activeGameSchema, modListIndex, equippedDisplayMods]);

  const classifyVaultMod = React.useCallback(
    (mod: any): "EQUIPPED" | "UNEQUIPPED" | "STANDBY_VARIANT" | "ARCHIVES" | "ARCHIVES_FILTERED_OUT" | null => {
      if (!mod) return null;
      if (mod.isVirtual && (mod.hash?.startsWith("local_set_") || mod.name?.startsWith("LOCAL_SET_"))) {
        const dbIdStr = String(mod.dbId || "");
        if (!dbIdStr.startsWith("f_") && !dbIdStr.startsWith("local_")) return null;
      }

      const isFileVaultVisible = (m: any) => {
        if (!m?.isVirtual && m?.name) {
          return isVaultArtifactVisible(m.name, activeGameSchema);
        }
        return true;
      };

      if (!mod.isVirtual && !isFileVaultVisible(mod)) return null;

      const modNameUpper = String(mod.displayName || mod.meta_name || mod.name || mod.title || "").toUpperCase().trim();
      const baseModName = modNameUpper.split(/[\\/]/).pop()?.replace(/\.[^/.]+$/, "") || modNameUpper;
      if (baseModName === "FILTERS") return null;

      if (!mod.isVirtual) {
        const folderExists =
          (mod.familyId && virtualFolderIds.has(String(mod.familyId))) ||
          (mod.setId && virtualFolderIds.has(String(mod.setId))) ||
          (mod.localFolderId && virtualFolderIds.has(String(mod.localFolderId)));
        if (folderExists) return null;
      }

      const {
        parsedActiveSetModIds,
        parsedActiveSetModNames,
        isModCardEquipped,
        hasEquippedFamilyVariant,
      } = activeSetEquipContext;

      let modGameVersions: string[] = [];
      if (mod.isVirtual) {
        const visibleFlavors = (mod.flavors || []).filter(isFileVaultVisible);
        if (Array.isArray(mod.flavors) && mod.flavors.length > 0 && visibleFlavors.length === 0) {
          return null;
        }
        const sourceFlavors = visibleFlavors.length > 0 ? visibleFlavors : (mod.flavors || []);
        modGameVersions = Array.from(
          new Set(
            sourceFlavors.flatMap((f: any) => {
              const v = f.compatible_versions;
              if (!v) return [];
              if (typeof v === "string") return v.split(",").map((s: string) => s.trim()).filter(Boolean);
              return Array.isArray(v) ? v : [];
            })
          )
        ).filter(Boolean) as string[];
      } else {
        const v = mod.compatible_versions;
        if (typeof v === "string") {
          modGameVersions = v.split(",").map((s: string) => s.trim()).filter(Boolean);
        } else {
          modGameVersions = Array.isArray(v) ? v : [];
        }
      }

      let isCompatibleWithAvailableVersions = true;
      if (availableGameVersions.length > 0 && modGameVersions.length > 0) {
        if (mod.isVirtual && mod.isLocalOverride && (!mod.flavors || mod.flavors.length === 0)) {
          isCompatibleWithAvailableVersions = true;
        } else {
          isCompatibleWithAvailableVersions = availableGameVersions.some((gv) =>
            isVersionMatch(modGameVersions, gv)
          );
        }
      }

      if (hideGhostCards) {
        if (mod.isGhosted) return null;
        if (mod.missingReqs && mod.missingReqs.length > 0) return null;

        let isBroken = false;
        const checkBroken = (mObj: any) => {
          let broken = typeof mObj.status === "string" && mObj.status.toLowerCase() === "broken";
          if (broken && mObj.compatible_versions && mObj.compatible_versions.length > 0 && selectedVersion) {
            if (
              selectedVersion !==
              getHighestVersion(
                typeof mObj.compatible_versions === "string"
                  ? mObj.compatible_versions.split(",").map((s: string) => s.trim())
                  : mObj.compatible_versions
              )
            ) {
              broken = false;
            }
          }
          return broken;
        };

        if (mod.isVirtual && mod.flavors) {
          if (mod.flavors.length > 0 && mod.flavors.every(checkBroken)) isBroken = true;
        } else {
          isBroken = checkBroken(mod);
        }

        if (isBroken) return null;

        let hasTier4Conflict = false;
        const checkConflictsFilter = (mObj: any) => {
          if (mObj.conflicts && mObj.conflicts.length > 0) {
            const hasConflict = mObj.conflicts.some((c: any) => {
              if (c.severity_rank != 4) return false;
              if (c.enemy_id && parsedActiveSetModIds.has(String(c.enemy_id))) return true;
              if (c.enemy_name) {
                const targetClean = c.enemy_name.replace(/\.[^/.]+$/i, "").toUpperCase();
                if (parsedActiveSetModNames.has(targetClean)) return true;
              }
              return false;
            });
            if (hasConflict) hasTier4Conflict = true;
          }
        };

        checkConflictsFilter(mod);
        if (mod.isVirtual && mod.flavors) {
          mod.flavors.forEach(checkConflictsFilter);
        }

        if (hasTier4Conflict) return null;

        const rawDLC: string[] = [];
        if (mod.requiredDLC) {
          if (typeof mod.requiredDLC === "string") {
            try {
              rawDLC.push(...JSON.parse(mod.requiredDLC));
            } catch {
              rawDLC.push(
                ...mod.requiredDLC
                  .replace(/[\{\}\[\]]/g, "")
                  .split(",")
                  .map((s: string) => s.replace(/^"/, "").replace(/"$/, "").trim())
              );
            }
          } else if (Array.isArray(mod.requiredDLC)) {
            rawDLC.push(...mod.requiredDLC);
          }
        }
        if (mod.flavors) {
          mod.flavors.forEach((f: any) => {
            if (f.requiredDLC) {
              let fDLC = f.requiredDLC;
              if (typeof f.requiredDLC === "string") {
                try {
                  fDLC = JSON.parse(f.requiredDLC);
                } catch {
                  fDLC = f.requiredDLC
                    .replace(/[\{\}\[\]]/g, "")
                    .split(",")
                    .map((s: string) => s.replace(/^"/, "").replace(/"$/, "").trim());
                }
              }
              if (Array.isArray(fDLC)) {
                fDLC.forEach((d: string) => {
                  if (!rawDLC.includes(d)) rawDLC.push(d);
                });
              }
            }
          });
        }
        const missingPacks = rawDLC.filter((p: string) => {
          const baseCode = p.split(" ")[0].toUpperCase();
          return !ownedDLC.includes(baseCode) || maskedDLC.includes(baseCode);
        });
        if (missingPacks.length > 0) return null;
      }

      if (!isCompatibleWithAvailableVersions) {
        return "ARCHIVES";
      }

      if (isModCardEquipped(mod)) {
        return "EQUIPPED";
      }

      if (hasEquippedFamilyVariant(mod)) {
        return "STANDBY_VARIANT";
      }

      return "UNEQUIPPED";
    },
    [
      activeGameSchema,
      virtualFolderIds,
      activeSetEquipContext,
      selectedVersion,
      availableGameVersions,
      hideGhostCards,
      ownedDLC,
      maskedDLC,
    ]
  );

  const modBucketMap = React.useMemo(() => {
    const map = new Map<any, ReturnType<typeof classifyVaultMod>>();
    const list = Array.isArray(displayModList) ? displayModList : [];
    for (let i = 0; i < list.length; i++) {
      const mod = list[i];
      if (mod) {
        map.set(mod, classifyVaultMod(mod));
      }
    }
    return map;
  }, [displayModList, classifyVaultMod]);

  const resolveModBucket = React.useCallback(
    (mod: any) => (modBucketMap.has(mod) ? modBucketMap.get(mod)! : classifyVaultMod(mod)),
    [modBucketMap, classifyVaultMod]
  );

  const localOnlyCount = React.useMemo(() => {
    let count = 0;
    const list = Array.isArray(displayModList) ? displayModList : [];
    for (let i = 0; i < list.length; i++) {
      const mod = list[i];
      const bucket = resolveModBucket(mod);
      if (
        bucket !== "EQUIPPED" &&
        bucket !== "UNEQUIPPED" &&
        bucket !== "STANDBY_VARIANT"
      ) {
        continue;
      }
      if (resolveModSyncSource(mod) === "local") {
        count++;
      }
    }
    return count;
  }, [displayModList, resolveModBucket]);

  const { vaultTabCounts, tabModBuckets } = React.useMemo(() => {
    const list = visibleMods || displayModList || [];
    const allList: any[] = [];
    const equippedList: any[] = [];
    const unequippedList: any[] = [];
    const archivesList: any[] = [];

    for (let i = 0; i < list.length; i++) {
      const mod = list[i];
      const bucket = resolveModBucket(mod);
      if (!bucket || bucket === "ARCHIVES_FILTERED_OUT") continue;
      if (bucket === "ARCHIVES") {
        archivesList.push(mod);
      } else if (bucket === "EQUIPPED") {
        allList.push(mod);
        equippedList.push(mod);
      } else if (bucket === "STANDBY_VARIANT") {
        allList.push(mod);
      } else if (bucket === "UNEQUIPPED") {
        allList.push(mod);
        unequippedList.push(mod);
      }
    }

    return {
      vaultTabCounts: {
        total: allList.length + archivesList.length,
        all: allList.length,
        equipped: equippedList.length,
        unequipped: unequippedList.length,
        archives: archivesList.length,
      },
      tabModBuckets: {
        ALL: allList,
        OVERVIEW: allList,
        EQUIPPED: equippedList,
        UNEQUIPPED: unequippedList,
        ARCHIVES: archivesList,
      } as Record<string, any[]>,
    };
  }, [displayModList, visibleMods, resolveModBucket]);

  const finalVisibleMods =
    tabModBuckets[equipFilter] || tabModBuckets.ALL;
  const dependencyGraph = React.useMemo(() => {
    const graph = new Map<string, any[]>();

    const equippedByName = new Map<string, any>();
    const equippedById = new Map<string, any>();
    const equippedByHash = new Map<string, any>();
    const equippedByFuzzy = new Map<string, any>();
    const equippedByFamily = new Map<string, any>();

    equippedDisplayMods.forEach((m: any) => {
      equippedByName.set(m.name, m);
      if (m.dbId) equippedById.set(String(m.dbId), m);
      if (m.hash) equippedByHash.set(m.hash, m);
      if (m.familyId) equippedByFamily.set(String(m.familyId), m);
      if (m.interchangeableIds) {
        m.interchangeableIds.forEach((id: string) => equippedById.set(String(id), m));
      }
      if (m.displayName) {
        const upper = m.displayName.toUpperCase();
        equippedByFuzzy.set(upper, m);
        equippedByFuzzy.set(upper.replace(/_/g, " "), m);
      }
    });

    equippedDisplayMods.forEach((m: any) => {
      let deps = new Set<any>();

      if (m.requirements) {
        m.requirements.forEach((r: any) => {
          const reqIdStr = typeof r === 'string' ? r : r.id || r.dbId;
          const reqName = typeof r === 'string' ? r : r.name;
          let provider = null;

          if (reqIdStr) {
            provider = equippedById.get(String(reqIdStr)) || equippedByHash.get(String(reqIdStr));
          }

          if (!provider && reqName && isNaN(Number(reqName))) {
            const reqBaseName = reqName.split(/[\\/]/).pop().replace(/\.[^/.]+$/, "").toUpperCase();

            for (const [key, p] of equippedByFuzzy.entries()) {
              if (key.includes(reqBaseName)) {
                provider = p;
                break;
              }
            }
          }

          if (provider && provider.name !== m.name) deps.add(provider);
        });
      }

      if (m.relationshipType === 'addon' && m.familyId) {
        const provider = equippedByFamily.get(String(m.familyId));
        if (provider && provider.relationshipType !== 'addon' && provider.name !== m.name) {
          deps.add(provider);
        }
      }

      deps.forEach((provider: any) => {
        let arr = graph.get(provider.name);
        if (!arr) { arr = []; graph.set(provider.name, arr); }
        arr.push(m);
      });
    });
    return graph;
  }, [equippedDisplayMods]);

  const paginatedMods = React.useMemo(
    () => finalVisibleMods.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage),
    [finalVisibleMods, currentPage, itemsPerPage]
  );

  const activePlaySetForRadar =
    Array.isArray(playSets) && activePlaySetIndex >= 0
      ? playSets[activePlaySetIndex]
      : null;

  React.useEffect(() => {
    if (equipFilter !== "OVERVIEW") return;
    const hasLoadedMods = Array.isArray(modList) && modList.length > 0;
    if (!isDesktop() || !hasLoadedMods || !activePlaySetForRadar) return;
    const scopeKey = String(activeSetName || activePlaySetForRadar?.name || "");
    if (!scopeKey) return;
    ensureBlueprintRadarCacheFresh(scopeKey, activePlaySetForRadar?.mods);
  }, [equipFilter, modList, activePlaySetForRadar, activeSetName]);

  const overviewTelemetryCacheRef = React.useRef<{
    deps: any[];
    value: any;
  } | null>(null);

  const overviewTelemetry = React.useMemo(() => {
    if (equipFilter !== "OVERVIEW") {
      return (
        overviewTelemetryCacheRef.current?.value || {
          bpTier4Count: 0,
          bpTier3Count: 0,
          bpBrokenCount: 0,
          bpUnstableCount: 0,
          bpUpdatesCount: 0,
          archiveVaultMods: [] as any[],
          missingDepsVaultMods: [] as any[],
          corruptedVaultMods: [] as any[],
          missingLabVaultMods: [] as any[],
          missingLabNexusCount: 0,
          missingLabEdgeCount: 0,
          missingLabLocalCount: 0,
          sandboxVaultMods: [] as any[],
        }
      );
    }

    const dataDeps = [
      activePlaySetForRadar,
      activeSetName,
      modList,
      displayModList,
      activeGameSchema,
      ignoredGlobal,
      networkUpdates,
      storeConflictCount,
      storeBrokenCounts,
      radarCacheTick,
      selectedVersion,
      ownedDLC,
      maskedDLC,
      modListIndex,
      resolveModBucket,
    ];
    const prevCached = overviewTelemetryCacheRef.current;
    if (
      prevCached &&
      prevCached.deps.length === dataDeps.length &&
      prevCached.deps.every((d, idx) => Object.is(d, dataDeps[idx]))
    ) {
      return prevCached.value;
    }

    const activePlaySetObj = activePlaySetForRadar;
    const rawPhysicalList = Array.isArray(modList) && modList.length > 0 ? modList : displayModList || [];
    const canEvalLive = Boolean(activePlaySetObj && Array.isArray(activePlaySetObj.mods) && rawPhysicalList.length > 0);

    const activeBpMods = canEvalLive
      ? resolveActiveBlueprintMods(
          activePlaySetObj.mods,
          rawPhysicalList,
          activeGameSchema,
          networkUpdates
        )
      : [];
    const scopeKey = String(activeSetName || activePlaySetObj?.name || "");
    const bpConflicts =
      canEvalLive && scopeKey
        ? resolveBlueprintConflicts(
            scopeKey,
            activeBpMods,
            ignoredGlobal,
            t,
            activeGameSchema
          )
        : [];

    let bpTier4Count = 0;
    let bpTier3Count = 0;
    if (canEvalLive) {
      for (const rc of bpConflicts) {
        if (Number(rc?.conflict?.severity_rank) === 4) bpTier4Count++;
        else bpTier3Count++;
      }
      if (
        bpTier4Count === 0 &&
        bpTier3Count === 0 &&
        storeConflictCount &&
        (storeConflictCount.tier4 > 0 || storeConflictCount.tier3 > 0)
      ) {
        bpTier4Count = storeConflictCount.tier4 || 0;
        bpTier3Count = storeConflictCount.tier3 || 0;
      }
    } else if (storeConflictCount) {
      bpTier4Count = storeConflictCount.tier4 || 0;
      bpTier3Count = storeConflictCount.tier3 || 0;
    }

    let bpBrokenCount = 0;
    let bpUnstableCount = 0;
    if (canEvalLive) {
      const evaluatedBpIssues = groupBrokenMods(
        activeBpMods
          .map((bm: any) =>
            evaluateModIssues(bm, {
              activeMods: activeBpMods,
              selectedVersion,
              ownedDLC: ownedDLC || [],
              maskedDLC: maskedDLC || [],
              t,
              activeGameSchema,
            })
          )
          .filter(Boolean)
      );
      for (const item of evaluatedBpIssues) {
        if (item?._alert_type === "red") bpBrokenCount++;
        else if (item?._alert_type === "amber") bpUnstableCount++;
      }
    } else if (storeBrokenCounts) {
      bpBrokenCount = storeBrokenCounts.broken || 0;
      bpUnstableCount = storeBrokenCounts.unstable || 0;
    }

    const bpUpdatesCount = canEvalLive
      ? groupUpdateMods(
          activeBpMods
            .filter((m: any) => m?.hasUpdate)
            .map((m: any) => ({ ...m, dbId: m.dbId }))
        ).length
      : Array.isArray(networkUpdates?.updated)
        ? groupUpdateMods(networkUpdates.updated).length
        : 0;

    const certMap = getCachedCertificatesMap();
    const extRegex = getExtensionRegex(activeGameSchema);
    const stemMatchCache = new Map<string, any>();
    const hasMissingVaultDeps = (m: any): boolean => {
      if (!m || typeof m !== "object") return false;
      if (Array.isArray(m.missingReqs) && m.missingReqs.length > 0) return true;
      const checkRefs = (refs: any[], excludeSelfHash?: string) => {
        if (!Array.isArray(refs) || refs.length === 0) return false;
        for (const ref of refs) {
          if (!ref) continue;
          const idStr = typeof ref === "string" ? ref : ref.id || ref.dbId;
          const nameStr = typeof ref === "string" ? ref : ref.name;
          const baseName = nameStr
            ?.split(/[\\/]/)
            .pop()
            ?.replace(extRegex, "")
            .toUpperCase();
          const isNumeric = !isNaN(Number(nameStr));
          let match = idStr
            ? modListIndex.byDbId.get(String(idStr)) ||
              modListIndex.byHash.get(String(idStr)) ||
              modListIndex.byInterchangeableId.get(String(idStr))
            : null;
          if (match && excludeSelfHash && match.hash === excludeSelfHash) match = null;
          if (!match && !isNumeric && baseName) {
            const cacheKey = excludeSelfHash ? `${baseName}::${excludeSelfHash}` : baseName;
            if (stemMatchCache.has(cacheKey)) {
              match = stemMatchCache.get(cacheKey);
            } else {
              const spaced = baseName.replace(/_/g, " ");
              const found = modListIndex.namesAndDisplayNames.find(
                (n) =>
                  (!excludeSelfHash || n.hash !== excludeSelfHash) &&
                  (n.displayNameUpper.includes(baseName) ||
                    n.displayNameSpaced.includes(spaced))
              );
              match = found ? found.orig : null;
              stemMatchCache.set(cacheKey, match);
            }
          }
          if (!match) return true;
        }
        return false;
      };
      if (checkRefs(m.requirements)) return true;
      if (checkRefs(m.twins, m.hash)) return true;
      if (m.isVirtual && Array.isArray(m.flavors)) {
        return m.flavors.some((f: any) => hasMissingVaultDeps(f));
      }
      return false;
    };

    const archiveVaultMods: any[] = [];
    const missingDepsVaultMods: any[] = [];
    const corruptedVaultMods: any[] = [];
    const missingLabVaultMods: any[] = [];
    let missingLabNexusCount = 0;
    let missingLabEdgeCount = 0;
    let missingLabLocalCount = 0;
    const sandboxVaultMods: any[] = [];

    for (let i = 0; i < (displayModList || []).length; i++) {
      const mod = displayModList[i];
      const bucket = resolveModBucket(mod);
      if (!bucket || bucket === "ARCHIVES_FILTERED_OUT") continue;

      const isLocalFolderCard = Boolean(
        mod.isVirtual &&
          (mod.hash?.startsWith("local_set_") || mod.name?.startsWith("LOCAL_SET_")) &&
          !mod.isCollection
      );

      if (bucket === "ARCHIVES") {
        archiveVaultMods.push(mod);
        continue;
      }

      if (isSandboxVaultArtifact(mod)) {
        sandboxVaultMods.push(mod);
      }

      if (!isLocalFolderCard && hasMissingVaultDeps(mod)) {
        missingDepsVaultMods.push(mod);
      }

      const health = resolveModHealthStatus(mod);
      if (health === "corrupted" || health === "quarantined") {
        corruptedVaultMods.push(mod);
      }

      if (!isLocalFolderCard && !isVaultModLabVerified(mod, certMap)) {
        missingLabVaultMods.push(mod);
        const src = resolveModSyncSource(mod);
        if (src === "nexus") missingLabNexusCount++;
        else if (src === "edge") missingLabEdgeCount++;
        else missingLabLocalCount++;
      }
    }

    const computedResult = {
      bpTier4Count,
      bpTier3Count,
      bpBrokenCount,
      bpUnstableCount,
      bpUpdatesCount,
      archiveVaultMods,
      missingDepsVaultMods,
      corruptedVaultMods,
      missingLabVaultMods,
      missingLabNexusCount,
      missingLabEdgeCount,
      missingLabLocalCount,
      sandboxVaultMods,
    };
    overviewTelemetryCacheRef.current = {
      deps: dataDeps,
      value: computedResult,
    };
    return computedResult;
  }, [
    equipFilter,
    activePlaySetForRadar,
    activeSetName,
    modList,
    displayModList,
    activeGameSchema,
    ignoredGlobal,
    networkUpdates,
    storeConflictCount,
    storeBrokenCounts,
    radarCacheTick,
    selectedVersion,
    ownedDLC,
    maskedDLC,
    modListIndex,
    resolveModBucket,
    t,
  ]);

  const handleCreateLocalFolder = React.useCallback(() => {
    const newId = `f_${Date.now()}`;
    setActiveLocalFolder(newId);
    setIsLocalFolderEditorOpen(true);
  }, []);

  const handleOpenVersionPool = React.useCallback(() => {
    setIsVersionPoolOpen(true);
  }, []);

  const handleOpenDlcManager = React.useCallback(() => {
    useModalStore.getState().setIsDlcManagerOpen(true);
  }, []);

  const handleResetFilters = React.useCallback(() => {
    setSearchQuery("");
    setActiveCategory("ALL");
    setActiveSubType("ALL");
    if (setExclusiveSlotFilter) setExclusiveSlotFilter("ALL");
    if (setDlcFilter) setDlcFilter("ALL");
    if (setFilterSource) setFilterSource("ALL");
    setFilterStatus("ALL");
    setHideGhostCards(false);
  }, [
    setSearchQuery,
    setActiveCategory,
    setActiveSubType,
    setExclusiveSlotFilter,
    setDlcFilter,
    setFilterSource,
    setFilterStatus,
  ]);

  const handleVaultContextMenu = React.useCallback((e: any, mod: any) => {
    setVaultContextMenu({ x: e.clientX, y: e.clientY, mod });
  }, []);

  return (
    <div className="flex-1 overflow-visible pr-4 relative">
      <ViewHeader
        title={t("vault_title", "Your {Vault}")}
        subtitle={t("vault_subtitle", "Local library, secured assets, and installed {mods}")}
        icon={<span className="material-symbols-outlined !text-3xl text-[var(--accent)]">{t("icon_account_balance", "account_balance")}</span>}
        breadcrumb={equipFilter !== "OVERVIEW" ? t(`filter_${equipFilter.toLowerCase()}`, equipFilter) : undefined}
        onTitleClick={() => setEquipFilter("OVERVIEW")}
      >
        {equipFilter !== "OVERVIEW" && (
          <VaultFilters
            t={t}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            activeCategory={activeCategory}
            setActiveCategory={setActiveCategory}
            activeSubType={activeSubType}
            setActiveSubType={setActiveSubType}
            exclusiveSlotFilter={exclusiveSlotFilter}
            setExclusiveSlotFilter={setExclusiveSlotFilter}
            dlcFilter={dlcFilter}
            setDlcFilter={setDlcFilter}
            activeGameSchema={activeGameSchema}
            filterSource={filterSource}
            setFilterSource={setFilterSource}
            filterStatus={filterStatus}
            setFilterStatus={setFilterStatus}
            equipFilter={equipFilter}
            setEquipFilter={setEquipFilter}
            displayModList={displayModList}
            selectedVersion={selectedVersion}
            hideGhostCards={hideGhostCards}
            setHideGhostCards={setHideGhostCards}
            vaultLayout={vaultLayout}
            setVaultLayout={setVaultLayout}
            onCreateLocalFolder={handleCreateLocalFolder}
            emptyLocalNodeCount={emptyLocalFolderIds.length}
            onClearEmptyLocalNodes={handleClearEmptyLocalFolders}
            onOpenVersionPool={handleOpenVersionPool}
            onOpenDlcManager={handleOpenDlcManager}
            isBulkMode={isBulkMode}
            setIsBulkMode={setIsBulkMode}
            setSelectedMods={setSelectedMods}
          />
        )}
      </ViewHeader>

      <VaultTabs t={t} equipFilter={equipFilter} setEquipFilter={setEquipFilter} vaultTabCounts={vaultTabCounts} finalVisibleMods={finalVisibleMods} equippedDisplayMods={equippedDisplayMods} visibleMods={visibleMods} displayModList={displayModList} selectedVersion={selectedVersion} />

      {equipFilter === "OVERVIEW" ? (() => {
        const openModDossierFromVault = (target: any) => {
          const item =
            typeof target === "object" && target !== null && target.targetMod
              ? target.targetMod
              : target;
          if (!item) return;
          if (item.isVirtual && item.isLocalOverride && !item.isCollection) {
            const targetId = item.dbId || item.familyId || item.setId;
            if (targetId) {
              window.dispatchEvent(
                new CustomEvent("openLocalFolderEditor", { detail: targetId })
              );
            }
            return;
          }
          let resolved = item;
          if (typeof item === "string" || (!item.hash && !item.flavors)) {
            const lookupKey =
              typeof item === "string"
                ? item
                : item.rawName || item.name || item.id || "";
            resolved =
              modListIndex?.byHash?.get(lookupKey) ||
              modListIndex?.byName?.get(lookupKey) ||
              modListIndex?.byDbId?.get(String(lookupKey)) ||
              (displayModList || []).find(
                (m: any) =>
                  m?.name === lookupKey ||
                  m?.hash === lookupKey ||
                  m?.dbId === lookupKey ||
                  m?.displayName === lookupKey
              ) ||
              (typeof item === "string"
                ? { name: item, displayName: item, isStub: true }
                : item);
          }
          if (setMetaNameInput) setMetaNameInput(resolved.displayName || resolved.name || "");
          if (setMetaAuthorInput) setMetaAuthorInput(resolved.author || "");
          if (setMetaDescInput) setMetaDescInput(resolved.description || "");
          if (setMetaImageInput) setMetaImageInput(resolved.image_url || resolved.imageUrl || "");
          if (setMetaUrlInput) setMetaUrlInput(resolved.url || "");
          if (setMetaVersionInput) {
            setMetaVersionInput(resolved.latest_version || resolved.version || "");
          }
          if (setMetaAllowWriteInput) setMetaAllowWriteInput(resolved.allow_write || false);
          if (setActiveDossier) setActiveDossier(resolved);
        };

        const handleToggleOverviewMod = (
          modItem: any,
          currentlyEquipped: boolean,
          overrideBroken = false,
          keepBoth = false
        ) => {
          if (!modItem?.name || typeof toggleInActiveSet !== "function") return;
          toggleInActiveSet(
            modItem.name,
            !overrideBroken,
            currentlyEquipped,
            !currentlyEquipped,
            {
              confirmedSwap: !keepBoth,
              skipHighlanderSwap: Boolean(keepBoth),
              confirmedAlert: true,
            }
          );
        };

        const {
          bpTier4Count,
          bpTier3Count,
          bpBrokenCount,
          bpUnstableCount,
          bpUpdatesCount,
          archiveVaultMods,
          missingDepsVaultMods,
          corruptedVaultMods,
          missingLabVaultMods,
          missingLabNexusCount,
          missingLabEdgeCount,
          missingLabLocalCount,
          sandboxVaultMods,
        } = overviewTelemetry;

        const bpCriticalTotal = bpTier4Count + bpBrokenCount;
        const bpWarningTotal = bpTier3Count + bpUnstableCount;
        const bpConflictsTotal = bpTier4Count + bpTier3Count;
        const bpIncompatibleTotal = bpBrokenCount + bpUnstableCount;
        const bpAlertTotal = bpCriticalTotal + bpWarningTotal + bpUpdatesCount;
        const bpBreakdownLine = `${bpUpdatesCount} ${t("updates_modal_title", "Updates")} • ${bpConflictsTotal} ${t("tab_matrix", "Conflicts")} • ${bpIncompatibleTotal} ${t("citizen_action_incompatible", "Incompatible")}`;

        const resetToVaultWithFilter = (nextSource = "ALL", nextStatus = "ALL") => {
          setSearchQuery("");
          setActiveCategory("ALL");
          setActiveSubType("ALL");
          if (typeof setExclusiveSlotFilter === "function") setExclusiveSlotFilter("ALL");
          if (typeof setDlcFilter === "function") setDlcFilter("ALL");
          if (typeof setFilterSource === "function") setFilterSource(nextSource);
          setFilterStatus(nextStatus);
          setHideGhostCards(false);
          setEquipFilter("ALL");
        };

        const hygieneCount = corruptedVaultMods.length + emptyLocalFolderIds.length;
        const totalVaultHygieneAlerts =
          archiveVaultMods.length + missingDepsVaultMods.length + hygieneCount;

        return (
        <div>
          <CommandScreenLayout>
            <CommandScreenBody>
              <CommandScreenMain>
                {/* Row 1: Blueprint Alerts — Summary Alert Cards Only (Matches Radar Sweep & Command Center) */}
                <div className="flex flex-col gap-4 w-full">
                  <CommandScreenSectionHeading
                    title={t("blueprint_alerts_title", "{Blueprint} Alerts")}
                    subtitle={
                      playSets?.[activePlaySetIndex]?.name ||
                      t("term_blueprint", "{Blueprint}")
                    }
                    icon={t("icon_shield", "shield")}
                    iconColorClass={
                      bpCriticalTotal > 0
                        ? "text-[var(--danger)]"
                        : bpWarningTotal > 0
                          ? "text-[var(--warning)]"
                          : bpUpdatesCount > 0
                            ? "text-[var(--accent)]"
                            : "text-[var(--success)]"
                    }
                    onJump={() =>
                      useModalStore.getState().setIsConflictRadarOpen(true)
                    }
                  />
                  <div className="sa-card-grid w-full">
                    {/* Anchor Card */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={
                        bpCriticalTotal > 0
                          ? t("icon_gpp_bad", "gpp_bad")
                          : bpWarningTotal > 0
                            ? t("icon_warning_amber", "warning_amber")
                            : bpUpdatesCount > 0
                              ? t("icon_update", "update")
                              : t("icon_check_circle", "check_circle")
                      }
                      accentVar={
                        bpCriticalTotal > 0
                          ? "var(--danger)"
                          : bpWarningTotal > 0
                            ? "var(--warning)"
                            : bpUpdatesCount > 0
                              ? "var(--accent)"
                              : "var(--success)"
                      }
                      iconColorClass={
                        bpCriticalTotal > 0
                          ? "text-[var(--danger)]"
                          : bpWarningTotal > 0
                            ? "text-[var(--warning)]"
                            : bpUpdatesCount > 0
                              ? "text-[var(--accent)]"
                              : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_radar", "radar")}
                      badgeLabel={
                        bpAlertTotal > 0
                          ? `${bpAlertTotal} ${t("alerts", "Alerts")}`
                          : t("sys_stable", "System Stable")
                      }
                      overline={
                        playSets?.[activePlaySetIndex]?.name ||
                        t("term_blueprint", "{Blueprint}")
                      }
                      title={
                        bpCriticalTotal > 0
                          ? t("crit_fail", "Critical Failures")
                          : bpWarningTotal > 0
                            ? t("system_alerts_title", "System Alerts")
                            : bpUpdatesCount > 0
                              ? t("updates_avail", "Updates Available")
                              : t("sys_stable", "System Stable")
                      }
                      description={bpBreakdownLine}
                      actionIcon={t("icon_radar", "radar")}
                      actionLabel={t("radar_title", "Conflict Scanner")}
                      onAction={() =>
                        useModalStore.getState().setIsConflictRadarOpen(true)
                      }
                      onClick={() =>
                        useModalStore.getState().setIsConflictRadarOpen(true)
                      }
                    />

                    {/* Card 2: Critical Failures */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_gpp_bad", "gpp_bad")}
                      accentVar={bpCriticalTotal > 0 ? "var(--danger)" : "var(--success)"}
                      iconColorClass={
                        bpCriticalTotal > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_swords", "swords")}
                      badgeLabel={`${bpCriticalTotal}`}
                      overline={`${bpTier4Count} S4 • ${bpBrokenCount} ${t("status_corrupted", "Corrupted")}`}
                      title={t("crit_fail", "Critical Failures")}
                      description={t(
                        "radar_fatal_desc",
                        "Severity 4 collisions, broken {mods}, or missing required dependencies in your active {Blueprint}."
                      )}
                      actionIcon={t("icon_troubleshoot", "troubleshoot")}
                      actionLabel={`${t("btn_review", "Review")} (${bpCriticalTotal})`}
                      onAction={() => setAlertsPanelMode("critical")}
                      onClick={() => setAlertsPanelMode("critical")}
                    />

                    {/* Card 3: Warnings / System Alerts */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_warning_amber", "warning_amber")}
                      accentVar={bpWarningTotal > 0 ? "var(--warning)" : "var(--success)"}
                      iconColorClass={
                        bpWarningTotal > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_tune", "tune")}
                      badgeLabel={`${bpWarningTotal}`}
                      overline={`${bpTier3Count} S3 • ${bpUnstableCount} ${t("label_unstable", "Unstable")}`}
                      title={t("system_alerts_title", "System Alerts")}
                      description={t(
                        "radar_tuning_desc",
                        "Severity 3 load-order overrides, unstable {mods}, or patch warnings in your active {Blueprint}."
                      )}
                      actionIcon={t("icon_tune", "tune")}
                      actionLabel={`${t("btn_review", "Review")} (${bpWarningTotal})`}
                      onAction={() => setAlertsPanelMode("alert")}
                      onClick={() => setAlertsPanelMode("alert")}
                    />

                    {/* Card 4: Updates Available */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_update", "update")}
                      accentVar={bpUpdatesCount > 0 ? "var(--accent)" : "var(--success)"}
                      iconColorClass={
                        bpUpdatesCount > 0 ? "text-[var(--accent)]" : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_cloud_download", "cloud_download")}
                      badgeLabel={`${bpUpdatesCount}`}
                      overline={t("blueprint_alerts_title", "{Blueprint} Alerts")}
                      title={t("updates_avail", "Updates Available")}
                      description={t(
                        "vault_bp_updates_card_desc",
                        "Verified {Nexus} and Static Edge updates detected for {mods} equipped in your active {Blueprint}."
                      )}
                      actionIcon={t("icon_update", "update")}
                      actionLabel={`${t("updates_avail", "Updates Available")} (${bpUpdatesCount})`}
                      onAction={() => useModalStore.getState().setShowUpdatesModal(true)}
                      onClick={() => useModalStore.getState().setShowUpdatesModal(true)}
                    />
                  </div>
                </div>

                {/* Row 2: Vault Alerts — Summary Alert Cards Opening SidePanel (Zero Vault Filter Bouncing) */}
                <div className="flex flex-col gap-4 w-full">
                  <CommandScreenSectionHeading
                    title={t("vault_alerts_title", "{Vault} Alerts")}
                    subtitle={t(
                      "vault_alerts_row_sub",
                      "Cross-backup archive mismatches, missing dependencies, and hygiene across your entire {Vault}."
                    )}
                    icon={t("icon_account_balance", "account_balance")}
                    iconColorClass={
                      missingDepsVaultMods.length > 0 || corruptedVaultMods.length > 0
                        ? "text-[var(--danger)]"
                        : totalVaultHygieneAlerts > 0
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                    }
                    onJump={() =>
                      setOverviewDrawer({ group: "vault_alerts", subTab: "ALL" })
                    }
                  />
                  <div className="sa-card-grid w-full">
                    {/* Anchor Card */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={
                        totalVaultHygieneAlerts > 0
                          ? t("icon_inventory_2", "inventory_2")
                          : t("icon_verified", "verified")
                      }
                      accentVar={
                        missingDepsVaultMods.length > 0 || corruptedVaultMods.length > 0
                          ? "var(--danger)"
                          : totalVaultHygieneAlerts > 0
                            ? "var(--warning)"
                            : "var(--success)"
                      }
                      iconColorClass={
                        missingDepsVaultMods.length > 0 || corruptedVaultMods.length > 0
                          ? "text-[var(--danger)]"
                          : totalVaultHygieneAlerts > 0
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_account_balance", "account_balance")}
                      badgeLabel={`${totalVaultHygieneAlerts} ${t("alerts", "Alerts")}`}
                      overline={t("term_vault", "{Vault}")}
                      title={t("vault_alerts_title", "{Vault} Alerts")}
                      description={t(
                        "vault_alerts_anchor_desc",
                        "Inspect {Vault}-wide missing dependencies, cross-backup archives, and {mod} version pools in one panel."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${totalVaultHygieneAlerts})`}
                      onAction={() =>
                        setOverviewDrawer({ group: "vault_alerts", subTab: "ALL" })
                      }
                      secondaryActionIcon={t("icon_history", "history")}
                      secondaryActionLabel={t("term_backups", "{Backups}")}
                      onSecondaryAction={() => setIsVersionPoolOpen(true)}
                      onClick={() =>
                        setOverviewDrawer({ group: "vault_alerts", subTab: "ALL" })
                      }
                    />

                    {/* Card 2: Archives */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_archive", "archive")}
                      accentVar={
                        archiveVaultMods.length > 0 ? "var(--warning)" : "var(--success)"
                      }
                      iconColorClass={
                        archiveVaultMods.length > 0
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_update_disabled", "update_disabled")}
                      badgeLabel={`${archiveVaultMods.length}`}
                      overline={t("vault_alerts_title", "{Vault} Alerts")}
                      title={t("filter_archives", "Archives")}
                      description={t(
                        "vault_archives_cross_backup_desc",
                        "No {mod} and game versions match across your current installation or any {Backups}."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("filter_archives", "Archives")} (${archiveVaultMods.length})`}
                      onAction={() =>
                        setOverviewDrawer({
                          group: "vault_alerts",
                          subTab: "ARCHIVES",
                        })
                      }
                      onClick={() =>
                        setOverviewDrawer({
                          group: "vault_alerts",
                          subTab: "ARCHIVES",
                        })
                      }
                    />

                    {/* Card 3: Missing Dependencies Across Entire Vault */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_extension_off", "extension_off")}
                      accentVar={
                        missingDepsVaultMods.length > 0
                          ? "var(--danger)"
                          : "var(--success)"
                      }
                      iconColorClass={
                        missingDepsVaultMods.length > 0
                          ? "text-[var(--danger)]"
                          : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_account_tree", "account_tree")}
                      badgeLabel={`${missingDepsVaultMods.length}`}
                      overline={t("vault_alerts_title", "{Vault} Alerts")}
                      title={t("badge_missing_dep", "Missing Dependency")}
                      description={t(
                        "vault_missing_deps_all_desc",
                        "{Mods} across your entire {Vault} missing required companion {mods} or coupled twins."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${missingDepsVaultMods.length})`}
                      onAction={() =>
                        setOverviewDrawer({
                          group: "vault_alerts",
                          subTab: "MISSING_DEPS",
                        })
                      }
                      onClick={() =>
                        setOverviewDrawer({
                          group: "vault_alerts",
                          subTab: "MISSING_DEPS",
                        })
                      }
                    />

                    {/* Card 4: Corrupted & Hygiene */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_pest_control", "pest_control")}
                      accentVar={
                        corruptedVaultMods.length > 0
                          ? "var(--danger)"
                          : emptyLocalFolderIds.length > 0
                            ? "var(--warning)"
                            : "var(--success)"
                      }
                      iconColorClass={
                        corruptedVaultMods.length > 0
                          ? "text-[var(--danger)]"
                          : emptyLocalFolderIds.length > 0
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_report", "report")}
                      badgeLabel={`${hygieneCount}`}
                      overline={`${corruptedVaultMods.length} ${t("status_corrupted", "Corrupted")} • ${emptyLocalFolderIds.length} ${t("local_folders", "Empty Folders")}`}
                      title={t("vault_hygiene_tab", "Corrupted & Hygiene")}
                      description={t(
                        "vault_corrupted_all_desc",
                        "{Mods} flagged as broken or quarantined and empty local folders across your {Vault}."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${hygieneCount})`}
                      onAction={() =>
                        setOverviewDrawer({
                          group: "vault_alerts",
                          subTab: "HYGIENE",
                        })
                      }
                      onClick={() =>
                        setOverviewDrawer({
                          group: "vault_alerts",
                          subTab: "HYGIENE",
                        })
                      }
                    />
                  </div>
                </div>

                {/* Row 3: Missing Lab Reports — Summary Cards by Source Opening SidePanel */}
                <div className="flex flex-col gap-4 w-full">
                  <CommandScreenSectionHeading
                    title={t("vault_missing_lab_title", "Missing {Lab} Reports")}
                    subtitle={t(
                      "vault_missing_lab_sub",
                      "Any {mod} across Static Edge, {Nexus}, or Local without a verified {Lab} report."
                    )}
                    icon={t("icon_science", "science")}
                    iconColorClass={
                      missingLabVaultMods.length > 0
                        ? "text-[var(--warning)]"
                        : "text-[var(--success)]"
                    }
                    onJump={() =>
                      setOverviewDrawer({ group: "missing_lab", subTab: "ALL" })
                    }
                  />
                  <div className="sa-card-grid w-full">
                    {/* Anchor Card */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_science", "science")}
                      accentVar={
                        missingLabVaultMods.length > 0
                          ? "var(--warning)"
                          : "var(--success)"
                      }
                      iconColorClass={
                        missingLabVaultMods.length > 0
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_biotech", "biotech")}
                      badgeLabel={`${missingLabVaultMods.length} ${t("unverified", "Unverified")}`}
                      overline={t("term_lab", "{Lab}")}
                      title={t("vault_missing_lab_title", "Missing {Lab} Reports")}
                      description={t(
                        "vault_missing_lab_desc",
                        "Verify runtime stability in {Lab} to seal local certificates for Static Edge and {Nexus} {mods}."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${missingLabVaultMods.length})`}
                      onAction={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "ALL" })
                      }
                      secondaryActionIcon={t("icon_science", "science")}
                      secondaryActionLabel={t("open_homestead_lab", "Open {Lab}")}
                      onSecondaryAction={() =>
                        (props.setView || useStore.getState().setView)("lab")
                      }
                      onClick={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "ALL" })
                      }
                    />

                    {/* Card 2: Nexus Missing Lab */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_hub", "hub")}
                      accentVar={
                        missingLabNexusCount > 0 ? "var(--accent)" : "var(--success)"
                      }
                      iconColorClass={
                        missingLabNexusCount > 0
                          ? "text-[var(--accent)]"
                          : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_science", "science")}
                      badgeLabel={`${missingLabNexusCount}`}
                      overline={t("badge_source_nexus", "{Nexus}")}
                      title={t("vault_missing_lab_nexus_card", "{Nexus} Unverified")}
                      description={t(
                        "vault_missing_lab_nexus_desc",
                        "Installed Tier-0 {Nexus} {mods} without a local {Lab} runtime certificate on this rig."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${missingLabNexusCount})`}
                      onAction={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "NEXUS" })
                      }
                      onClick={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "NEXUS" })
                      }
                    />

                    {/* Card 3: Static Edge Missing Lab */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_rss_feed", "rss_feed")}
                      accentVar={
                        missingLabEdgeCount > 0 ? "var(--warning)" : "var(--success)"
                      }
                      iconColorClass={
                        missingLabEdgeCount > 0
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_science", "science")}
                      badgeLabel={`${missingLabEdgeCount}`}
                      overline={t("badge_source_edge", "Edge")}
                      title={t("vault_missing_lab_edge_card", "Static Edge Unverified")}
                      description={t(
                        "vault_missing_lab_edge_desc",
                        "Subscribed Static Edge {mods} awaiting local {Lab} runtime verification."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${missingLabEdgeCount})`}
                      onAction={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "EDGE" })
                      }
                      onClick={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "EDGE" })
                      }
                    />

                    {/* Card 4: Local Missing Lab */}
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_hard_drive", "hard_drive")}
                      accentVar={
                        missingLabLocalCount > 0 ? "var(--warning)" : "var(--success)"
                      }
                      iconColorClass={
                        missingLabLocalCount > 0
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                      }
                      badgeIcon={t("icon_science", "science")}
                      badgeLabel={`${missingLabLocalCount}`}
                      overline={t("badge_source_local", "Local")}
                      title={t("vault_missing_lab_local_card", "Local Unverified")}
                      description={t(
                        "vault_missing_lab_local_desc",
                        "Standalone local {Vault} {mods} without a sealed {Lab} verification report."
                      )}
                      actionIcon={t("icon_view_sidebar", "view_sidebar")}
                      actionLabel={`${t("btn_review", "Review")} (${missingLabLocalCount})`}
                      onAction={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "LOCAL" })
                      }
                      onClick={() =>
                        setOverviewDrawer({ group: "missing_lab", subTab: "LOCAL" })
                      }
                    />
                  </div>
                </div>

                {/* Row 4: Sandbox Artifacts — Anchor Card Links to Vault Filter + Interactive ModCards (Equip / Unequip / Dossier) */}
                <div className="flex flex-col gap-4 w-full">
                  <CommandScreenSectionHeading
                    title={t("vault_sandbox_row_title", "Sandbox {Mods}")}
                    subtitle={t(
                      "vault_sandbox_row_sub",
                      "Equip, unequip, or inspect local Sandbox builds directly, or jump to the {Vault} Sandbox filter."
                    )}
                    icon={t("icon_construction", "construction")}
                    iconColorClass="text-[var(--accent)]"
                    onJump={() => resetToVaultWithFilter("SANDBOX", "ALL")}
                  />
                  <div className="sa-card-grid w-full">
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_construction", "construction")}
                      accentVar="var(--accent)"
                      iconColorClass="text-[var(--accent)]"
                      badgeIcon={t("icon_code", "code")}
                      badgeLabel={`${sandboxVaultMods.length} ${t("filter_dev", "Sandbox")}`}
                      overline={t("filter_dev", "Sandbox")}
                      title={t("vault_sandbox_row_title", "Sandbox {Mods}")}
                      description={t(
                        "vault_sandbox_row_desc",
                        "Test local Sandbox {mods} in your active {Blueprint}, open their Dossier, or filter all Sandbox builds in {Vault}."
                      )}
                      actionIcon={t("icon_filter_alt", "filter_alt")}
                      actionLabel={`${t("view_all", "View All")} (${sandboxVaultMods.length})`}
                      onAction={() => resetToVaultWithFilter("SANDBOX", "ALL")}
                      secondaryActionIcon={t("icon_handyman", "handyman")}
                      secondaryActionLabel={t("nav_workshop", "Workshop")}
                      onSecondaryAction={() => {
                        if (session) {
                          (props.setView || useStore.getState().setView)("MasonHub");
                        } else {
                          resetToVaultWithFilter("SANDBOX", "ALL");
                        }
                      }}
                      onClick={() => resetToVaultWithFilter("SANDBOX", "ALL")}
                    />
                    {sandboxVaultMods.slice(0, 3).map((item: any, idx: number) => {
                      const isEquipped = activeSetEquipContext.isModCardEquipped(item);
                      return (
                        <ModCard
                          key={`sandbox-${item.hash || item.name || idx}`}
                          layout="standard"
                          hideHitBox={true}
                          mod={item}
                          gameVersion={selectedVersion}
                          ownedDLC={ownedDLC}
                          maskedDLC={maskedDLC}
                          anarchyRules={anarchyRules}
                          isInActiveSet={isEquipped}
                          onSelect={() => openModDossierFromVault(item)}
                          onInspectItem={(target: any) => openModDossierFromVault(target)}
                          onToggleSet={(
                            e: React.MouseEvent,
                            overrideBroken = false,
                            keepBoth = false
                          ) => {
                            e.stopPropagation();
                            handleToggleOverviewMod(
                              item,
                              isEquipped,
                              overrideBroken,
                              keepBoth
                            );
                          }}
                          onContextMenu={(e: React.MouseEvent) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleVaultContextMenu(e, item);
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              </CommandScreenMain>

              <CommandScreenSidebar
                title={t("quick_actions", "Quick Actions")}
                icon={t("icon_bolt", "bolt")}
                metrics={
                  <>
                    <CommandScreenMetricTile
                      icon={t("icon_account_balance", "account_balance")}
                      value={vaultTabCounts.all}
                      label={t("filter_all", "All")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setEquipFilter("ALL")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_verified_user", "verified_user")}
                      value={vaultTabCounts.equipped}
                      label={t("status_active", "Active")}
                      valueColorClass="text-[var(--success)]"
                      onClick={() => setEquipFilter("EQUIPPED")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_schedule", "schedule")}
                      value={vaultTabCounts.unequipped}
                      label={t("status_standby", "Standby")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setEquipFilter("UNEQUIPPED")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_hard_drive", "hard_drive")}
                      value={localOnlyCount}
                      label={t("badge_source_local", "Local")}
                      valueColorClass="theme-text-accent"
                      onClick={() => {
                        setEquipFilter("ALL");
                        setFilterSource && setFilterSource("LOCAL");
                        setFilterStatus("ALL");
                        setActiveCategory("ALL");
                        setActiveSubType("ALL");
                      }}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_folder_shared", "folder_shared")}
                      value={localFolderCount}
                      label={t("local_folders", "Local Folders")}
                      valueColorClass="theme-text-accent"
                      onClick={() => {
                        setEquipFilter("ALL");
                        if (setFilterSource) {
                          setFilterSource("LOCAL_FOLDERS");
                          setActiveCategory("ALL");
                        } else {
                          setActiveCategory("LOCAL_FOLDERS");
                        }
                      }}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_inventory_2", "inventory_2")}
                      value={vaultTabCounts.archives}
                      label={t("archives", "Archives")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setEquipFilter("ARCHIVES")}
                    />
                  </>
                }
              >
                <div className="flex flex-col gap-4">
                  <CommandScreenQuickLink
                    icon={t("icon_hard_drive", "hard_drive")}
                    title={t("badge_source_local", "Local")}
                    subtitle={`${localOnlyCount} ${t("tab_mods", "{Mods}")}`}
                    iconColorClass="text-[var(--accent)]"
                    onClick={() => {
                      setEquipFilter("ALL");
                      setFilterSource && setFilterSource("LOCAL");
                      setFilterStatus("ALL");
                      setActiveCategory("ALL");
                      setActiveSubType("ALL");
                    }}
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_folder_shared", "folder_shared")}
                    title={t("local_folders", "Local Folders")}
                    subtitle={`${localFolderCount} ${t("title_artifacts", "Your {Mods}")}`}
                    iconColorClass="text-[var(--accent)]"
                    onClick={() => {
                      setEquipFilter("ALL");
                      if (setFilterSource) {
                        setFilterSource("LOCAL_FOLDERS");
                        setActiveCategory("ALL");
                      } else {
                        setActiveCategory("LOCAL_FOLDERS");
                      }
                    }}
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_create_new_folder", "create_new_folder")}
                    title={t("quick_create_node", "Create Local Folder")}
                    subtitle={t("quick_create_node_desc", "Create a new local folder to organize your {mods}.")}
                    iconColorClass="text-[var(--accent)]"
                    onClick={() => {
                      handleCreateLocalFolder();
                    }}
                  />

                  {emptyLocalFolderIds.length > 0 && (
                    <CommandScreenQuickLink
                      icon={t("icon_delete_sweep", "delete_sweep")}
                      title={`${t("vault_clear_empty_nodes", "Clear Empty Nodes")} (${emptyLocalFolderIds.length})`}
                      subtitle={t(
                        "vault_clear_empty_nodes_desc",
                        "Remove empty local folders that contain 0 {mods}."
                      )}
                      onClick={handleClearEmptyLocalFolders}
                      iconColorClass="text-[var(--warning)]"
                    />
                  )}

                  <CommandScreenQuickLink
                    icon={t("icon_history", "history")}
                    title={t("version_pool_title", "{Mod} Version {Backups}")}
                    subtitle={t("version_pool_subtitle", "Manage archived {mod} versions and auto-version matching")}
                    onClick={() => setIsVersionPoolOpen(true)}
                    iconColorClass="text-[var(--accent)]"
                  />

                  <CommandScreenQuickLink
                    icon={t("icon_extension", "extension")}
                    title={t("dlc_manager_title", "DLC Manager")}
                    subtitle={t(
                      "dlc_manager_quick_sub",
                      "Correct installed DLC packs and mask selected DLC on game launch"
                    )}
                    onClick={() => useModalStore.getState().setIsDlcManagerOpen(true)}
                    iconColorClass="text-[var(--accent)]"
                  />

                  {vaultTabCounts.archives > 0 && (
                    <CommandScreenQuickLink
                      icon={t("icon_delete_sweep", "delete_sweep")}
                      title={t("purge_archives", "Purge Archives")}
                      subtitle={t("purge_desc", "Initiate irreversible purge of the selected archives from local storage. this action cannot be aborted.")}
                      onClick={() => {
                        const allFilesToPurge = new Map<string, string>();
                        displayModList.forEach((mod: any) => {
                          if (resolveModBucket(mod) === "ARCHIVES") {
                            if (mod.isVirtual && mod.flavors) {
                              mod.flavors.forEach((f: any) => {
                                if (f.name) allFilesToPurge.set(f.name, f.displayName || mod.displayName || f.name);
                              });
                            } else if (mod.name) {
                              allFilesToPurge.set(mod.name, mod.displayName || mod.name);
                            }
                          }
                        });
                        setPurgeTargetFiles(Array.from(allFilesToPurge.entries()).map(([file, name]) => ({ file, name })) as any);
                      }}
                      iconColorClass="text-[var(--danger)]"
                    />
                  )}

                  <CommandScreenQuickLink
                    icon={t("icon_auto_awesome", "auto_awesome")}
                    title={t("term_nexus", "{Nexus}")}
                    subtitle={t("nexus_core", "Nexus Integration")}
                    onClick={() => useStore.getState().setView("nexus")}
                    iconColorClass="text-[var(--accent)]"
                  />
                </div>
              </CommandScreenSidebar>
            </CommandScreenBody>
          </CommandScreenLayout>
        </div>
        );
      })() : (
        <div className="flex flex-col gap-4 w-full mt-2">
          <VaultGrid
            vaultLayout={vaultLayout}
            allVisibleMods={finalVisibleMods}
            paginatedMods={paginatedMods}
            t={t}
            playSets={playSets}
            activePlaySetIndex={activePlaySetIndex}
            activeGameSchema={activeGameSchema}
            anarchyRules={anarchyRules}
            isBulkMode={isBulkMode}
            selectedMods={selectedMods}
            setDrawerConfirmHash={setDrawerConfirmHash}
            toggleInActiveSet={toggleInActiveSet}
            isVersionMatch={isVersionMatch}
            selectedVersion={selectedVersion}
            setMetaNameInput={setMetaNameInput}
            setMetaAuthorInput={setMetaAuthorInput}
            setMetaVersionInput={setMetaVersionInput}
            setMetaDescInput={setMetaDescInput}
            setMetaImageInput={setMetaImageInput}
            setMetaAllowWriteInput={setMetaAllowWriteInput}
            setActiveDossier={setActiveDossier}
            setIsDropzoneOpen={setIsDropzoneOpen}
            currentPage={currentPage}
            setCurrentPage={setCurrentPage}
            totalPages={Math.max(1, Math.ceil(finalVisibleMods.length / itemsPerPage))}
            equippedDisplayMods={equippedDisplayMods}
            modListIndex={modListIndex}
            dependencyGraph={dependencyGraph}
            uppercaseEquippedMods={uppercaseEquippedMods}
            ownedDLC={ownedDLC}
            maskedDLC={maskedDLC}
            displayModList={displayModList}
            supabase={supabase}
            setMetaUrlInput={setMetaUrlInput}
            applyConflictOverride={applyConflictOverride}
            setActiveTier3Conflict={setActiveTier3Conflict}
            expandedFolder={expandedFolder}
            setExpandedFolder={setExpandedFolder}
            hideGhostCards={hideGhostCards}
            hasActiveFilters={Boolean(searchQuery?.trim() || activeCategory !== "ALL" || activeSubType !== "ALL" || (exclusiveSlotFilter && exclusiveSlotFilter !== "ALL") || (dlcFilter && dlcFilter !== "ALL") || filterSource !== "ALL" || filterStatus !== "ALL" || hideGhostCards)}
            onResetFilters={handleResetFilters}
            setSelectedMods={setSelectedMods}
            setActiveLocalFolder={setActiveLocalFolder}
            setIsLocalFolderEditorOpen={setIsLocalFolderEditorOpen}
            onDeleteLocalFolders={handleDeleteLocalFolders}
            onContextMenu={handleVaultContextMenu}
          />
        </div>
      )}

      <React.Suspense fallback={null}>
        {alertsPanelMode !== null && (
          <CommandAlertsPanel
            isOpen={alertsPanelMode !== null}
            onClose={() => setAlertsPanelMode(null)}
            mode={alertsPanelMode || "critical"}
            playSet={playSets?.[activePlaySetIndex] || null}
            modList={modList}
            allow_write={true}
            vaultPath={props.modsPath || props.vaultPath || useStore.getState().vaultPath}
            toggleInActiveSet={toggleInActiveSet}
          />
        )}
        {overviewDrawer !== null && (
          <VaultOverviewAlertsSidePanel
            isOpen={overviewDrawer !== null}
            onClose={() => setOverviewDrawer(null)}
            drawerGroup={overviewDrawer.group}
            initialSubTab={overviewDrawer.subTab}
            archiveMods={overviewTelemetry.archiveVaultMods}
            missingDepsMods={overviewTelemetry.missingDepsVaultMods}
            corruptedMods={overviewTelemetry.corruptedVaultMods}
            missingLabMods={overviewTelemetry.missingLabVaultMods}
            emptyLocalFolderCount={emptyLocalFolderIds.length}
            onClearEmptyLocalFolders={handleClearEmptyLocalFolders}
            onOpenVersionPool={handleOpenVersionPool}
            onPurgeArchives={() => {
              const allFilesToPurge = new Map<string, string>();
              displayModList.forEach((mod: any) => {
                if (resolveModBucket(mod) === "ARCHIVES") {
                  if (mod.isVirtual && mod.flavors) {
                    mod.flavors.forEach((f: any) => {
                      if (f.name) {
                        allFilesToPurge.set(
                          f.name,
                          f.displayName || mod.displayName || f.name
                        );
                      }
                    });
                  } else if (mod.name) {
                    allFilesToPurge.set(mod.name, mod.displayName || mod.name);
                  }
                }
              });
              setPurgeTargetFiles(
                Array.from(allFilesToPurge.entries()).map(([file, name]) => ({
                  file,
                  name,
                })) as any
              );
            }}
            onOpenLab={() =>
              (props.setView || useStore.getState().setView)("lab")
            }
            isModEquipped={(mod: any) => activeSetEquipContext.isModCardEquipped(mod)}
            onToggleModInSet={(
              modItem: any,
              currentlyEquipped: boolean,
              overrideBroken = false,
              keepBoth = false
            ) => {
              if (!modItem?.name || typeof toggleInActiveSet !== "function") return;
              toggleInActiveSet(
                modItem.name,
                !overrideBroken,
                currentlyEquipped,
                !currentlyEquipped,
                {
                  confirmedSwap: !keepBoth,
                  skipHighlanderSwap: Boolean(keepBoth),
                  confirmedAlert: true,
                }
              );
            }}
            onInspectMod={(target: any) => {
              const item =
                typeof target === "object" && target !== null && target.targetMod
                  ? target.targetMod
                  : target;
              if (!item) return;
              const lookupKey =
                typeof item === "string"
                  ? item
                  : item.rawName || item.name || item.id || "";
              const resolved =
                typeof item === "object" && (item.hash || item.flavors)
                  ? item
                  : modListIndex?.byHash?.get(lookupKey) ||
                    modListIndex?.byName?.get(lookupKey) ||
                    modListIndex?.byDbId?.get(String(lookupKey)) ||
                    (displayModList || []).find(
                      (m: any) =>
                        m?.name === lookupKey ||
                        m?.hash === lookupKey ||
                        m?.dbId === lookupKey ||
                        m?.displayName === lookupKey
                    ) ||
                    (typeof item === "string"
                      ? { name: item, displayName: item, isStub: true }
                      : item);
              if (setMetaNameInput) setMetaNameInput(resolved.displayName || resolved.name || "");
              if (setMetaAuthorInput) setMetaAuthorInput(resolved.author || "");
              if (setMetaDescInput) setMetaDescInput(resolved.description || "");
              if (setMetaImageInput) setMetaImageInput(resolved.image_url || resolved.imageUrl || "");
              if (setMetaUrlInput) setMetaUrlInput(resolved.url || "");
              if (setMetaVersionInput) {
                setMetaVersionInput(resolved.latest_version || resolved.version || "");
              }
              if (setMetaAllowWriteInput) setMetaAllowWriteInput(resolved.allow_write || false);
              if (setActiveDossier) setActiveDossier(resolved);
            }}
            selectedVersion={selectedVersion}
            ownedDLC={ownedDLC}
            maskedDLC={maskedDLC}
            anarchyRules={anarchyRules}
          />
        )}
      </React.Suspense>

      {activeTier3Conflict && (
        <VaultToolsSidePanel
          activeTier3Conflict={activeTier3Conflict}
          setActiveTier3Conflict={setActiveTier3Conflict}
          applyConflictOverride={applyConflictOverride}
        />
      )}

      {isLocalFolderEditorOpen && (
        <VaultLocalFolderEditorSidePanel
          isOpen={isLocalFolderEditorOpen}
          onClose={() => setIsLocalFolderEditorOpen(false)}
          activeLocalFolder={activeLocalFolder}
          setActiveLocalFolder={setActiveLocalFolder}
          confirmDeleteId={confirmDeleteId}
          setConfirmDeleteId={setConfirmDeleteId}
          renameFolderInput={renameFolderInput}
          setRenameFolderInput={setRenameFolderInput}
          runRadarSweep={runRadarSweep}
          displayModList={displayModList}
          setIsBulkMode={setIsBulkMode}
          setBulkAddTarget={setBulkAddTarget}
        />
      )}

      {isVersionPoolOpen && (
        <VaultVersionPoolSidePanel
          isOpen={isVersionPoolOpen}
          onClose={() => setIsVersionPoolOpen(false)}
          runRadarSweep={runRadarSweep}
          setStatus={setStatus}
          displayModList={displayModList}
        />
      )}

      {contextVersionGroups.length > 0 && (
        <ModVersionHistorySidePanel
          groups={contextVersionGroups}
          isOpen={contextVersionGroups.length > 0}
          onClose={() => {
            setContextVersionGroups([]);
            setContextVersionTarget(null);
          }}
          onActivateVersion={handleActivateContextVersion}
          onDeleteVersion={handleDeleteContextVersion}
          onRefresh={() => {
            if (contextVersionTarget) openVersionsForMod(contextVersionTarget);
          }}
          runRadarSweep={runRadarSweep}
          setStatus={setStatus}
          parentTitle={
            contextVersionTarget
              ? formatCleanModTitle(
                  formatDisplayName(contextVersionTarget.displayName || contextVersionTarget.name || "")
                ) || formatDisplayName(contextVersionTarget.displayName || contextVersionTarget.name || "")
              : undefined
          }
        />
      )}

      <VaultModals
        isBulkMode={isBulkMode}
        setIsBulkMode={setIsBulkMode}
        bulkAddTarget={bulkAddTarget}
        setBulkAddTarget={setBulkAddTarget}
        t={t}
        selectedMods={selectedMods}
        setSelectedMods={setSelectedMods}
        displayModList={displayModList}
        setBulkModal={setBulkModal}
        setLocalFolderModal={setLocalFolderModal}
        finalVisibleMods={finalVisibleMods}
        setPurgeTargetFiles={setPurgeTargetFiles}
        purgeTargetFiles={purgeTargetFiles}
        setStatus={setStatus}
        runRadarSweep={runRadarSweep}
        isLocalFolderEditorOpen={isLocalFolderEditorOpen}
        setIsLocalFolderEditorOpen={setIsLocalFolderEditorOpen}
        confirmDeleteId={confirmDeleteId}
        setConfirmDeleteId={setConfirmDeleteId}
        renameFolderInput={renameFolderInput}
        setRenameFolderInput={setRenameFolderInput}
        activeLocalFolder={activeLocalFolder}
        setActiveLocalFolder={setActiveLocalFolder}
        activeTier3Conflict={activeTier3Conflict}
        setActiveTier3Conflict={setActiveTier3Conflict}
        applyConflictOverride={applyConflictOverride}
        playSets={playSets}
        setPlaySets={setPlaySets}
        equipPlaySet={equipPlaySet}
        toggleInActiveSet={toggleInActiveSet}
        activePlaySetIndex={activePlaySetIndex}
        onDeleteLocalFolders={handleDeleteLocalFolders}
      />

      {vaultContextMenu && createPortal(
        <div
          ref={vaultContextMenuRef}
          style={{
            position: "fixed",
            left: Math.max(12, Math.min(vaultContextMenu.x, window.innerWidth - 312)),
            top: Math.max(12, Math.min(vaultContextMenu.y, window.innerHeight - 430)),
            zIndex: 120000,
          }}
          className="relative flex flex-col w-[292px] pointer-events-auto animate-in fade-in zoom-in-95 duration-150"
          onMouseLeave={() => setActiveSubmenu(null)}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {(() => {
            const ctxMod = vaultContextMenu.mod;
            const targetMods = selectedMods.includes(ctxMod.name)
              ? selectedMods
              : [ctxMod.name];
            const resolvedFileNamesSet = new Set<string>();
            const resolvedHashesSet = new Set<string>();
            targetMods.forEach((modName: string) => {
              const found =
                displayModList.find((m: any) => m.name === modName) ||
                modList?.find((m: any) => m.name === modName) ||
                (ctxMod.name === modName ? ctxMod : null);
              if (
                found &&
                found.isVirtual &&
                Array.isArray(found.flavors) &&
                found.flavors.length > 0
              ) {
                found.flavors.forEach((f: any) => {
                  if (
                    f?.name &&
                    !String(f.name).startsWith("FOLDER_") &&
                    !String(f.name).startsWith("LOCAL_SET_")
                  ) {
                    resolvedFileNamesSet.add(f.name);
                  }
                  if (f?.hash && !String(f.hash).startsWith("virtual_")) {
                    resolvedHashesSet.add(f.hash);
                  }
                });
              } else {
                if (
                  modName &&
                  !String(modName).startsWith("FOLDER_") &&
                  !String(modName).startsWith("LOCAL_SET_")
                ) {
                  resolvedFileNamesSet.add(modName);
                }
                if (found?.hash && !String(found.hash).startsWith("virtual_")) {
                  resolvedHashesSet.add(found.hash);
                }
              }
            });
            const targetFileNames = Array.from(resolvedFileNamesSet);
            const targetHashes = Array.from(resolvedHashesSet);

            const count = targetMods.length;
            const openSubmenuLeft = vaultContextMenu.x > window.innerWidth - 560;
            const isLocalFolderCard = Boolean(
              ctxMod.name?.startsWith("LOCAL_SET_") ||
                (ctxMod.isVirtual && ctxMod.isLocalOverride && !ctxMod.isCollection)
            );
            const isCtxEquipped = activeSetEquipContext.isModCardEquipped(ctxMod);
            const rawTitle = formatDisplayName(ctxMod.displayName || ctxMod.name || "");
            const cleanTitle = formatCleanModTitle(rawTitle) || rawTitle;
            const rawAuthor = ctxMod.author || "";
            const cleanAuthor =
              !rawAuthor || String(rawAuthor).trim().toLowerCase() === "unknown"
                ? t("unknown", "Unknown")
                : String(rawAuthor).trim();
            const isParentFolder = Boolean(
              ctxMod.isParent && Array.isArray(ctxMod.flavors) && ctxMod.flavors.length > 1
            );
            const cardGridIndex = finalVisibleMods.findIndex(
              (m: any) => (m.hash || m.name) === (ctxMod.hash || ctxMod.name)
            );
            const mainCardKey =
              cardGridIndex >= 0 ? String(ctxMod.hash || ctxMod.name || cardGridIndex) : null;
            const isCurrentlyExpanded = Boolean(mainCardKey && expandedFolder === mainCardKey);
            const isTargetSelected = selectedMods.includes(ctxMod.name);

            const menuBtnClass =
              "sa-dropdown-item w-full rounded-xl text-left px-2.5 py-2 hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-xs font-bold text-[var(--text)] flex items-center justify-between gap-2.5 transition-all cursor-pointer group/ctxitem";
            const iconWellClass =
              "w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-colors";

            return (
              <>
                <div className="w-full h-full glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto rounded-2xl p-2 flex flex-col gap-1">
                  {/* Liquid Glass Context Header Card */}
                  <div
                    onMouseEnter={() => setActiveSubmenu(null)}
                    className="flex items-center gap-3 p-2.5 mb-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                  >
                  <div
                    className={`w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${
                      isCtxEquipped ? "text-[var(--success)]" : "text-[var(--accent)]"
                    }`}
                  >
                    <span className="material-symbols-outlined !text-[18px]">
                      {count > 1
                        ? t("icon_checklist", "checklist")
                        : getModIcon(ctxMod, activeGameSchema, t)}
                    </span>
                  </div>
                  <div className="flex flex-col min-w-0 flex-1 gap-0.5">
                    <span className="text-xs font-black text-[var(--text)] tracking-tight truncate">
                      {count > 1
                        ? `${count} ${t("term_mods", "Mods")} ${t("btn_selected", "Selected")}`
                        : cleanTitle}
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[var(--subtext)] min-w-0">
                      <span className="truncate">{cleanAuthor}</span>
                      <span className="opacity-40 shrink-0">•</span>
                      <span
                        className={`shrink-0 ${
                          isCtxEquipped ? "text-[var(--success)]" : "opacity-80"
                        }`}
                      >
                        {isCtxEquipped
                          ? t("filter_equipped", "In {Blueprint}")
                          : t("filter_unequipped", "Not Equipped")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Primary Action: Inspect Dossier or Manage Local Folder */}
                {isLocalFolderCard ? (
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSubmenu(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      const setId =
                        ctxMod.dbId || String(ctxMod.name || "").replace("LOCAL_SET_", "");
                      setActiveLocalFolder(setId);
                      setIsLocalFolderEditorOpen(true);
                      setVaultContextMenu(null);
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--accent)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_edit", "edit")}
                        </span>
                      </div>
                      <span className="truncate">{t("manage_node", "Manage Folder")}</span>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSubmenu(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultContextMenu(null);
                      setMetaNameInput(ctxMod.displayName || ctxMod.name);
                      setMetaAuthorInput(ctxMod.author || "");
                      setMetaDescInput(ctxMod.description || "");
                      setMetaImageInput(ctxMod.image_url || ctxMod.imageUrl || "");
                      if (setMetaUrlInput) setMetaUrlInput(ctxMod.url || "");
                      if (setMetaVersionInput)
                        setMetaVersionInput(ctxMod.latest_version || ctxMod.version || "");
                      setMetaAllowWriteInput(ctxMod.allow_write || false);
                      setActiveDossier(ctxMod);
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--accent)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_open_in_new", "open_in_new")}
                        </span>
                      </div>
                      <span className="truncate">{t("btn_inspect", "Inspect {Mod}")}</span>
                    </div>
                  </button>
                )}

                {/* Equip / Yeet (Unequip / Remove from Active Blueprint) */}
                {(() => {
                  const isCollectionOrLocalSetCtx = Boolean(
                    count === 1 &&
                      ctxMod.isVirtual &&
                      (ctxMod.isCollection || isLocalFolderCard) &&
                      Array.isArray(ctxMod.flavors) &&
                      ctxMod.flavors.length > 1
                  );
                  const isPartiallyEquippedGroup = (() => {
                    if (!isCollectionOrLocalSetCtx || !isCtxEquipped) return false;
                    const ns = activeSetEquipContext.parsedActiveSetModNamespaces;
                    const kidsArr = ctxMod.flavors.filter(
                      (f: any) => f && !f.isVirtual && f.name
                    );
                    const isBetaKid = (k: any) =>
                      k.relationshipType === "beta" ||
                      (k.relationshipType !== "core" &&
                        String(k.sub_type || "").toLowerCase() === "beta");
                    const famKey = (k: any) =>
                      String(k.baseFamilyId || k.familyId || k.dbId || k.hash || k.name)
                        .split("@")[0]
                        .toLowerCase();
                    const nonBetaFams = new Set<string>();
                    const equippedFlavorFams = new Set<string>();
                    const equippedSlots = new Set<string>();
                    const equippedCommGroups = new Set<string>();
                    kidsArr.forEach((k: any) => {
                      const fk = famKey(k);
                      if (!isBetaKid(k) && fk) nonBetaFams.add(fk);
                      if (ns.has(k.name)) {
                        if (k.relationshipType === "flavor" && fk) {
                          equippedFlavorFams.add(fk);
                        }
                        const sl = resolveModHighlanderSlot(k);
                        if (sl?.key) equippedSlots.add(sl.key);
                        if (k.communityGroupId != null) {
                          equippedCommGroups.add(String(k.communityGroupId));
                        }
                      }
                    });
                    return kidsArr.some((k: any) => {
                      if (ns.has(k.name)) return false;
                      if (
                        k.isGhosted ||
                        String(k.status || "").toLowerCase().includes("broken") ||
                        String(k.status || "").toLowerCase().includes("corrupted")
                      ) {
                        return false;
                      }
                      const fk = famKey(k);
                      if (isBetaKid(k) && fk && nonBetaFams.has(fk)) return false;
                      if (k.relationshipType === "flavor" && fk && equippedFlavorFams.has(fk)) {
                        return false;
                      }
                      const sl = resolveModHighlanderSlot(k);
                      if (sl?.key && equippedSlots.has(sl.key)) return false;
                      if (
                        k.communityGroupId != null &&
                        equippedCommGroups.has(String(k.communityGroupId))
                      ) {
                        return false;
                      }
                      return true;
                    });
                  })();

                  return (
                    <>
                      {isPartiallyEquippedGroup && (
                        <button
                          type="button"
                          onMouseEnter={() => setActiveSubmenu(null)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setVaultContextMenu(null);
                            toggleInActiveSet(ctxMod.name, true, false, true);
                          }}
                          className={menuBtnClass}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={`${iconWellClass} text-[var(--success)]`}>
                              <span className="material-symbols-outlined !text-[15px]">
                                {t("icon_add_circle", "add_circle")}
                              </span>
                            </div>
                            <span className="truncate">
                              {t("equip_remaining_mods", "Equip Remaining {Mods}")}
                            </span>
                          </div>
                        </button>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setActiveSubmenu(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setVaultContextMenu(null);
                          if (count > 1) {
                            toggleInActiveSet(targetMods, false);
                          } else if (isCtxEquipped) {
                            toggleInActiveSet(ctxMod.name, false, true, false);
                          } else {
                            toggleInActiveSet(ctxMod.name, false);
                          }
                        }}
                        className={menuBtnClass}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`${iconWellClass} ${
                              isCtxEquipped ? "text-[var(--warning)]" : "text-[var(--success)]"
                            }`}
                          >
                            <span className="material-symbols-outlined !text-[15px]">
                              {isCtxEquipped
                                ? t("icon_do_not_disturb_on", "do_not_disturb_on")
                                : t("icon_add_circle", "add_circle")}
                            </span>
                          </div>
                          <span className="truncate">
                            {isCtxEquipped
                              ? `${t("btn_remove", "{Remove}")} ${
                                  count > 1 ? t("term_mods", "{Mods}") : t("label_artifact", "{Mod}")
                                }`
                              : t("btn_equip", "Equip {Mod}")}
                          </span>
                        </div>
                      </button>
                    </>
                  );
                })()}

                {/* Explore Folder Modules (if Parent Suite/Folder on Grid) */}
                {isParentFolder && mainCardKey && (
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSubmenu(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultContextMenu(null);
                      setExpandedFolder((prev: string | null) =>
                        prev === mainCardKey ? null : mainCardKey
                      );
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--accent)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_account_tree", "account_tree")}
                        </span>
                      </div>
                      <span className="truncate">
                        {isCurrentlyExpanded
                          ? t("btn_close", "Close")
                          : `${t("nav_exploring", "Exploring")} (${ctxMod.flavors.length})`}
                      </span>
                    </div>
                  </button>
                )}

                {/* 1-Click Local Machine Break Up / Ungroup OR Restore Original Grouping */}
                {ctxMod.isVirtual && (
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSubmenu(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultContextMenu(null);
                      const wsId = useStore.getState().activeWorkspaceId || activeWorkspaceId;
                      if (isLocalFolderCard) {
                        const folderId = String(
                          ctxMod.dbId || String(ctxMod.name || "").replace(/^LOCAL_SET_/, "")
                        ).trim();
                        if (folderId) {
                          handleDeleteLocalFolders([folderId]);
                        }
                      } else if (ctxMod.isCollection) {
                        ungroupLocalCollectionOrFamily(wsId, `set:${String(ctxMod.dbId)}`);
                        useStore
                          .getState()
                          .pushStatus(
                            t(
                              "collection_broken_up_toast",
                              "Collection broken up locally on this machine."
                            ),
                            "info"
                          );
                      } else {
                        ungroupLocalCollectionOrFamily(
                          wsId,
                          `family:${String(ctxMod.baseFamilyId || ctxMod.dbId)}`
                        );
                        useStore
                          .getState()
                          .pushStatus(
                            t(
                              "mod_suite_broken_up_toast",
                              "{Mod} suite broken up locally on this machine."
                            ),
                            "info"
                          );
                      }
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--warning)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_call_split", "call_split")}
                        </span>
                      </div>
                      <span className="truncate">
                        {isLocalFolderCard
                          ? t("dissolve_local_folder", "Break Up Local Folder")
                          : ctxMod.isCollection
                            ? t("break_up_collection", "Break Up Collection Locally")
                            : t("ungroup_mod_suite", "Break Up {Mod} Suite Locally")}
                      </span>
                    </div>
                  </button>
                )}

                {(ctxMod._ungroupedFamilyId || ctxMod._ungroupedSetId) && (
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSubmenu(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultContextMenu(null);
                      const wsId = useStore.getState().activeWorkspaceId || activeWorkspaceId;
                      if (ctxMod._ungroupedFamilyId) {
                        regroupLocalCollectionOrFamily(
                          wsId,
                          `family:${String(ctxMod._ungroupedFamilyId)}`
                        );
                      } else if (ctxMod._ungroupedSetId) {
                        regroupLocalCollectionOrFamily(
                          wsId,
                          `set:${String(ctxMod._ungroupedSetId)}`
                        );
                      }
                      useStore
                        .getState()
                        .pushStatus(
                          t(
                            "grouping_restored_toast",
                            "Original grouping restored on this machine."
                          ),
                          "success"
                        );
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--success)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_merge", "merge")}
                        </span>
                      </div>
                      <span className="truncate">
                        {t("regroup_collection_or_suite", "Restore Original Grouping")}
                      </span>
                    </div>
                  </button>
                )}

                {/* Mod Version History / Time Capsule */}
                {!isLocalFolderCard && (
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSubmenu(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultContextMenu(null);
                      openVersionsForMod(ctxMod);
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--accent)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_history", "history")}
                        </span>
                      </div>
                      <span className="truncate">
                        {t("version_pool_btn_versions", "Versions")}
                      </span>
                    </div>
                  </button>
                )}

                <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />

                {/* Add to Blueprint Submenu Trigger */}
                <div
                  className="relative"
                  onMouseEnter={(e) => {
                    setVaultSubmenuTop(e.currentTarget.offsetTop);
                    setActiveSubmenu("blueprint");
                  }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rowEl = e.currentTarget.parentElement;
                      if (rowEl) setVaultSubmenuTop(rowEl.offsetTop);
                      setActiveSubmenu((prev) => (prev === "blueprint" ? null : "blueprint"));
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--accent)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_architecture", "architecture")}
                        </span>
                      </div>
                      <span className="truncate">
                        {t("add_to_blueprint", "Add to {Blueprint}")}
                      </span>
                    </div>
                    <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] opacity-60 shrink-0">
                      {t("icon_chevron_right", "chevron_right")}
                    </span>
                  </button>
                </div>

                {/* Add to Local Folder Submenu Trigger */}
                <div
                  className="relative"
                  onMouseEnter={(e) => {
                    setVaultSubmenuTop(e.currentTarget.offsetTop);
                    setActiveSubmenu("folder");
                  }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rowEl = e.currentTarget.parentElement;
                      if (rowEl) setVaultSubmenuTop(rowEl.offsetTop);
                      setActiveSubmenu((prev) => (prev === "folder" ? null : "folder"));
                    }}
                    className={menuBtnClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} text-[var(--success)]`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_folder", "folder")}
                        </span>
                      </div>
                      <span className="truncate">
                        {t("btn_group_folder", "Add to Local Folder")}
                      </span>
                    </div>
                    <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] opacity-60 shrink-0">
                      {t("icon_chevron_right", "chevron_right")}
                    </span>
                  </button>
                </div>

                {/* Bulk Select Toggle */}
                <button
                  type="button"
                  onMouseEnter={() => setActiveSubmenu(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setVaultContextMenu(null);
                    if (!isBulkMode) {
                      setIsBulkMode(true);
                      setSelectedMods([ctxMod.name]);
                    } else {
                      setSelectedMods((prev: string[]) =>
                        prev.includes(ctxMod.name)
                          ? prev.filter((n: string) => n !== ctxMod.name)
                          : [...prev, ctxMod.name]
                      );
                    }
                  }}
                  className={menuBtnClass}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`${iconWellClass} text-[var(--accent)]`}>
                      <span className="material-symbols-outlined !text-[15px]">
                        {isTargetSelected
                          ? t("icon_check_box", "check_box")
                          : t("icon_checklist", "checklist")}
                      </span>
                    </div>
                    <span className="truncate">
                      {isTargetSelected
                        ? t("btn_deselect_all", "Deselect All")
                        : t("btn_select_assets", "Select Assets")}
                    </span>
                  </div>
                </button>

                {/* Danger Action: Delete Local Folder OR Purge Physical Artifact */}
                {isLocalFolderCard ? (
                  <>
                    <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--danger)_25%,transparent)] to-transparent my-0.5" />
                    {emptyLocalFolderIds.length > 0 && (
                      <button
                        type="button"
                        onMouseEnter={() => setActiveSubmenu(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setVaultContextMenu(null);
                          handleClearEmptyLocalFolders();
                        }}
                        className={menuBtnClass}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`${iconWellClass} text-[var(--warning)]`}>
                            <span className="material-symbols-outlined !text-[15px]">
                              {t("icon_delete_sweep", "delete_sweep")}
                            </span>
                          </div>
                          <span className="truncate">
                            {`${t("vault_clear_empty_nodes", "Clear Empty Nodes")} (${emptyLocalFolderIds.length})`}
                          </span>
                        </div>
                      </button>
                    )}
                    <button
                      type="button"
                      onMouseEnter={() => setActiveSubmenu(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        setVaultContextMenu(null);
                        const selectedFolderIds = targetMods
                          .map((modName: string) => {
                            if (String(modName).startsWith("LOCAL_SET_")) {
                              return String(modName).replace(/^LOCAL_SET_/, "");
                            }
                            const found = displayModList.find((m: any) => m.name === modName);
                            if (found?.isVirtual && found?.isLocalOverride && !found?.isCollection && found?.dbId) {
                              return String(found.dbId);
                            }
                            return "";
                          })
                          .filter(Boolean);
                        const fallbackId = String(
                          ctxMod.dbId || String(ctxMod.name || "").replace(/^LOCAL_SET_/, "")
                        ).trim();
                        const idsToDelete =
                          selectedFolderIds.length > 0
                            ? selectedFolderIds
                            : fallbackId
                              ? [fallbackId]
                              : [];
                        handleDeleteLocalFolders(idsToDelete);
                        if (selectedFolderIds.length > 1) {
                          setSelectedMods([]);
                          setIsBulkMode(false);
                        }
                      }}
                      className="w-full rounded-xl text-left px-2.5 py-2 hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-xs font-bold text-[var(--danger)] flex items-center justify-between gap-2.5 transition-all cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`${iconWellClass} text-[var(--danger)]`}>
                          <span className="material-symbols-outlined !text-[15px]">
                            {t("icon_delete", "delete")}
                          </span>
                        </div>
                        <span className="truncate">
                          {t("delete_local_folder", "{Delete} Local Folder")}
                        </span>
                      </div>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--danger)_25%,transparent)] to-transparent my-0.5" />
                    <button
                      type="button"
                      onMouseEnter={() => setActiveSubmenu(null)}
                      onClick={() => {
                        setVaultContextMenu(null);
                        const allFilesToPurge = new Map<string, string>();
                        targetMods.forEach((modName: string) => {
                          const modObj =
                            displayModList.find((m: any) => m.name === modName) ||
                            (ctxMod.name === modName ? ctxMod : null);
                          if (modObj && modObj.isVirtual && modObj.flavors) {
                            modObj.flavors.forEach((f: any) => {
                              if (f.name)
                                allFilesToPurge.set(
                                  f.name,
                                  f.displayName || modObj.displayName || f.name
                                );
                            });
                          } else {
                            allFilesToPurge.set(
                              modName,
                              modObj?.displayName || ctxMod?.displayName || modName
                            );
                          }
                        });
                        setPurgeTargetFiles(
                          Array.from(allFilesToPurge.entries()).map(([file, name]) => ({
                            file,
                            name,
                          }))
                        );
                      }}
                      className="w-full rounded-xl text-left px-2.5 py-2 hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-xs font-bold text-[var(--danger)] flex items-center justify-between gap-2.5 transition-all cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`${iconWellClass} text-[var(--danger)]`}>
                          <span className="material-symbols-outlined !text-[15px]">
                            {t("icon_delete_forever", "delete_forever")}
                          </span>
                        </div>
                        <span className="truncate">
                          {`${t("purge", "{Delete}")} ${
                            count > 1 ? t("term_mods", "{Mods}") : t("label_artifact", "{Mod}")
                          }`}
                        </span>
                      </div>
                    </button>
                  </>
                )}
                </div>

                {/* Sibling Flyout Submenus (rendered outside parent .sa-dropdown-popover Backdrop Root so Chromium preserves full 40px backdrop-filter Chameleon glass!) */}
                {activeSubmenu === "blueprint" && (
                  <div
                    style={{ top: vaultSubmenuTop }}
                    className={`absolute w-64 pt-0 z-50 pointer-events-auto ${
                      openSubmenuLeft ? "right-full pr-1.5" : "left-full pl-1.5"
                    }`}
                  >
                    <div className="w-full glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto rounded-2xl p-2 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setVaultContextMenu(null);
                          setActiveSubmenu(null);
                          if (targetFileNames.length > 0) {
                            setSelectedMods(targetFileNames);
                          } else {
                            setSelectedMods(targetMods);
                          }
                          setBulkModal(true);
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
                      <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
                      <div className="flex flex-col gap-1 max-h-56 overflow-y-auto custom-scrollbar pr-0.5">
                        {playSets.map((ps: any, index: number) => {
                          if (
                            !ps ||
                            String(ps.id || "").startsWith("f_") ||
                            Array.isArray(ps.items) ||
                            !String(ps.name || "").trim()
                          ) {
                            return null;
                          }
                          return (
                          <button
                            key={index}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setVaultContextMenu(null);
                              setActiveSubmenu(null);
                              const modsToAdd =
                                targetFileNames.length > 0 ? targetFileNames : targetMods;
                              if (modsToAdd.length === 0) return;
                              if (setPlaySets) {
                                const nextSets = playSets.map((s: any, idx: number) => {
                                  if (idx !== index) return s;
                                  const existingMods = Array.isArray(s.mods) ? s.mods : [];
                                  const merged = deduplicateBlueprintArtifacts([
                                    ...existingMods,
                                    ...modsToAdd,
                                  ]);
                                  return { ...s, mods: merged };
                                });
                                setPlaySets(nextSets);
                                if (index === activePlaySetIndex && equipPlaySet) {
                                  equipPlaySet(ps.name, nextSets);
                                } else if (setStatus) {
                                  setStatus(
                                    `${t("add_to_blueprint", "Add to {Blueprint}")}: ${ps.name}`
                                  );
                                }
                              }
                            }}
                            className={menuBtnClass}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`${iconWellClass} ${
                                  index === activePlaySetIndex
                                    ? "text-[var(--success)]"
                                    : "text-[var(--subtext)]"
                                }`}
                              >
                                <span className="material-symbols-outlined !text-[15px]">
                                  {index === activePlaySetIndex
                                    ? t("icon_check_circle", "check_circle")
                                    : t("icon_architecture", "architecture")}
                                </span>
                              </div>
                              <span className="truncate">{ps.name}</span>
                            </div>
                          </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {activeSubmenu === "folder" && (
                  <div
                    style={{ top: vaultSubmenuTop }}
                    className={`absolute w-64 pt-0 z-50 pointer-events-auto ${
                      openSubmenuLeft ? "right-full pr-1.5" : "left-full pl-1.5"
                    }`}
                  >
                    <div className="w-full glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto rounded-2xl p-2 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setVaultContextMenu(null);
                          setActiveSubmenu(null);
                          const newId = `f_${Date.now()}`;
                          syncLocalFolderStore((prev) => [
                            ...prev,
                            {
                              id: newId,
                              name: "",
                              items: targetHashes,
                              isCollection: false,
                            },
                          ]);
                          setActiveLocalFolder(newId);
                          setIsLocalFolderEditorOpen(true);
                          runRadarSweep(true);
                        }}
                        className={menuBtnClass}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`${iconWellClass} text-[var(--success)]`}>
                            <span className="material-symbols-outlined !text-[15px]">
                              {t("icon_create_new_folder", "create_new_folder")}
                            </span>
                          </div>
                          <span className="truncate">
                            {t("context_new_folder", "New Folder")}
                          </span>
                        </div>
                      </button>
                      <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
                      <div className="flex flex-col gap-1 max-h-56 overflow-y-auto custom-scrollbar pr-0.5">
                        {(() => {
                          const localSts = readMergedLocalFolders();
                          if (localSts.length === 0) {
                            return (
                              <div className="px-3 py-2 text-[11px] font-semibold text-[var(--subtext)] opacity-60">
                                {t("local_folders_empty", "Folder Is Empty")}
                              </div>
                            );
                          }
                          return localSts.map((ls: any) => (
                            <button
                              key={ls.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                syncLocalFolderStore((allRawSets) =>
                                  allRawSets.map((s: any) =>
                                    s.id === ls.id
                                      ? {
                                          ...s,
                                          items: Array.from(
                                            new Set([...(s.items || []), ...targetHashes])
                                          ),
                                        }
                                      : s
                                  )
                                );
                                setVaultContextMenu(null);
                                setActiveSubmenu(null);
                                if (setStatus) {
                                  setStatus(
                                    `${t("btn_group_folder", "Add to Local Folder")}: ${
                                      ls.name || t("folder", "Folder")
                                    }`
                                  );
                                }
                                runRadarSweep(true);
                              }}
                              className={menuBtnClass}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className={`${iconWellClass} text-[var(--success)]`}>
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t("icon_folder", "folder")}
                                  </span>
                                </div>
                                <span className="truncate">
                                  {ls.name || t("folder", "Folder")}
                                </span>
                              </div>
                            </button>
                          ));
                        })()}
                      </div>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>,
        document.getElementById("sa-portals") || document.body
      )}
    </div>);
});

export default Vault;



