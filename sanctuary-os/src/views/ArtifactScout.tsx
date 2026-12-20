import { useState, useEffect, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ViewHeader,
  HoverTabDrawer,
  VerticalTabButton,
  DashboardStatTile,
  ActionPill,
} from "../shared";
import {
  getExtensionRegex,
  formatDisplayName,
  getFileLabel,
} from "../shared";
import { useLexicon } from "../LexiconContext";
import { usePlaySetLogic, compileLoadOrder, LoadOrderRule } from "../hooks/usePlaySetLogic";
import { reconcileRulesWithManualMove } from "../hooks/playset/loadOrderCompiler";
import { useStore } from "../store";
import { useShallow } from "zustand/react/shallow";
import { useVirtualWindow } from "../hooks/useVirtualWindow";
import {
  parseConflictPairNames,
  precomputeBlueprintConflicts,
  readPersistedBlueprintRadarSnapshot,
} from "../hooks/playset/conflictPrecomputer";
import { StatTileCarousel } from "../hub-components/SharedCommandScreenLayout";

import { ScoutCommandAndConflictTabs } from "../components/scout/ScoutCommandAndConflictTabs";
import { ScoutOverridesAndLoadOrderTabs } from "../components/scout/ScoutOverridesAndLoadOrderTabs";
import { ScoutSidePanels } from "../components/scout/ScoutSidePanels";
import { isDesktop } from "../utils/envUtils";

