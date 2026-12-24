import React, { useState, useMemo, useEffect, useCallback, useRef, startTransition } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useShallow } from "zustand/react/shallow";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import { UniversalCard } from "../components/universal/UniversalCard";
import { DynamicArtifactPreviewBanner } from "../chameleon-components/ThemeCard";
import { ModCard } from "../shared-components/ModCard";
import {
  ActionButton,
  ActionPill,
  DashboardStatTile,
  EmptyState,
  HoverTooltip,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  VAULT_CHIP_CLASS,
  applyUserDlcOverrides,
  compileDlcMaskLaunchArgsPreview,
  formatDisplayName,
  getDetectedPhysicalDlc,
  getKnownDlcCatalog,
  getUserDlcOverrides,
  loadDLCMap,
  mapDlcCode,
  openModDossier,
  parseStringArray,
  recordDetectedPhysicalDlc,
  saveUserDlcOverrides,
  type KnownDlcCatalogEntry,
  type UserDlcOverrides,
} from "../shared";

export interface DlcManagerSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  onLaunchGame?: () => void;
  onFilterVaultByDlc?: (dlcToken: string) => void;
}

type DlcPanelTab = "OWNED" | "ACTIVE" | "DISABLED" | "UNOWNED";

interface ResolvedDlcDisplayItem {
  id: string;
  name: string;
  type?: string;
  isCustom: boolean;
  isOwned: boolean;
  isMasked: boolean;
  isAutoDetected: boolean;
  isManualOverride: boolean;
}

interface DlcCategoryGroup {
  key: string;
  label: string;
  rawType: string;
  icon: string;
  items: ResolvedDlcDisplayItem[];
  ownedCount: number;
  activeCount: number;
  disabledCount: number;
  notOwnedCount: number;
  manualOverrideCount: number;
  modsCount: number;
}

const ALL_CATEGORIES_KEY = "__ALL__";
const UNCATEGORIZED_KEY = "__UNCATEGORIZED__";

