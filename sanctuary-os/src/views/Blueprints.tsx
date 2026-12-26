import { lazy, Suspense, useState, useMemo, useEffect, useRef, useCallback, startTransition } from "react";
import { useShallow } from "zustand/react/shallow";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { supabase } from "../supabase";
import { isDesktop } from "../utils/envUtils";
import { useLexicon } from "../LexiconContext";
import {
  ActionButton,
  ViewHeader,
  getExtensionRegex,
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  HoverTabDrawer,
  VerticalTabButton,
  DashboardStatTile,
  HoverTooltip,
  ActionPill,
  EmptyState,
  countBlueprintArtifacts,
  filterBlueprintModArtifacts,
  stripPriorityTierPrefix,
} from "../shared";
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSidebar,
  CommandScreenQuickLink,
  CommandScreenMetricTile,
  CommandScreenSectionHeading,
  StatTileCarousel,
} from "../hub-components/SharedCommandScreenLayout";
const BlueprintMatrix = lazy(() => import("./BlueprintMatrix"));
const BlueprintArchitect = lazy(() => import("./BlueprintArchitect"));
const BlueprintQuickBuilderSidePanel = lazy(() =>
  import("../side-panels/BlueprintQuickBuilderSidePanel").then((m) => ({
    default: m.BlueprintQuickBuilderSidePanel,
  }))
);
const BlueprintPatchReadinessView = lazy(() =>
  import("../components/BlueprintPatchReadiness").then((m) => ({
    default: m.BlueprintPatchReadinessView,
  }))
);
const BlueprintPatchReadinessSidePanel = lazy(() =>
  import("../components/patch-readiness/BlueprintPatchReadinessSidePanel").then((m) => ({
    default: m.BlueprintPatchReadinessSidePanel,
  }))
);
import {
  evaluateModIssues,
  groupBrokenMods,
  resolveBlueprintConflicts,
} from "../side-panels/CommandIncompatiblePanel";
import { ensureBlueprintRadarCacheFresh } from "../hooks/playset/conflictPrecomputer";
import {
  groupBlueprintArtifactsByFamily,
  BlueprintInspectorModCard,
} from "../side-panels/NexusSidePanels";
import { UniversalCard } from "../components/universal/UniversalCard";
import { DynamicBlueprintPreviewBanner } from "../chameleon-components/ThemeCard";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import {
  stageFullBlueprintToRigQueue,
  shredCloudStagingRow,
  markStagingRowDeployedLocally,
  unmarkStagingRowDeployedLocally,
  clearMobileBlueprintEdit,
  ResolvedStagedPayload,
} from "../utils/stagingCrypto";
import { VAULT_CHIP_CLASS } from "../shared-components/constants";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import { useBlueprintPatchReadiness } from "../components/patch-readiness/useBlueprintPatchReadiness";
import {
  peekPendingBlueprintsNavigation,
  consumePendingBlueprintsNavigation,
  PatchModBucket,
  PatchPanelSubFilter,
} from "../components/patch-readiness/patchNavigationAndTypes";