export const ArtifactScout = () => {
    const [isSidePanelOpen, setIsSidePanelOpen] = useState(false);
    const [isLoadOrderPanelOpen, setIsLoadOrderPanelOpen] = useState(false);
    const [selectedLoadOrderMod, setSelectedLoadOrderMod] = useState<string>("");
    const { t } = useLexicon();
    const {
        applyConflictOverride,
        setModPriorityTier,
        addLoadOrderRule,
        removeLoadOrderRule,
        flipLoadOrderRule,
        moveModInLoadOrder,
        toggleManualLoadOrderLock,
        autoSortBlueprintLoadOrder,
        equipPlaySet,
    } = usePlaySetLogic();
    const [loading, setLoading] = useState(false);
    const [scanProgress, setScanProgress] = useState<{
        phase: string;
        processed: number;
        total: number;
        currentFile: string;
    }>({ phase: "discovering", processed: 0, total: 0, currentFile: "" });
    const [error, setError] = useState<string | null>(null);
    const [showUndoPanel, setShowUndoPanel] = useState(false);

    const {
        playSets,
        setPlaySets,
        activePlaySetIndex,
        activeGameSchema,
        setActiveGameSchema,
        modList,
        setStatus,
        showImages,
    } = useStore(
        useShallow((s) => ({
            playSets: s.playSets,
            setPlaySets: s.setPlaySets,
            activePlaySetIndex: s.activePlaySetIndex,
            activeGameSchema: s.activeGameSchema,
            setActiveGameSchema: s.setActiveGameSchema,
            modList: s.modList,
            setStatus: s.setStatus,
            showImages: s.showImages,
        }))
    );
    const activePlaySetName =
        playSets && playSets.length > 0
            ? playSets[activePlaySetIndex]?.name || playSets[0]?.name || ""
            : "";
    const [scanScope, setScanScope] = useState(activePlaySetName);
    const prevActivePlaySetNameRef = useRef(activePlaySetName);

    useEffect(() => {
        if (!playSets || playSets.length === 0) return;
        const activeChanged = prevActivePlaySetNameRef.current !== activePlaySetName;
        prevActivePlaySetNameRef.current = activePlaySetName;
        if (!scanScope || activeChanged || !playSets.some((s: any) => s.name === scanScope)) {
            if (activePlaySetName) {
                setScanScope(activePlaySetName);
            }
        }
    }, [playSets, activePlaySetName, scanScope]);

    const ignoredPairs = useStore((state) => state.ignoredGlobal);
    const setIgnoredPairs = useStore((state) => state.setIgnoredGlobal);

    const initialCachedSnapshot = useMemo(() => {
        const initialBp = playSets?.find((s: any) => s.name === activePlaySetName) || playSets?.[0];
        return readPersistedBlueprintRadarSnapshot(activePlaySetName, ignoredPairs, initialBp?.mods);
    }, []);

    const [hasScanned, setHasScanned] = useState<boolean>(() => initialCachedSnapshot.hasSnapshot);
    const [stats, setStats] = useState<{ packages: number; totalClashes: number }>(() => ({
        packages: initialCachedSnapshot.packages,
        totalClashes: initialCachedSnapshot.totalClashes,
    }));
    const [fatalConflicts, setFatalConflicts] = useState<any[]>(() => initialCachedSnapshot.fatal);
    const [tuningConflicts, setTuningConflicts] = useState<any[]>(() => initialCachedSnapshot.tuning);
    const [cloneConflicts, setCloneConflicts] = useState<any[]>(() => initialCachedSnapshot.clone);
    const [softConflicts, setSoftConflicts] = useState<any[]>(() => initialCachedSnapshot.soft);

    const [activeTab, setActiveTab] = useState<string>(() => {
        try {
            const pending = sessionStorage.getItem("sanctuary_pending_scout_tab");
            if (pending) {
                sessionStorage.removeItem("sanctuary_pending_scout_tab");
                return pending;
            }
        } catch {}
        return "COMMAND";
    });

    useEffect(() => {
        const onNav = (e: Event) => {
            const tab = (e as CustomEvent)?.detail?.tab;
            if (tab) setActiveTab(String(tab));
        };
        window.addEventListener("sanctuary-navigate-scout", onNav);
        return () => window.removeEventListener("sanctuary-navigate-scout", onNav);
    }, []);
    const [loadOrderDiagnostics, setLoadOrderDiagnostics] = useState<any>(null);
    const [overrideTab, setOverrideTab] = useState<"ACTIVE" | "IGNORED" | "ALL">("ALL");
    const [conflictSearch, setConflictSearch] = useState("");
    const [overrideSearch, setOverrideSearch] = useState("");
    const [loadOrderSearch, setLoadOrderSearch] = useState("");
    const [blueprintSearch, setBlueprintSearch] = useState("");
    const [activeConflictSeverity, setActiveConflictSeverity] = useState<number | null>(null);
    // Load Order Rule Builder & Filter state
    const [ruleModA, setRuleModA] = useState<string>("");
    const [ruleModB, setRuleModB] = useState<string>("");
    const [ruleDirection, setRuleDirection] = useState<"after" | "before">("after");
    const [loadOrderSubFilter, setLoadOrderSubFilter] = useState<"ALL" | "TIER_1" | "TIER_2" | "TIER_3">("ALL");
    const [pendingTierFolder, setPendingTierFolder] = useState<string | null>(null);
    const [inspectorMode, setInspectorMode] = useState<"PRIORITY" | "RULE" | "REORDER">("PRIORITY");
    const [inspectorModSearch, setInspectorModSearch] = useState<string>("");
    const [visiblePickerMods, setVisiblePickerMods] = useState<number>(24);
    const [showModPickerInInspector, setShowModPickerInInspector] = useState<boolean>(false);
    const [collapsedTiers, setCollapsedTiers] = useState<Record<string, boolean>>({});
    const [draggedLoadMod, setDraggedLoadMod] = useState<string | null>(null);
    const [dragOverTier, setDragOverTier] = useState<string | null>(null);
    const [dragOverMod, setDragOverMod] = useState<string | null>(null);
    const [pointerDragGhost, setPointerDragGhost] = useState<{
        mod: string;
        label: string;
        x: number;
        y: number;
        targetTier: string;
        targetIdx: number;
    } | null>(null);
    const pointerDragCandidateRef = useRef<{
        startX: number;
        startY: number;
        mod: string;
        label: string;
        tierFolder: string;
        startIdx: number;
        targetTier: string;
        targetIdx: number;
        active: boolean;
    } | null>(null);
    const didPointerDragRef = useRef<boolean>(false);
    const [editingOrderMod, setEditingOrderMod] = useState<string | null>(null);
    const [editingOrderVal, setEditingOrderVal] = useState<string>("");

    useEffect(() => {
        setVisiblePickerMods(24);
    }, [inspectorModSearch, isLoadOrderPanelOpen]);

    const stripKnownModExt = (rawName: string) => {
        return String(rawName || "")
            .replace(getExtensionRegex(activeGameSchema), "")
            .trim();
    };

    const getAgnosticTierMeta = (tierFolder: string, tierIdx: number) => {
        if (!tierFolder || tierIdx <= 0) {
            return {
                roleLabel: t("lo_role_base", "Standard Load"),
                shortLabel: t("lo_role_base_short", "Standard"),
                roleDesc: t("lo_role_base_desc", "Loads first • Default tier"),
                icon: t("icon_layers", "layers"),
                isElevated: false,
            };
        }
        if (tierIdx === 1) {
            return {
                roleLabel: t("lo_role_tier1", "Late Load (Tier 1)"),
                shortLabel: t("lo_role_tier1_short", "Tier 1 Override"),
                roleDesc: t("lo_role_tier1_desc", "Overrides Standard {Mods}"),
                icon: t("icon_low_priority", "low_priority"),
                isElevated: true,
            };
        }
        if (tierIdx === 2) {
            return {
                roleLabel: t("lo_role_tier2", "High Priority (Tier 2)"),
                shortLabel: t("lo_role_tier2_short", "Tier 2 Override"),
                roleDesc: t("lo_role_tier2_desc", "Overrides Standard & Tier 1 {Mods}"),
                icon: t("icon_upgrade", "upgrade"),
                isElevated: true,
            };
        }
        return {
            roleLabel: t("lo_role_tier3", "Final Override (Always Wins)"),
            shortLabel: t("lo_role_tier3_short", "Tier 3 Override"),
            roleDesc: t("lo_role_tier3_desc", "Loads last • Wins all resource overlaps"),
            icon: t("icon_workspace_premium", "workspace_premium"),
            isElevated: true,
        };
    };

    const activeBlueprintObj = useMemo(() => {
        return playSets.find((s: any) => s.name === scanScope) || playSets[activePlaySetIndex] || playSets[0] || null;
    }, [playSets, scanScope, activePlaySetIndex]);

    const compiledOrder = useMemo(() => {
        if (!activeBlueprintObj) {
            return compileLoadOrder([], [], {}, [], activeGameSchema, []);
        }
        return compileLoadOrder(
            activeBlueprintObj.mods || [],
            activeBlueprintObj.loadRules || [],
            activeBlueprintObj.modTiers || {},
            activeBlueprintObj.loadOrder || [],
            activeGameSchema,
            modList,
            false,
            { lockManualOrder: Boolean(activeBlueprintObj.lockManualOrder) }
        );
    }, [activeBlueprintObj, activeGameSchema, modList]);

    const activeBlueprintRules: LoadOrderRule[] = activeBlueprintObj?.loadRules || [];

    useEffect(() => {
        if (!isDesktop() || activeTab !== "LOAD_ORDER" || compiledOrder.items.length === 0) {
            setLoadOrderDiagnostics(null);
            return;
        }
        let cancelled = false;
        const paths = compiledOrder.items
            .map((it) => it.rawMod || it.cleanName)
            .filter(Boolean);
        invoke("evaluate_blueprint_load_order_diagnostics", {
            paths,
            modsPath: useStore.getState().modsPath || "",
        })
            .then((res) => {
                if (!cancelled) setLoadOrderDiagnostics(res);
            })
            .catch(() => {
                if (!cancelled) setLoadOrderDiagnostics(null);
            });
        return () => {
            cancelled = true;
        };
    }, [activeTab, activeBlueprintObj?.name, compiledOrder.items, activeGameSchema]);
    const ruleLinkedSet = useMemo(() => {
        const set = new Set<string>();
        for (const r of activeBlueprintRules) {
            if (r.modA) set.add(r.modA.toLowerCase());
            if (r.modB) set.add(r.modB.toLowerCase());
        }
        return set;
    }, [activeBlueprintRules]);

    const elevatedModsCount = useMemo(
        () => compiledOrder.items.filter((it) => !!it.tierFolder).length,
        [compiledOrder.items]
    );
    const standaloneElevatedMods = useMemo(
        () => compiledOrder.items.filter((it) => !!it.tierFolder),
        [compiledOrder.items]
    );
    const customLoadOrderCount = elevatedModsCount;
    const activeScopeOverridesCount = activeBlueprintRules.length + ignoredPairs.length;

    const isSequentialStrategy = compiledOrder.strategy !== "folder_priority";

    const reorderModInTierSection = (
        targetCleanName: string,
        newZeroBasedIndexInTier: number,
        targetTierFolder: string
    ) => {
        if (!targetCleanName) return;
        const schemaTiers = activeGameSchema?.load_order?.priority_tiers || [];
        const knownFoldersLower = new Set(
            schemaTiers.map((pt: any) => (pt.folder || "").toLowerCase()).filter(Boolean)
        );
        const cleanTargetLow = (targetCleanName.split(/[\\/]/).pop() || targetCleanName).toLowerCase();

        setPlaySets((prevSets: any[]) => {
            const idx = prevSets.findIndex((p: any) => p.name.toLowerCase() === scanScope.toLowerCase());
            if (idx === -1) return prevSets;
            const updatedSets = [...prevSets];
            const currentSet = { ...updatedSets[idx] };
            const nextMods = [...(currentSet.mods || [])];
            const nextModTiers = { ...(currentSet.modTiers || {}) };

            let canonicalFile = targetCleanName.split(/[\\/]/).pop() || targetCleanName;
            for (let i = 0; i < nextMods.length; i++) {
                const strM = typeof nextMods[i] === "string" ? nextMods[i] : nextMods[i]?.name || nextMods[i]?.path || "";
                const fileM = strM.split(/[\\/]/).pop() || strM;
                if (fileM.toLowerCase() === cleanTargetLow) {
                    canonicalFile = fileM;
                    const segs = strM.replace(/\\/g, "/").split("/");
                    if (segs.length > 1 && knownFoldersLower.has(segs[0].toLowerCase())) {
                        segs.shift();
                    }
                    const baseRel = segs.join("/");
                    const nextPath = targetTierFolder ? `${targetTierFolder}/${baseRel}` : baseRel;
                    if (typeof nextMods[i] === "string") {
                        nextMods[i] = nextPath;
                    } else {
                        nextMods[i] = { ...nextMods[i], name: nextPath, path: nextPath };
                    }
                }
            }

            Object.keys(nextModTiers).forEach((k) => {
                if (k.toLowerCase() === cleanTargetLow) {
                    delete nextModTiers[k];
                }
            });
            if (targetTierFolder) {
                nextModTiers[canonicalFile] = targetTierFolder;
            }

            const compiled = compileLoadOrder(
                nextMods,
                currentSet.loadRules || [],
                nextModTiers,
                currentSet.loadOrder || [],
                activeGameSchema,
                [],
                false,
                { lockManualOrder: Boolean(currentSet.lockManualOrder) }
            );

            const folderLow = (targetTierFolder || "").toLowerCase();
            const tierList = compiled.items
                .filter((it) => (it.tierFolder || "").toLowerCase() === folderLow && it.cleanName.toLowerCase() !== cleanTargetLow)
                .map((it) => it.cleanName);

            const clampedIdx = Math.max(0, Math.min(tierList.length, newZeroBasedIndexInTier));
            tierList.splice(clampedIdx, 0, canonicalFile);

            let tierCursor = 0;
            const nextOrder: string[] = [];
            const seen = new Set<string>();
            for (const it of compiled.items) {
                const itFolderLow = (it.tierFolder || "").toLowerCase();
                if (itFolderLow === folderLow) {
                    if (tierCursor < tierList.length) {
                        const nextName = tierList[tierCursor++];
                        nextOrder.push(nextName);
                        seen.add(nextName.toLowerCase());
                    }
                } else if (it.cleanName.toLowerCase() !== cleanTargetLow) {
                    nextOrder.push(it.cleanName);
                    seen.add(it.cleanName.toLowerCase());
                }
            }
            while (tierCursor < tierList.length) {
                const rem = tierList[tierCursor++];
                if (!seen.has(rem.toLowerCase())) {
                    nextOrder.push(rem);
                    seen.add(rem.toLowerCase());
                }
            }

            currentSet.mods = nextMods;
            currentSet.modTiers = nextModTiers;
            currentSet.loadOrder = nextOrder;
            currentSet.loadRules = reconcileRulesWithManualMove(
                currentSet.loadRules || [],
                canonicalFile,
                nextOrder,
                activeGameSchema
            );
            updatedSets[idx] = currentSet;
            return updatedSets;
        });
    };

    const reorderModRef = useRef(reorderModInTierSection);
    reorderModRef.current = reorderModInTierSection;

    const buildPreviewTierList = <T extends { cleanName: string }>(baseTierMods: T[], folder: string): T[] => {
        if (!pointerDragGhost) return baseTierMods;
        const dragModLow = pointerDragGhost.mod.toLowerCase();
        const folderLow = (folder || "").toLowerCase();
        const targetFolderLow = (pointerDragGhost.targetTier || "").toLowerCase();
        const withoutDragged = baseTierMods.filter((it) => it.cleanName.toLowerCase() !== dragModLow);

        if (folderLow !== targetFolderLow) {
            return withoutDragged;
        }

        const draggedItem =
            baseTierMods.find((it) => it.cleanName.toLowerCase() === dragModLow) ||
            (compiledOrder.items.find((it) => it.cleanName.toLowerCase() === dragModLow) as unknown as T | undefined);
        if (!draggedItem) return baseTierMods;

        const nextList = [...withoutDragged];
        const clampedIdx = Math.max(0, Math.min(nextList.length, pointerDragGhost.targetIdx));
        nextList.splice(clampedIdx, 0, draggedItem);
        return nextList;
    };

    const beginPointerDragCandidate = (
        e: React.PointerEvent,
        modCleanName: string,
        modDisplayLabel: string,
        currentTierFolder: string,
        currentIdxInTier: number = 0
    ) => {
        if (e.button !== 0 || !modCleanName) return;
        const targetEl = e.target as HTMLElement | null;
        if (targetEl) {
            if (targetEl.closest("input, textarea, select, a, [data-no-drag]")) return;
            const btn = targetEl.closest("button");
            if (btn && !btn.hasAttribute("data-drag-handle")) return;
        }
        pointerDragCandidateRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            mod: modCleanName,
            label: modDisplayLabel,
            tierFolder: currentTierFolder,
            startIdx: currentIdxInTier,
            targetTier: currentTierFolder,
            targetIdx: currentIdxInTier,
            active: false,
        };
    };

    useEffect(() => {
        const handlePointerMove = (ev: PointerEvent) => {
            const cand = pointerDragCandidateRef.current;
            if (!cand) return;
            const dist = Math.hypot(ev.clientX - cand.startX, ev.clientY - cand.startY);
            if (!cand.active) {
                if (dist < 5) return;
                cand.active = true;
                didPointerDragRef.current = true;
                setDraggedLoadMod(cand.mod);
            }

            const hits = document.elementsFromPoint(ev.clientX, ev.clientY);
            let hoveredSlotEl: HTMLElement | null = null;
            let hoveredTierSectionEl: HTMLElement | null = null;

            for (const el of hits) {
                if (!hoveredSlotEl) {
                    const slotCard = (el as HTMLElement).closest?.("[data-lo-slot-idx]") as HTMLElement | null;
                    if (slotCard) {
                        hoveredSlotEl = slotCard;
                    }
                }
                if (!hoveredTierSectionEl) {
                    const tierSec = (el as HTMLElement).closest?.("[data-lo-tier-section]") as HTMLElement | null;
                    if (tierSec) {
                        hoveredTierSectionEl = tierSec;
                    }
                }
                if (hoveredSlotEl && hoveredTierSectionEl) break;
            }

            if (hoveredSlotEl) {
                const slotIdx = parseInt(hoveredSlotEl.getAttribute("data-lo-slot-idx") || "0", 10);
                const slotTier = hoveredSlotEl.getAttribute("data-lo-slot-tier") ?? cand.targetTier;
                if (!Number.isNaN(slotIdx)) {
                    cand.targetIdx = slotIdx;
                }
                cand.targetTier = slotTier;
                setDragOverTier(null);
            } else if (hoveredTierSectionEl) {
                const secId = hoveredTierSectionEl.getAttribute("data-lo-tier-section");
                const secFolder = hoveredTierSectionEl.getAttribute("data-lo-tier-folder") ?? "";
                const secCount = parseInt(hoveredTierSectionEl.getAttribute("data-lo-tier-count") || "0", 10);
                if (secFolder.toLowerCase() !== cand.targetTier.toLowerCase()) {
                    cand.targetTier = secFolder;
                    cand.targetIdx = Number.isNaN(secCount) ? 0 : secCount;
                }
                setDragOverTier(secId);
            } else {
                setDragOverTier(null);
            }

            setPointerDragGhost({
                mod: cand.mod,
                label: cand.label,
                x: ev.clientX,
                y: ev.clientY,
                targetTier: cand.targetTier,
                targetIdx: cand.targetIdx,
            });
        };

        const finishPointerDrag = () => {
            const cand = pointerDragCandidateRef.current;
            if (!cand) return;
            pointerDragCandidateRef.current = null;
            if (!cand.active) return;

            if (
                cand.targetTier.toLowerCase() !== cand.tierFolder.toLowerCase() ||
                cand.targetIdx !== cand.startIdx
            ) {
                reorderModRef.current(cand.mod, cand.targetIdx, cand.targetTier);
            }

            setDraggedLoadMod(null);
            setDragOverMod(null);
            setDragOverTier(null);
            setPointerDragGhost(null);
            window.setTimeout(() => {
                didPointerDragRef.current = false;
            }, 140);
        };

        window.addEventListener("pointermove", handlePointerMove, { passive: true });
        window.addEventListener("pointerup", finishPointerDrag, { passive: true });
        window.addEventListener("pointercancel", finishPointerDrag, { passive: true });
        return () => {
            window.removeEventListener("pointermove", handlePointerMove);
            window.removeEventListener("pointerup", finishPointerDrag);
            window.removeEventListener("pointercancel", finishPointerDrag);
        };
    }, []);

    const loadOrderIndexMap = useMemo(() => {
        const map = new Map<
            string,
            {
                index: number;
                tierFolder: string;
                tierLabel: string;
                tierPriority: number;
                shortTierLabel: string;
            }
        >();
        compiledOrder.items.forEach((it) => {
            const tierIdx = compiledOrder.priorityTiers.findIndex(
                (pt) => (pt.folder || "").toLowerCase() === (it.tierFolder || "").toLowerCase()
            );
            const tierMeta = getAgnosticTierMeta(it.tierFolder, tierIdx >= 0 ? tierIdx : 0);
            const entry = {
                index: it.index,
                tierFolder: it.tierFolder,
                tierLabel: it.tierLabel,
                tierPriority: it.tierPriority,
                shortTierLabel: tierMeta.shortLabel,
            };
            map.set(it.cleanName.toLowerCase(), entry);
            map.set(stripKnownModExt(it.cleanName).toLowerCase(), entry);
        });
        return map;
    }, [compiledOrder.items, compiledOrder.priorityTiers, t]);

    const vaultModLookupMap = useMemo(() => {
        const map = new Map<string, any>();
        if (!Array.isArray(modList)) return map;
        for (const m of modList) {
            const rawLeaf = String(m?.name || m?.path || "").split(/[\\/]/).pop() || "";
            if (!rawLeaf) continue;
            map.set(rawLeaf.toLowerCase(), m);
            map.set(stripKnownModExt(rawLeaf).toLowerCase(), m);
            const fmtName = stripKnownModExt(formatDisplayName(rawLeaf, undefined, activeGameSchema)).toLowerCase();
            if (fmtName) map.set(fmtName, m);
        }
        return map;
    }, [modList, activeGameSchema]);

    const resolveVaultMod = (rawName: string): any | null => {
        if (!rawName) return null;
        const leaf = stripPriorityPrefix(rawName).split(/[\\/]/).pop() || rawName;
        return (
            vaultModLookupMap.get(leaf.toLowerCase()) ||
            vaultModLookupMap.get(stripKnownModExt(leaf).toLowerCase()) ||
            vaultModLookupMap.get(stripKnownModExt(formatDisplayName(leaf, undefined, activeGameSchema)).toLowerCase()) ||
            null
        );
    };

    const openLoadOrderInspector = (
        modCleanName?: string,
        targetTierFolder?: string,
        mode?: "PRIORITY" | "RULE" | "REORDER"
    ) => {
        const clean = modCleanName || "";
        const resolvedMode = mode || (activeTab === "OVERRIDES" ? "RULE" : "PRIORITY");
        setInspectorMode(resolvedMode);
        setInspectorModSearch("");
        setSelectedLoadOrderMod(clean);
        setPendingTierFolder(targetTierFolder !== undefined ? targetTierFolder : null);
        setShowModPickerInInspector(!clean && resolvedMode === "PRIORITY");
        if (clean) {
            setRuleModA(clean);
        }
        setIsLoadOrderPanelOpen(true);
    };

    const updateSchemaLoadOrderEngine = async (patch: Partial<{ strategy: string; direction: string; manifest_file: string; prefix_format: string }>) => {
        if (!activeGameSchema) return;
        const nextLoadOrder = {
            ...(activeGameSchema.load_order || {}),
            ...patch,
        };
        const nextSchema = {
            ...activeGameSchema,
            load_order: nextLoadOrder,
        };
        setActiveGameSchema(nextSchema);
        try {
            await invoke("update_active_game_schema", { schema: nextSchema });
            setStatus(`${t("icon_check_circle", "check_circle")} ${t("schema_load_engine", "Load Order Engine")}: ${nextLoadOrder.strategy}`);
        } catch (e) {
            console.error("Failed to sync schema load order engine:", e);
        }
    };

    useEffect(() => {
        if (hasScanned && scanScope) {
            try {
                localStorage.setItem(`radar_stats_${scanScope}`, JSON.stringify({ fatal: fatalConflicts.length, tuning: tuningConflicts.length, clone: cloneConflicts.length, soft: softConflicts.length }));
            } catch (e) { }
        }
    }, [fatalConflicts, tuningConflicts, cloneConflicts, softConflicts, hasScanned, scanScope]);

    const [selectedForVault, setSelectedForVault] = useState<string[]>([]);
    const [, setResolvingScript] = useState<string | null>(null);
    const [confirmMassVault, setConfirmMassVault] = useState(false);
    const [isBulkMode, setIsBulkMode] = useState(false);
    const [activeConflictRes, setActiveConflictRes] = useState<any>(null);

    const hydrateCachedScope = (
        scopeName: string,
        currentIgnored: string[] = ignoredPairs
    ): boolean => {
        if (!scopeName) return false;
        const set = playSets.find((s: any) => s.name === scopeName);
        const snap = readPersistedBlueprintRadarSnapshot(scopeName, currentIgnored, set?.mods);
        if (!snap.hasSnapshot) return false;

        setFatalConflicts(snap.fatal);
        setTuningConflicts(snap.tuning);
        setCloneConflicts(snap.clone);
        setSoftConflicts(snap.soft);
        setStats({ packages: snap.packages, totalClashes: snap.totalClashes });
        setHasScanned(true);
        setError(null);
        return snap.hasSnapshot;
    };

    useEffect(() => {
        if (!isDesktop()) return;
        let unlistenFn: (() => void) | null = null;
        let pendingPayload: any = null;
        let rafHandle = 0;
        let lastFlushTs = 0;

        const flushProgress = () => {
            rafHandle = 0;
            if (!pendingPayload) return;
            const p = pendingPayload;
            pendingPayload = null;
            lastFlushTs = performance.now();
            setScanProgress({
                phase: String(p.phase || "analyzing"),
                processed: Number(p.processed || 0),
                total: Number(p.total || 0),
                currentFile: String(p.current_file || ""),
            });
        };

        listen<any>("radar-scan-progress", (event) => {
            const p = event?.payload;
            if (!p) return;
            pendingPayload = p;
            const now = performance.now();
            if (p.phase === "complete" || p.phase === "correlating" || now - lastFlushTs >= 90) {
                if (rafHandle === 0) {
                    rafHandle = window.requestAnimationFrame(flushProgress);
                }
            }
        })
            .then((fn) => {
                unlistenFn = fn;
            })
            .catch(() => {});
        return () => {
            if (rafHandle) window.cancelAnimationFrame(rafHandle);
            if (unlistenFn) unlistenFn();
        };
    }, []);

    const runRadar = async (
        targetScope?: string | any,
        opts?: { switchTab?: boolean; silentRevalidate?: boolean }
    ) => {
        const resolvedTarget = typeof targetScope === "string" ? targetScope : undefined;
        const shouldSwitchTab = opts?.switchTab !== false;
        const silentRevalidate = Boolean(opts?.silentRevalidate);
        if (!silentRevalidate) {
            setIsSidePanelOpen(false);
            setLoading(true);
            setScanProgress({ phase: "discovering", processed: 0, total: 0, currentFile: "" });
            setSelectedForVault([]);
            setResolvingScript(null);
            setConfirmMassVault(false);
        }
        setError(null);
        try {
            const scopeToUse = resolvedTarget || scanScope || (playSets.length > 0 ? playSets[0].name : "");
            const set = playSets.find((s: any) => s.name === scopeToUse);

            // Shares the exact in-flight scan promise if CommandCenter / Blueprints already started scanning this scope!
            const payload = await precomputeBlueprintConflicts(scopeToUse, set?.mods);
            if (payload) {
                const fatal = (payload.fatal || []).filter((c: any) => !ignoredPairs.includes(c.mod_pair));
                const tuning = (payload.tuning || []).filter((c: any) => !ignoredPairs.includes(c.mod_pair));
                const clone = (payload.clone || []).filter((c: any) => !ignoredPairs.includes(c.mod_pair));
                const soft = (payload.soft || []).filter((c: any) => !ignoredPairs.includes(c.mod_pair));
                const actionableClashes = fatal.length + tuning.length + clone.length;

                setStats({ packages: payload.packages || 0, totalClashes: actionableClashes });
                setFatalConflicts(fatal);
                setTuningConflicts(tuning);
                setCloneConflicts(clone);
                setSoftConflicts(soft);
            }
        } catch (err) {
            if (!silentRevalidate) {
                setError(String(err));
            }
        }
        setHasScanned(true);
        if (!silentRevalidate) {
            setLoading(false);
            if (shouldSwitchTab) {
                setActiveTab("CONFLICTS");
            }
        }
    };

    useEffect(() => {
        if (!scanScope) return;
        const set = playSets.find((s: any) => s.name === scanScope);
        const snap = readPersistedBlueprintRadarSnapshot(scanScope, ignoredPairs, set?.mods);
        if (snap.hasSnapshot) {
            setFatalConflicts(snap.fatal);
            setTuningConflicts(snap.tuning);
            setCloneConflicts(snap.clone);
            setSoftConflicts(snap.soft);
            setStats({ packages: snap.packages, totalClashes: snap.totalClashes });
            setHasScanned(true);
            setError(null);
            if (!snap.isFresh) {
                void runRadar(scanScope, { switchTab: false, silentRevalidate: true });
            }
        } else {
            void runRadar(scanScope, { switchTab: false });
        }
    }, [scanScope, ignoredPairs, activeBlueprintObj?.mods?.length]);

    useEffect(() => {
        const handleCacheUpdated = (e: any) => {
            const updatedScope = e?.detail?.scope;
            if (!updatedScope || updatedScope === scanScope) {
                hydrateCachedScope(scanScope, ignoredPairs);
            }
        };
        window.addEventListener("sanctuary-radar-cache-updated", handleCacheUpdated);
        return () => window.removeEventListener("sanctuary-radar-cache-updated", handleCacheUpdated);
    }, [scanScope, ignoredPairs]);

    const ignoreConflict = (modPair: string) => {
        const updated = Array.from(new Set([...ignoredPairs, modPair]));
        setIgnoredPairs(updated);
        localStorage.setItem("sanctuary_ignored_conflicts", JSON.stringify(updated));
        const nextFatal = fatalConflicts.filter((c) => c.mod_pair !== modPair);
        const nextTuning = tuningConflicts.filter((c) => c.mod_pair !== modPair);
        const nextClone = cloneConflicts.filter((c) => c.mod_pair !== modPair);
        const nextSoft = softConflicts.filter((c) => c.mod_pair !== modPair);
        setFatalConflicts(nextFatal);
        setTuningConflicts(nextTuning);
        setCloneConflicts(nextClone);
        setSoftConflicts(nextSoft);
        setStats((prev) => ({
            ...prev,
            totalClashes: nextFatal.length + nextTuning.length + nextClone.length,
        }));
        window.dispatchEvent(
            new CustomEvent("sanctuary-radar-cache-updated", {
                detail: { scope: scanScope },
            })
        );
    };

    const unignoreConflict = async (modPair: string) => {
        const updated = ignoredPairs.filter(p => p !== modPair);
        setIgnoredPairs(updated);
        if (updated.length === 0) {
            localStorage.removeItem("sanctuary_ignored_conflicts");
        } else {
            localStorage.setItem("sanctuary_ignored_conflicts", JSON.stringify(updated));
        }
        window.dispatchEvent(
            new CustomEvent("sanctuary-radar-cache-updated", {
                detail: { scope: scanScope },
            })
        );
    };

    const toggleTarget = (selectedMod: string, otherMod: string) => {
        setSelectedForVault((prev: string[]) => {
            let newSelected = [...prev];
            if (!newSelected.includes(selectedMod)) {
                newSelected = newSelected.filter(m => m !== otherMod);
                newSelected.push(selectedMod);
            } else {
                newSelected = newSelected.filter(m => m !== selectedMod);
            }
            return newSelected;
        });
        setConfirmMassVault(false);
    };

    const executeMassVault = async () => {
        if (selectedForVault.length === 0) return;
        setLoading(true);
        setConfirmMassVault(false);
        try {
            const playSetIndex = playSets.findIndex((p: any) => p.name.toLowerCase() === scanScope.toLowerCase());
            if (playSetIndex !== -1) {
                const updatedSets = [...playSets];
                const currentSet = updatedSets[playSetIndex];

                currentSet.mods = (currentSet.mods || []).filter((m: any) => {
                    const rawM = typeof m === "string" ? m : String(m?.name || m?.path || "");
                    const leafM = (rawM.split(/[\\/]/).pop() || rawM).toLowerCase();
                    return !selectedForVault.some((target: string) => {
                        const leafT = (String(target || "").split(/[\\/]/).pop() || target).toLowerCase();
                        return rawM.toLowerCase() === String(target || "").toLowerCase() || (leafT && leafM === leafT);
                    });
                });

                setPlaySets(updatedSets);

            }
            setSelectedForVault([]);
            setIsBulkMode(false);
            await runRadar();
        } catch (err) { useStore.getState().pushStatus(`Mass Yeet Error: ${err}`); setLoading(false); }
    };

    const batchVaultMods = async (rawTargets: string[]) => {
        const targets = Array.from(
            new Set((rawTargets || []).map((m) => String(m || "").trim()).filter(Boolean))
        );
        if (targets.length === 0) return;

        try {
            const normTargetSet = new Set(
                targets.map((m) => m.replace(/\\/g, "/").toLowerCase())
            );
            const stripTierNorm = (p: string) =>
                stripPriorityPrefix(p).replace(/\\/g, "/").toLowerCase();
            const strippedTargetSet = new Set(targets.map(stripTierNorm));

            const playSetIndex = playSets.findIndex(
                (p: any) => p.name.toLowerCase() === scanScope.toLowerCase()
            );
            if (playSetIndex !== -1) {
                const updatedSets = [...playSets];
                const currentSet = { ...updatedSets[playSetIndex] };
                const currentMods: any[] = Array.isArray(currentSet.mods) ? currentSet.mods : [];

                // Check which targets match by exact relative path so sibling duplicate copies in other folders are NEVER removed!
                const matchedExactTargets = new Set<string>();
                for (const m of currentMods) {
                    const rawM = typeof m === "string" ? m : String(m?.name || m?.path || "");
                    const normM = rawM.replace(/\\/g, "/").toLowerCase();
                    const strippedM = stripTierNorm(rawM);
                    if (normTargetSet.has(normM)) matchedExactTargets.add(normM);
                    if (strippedTargetSet.has(strippedM)) matchedExactTargets.add(strippedM);
                }

                const fallbackLeafTargets = new Set<string>();
                for (const tMod of targets) {
                    const normT = tMod.replace(/\\/g, "/").toLowerCase();
                    const strippedT = stripTierNorm(tMod);
                    if (!matchedExactTargets.has(normT) && !matchedExactTargets.has(strippedT)) {
                        const leaf = (strippedT.split("/").pop() || strippedT).trim();
                        if (leaf) fallbackLeafTargets.add(leaf);
                    }
                }

                currentSet.mods = currentMods.filter((m: any) => {
                    const rawM = typeof m === "string" ? m : String(m?.name || m?.path || "");
                    const normM = rawM.replace(/\\/g, "/").toLowerCase();
                    const strippedM = stripTierNorm(rawM);
                    if (normTargetSet.has(normM) || strippedTargetSet.has(strippedM)) {
                        return false;
                    }
                    if (fallbackLeafTargets.size > 0 && !strippedM.includes("/")) {
                        const leafM = strippedM.split("/").pop() || strippedM;
                        if (fallbackLeafTargets.has(leafM)) return false;
                    }
                    return true;
                });

                updatedSets[playSetIndex] = currentSet;
                setPlaySets(updatedSets);
                if (playSetIndex === activePlaySetIndex && typeof equipPlaySet === "function") {
                    equipPlaySet(currentSet.name);
                }
            }

            const matchesRemoved = (candidate: string) => {
                const normC = String(candidate || "").replace(/\\/g, "/").toLowerCase();
                return normTargetSet.has(normC) || strippedTargetSet.has(stripTierNorm(candidate));
            };

            try {
                const cachedRaw = localStorage.getItem(`sanctuary_radar_cache_${scanScope}`);
                if (cachedRaw) {
                    const parsed = JSON.parse(cachedRaw);
                    const pruneList = (arr: any[]) =>
                        Array.isArray(arr)
                            ? arr.filter(
                                  (c) => !matchesRemoved(c.modA) && !matchesRemoved(c.modB)
                              )
                            : [];
                    const nextPayload = {
                        ...parsed,
                        fatal: pruneList(parsed.fatal),
                        tuning: pruneList(parsed.tuning),
                        clone: pruneList(parsed.clone),
                        soft: pruneList(parsed.soft),
                    };
                    nextPayload.totalClashes =
                        nextPayload.fatal.length +
                        nextPayload.tuning.length +
                        nextPayload.clone.length;
                    localStorage.setItem(
                        `sanctuary_radar_cache_${scanScope}`,
                        JSON.stringify(nextPayload)
                    );
                    window.dispatchEvent(
                        new CustomEvent("sanctuary-radar-cache-updated", {
                            detail: { scope: scanScope, payload: nextPayload },
                        })
                    );
                }
            } catch {}

            const nextFatal = fatalConflicts.filter(
                (c) => !matchesRemoved(c.modA) && !matchesRemoved(c.modB)
            );
            const nextTuning = tuningConflicts.filter(
                (c) => !matchesRemoved(c.modA) && !matchesRemoved(c.modB)
            );
            const nextClone = cloneConflicts.filter(
                (c) => !matchesRemoved(c.modA) && !matchesRemoved(c.modB)
            );
            const nextSoft = softConflicts.filter(
                (c) => !matchesRemoved(c.modA) && !matchesRemoved(c.modB)
            );
            setFatalConflicts(nextFatal);
            setTuningConflicts(nextTuning);
            setCloneConflicts(nextClone);
            setSoftConflicts(nextSoft);
            setStats((prev: any) => ({
                ...prev,
                totalClashes: nextFatal.length + nextTuning.length + nextClone.length,
            }));
            setActiveConflictRes(null);
            useStore.getState().pushStatus(
                t(
                    "radar_batch_standby_toast",
                    "Moved {0} conflicting {mods} to {Vault} standby."
                ).replace("{0}", String(targets.length)),
                "success"
            );
        } catch (err) {
            useStore.getState().pushStatus(`Error: ${err}`);
        }
    };

    const vaultSingleScript = async (modName: string) => {
        if (!modName) return;
        await batchVaultMods([modName]);
    };

    const batchIgnoreConflicts = (modPairs: string[]) => {
        const toAdd = (modPairs || []).filter(Boolean);
        if (toAdd.length === 0) return;
        const addSet = new Set(toAdd);
        const updated = Array.from(new Set([...ignoredPairs, ...toAdd]));
        setIgnoredPairs(updated);
        localStorage.setItem("sanctuary_ignored_conflicts", JSON.stringify(updated));

        const nextFatal = fatalConflicts.filter((c) => !addSet.has(c.mod_pair));
        const nextTuning = tuningConflicts.filter((c) => !addSet.has(c.mod_pair));
        const nextClone = cloneConflicts.filter((c) => !addSet.has(c.mod_pair));
        const nextSoft = softConflicts.filter((c) => !addSet.has(c.mod_pair));
        setFatalConflicts(nextFatal);
        setTuningConflicts(nextTuning);
        setCloneConflicts(nextClone);
        setSoftConflicts(nextSoft);
        setStats((prev) => ({
            ...prev,
            totalClashes: nextFatal.length + nextTuning.length + nextClone.length,
        }));
        window.dispatchEvent(
            new CustomEvent("sanctuary-radar-cache-updated", {
                detail: { scope: scanScope },
            })
        );
    };

    const batchApplyOverrides = (
        entries: Array<{ winnerName: string; loserName: string; modPair: string }>
    ) => {
        if (!entries || entries.length === 0) return;
        try {
            const pairSet = new Set<string>();
            for (const entry of entries) {
                if (!entry.winnerName || !entry.modPair) continue;
                applyConflictOverride(
                    entry.winnerName,
                    entry.modPair,
                    scanScope,
                    undefined,
                    entry.loserName
                );
                pairSet.add(entry.modPair);
            }
            if (pairSet.size === 0) return;

            const updatedIgnored = Array.from(new Set([...ignoredPairs, ...Array.from(pairSet)]));
            setIgnoredPairs(updatedIgnored);
            localStorage.setItem("sanctuary_ignored_conflicts", JSON.stringify(updatedIgnored));

            const nextTuning = tuningConflicts.filter((c) => !pairSet.has(c.mod_pair));
            const nextSoft = softConflicts.filter((c) => !pairSet.has(c.mod_pair));
            setTuningConflicts(nextTuning);
            setSoftConflicts(nextSoft);
            setStats((prev: any) => ({
                ...prev,
                totalClashes:
                    fatalConflicts.length + nextTuning.length + cloneConflicts.length,
            }));
            setActiveConflictRes(null);
            window.dispatchEvent(
                new CustomEvent("sanctuary-radar-cache-updated", {
                    detail: { scope: scanScope },
                })
            );
            useStore.getState().pushStatus(
                t(
                    "radar_batch_overrides_toast",
                    "Applied Load Order priority rules across {0} overlaps."
                ).replace("{0}", String(pairSet.size)),
                "success"
            );
        } catch (err) {
            useStore.getState().pushStatus(`Error: ${err}`);
        }
    };

    const applyOverride = async (winnerName: string, modPair: string, targetTierFolder?: string, loserName?: string) => {
        try {
            if (activeConflictRes || winnerName) {
                applyConflictOverride(winnerName, modPair, scanScope, targetTierFolder, loserName);
            }

            const updatedIgnored = Array.from(new Set([...ignoredPairs, modPair]));
            setIgnoredPairs(updatedIgnored);
            localStorage.setItem("sanctuary_ignored_conflicts", JSON.stringify(updatedIgnored));

            const nextTuning = tuningConflicts.filter((c: any) => c.mod_pair !== modPair);
            const nextSoft = softConflicts.filter((c: any) => c.mod_pair !== modPair);
            setTuningConflicts(nextTuning);
            setSoftConflicts(nextSoft);
            setStats((prev: any) => ({
                ...prev,
                totalClashes: fatalConflicts.length + nextTuning.length + cloneConflicts.length,
            }));
            setActiveConflictRes(null);
            window.dispatchEvent(
                new CustomEvent("sanctuary-radar-cache-updated", {
                    detail: { scope: scanScope },
                })
            );
        } catch (err) { useStore.getState().pushStatus(`Error: ${err}`); }
    };

    const priorityFoldersSet = useMemo(() => {
        const tiers = activeGameSchema?.load_order?.priority_tiers || [];
        const folders = tiers.map((pt: any) => (pt.folder || "").toLowerCase()).filter(Boolean);
        return new Set<string>(folders);
    }, [activeGameSchema]);

    const stripPriorityPrefix = (rawPath: string) => {
        const segs = String(rawPath || "").replace(/\\/g, "/").split("/");
        if (segs.length > 1 && priorityFoldersSet.has(segs[0].toLowerCase())) {
            segs.shift();
        }
        return segs.join("/");
    };

    const hasPriorityPrefix = (rawPath: string) => {
        const segs = String(rawPath || "").replace(/\\/g, "/").split("/");
        return segs.length > 1 && priorityFoldersSet.has(segs[0].toLowerCase());
    };

    const totalOverridesCount = useMemo(() => {
        return playSets.reduce(
            (acc: number, bp: any) =>
                acc +
                (bp.mods
                    ? bp.mods.filter((m: any) =>
                          hasPriorityPrefix(typeof m === "string" ? m : m.name || m.path || "")
                      ).length
                    : 0),
            0
        );
    }, [playSets, priorityFoldersSet]);

    const undoOverride = async (winnerName: string) => {
        try {
            const playSetIndex = playSets.findIndex((p: any) => p.name.toLowerCase() === scanScope.toLowerCase());
            const cleanWinnerFile = stripPriorityPrefix(winnerName).split(/[\\/]/).pop() || winnerName;
            const cleanWinner = cleanWinnerFile.replace(getExtensionRegex(activeGameSchema), "").toLowerCase();

            if (playSetIndex !== -1) {
                const updatedSets = [...playSets];
                const currentSet = { ...updatedSets[playSetIndex] };
                currentSet.mods = currentSet.mods.map((m: any) => {
                    const strM = typeof m === 'string' ? m : (m.name || m.path || '');
                    const stripped = stripPriorityPrefix(strM);
                    const cleanM = stripped.replace(getExtensionRegex(activeGameSchema), "").toLowerCase();
                    if (hasPriorityPrefix(strM) && (cleanM === cleanWinner || cleanM.endsWith(`/${cleanWinner}`))) {
                        if (typeof m === 'string') return stripped;
                        return { ...m, name: stripped, path: stripPriorityPrefix(m.path || '') };
                    }
                    return m;
                });
                if (currentSet.modTiers) {
                    const nextTiers = { ...currentSet.modTiers };
                    delete nextTiers[cleanWinnerFile];
                    delete nextTiers[cleanWinnerFile.toLowerCase()];
                    currentSet.modTiers = nextTiers;
                }
                if (Array.isArray(currentSet.loadRules)) {
                    currentSet.loadRules = currentSet.loadRules.filter(
                        (r: LoadOrderRule) =>
                            r.modA.toLowerCase() !== cleanWinnerFile.toLowerCase() &&
                            r.modA.replace(getExtensionRegex(activeGameSchema), "").toLowerCase() !== cleanWinner
                    );
                }
                if (Array.isArray(currentSet.ignoredConflicts)) {
                    currentSet.ignoredConflicts = currentSet.ignoredConflicts.filter(
                        (pair: string) => !pair.toLowerCase().includes(cleanWinner)
                    );
                }
                updatedSets[playSetIndex] = currentSet;
                setPlaySets(updatedSets);

                window.dispatchEvent(new Event("storage"));
            }

            const updatedIgnored = ignoredPairs.filter(pair => !pair.toLowerCase().includes(cleanWinner));
            setIgnoredPairs(updatedIgnored);
            if (updatedIgnored.length > 0) {
                localStorage.setItem("sanctuary_ignored_conflicts", JSON.stringify(updatedIgnored));
            } else {
                localStorage.removeItem("sanctuary_ignored_conflicts");
            }

            await runRadar();
            setActiveConflictRes(null);
        } catch (err) { useStore.getState().pushStatus(`Undo Error: ${err}`); }
    };

    const clearAllOverrides = async () => {
        try {
            const playSetIndex = playSets.findIndex((p: any) => p.name.toLowerCase() === scanScope.toLowerCase());
            if (playSetIndex !== -1) {
                const updatedSets = [...playSets];
                const currentSet = { ...updatedSets[playSetIndex] };
                currentSet.mods = currentSet.mods.map((m: any) => {
                    if (typeof m === 'string') return stripPriorityPrefix(m);
                    return { ...m, name: stripPriorityPrefix(m.name || ''), path: stripPriorityPrefix(m.path || '') };
                });
                currentSet.modTiers = {};
                currentSet.loadRules = [];
                currentSet.ignoredConflicts = [];
                updatedSets[playSetIndex] = currentSet;
                setPlaySets(updatedSets);

                window.dispatchEvent(new Event("storage"));
            }
        } catch (err) { useStore.getState().pushStatus(`Undo Error: ${err}`); }
    };

    const searchFilter = (c: any, searchStr: string) => {
        if (!searchStr) return true;
        const term = searchStr.toLowerCase();
        const modA = (c.modA || '').toLowerCase();
        const modB = (c.modB || '').toLowerCase();
        const pair = (c.mod_pair || '').toLowerCase();
        return modA.includes(term) || modB.includes(term) || pair.includes(term);
    };

    const filteredFatal = useMemo(() => fatalConflicts.filter(c => searchFilter(c, conflictSearch)), [fatalConflicts, conflictSearch]);
    const filteredTuning = useMemo(() => tuningConflicts.filter(c => searchFilter(c, conflictSearch)), [tuningConflicts, conflictSearch]);
    const filteredClone = useMemo(() => cloneConflicts.filter(c => searchFilter(c, conflictSearch)), [cloneConflicts, conflictSearch]);
    const filteredSoft = useMemo(() => softConflicts.filter(c => searchFilter(c, conflictSearch)), [softConflicts, conflictSearch]);

    const overridesViewModel = useMemo(() => {
        if (activeTab !== "OVERRIDES") {
            return { allActiveOverrides: [] as any[], trueIgnoredPairs: [] as string[] };
        }
        const activeSetMods = activeBlueprintObj?.mods || [];
        const manualOverrides = activeSetMods
            .filter((m: any) => hasPriorityPrefix(typeof m === "string" ? m : (m.name || m.path || "")))
            .map((m: any) => typeof m === "string" ? m : (m.name || m.path || ""));

        const resolvedOverrides = ignoredPairs.map((pair: string) => {
            const [left, right] = parseConflictPairNames(pair);
            if (!right) return null;

            const leftClean = stripPriorityPrefix(left).toLowerCase();
            const rightClean = stripPriorityPrefix(right).toLowerCase();

            const leftIsWinner = manualOverrides.some((m: string) => {
                const p = stripPriorityPrefix(m).toLowerCase();
                return p === leftClean || p.endsWith(`/${leftClean}`) || p.endsWith(`\\${leftClean}`);
            });

            const rightIsWinner = manualOverrides.some((m: string) => {
                const p = stripPriorityPrefix(m).toLowerCase();
                return p === rightClean || p.endsWith(`/${rightClean}`) || p.endsWith(`\\${rightClean}`);
            });

            if (leftIsWinner || rightIsWinner) {
                return {
                    pair,
                    winnerPath: leftIsWinner ? left : right,
                    loserPath: leftIsWinner ? right : left,
                    isManual: false,
                };
            }
            return null;
        }).filter(Boolean) as any[];

        const ruleOverrides = activeBlueprintRules.map((r) => ({
            id: r.id,
            pair: `${r.modA} vs ${r.modB}`,
            winnerPath: r.type === "after" ? r.modA : r.modB,
            loserPath: r.type === "after" ? r.modB : r.modA,
            isRule: true,
            isManual: false,
        }));

        const dedupedResolvedOverrides = resolvedOverrides.filter((res) => {
            const wClean = (stripPriorityPrefix(res.winnerPath).split(/[\\/]/).pop() || res.winnerPath).toLowerCase();
            const lClean = (stripPriorityPrefix(res.loserPath).split(/[\\/]/).pop() || res.loserPath).toLowerCase();
            return !ruleOverrides.some((ro) => {
                const rw = (stripPriorityPrefix(ro.winnerPath).split(/[\\/]/).pop() || ro.winnerPath).toLowerCase();
                const rl = (stripPriorityPrefix(ro.loserPath).split(/[\\/]/).pop() || ro.loserPath).toLowerCase();
                return (rw === wClean && rl === lClean) || (rw === lClean && rl === wClean);
            });
        });

        const searchLow = overrideSearch.toLowerCase();
        const allActiveOverrides = [...ruleOverrides, ...dedupedResolvedOverrides].filter(
            (o) =>
                !overrideSearch ||
                o.winnerPath.toLowerCase().includes(searchLow) ||
                (o.loserPath && o.loserPath.toLowerCase().includes(searchLow))
        );
        const resolvedPairSet = new Set(resolvedOverrides.map((res) => res.pair));
        const trueIgnoredPairs = ignoredPairs
            .filter((pair: string) => !resolvedPairSet.has(pair))
            .filter((pair: string) => !overrideSearch || pair.toLowerCase().includes(searchLow));

        return { allActiveOverrides, trueIgnoredPairs };
    }, [activeTab, activeBlueprintObj, ignoredPairs, activeBlueprintRules, overrideSearch]);

    const hasExplicitRuleBetween = (cleanA: string, cleanB: string) => {
        const baseA = stripKnownModExt(cleanA);
        const baseB = stripKnownModExt(cleanB);
        return activeBlueprintRules.some((r) => {
            const ra = (r.modA || "").toLowerCase();
            const rb = (r.modB || "").toLowerCase();
            const rBaseA = stripKnownModExt(ra);
            const rBaseB = stripKnownModExt(rb);
            return (
                (ra === cleanA && rb === cleanB) ||
                (ra === cleanB && rb === cleanA) ||
                (rBaseA === baseA && rBaseB === baseB) ||
                (rBaseA === baseB && rBaseB === baseA)
            );
        });
    };

    const getConflictLoadOrderInfo = (c: any) => {
        if (!c) return undefined;
        const cleanA = stripPriorityPrefix(c.modA || "").split(/[\\/]/).pop()?.toLowerCase() || "";
        const cleanB = stripPriorityPrefix(c.modB || "").split(/[\\/]/).pop()?.toLowerCase() || "";
        const infoA = loadOrderIndexMap.get(cleanA) || loadOrderIndexMap.get(stripKnownModExt(cleanA));
        const infoB = loadOrderIndexMap.get(cleanB) || loadOrderIndexMap.get(stripKnownModExt(cleanB));
        let winner: "A" | "B" | null = null;
        if (infoA && infoB && infoA.index !== infoB.index) {
            const hasExplicitOrder =
                infoA.tierPriority !== infoB.tierPriority ||
                hasExplicitRuleBetween(cleanA, cleanB) ||
                (isSequentialStrategy && (activeBlueprintObj?.loadOrder || []).length > 0);
            if (hasExplicitOrder) {
                winner = infoA.index > infoB.index ? "A" : "B";
            }
        }
        return {
            elevatedTierA: infoA?.tierFolder ? infoA.shortTierLabel : undefined,
            elevatedTierB: infoB?.tierFolder ? infoB.shortTierLabel : undefined,
            tierLabelA: infoA?.tierLabel,
            tierLabelB: infoB?.tierLabel,
            winner,
        };
    };

    const modOverlapMap = useMemo(() => {
        const map = new Map<
            string,
            {
                winsCount: number;
                yieldsCount: number;
                highestSeverity: number;
                entries: Array<{
                    enemyRaw: string;
                    enemyClean: string;
                    enemyDisplay: string;
                    enemyIndex?: number;
                    enemyTierLabel?: string;
                    severity: number;
                    sharedAssets: number;
                    isWinning: boolean;
                    isOverridden: boolean;
                    conflict: any;
                }>;
            }
        >();

        const allClashes = [
            ...fatalConflicts.map((c) => ({ ...c, _sev: 4 })),
            ...tuningConflicts.map((c) => ({ ...c, _sev: 3 })),
            ...cloneConflicts.map((c) => ({ ...c, _sev: 2 })),
            ...softConflicts.map((c) => ({ ...c, _sev: 1 })),
        ];

        const ensureEntry = (key: string) => {
            let e = map.get(key);
            if (!e) {
                e = { winsCount: 0, yieldsCount: 0, highestSeverity: 0, entries: [] };
                map.set(key, e);
            }
            return e;
        };

        allClashes.forEach((c) => {
            const cleanA = (stripPriorityPrefix(c.modA || "").split(/[\\/]/).pop() || c.modA || "").toLowerCase();
            const cleanB = (stripPriorityPrefix(c.modB || "").split(/[\\/]/).pop() || c.modB || "").toLowerCase();
            if (!cleanA || !cleanB) return;

            const infoA = loadOrderIndexMap.get(cleanA) || loadOrderIndexMap.get(stripKnownModExt(cleanA));
            const infoB = loadOrderIndexMap.get(cleanB) || loadOrderIndexMap.get(stripKnownModExt(cleanB));
            const hasExplicitOrder =
                infoA !== undefined &&
                infoB !== undefined &&
                (infoA.tierPriority !== infoB.tierPriority ||
                    hasExplicitRuleBetween(cleanA, cleanB) ||
                    (isSequentialStrategy && (activeBlueprintObj?.loadOrder || []).length > 0));
            const aWins = hasExplicitOrder && infoA && infoB ? infoA.index > infoB.index : false;
            const bWins = hasExplicitOrder && infoA && infoB ? infoB.index > infoA.index : false;
            const sev = Number(c.severity_rank || c._sev || 3);
            const shared = Number(c.shared_assets || 1);

            const recA = ensureEntry(cleanA);
            if (sev > recA.highestSeverity) recA.highestSeverity = sev;
            if (aWins) recA.winsCount += 1;
            else if (bWins) recA.yieldsCount += 1;
            recA.entries.push({
                enemyRaw: c.modB,
                enemyClean: stripPriorityPrefix(c.modB || "").split(/[\\/]/).pop() || c.modB,
                enemyDisplay: stripKnownModExt(formatDisplayName(c.modB, undefined, activeGameSchema)),
                enemyIndex: infoB?.index,
                enemyTierLabel: infoB?.tierFolder ? infoB.shortTierLabel : undefined,
                severity: sev,
                sharedAssets: shared,
                isWinning: aWins,
                isOverridden: bWins,
                conflict: c,
            });

            const recB = ensureEntry(cleanB);
            if (sev > recB.highestSeverity) recB.highestSeverity = sev;
            if (bWins) recB.winsCount += 1;
            else if (aWins) recB.yieldsCount += 1;
            recB.entries.push({
                enemyRaw: c.modA,
                enemyClean: stripPriorityPrefix(c.modA || "").split(/[\\/]/).pop() || c.modA,
                enemyDisplay: stripKnownModExt(formatDisplayName(c.modA, undefined, activeGameSchema)),
                enemyIndex: infoA?.index,
                enemyTierLabel: infoA?.tierFolder ? infoA.shortTierLabel : undefined,
                severity: sev,
                sharedAssets: shared,
                isWinning: bWins,
                isOverridden: aWins,
                conflict: c,
            });
        });

        return map;
    }, [fatalConflicts, tuningConflicts, cloneConflicts, softConflicts, loadOrderIndexMap, activeGameSchema, activeBlueprintRules, isSequentialStrategy, activeBlueprintObj]);

    const filteredQueue = useMemo(() => {
        const q = loadOrderSearch ? loadOrderSearch.trim().toLowerCase() : "";
        return compiledOrder.items
            .filter((it) => {
                if (!q) return false;
                const keyLower = it.cleanName.toLowerCase();
                return (
                    keyLower.includes(q) ||
                    it.displayName.toLowerCase().includes(q) ||
                    (it.tierFolder && it.tierFolder.toLowerCase().includes(q))
                );
            })
            .map((it) => {
                const tierIdx = compiledOrder.priorityTiers.findIndex(
                    (pt) => (pt.folder || "").toLowerCase() === (it.tierFolder || "").toLowerCase()
                );
                return {
                    ...it,
                    cleanDisplayTitle: stripKnownModExt(it.displayName),
                    extLabel: getFileLabel(it.cleanName, activeGameSchema),
                    tierMeta: getAgnosticTierMeta(it.tierFolder, tierIdx >= 0 ? tierIdx : 0),
                    overlapInfo: modOverlapMap.get(it.cleanName.toLowerCase()),
                };
            });
    }, [compiledOrder.items, compiledOrder.priorityTiers, modOverlapMap, loadOrderSearch, activeGameSchema, t]);

    const queueVirtual = useVirtualWindow({ count: filteredQueue.length, estimateSize: 280, gap: 24, threshold: 60 });

    return (
        <>
            <div className="flex flex-col gap-0 pb-32 w-full relative z-10">
                <ViewHeader
                    title={t("radar_title", "Conflict Scanner")}
                    subtitle={t("radar_subtitle", "Load-order scans, duplicates, and override conflicts")}
                    icon={t("icon_crisis_alert", "crisis_alert")}
                    iconColorClass="text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)]"
                    breadcrumb={
                        activeTab !== "COMMAND"
                            ? activeTab === "LOAD_ORDER"
                                ? t("tab_load_order", "Load Order")
                                : t(`tab_${activeTab.toLowerCase()}`, activeTab)
                            : undefined
                    }
                    onTitleClick={() => setActiveTab("COMMAND")}
                >
                    {activeTab === "COMMAND" && (
                        <ActionPill
                            hideSearch={true}
                            searchQuery=""
                            setSearchQuery={() => {}}
                            actions={[
                                {
                                    id: "radar_engine_settings",
                                    icon: t("icon_tune", "tune"),
                                    label: t("radar_engine_title", "Radar & Load Order Engine"),
                                    onClick: () => setIsSidePanelOpen(true),
                                },
                            ]}
                        />
                    )}
                    {activeTab === "CONFLICTS" && (
                        <ActionPill
                            searchQuery={conflictSearch}
                            setSearchQuery={setConflictSearch}
                            searchPlaceholder={t("search_ph", "Search {mods}...") as string}
                            primaryPopover={{
                                icon: t("icon_tune", "tune"),
                                label: (activeConflictSeverity !== null
                                    ? `${t("filters", "Filters")} (1)`
                                    : t("filters", "Filters")) as string,
                                content: (
                                    <div className="flex flex-col w-[380px] p-4 max-w-[calc(100vw-40px)] text-left gap-2">
                                        <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-1 px-1 flex items-center gap-2">
                                            {t("severity", "Severity")}
                                            <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
                                        </div>
                                        <div className="grid grid-cols-1 gap-1">
                                            {[
                                                { id: null, label: `${t("all", "All")} (${compiledOrder.cycles.length + fatalConflicts.length + tuningConflicts.length + cloneConflicts.length + softConflicts.length})` },
                                                { id: 5, label: `${t("conflict_kind_cycle", "Load Rule Loop")} (${compiledOrder.cycles.length})` },
                                                { id: 4, label: `${t("radar_lane_incompatible", "Incompatible {Mods}")} (${fatalConflicts.length})` },
                                                { id: 3, label: `${t("radar_lane_load_overlaps", "Load Order Overlaps")} (${tuningConflicts.length})` },
                                                { id: 2, label: `${t("radar_lane_duplicates", "Duplicate & Extra Copies")} (${cloneConflicts.length})` },
                                                { id: 1, label: `${t("radar_lane_minor_safe", "Minor Shared Resources")} (${softConflicts.length})` },
                                            ].map((opt) => {
                                                const active = activeConflictSeverity === opt.id;
                                                return (
                                                    <button
                                                        key={String(opt.id)}
                                                        type="button"
                                                        onClick={() => setActiveConflictSeverity(opt.id)}
                                                        className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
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
                            }}
                            actions={[
                                {
                                    id: "rescan_blueprint",
                                    icon: t("icon_sync", "sync"),
                                    label: t("btn_sweep", "Scan {Blueprint}"),
                                    onClick: () => runRadar(scanScope, { switchTab: false }),
                                },
                                {
                                    id: "radar_engine_settings",
                                    icon: t("icon_settings", "settings"),
                                    label: t("radar_engine_title", "Radar & Load Order Engine"),
                                    onClick: () => setIsSidePanelOpen(true),
                                },
                            ]}
                        />
                    )}
                    {activeTab === "OVERRIDES" && (
                        <ActionPill
                            searchQuery={overrideSearch}
                            setSearchQuery={setOverrideSearch}
                            searchPlaceholder={t("search_ph", "Search {mods}...") as string}
                            primaryPopover={{
                                icon: t("icon_tune", "tune"),
                                label: (overrideTab !== "ALL"
                                    ? `${t("filters", "Filters")} (1)`
                                    : t("filters", "Filters")) as string,
                                content: (
                                    <div className="flex flex-col w-[320px] p-4 max-w-[calc(100vw-40px)] text-left gap-2">
                                        <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-1 px-1 flex items-center gap-2">
                                            {t("filter_status", "Filter Status")}
                                            <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
                                        </div>
                                        <div className="grid grid-cols-1 gap-1">
                                            {[
                                                { id: "ALL" as const, label: t("all", "All") },
                                                { id: "ACTIVE" as const, label: t("load_order_rules", "Load Order Rules") },
                                                { id: "IGNORED" as const, label: t("ignored_conflicts", "Ignored Conflicts") },
                                            ].map((opt) => {
                                                const active = overrideTab === opt.id;
                                                return (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        onClick={() => setOverrideTab(opt.id)}
                                                        className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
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
                            }}
                            actions={[
                                {
                                    id: "add_load_rule",
                                    icon: t("icon_add", "add"),
                                    label: t("lo_add_rule", "Add Load Rule"),
                                    onClick: () => openLoadOrderInspector(""),
                                    activeClassName: "text-[var(--accent)]",
                                },
                                {
                                    id: "radar_engine_settings",
                                    icon: t("icon_settings", "settings"),
                                    label: t("radar_engine_title", "Radar & Load Order Engine"),
                                    onClick: () => setIsSidePanelOpen(true),
                                },
                            ]}
                        />
                    )}
                    {activeTab === "LOAD_ORDER" && (
                        <ActionPill
                            searchQuery={loadOrderSearch}
                            setSearchQuery={setLoadOrderSearch}
                            searchPlaceholder={t("search_ph", "Search {mods}...") as string}
                            primaryPopover={{
                                icon: t("icon_tune", "tune"),
                                label: (loadOrderSubFilter !== "ALL"
                                    ? `${t("filters", "Filters")} (1)`
                                    : t("filters", "Filters")) as string,
                                content: (
                                    <div className="flex flex-col w-[340px] p-4 max-w-[calc(100vw-40px)] text-left gap-2">
                                        <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-1 px-1 flex items-center gap-2">
                                            {t("lo_priority_tier", "Priority Tier")}
                                            <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
                                        </div>
                                        <div className="grid grid-cols-1 gap-1">
                                            {[
                                                { id: "ALL" as const, label: `${t("all", "All")} (${standaloneElevatedMods.length})` },
                                                {
                                                    id: "TIER_1" as const,
                                                    label: `${t("lo_role_tier1", "Late Load (Tier 1)")} (${
                                                        standaloneElevatedMods.filter(
                                                            (it) =>
                                                                (it.tierFolder || "").toLowerCase() ===
                                                                (compiledOrder.priorityTiers[1]?.folder || "").toLowerCase()
                                                        ).length
                                                    })`,
                                                },
                                                {
                                                    id: "TIER_2" as const,
                                                    label: `${t("lo_role_tier2", "High Priority (Tier 2)")} (${
                                                        standaloneElevatedMods.filter(
                                                            (it) =>
                                                                (it.tierFolder || "").toLowerCase() ===
                                                                (compiledOrder.priorityTiers[2]?.folder || "").toLowerCase()
                                                        ).length
                                                    })`,
                                                },
                                                {
                                                    id: "TIER_3" as const,
                                                    label: `${t("lo_role_tier3", "Final Override (Always Wins)")} (${
                                                        standaloneElevatedMods.filter(
                                                            (it) =>
                                                                (it.tierFolder || "").toLowerCase() ===
                                                                (compiledOrder.priorityTiers[3]?.folder || "").toLowerCase()
                                                        ).length
                                                    })`,
                                                },
                                            ].map((opt) => {
                                                const active = loadOrderSubFilter === opt.id;
                                                return (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        onClick={() => setLoadOrderSubFilter(opt.id)}
                                                        className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${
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
                            }}
                            actions={[
                                {
                                    id: "select_mod_tier",
                                    icon: t("icon_add", "add"),
                                    label: t("lo_select_target_mod", "Select {Mod} to Configure"),
                                    onClick: () => openLoadOrderInspector(""),
                                    activeClassName: "text-[var(--accent)]",
                                },
                                {
                                    id: "lock_manual_order",
                                    icon: activeBlueprintObj?.lockManualOrder
                                        ? t("icon_lock", "lock")
                                        : t("icon_lock_open", "lock_open"),
                                    label: activeBlueprintObj?.lockManualOrder
                                        ? t("lo_unlock_manual_order", "Manual Order Locked")
                                        : t("lo_lock_manual_order", "Lock Manual Order"),
                                    onClick: () => toggleManualLoadOrderLock(scanScope),
                                    activeClassName: activeBlueprintObj?.lockManualOrder
                                        ? "text-[var(--accent)]"
                                        : undefined,
                                },
                                {
                                    id: "auto_sort_queue",
                                    icon: t("icon_swap_vert", "swap_vert"),
                                    label: t("lo_auto_sort", "Auto-Sort Queue"),
                                    onClick: () => autoSortBlueprintLoadOrder(scanScope),
                                },
                                {
                                    id: "apply_load_order",
                                    icon: t("icon_check_circle", "check_circle"),
                                    label: t("lo_apply_order_btn", "Apply Load Order"),
                                    onClick: () => equipPlaySet(scanScope),
                                },
                                {
                                    id: "radar_engine_settings",
                                    icon: t("icon_settings", "settings"),
                                    label: t("radar_engine_title", "Radar & Load Order Engine"),
                                    onClick: () => setIsSidePanelOpen(true),
                                },
                            ]}
                        />
                    )}
                </ViewHeader>
                <div className="md:hidden">
                    <HoverTabDrawer title={t("radar_title", "Conflict Scanner")} activeTab={activeTab} setTab={setActiveTab}>
                        <VerticalTabButton id="COMMAND" icon={t("icon_dashboard", "dashboard")} label={t("overview", "Overview")} activeTab={activeTab} setTab={setActiveTab} />
                        <VerticalTabButton
                            id="CONFLICTS"
                            icon={t("icon_warning", "warning")}
                            label={t("conflicts", "Conflicts")}
                            activeTab={activeTab}
                            setTab={setActiveTab}
                            badge={(fatalConflicts.length + tuningConflicts.length + cloneConflicts.length) > 0 ? (fatalConflicts.length + tuningConflicts.length + cloneConflicts.length) : null}
                            activeColorClass={fatalConflicts.length > 0 ? 'bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-[var(--danger)] shadow-md' : (tuningConflicts.length + cloneConflicts.length) > 0 ? 'bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] text-[var(--warning)] shadow-md' : undefined}
                            inactiveColorClass={fatalConflicts.length > 0 ? 'text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] opacity-80 hover:opacity-100' : (tuningConflicts.length + cloneConflicts.length) > 0 ? 'text-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] opacity-80 hover:opacity-100' : undefined}
                            badgeColorClass={fatalConflicts.length > 0 ? 'bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] border-[color-mix(in_srgb,var(--danger)_50%,transparent)] text-[var(--danger)]' : (tuningConflicts.length + cloneConflicts.length) > 0 ? 'bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] border-[color-mix(in_srgb,var(--warning)_50%,transparent)] text-[var(--warning)]' : undefined}
                        />
                        <VerticalTabButton id="OVERRIDES" icon={t("icon_rule", "rule")} label={t("overrides", "Overrides")} activeTab={activeTab} setTab={setActiveTab} badge={activeScopeOverridesCount > 0 ? activeScopeOverridesCount : null} />
                        <VerticalTabButton
                            id="LOAD_ORDER"
                            icon={t("icon_low_priority", "low_priority")}
                            label={t("tab_load_order", "Load Order")}
                            activeTab={activeTab}
                            setTab={setActiveTab}
                            badge={customLoadOrderCount > 0 ? customLoadOrderCount : null}
                        />
                    </HoverTabDrawer>
                </div>

                <div className="flex flex-col w-full gap-3 mb-8 md:mb-10">
                    <StatTileCarousel>
                        <DashboardStatTile variant="tab" icon={t("icon_dashboard", "dashboard")} label={t("overview", "Overview")} number={scanScope || ""} onClick={() => setActiveTab("COMMAND")} isActive={activeTab === "COMMAND"} />
                        <DashboardStatTile variant="tab"
                            icon={t("icon_warning", "warning")}
                            label={t("conflicts", "Conflicts")}
                            number={fatalConflicts.length + tuningConflicts.length + cloneConflicts.length}
                            colorClass={fatalConflicts.length > 0 ? 'text-[var(--danger)]' : (tuningConflicts.length + cloneConflicts.length) > 0 ? 'text-[var(--warning)]' : undefined}
                            onClick={() => setActiveTab("CONFLICTS")}
                            isActive={activeTab === "CONFLICTS"}
                        />
                        <DashboardStatTile variant="tab" icon={t("icon_rule", "rule")} label={t("overrides", "Overrides")} number={activeScopeOverridesCount} onClick={() => setActiveTab("OVERRIDES")} isActive={activeTab === "OVERRIDES"} />
                        <DashboardStatTile
                            variant="tab"
                            icon={t("icon_low_priority", "low_priority")}
                            label={t("tab_load_order", "Load Order")}
                            number={
                                compiledOrder.cycles.length > 0
                                    ? `${compiledOrder.cycles.length} !`
                                    : customLoadOrderCount
                            }
                            colorClass={compiledOrder.cycles.length > 0 ? "text-[var(--danger)]" : customLoadOrderCount > 0 ? "text-[var(--accent)]" : undefined}
                            onClick={() => setActiveTab("LOAD_ORDER")}
                            isActive={activeTab === "LOAD_ORDER"}
                        />
                    </StatTileCarousel>
                </div>

                <div className="flex flex-col w-full animate-in slide-in-from-top-4 duration-500 flex-1 min-h-[400px]">

                    <ScoutCommandAndConflictTabs
                        t={t}
                        removeLoadOrderRule={removeLoadOrderRule}
                        loading={loading}
                        scanProgress={scanProgress}
                        error={error}
                        hasScanned={hasScanned}
                        setShowUndoPanel={setShowUndoPanel}
                        stats={stats}
                        playSets={playSets}
                        activeGameSchema={activeGameSchema}
                        scanScope={scanScope}
                        setScanScope={setScanScope}
                        ignoredPairs={ignoredPairs}
                        fatalConflicts={fatalConflicts}
                        tuningConflicts={tuningConflicts}
                        cloneConflicts={cloneConflicts}
                        softConflicts={softConflicts}
                        activeTab={activeTab}
                        setActiveTab={setActiveTab}
                        setOverrideTab={setOverrideTab}
                        blueprintSearch={blueprintSearch}
                        setBlueprintSearch={setBlueprintSearch}
                        activeConflictSeverity={activeConflictSeverity}
                        stripKnownModExt={stripKnownModExt}
                        compiledOrder={compiledOrder}
                        selectedForVault={selectedForVault}
                        setConfirmMassVault={setConfirmMassVault}
                        confirmMassVault={confirmMassVault}
                        isBulkMode={isBulkMode}
                        setIsBulkMode={setIsBulkMode}
                        setActiveConflictRes={setActiveConflictRes}
                        hydrateCachedScope={hydrateCachedScope}
                        runRadar={runRadar}
                        ignoreConflict={ignoreConflict}
                        toggleTarget={toggleTarget}
                        executeMassVault={executeMassVault}
                        vaultSingleScript={vaultSingleScript}
                        applyOverride={applyOverride}
                        batchVaultMods={batchVaultMods}
                        batchIgnoreConflicts={batchIgnoreConflicts}
                        batchApplyOverrides={batchApplyOverrides}
                        totalOverridesCount={totalOverridesCount}
                        filteredFatal={filteredFatal}
                        filteredTuning={filteredTuning}
                        filteredClone={filteredClone}
                        filteredSoft={filteredSoft}
                        getConflictLoadOrderInfo={getConflictLoadOrderInfo}
                    />
                    <ScoutOverridesAndLoadOrderTabs
                        isLoadOrderPanelOpen={isLoadOrderPanelOpen}
                        selectedLoadOrderMod={selectedLoadOrderMod}
                        t={t}
                        setModPriorityTier={setModPriorityTier}
                        addLoadOrderRule={addLoadOrderRule}
                        removeLoadOrderRule={removeLoadOrderRule}
                        flipLoadOrderRule={flipLoadOrderRule}
                        activeGameSchema={activeGameSchema}
                        showImages={showImages}
                        scanScope={scanScope}
                        activeTab={activeTab}
                        overrideTab={overrideTab}
                        loadOrderSearch={loadOrderSearch}
                        setLoadOrderSearch={setLoadOrderSearch}
                        loadOrderSubFilter={loadOrderSubFilter}
                        collapsedTiers={collapsedTiers}
                        setCollapsedTiers={setCollapsedTiers}
                        draggedLoadMod={draggedLoadMod}
                        setDraggedLoadMod={setDraggedLoadMod}
                        dragOverTier={dragOverTier}
                        setDragOverTier={setDragOverTier}
                        setDragOverMod={setDragOverMod}
                        dragOverMod={dragOverMod}
                        pointerDragGhost={pointerDragGhost}
                        didPointerDragRef={didPointerDragRef}
                        editingOrderMod={editingOrderMod}
                        setEditingOrderMod={setEditingOrderMod}
                        editingOrderVal={editingOrderVal}
                        setEditingOrderVal={setEditingOrderVal}
                        stripKnownModExt={stripKnownModExt}
                        getAgnosticTierMeta={getAgnosticTierMeta}
                        compiledOrder={compiledOrder}
                        activeBlueprintRules={activeBlueprintRules}
                        ruleLinkedSet={ruleLinkedSet}
                        standaloneElevatedMods={standaloneElevatedMods}
                        isSequentialStrategy={isSequentialStrategy}
                        reorderModInTierSection={reorderModInTierSection}
                        buildPreviewTierList={buildPreviewTierList}
                        beginPointerDragCandidate={beginPointerDragCandidate}
                        resolveVaultMod={resolveVaultMod}
                        openLoadOrderInspector={openLoadOrderInspector}
                        setActiveConflictRes={setActiveConflictRes}
                        runRadar={runRadar}
                        unignoreConflict={unignoreConflict}
                        stripPriorityPrefix={stripPriorityPrefix}
                        undoOverride={undoOverride}
                        overridesViewModel={overridesViewModel}
                        modOverlapMap={modOverlapMap}
                        filteredQueue={filteredQueue}
                        queueVirtual={queueVirtual}
                        loadOrderDiagnostics={loadOrderDiagnostics}
                    />
                </div>
            </div>
            <ScoutSidePanels
                isSidePanelOpen={isSidePanelOpen}
                setIsSidePanelOpen={setIsSidePanelOpen}
                isLoadOrderPanelOpen={isLoadOrderPanelOpen}
                setIsLoadOrderPanelOpen={setIsLoadOrderPanelOpen}
                selectedLoadOrderMod={selectedLoadOrderMod}
                setSelectedLoadOrderMod={setSelectedLoadOrderMod}
                t={t}
                setModPriorityTier={setModPriorityTier}
                addLoadOrderRule={addLoadOrderRule}
                removeLoadOrderRule={removeLoadOrderRule}
                flipLoadOrderRule={flipLoadOrderRule}
                moveModInLoadOrder={moveModInLoadOrder}
                autoSortBlueprintLoadOrder={autoSortBlueprintLoadOrder}
                equipPlaySet={equipPlaySet}
                showUndoPanel={showUndoPanel}
                setShowUndoPanel={setShowUndoPanel}
                playSets={playSets}
                activeGameSchema={activeGameSchema}
                scanScope={scanScope}
                setScanScope={setScanScope}
                ignoredPairs={ignoredPairs}
                fatalConflicts={fatalConflicts}
                tuningConflicts={tuningConflicts}
                cloneConflicts={cloneConflicts}
                ruleModA={ruleModA}
                setRuleModA={setRuleModA}
                ruleModB={ruleModB}
                setRuleModB={setRuleModB}
                setRuleDirection={setRuleDirection}
                ruleDirection={ruleDirection}
                pendingTierFolder={pendingTierFolder}
                setPendingTierFolder={setPendingTierFolder}
                inspectorMode={inspectorMode}
                setInspectorMode={setInspectorMode}
                inspectorModSearch={inspectorModSearch}
                setInspectorModSearch={setInspectorModSearch}
                visiblePickerMods={visiblePickerMods}
                setVisiblePickerMods={setVisiblePickerMods}
                setShowModPickerInInspector={setShowModPickerInInspector}
                showModPickerInInspector={showModPickerInInspector}
                draggedLoadMod={draggedLoadMod}
                setDraggedLoadMod={setDraggedLoadMod}
                dragOverMod={dragOverMod}
                setDragOverMod={setDragOverMod}
                pointerDragGhost={pointerDragGhost}
                didPointerDragRef={didPointerDragRef}
                editingOrderMod={editingOrderMod}
                setEditingOrderMod={setEditingOrderMod}
                editingOrderVal={editingOrderVal}
                setEditingOrderVal={setEditingOrderVal}
                stripKnownModExt={stripKnownModExt}
                getAgnosticTierMeta={getAgnosticTierMeta}
                activeBlueprintObj={activeBlueprintObj}
                compiledOrder={compiledOrder}
                activeBlueprintRules={activeBlueprintRules}
                elevatedModsCount={elevatedModsCount}
                customLoadOrderCount={customLoadOrderCount}
                isSequentialStrategy={isSequentialStrategy}
                reorderModInTierSection={reorderModInTierSection}
                buildPreviewTierList={buildPreviewTierList}
                beginPointerDragCandidate={beginPointerDragCandidate}
                resolveVaultMod={resolveVaultMod}
                openLoadOrderInspector={openLoadOrderInspector}
                updateSchemaLoadOrderEngine={updateSchemaLoadOrderEngine}
                activeConflictRes={activeConflictRes}
                setActiveConflictRes={setActiveConflictRes}
                hydrateCachedScope={hydrateCachedScope}
                runRadar={runRadar}
                vaultSingleScript={vaultSingleScript}
                applyOverride={applyOverride}
                ignoreConflict={ignoreConflict}
                stripPriorityPrefix={stripPriorityPrefix}
                undoOverride={undoOverride}
                clearAllOverrides={clearAllOverrides}
                getConflictLoadOrderInfo={getConflictLoadOrderInfo}
                modOverlapMap={modOverlapMap}
            />
        </>
    );
};