function normalizeDlcCompactToken(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function getModDedupeIdentity(mod: any): string {
  if (!mod) return "";
  const primary =
    mod.hash ||
    mod.dbId ||
    mod.id ||
    mod.physical_path ||
    mod.name ||
    mod.displayName ||
    "";
  return String(primary).trim().toLowerCase();
}

export function DlcManagerSidePanel({
  isOpen,
  onClose,
  onLaunchGame,
  onFilterVaultByDlc,
}: DlcManagerSidePanelProps) {
  const { t } = useLexicon();
  const {
    activeWorkspaceId,
    activeGameSchema,
    ownedDLC,
    setOwnedDLC,
    maskedDLC,
    setMaskedDLC,
    livePath,
    modsPath,
    modList,
    displayModList,
    playSets,
    activeSetName,
    activePlaySetIndex,
    selectedVersion,
    anarchyRules,
    setStatus,
    pushStatus,
  } = useStore(
    useShallow((s: any) => ({
      activeWorkspaceId: s.activeWorkspaceId,
      activeGameSchema: s.activeGameSchema,
      ownedDLC: s.ownedDLC,
      setOwnedDLC: s.setOwnedDLC,
      maskedDLC: s.maskedDLC,
      setMaskedDLC: s.setMaskedDLC,
      livePath: s.livePath,
      modsPath: s.modsPath,
      modList: s.modList,
      displayModList: s.displayModList,
      playSets: s.playSets,
      activeSetName: s.activeSetName,
      activePlaySetIndex: s.activePlaySetIndex,
      selectedVersion: s.selectedVersion,
      anarchyRules: s.anarchyRules,
      setStatus: s.setStatus,
      pushStatus: s.pushStatus,
    })),
  );

  const resolvedWsId = useMemo(
    () => String(activeWorkspaceId || "default").trim() || "default",
    [activeWorkspaceId],
  );

  // Main Panel State
  const [categorySearchQuery, setCategorySearchQuery] = useState("");
  const [isAddCustomOpen, setIsAddCustomOpen] = useState(false);
  const [customIdInput, setCustomIdInput] = useState("");
  const [customNameInput, setCustomNameInput] = useState("");
  const [customTypeInput, setCustomTypeInput] = useState("");
  const [isScanningDisk, setIsScanningDisk] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);

  // Secondary DLC Panel State
  const [activeCategoryKey, setActiveCategoryKey] = useState<string | null>(null);
  const [dlcPanelTab, setDlcPanelTab] = useState<DlcPanelTab>("OWNED");
  const [packSearchQuery, setPackSearchQuery] = useState("");

  // Tertiary DLC {Mods} Panel State
  const [inspectingDlcId, setInspectingDlcId] = useState<string | null>(null);
  const [dlcModsSearchQuery, setDlcModsSearchQuery] = useState("");
  const [visibleModsLimit, setVisibleModsLimit] = useState(36);

  const bumpCatalogVersion = useCallback(() => {
    setCatalogVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setActiveCategoryKey(null);
      setInspectingDlcId(null);
      setCategorySearchQuery("");
      setPackSearchQuery("");
      setDlcModsSearchQuery("");
      setIsAddCustomOpen(false);
      return;
    }
    void loadDLCMap(resolvedWsId).then(() => bumpCatalogVersion());
  }, [isOpen, resolvedWsId, bumpCatalogVersion]);

  useEffect(() => {
    setVisibleModsLimit(36);
  }, [inspectingDlcId, dlcModsSearchQuery]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = () => bumpCatalogVersion();
    window.addEventListener("sanctuary-dlc-catalog-updated", onSync);
    window.addEventListener("sanctuary-dlc-overrides-updated", onSync);
    return () => {
      window.removeEventListener("sanctuary-dlc-catalog-updated", onSync);
      window.removeEventListener("sanctuary-dlc-overrides-updated", onSync);
    };
  }, [bumpCatalogVersion]);

  const userOverrides: UserDlcOverrides = useMemo(
    () => getUserDlcOverrides(resolvedWsId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedWsId, catalogVersion, ownedDLC],
  );

  const detectedPhysicalIds: string[] = useMemo(
    () => getDetectedPhysicalDlc(resolvedWsId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedWsId, catalogVersion, ownedDLC],
  );

  const knownCatalog: KnownDlcCatalogEntry[] = useMemo(
    () => getKnownDlcCatalog(resolvedWsId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedWsId, catalogVersion, activeGameSchema],
  );

  // Deduplicate Vault {Mods} cleanly (preferring parent/virtual suites over nested flavor child rows)
  const dedupedVaultMods = useMemo(() => {
    const sourceList: any[] =
      Array.isArray(displayModList) && displayModList.length > 0
        ? displayModList
        : Array.isArray(modList)
          ? modList
          : [];
    if (sourceList.length === 0) return [];

    const nestedChildKeys = new Set<string>();
    for (const item of sourceList) {
      if (!item) continue;
      if ((item.isParent || item.isVirtual) && Array.isArray(item.flavors)) {
        for (const fl of item.flavors) {
          if (!fl || fl === item) continue;
          const childKey = getModDedupeIdentity(fl);
          const parentKey = getModDedupeIdentity(item);
          if (childKey && childKey !== parentKey) {
            nestedChildKeys.add(childKey);
          }
        }
      }
    }

    const byKey = new Map<string, any>();
    for (const item of sourceList) {
      if (!item) continue;
      if (
        typeof item.name === "string" &&
        item.name.startsWith("LOCAL_SET_") &&
        (!Array.isArray(item.flavors) || item.flavors.length === 0)
      ) {
        continue;
      }
      const key = getModDedupeIdentity(item);
      if (!key) continue;
      if (nestedChildKeys.has(key) && !item.isParent && !item.isVirtual) {
        continue;
      }
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, item);
      } else if ((item.isParent || item.isVirtual) && !existing.isParent && !existing.isVirtual) {
        byKey.set(key, item);
      }
    }

    return Array.from(byKey.values());
  }, [displayModList, modList]);

  // Active {Blueprint} lookup set for ModCard `isInActiveSet`
  const activeBlueprintKeySet = useMemo(() => {
    const keys = new Set<string>();
    if (!Array.isArray(playSets) || playSets.length === 0) return keys;
    const activeBp =
      (activeSetName
        ? playSets.find((s: any) => s?.name === activeSetName)
        : null) ||
      playSets[activePlaySetIndex] ||
      playSets[0];
    const entries: any[] =
      activeBp?.mods || activeBp?.artifacts || activeBp?.items || [];
    if (!Array.isArray(entries)) return keys;
    for (const raw of entries) {
      if (!raw) continue;
      if (typeof raw === "string") {
        const clean = raw.trim().toLowerCase();
        if (clean) {
          keys.add(clean);
          const base = clean.split(/[\\/]/).pop();
          if (base) keys.add(base);
        }
      } else if (typeof raw === "object") {
        if (raw.enabled === false) continue;
        for (const candidate of [raw.hash, raw.id, raw.dbId, raw.path, raw.name]) {
          const clean = String(candidate || "").trim().toLowerCase();
          if (clean) {
            keys.add(clean);
            const base = clean.split(/[\\/]/).pop();
            if (base) keys.add(base);
          }
        }
      }
    }
    return keys;
  }, [playSets, activeSetName, activePlaySetIndex]);

  const isModInActiveBlueprint = useCallback(
    (mod: any): boolean => {
      if (!mod || activeBlueprintKeySet.size === 0) return false;
      const checkSingle = (target: any): boolean => {
        if (!target) return false;
        for (const field of [
          target.hash,
          target.dbId,
          target.id,
          target.physical_path,
          target.name,
        ]) {
          const clean = String(field || "").trim().toLowerCase();
          if (!clean) continue;
          if (activeBlueprintKeySet.has(clean)) return true;
          const base = clean.split(/[\\/]/).pop();
          if (base && activeBlueprintKeySet.has(base)) return true;
        }
        return false;
      };
      if (checkSingle(mod)) return true;
      if (Array.isArray(mod.flavors) && mod.flavors.some(checkSingle)) {
        return true;
      }
      return false;
    },
    [activeBlueprintKeySet],
  );

  // Known DLC ID lookup helpers to resolve Mod requiredDLC tokens accurately
  const catalogIdLookup = useMemo(() => {
    const exact = new Set<string>();
    const byCompact = new Map<string, string>();
    const byNameLower = new Map<string, string>();
    for (const entry of knownCatalog) {
      const upper = entry.id.trim().toUpperCase();
      if (!upper) continue;
      exact.add(upper);
      const compact = normalizeDlcCompactToken(upper);
      if (compact && !byCompact.has(compact)) {
        byCompact.set(compact, upper);
      }
      if (entry.name) {
        const nl = entry.name.trim().toLowerCase();
        if (nl && !byNameLower.has(nl)) {
          byNameLower.set(nl, upper);
        }
      }
    }
    return { exact, byCompact, byNameLower };
  }, [knownCatalog]);

  const resolveCanonicalDlcToken = useCallback(
    (rawEntry: string): string | null => {
      const trimmed = String(rawEntry || "").trim();
      if (!trimmed) return null;
      const upper = trimmed.toUpperCase();
      if (upper === "NONE" || upper === "BASE" || upper === "NULL") return null;

      if (catalogIdLookup.exact.has(upper)) return upper;

      const byName = catalogIdLookup.byNameLower.get(trimmed.toLowerCase());
      if (byName) return byName;

      const firstToken = upper.split(/[\s:—–-]+/)[0]?.trim() || "";
      if (firstToken && firstToken !== "NONE" && firstToken !== "BASE") {
        if (catalogIdLookup.exact.has(firstToken)) return firstToken;
        const padded = firstToken.replace(/^([A-Z]+)(\d)$/, "$10$2");
        if (catalogIdLookup.exact.has(padded)) return padded;
        const compactFirst = normalizeDlcCompactToken(firstToken);
        if (compactFirst && catalogIdLookup.byCompact.has(compactFirst)) {
          return catalogIdLookup.byCompact.get(compactFirst)!;
        }
      }

      const compactFull = normalizeDlcCompactToken(upper);
      if (compactFull && catalogIdLookup.byCompact.has(compactFull)) {
        return catalogIdLookup.byCompact.get(compactFull)!;
      }

      return firstToken || upper;
    },
    [catalogIdLookup],
  );

  // Map every canonical DLC ID -> deduplicated array of Vault {Mods} requiring it
  const { modsByDlcId } = useMemo(() => {
    const byDlc = new Map<string, any[]>();
    const modsWithAnyDlc = new Set<string>();

    for (const mod of dedupedVaultMods) {
      const dlcIdsForMod = new Set<string>();
      const collectTokens = (target: any) => {
        if (!target) return;
        const sources = [
          target.requiredDLC,
          target.required_dlc,
          target.required_packs,
          target.edgeManifest?.required_dlc,
          target.edgeManifest?.required_packs,
        ];
        for (const src of sources) {
          if (!src) continue;
          const parsed = parseStringArray(src);
          for (const rawTok of parsed) {
            const resolved = resolveCanonicalDlcToken(rawTok);
            if (resolved) dlcIdsForMod.add(resolved);
          }
        }
      };

      collectTokens(mod);
      if (Array.isArray(mod.flavors)) {
        mod.flavors.forEach(collectTokens);
      }

      if (dlcIdsForMod.size > 0) {
        const modKey = getModDedupeIdentity(mod) || String(Math.random());
        modsWithAnyDlc.add(modKey);
        for (const dlcId of dlcIdsForMod) {
          const list = byDlc.get(dlcId);
          if (list) {
            list.push(mod);
          } else {
            byDlc.set(dlcId, [mod]);
          }
        }
      }
    }

    return {
      modsByDlcId: byDlc,
      modsRequiringAnyDlcCount: modsWithAnyDlc.size,
    };
  }, [dedupedVaultMods, resolveCanonicalDlcToken]);

  const [localOwnedDlc, setLocalOwnedDlc] = useState<string[]>(() => ownedDLC || []);
  const [localMaskedDlc, setLocalMaskedDlc] = useState<string[]>(() => maskedDLC || []);
  const localMaskedRef = useRef<string[]>(localMaskedDlc);
  localMaskedRef.current = localMaskedDlc;
  const maskedSyncTimerRef = useRef<number | null>(null);
  const ownedSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLocalOwnedDlc(ownedDLC || []);
  }, [ownedDLC]);

  useEffect(() => {
    setLocalMaskedDlc(maskedDLC || []);
  }, [maskedDLC]);

  useEffect(() => {
    return () => {
      if (maskedSyncTimerRef.current !== null) {
        window.clearTimeout(maskedSyncTimerRef.current);
      }
      if (ownedSyncTimerRef.current !== null) {
        window.clearTimeout(ownedSyncTimerRef.current);
      }
    };
  }, []);

  const ownedSet = useMemo(
    () =>
      new Set(
        (localOwnedDlc || [])
          .map((id: string) => String(id || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    [localOwnedDlc],
  );

  const maskedSet = useMemo(
    () =>
      new Set(
        (localMaskedDlc || [])
          .map((id: string) => String(id || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    [localMaskedDlc],
  );

  const detectedSet = useMemo(
    () =>
      new Set(
        (detectedPhysicalIds || [])
          .map((id: string) => String(id || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    [detectedPhysicalIds],
  );

  const forceOwnedSet = useMemo(
    () => new Set(userOverrides.forceOwned),
    [userOverrides.forceOwned],
  );

  const forceUnownedSet = useMemo(
    () => new Set(userOverrides.forceUnowned),
    [userOverrides.forceUnowned],
  );

  const allDlcItems: ResolvedDlcDisplayItem[] = useMemo(() => {
    const map = new Map<string, KnownDlcCatalogEntry>();
    for (const entry of knownCatalog) {
      map.set(entry.id, entry);
    }

    const extraIds = [
      ...Array.from(detectedSet),
      ...Array.from(ownedSet),
      ...Array.from(maskedSet),
      ...userOverrides.forceOwned,
      ...userOverrides.forceUnowned,
      ...Array.from(modsByDlcId.keys()),
    ];

    for (const rawId of extraIds) {
      const id = String(rawId || "").trim().toUpperCase();
      if (!id || map.has(id)) continue;
      const mappedLabel = mapDlcCode(id, resolvedWsId);
      map.set(id, {
        id,
        name: mappedLabel && mappedLabel !== id ? mappedLabel : id,
        isCustom: false,
      });
    }

    return Array.from(map.values())
      .map((entry) => {
        const isOwned = ownedSet.has(entry.id);
        const isMasked = maskedSet.has(entry.id);
        const isAutoDetected = detectedSet.has(entry.id);
        const isManualOverride =
          forceOwnedSet.has(entry.id) || forceUnownedSet.has(entry.id);
        return {
          id: entry.id,
          name: entry.name || entry.id,
          type: entry.type ? String(entry.type).trim() : undefined,
          isCustom: Boolean(entry.isCustom),
          isOwned,
          isMasked,
          isAutoDetected,
          isManualOverride,
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [
    knownCatalog,
    detectedSet,
    ownedSet,
    maskedSet,
    userOverrides.forceOwned,
    userOverrides.forceUnowned,
    modsByDlcId,
    forceOwnedSet,
    forceUnownedSet,
    resolvedWsId,
  ]);

  const totalOwnedCount = useMemo(
    () => allDlcItems.filter((item) => item.isOwned).length,
    [allDlcItems],
  );
  const totalActiveCount = useMemo(
    () => allDlcItems.filter((item) => item.isOwned && !item.isMasked).length,
    [allDlcItems],
  );
  const totalDisabledCount = useMemo(
    () => allDlcItems.filter((item) => item.isOwned && item.isMasked).length,
    [allDlcItems],
  );
  const totalNotOwnedCount = useMemo(
    () => allDlcItems.filter((item) => !item.isOwned).length,
    [allDlcItems],
  );
  const manualOverrideCount =
    userOverrides.forceOwned.length + userOverrides.forceUnowned.length;

  // Distinct dynamic category types for Custom DLC type suggestions
  const existingCategoryTypes = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of allDlcItems) {
      const cleanType = String(item.type || "").trim();
      if (!cleanType) continue;
      const lower = cleanType.toLowerCase();
      if (!seen.has(lower)) {
        seen.set(lower, cleanType);
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [allDlcItems]);

  // Build 100% schema/registry-agnostic DLC Category Card Groups
  const categoryGroups: DlcCategoryGroup[] = useMemo(() => {
    const computeGroupStats = (
      key: string,
      label: string,
      rawType: string,
      icon: string,
      items: ResolvedDlcDisplayItem[],
    ): DlcCategoryGroup => {
      let owned = 0;
      let active = 0;
      let disabled = 0;
      let notOwned = 0;
      let manual = 0;
      const uniqueModKeys = new Set<string>();

      for (const it of items) {
        if (it.isOwned) {
          owned++;
          if (it.isMasked) disabled++;
          else active++;
        } else {
          notOwned++;
        }
        if (it.isManualOverride) manual++;
        const linkedMods = modsByDlcId.get(it.id);
        if (linkedMods) {
          for (const m of linkedMods) {
            uniqueModKeys.add(getModDedupeIdentity(m));
          }
        }
      }

      return {
        key,
        label,
        rawType,
        icon,
        items,
        ownedCount: owned,
        activeCount: active,
        disabledCount: disabled,
        notOwnedCount: notOwned,
        manualOverrideCount: manual,
        modsCount: uniqueModKeys.size,
      };
    };

    const groups: DlcCategoryGroup[] = [];
    if (allDlcItems.length === 0) return groups;

    // 1. All DLC Packs card
    groups.push(
      computeGroupStats(
        ALL_CATEGORIES_KEY,
        t("dlc_all_packs_category", "All DLC Packs"),
        ALL_CATEGORIES_KEY,
        t("icon_apps", "apps"),
        allDlcItems,
      ),
    );

    // 2. Dynamic item.type groups + optional General / Uncategorized
    const typedBuckets = new Map<
      string,
      { displayType: string; items: ResolvedDlcDisplayItem[] }
    >();
    const uncategorizedItems: ResolvedDlcDisplayItem[] = [];

    for (const item of allDlcItems) {
      const cleanType = String(item.type || "").trim();
      if (!cleanType) {
        uncategorizedItems.push(item);
        continue;
      }
      const normKey = cleanType.toLowerCase();
      const existing = typedBuckets.get(normKey);
      if (existing) {
        existing.items.push(item);
      } else {
        typedBuckets.set(normKey, { displayType: cleanType, items: [item] });
      }
    }

    const sortedTypedEntries = Array.from(typedBuckets.entries()).sort((a, b) =>
      a[1].displayType.localeCompare(b[1].displayType),
    );

    for (const [normKey, bucket] of sortedTypedEntries) {
      groups.push(
        computeGroupStats(
          `TYPE:${normKey}`,
          bucket.displayType,
          bucket.displayType,
          t("icon_extension", "extension"),
          bucket.items,
        ),
      );
    }

    if (uncategorizedItems.length > 0) {
      groups.push(
        computeGroupStats(
          UNCATEGORIZED_KEY,
          t("dlc_cat_uncategorized", "General / Uncategorized"),
          "UNCATEGORIZED",
          t("icon_inventory_2", "inventory_2"),
          uncategorizedItems,
        ),
      );
    }

    return groups;
  }, [allDlcItems, modsByDlcId, t]);

  const filteredCategoryGroups = useMemo(() => {
    const q = categorySearchQuery.trim().toLowerCase().replace(/^#/, "");
    if (!q) return categoryGroups;
    return categoryGroups.filter((grp) => {
      if (grp.label.toLowerCase().includes(q)) return true;
      return grp.items.some(
        (it) =>
          it.id.toLowerCase().includes(q) ||
          it.name.toLowerCase().includes(q) ||
          (it.type && it.type.toLowerCase().includes(q)),
      );
    });
  }, [categoryGroups, categorySearchQuery]);

  const activeCategory = useMemo(() => {
    if (!activeCategoryKey) return null;
    return (
      categoryGroups.find((g) => g.key === activeCategoryKey) ||
      categoryGroups[0] ||
      null
    );
  }, [activeCategoryKey, categoryGroups]);

  const inspectingDlcModsPack = useMemo(() => {
    if (!inspectingDlcId) return null;
    return allDlcItems.find((it) => it.id === inspectingDlcId) || null;
  }, [inspectingDlcId, allDlcItems]);

  const filteredSecondaryPacks = useMemo(() => {
    if (!activeCategory) return [];
    const q = packSearchQuery.trim().toLowerCase().replace(/^#/, "");
    return activeCategory.items.filter((item) => {
      if (dlcPanelTab === "OWNED" && !item.isOwned) return false;
      if (dlcPanelTab === "ACTIVE" && !(item.isOwned && !item.isMasked)) return false;
      if (dlcPanelTab === "DISABLED" && !(item.isOwned && item.isMasked)) return false;
      if (dlcPanelTab === "UNOWNED" && item.isOwned) return false;
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        (item.type && item.type.toLowerCase().includes(q))
      );
    });
  }, [activeCategory, dlcPanelTab, packSearchQuery]);

  const inspectingPackAllMods = useMemo(() => {
    if (!inspectingDlcModsPack) return [];
    return modsByDlcId.get(inspectingDlcModsPack.id) || [];
  }, [inspectingDlcModsPack, modsByDlcId]);

  const filteredInspectingPackMods = useMemo(() => {
    const q = dlcModsSearchQuery.trim().toLowerCase();
    if (!q) return inspectingPackAllMods;
    return inspectingPackAllMods.filter((mod: any) => {
      const display = String(
        formatDisplayName(mod?.displayName || mod?.name || "", t, activeGameSchema) || "",
      ).toLowerCase();
      const rawName = String(mod?.name || "").toLowerCase();
      const author = String(mod?.author || "").toLowerCase();
      return display.includes(q) || rawName.includes(q) || author.includes(q);
    });
  }, [inspectingPackAllMods, dlcModsSearchQuery, t, activeGameSchema]);

  const maskTemplate = useMemo(
    () => String(activeGameSchema?.launch_args_dlc_mask_template || "").trim(),
    [activeGameSchema],
  );

  const compiledCliPreview = useMemo(
    () => compileDlcMaskLaunchArgsPreview(localMaskedDlc || [], maskTemplate),
    [localMaskedDlc, maskTemplate],
  );

  const persistMaskedDlcList = useCallback(
    (nextMasked: string[]) => {
      localMaskedRef.current = nextMasked;
      setLocalMaskedDlc(nextMasked);
      if (maskedSyncTimerRef.current !== null) {
        window.clearTimeout(maskedSyncTimerRef.current);
      }
      maskedSyncTimerRef.current = window.setTimeout(() => {
        maskedSyncTimerRef.current = null;
        startTransition(() => {
          setMaskedDLC(nextMasked);
        });
      }, 60);
      if (isDesktop()) {
        void invoke("save_disabled_dlc_state", {
          workspaceId: resolvedWsId,
          disabledDlc: nextMasked,
        }).catch(() => {});
      }
    },
    [setMaskedDLC, resolvedWsId],
  );

  const persistOwnedDlcList = useCallback(
    (nextOwnedList: string[]) => {
      setLocalOwnedDlc(nextOwnedList);
      if (ownedSyncTimerRef.current !== null) {
        window.clearTimeout(ownedSyncTimerRef.current);
      }
      ownedSyncTimerRef.current = window.setTimeout(() => {
        ownedSyncTimerRef.current = null;
        startTransition(() => {
          setOwnedDLC(nextOwnedList);
        });
      }, 60);
    },
    [setOwnedDLC],
  );

  const handleRescanDisk = useCallback(async () => {
    if (!isDesktop() || isScanningDisk) return;
    setIsScanningDisk(true);
    try {
      const coords: any = await invoke("get_saved_coordinates").catch(() => ({}));
      const targetLivePath = String(coords?.live_path || livePath || "").trim();
      if (!targetLivePath) {
        const msg = t(
          "dlc_scan_missing_live_path",
          "Configure your game installation folder first to scan installed DLC on disk.",
        );
        setStatus(msg);
        pushStatus(msg, "warning");
        return;
      }

      await loadDLCMap(resolvedWsId).catch(() => {});
      const latestCatalogIds = getKnownDlcCatalog(resolvedWsId).map((d) => d.id);
      const currentSchema = useStore.getState().activeGameSchema || activeGameSchema;

      const physical = await invoke<string[]>("scan_installed_dlc", {
        livePath: targetLivePath,
        knownDlcIds: latestCatalogIds,
        gameSchema: currentSchema,
      });
      recordDetectedPhysicalDlc(physical, resolvedWsId);
      const effectiveOwned = applyUserDlcOverrides(physical, resolvedWsId);
      useStore.getState().setOwnedDLC(effectiveOwned);
      setOwnedDLC(effectiveOwned);
      bumpCatalogVersion();

      const toast = t(
        "dlc_scan_complete_toast",
        "Disk scan complete: {0} physical DLC detected ({1} active owned after overrides).",
      )
        .replace("{0}", String(physical.length))
        .replace("{1}", String(effectiveOwned.length));
      setStatus(toast);
      pushStatus(toast, "success");
    } catch (err: any) {
      const errMsg = `${t("dlc_scan_failed_prefix", "DLC Disk Scan Failed:")} ${
        err?.message || String(err)
      }`;
      setStatus(errMsg);
      pushStatus(errMsg, "error");
    } finally {
      setIsScanningDisk(false);
    }
  }, [
    isScanningDisk,
    livePath,
    resolvedWsId,
    activeGameSchema,
    setOwnedDLC,
    bumpCatalogVersion,
    t,
    setStatus,
    pushStatus,
  ]);

  const handleToggleOwned = useCallback(
    (dlcId: string, nextOwned: boolean) => {
      const id = dlcId.trim().toUpperCase();
      if (!id) return;
      const currentOverrides = getUserDlcOverrides(resolvedWsId);
      const currentDetected = getDetectedPhysicalDlc(resolvedWsId);
      const isPhysicallyDetected = currentDetected.includes(id);

      let nextForceOwned = currentOverrides.forceOwned.filter((x) => x !== id);
      let nextForceUnowned = currentOverrides.forceUnowned.filter((x) => x !== id);

      if (nextOwned) {
        if (!isPhysicallyDetected) {
          nextForceOwned = [...nextForceOwned, id];
        }
      } else {
        if (isPhysicallyDetected) {
          nextForceUnowned = [...nextForceUnowned, id];
        }
      }

      saveUserDlcOverrides(
        {
          forceOwned: nextForceOwned,
          forceUnowned: nextForceUnowned,
        },
        resolvedWsId,
      );
      const nextOwnedList = applyUserDlcOverrides(currentDetected, resolvedWsId);
      persistOwnedDlcList(nextOwnedList);
      bumpCatalogVersion();
    },
    [resolvedWsId, persistOwnedDlcList, bumpCatalogVersion],
  );

  const handleResetSingleOverride = useCallback(
    (dlcId: string) => {
      const id = dlcId.trim().toUpperCase();
      if (!id) return;
      const currentOverrides = getUserDlcOverrides(resolvedWsId);
      const currentDetected = getDetectedPhysicalDlc(resolvedWsId);
      saveUserDlcOverrides(
        {
          forceOwned: currentOverrides.forceOwned.filter((x) => x !== id),
          forceUnowned: currentOverrides.forceUnowned.filter((x) => x !== id),
        },
        resolvedWsId,
      );
      const nextOwnedList = applyUserDlcOverrides(currentDetected, resolvedWsId);
      persistOwnedDlcList(nextOwnedList);
      bumpCatalogVersion();
    },
    [resolvedWsId, persistOwnedDlcList, bumpCatalogVersion],
  );

  const handleResetAllOverrides = useCallback(() => {
    const currentDetected = getDetectedPhysicalDlc(resolvedWsId);
    saveUserDlcOverrides(
      {
        forceOwned: [],
        forceUnowned: [],
      },
      resolvedWsId,
    );
    const nextOwnedList = applyUserDlcOverrides(currentDetected, resolvedWsId);
    useStore.getState().setOwnedDLC(nextOwnedList);
    setOwnedDLC(nextOwnedList);
    bumpCatalogVersion();
    const msg = t(
      "dlc_overrides_reset_toast",
      "Reset manual DLC ownership overrides to physical disk detection.",
    );
    setStatus(msg);
    pushStatus(msg, "info");
  }, [resolvedWsId, setOwnedDLC, bumpCatalogVersion, t, setStatus, pushStatus]);

  const handleResetCategoryOverrides = useCallback(
    (group: DlcCategoryGroup) => {
      const groupIds = new Set(group.items.map((it) => it.id));
      const currentOverrides = getUserDlcOverrides(resolvedWsId);
      const currentDetected = getDetectedPhysicalDlc(resolvedWsId);
      saveUserDlcOverrides(
        {
          forceOwned: currentOverrides.forceOwned.filter((id) => !groupIds.has(id)),
          forceUnowned: currentOverrides.forceUnowned.filter((id) => !groupIds.has(id)),
        },
        resolvedWsId,
      );
      const nextOwnedList = applyUserDlcOverrides(currentDetected, resolvedWsId);
      useStore.getState().setOwnedDLC(nextOwnedList);
      setOwnedDLC(nextOwnedList);
      bumpCatalogVersion();
      const msg = t(
        "dlc_overrides_reset_toast",
        "Reset manual DLC ownership overrides to physical disk detection.",
      );
      setStatus(msg);
      pushStatus(msg, "info");
    },
    [resolvedWsId, setOwnedDLC, bumpCatalogVersion, t, setStatus, pushStatus],
  );

  const handleToggleActiveOnLaunch = useCallback(
    (dlcId: string, activeOnLaunch: boolean) => {
      const id = dlcId.trim().toUpperCase();
      if (!id) return;
      const currentMasked = (localMaskedRef.current || []).map((x: string) =>
        String(x || "").trim().toUpperCase(),
      );
      const nextMasked = activeOnLaunch
        ? currentMasked.filter((x: string) => x !== id)
        : Array.from(new Set([...currentMasked, id])).sort();
      persistMaskedDlcList(nextMasked);
    },
    [persistMaskedDlcList],
  );

  const handleSetCategoryLaunchState = useCallback(
    (group: DlcCategoryGroup, enableOwned: boolean) => {
      const ownedGroupIds = group.items
        .filter((it) => it.isOwned)
        .map((it) => it.id);
      if (ownedGroupIds.length === 0) return;
      const targetSet = new Set(ownedGroupIds);
      const currentMasked = (localMaskedRef.current || [])
        .map((x: string) => String(x || "").trim().toUpperCase())
        .filter(Boolean);

      const nextMasked = enableOwned
        ? currentMasked.filter((id: string) => !targetSet.has(id))
        : Array.from(new Set([...currentMasked, ...ownedGroupIds])).sort();

      persistMaskedDlcList(nextMasked);
      const msg = enableOwned
        ? t(
            "dlc_category_enabled_toast",
            "Enabled all owned DLC packs in {0} for launch.",
          ).replace("{0}", group.label)
        : t(
            "dlc_category_disabled_toast",
            "Disabled all owned DLC packs in {0} for launch.",
          ).replace("{0}", group.label);
      setStatus(msg);
      pushStatus(msg, "info");
    },
    [persistMaskedDlcList, t, setStatus, pushStatus],
  );

  const handleClearAllMasked = useCallback(() => {
    persistMaskedDlcList([]);
    const msg = t(
      "dlc_mask_cleared_toast",
      "All DLC re-enabled for launch and {Blueprint} checks.",
    );
    setStatus(msg);
    pushStatus(msg, "info");
  }, [persistMaskedDlcList, t, setStatus, pushStatus]);

  const handleAddCustomDlc = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const cleanId = customIdInput
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_.-]/g, "");
      if (!cleanId) return;
      const cleanName = customNameInput.trim() || cleanId;
      const cleanType = customTypeInput.trim() || undefined;

      const currentOverrides = getUserDlcOverrides(resolvedWsId);
      const currentDetected = getDetectedPhysicalDlc(resolvedWsId);
      const filteredCustom = currentOverrides.customCatalog.filter(
        (c) => c.id !== cleanId,
      );
      const nextCustom = [
        ...filteredCustom,
        cleanType
          ? { id: cleanId, name: cleanName, type: cleanType }
          : { id: cleanId, name: cleanName },
      ];
      const nextForceOwned = currentDetected.includes(cleanId)
        ? currentOverrides.forceOwned
        : Array.from(new Set([...currentOverrides.forceOwned, cleanId]));
      const nextForceUnowned = currentOverrides.forceUnowned.filter(
        (x) => x !== cleanId,
      );

      saveUserDlcOverrides(
        {
          customCatalog: nextCustom,
          forceOwned: nextForceOwned,
          forceUnowned: nextForceUnowned,
        },
        resolvedWsId,
      );
      const nextOwnedList = applyUserDlcOverrides(currentDetected, resolvedWsId);
      useStore.getState().setOwnedDLC(nextOwnedList);
      setOwnedDLC(nextOwnedList);
      setCustomIdInput("");
      setCustomNameInput("");
      setCustomTypeInput("");
      setIsAddCustomOpen(false);
      bumpCatalogVersion();

      const msg = t(
        "dlc_custom_added_toast",
        "Added custom DLC pack {0} ({1}) and marked as owned.",
      )
        .replace("{0}", cleanName)
        .replace("{1}", cleanId);
      setStatus(msg);
      pushStatus(msg, "success");
    },
    [
      customIdInput,
      customNameInput,
      customTypeInput,
      resolvedWsId,
      setOwnedDLC,
      bumpCatalogVersion,
      t,
      setStatus,
      pushStatus,
    ],
  );

  const handleRemoveCustomDlc = useCallback(
    (dlcId: string) => {
      const id = dlcId.trim().toUpperCase();
      if (!id) return;
      const currentOverrides = getUserDlcOverrides(resolvedWsId);
      const currentDetected = getDetectedPhysicalDlc(resolvedWsId);
      saveUserDlcOverrides(
        {
          customCatalog: currentOverrides.customCatalog.filter((c) => c.id !== id),
          forceOwned: currentOverrides.forceOwned.filter((x) => x !== id),
          forceUnowned: currentOverrides.forceUnowned.filter((x) => x !== id),
        },
        resolvedWsId,
      );
      const nextOwnedList = applyUserDlcOverrides(currentDetected, resolvedWsId);
      useStore.getState().setOwnedDLC(nextOwnedList);
      setOwnedDLC(nextOwnedList);
      if (maskedSet.has(id)) {
        const nextMasked = (useStore.getState().maskedDLC || []).filter(
          (x: string) => String(x || "").trim().toUpperCase() !== id,
        );
        persistMaskedDlcList(nextMasked);
      }
      if (inspectingDlcId === id) {
        setInspectingDlcId(null);
      }
      bumpCatalogVersion();
    },
    [
      resolvedWsId,
      setOwnedDLC,
      maskedSet,
      persistMaskedDlcList,
      inspectingDlcId,
      bumpCatalogVersion,
    ],
  );

  const handleLaunchGameAction = useCallback(async () => {
    if (isLaunching) return;
    if (onLaunchGame) {
      onLaunchGame();
      return;
    }
    if (!isDesktop()) return;
    setIsLaunching(true);
    try {
      const coords: any = await invoke("get_saved_coordinates");
      const autoPurgeCaches =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("sanctuary_auto_purge_caches_on_launch") !== "false"
          : true;
      const msg = await invoke<string>("launch_game", {
        livePath: coords?.live_path || livePath || "",
        modsPath: coords?.mods_path || modsPath || "",
        disabledDlc: useStore.getState().maskedDLC,
        autoPurgeCaches,
        gameSchema: useStore.getState().activeGameSchema,
      });
      setStatus(t(msg, msg));
    } catch (err: any) {
      const errMsg = `${t("status_launch_failed", "Launch Failed")}: ${
        err?.message || String(err)
      }`;
      setStatus(errMsg);
      pushStatus(errMsg, "error");
    } finally {
      setIsLaunching(false);
    }
  }, [isLaunching, onLaunchGame, livePath, modsPath, setStatus, pushStatus, t]);

  const dispatchVaultDlcFilterAndClose = useCallback(
    (filterToken: string) => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("sanctuary-vault-filter-dlc", {
            detail: { filter: filterToken },
          }),
        );
      }
      onFilterVaultByDlc?.(filterToken);
      useStore.getState().setView("vault");
      setInspectingDlcId(null);
      setActiveCategoryKey(null);
      onClose();
    },
    [onFilterVaultByDlc, onClose],
  );

  const handleOpenCategory = useCallback(
    (group: DlcCategoryGroup) => {
      const q = categorySearchQuery.trim();
      const qNorm = q.toLowerCase().replace(/^#/, "");
      const matchesCategoryName =
        !qNorm || group.label.toLowerCase().includes(qNorm);

      let nextTab: DlcPanelTab = "OWNED";
      if (!matchesCategoryName && qNorm) {
        const matchedItems = group.items.filter(
          (it) =>
            it.id.toLowerCase().includes(qNorm) ||
            it.name.toLowerCase().includes(qNorm) ||
            (it.type && it.type.toLowerCase().includes(qNorm)),
        );
        if (matchedItems.length > 0) {
          if (matchedItems.some((it) => it.isOwned)) {
            nextTab = "OWNED";
          } else {
            nextTab = "UNOWNED";
          }
        }
        setPackSearchQuery(q);
      } else {
        if (group.ownedCount === 0 && group.notOwnedCount > 0) {
          nextTab = "UNOWNED";
        }
        setPackSearchQuery("");
      }

      setDlcPanelTab(nextTab);
      setActiveCategoryKey(group.key);
    },
    [categorySearchQuery],
  );

  const showLaunchButton = Boolean(onLaunchGame) || isDesktop();
  const activeMaskedLaunchCount = (localMaskedDlc || []).length;

  return (
    <>
      {/* =====================================================================
          PANEL 1 (MAIN PANEL): DLC OVERVIEW & CATEGORIES CARD GRID
      ===================================================================== */}
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        title={t("dlc_manager_title", "DLC Manager")}
        subtitle={t(
          "dlc_manager_subtitle",
          "Verify installed expansions, correct ownership, or disable DLC for launch & {Blueprint} checks",
        )}
        icon={t("icon_extension", "extension")}
        backdropZ="z-[124100]"
        panelZ="z-[124101]"
        widthClass="w-[95vw] md:w-[880px] lg:w-[980px]"
        isResizable={true}
        defaultWidth={940}
        headerActions={
          <>
            {isDesktop() && (
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t("icon_radar", "radar")}
                  tooltip={t("dlc_rescan_disk_btn", "Re-Scan Disk")}
                  disabled={isScanningDisk}
                  onClick={handleRescanDisk}
                />
              </PanelHeaderGroup>
            )}
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_add_circle", "add_circle")}
                tooltip={t("dlc_add_custom_btn", "Add Custom DLC")}
                isActive={isAddCustomOpen}
                onClick={() => setIsAddCustomOpen((prev) => !prev)}
              />
            </PanelHeaderGroup>
            {manualOverrideCount > 0 && (
              <PanelHeaderButton
                overflow={true}
                icon={t("icon_restart_alt", "restart_alt")}
                label={t(
                  "dlc_reset_overrides_btn",
                  "Reset Manual Ownership Overrides",
                )}
                onClick={handleResetAllOverrides}
              />
            )}
            {activeMaskedLaunchCount > 0 && (
              <PanelHeaderButton
                overflow={true}
                icon={t("icon_visibility", "visibility")}
                label={t("dlc_reenable_all_btn", "Re-Enable All Masked DLC")}
                onClick={handleClearAllMasked}
              />
            )}
          </>
        }
      >
        <div className="flex flex-col gap-5 pb-10">
          <SidePanelHeroCard
            icon={
              totalDisabledCount > 0
                ? t("icon_visibility_off", "visibility_off")
                : t("icon_extension", "extension")
            }
            overline={t("dlc_registry", "DLC Registry")}
            title={
              activeGameSchema?.display_name ||
              t("dlc_manager_hero_fallback_title", "Installed & Registered DLC")
            }
            description={t(
              "dlc_manager_categories_hero_desc",
              "{0} owned ({1} active, {2} disabled on launch) and {3} not owned across {4} registered DLC packs.",
            )
              .replace("{0}", String(totalOwnedCount))
              .replace("{1}", String(totalActiveCount))
              .replace("{2}", String(totalDisabledCount))
              .replace("{3}", String(totalNotOwnedCount))
              .replace("{4}", String(allDlcItems.length))}
            variant={totalDisabledCount > 0 ? "warning" : "accent"}
            badges={[
              {
                icon: t("icon_verified", "verified"),
                label: `${totalOwnedCount} ${t("dlc_filter_owned", "Owned")}`,
                colorClass: "text-[var(--success)]",
              },
            ]}
          >
            {/* Live Compiled CLI Launch-Mask Preview or Compatibility Simulation Notice */}
            <div className="rounded-xl px-3.5 py-2.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-1">
              {maskTemplate ? (
                <>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] flex items-center gap-1.5">
                      <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                        {t("icon_terminal", "terminal")}
                      </span>
                      {t(
                        "dlc_cli_preview_overline",
                        "Engine Launch CLI Mask Argument",
                      )}
                    </span>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                        {t("icon_bolt", "bolt")}
                      </span>
                      <span>
                        {t("dlc_cli_supported_chip", "Native Engine CLI")}
                      </span>
                    </span>
                  </div>
                  <code className="text-[11px] font-mono font-bold text-[var(--text)] break-all">
                    {compiledCliPreview ||
                      t(
                        "dlc_cli_none_masked_preview",
                        "No DLC masked — full owned expansion set will load on launch.",
                      )}
                  </code>
                </>
              ) : (
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <span className="material-symbols-outlined !text-[16px] text-[var(--warning)] shrink-0 mt-0.5">
                      {t("icon_science", "science")}
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)]">
                        {t(
                          "dlc_compat_sim_mode_title",
                          "Compatibility Simulation Mode Active",
                        )}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--subtext)] leading-snug">
                        {t(
                          "dlc_compat_sim_mode_desc",
                          "This game engine has no CLI DLC-disable argument configured. Turning off DLC below simulates missing expansions across {Vault} and {Blueprint} dependency checks.",
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Hero Action Bar: Re-Scan Disk, Add Custom DLC, Launch Game */}
            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto w-full pt-1">
              {isDesktop() && (
                <ActionButton
                  variant="glass"
                  icon={
                    isScanningDisk
                      ? t("icon_hourglass_empty", "hourglass_empty")
                      : t("icon_radar", "radar")
                  }
                  label={
                    isScanningDisk
                      ? t("dlc_rescanning_btn", "Scanning Disk...")
                      : t("dlc_rescan_disk_btn", "Re-Scan Disk")
                  }
                  disabled={isScanningDisk}
                  onClick={handleRescanDisk}
                />
              )}
              <ActionButton
                variant={isAddCustomOpen ? "accent" : "glass"}
                icon={
                  isAddCustomOpen
                    ? t("icon_expand_less", "expand_less")
                    : t("icon_add_circle", "add_circle")
                }
                label={t("dlc_add_custom_btn", "Add Custom DLC")}
                onClick={() => setIsAddCustomOpen((prev) => !prev)}
              />
              {showLaunchButton && (
                <ActionButton
                  variant={activeMaskedLaunchCount > 0 ? "warning" : "accent"}
                  icon={t("icon_rocket_launch", "rocket_launch")}
                  label={
                    activeMaskedLaunchCount > 0
                      ? t(
                          "dlc_launch_with_masked_btn",
                          "Launch with Selected DLC Off ({0})",
                        ).replace("{0}", String(activeMaskedLaunchCount))
                      : t("dlc_launch_game_btn", "Launch Game")
                  }
                  disabled={isLaunching}
                  onClick={handleLaunchGameAction}
                />
              )}
            </div>

            {/* Revealed Custom DLC Registration Glass Card Form */}
            {isAddCustomOpen && (
              <form
                onSubmit={handleAddCustomDlc}
                className="mt-1 rounded-2xl p-3.5 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3 animate-in fade-in slide-in-from-top-2 duration-200"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5">
                    <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                      {t("icon_add_circle", "add_circle")}
                    </span>
                    {t("dlc_add_custom_heading", "Add Custom DLC ID")}
                  </span>
                  <span className="text-[10px] font-medium text-[var(--subtext)] opacity-80">
                    {t(
                      "dlc_add_custom_hint",
                      "For unlisted, local, or storefront-specific packs",
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={customIdInput}
                    onChange={(e) => setCustomIdInput(e.target.value)}
                    placeholder={t(
                      "dlc_custom_id_neutral_ph",
                      "DLC ID (e.g. DLC_01)",
                    )}
                    className="w-full glass-surface rounded-xl px-3.5 h-10 text-xs font-mono font-bold uppercase text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)] transition-all placeholder:normal-case placeholder:opacity-45"
                  />
                  <input
                    type="text"
                    value={customNameInput}
                    onChange={(e) => setCustomNameInput(e.target.value)}
                    placeholder={t(
                      "dlc_custom_name_placeholder",
                      "Display Name (optional)",
                    )}
                    className="w-full glass-surface rounded-xl px-3.5 h-10 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)] transition-all placeholder:opacity-45"
                  />
                  <input
                    type="text"
                    list="sa-dlc-custom-category-types"
                    value={customTypeInput}
                    onChange={(e) => setCustomTypeInput(e.target.value)}
                    placeholder={t(
                      "dlc_custom_category_ph",
                      "Category / Type (optional)",
                    )}
                    className="w-full glass-surface rounded-xl px-3.5 h-10 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)] transition-all placeholder:opacity-45"
                  />
                  {existingCategoryTypes.length > 0 && (
                    <datalist id="sa-dlc-custom-category-types">
                      {existingCategoryTypes.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <ActionButton
                    type="button"
                    variant="glass"
                    icon={t("icon_close", "close")}
                    label={t("cancel", "Cancel")}
                    onClick={() => setIsAddCustomOpen(false)}
                    className="!py-2 !px-3.5 h-9"
                  />
                  <ActionButton
                    type="submit"
                    variant="accent"
                    icon={t("icon_add", "add")}
                    label={t("add", "Add")}
                    disabled={!customIdInput.trim()}
                    className="!py-2 !px-4 h-9"
                  />
                </div>
              </form>
            )}
          </SidePanelHeroCard>

          <ActionPill
            searchQuery={categorySearchQuery}
            setSearchQuery={setCategorySearchQuery}
            searchPlaceholder={t(
              "dlc_category_search_placeholder",
              "Filter DLC categories or jump by pack name / #ID...",
            )}
            actions={[
              ...(categorySearchQuery
                ? [
                    {
                      id: "clear_cat_search",
                      icon: t("icon_close", "close"),
                      label: t("clear", "Clear"),
                      onClick: () => setCategorySearchQuery(""),
                    },
                  ]
                : []),
              ...(isDesktop()
                ? [
                    {
                      id: "rescan_disk_pill",
                      icon: t("icon_radar", "radar"),
                      label: t("dlc_rescan_disk_btn", "Re-Scan Disk"),
                      onClick: () => {
                        void handleRescanDisk();
                      },
                    },
                  ]
                : []),
            ]}
          />

          {/* DLC Categories Card Grid (ZERO Flat Lists) */}
          {allDlcItems.length === 0 ? (
            <EmptyState
              icon={t("icon_extension_off", "extension_off")}
              title={t("dlc_empty_title", "No matching DLC packs found")}
              subtitle={t(
                "dlc_empty_subtitle",
                "Re-scan your game disk or add a custom DLC ID above to manage ownership and launch masking.",
              )}
              className="py-8"
            />
          ) : filteredCategoryGroups.length === 0 ? (
            <EmptyState
              icon={t("icon_search_off", "search_off")}
              title={t(
                "dlc_no_matching_categories",
                "No Matching DLC Categories",
              )}
              subtitle={t(
                "dlc_no_matching_categories_sub",
                "Clear your search filter or add a custom DLC pack above.",
              )}
              className="py-8"
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredCategoryGroups.map((group) => {
                const filterToken =
                  group.key === ALL_CATEGORIES_KEY
                    ? "ANY_DLC"
                    : `TYPE:${group.rawType}`;
                const packsWord =
                  group.items.length === 1
                    ? t("dlc_pack_singular", "Pack")
                    : t("dlc_packs_plural", "Packs");
                const modsWord =
                  group.modsCount === 1
                    ? t("term_mod", "{Mod}")
                    : t("term_mods", "{Mods}");

                return (
                  <UniversalCard
                    key={group.key}
                    layout="vertical-compact"
                    className="h-full"
                    onClick={() => handleOpenCategory(group)}
                    customIcon={
                      <DynamicArtifactPreviewBanner
                        data={{
                          displayName: group.label,
                          name: group.label,
                          category: t("dlc_registry", "DLC Registry"),
                          isCollection: true,
                          familyCount: group.items.length,
                          flavors: group.items.slice(0, 3).map((it) => ({
                            id: it.id,
                            displayName: it.name,
                            name: it.name,
                          })),
                          author:
                            activeGameSchema?.display_name ||
                            t("dlc_registry", "DLC Registry"),
                        }}
                        icon={group.icon}
                        compact={true}
                        heightClass="h-full"
                      />
                    }
                    imageOverlay={
                      <div className="flex items-center gap-1.5 flex-nowrap max-w-full overflow-hidden">
                        <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_inventory_2", "inventory_2")}
                          </span>
                          <span>
                            {group.items.length} {packsWord}
                          </span>
                        </span>
                        {group.modsCount > 0 && (
                          <span className={`${VAULT_CHIP_CLASS} truncate`}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)] shrink-0">
                              {t("icon_deployed_code", "deployed_code")}
                            </span>
                            <span className="truncate">
                              {group.modsCount} {modsWord}
                            </span>
                          </span>
                        )}
                      </div>
                    }
                    title={group.label}
                    subtitle={[
                      `${group.ownedCount} ${t("dlc_filter_owned", "Owned")}`,
                      `${group.activeCount} ${t("active", "Active")}`,
                      ...(group.disabledCount > 0
                        ? [
                            `${group.disabledCount} ${t(
                              "disabled",
                              "Disabled",
                            )}`,
                          ]
                        : []),
                      ...(group.notOwnedCount > 0
                        ? [
                            `${group.notOwnedCount} ${t(
                              "dlc_badge_masked_short",
                              "Masked",
                            )}`,
                          ]
                        : []),
                    ].join(" • ")}
                    footer={
                      <div className="flex items-center justify-between gap-2 w-full py-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatchVaultDlcFilterAndClose(filterToken);
                          }}
                          className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] inline-flex items-center gap-1.5 transition-all cursor-pointer"
                        >
                          <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                            {t("icon_filter_alt", "filter_alt")}
                          </span>
                          <span>
                            {t("dlc_filter_vault_btn", "Filter {Vault}")}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenCategory(group);
                          }}
                          className="ml-auto text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] group-hover/card:text-[var(--accent)] hover:text-[var(--accent)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <span>
                            {t("dlc_open_category_btn", "Open Category")}
                          </span>
                          <span className="material-symbols-outlined !text-[15px] transition-transform duration-200 group-hover/card:translate-x-0.5">
                            {t("icon_arrow_forward", "arrow_forward")}
                          </span>
                        </button>
                      </div>
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      </SidePanel>

      {/* =====================================================================
          PANEL 2 (SECONDARY DLC PANEL): 4 TABS OF DLC PACK CARDS
      ===================================================================== */}
      <SidePanel
        isOpen={isOpen && activeCategory !== null}
        onClose={() => {
          setInspectingDlcId(null);
          setActiveCategoryKey(null);
        }}
        title={
          activeCategory?.label || t("dlc_pack_list_heading", "DLC Packs")
        }
        subtitle={
          activeCategory
            ? `${activeCategory.ownedCount} ${t(
                "dlc_filter_owned",
                "Owned",
              )} • ${activeCategory.activeCount} ${t(
                "active",
                "Active",
              )} • ${activeCategory.disabledCount} ${t(
                "disabled",
                "Disabled",
              )} • ${activeCategory.notOwnedCount} ${t(
                "dlc_tab_masked_unowned",
                "Masked (Not Owned)",
              )}`
            : undefined
        }
        icon={activeCategory?.icon || t("icon_extension", "extension")}
        backdropZ="z-[124200]"
        panelZ="z-[124201]"
        widthClass="w-[95vw] md:w-[960px] lg:w-[1080px]"
        isResizable={true}
        defaultWidth={1040}
        headerActions={
          activeCategory ? (
            <>
              <PanelHeaderButton
                overflow={true}
                icon={t("icon_rocket_launch", "rocket_launch")}
                label={t(
                  "dlc_enable_all_owned_in_cat",
                  "Enable All Owned in Category",
                )}
                disabled={activeCategory.disabledCount === 0}
                onClick={() =>
                  handleSetCategoryLaunchState(activeCategory, true)
                }
              />
              <PanelHeaderButton
                overflow={true}
                icon={t("icon_visibility_off", "visibility_off")}
                label={t(
                  "dlc_disable_all_owned_in_cat",
                  "Disable All Owned in Category",
                )}
                disabled={activeCategory.activeCount === 0}
                onClick={() =>
                  handleSetCategoryLaunchState(activeCategory, false)
                }
              />
              {activeCategory.manualOverrideCount > 0 && (
                <PanelHeaderButton
                  overflow={true}
                  icon={t("icon_restart_alt", "restart_alt")}
                  label={t(
                    "dlc_reset_overrides_btn",
                    "Reset Manual Ownership Overrides",
                  )}
                  onClick={() => handleResetCategoryOverrides(activeCategory)}
                />
              )}
            </>
          ) : undefined
        }
      >
        {activeCategory && (
          <div className="flex flex-col gap-4 pb-10">
            <SidePanelHeroCard
              icon={activeCategory.icon || t("icon_extension", "extension")}
              overline={
                activeGameSchema?.display_name || t("dlc_registry", "DLC Registry")
              }
              title={activeCategory.label}
              description={t(
                "dlc_category_panel_desc",
                "Toggle pack ownership overrides or disable owned packs on launch without uninstalling files from disk.",
              )}
              badge={`${activeCategory.ownedCount}/${activeCategory.items.length} ${t(
                "dlc_filter_owned",
                "Owned",
              )}`}
              badgeIcon={t("icon_verified", "verified")}
              variant={activeCategory.disabledCount > 0 ? "warning" : "accent"}
            />

            {/* 4 SidePanelFilterBar Tabs (Owned, Active, Disabled, Masked (Not Owned)) */}
            <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-4 gap-2.5">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_verified", "verified")}
                label={t("dlc_filter_owned", "Owned")}
                number={activeCategory.ownedCount}
                colorClass="text-[var(--success)]"
                isActive={dlcPanelTab === "OWNED"}
                onClick={() => setDlcPanelTab("OWNED")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_rocket_launch", "rocket_launch")}
                label={t("active", "Active")}
                number={activeCategory.activeCount}
                colorClass="text-[var(--accent)]"
                isActive={dlcPanelTab === "ACTIVE"}
                onClick={() => setDlcPanelTab("ACTIVE")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_visibility_off", "visibility_off")}
                label={t("disabled", "Disabled")}
                number={activeCategory.disabledCount}
                colorClass={
                  activeCategory.disabledCount > 0
                    ? "text-[var(--warning)]"
                    : undefined
                }
                isActive={dlcPanelTab === "DISABLED"}
                onClick={() => setDlcPanelTab("DISABLED")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_block", "block")}
                label={t("dlc_tab_masked_unowned", "Masked (Not Owned)")}
                number={activeCategory.notOwnedCount}
                colorClass={
                  activeCategory.notOwnedCount > 0
                    ? "text-[var(--subtext)]"
                    : undefined
                }
                isActive={dlcPanelTab === "UNOWNED"}
                onClick={() => setDlcPanelTab("UNOWNED")}
              />
            </SidePanelFilterBar>

            <ActionPill
              searchQuery={packSearchQuery}
              setSearchQuery={setPackSearchQuery}
              searchPlaceholder={t(
                "dlc_search_placeholder",
                "Search DLC packs by name or ID...",
              )}
              actions={
                packSearchQuery
                  ? [
                      {
                        id: "clear_pack_search",
                        icon: t("icon_close", "close"),
                        label: t("clear", "Clear"),
                        onClick: () => setPackSearchQuery(""),
                      },
                    ]
                  : undefined
              }
            />

            {filteredSecondaryPacks.length === 0 ? (
              <EmptyState
                icon={
                  dlcPanelTab === "DISABLED"
                    ? t("icon_check_circle", "check_circle")
                    : t("icon_extension_off", "extension_off")
                }
                title={t("dlc_empty_title", "No matching DLC packs found")}
                subtitle={t(
                  "dlc_tab_empty_subtitle",
                  "Switch tabs above or adjust your search filter to inspect other DLC packs in this category.",
                )}
                className="py-8"
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredSecondaryPacks.map((item) => {
                  const packMods = modsByDlcId.get(item.id) || [];
                  const activeOnLaunch = item.isOwned && !item.isMasked;
                  const packModsWord =
                    packMods.length === 1
                      ? t("term_mod", "{Mod}")
                      : t("term_mods", "{Mods}");

                  return (
                    <UniversalCard
                      key={item.id}
                      layout="vertical-compact"
                      className="h-full"
                      isGhosted={!item.isOwned}
                      onClick={() => {
                        setDlcModsSearchQuery("");
                        setInspectingDlcId(item.id);
                      }}
                      customIcon={
                        <DynamicArtifactPreviewBanner
                          data={{
                            displayName: item.name,
                            name: item.name,
                            custom_type_code: item.id,
                            custom_sub_code: t("dlc_short", "DLC"),
                            category:
                              item.type || t("dlc_pack_generic", "DLC Pack"),
                            game_version: item.isOwned
                              ? activeOnLaunch
                                ? t("active", "Active")
                                : t("disabled", "Disabled")
                              : t("dlc_badge_masked_short", "Masked"),
                            subfolder:
                              activeGameSchema?.display_name ||
                              t("dlc_registry", "DLC Registry"),
                            author: item.id,
                            required_mods:
                              packMods.length > 0
                                ? packMods.map((m) => m.hash || m.name)
                                : undefined,
                          }}
                          icon={
                            !item.isOwned
                              ? t("icon_block", "block")
                              : item.isMasked
                                ? t("icon_visibility_off", "visibility_off")
                                : t("icon_verified", "verified")
                          }
                          compact={true}
                          heightClass="h-full"
                        />
                      }
                      imageOverlay={
                        <div className="flex items-center gap-1.5 flex-nowrap max-w-full overflow-hidden">
                          {item.isManualOverride ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleResetSingleOverride(item.id);
                              }}
                              className={`${VAULT_CHIP_CLASS} cursor-pointer hover:opacity-85 transition-opacity relative group/ovchip shrink-0`}
                            >
                              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                                {t("icon_tune", "tune")}
                              </span>
                              <span className="text-[var(--warning)]">
                                {t(
                                  "dlc_source_manual_override",
                                  "Manual Override",
                                )}
                              </span>
                              <HoverTooltip
                                title={t(
                                  "dlc_reset_single_override_tip",
                                  "Click to revert manual override to auto-detected disk state",
                                )}
                                variant="warning"
                              />
                            </button>
                          ) : item.isAutoDetected ? (
                            <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                                {t("icon_radar", "radar")}
                              </span>
                              <span>
                                {t("dlc_source_auto_detected", "Auto-Detected")}
                              </span>
                            </span>
                          ) : item.isCustom ? (
                            <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                {t("icon_edit_note", "edit_note")}
                              </span>
                              <span>
                                {t("dlc_source_custom_short", "Custom")}
                              </span>
                            </span>
                          ) : null}

                          {packMods.length > 0 && (
                            <span className={`${VAULT_CHIP_CLASS} truncate`}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)] shrink-0">
                                {t("icon_deployed_code", "deployed_code")}
                              </span>
                              <span className="text-[var(--text)] truncate">
                                {packMods.length} {packModsWord}
                              </span>
                            </span>
                          )}
                        </div>
                      }
                      actions={
                        item.isCustom ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveCustomDlc(item.id);
                            }}
                            className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] flex items-center justify-center text-[var(--danger)] transition-all cursor-pointer relative"
                          >
                            <span className="material-symbols-outlined !text-[14px]">
                              {t("icon_delete", "delete")}
                            </span>
                            <HoverTooltip
                              title={t("remove", "{Remove}")}
                              variant="danger"
                            />
                          </button>
                        ) : undefined
                      }
                      title={item.name}
                      subtitle={item.type || t("dlc_pack_generic", "DLC Pack")}
                      footer={
                        <div
                          className="grid grid-cols-2 gap-1.5 w-full py-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {/* Ownership Toggle Pill */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleOwned(item.id, !item.isOwned);
                            }}
                            className={`h-7 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 min-w-0 transition-all cursor-pointer ${
                              item.isOwned
                                ? "text-[var(--success)]"
                                : "text-[var(--subtext)] hover:text-[var(--text)]"
                            }`}
                          >
                            <span className="material-symbols-outlined !text-[13px] shrink-0">
                              {item.isOwned
                                ? t("icon_verified", "verified")
                                : t(
                                    "icon_radio_button_unchecked",
                                    "radio_button_unchecked",
                                  )}
                            </span>
                            <span className="truncate">
                              {item.isOwned
                                ? t("dlc_toggle_owned", "Owned")
                                : t("dlc_toggle_not_owned", "Not Owned")}
                            </span>
                          </button>

                          {/* Launch State Toggle Pill */}
                          <button
                            type="button"
                            disabled={!item.isOwned}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!item.isOwned) return;
                              handleToggleActiveOnLaunch(
                                item.id,
                                !activeOnLaunch,
                              );
                            }}
                            className={`h-7 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 min-w-0 transition-all ${
                              !item.isOwned
                                ? "text-[var(--subtext)] opacity-55 cursor-not-allowed"
                                : activeOnLaunch
                                  ? "text-[var(--accent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] cursor-pointer"
                                  : "text-[var(--warning)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] cursor-pointer"
                            }`}
                          >
                            <span className="material-symbols-outlined !text-[13px] shrink-0">
                              {!item.isOwned
                                ? t("icon_block", "block")
                                : activeOnLaunch
                                  ? t("icon_rocket_launch", "rocket_launch")
                                  : t("icon_visibility_off", "visibility_off")}
                            </span>
                            <span className="truncate">
                              {!item.isOwned
                                ? t("dlc_badge_masked_short", "Masked")
                                : activeOnLaunch
                                  ? t("active", "Active")
                                  : t("disabled", "Disabled")}
                            </span>
                          </button>
                        </div>
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </SidePanel>

      {/* =====================================================================
          PANEL 3 (TERTIARY DLC {MODS} PANEL): VAULT {MODS} REQUIRING THIS PACK
      ===================================================================== */}
      <SidePanel
        isOpen={isOpen && inspectingDlcModsPack !== null}
        onClose={() => setInspectingDlcId(null)}
        title={
          inspectingDlcModsPack
            ? `${inspectingDlcModsPack.name} — ${t("term_mods", "{Mods}")}`
            : t("term_mods", "{Mods}")
        }
        subtitle={
          inspectingDlcModsPack
            ? `#${inspectingDlcModsPack.id} • ${inspectingPackAllMods.length} ${
                inspectingPackAllMods.length === 1
                  ? t("term_mod", "{Mod}")
                  : t("term_mods", "{Mods}")
              }`
            : undefined
        }
        icon={t("icon_deployed_code", "deployed_code")}
        backdropZ="z-[124300]"
        panelZ="z-[124301]"
        widthClass="w-[95vw] md:w-[980px] lg:w-[1120px]"
        isResizable={true}
        defaultWidth={1100}
        headerActions={
          inspectingDlcModsPack ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_filter_alt", "filter_alt")}
                label={t("dlc_filter_in_vault_btn", "Filter in {Vault}")}
                tooltip={t("dlc_filter_in_vault_btn", "Filter in {Vault}")}
                variant="accent"
                onClick={() =>
                  dispatchVaultDlcFilterAndClose(
                    `DLC:${inspectingDlcModsPack.id}`,
                  )
                }
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        {inspectingDlcModsPack && (
          <div className="flex flex-col gap-4 pb-10">
            <ActionPill
              searchQuery={dlcModsSearchQuery}
              setSearchQuery={setDlcModsSearchQuery}
              searchPlaceholder={t(
                "dlc_mods_search_placeholder",
                "Search {Mods} requiring this DLC pack...",
              )}
              actions={[
                ...(dlcModsSearchQuery
                  ? [
                      {
                        id: "clear_dlc_mods_search",
                        icon: t("icon_close", "close"),
                        label: t("clear", "Clear"),
                        onClick: () => setDlcModsSearchQuery(""),
                      },
                    ]
                  : []),
                {
                  id: "open_in_vault",
                  icon: t("icon_filter_alt", "filter_alt"),
                  label: t("dlc_filter_in_vault_btn", "Filter in {Vault}"),
                  onClick: () =>
                    dispatchVaultDlcFilterAndClose(
                      `DLC:${inspectingDlcModsPack.id}`,
                    ),
                },
              ]}
            />

            {filteredInspectingPackMods.length === 0 ? (
              <EmptyState
                icon={t("icon_inventory_2", "inventory_2")}
                title={t("empty_title", "No matching {mods} found")}
                subtitle={t(
                  "dlc_mods_empty_sub",
                  "No {Vault} {mods} matched your current search for this DLC pack.",
                )}
                className="py-8"
              />
            ) : (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredInspectingPackMods
                    .slice(0, visibleModsLimit)
                    .map((mod: any, idx: number) => (
                      <ModCard
                        key={`${mod.hash || mod.dbId || mod.name || idx}`}
                        layout="compact"
                        compact={true}
                        hideHitBox={true}
                        mod={mod}
                        gameVersion={selectedVersion}
                        ownedDLC={ownedDLC}
                        maskedDLC={maskedDLC}
                        anarchyRules={anarchyRules}
                        isInActiveSet={isModInActiveBlueprint(mod)}
                        onSelect={() => openModDossier(mod)}
                        onInspectItem={(target: any) => openModDossier(target)}
                        onToggleSet={undefined as any}
                      />
                    ))}
                </div>

                {visibleModsLimit < filteredInspectingPackMods.length && (
                  <button
                    type="button"
                    onClick={() => setVisibleModsLimit((prev) => prev + 36)}
                    className="mx-auto px-5 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-xs font-black uppercase tracking-wider text-[var(--text)] hover:text-[var(--accent)] transition-all cursor-pointer"
                  >
                    {`${t("btn_load_more", "Load More")} (${
                      filteredInspectingPackMods.length - visibleModsLimit
                    })`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </SidePanel>
    </>
  );
}

export default DlcManagerSidePanel;