import { useBlueprintCardRenderers } from "../components/blueprints/useBlueprintCardRenderers";
export default function Blueprints({
  playSets,
  setPlaySets,
  activeSetName,
  equipPlaySet,
  deletePlaySet,
  syncCode: _syncCode,
  setSyncCode,
  uploadBlueprintToCloud,
  syncBlueprintByCode,
  renamePlaySet,
  importPlaySet,
  activePlaySetIndex,
  setActivePlaySetIndex,
  exportPlaySet,
  setIsDraftingSet,
  isDraftingSet,
  draftSetName,
  setDraftSetName,
  finalizeDraftSet,
  toggleInActiveSet,
  vaultPath,
  onRefreshMods,
}: any) {
  const { t } = useLexicon();
  const [cloudShowAllSection, setCloudShowAllSection] = useState<
    "in_vault" | "not_in_vault" | null
  >(null);
  const [cloudDrawerSearch, setCloudDrawerSearch] = useState("");
  const [pipelineShowAllSection, setPipelineShowAllSection] = useState<
    "active_queue" | "beam_local" | null
  >(null);
  const [pipelineDrawerSearch, setPipelineDrawerSearch] = useState("");
  const { ownedDLC, maskedDLC, selectedVersion, modList, activeGameSchema, ignoredGlobal, session, patchFireDrillEnabled, setView, activeWorkspaceId } = useStore(
    useShallow((s) => ({
      ownedDLC: s.ownedDLC,
      maskedDLC: s.maskedDLC,
      selectedVersion: s.selectedVersion,
      modList: s.modList,
      activeGameSchema: s.activeGameSchema,
      ignoredGlobal: s.ignoredGlobal,
      session: s.session,
      patchFireDrillEnabled: s.patchFireDrillEnabled,
      setView: s.setView,
      activeWorkspaceId: s.activeWorkspaceId,
    }))
  );
  const {
    volatileSignatureQueue,
    setVolatileSignatureQueue,
    volatileSignatureQueues,
    setVolatileSignatureQueues,
    activeSignatureQueueIndex,
    setActiveSignatureQueueIndex,
    setIsSignatureQueueOpen,
  } = useModalStore(
    useShallow((s) => ({
      volatileSignatureQueue: s.volatileSignatureQueue,
      setVolatileSignatureQueue: s.setVolatileSignatureQueue,
      volatileSignatureQueues: s.volatileSignatureQueues,
      setVolatileSignatureQueues: s.setVolatileSignatureQueues,
      activeSignatureQueueIndex: s.activeSignatureQueueIndex,
      setActiveSignatureQueueIndex: s.setActiveSignatureQueueIndex,
      setIsSignatureQueueOpen: s.setIsSignatureQueueOpen,
    }))
  );

  const [drawerReadinessBp, setDrawerReadinessBp] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(() => {
    const pending = peekPendingBlueprintsNavigation();
    return pending?.tab || "LANDING";
  });
  const [pendingReadinessInspect, setPendingReadinessInspect] = useState<{
    bpName: string | null;
    bucket: PatchModBucket | null;
    subFilter: PatchPanelSubFilter | null;
  } | null>(() => {
    const pending = peekPendingBlueprintsNavigation();
    if (pending?.inspectBlueprintName) {
      return {
        bpName: pending.inspectBlueprintName,
        bucket: pending.initialBucket ?? null,
        subFilter: pending.initialSubFilter ?? null,
      };
    }
    return null;
  });

  const switchTab = useCallback((nextTab: string) => {
    startTransition(() => {
      setActiveTab(nextTab);
    });
  }, []);

  useEffect(() => {
    const applyPending = (detail?: any) => {
      const consumed = consumePendingBlueprintsNavigation();
      const targetTab = detail?.tab || consumed?.tab;
      const inspectBp =
        detail?.inspectBlueprintName ?? consumed?.inspectBlueprintName ?? null;
      const initBucket =
        detail?.initialBucket ?? consumed?.initialBucket ?? null;
      const initSub =
        detail?.initialSubFilter ?? consumed?.initialSubFilter ?? null;

      const canUseReadiness = useStore.getState().patchFireDrillEnabled;
      if (targetTab) {
        setActiveTab(targetTab === "READINESS" && !canUseReadiness ? "LANDING" : targetTab);
      }
      if (inspectBp && canUseReadiness) {
        setPendingReadinessInspect({
          bpName: inspectBp,
          bucket: initBucket,
          subFilter: initSub,
        });
      }
    };

    applyPending();

    const handleNav = (e: Event) => {
      applyPending((e as CustomEvent)?.detail);
    };
    window.addEventListener("sanctuary-navigate-blueprints", handleNav);
    return () => window.removeEventListener("sanctuary-navigate-blueprints", handleNav);
  }, []);
  const [pipelineSearchQuery, setPipelineSearchQuery] = useState("");
  const [shreddingRowId, setShreddingRowId] = useState<string | null>(null);
  const [selectedUplinkBlueprint, setSelectedUplinkBlueprint] = useState<any>(null);
  const getPinnedStorageKey = useCallback(
    (wsId?: string | null) =>
      wsId ? `sanctuary_${wsId}_pinned_blueprints` : "myPinnedBlueprints",
    []
  );
  const [pinnedBlueprints, setPinnedBlueprints] = useState<string[]>(() => {
    try {
      const wsKey = getPinnedStorageKey(activeWorkspaceId);
      const scoped = localStorage.getItem(wsKey);
      if (scoped !== null) return JSON.parse(scoped);
      const legacy = localStorage.getItem("myPinnedBlueprints");
      return legacy ? JSON.parse(legacy) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      const wsKey = getPinnedStorageKey(activeWorkspaceId);
      const scoped = localStorage.getItem(wsKey);
      if (scoped !== null) {
        setPinnedBlueprints(JSON.parse(scoped));
      } else {
        const legacy = localStorage.getItem("myPinnedBlueprints");
        setPinnedBlueprints(legacy ? JSON.parse(legacy) : []);
      }
    } catch {
      setPinnedBlueprints([]);
    }
  }, [activeWorkspaceId, getPinnedStorageKey]);
  useEffect(() => {
    try {
      localStorage.setItem(
        getPinnedStorageKey(activeWorkspaceId),
        JSON.stringify(pinnedBlueprints)
      );
    } catch {}
  }, [pinnedBlueprints, activeWorkspaceId, getPinnedStorageKey]);
  const togglePin = (name: string) =>
    setPinnedBlueprints((prev) =>
      prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]
    );
  const [vaultSearchQuery, setVaultSearchQuery] = useState("");
  const [importStatus, setImportStatus] = useState<
    "idle" | "loading" | "success" | "error" | "missing"
  >("idle");
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncInputVisible, setSyncInputVisible] = useState(false);
  const [localSyncCode, setLocalSyncCode] = useState("");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [myCloudBlueprints, setMyCloudBlueprints] = useState<any[]>([]);
  const [cloudFilterTab, setCloudFilterTab] = useState<"all" | "not_in_vault">("all");
  const [cloudSearchQuery, setCloudSearchQuery] = useState("");
  const [uplinkArtifactSearch, setUplinkArtifactSearch] = useState("");
  const [uplinkArtifactsLimit, setUplinkArtifactsLimit] = useState(100);
  const patchReadiness = useBlueprintPatchReadiness({
    pinnedBlueprintNames: pinnedBlueprints,
    skip: !patchFireDrillEnabled,
    deferInitial: activeTab !== "READINESS" && !drawerReadinessBp,
  });

  useEffect(() => {
    if (!patchFireDrillEnabled && activeTab === "READINESS") {
      setActiveTab("LANDING");
    }
  }, [patchFireDrillEnabled, activeTab]);

  useEffect(() => {
    setUplinkArtifactsLimit(100);
  }, [selectedUplinkBlueprint, uplinkArtifactSearch]);

  useEffect(() => {
    const session = useStore.getState().session;
    if (session?.user?.id) {
      supabase
        .from("masons")
        .select("id")
        .eq("profile_id", session.user.id)
        .maybeSingle()
        .then(({ data: masonData }) => {
          if (masonData?.id) {
            supabase
              .from("blueprints")
              .select("name, code, created_at, artifacts")
              .eq("mason_id", masonData.id)
              .order("created_at", { ascending: false })
              .then(({ data }) => setMyCloudBlueprints(data || []));
          } else {
            setMyCloudBlueprints([]);
          }
        });
    }
  }, []);

  const handleImport = async () => {
    setImportStatus("loading");
    const res = await importPlaySet();
    if (res) {
      setImportStatus(res);
      setTimeout(() => setImportStatus("idle"), 3000);
    } else {
      setImportStatus("idle");
    }
  };

  const extRegex = useMemo(() => getExtensionRegex(activeGameSchema), [activeGameSchema]);

  const optimizedModList = useMemo(() => {
    const map = new Map<string, any>();
    const byCleanLower = new Map<string, any>();
    const byBaseAndExt = new Map<string, any>();

    const registerModEntry = (m: any) => {
      if (!m?.name) return;
      if (!map.has(m.name)) map.set(m.name, m);
      const stripped = stripPriorityTierPrefix(m.name, activeGameSchema);
      if (stripped && !map.has(stripped)) map.set(stripped, m);
      const clean = (m.name.split(/[\\/]/).pop() || m.name).toLowerCase();
      if (clean && !byCleanLower.has(clean)) byCleanLower.set(clean, m);
      const mBase = m.name.split(/[\\/]/).pop()?.replace(extRegex, "");
      const mExt = m.name.split(".").pop()?.toLowerCase();
      if (mBase && mExt) {
        const baseExtKey = `${mBase.toLowerCase()}::${mExt}`;
        if (!byBaseAndExt.has(baseExtKey)) {
          byBaseAndExt.set(baseExtKey, m);
        }
      }
    };

    (modList || []).forEach((m: any) => {
      if (!m) return;
      if (Array.isArray(m.flavors)) {
        for (let i = 0; i < m.flavors.length; i++) {
          registerModEntry(m.flavors[i]);
        }
      }
      registerModEntry(m);
    });
    return { map, byCleanLower, byBaseAndExt };
  }, [modList, extRegex, activeGameSchema]);

  const [radarCacheTick, setRadarCacheTick] = useState(0);
  useEffect(() => {
    const handleRadarCacheUpdate = () => setRadarCacheTick((c) => c + 1);
    window.addEventListener("sanctuary-radar-cache-updated", handleRadarCacheUpdate);
    return () =>
      window.removeEventListener("sanctuary-radar-cache-updated", handleRadarCacheUpdate);
  }, []);

  useEffect(() => {
    if (!isDesktop() || !Array.isArray(playSets) || playSets.length === 0) return;
    if (!Array.isArray(modList) || modList.length === 0) return;
    const activeSet = playSets[activePlaySetIndex] || playSets[0];
    if (activeSet?.name) {
      ensureBlueprintRadarCacheFresh(activeSet.name, activeSet.mods);
    }
  }, [playSets, activePlaySetIndex, modList]);

  const getBlueprintAlertCount = (set: any) => {
    const res = { total: 0, tier4: 0, tier3: 0, broken: 0, unstable: 0 };
    if (!set || !set.mods || !Array.isArray(set.mods) || set.mods.length === 0) return res;

    const dedupedMods = filterBlueprintModArtifacts(set.mods, activeGameSchema);
    const activeMods = dedupedMods.map((rawMod: any) => {
      const modName =
        typeof rawMod === "string" ? rawMod : String(rawMod?.name || rawMod?.path || "");
      const strippedName = stripPriorityTierPrefix(modName, activeGameSchema);
      const cleanLower = (modName.split(/[\\/]/).pop() || modName).toLowerCase();
      const exactMatch =
        optimizedModList.map.get(modName) ||
        optimizedModList.map.get(strippedName) ||
        optimizedModList.byCleanLower.get(cleanLower);
      if (exactMatch)
        return {
          ...exactMatch,
          _originalSetName: modName,
        };

      const targetBase = modName.split(/[\\/]/).pop()?.replace(extRegex, "");
      const targetExt = modName.split(".").pop()?.toLowerCase();

      const fallbackMatch =
        targetBase && targetExt
          ? optimizedModList.byBaseAndExt.get(`${targetBase.toLowerCase()}::${targetExt}`)
          : undefined;
      if (fallbackMatch)
        return {
          ...fallbackMatch,
          _originalSetName: modName,
        };

      return {
        name: modName,
        isFallback: true,
        _originalSetName: modName,
      };
    });

    const evaluatedBroken = activeMods
      .map((mod: any) =>
        evaluateModIssues(mod, {
          activeMods,
          selectedVersion,
          ownedDLC,
          maskedDLC,
          t,
          activeGameSchema,
        })
      )
      .filter(Boolean);

    const groupedBroken = groupBrokenMods(evaluatedBroken);
    for (const gm of groupedBroken) {
      if (gm._alert_type === "red") res.broken++;
      else res.unstable++;
    }

    const resolvedConflicts = resolveBlueprintConflicts(
      set.name,
      activeMods,
      ignoredGlobal,
      t,
      activeGameSchema
    );
    for (const c of resolvedConflicts) {
      if (Number(c.conflict?.severity_rank) === 4) res.tier4++;
      else res.tier3++;
    }

    res.total = res.broken + res.unstable + res.tier4 + res.tier3;
    return res;
  };

  const alertCacheRef = useRef<{
    envKey: any[];
    entries: Map<string, { modsRef: any; ignoredRef: any; alertStatus: any }>;
  }>({
    envKey: [],
    entries: new Map(),
  });

  const setComputations = useMemo(() => {
    if (activeTab !== "LANDING" && activeTab !== "VAULT") {
      return {} as Record<string, { alertStatus: any }>;
    }

    const currentEnv = [
      optimizedModList,
      extRegex,
      selectedVersion,
      ownedDLC,
      maskedDLC,
      ignoredGlobal,
      activeGameSchema,
      t,
      radarCacheTick,
    ];
    const prevEnv = alertCacheRef.current.envKey;
    const envUnchanged =
      prevEnv.length === currentEnv.length &&
      currentEnv.every((v, idx) => v === prevEnv[idx]);
    if (!envUnchanged) {
      alertCacheRef.current = {
        envKey: currentEnv,
        entries: new Map(),
      };
    }

    const comps: Record<string, { alertStatus: any }> = {};
    const targetSets =
      activeTab === "LANDING"
        ? (playSets || []).filter((s: any) => pinnedBlueprints.includes(s.name))
        : playSets || [];

    for (let i = 0; i < targetSets.length; i++) {
      const set = targetSets[i];
      if (!set?.name) continue;
      const cached = alertCacheRef.current.entries.get(set.name);
      if (
        cached &&
        cached.modsRef === set.mods &&
        cached.ignoredRef === set.ignoredConflicts
      ) {
        comps[set.name] = { alertStatus: cached.alertStatus };
      } else {
        const alertStatus = getBlueprintAlertCount(set);
        alertCacheRef.current.entries.set(set.name, {
          modsRef: set.mods,
          ignoredRef: set.ignoredConflicts,
          alertStatus,
        });
        comps[set.name] = { alertStatus };
      }
    }
    return comps;
  }, [
    activeTab,
    playSets,
    pinnedBlueprints,
    optimizedModList,
    extRegex,
    selectedVersion,
    ownedDLC,
    maskedDLC,
    ignoredGlobal,
    activeGameSchema,
    t,
    radarCacheTick,
  ]);

  const localVaultHashesSet = useMemo(() => {
    const hashes = new Set<string>();
    (modList || []).forEach((m: any) => {
      if (m?.hash) hashes.add(m.hash);
      if (Array.isArray(m?.flavors)) {
        m.flavors.forEach((fl: any) => {
          if (fl?.hash) hashes.add(fl.hash);
        });
      }
    });
    return hashes;
  }, [modList]);

  const groupedUplinkFamilies = useMemo(() => {
    if (!selectedUplinkBlueprint) return [];
    return groupBlueprintArtifactsByFamily(
      selectedUplinkBlueprint.artifacts || [],
      {
        modList,
        activeGameSchema,
        localVaultHashes: localVaultHashesSet,
      }
    );
  }, [selectedUplinkBlueprint, modList, activeGameSchema, localVaultHashesSet]);

  const filteredUplinkArtifacts = useMemo(() => {
    const q = uplinkArtifactSearch.trim().toLowerCase();
    if (!q) return groupedUplinkFamilies;
    return groupedUplinkFamilies.filter((f: any) => {
      if (String(f._groupedTitle || f.name || "").toLowerCase().includes(q)) return true;
      if (String(f.author || "").toLowerCase().includes(q)) return true;
      if (Array.isArray(f._groupedMods)) {
        return f._groupedMods.some(
          (gm: any) =>
            String(gm._cleanModuleTitle || "").toLowerCase().includes(q) ||
            String(gm._cleanFilePart || gm.name || "").toLowerCase().includes(q) ||
            String(gm.author || "").toLowerCase().includes(q)
        );
      }
      return false;
    });
  }, [groupedUplinkFamilies, uplinkArtifactSearch]);

  const filteredCloudBlueprints = useMemo(() => {
    const codeSet = new Set<string>();
    const nameSet = new Set<string>();
    for (const set of playSets || []) {
      if (set?.code) codeSet.add(String(set.code).toUpperCase());
      if (set?.name) nameSet.add(String(set.name).toLowerCase());
    }
    const q = cloudSearchQuery.trim().toLowerCase();
    const res: { bp: any; inVault: boolean }[] = [];
    for (const bp of myCloudBlueprints || []) {
      const codeUp = String(bp?.code || "").toUpperCase();
      const nameLow = String(bp?.name || "").toLowerCase();
      const inVault = (codeUp ? codeSet.has(codeUp) : false) || (nameLow ? nameSet.has(nameLow) : false);
      const matchesSearch = !q || nameLow.includes(q) || codeUp.toLowerCase().includes(q);
      if ((cloudFilterTab === "all" || !inVault) && matchesSearch) {
        res.push({ bp, inVault: codeUp ? codeSet.has(codeUp) : false });
      }
    }
    return res;
  }, [myCloudBlueprints, playSets, cloudSearchQuery, cloudFilterTab]);

  const [isMatrixOpen, setIsMatrixOpen] = useState(false);
  const [matrixPlaySet, setMatrixPlaySet] = useState<any>(null);
  const [editingSetName, setEditingSetName] = useState<string | null>(null);
  const [newSetName, setNewSetName] = useState<string>("");
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [isArchitectOpen, setIsArchitectOpen] = useState(false);
  const [quickBuilderSetName, setQuickBuilderSetName] = useState<string | null>(null);
  const [isImportingExodus, setIsImportingExodus] = useState(false);
  const [stagingRigSetName, setStagingRigSetName] = useState<string | null>(null);
  const [stagedRigSuccessSetName, setStagedRigSuccessSetName] = useState<string | null>(null);

  const handleImportExternalManager = async () => {
    if (!isDesktop() || isImportingExodus) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
      });
      if (!selected || typeof selected !== "string") return;
      const resolvedVault = String(useStore.getState().vaultPath || vaultPath || "").trim();
      if (!resolvedVault) {
        useStore
          .getState()
          .pushStatus(
            t("status_vault_required", "Configure your {Vault} folder before migrating external {mods}."),
            "error"
          );
        return;
      }
      setIsImportingExodus(true);
      const report = await invoke<{
        detected_manager: string;
        hardlinked_count: number;
        copied_count: number;
        quarantined_skipped: number;
        blueprints: Array<{ name: string; mods: string[]; load_order: string[] }>;
      }>("import_external_mod_manager", {
        sourceDir: selected,
        vaultPath: resolvedVault,
        zeroCopyHardlink: true,
      });

      const incomingBps = Array.isArray(report?.blueprints) ? report.blueprints : [];
      if (incomingBps.length > 0 && setPlaySets) {
        const nextList = [...(Array.isArray(playSets) ? playSets : [])];
        for (const bp of incomingBps) {
          const base = String(bp?.name || t("exodus_default_bp_name", "Migrated {Blueprint}")).trim();
          let finalName = base;
          let idx = 1;
          while (nextList.some((s: any) => String(s?.name || "").toLowerCase() === finalName.toLowerCase())) {
            finalName = `${base} (${idx})`;
            idx++;
          }
          nextList.push({
            name: finalName,
            mods: Array.isArray(bp?.mods) ? bp.mods : [],
            loadOrder: Array.isArray(bp?.load_order) ? bp.load_order : [],
          });
        }
        setPlaySets(nextList);
      }

      onRefreshMods?.();
      const totalImported = (report?.hardlinked_count || 0) + (report?.copied_count || 0);
      useStore.getState().pushStatus(
        `${t("exodus_import_done", "Migrated external manager:")} ${totalImported} ${t("term_mods", "{Mods}")} (${report?.hardlinked_count || 0} ${t("exodus_hardlinked_label", "zero-copy links")}, ${incomingBps.length} ${t("term_blueprints", "{Blueprints}")})`,
        "success"
      );
    } catch (err) {
      useStore
        .getState()
        .pushStatus(
          `${t("alert_import_failed", "Import Failed:")} ${String(err)}`,
          "error"
        );
    } finally {
      setIsImportingExodus(false);
    }
  };

  const handleStageSetToRigQueue = async (targetSet: any) => {
    if (!targetSet) return;
    if (!session?.user?.id) {
      useStore
        .getState()
        .pushStatus(
          t("alert_guest_mode_uploads", "Guest Mode Active: Uploads are disabled."),
          "warning"
        );
      return;
    }
    setStagingRigSetName(targetSet.name);
    try {
      const res = await stageFullBlueprintToRigQueue(
        targetSet,
        modList,
        activeGameSchema,
        session,
        selectedVersion
      );
      if (res.success) {
        setStagedRigSuccessSetName(targetSet.name);
        setTimeout(() => setStagedRigSuccessSetName(null), 3500);
        useStore
          .getState()
          .pushStatus(
            t(
              "status_rig_queue_sent",
              "{Blueprint} encrypted and staged to your Rig Queue! Open Signature Queue on your Steam Deck or other PC to deploy."
            ),
            "success"
          );
      } else {
        useStore
          .getState()
          .pushStatus(res.error || t("err_save_failed", "Failed to save blueprint"), "error");
      }
    } finally {
      setStagingRigSetName(null);
    }
  };

  const handleOpenMatrix = (setName: string) => {
    const targetSet = playSets.find((s: any) => s.name === setName);
    if (targetSet) {
      setMatrixPlaySet(targetSet);
      setIsMatrixOpen(true);
    }
  };

  const cloudQueuesList = useMemo<ResolvedStagedPayload[]>(() => {
    if (Array.isArray(volatileSignatureQueues) && volatileSignatureQueues.length > 0) {
      return volatileSignatureQueues as ResolvedStagedPayload[];
    }
    if (volatileSignatureQueue) {
      return [volatileSignatureQueue as ResolvedStagedPayload];
    }
    return [];
  }, [volatileSignatureQueues, volatileSignatureQueue]);

  const pipelineSetNames = useMemo(() => {
    const s = new Set<string>();
    cloudQueuesList.forEach((q) => {
      const bpName = String(
        q?.payload?.targetDesktopBlueprint || q?.payload?.blueprintName || ""
      )
        .trim()
        .toLowerCase();
      if (bpName) s.add(bpName);
    });
    return s;
  }, [cloudQueuesList]);

  const handleOpenInSignatureQueue = (cloudTarget: ResolvedStagedPayload, queueIdx: number) => {
    setActiveSignatureQueueIndex(queueIdx);
    setVolatileSignatureQueue(cloudTarget);
    setIsSignatureQueueOpen(true);
  };

  const handleTogglePipelineCompleteLocally = (cloudTarget: ResolvedStagedPayload) => {
    if (!cloudTarget?.rowId) return;
    const nextCompleted = !cloudTarget.isCompletedLocally;
    if (nextCompleted) {
      markStagingRowDeployedLocally(cloudTarget.rowId);
      useStore
        .getState()
        .pushStatus(
          t(
            "status_sig_queue_marked_complete_local",
            "Marked complete on this system! Payload remains pending in the cloud for your other systems."
          ),
          "success"
        );
    } else {
      unmarkStagingRowDeployedLocally(cloudTarget.rowId);
    }
    const updated = cloudQueuesList.map((q) =>
      q.rowId === cloudTarget.rowId ? { ...q, isCompletedLocally: nextCompleted } : q
    );
    setVolatileSignatureQueues(updated);
    if ((volatileSignatureQueue as any)?.rowId === cloudTarget.rowId) {
      setVolatileSignatureQueue({ ...cloudTarget, isCompletedLocally: nextCompleted });
    }
  };

  const handleShredPipelineRow = async (cloudTarget: ResolvedStagedPayload) => {
    if (!cloudTarget) return;
    setShreddingRowId(cloudTarget.rowId || "shredding");
    try {
      const targetBp =
        cloudTarget?.payload?.targetDesktopBlueprint || cloudTarget?.payload?.blueprintName;
      if (targetBp) {
        clearMobileBlueprintEdit(targetBp);
      }
      await shredCloudStagingRow(cloudTarget?.rowId, session);
      const remaining = cloudQueuesList.filter((q) => q.rowId !== cloudTarget?.rowId);
      setVolatileSignatureQueues(remaining);
      const nextIdx = Math.min(activeSignatureQueueIndex, Math.max(0, remaining.length - 1));
      setActiveSignatureQueueIndex(nextIdx);
      setVolatileSignatureQueue(remaining[nextIdx] || null);
      window.dispatchEvent(new CustomEvent("sanctuary-poll-staging-queue"));
      useStore
        .getState()
        .pushStatus(
          t("status_staging_shredded", "Cloud staging payload permanently shredded."),
          "info"
        );
    } finally {
      setShreddingRowId(null);
    }
  };

  const {
    renderPipelineCard,
    renderVaultCard,
  } = useBlueprintCardRenderers({
    playSets,
    setPlaySets,
    activeSetName,
    equipPlaySet,
    deletePlaySet,
    renamePlaySet,
    setActivePlaySetIndex,
    exportPlaySet,
    t,
    patchFireDrillEnabled,
    activeGameSchema,
    setDrawerReadinessBp,
    shreddingRowId,
    setSelectedUplinkBlueprint,
    pinnedBlueprints,
    togglePin,
    patchReadiness,
    setComputations,
    editingSetName,
    setEditingSetName,
    newSetName,
    setNewSetName,
    deleteConfirm,
    setDeleteConfirm,
    setIsArchitectOpen,
    stagingRigSetName,
    stagedRigSuccessSetName,
    handleStageSetToRigQueue,
    handleOpenMatrix,
    handleOpenQuickBuilder: (setName: string) => setQuickBuilderSetName(setName),
    pipelineSetNames,
    handleOpenInSignatureQueue,
    handleTogglePipelineCompleteLocally,
    handleShredPipelineRow,
  });

  return (
    <div className="flex flex-col gap-0 animate-in fade-in slide-in-from-bottom-4 duration-700 pb-32 w-full">
      <ViewHeader
        title={t("playsets_title", "{Blueprints}")}
        subtitle={t("playsets_subtitle", "Manage load orders and cloud uplinks")}
        icon={t("icon_map", "map")}
        iconColorClass="text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)]"
        shape="circle"
        breadcrumb={
          activeTab === "PIPELINE"
            ? t("tab_personal_pipeline", "Personal Rig Pipeline")
            : activeTab === "READINESS"
              ? t("patch_sim_tab_title", "Patch Readiness")
              : activeTab !== "LANDING"
                ? t(`tab_${activeTab.toLowerCase()}`, activeTab) || activeTab
                : undefined
        }
        onTitleClick={() => setActiveTab("LANDING")}
      >
        {activeTab === "VAULT" && (
          <div className="animate-in fade-in slide-in-from-right-4 duration-500">
            <ActionPill
              searchQuery={vaultSearchQuery}
              setSearchQuery={setVaultSearchQuery}
              searchPlaceholder={t("nav_search", "Search...") as string}
              actions={
                Array.isArray(playSets) && playSets.length > 0
                  ? [
                      {
                        id: "open_quick_builder",
                        icon: (
                          <span className="material-symbols-outlined !text-[20px]">
                            {t("icon_playlist_add_check", "playlist_add_check")}
                          </span>
                        ),
                        label: t("bp_quick_builder_title", "Quick-Build {Blueprint}"),
                        onClick: () =>
                          setQuickBuilderSetName(
                            activeSetName || playSets?.[activePlaySetIndex]?.name || playSets?.[0]?.name || ""
                          ),
                      },
                    ]
                  : undefined
              }
            />
          </div>
        )}
        {activeTab === "PIPELINE" && (
          <div className="animate-in fade-in slide-in-from-right-4 duration-500">
            <ActionPill
              searchQuery={pipelineSearchQuery}
              setSearchQuery={setPipelineSearchQuery}
              searchPlaceholder={t("nav_search", "Search...") as string}
              actions={[
                {
                  id: "beam_active_bp",
                  icon: (
                    <span
                      className={`material-symbols-outlined !text-[20px] ${stagingRigSetName ? "animate-spin text-[var(--accent)]" : ""
                        }`}
                    >
                      {stagingRigSetName
                        ? t("icon_sync", "sync")
                        : t("icon_devices", "devices")}
                    </span>
                  ),
                  label: t("action_send_rig_queue", "Send to Rig Queue"),
                  onClick: () => {
                    const activeCandidate =
                      playSets?.find((s: any) => s.name === activeSetName) ||
                      playSets?.[activePlaySetIndex];
                    const fallbackNonEmpty = (playSets || []).find(
                      (s: any) => countBlueprintArtifacts(s?.mods, activeGameSchema) > 0
                    );
                    const target =
                      activeCandidate &&
                        countBlueprintArtifacts(activeCandidate.mods, activeGameSchema) > 0
                        ? activeCandidate
                        : fallbackNonEmpty || activeCandidate || playSets?.[0];
                    if (target) {
                      handleStageSetToRigQueue(target);
                    }
                  },
                },
                ...(cloudQueuesList.length > 0
                  ? [
                    {
                      id: "open_sig_queue_panel",
                      icon: (
                        <span className="material-symbols-outlined !text-[20px]">
                          {t("icon_draw", "draw")}
                        </span>
                      ),
                      label: t("sig_queue_title", "Signature Queue"),
                      onClick: () => setIsSignatureQueueOpen(true),
                    },
                  ]
                  : []),
              ]}
            />
          </div>
        )}
        {activeTab === "NETWORK" && (
          <div className="animate-in fade-in slide-in-from-right-4 duration-500">
            <ActionPill
              searchQuery={cloudSearchQuery}
              setSearchQuery={setCloudSearchQuery}
              searchPlaceholder={t("nav_search", "Search...") as string}
              actions={[
                {
                  id: "filter_missing",
                  icon: (
                    <span className="material-symbols-outlined !text-[20px]">
                      {cloudFilterTab === "not_in_vault"
                        ? t("icon_visibility_off", "visibility_off")
                        : t("icon_visibility", "visibility")}
                    </span>
                  ),
                  label:
                    cloudFilterTab === "not_in_vault"
                      ? t("show_all", "Show All {Blueprints}")
                      : t("blueprint_tab_missing", "Missing from {Vault}"),
                  activeClassName:
                    cloudFilterTab === "not_in_vault"
                      ? "text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
                      : "",
                  onClick: () =>
                    setCloudFilterTab(
                      cloudFilterTab === "not_in_vault" ? "all" : "not_in_vault"
                    ),
                },
              ]}
            />
          </div>
        )}
      </ViewHeader>

      <div className="md:hidden">
        <HoverTabDrawer
          title={t("playsets_title", "{Blueprints}")}
          activeTab={activeTab}
          setTab={switchTab}
        >
          <VerticalTabButton
            id="LANDING"
            icon={t("icon_dashboard", "dashboard")}
            label={t("tab_landing", "Overview")}
            activeTab={activeTab}
            setTab={switchTab}
          />
          <VerticalTabButton
            id="VAULT"
            icon={t("icon_map", "map")}
            label={t("playsets_all", "All Blueprints")}
            activeTab={activeTab}
            setTab={switchTab}
          />
          <VerticalTabButton
            id="PIPELINE"
            icon={t("icon_phonelink_ring", "phonelink_ring")}
            label={t("tab_personal_pipeline", "Personal Rig Pipeline")}
            activeTab={activeTab}
            setTab={switchTab}
            iconColorClass="text-cyan-400"
          />
          <VerticalTabButton
            id="NETWORK"
            icon={t("icon_cloud", "cloud")}
            label={t("btn_my_cloud_blueprints", "My Cloud {Blueprints}")}
            activeTab={activeTab}
            setTab={switchTab}
            iconColorClass="text-sky-500"
          />
          {patchFireDrillEnabled && (
            <VerticalTabButton
              id="READINESS"
              icon={t("icon_published_with_changes", "published_with_changes")}
              label={t("patch_sim_tab_title", "Patch Readiness")}
              activeTab={activeTab}
              setTab={switchTab}
              iconColorClass="text-emerald-400"
            />
          )}
        </HoverTabDrawer>
      </div>

      <div className="flex flex-col w-full gap-3 mb-8 md:mb-10">
        <StatTileCarousel>
          <DashboardStatTile
            variant="tab"
            icon={t("icon_dashboard", "dashboard")}
            label={t("tab_landing", "Overview")}
            number={activeSetName || ""}
            onClick={() => switchTab("LANDING")}
            isActive={activeTab === "LANDING"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_map", "map")}
            label={t("playsets_all", "All Blueprints")}
            number={playSets?.length || 0}
            onClick={() => switchTab("VAULT")}
            isActive={activeTab === "VAULT"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_phonelink_ring", "phonelink_ring")}
            label={t("tab_personal_pipeline", "Personal Rig Pipeline")}
            colorClass="text-cyan-400"
            number={cloudQueuesList.length}
            onClick={() => switchTab("PIPELINE")}
            isActive={activeTab === "PIPELINE"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_cloud", "cloud")}
            label={t("btn_my_cloud_blueprints", "My Cloud {Blueprints}")}
            colorClass="text-sky-500"
            number={myCloudBlueprints?.length || 0}
            onClick={() => switchTab("NETWORK")}
            isActive={activeTab === "NETWORK"}
          />
          {patchFireDrillEnabled && (
            <DashboardStatTile
              variant="tab"
              icon={t("icon_published_with_changes", "published_with_changes")}
              label={t("patch_sim_tab_title", "Patch Readiness")}
              colorClass={
                patchReadiness.activeBlueprintReport?.verdict === "hold"
                  ? "text-[var(--danger)]"
                  : patchReadiness.activeBlueprintReport?.verdict === "updates_ready"
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
              }
              number={`${patchReadiness.activeBlueprintReport?.readinessPercent ?? 100}%`}
              onClick={() => switchTab("READINESS")}
              isActive={activeTab === "READINESS"}
            />
          )}
        </StatTileCarousel>
      </div>

      {activeTab === "LANDING" && (() => {
        const activeDeployedSet =
          (Array.isArray(playSets)
            ? playSets.find((s: any) => s.name === activeSetName) || playSets[activePlaySetIndex] || playSets[0]
            : null) || null;
        const activeSetAlerts = activeDeployedSet
          ? setComputations[activeDeployedSet.name]?.alertStatus || {
              total: 0,
              tier4: 0,
              tier3: 0,
              broken: 0,
              unstable: 0,
            }
          : { total: 0, tier4: 0, tier3: 0, broken: 0, unstable: 0 };
        const activeModCount = activeDeployedSet
          ? countBlueprintArtifacts(activeDeployedSet.mods, activeGameSchema)
          : 0;
        const pendingRigCount = cloudQueuesList.filter((q) => !q.isCompletedLocally).length;
        const patchHoldActive =
          patchFireDrillEnabled && patchReadiness.activeBlueprintReport?.verdict === "hold";
        const hasBlueprintAttention =
          activeSetAlerts.total > 0 || pendingRigCount > 0 || patchHoldActive;

        const pinnedList = Array.isArray(playSets)
          ? playSets.filter((s: any) => pinnedBlueprints.includes(s.name))
          : [];
        const overviewBlueprintList =
          pinnedList.length > 0
            ? pinnedList
            : Array.isArray(playSets)
              ? [
                  ...(activeDeployedSet ? [activeDeployedSet] : []),
                  ...playSets.filter((s: any) => s.name !== activeDeployedSet?.name),
                ].slice(0, 3)
              : [];

        return (
        <div className="flex flex-col w-full animate-in slide-in-from-top-4 duration-500 flex-1 min-h-[400px]">
          <CommandScreenLayout>
            <CommandScreenBody>
              <CommandScreenMain>
                <div className="flex flex-col gap-8 w-full">
                  {hasBlueprintAttention && (
                    <div className="flex flex-col gap-4 w-full">
                      <CommandScreenSectionHeading
                        title={t("needs_attention", "Needs Attention")}
                        subtitle={t(
                          "bp_attention_sub",
                          "Active {Blueprint} alerts, Rig Pipeline payloads, and patch readiness notices."
                        )}
                        icon={t("icon_warning_amber", "warning_amber")}
                        iconColorClass={
                          activeSetAlerts.tier4 > 0 || activeSetAlerts.broken > 0 || patchHoldActive
                            ? "text-[var(--danger)]"
                            : "text-[var(--warning)]"
                        }
                      />
                      <div className="sa-card-grid">
                        {activeDeployedSet && activeSetAlerts.total > 0 && (
                          <LiquidGlassAlertCard
                            icon={
                              activeSetAlerts.tier4 > 0 || activeSetAlerts.broken > 0
                                ? t("icon_gpp_bad", "gpp_bad")
                                : t("icon_gpp_maybe", "gpp_maybe")
                            }
                            accentVar={
                              activeSetAlerts.tier4 > 0 || activeSetAlerts.broken > 0
                                ? "var(--danger)"
                                : "var(--warning)"
                            }
                            iconColorClass={
                              activeSetAlerts.tier4 > 0 || activeSetAlerts.broken > 0
                                ? "text-[var(--danger)]"
                                : "text-[var(--warning)]"
                            }
                            badgeIcon={t("icon_warning", "warning")}
                            badgeLabel={`${activeSetAlerts.total} • ${t("system_alerts_title", "Alerts")}`}
                            overline={activeDeployedSet.name}
                            title={t("bp_title", "{Blueprint} Alerts")}
                            description={t(
                              "bp_active_alerts_desc",
                              "Active {Blueprint} has unresolved collisions or incompatible {mods} awaiting review."
                            )}
                            actionIcon={t("icon_troubleshoot", "troubleshoot")}
                            actionLabel={t("btn_inspect_short", "Inspect")}
                            onAction={() => {
                              const idx = playSets.findIndex(
                                (s: any) => s.name === activeDeployedSet.name
                              );
                              if (idx >= 0 && setActivePlaySetIndex) setActivePlaySetIndex(idx);
                              setIsArchitectOpen(true);
                            }}
                          />
                        )}
                        {pendingRigCount > 0 && (
                          <LiquidGlassAlertCard
                            icon={t("icon_phonelink_ring", "phonelink_ring")}
                            accentVar="var(--accent)"
                            iconColorClass="text-[var(--accent)]"
                            badgeIcon={t("icon_encrypted", "encrypted")}
                            badgeLabel={`${pendingRigCount}`}
                            overline={t("tab_personal_pipeline", "Personal Rig Pipeline")}
                            title={t("staging_active_cloud_title", "Awaiting Desktop Signature")}
                            description={t(
                              "bp_rig_pending_desc",
                              "Encrypted {Blueprint} payload staged from another device is ready to inspect and deploy."
                            )}
                            actionIcon={t("icon_draw", "draw")}
                            actionLabel={t("pipeline_btn_open_sig_queue", "Inspect & Deploy")}
                            onAction={() => switchTab("PIPELINE")}
                          />
                        )}
                        {patchHoldActive && patchReadiness.activeBlueprintReport && (
                          <LiquidGlassAlertCard
                            icon={t("icon_published_with_changes", "published_with_changes")}
                            accentVar="var(--danger)"
                            iconColorClass="text-[var(--danger)]"
                            badgeIcon={t("icon_error", "error")}
                            badgeLabel={`${patchReadiness.activeBlueprintReport.readinessPercent}%`}
                            overline={t("patch_sim_tab_title", "Patch Readiness")}
                            title={t("patch_sim_hold_title", "Hold Game Update")}
                            description={t(
                              "patch_sim_hold_short_desc",
                              "Blocking {mods} in your active {Blueprint} are not yet verified for the incoming patch."
                            )}
                            actionIcon={t("icon_visibility", "visibility")}
                            actionLabel={t("patch_sim_tab_title", "Patch Readiness")}
                            onAction={() => switchTab("READINESS")}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={
                        pinnedList.length > 0
                          ? t("pinned_blueprints", "Pinned {Blueprints}")
                          : t("bp_active_and_recent", "Active & Recent {Blueprints}")
                      }
                      subtitle={t(
                        "bp_overview_lane_sub",
                        "Click any {Blueprint} card to manage alerts, locked saves, uplinks, and {mods}."
                      )}
                      icon={pinnedList.length > 0 ? t("icon_keep", "keep") : t("icon_map", "map")}
                      onJump={() => switchTab("VAULT")}
                    />

                    {overviewBlueprintList.length > 0 ? (
                      <div className="sa-card-grid">
                        {overviewBlueprintList.map((set: any) => renderVaultCard(set))}
                      </div>
                    ) : (
                      <EmptyState
                        icon={t("icon_map", "map")}
                        title={t("no_pinned_blueprints", "No Pinned {Blueprints}")}
                        minHeightClass="min-h-[160px]"
                      />
                    )}
                  </div>

                  {cloudQueuesList.length > 0 && (
                    <div className="flex flex-col gap-4 w-full">
                      <CommandScreenSectionHeading
                        title={t("tab_personal_pipeline", "Personal Rig Pipeline")}
                        icon={t("icon_phonelink_ring", "phonelink_ring")}
                        onJump={() => switchTab("PIPELINE")}
                      />
                      <div className="sa-card-grid">
                        {cloudQueuesList.slice(0, 3).map((qItem, qIdx) =>
                          renderPipelineCard(qItem, qIdx)
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </CommandScreenMain>

              <CommandScreenSidebar
                title={t("quick_actions", "Quick Actions")}
                icon={t("icon_bolt", "bolt")}
                metrics={
                  <>
                    <CommandScreenMetricTile
                      icon={t("icon_map", "map")}
                      value={playSets?.length || 0}
                      label={t("playsets_all", "All Blueprints")}
                      valueColorClass="theme-text-accent"
                      onClick={() => switchTab("VAULT")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_verified_user", "verified_user")}
                      value={activeModCount}
                      label={t("artifacts_linked", "{Mods} Linked")}
                      valueColorClass="text-[var(--success)]"
                      onClick={() => {
                        if (activeDeployedSet) {
                          setQuickBuilderSetName(activeDeployedSet.name);
                        }
                      }}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_keep", "keep")}
                      value={pinnedBlueprints.length}
                      label={t("pinned", "Pinned")}
                      valueColorClass="theme-text-accent"
                      onClick={() => switchTab("VAULT")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_cloud", "cloud")}
                      value={myCloudBlueprints?.length || 0}
                      label={t("btn_my_cloud_blueprints", "My Cloud {Blueprints}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => switchTab("NETWORK")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_phonelink_ring", "phonelink_ring")}
                      value={cloudQueuesList.length}
                      label={t("tab_personal_pipeline", "Personal Rig Pipeline")}
                      valueColorClass={pendingRigCount > 0 ? "text-[var(--warning)]" : "theme-text-accent"}
                      onClick={() => switchTab("PIPELINE")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_warning", "warning")}
                      value={activeSetAlerts.total}
                      label={t("system_alerts_title", "Alerts")}
                      valueColorClass={
                        activeSetAlerts.tier4 > 0 || activeSetAlerts.broken > 0
                          ? "text-[var(--danger)]"
                          : activeSetAlerts.total > 0
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]"
                      }
                      onClick={() => setIsArchitectOpen(true)}
                    />
                  </>
                }
              >
                {Array.isArray(playSets) && playSets.length > 0 && (
                  <CommandScreenQuickLink
                    icon={t("icon_playlist_add_check", "playlist_add_check")}
                    title={t("bp_quick_builder_title", "Quick-Build {Blueprint}")}
                    subtitle={t(
                      "bp_quick_builder_qa_sub",
                      "Batch-add and filter {Vault} {mods} into any {Blueprint}"
                    )}
                    onClick={() =>
                      setQuickBuilderSetName(
                        activeSetName || playSets?.[activePlaySetIndex]?.name || playSets?.[0]?.name || ""
                      )
                    }
                    iconColorClass="text-[var(--accent)]"
                  />
                )}
                <CommandScreenQuickLink
                  icon={t("icon_add_circle", "add_circle")}
                  title={t("draft_new", "Draft New {Blueprint}")}
                  subtitle={t("draft_new_desc", "Create a new {blueprint}")}
                  onClick={() => {
                    switchTab("VAULT");
                    setIsDraftingSet(true);
                  }}
                  iconColorClass="text-[var(--accent)]"
                />
                <CommandScreenQuickLink
                  icon={t("icon_camera", "camera")}
                  title={t("btn_snapshot", "Snapshot Active {Blueprint}")}
                  subtitle={t("snapshot_desc", "Clone active {blueprint}")}
                  onClick={() => {
                    const activeSet = playSets[activePlaySetIndex];
                    if (!activeSet) return;
                    let copyIndex = 1;
                    let newName = `${activeSet.name} (Copy)`;
                    while (
                      playSets.some(
                        (s: any) => s.name.toLowerCase() === newName.toLowerCase()
                      )
                    ) {
                      newName = `${activeSet.name} (Copy) (${copyIndex})`;
                      copyIndex++;
                    }
                    const updatedSets = [
                      ...playSets,
                      {
                        name: newName,
                        mods: [...activeSet.mods],
                        modHashes: activeSet.modHashes
                          ? { ...activeSet.modHashes }
                          : undefined,
                        modMeta: activeSet.modMeta ? { ...activeSet.modMeta } : undefined,
                        loadRules: Array.isArray(activeSet.loadRules)
                          ? activeSet.loadRules.map((r: any) => ({ ...r }))
                          : undefined,
                        modTiers: activeSet.modTiers ? { ...activeSet.modTiers } : undefined,
                        loadOrder: Array.isArray(activeSet.loadOrder)
                          ? [...activeSet.loadOrder]
                          : undefined,
                      },
                    ];
                    setPlaySets(updatedSets);
                    window.dispatchEvent(new Event("storage"));
                    if (setActivePlaySetIndex) setActivePlaySetIndex(updatedSets.length - 1);
                    switchTab("VAULT");
                  }}
                  iconColorClass="text-[var(--accent)]"
                />
                <CommandScreenQuickLink
                  icon={
                    importStatus === "loading"
                      ? t("icon_sync", "sync")
                      : t("icon_download", "download")
                  }
                  title={
                    importStatus === "loading"
                      ? t("btn_importing", "Importing...")
                      : importStatus === "success"
                        ? t("status_profile_imported", "Imported")
                        : importStatus === "error"
                          ? t("alert_import_failed", "Import Failed")
                          : t("playsets_btn_import", "Import {Blueprint}")
                  }
                  subtitle={t("import_desc", "Import a JSON file to load an external {Blueprint}.")}
                  onClick={handleImport}
                  iconColorClass="text-[var(--accent)]"
                />
                {isDesktop() && (
                  <CommandScreenQuickLink
                    icon={
                      isImportingExodus
                        ? t("icon_sync", "sync")
                        : t("icon_move_up", "move_up")
                    }
                    title={t("exodus_import_btn", "Migrate External Manager")}
                    subtitle={t(
                      "exodus_import_desc",
                      "Zero-copy import from external staging & profile folders"
                    )}
                    onClick={handleImportExternalManager}
                    iconColorClass="text-[var(--accent)]"
                  />
                )}
                {syncInputVisible ? (
                  <div className="w-full p-6 glass-panel border border-[color-mix(in_srgb,var(--text)_16%,transparent)] rounded-2xl relative h-24 text-left group animate-in fade-in zoom-in-95 duration-200">
                    <div className="flex items-center gap-5 h-full relative z-10 w-full">
                      <div className="w-12 h-12 rounded-xl glass-surface border flex items-center justify-center shrink-0 border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)]">
                        <span className="material-symbols-outlined !text-3xl">
                          {t("icon_cloud_download", "cloud_download")}
                        </span>
                      </div>
                      <div className="flex flex-col flex-1 min-w-0 w-full justify-center">
                        <div className="flex items-center justify-start w-full border-b border-[color-mix(in_srgb,var(--text)_14%,transparent)] pb-1">
                          <input
                            autoFocus
                            value={localSyncCode}
                            onChange={(e) => setLocalSyncCode(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && localSyncCode.trim()) {
                                if (setSyncCode) setSyncCode(localSyncCode.trim());
                                if (syncBlueprintByCode) {
                                  setIsSyncing(true);
                                  syncBlueprintByCode(localSyncCode.trim()).finally(() =>
                                    setIsSyncing(false)
                                  );
                                }
                                setLocalSyncCode("");
                                setSyncInputVisible(false);
                              }
                            }}
                            placeholder={t("sidebar_uplink_placeholder", "Enter Uplink Code...")}
                            className="bg-transparent border-none outline-none w-full text-[11px] font-black capitalize tracking-widest text-[var(--accent)] placeholder:text-[color-mix(in_srgb,var(--accent)_40%,transparent)]"
                          />
                          <button
                            onClick={() => setSyncInputVisible(false)}
                            className="text-[var(--subtext)] hover:text-white ml-2 transition-colors shrink-0"
                          >
                            <span className="material-symbols-outlined !text-[14px]">
                              {t("icon_close", "close")}
                            </span>
                          </button>
                        </div>
                        <span className="text-[8px] capitalize font-bold opacity-80 tracking-widest text-[var(--accent)] mt-1.5 flex items-center gap-1.5">
                          <span className="material-symbols-outlined !text-[10px]">
                            {t("icon_keyboard_return", "keyboard_return")}
                          </span>
                          {t("press_enter_to_sync", "Press Enter to Sync")}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <CommandScreenQuickLink
                    icon={
                      isSyncing
                        ? t("icon_sync", "sync")
                        : t("icon_cloud_sync", "cloud_sync")
                    }
                    title={
                      isSyncing
                        ? t("btn_importing", "Syncing...")
                        : t("btn_sync", "Sync by Uplink Code")
                    }
                    subtitle={t("sync_desc", "Download a cloud {Blueprint} via code")}
                    onClick={() => setSyncInputVisible(true)}
                    iconColorClass="text-[var(--accent)]"
                  />
                )}
              </CommandScreenSidebar>
            </CommandScreenBody>
          </CommandScreenLayout>
        </div>
        );
      })()}

      {patchFireDrillEnabled && activeTab === "READINESS" && (
        <Suspense fallback={null}>
          <BlueprintPatchReadinessView
            pinnedBlueprints={pinnedBlueprints}
            readiness={patchReadiness}
            initialInspectBlueprint={pendingReadinessInspect?.bpName}
            initialInspectBucket={pendingReadinessInspect?.bucket}
            initialInspectSubFilter={pendingReadinessInspect?.subFilter}
            onClearInitialInspect={() => setPendingReadinessInspect(null)}
          />
        </Suspense>
      )}

      {activeTab === "VAULT" && (
        <div className="flex flex-col gap-4 animate-in fade-in slide-in-from-bottom-4 duration-500 w-full">
          <CommandScreenSectionHeading
            title={t("playsets_all", "All Blueprints")}
            icon={t("icon_map", "map")}
            className="!mb-0"
          />
          <div className="sa-card-grid pb-12">
            {(!vaultSearchQuery.trim() || isDraftingSet) && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={isDraftingSet ? t("icon_edit_note", "edit_note") : t("icon_add_circle", "add_circle")}
                accentVar={isDraftingSet ? "var(--success)" : "var(--warning)"}
                iconColorClass={isDraftingSet ? "text-[var(--success)]" : "text-[var(--warning)]"}
                badgeIcon={t("icon_map", "map")}
                badgeLabel={
                  isDraftingSet
                    ? t("new", "New")
                    : t("playsets_title", "{Blueprints}")
                }
                overline={t("playsets_title", "{Blueprints}")}
                title={t("draft_new", "Draft New {Blueprint}")}
                description={
                  isDraftingSet
                    ? t(
                        "draft_new_desc",
                        "Create a new {blueprint}"
                      )
                    : t(
                        "blueprint_lead_card_desc",
                        "Create a new {blueprint} or import an exported JSON file."
                      )
                }
                actionLabel={!isDraftingSet ? t("new", "New") : undefined}
                actionIcon={!isDraftingSet ? t("icon_add", "add") : undefined}
                actionVariant={isDraftingSet ? "success" : "warning"}
                onAction={!isDraftingSet ? () => setIsDraftingSet && setIsDraftingSet(true) : undefined}
                secondaryActionLabel={!isDraftingSet ? t("btn_import", "Import") : undefined}
                secondaryActionIcon={!isDraftingSet ? t("icon_upload", "upload") : undefined}
                onSecondaryAction={!isDraftingSet ? handleImport : undefined}
                onClick={!isDraftingSet ? () => setIsDraftingSet && setIsDraftingSet(true) : undefined}
                footer={
                  isDraftingSet ? (
                    <div
                      className="grid grid-cols-2 gap-2 w-full"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={finalizeDraftSet}
                        disabled={!draftSetName?.trim()}
                        className="w-full h-8 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_30%,transparent)] disabled:opacity-45 disabled:pointer-events-none text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center justify-center gap-1.5 min-w-0 cursor-pointer transition-all"
                      >
                        <span className="material-symbols-outlined !text-[14px] shrink-0 text-[var(--success)]">
                          {t("icon_check", "check")}
                        </span>
                        <span className="truncate">{t("create", "Create")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (setDraftSetName) setDraftSetName("");
                          if (setIsDraftingSet) setIsDraftingSet(false);
                        }}
                        className="w-full h-8 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center gap-1.5 min-w-0 cursor-pointer transition-all"
                      >
                        <span className="material-symbols-outlined !text-[14px] shrink-0 opacity-85">
                          {t("icon_close", "close")}
                        </span>
                        <span className="truncate">{t("close", "Close")}</span>
                      </button>
                    </div>
                  ) : undefined
                }
              >
                {isDraftingSet && (
                  <div
                    className="w-full pt-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      autoFocus
                      type="text"
                      value={draftSetName}
                      onChange={(e) => setDraftSetName && setDraftSetName(e.target.value)}
                      className="w-full glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] rounded-xl px-3.5 py-2.5 text-xs text-[var(--text)] font-bold outline-none focus:border-[var(--success)] transition-all placeholder:text-[var(--subtext)] placeholder:opacity-60"
                      placeholder={t("draft_placeholder", "{Blueprint} Name...")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && draftSetName?.trim()) {
                          finalizeDraftSet();
                        } else if (e.key === "Escape") {
                          if (setDraftSetName) setDraftSetName("");
                          if (setIsDraftingSet) setIsDraftingSet(false);
                        }
                      }}
                    />
                  </div>
                )}
              </LiquidGlassAlertCard>
            )}

            {(playSets || [])
              .filter(
                (s: any) =>
                  !vaultSearchQuery ||
                  s.name.toLowerCase().includes(vaultSearchQuery.toLowerCase())
              )
              .map((set: any) => renderVaultCard(set))}
          </div>
        </div>
      )}

      {activeTab === "PIPELINE" && (() => {
        const filteredPipelineQueues = cloudQueuesList
          .map((qItem, qIdx) => ({ qItem, qIdx }))
          .filter(({ qItem }) => {
            if (!pipelineSearchQuery.trim()) return true;
            const q = pipelineSearchQuery.toLowerCase();
            return (
              String(qItem?.payload?.blueprintName || "")
                .toLowerCase()
                .includes(q) ||
              String(qItem?.payload?.sourceDevice || "")
                .toLowerCase()
                .includes(q)
            );
          });

        const filteredLocalPipelineSets = (playSets || []).filter(
          (s: any) =>
            !pipelineSearchQuery.trim() ||
            String(s?.name || "")
              .toLowerCase()
              .includes(pipelineSearchQuery.toLowerCase())
        );

        const beamActivePlayset = () => {
          if (stagingRigSetName) return;
          const activeCandidate =
            playSets?.find((s: any) => s.name === activeSetName) ||
            playSets?.[activePlaySetIndex];
          const fallbackNonEmpty = (playSets || []).find(
            (s: any) => countBlueprintArtifacts(s?.mods, activeGameSchema) > 0
          );
          const target =
            activeCandidate &&
              countBlueprintArtifacts(activeCandidate.mods, activeGameSchema) > 0
              ? activeCandidate
              : fallbackNonEmpty || activeCandidate || playSets?.[0];
          if (target) {
            handleStageSetToRigQueue(target);
          }
        };

        const drawerQuery = pipelineDrawerSearch.trim().toLowerCase();
        const drawerActiveQueues = drawerQuery
          ? filteredPipelineQueues.filter(({ qItem }) => {
              const name = String(qItem?.payload?.blueprintName || "").toLowerCase();
              const device = String(qItem?.payload?.sourceDevice || "").toLowerCase();
              return name.includes(drawerQuery) || device.includes(drawerQuery);
            })
          : filteredPipelineQueues;
        const drawerLocalSets = drawerQuery
          ? filteredLocalPipelineSets.filter((s: any) =>
              String(s?.name || "").toLowerCase().includes(drawerQuery)
            )
          : filteredLocalPipelineSets;

        return (
          <div className="flex flex-col w-full animate-in fade-in slide-in-from-bottom-4 duration-500 pb-32">
            <CommandScreenLayout>
              <CommandScreenBody>
                <CommandScreenMain>
                  <div className="flex flex-col gap-10 w-full">
                    <section className="flex flex-col gap-5 w-full">
                      <CommandScreenSectionHeading
                        title={t("pipeline_section_active_queue", "Active Encrypted Pipeline Queue")}
                        subtitle={t(
                          "pipeline_active_queue_sub",
                          "End-to-end encrypted payloads ready to pull on your linked rigs"
                        )}
                        icon={t("icon_phonelink_ring", "phonelink_ring")}
                        iconColorClass="text-[var(--accent)]"
                        breadcrumb={`${filteredPipelineQueues.length}`}
                        className="!mb-0"
                      />
                      <div className="sa-card-grid">
                        <LiquidGlassAlertCard
                          isAlertCard={true}
                          tintedBorder={true}
                          accentVar="var(--accent)"
                          iconColorClass="text-[var(--accent)]"
                          icon={t("icon_phonelink_ring", "phonelink_ring")}
                          badgeIcon={t("icon_lock", "lock")}
                          badgeLabel={`${filteredPipelineQueues.length} • ${t("pipeline_badge_active", "Active")}`}
                          overline={t("pipeline_section_active_queue", "Active Encrypted Pipeline Queue")}
                          title={t("pipeline_active_anchor_title", "Encrypted Rig Queue")}
                          description={t(
                            "pipeline_active_anchor_desc",
                            "Inspect incoming AES-256-GCM {Blueprint} transfers or beam your active {Blueprint} directly to another rig."
                          )}
                          actionIcon={t("icon_open_in_new", "open_in_new")}
                          actionLabel={t("view_all", "View All")}
                          onAction={() => {
                            setPipelineDrawerSearch("");
                            setPipelineShowAllSection("active_queue");
                          }}
                          secondaryActionIcon={
                            (playSets || []).length > 0
                              ? stagingRigSetName
                                ? t("icon_sync", "sync")
                                : t("icon_devices", "devices")
                              : undefined
                          }
                          secondaryActionLabel={
                            (playSets || []).length > 0
                              ? stagingRigSetName
                                ? t("scanning", "Scanning...")
                                : t("action_send_rig_queue", "Send to Rig Queue")
                              : undefined
                          }
                          onSecondaryAction={
                            (playSets || []).length > 0 ? beamActivePlayset : undefined
                          }
                        />
                        {filteredPipelineQueues
                          .slice(0, 7)
                          .map(({ qItem, qIdx }) => renderPipelineCard(qItem, qIdx))}
                      </div>
                    </section>

                    <section className="flex flex-col gap-5 w-full">
                      <CommandScreenSectionHeading
                        title={t("pipeline_section_beam_local", "Beam Local {Blueprints} to Pipeline")}
                        subtitle={t(
                          "pipeline_beam_local_sub",
                          "Select any local {Blueprint} to encrypt and transmit to your Signature Queue"
                        )}
                        icon={t("icon_devices", "devices")}
                        iconColorClass="text-[var(--success)]"
                        breadcrumb={`${filteredLocalPipelineSets.length}`}
                        className="!mb-0"
                      />
                      <div className="sa-card-grid">
                        <LiquidGlassAlertCard
                          isAlertCard={true}
                          tintedBorder={true}
                          accentVar="var(--success)"
                          iconColorClass="text-[var(--success)]"
                          icon={t("icon_devices", "devices")}
                          badgeIcon={t("icon_layers", "layers")}
                          badgeLabel={`${filteredLocalPipelineSets.length} • ${t("playsets_title", "{Blueprints}")}`}
                          overline={t("pipeline_section_beam_local", "Beam Local {Blueprints} to Pipeline")}
                          title={t("pipeline_local_anchor_title", "Local {Blueprints} Ready")}
                          description={t(
                            "pipeline_local_anchor_desc",
                            "Browse all local {blueprints} in your {Vault} and beam any loadout with full Load Order rules to your other devices."
                          )}
                          actionIcon={t("icon_open_in_new", "open_in_new")}
                          actionLabel={t("view_all", "View All")}
                          onAction={() => {
                            setPipelineDrawerSearch("");
                            setPipelineShowAllSection("beam_local");
                          }}
                        />
                        {filteredLocalPipelineSets
                          .slice(0, 7)
                          .map((set: any) => renderVaultCard(set))}
                      </div>
                    </section>
                  </div>
                </CommandScreenMain>
              </CommandScreenBody>
            </CommandScreenLayout>

            <SidePanel
              isOpen={pipelineShowAllSection !== null}
              onClose={() => {
                setPipelineShowAllSection(null);
                setPipelineDrawerSearch("");
              }}
              title={
                pipelineShowAllSection === "active_queue"
                  ? t("pipeline_section_active_queue", "Active Encrypted Pipeline Queue")
                  : t("pipeline_section_beam_local", "Beam Local {Blueprints} to Pipeline")
              }
              subtitle={`${
                pipelineShowAllSection === "active_queue"
                  ? filteredPipelineQueues.length
                  : filteredLocalPipelineSets.length
              } ${t("playsets_title", "{Blueprints}")}`}
              icon={
                pipelineShowAllSection === "active_queue"
                  ? t("icon_phonelink_ring", "phonelink_ring")
                  : t("icon_devices", "devices")
              }
              iconColorClass={
                pipelineShowAllSection === "active_queue"
                  ? "text-[var(--accent)]"
                  : "text-[var(--success)]"
              }
              widthClass="w-[90vw] md:w-[780px]"
            >
              <div className="flex flex-col gap-4 mt-2 pb-8 w-full">
                <SidePanelHeroCard
                  icon={
                    pipelineShowAllSection === "active_queue"
                      ? t("icon_phonelink_ring", "phonelink_ring")
                      : t("icon_devices", "devices")
                  }
                  overline={t("blueprint_tab_pipeline", "Rig Beam Pipeline")}
                  title={
                    pipelineShowAllSection === "active_queue"
                      ? t("pipeline_active_anchor_title", "Encrypted Rig Queue")
                      : t("pipeline_local_anchor_title", "Local {Blueprints} Ready")
                  }
                  description={
                    pipelineShowAllSection === "active_queue"
                      ? t(
                          "pipeline_active_anchor_desc",
                          "Inspect incoming AES-256-GCM {Blueprint} transfers or beam your active {Blueprint} directly to another rig."
                        )
                      : t(
                          "pipeline_local_anchor_desc",
                          "Browse all local {blueprints} in your {Vault} and beam any loadout with full Load Order rules to your other devices."
                        )
                  }
                  badge={`${
                    pipelineShowAllSection === "active_queue"
                      ? filteredPipelineQueues.length
                      : filteredLocalPipelineSets.length
                  }`}
                  variant={pipelineShowAllSection === "active_queue" ? "accent" : "success"}
                />

                <ActionPill
                  searchQuery={pipelineDrawerSearch}
                  setSearchQuery={setPipelineDrawerSearch}
                  searchPlaceholder={t("nav_search", "Search...") as string}
                  className="shrink-0 w-full"
                />

                {pipelineShowAllSection === "active_queue" ? (
                  drawerActiveQueues.length === 0 ? (
                    <EmptyState
                      icon={t("icon_phonelink_ring", "phonelink_ring")}
                      title={t("staging_empty_cloud_title", "No Active Payload Waiting for PC")}
                      className="py-12"
                    />
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                      {drawerActiveQueues.map(({ qItem, qIdx }) =>
                        renderPipelineCard(qItem, qIdx)
                      )}
                    </div>
                  )
                ) : drawerLocalSets.length === 0 ? (
                  <EmptyState
                    icon={t("icon_devices", "devices")}
                    title={t("no_blueprints_found", "No {Blueprints} Found")}
                    className="py-12"
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                    {drawerLocalSets.map((set: any) => renderVaultCard(set))}
                  </div>
                )}
              </div>
            </SidePanel>
          </div>
        );
      })()}

      {activeTab === "NETWORK" && (() => {
        const sortedCloud = [...filteredCloudBlueprints].sort(
          (a, b) =>
            new Date(b.bp?.created_at || 0).getTime() -
            new Date(a.bp?.created_at || 0).getTime()
        );
        const inVaultCloud = sortedCloud.filter((item) => item.inVault);
        const notInVaultCloud = sortedCloud.filter((item) => !item.inVault);

        const renderCloudBlueprintCard = ({ bp, inVault }: { bp: any; inVault: boolean }) => {
          const bpModCount = bp.artifacts
            ? countBlueprintArtifacts(bp.artifacts, activeGameSchema)
            : 0;
          return (
            <UniversalCard
              key={bp.code}
              layout="vertical"
              isActive={inVault}
              icon={
                inVault
                  ? t("icon_cloud_done", "cloud_done")
                  : t("icon_cloud_download", "cloud_download")
              }
              customIcon={
                <DynamicBlueprintPreviewBanner
                  data={bp}
                  countOverride={bpModCount}
                  heightClass="h-full"
                />
              }
              title={bp.name}
              subtitle={bp.code}
              onClick={() => setSelectedUplinkBlueprint(bp)}
              onContextMenu={(e) => {
                const items: SanctuaryContextMenuItem[] = [
                  {
                    id: "inspect",
                    label: t("blueprint_inspector", "Blueprint Mods"),
                    icon: t("icon_extension", "extension"),
                    badge: bpModCount > 0 ? String(bpModCount) : undefined,
                    onClick: () => setSelectedUplinkBlueprint(bp),
                  },
                ];
                if (!inVault) {
                  items.unshift({
                    id: "sync",
                    label: t("action_sync", "Sync {Blueprint}"),
                    icon: t("icon_download", "download"),
                    variant: "success",
                    onClick: () => {
                      if (setSyncCode) setSyncCode(bp.code);
                      if (syncBlueprintByCode) {
                        setIsSyncing(true);
                        syncBlueprintByCode(bp.code).finally(() => setIsSyncing(false));
                      }
                    },
                  });
                }
                items.push({
                  id: "copy_code",
                  label: `${t("btn_copy", "Copy")} ${bp.code}`,
                  icon: t("icon_content_copy", "content_copy"),
                  dividerBefore: true,
                  onClick: () => {
                    navigator.clipboard.writeText(bp.code).catch(() => { });
                    setCopiedCode(bp.code);
                    setTimeout(() => setCopiedCode(null), 2000);
                  },
                });
                openSanctuaryContextMenu(e, {
                  title: bp.name,
                  subtitle: bp.code,
                  statusLabel: inVault
                    ? t("status_in_vault", "In {Vault}")
                    : t("status_not_in_vault", "Not In {Vault}"),
                  statusColorClass: inVault ? "text-[var(--success)]" : "text-[var(--accent)]",
                  icon: inVault
                    ? t("icon_cloud_done", "cloud_done")
                    : t("icon_cloud_download", "cloud_download"),
                  iconColorClass: inVault ? "text-[var(--success)]" : "text-[var(--accent)]",
                  items,
                });
              }}
              imageOverlay={
                <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                  <div className={VAULT_CHIP_CLASS}>
                    <span
                      className={`material-symbols-outlined !text-[12px] ${inVault ? "text-[var(--success)]" : "text-[var(--accent)]"
                        }`}
                    >
                      {inVault
                        ? t("icon_verified_user", "verified_user")
                        : t("icon_cloud", "cloud")}
                    </span>
                    <span>
                      {inVault
                        ? t("status_in_vault", "In {Vault}")
                        : t("status_not_in_vault", "Not In {Vault}")}
                    </span>
                  </div>
                </div>
              }
              actions={
                !inVault ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (setSyncCode) setSyncCode(bp.code);
                      if (syncBlueprintByCode) {
                        setIsSyncing(true);
                        syncBlueprintByCode(bp.code).finally(() => setIsSyncing(false));
                      }
                    }}
                    className="w-6 h-6 rounded-lg glass-surface text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:text-[var(--accent)] flex items-center justify-center transition-all relative cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_download", "download")}
                    </span>
                    <HoverTooltip title={t("action_sync", "Sync {Blueprint}")} />
                  </button>
                ) : undefined
              }
              badges={
                <>
                  {bpModCount > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedUplinkBlueprint(bp);
                      }}
                      className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:text-[var(--accent)] transition-colors cursor-pointer`}
                    >
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_extension", "extension")}
                      </span>
                      <span>
                        {bpModCount} {t("artifacts_linked", "{Mods} Linked")}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigator.clipboard.writeText(bp.code).catch(() => { });
                      setCopiedCode(bp.code);
                      setTimeout(() => setCopiedCode(null), 2000);
                    }}
                    className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-colors cursor-pointer`}
                  >
                    <span
                      className={`material-symbols-outlined !text-[12px] ${copiedCode === bp.code
                          ? "text-[var(--success)]"
                          : "text-[var(--subtext)]"
                        }`}
                    >
                      {copiedCode === bp.code
                        ? t("icon_check", "check")
                        : t("icon_content_copy", "content_copy")}
                    </span>
                    <span
                      className={
                        copiedCode === bp.code
                          ? "text-[var(--success)]"
                          : "text-[var(--subtext)]"
                      }
                    >
                      {copiedCode === bp.code ? t("copied", "Copied") : bp.code}
                    </span>
                  </button>
                </>
              }
              footer={
                <div className="flex gap-2 items-center justify-between w-full">
                  <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_event", "event")}
                    </span>
                    {new Date(bp.created_at).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!inVault) {
                        if (setSyncCode) setSyncCode(bp.code);
                        if (syncBlueprintByCode) {
                          setIsSyncing(true);
                          syncBlueprintByCode(bp.code).finally(() => setIsSyncing(false));
                        }
                      } else {
                        setSelectedUplinkBlueprint(bp);
                      }
                    }}
                    className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto cursor-pointer"
                  >
                    <span>
                      {!inVault
                        ? t("action_sync", "Sync {Blueprint}")
                        : t("inspect", "Inspect")}
                    </span>
                    <span className="material-symbols-outlined !text-[13px] leading-none">
                      {t("icon_arrow_forward", "arrow_forward")}
                    </span>
                  </button>
                </div>
              }
            />
          );
        };

        const renderCloudSection = ({
          sectionKey,
          title,
          subtitle,
          icon,
          iconColorClass,
          accentVar,
          badgeIcon,
          anchorTitle,
          anchorDescription,
          items,
        }: {
          sectionKey: "in_vault" | "not_in_vault";
          title: string;
          subtitle: string;
          icon: string;
          iconColorClass: string;
          accentVar: string;
          badgeIcon: string;
          anchorTitle: string;
          anchorDescription: string;
          items: Array<{ bp: any; inVault: boolean }>;
        }) => {
          const visibleItems = items.slice(0, 7);
          return (
            <section className="flex flex-col gap-5 w-full">
              <CommandScreenSectionHeading
                title={title}
                subtitle={subtitle}
                icon={icon}
                iconColorClass={iconColorClass}
                breadcrumb={`${items.length}`}
                className="!mb-0"
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  isAlertCard={true}
                  tintedBorder={true}
                  accentVar={accentVar}
                  iconColorClass={iconColorClass}
                  icon={icon}
                  badgeIcon={badgeIcon}
                  badgeLabel={`${items.length} • ${title}`}
                  overline={title}
                  title={anchorTitle}
                  description={anchorDescription}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={t("view_all", "View All")}
                  onAction={() => {
                    setCloudDrawerSearch("");
                    setCloudShowAllSection(sectionKey);
                  }}
                />
                {visibleItems.map(renderCloudBlueprintCard)}
              </div>
            </section>
          );
        };

        const activeDrawerItems =
          cloudShowAllSection === "not_in_vault"
            ? notInVaultCloud
            : cloudShowAllSection === "in_vault"
              ? inVaultCloud
              : [];
        const drawerQuery = cloudDrawerSearch.trim().toLowerCase();
        const filteredDrawerItems = drawerQuery
          ? activeDrawerItems.filter(({ bp }) => {
              const name = String(bp?.name || "").toLowerCase();
              const code = String(bp?.code || "").toLowerCase();
              return name.includes(drawerQuery) || code.includes(drawerQuery);
            })
          : activeDrawerItems;

        return (
          <div className="flex flex-col w-full animate-in fade-in slide-in-from-bottom-4 duration-500 pb-32">
            {myCloudBlueprints.length === 0 ? (
              <EmptyState
                icon={t("icon_cloud_off", "cloud_off")}
                title={t("no_cloud_blueprints", "No Cloud {Blueprints}")}
                className="py-16"
              />
            ) : (
              <CommandScreenLayout>
                <CommandScreenBody>
                  <CommandScreenMain>
                    <div className="flex flex-col gap-10 w-full">
                      {renderCloudSection({
                        sectionKey: "not_in_vault",
                        title: t("status_not_in_vault", "Not In {Vault}"),
                        subtitle: t(
                          "cloud_bp_not_in_vault_sub",
                          "Cloud {blueprints} ready to sync into your local {Vault}"
                        ),
                        icon: t("icon_cloud_download", "cloud_download"),
                        iconColorClass: "text-[var(--accent)]",
                        accentVar: "var(--accent)",
                        badgeIcon: t("icon_cloud", "cloud"),
                        anchorTitle: t(
                          "cloud_bp_not_in_vault_anchor_title",
                          "Cloud Uplinks Ready"
                        ),
                        anchorDescription: t(
                          "cloud_bp_not_in_vault_anchor_desc",
                          "Browse and sync cloud {blueprints} that have not been pulled into your local {Vault} yet."
                        ),
                        items: notInVaultCloud,
                      })}

                      {cloudFilterTab === "all" &&
                        renderCloudSection({
                          sectionKey: "in_vault",
                          title: t("status_in_vault", "In {Vault}"),
                          subtitle: t(
                            "cloud_bp_in_vault_sub",
                            "Cloud {blueprints} already synced and linked with your local {Vault}"
                          ),
                          icon: t("icon_cloud_done", "cloud_done"),
                          iconColorClass: "text-[var(--success)]",
                          accentVar: "var(--success)",
                          badgeIcon: t("icon_verified_user", "verified_user"),
                          anchorTitle: t(
                            "cloud_bp_in_vault_anchor_title",
                            "Synced in {Vault}"
                          ),
                          anchorDescription: t(
                            "cloud_bp_in_vault_anchor_desc",
                            "Inspect linked {mods}, copy uplink codes, or review cloud {blueprints} currently synced in {Vault}."
                          ),
                          items: inVaultCloud,
                        })}
                    </div>
                  </CommandScreenMain>
                </CommandScreenBody>
              </CommandScreenLayout>
            )}

            <SidePanel
              isOpen={cloudShowAllSection !== null}
              onClose={() => {
                setCloudShowAllSection(null);
                setCloudDrawerSearch("");
              }}
              title={
                cloudShowAllSection === "not_in_vault"
                  ? t("status_not_in_vault", "Not In {Vault}")
                  : t("status_in_vault", "In {Vault}")
              }
              subtitle={`${activeDrawerItems.length} ${t("my_cloud_blueprints", "My Cloud {Blueprints}")}`}
              icon={
                cloudShowAllSection === "not_in_vault"
                  ? t("icon_cloud_download", "cloud_download")
                  : t("icon_cloud_done", "cloud_done")
              }
              iconColorClass={
                cloudShowAllSection === "not_in_vault"
                  ? "text-[var(--accent)]"
                  : "text-[var(--success)]"
              }
              widthClass="w-[90vw] md:w-[780px]"
            >
              <div className="flex flex-col gap-4 mt-2 pb-8 w-full">
                <SidePanelHeroCard
                  icon={
                    cloudShowAllSection === "not_in_vault"
                      ? t("icon_cloud_download", "cloud_download")
                      : t("icon_cloud_done", "cloud_done")
                  }
                  overline={t("my_cloud_blueprints", "My Cloud {Blueprints}")}
                  title={
                    cloudShowAllSection === "not_in_vault"
                      ? t("status_not_in_vault", "Not In {Vault}")
                      : t("status_in_vault", "In {Vault}")
                  }
                  description={
                    cloudShowAllSection === "not_in_vault"
                      ? t(
                          "cloud_bp_not_in_vault_anchor_desc",
                          "Browse and sync cloud {blueprints} that have not been pulled into your local {Vault} yet."
                        )
                      : t(
                          "cloud_bp_in_vault_anchor_desc",
                          "Inspect linked {mods}, copy uplink codes, or review cloud {blueprints} currently synced in {Vault}."
                        )
                  }
                  badge={`${activeDrawerItems.length}`}
                  variant={cloudShowAllSection === "not_in_vault" ? "accent" : "success"}
                />

                <ActionPill
                  searchQuery={cloudDrawerSearch}
                  setSearchQuery={setCloudDrawerSearch}
                  searchPlaceholder={t("nav_search", "Search...") as string}
                  className="shrink-0 w-full"
                />

                {filteredDrawerItems.length === 0 ? (
                  <EmptyState
                    icon={
                      cloudShowAllSection === "not_in_vault"
                        ? t("icon_cloud_done", "cloud_done")
                        : t("icon_cloud_off", "cloud_off")
                    }
                    title={t("no_cloud_blueprints", "No Cloud {Blueprints}")}
                    className="py-12"
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                    {filteredDrawerItems.map(renderCloudBlueprintCard)}
                  </div>
                )}
              </div>
            </SidePanel>
          </div>
        );
      })()}

      {isMatrixOpen && (
        <Suspense fallback={null}>
          <BlueprintMatrix
            isOpen={isMatrixOpen}
            onClose={() => setIsMatrixOpen(false)}
            playSet={matrixPlaySet}
            modList={modList}
            onUpdatePlaySet={(updatedSet: any) => {
              setMatrixPlaySet(updatedSet);
              const updatedSets = playSets.map((s: any) =>
                s.name === updatedSet.name ? updatedSet : s
              );
              setPlaySets(updatedSets);
            }}
            onUpload={async (
              isPublic: boolean,
              isLocked: boolean,
              allowedMods: any[],
              isMarketListed: boolean
            ) => {
              if (uploadBlueprintToCloud && matrixPlaySet) {
                return await uploadBlueprintToCloud(
                  matrixPlaySet.name,
                  isPublic,
                  isLocked,
                  allowedMods,
                  isMarketListed
                );
              }
              return undefined;
            }}
          />
        </Suspense>
      )}

      {quickBuilderSetName !== null && (
        <Suspense fallback={null}>
          <BlueprintQuickBuilderSidePanel
            isOpen={quickBuilderSetName !== null}
            onClose={() => setQuickBuilderSetName(null)}
            targetBlueprintName={quickBuilderSetName}
            onSelectBlueprintName={(name) => setQuickBuilderSetName(name)}
            playSets={playSets}
            setPlaySets={setPlaySets}
            activeSetName={activeSetName}
            equipPlaySet={equipPlaySet}
            modList={modList}
          />
        </Suspense>
      )}

      {isArchitectOpen && playSets[activePlaySetIndex] && (() => {
        const currentArchSet = playSets[activePlaySetIndex];
        return (
          <Suspense fallback={null}>
            <BlueprintArchitect
              isOpen={isArchitectOpen}
              onClose={() => setIsArchitectOpen(false)}
              playSet={currentArchSet}
              modList={modList}
              toggleInActiveSet={toggleInActiveSet}
              allow_write={true}
              vaultPath={vaultPath}
              onRefreshMods={onRefreshMods}
              renamePlaySet={renamePlaySet}
              isDeployed={activeSetName === currentArchSet.name}
              onEquip={
                equipPlaySet
                  ? () => equipPlaySet(currentArchSet.name)
                  : undefined
              }
              onOpenQuickBuilder={() => {
                setIsArchitectOpen(false);
                setQuickBuilderSetName(currentArchSet.name);
              }}
              isPinned={pinnedBlueprints.includes(currentArchSet.name)}
              onTogglePin={() => togglePin(currentArchSet.name)}
              onStageRigQueue={() => handleStageSetToRigQueue(currentArchSet)}
              onOpenUplink={() => {
                setIsArchitectOpen(false);
                handleOpenMatrix(currentArchSet.name);
              }}
              onExport={
                exportPlaySet
                  ? () => exportPlaySet(currentArchSet.name)
                  : undefined
              }
              onDelete={
                deletePlaySet
                  ? () => {
                      deletePlaySet(currentArchSet.name);
                      setIsArchitectOpen(false);
                    }
                  : undefined
              }
            />
          </Suspense>
        );
      })()}

      {drawerReadinessBp !== null && (
        <Suspense fallback={null}>
          <BlueprintPatchReadinessSidePanel
            isOpen={drawerReadinessBp !== null}
            onClose={() => setDrawerReadinessBp(null)}
            initialBlueprintName={drawerReadinessBp || undefined}
            readiness={patchReadiness}
            onOpenFullTool={() => {
              const target = drawerReadinessBp;
              setDrawerReadinessBp(null);
              setPendingReadinessInspect({
                bpName: target,
                bucket: null,
                subFilter: null,
              });
              switchTab("READINESS");
            }}
            onNavigateView={setView}
          />
        </Suspense>
      )}

      {(() => {
        if (!selectedUplinkBlueprint) return null;
        const filteredArtifacts = filteredUplinkArtifacts;

        return (
          <SidePanel
            isOpen={!!selectedUplinkBlueprint}
            onClose={() => {
              setSelectedUplinkBlueprint(null);
              setUplinkArtifactSearch("");
              setUplinkArtifactsLimit(100);
            }}
            title={selectedUplinkBlueprint?.name || t("blueprint_inspector", "Blueprint Mods")}
            subtitle={selectedUplinkBlueprint?.code || t("sidebar_uplink", "Uplink Code")}
            icon={t("icon_extension", "extension")}
            iconColorClass="text-[var(--accent)]"
            widthClass="w-[90vw] md:w-[760px]"
          >
            <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
              <SidePanelHeroCard
                icon={t("icon_extension", "extension")}
                overline={selectedUplinkBlueprint?.code || t("sidebar_uplink", "Uplink Code")}
                title={
                  selectedUplinkBlueprint?.name || t("blueprint_inspector", "Blueprint Mods")
                }
                description={t("artifacts_linked", "{Mods} Linked")}
                badge={`${groupedUplinkFamilies.length} ${t("term_mods", "Items")}`}
                badgeIcon={t("icon_extension", "extension")}
                variant="accent"
              >
                <div className="grid grid-cols-2 gap-3 mt-1">
                  <StatBox
                    label={t("artifacts_linked", "{Mods} Linked")}
                    value={groupedUplinkFamilies.length}
                    icon={t("icon_extension", "extension")}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <StatBox
                    label={t("sidebar_uplink", "Uplink Code")}
                    value={selectedUplinkBlueprint?.code || "—"}
                    icon={t("icon_qr_code_2", "qr_code_2")}
                    iconColorClass="text-[var(--success)]"
                  />
                </div>
              </SidePanelHeroCard>

              <ActionPill
                searchQuery={uplinkArtifactSearch}
                setSearchQuery={setUplinkArtifactSearch}
                searchPlaceholder={t("playsets_search_ph", "Search artifacts...")}
                className="shrink-0 w-full"
              />

              <UniversalGroup
                title={`${t("artifacts_linked", "{Mods} Linked")} (${filteredArtifacts.length})`}
                icon={t("icon_extension", "extension")}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full">
                  {filteredArtifacts.slice(0, uplinkArtifactsLimit).map((m: any, idx: number) => (
                    <BlueprintInspectorModCard
                      key={`${m._groupKey || m.name || idx}-${idx}`}
                      mod={m}
                      activeGameSchema={activeGameSchema}
                      t={t}
                      showLoadOrderChip={true}
                    />
                  ))}

                  {filteredArtifacts.length > uplinkArtifactsLimit && (
                    <div className="col-span-full w-full flex justify-center mt-2">
                      <ActionButton
                        variant="glass"
                        icon={t("icon_expand_more", "expand_more")}
                        label={`${t("load_more", "Load More")} (${filteredArtifacts.length - uplinkArtifactsLimit
                          })`}
                        onClick={() => setUplinkArtifactsLimit((prev) => prev + 100)}
                      />
                    </div>
                  )}
                </div>
              </UniversalGroup>
            </div>
          </SidePanel>
        );
      })()}
    </div>
  );
}
