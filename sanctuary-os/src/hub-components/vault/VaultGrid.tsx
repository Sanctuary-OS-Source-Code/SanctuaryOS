import React from 'react';
import { formatDisplayName, isScriptExtension, EmptyState, AccordionDrawer, stripPriorityTierPrefix, ActionPill, resolveModHighlanderSlot, HoverTooltip } from '../../shared';
import { ModCard } from '../../shared-components/ModCard';
import { useVirtualWindow } from '../../hooks/useVirtualWindow';
import { useStore } from '../../store';
import {
  ungroupLocalCollectionOrFamily,
  LOCAL_UNGROUP_CHANGED_EVENT,
} from '../../utils/localUngroupedCollections';
import {
  AtomicVaultIndex,
  areCoupledTwins,
  buildEquippedHighlanderMap,
  buildStaticAtomicVaultIndex,
  computeAutoEquipPeersForTarget,
  computeYeetCascadeForTarget,
  getCachedHighlanderSlot,
  isBetaBuildMod,
  toAffectedModItem,
} from '../../utils/atomicEquipLogic';

const EMPTY_ARRAY: any[] = [];

function DrawerFilterSection({ title, options, value, onChange, t }: any) {
  if (!options || options.length === 0) return null;
  return (
    <div className="flex flex-col mb-4 w-full last:mb-0">
      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2 px-1 flex items-center gap-2">
        {title}
        <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {options.map((opt: any) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
              className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${active ? "is-selected font-bold" : "font-semibold"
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

// Module-persisted VaultGrid static index & per-mod card state caches so switching
// between `Overview` (which unmounts `VaultGrid`) and grid tabs (`Vault`, `In Blueprint`,
// `Not Equipped`, `Archives`) hits 100% warm caches with 0ms rebuild latency.
let _persistedPhysicalCache: {
  modListIndex: any;
  displayModList: any;
  activeGameSchema: any;
  allPhysicalVaultMods: any[];
  staticAtomicIndex: ReturnType<typeof buildStaticAtomicVaultIndex>;
} | null = null;

let _persistedCompStateDeps: any[] | null = null;
let _persistedCardCompMap = new Map<object, any>();
let _persistedMissingReqsMap = new WeakMap<object, any[]>();
let _persistedReqStemMatchMap = new Map<string, any>();

function shallowDepsMatch(a: any[] | null, b: any[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

export const VaultGrid = React.memo(function VaultGrid(props: any) {
  const { vaultLayout = "standard", paginatedMods, t, playSets, activePlaySetIndex, activeGameSchema, anarchyRules, isBulkMode, selectedMods, setDrawerConfirmHash, toggleInActiveSet, isVersionMatch, selectedVersion, setMetaNameInput, setMetaAuthorInput, setMetaVersionInput, setMetaDescInput, setMetaImageInput, setMetaAllowWriteInput, setActiveDossier, equippedDisplayMods, modListIndex, dependencyGraph, uppercaseEquippedMods, localConflictsMemo = EMPTY_ARRAY, ownedDLC, maskedDLC, displayModList, supabase, setMetaUrlInput, applyConflictOverride, setActiveTier3Conflict, expandedFolder, setExpandedFolder, hideGhostCards, hasActiveFilters, onResetFilters, setSelectedMods, tier2Hashes } = props;
  const sourceMods: any[] = Array.isArray(props.allVisibleMods)
    ? props.allVisibleMods
    : Array.isArray(paginatedMods)
      ? paginatedMods
      : EMPTY_ARRAY;
  const localSets = Array.isArray(playSets) ? playSets : EMPTY_ARRAY;
  const lastClickedIndexRef = React.useRef<number | null>(null);
  const selectedModsSet = React.useMemo(
    () => new Set<string>(Array.isArray(selectedMods) ? selectedMods : []),
    [selectedMods]
  );

  React.useEffect(() => {
    if (!isBulkMode) {
      lastClickedIndexRef.current = null;
    }
  }, [isBulkMode]);

  const expandedModEntry = React.useMemo(() => {
    if (!expandedFolder) return null;
    for (let index = 0; index < sourceMods.length; index++) {
      const mod = sourceMods[index];
      const stableKey = String(mod?.hash || mod?.name || index);
      const legacyKey = `${mod?.hash || mod?.name}-${index}`;
      if (stableKey === expandedFolder || legacyKey === expandedFolder) {
        return { mod, index, mainKey: expandedFolder };
      }
    }
    return null;
  }, [expandedFolder, sourceMods]);

  const virtual = useVirtualWindow({
    count: sourceMods.length,
    estimateSize: vaultLayout === "list" ? 132 : vaultLayout === "compact" ? 276 : 302,
    gap: 22,
    overscan: 3,
    threshold: 24,
    pinnedIndex: expandedModEntry ? expandedModEntry.index : null,
  });

  const visibleModsSlice = React.useMemo(
    () =>
      virtual.isVirtualized
        ? sourceMods.slice(virtual.startIndex, virtual.endIndex)
        : sourceMods,
    [sourceMods, virtual.isVirtualized, virtual.startIndex, virtual.endIndex]
  );
  const [drawerSearchQuery, setDrawerSearchQuery] = React.useState("");
  const deferredDrawerSearch = React.useDeferredValue(drawerSearchQuery);
  const [drawerEquipFilter, setDrawerEquipFilter] = React.useState<"ALL" | "EQUIPPED" | "UNEQUIPPED">("ALL");
  const [drawerCategoryFilter, setDrawerCategoryFilter] = React.useState<string>("ALL");
  const [drawerStatusFilter, setDrawerStatusFilter] = React.useState<string>("ALL");
  const [drawerVisibleLimit, setDrawerVisibleLimit] = React.useState<number>(20);
  const drawerScrollRef = React.useRef<HTMLDivElement | null>(null);
  const drawerSentinelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setDrawerSearchQuery("");
    setDrawerEquipFilter("ALL");
    setDrawerCategoryFilter("ALL");
    setDrawerStatusFilter("ALL");
    setDrawerVisibleLimit(20);
  }, [expandedFolder]);

  React.useEffect(() => {
    setDrawerVisibleLimit(20);
  }, [deferredDrawerSearch, drawerEquipFilter, drawerCategoryFilter, drawerStatusFilter]);
  const archetypePeersByHash = React.useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (let i = 0; i < localSets.length; i++) {
      const arch = localSets[i]?.archetypes;
      if (!arch) continue;
      const group: string[] = [];
      if (arch.core) group.push(arch.core);
      if (Array.isArray(arch.twins)) group.push(...arch.twins.filter(Boolean));
      if (Array.isArray(arch.addons)) group.push(...arch.addons.filter(Boolean));
      if (group.length < 2) continue;
      for (let a = 0; a < group.length; a++) {
        const hA = group[a];
        let peers = map.get(hA);
        if (!peers) {
          peers = new Set<string>();
          map.set(hA, peers);
        }
        for (let b = 0; b < group.length; b++) {
          if (a !== b) peers.add(group[b]);
        }
      }
    }
    return map;
  }, [localSets]);
  const areArchetypes = React.useCallback((hash1: string, hash2: string) => {
    if (!hash1 || !hash2) return false;
    return archetypePeersByHash.get(hash1)?.has(hash2) || false;
  }, [archetypePeersByHash]);
  const activeSetMods = playSets?.[activePlaySetIndex]?.mods || EMPTY_ARRAY;
  const cleanedActiveSet = React.useMemo(() => {
    const s = new Set<string>();
    activeSetMods.forEach((m: string) => {
      if (!m || typeof m !== "string") return;
      s.add(m);
      const stripped = stripPriorityTierPrefix(m, activeGameSchema);
      if (stripped) s.add(stripped);
      const cleanFile = m.split(/[\\/]/).pop() || m;
      if (cleanFile) s.add(cleanFile);
    });
    return s;
  }, [activeSetMods, activeGameSchema]);

  // Pre-index all equipped mod identities & their declared conflicts ONCE in O(E) so per-card
  // `checkConflicts` performs O(1) hash lookups instead of O(Cards * Flavors * Equipped * Conflicts) regex scans.
  const equippedConflictIndex = React.useMemo(() => {
    const equippedByDbId = new Map<string, any>();
    const equippedByStem = new Map<string, any[]>();
    const reverseByTargetId = new Map<string, Array<{ mData: any; rank: number; note: string }>>();
    const reverseByTargetStem = new Map<string, Array<{ mData: any; rank: number; note: string }>>();

    const addStemMod = (stem: string, mData: any) => {
      if (!stem) return;
      let arr = equippedByStem.get(stem);
      if (!arr) {
        arr = [];
        equippedByStem.set(stem, arr);
      }
      arr.push(mData);
    };

    const addReverseHit = (
      map: Map<string, Array<{ mData: any; rank: number; note: string }>>,
      key: string,
      hit: { mData: any; rank: number; note: string }
    ) => {
      if (!key) return;
      let arr = map.get(key);
      if (!arr) {
        arr = [];
        map.set(key, arr);
      }
      arr.push(hit);
    };

    const list = Array.isArray(uppercaseEquippedMods) ? uppercaseEquippedMods : EMPTY_ARRAY;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const mData = item?.mData;
      if (!mData) continue;

      if (mData.dbId != null) {
        equippedByDbId.set(String(mData.dbId), mData);
      }
      const baseNoScript =
        item.emBaseNoScript ?? String(item.emBaseClean || "").replace(/_SCRIPT(S)?$/i, "");
      const dispNoScript =
        item.emDispNoScript ?? String(item.emDisp || "").replace(/_SCRIPT(S)?$/i, "");
      if (baseNoScript) addStemMod(baseNoScript, mData);
      if (dispNoScript && dispNoScript !== baseNoScript) addStemMod(dispNoScript, mData);

      if (Array.isArray(mData.conflicts) && mData.conflicts.length > 0) {
        for (let cIdx = 0; cIdx < mData.conflicts.length; cIdx++) {
          const c = mData.conflicts[cIdx];
          if (!c) continue;
          const rank = Number(c.severity_rank);
          if (rank !== 3 && rank !== 4) continue;
          const hit = {
            mData,
            rank,
            note: c.conflict_note || c.resolution_note || "",
          };
          if (c.enemy_id) {
            addReverseHit(reverseByTargetId, String(c.enemy_id), hit);
          }
          if (c.enemy_name) {
            const targetClean = String(c.enemy_name)
              .replace(/\.[^/.]+$/i, "")
              .toUpperCase()
              .replace(/_SCRIPT(S)?$/i, "");
            if (targetClean) {
              addReverseHit(reverseByTargetStem, targetClean, hit);
            }
          }
        }
      }
    }

    return { equippedByDbId, equippedByStem, reverseByTargetId, reverseByTargetStem };
  }, [uppercaseEquippedMods]);

  const checkConflicts = React.useCallback((mObj: any, targetCasualties: any[], targetTier3: any[]) => {
    if (!mObj) return;
    const mObjCleanN = (mObj.name || "").split(/[\\/]/).pop()?.replace(/\.[^/.]+$/i, "").toUpperCase() || "";
    const mObjBase = mObjCleanN.replace(/_SCRIPT(S)?$/i, "");
    const mObjDispUpper = mObj.displayName ? String(mObj.displayName).toUpperCase() : "";
    const { equippedByDbId, equippedByStem, reverseByTargetId, reverseByTargetStem } =
      equippedConflictIndex;

    // 1. Outgoing conflicts declared on `mObj` -> O(1) lookup against equipped maps
    if (Array.isArray(mObj.conflicts) && mObj.conflicts.length > 0) {
      for (let i = 0; i < mObj.conflicts.length; i++) {
        const c = mObj.conflicts[i];
        if (!c) continue;
        const rank = Number(c.severity_rank);
        if (rank !== 3 && rank !== 4) continue;

        let matchObj: any = c.enemy_id ? equippedByDbId.get(String(c.enemy_id)) : undefined;
        if (!matchObj && c.enemy_name) {
          const targetClean = String(c.enemy_name)
            .replace(/\.[^/.]+$/i, "")
            .toUpperCase()
            .replace(/_SCRIPT(S)?$/i, "");
          if (targetClean) {
            const candidates = equippedByStem.get(targetClean);
            if (candidates && candidates.length > 0) {
              matchObj = candidates[0];
            }
          }
        }
        if (matchObj && !areArchetypes(mObj.hash, matchObj.hash)) {
          const entry = {
            name: matchObj.displayName || matchObj.name,
            rawName: matchObj.name,
            note: c.conflict_note || c.resolution_note || "",
          };
          if (rank === 4) targetCasualties.push(entry);
          else targetTier3.push(entry);
        }
      }
    }

    // 2. Incoming conflicts declared on equipped mods targeting `mObj` -> O(1) reverse-index lookup
    const seenIncoming = new Set<any>();
    const processIncomingHits = (
      hits: Array<{ mData: any; rank: number; note: string }> | undefined
    ) => {
      if (!hits) return;
      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        if (seenIncoming.has(hit)) continue;
        seenIncoming.add(hit);
        const mData = hit.mData;
        if (!mData || areArchetypes(mObj.hash, mData.hash)) continue;
        const entry = {
          name: mData.displayName || mData.name,
          rawName: mData.name,
          note: hit.note,
        };
        if (hit.rank === 4) targetCasualties.push(entry);
        else if (hit.rank === 3) targetTier3.push(entry);
      }
    };

    if (mObj.dbId != null) {
      processIncomingHits(reverseByTargetId.get(String(mObj.dbId)));
    }
    if (mObjBase) {
      processIncomingHits(reverseByTargetStem.get(mObjBase));
    }
    if (mObjDispUpper && mObjDispUpper !== mObjBase) {
      processIncomingHits(reverseByTargetStem.get(mObjDispUpper));
    }

    // 3. Optional local heuristic scan overlaps (only runs when non-empty)
    if (Array.isArray(localConflictsMemo) && localConflictsMemo.length > 0) {
      const mObjClean = String(mObj.name || "").toUpperCase();
      for (let i = 0; i < localConflictsMemo.length; i++) {
        const lc = localConflictsMemo[i];
        const isMObjA =
          mObjClean.includes(lc.modAUpper) ||
          mObjDispUpper.includes(lc.modAUpper) ||
          lc.modAUpper.includes(mObjClean);
        const isMObjB =
          mObjClean.includes(lc.modBUpper) ||
          mObjDispUpper.includes(lc.modBUpper) ||
          lc.modBUpper.includes(mObjClean);

        if (isMObjA || isMObjB) {
          const targetEnemy = isMObjA ? lc.modBUpper : lc.modAUpper;
          const matchItem = uppercaseEquippedMods.find(
            (item: any) =>
              item.emClean.includes(targetEnemy) ||
              item.emDisp.includes(targetEnemy) ||
              targetEnemy.includes(item.emClean)
          );
          if (matchItem) {
            const matchObj = matchItem.mData;
            const targetRank = Number(lc.severity_rank);
            const isWinnerMObj =
              mObj._originalSetName?.toLowerCase().startsWith("sanctuary") ||
              mObj.name?.toLowerCase().startsWith("sanctuary");
            const isWinnerEnemy =
              matchObj._originalSetName?.toLowerCase().startsWith("sanctuary") ||
              matchObj.name?.toLowerCase().startsWith("sanctuary");
            if (isWinnerMObj || isWinnerEnemy || areArchetypes(mObj.hash, matchObj.hash)) continue;

            const entry = {
              name: matchObj.displayName || matchObj.name,
              rawName: matchObj.name,
              note: lc.resolution_note || "Local Scan Detects Tuning Overlap",
            };
            if (targetRank === 4) targetCasualties.push(entry);
            else if (targetRank === 3) targetTier3.push(entry);
          }
        }
      }
    }
  }, [equippedConflictIndex, uppercaseEquippedMods, localConflictsMemo, areArchetypes]);

  const { allPhysicalVaultMods, staticAtomicIndex } = React.useMemo(() => {
    if (
      _persistedPhysicalCache &&
      _persistedPhysicalCache.modListIndex === modListIndex &&
      _persistedPhysicalCache.displayModList === displayModList &&
      _persistedPhysicalCache.activeGameSchema === activeGameSchema
    ) {
      return {
        allPhysicalVaultMods: _persistedPhysicalCache.allPhysicalVaultMods,
        staticAtomicIndex: _persistedPhysicalCache.staticAtomicIndex,
      };
    }
    const out: any[] = [];
    const seen = new Set<string>();
    const byNameMap: Map<string, any> | undefined = modListIndex?.byName;
    if (byNameMap && typeof byNameMap.forEach === "function") {
      byNameMap.forEach((m: any) => {
        if (m && !m.isVirtual && m.name && !seen.has(m.name)) {
          seen.add(m.name);
          out.push(m);
        }
      });
    }
    if (Array.isArray(displayModList)) {
      displayModList.forEach((dm: any) => {
        if (!dm) return;
        if (dm.isVirtual && Array.isArray(dm.flavors)) {
          dm.flavors.forEach((fl: any) => {
            if (fl && !fl.isVirtual && fl.name && !seen.has(fl.name)) {
              seen.add(fl.name);
              out.push(fl);
            }
          });
        } else if (!dm.isVirtual && dm.name && !seen.has(dm.name)) {
          seen.add(dm.name);
          out.push(dm);
        }
      });
    }
    const builtStatic = buildStaticAtomicVaultIndex(out, activeGameSchema);
    _persistedPhysicalCache = {
      modListIndex,
      displayModList,
      activeGameSchema,
      allPhysicalVaultMods: out,
      staticAtomicIndex: builtStatic,
    };
    return { allPhysicalVaultMods: out, staticAtomicIndex: builtStatic };
  }, [modListIndex, displayModList, activeGameSchema]);

  const handleInspectModTarget = React.useCallback(
    async (target: any) => {
      const unwrapped =
        typeof target === "object" && target !== null && target.targetMod
          ? target.targetMod
          : target;
      const name =
        typeof unwrapped === "string"
          ? unwrapped
          : unwrapped?.rawName || unwrapped?.name || unwrapped?.id || unwrapped?.hash;
      let foundMod =
        typeof unwrapped === "object" && unwrapped !== null && unwrapped.hash && unwrapped.name
          ? unwrapped
          : null;

      if (!foundMod && name) {
        foundMod =
          modListIndex?.byHash?.get(name) ||
          modListIndex?.byName?.get(name) ||
          modListIndex?.byDbId?.get(String(name)) ||
          modListIndex?.byInterchangeableId?.get(String(name));
      }

      if (!foundMod && Array.isArray(displayModList) && name) {
        for (const m of displayModList) {
          if (m?.name === name || m?.id === name || m?.hash === name || m?.displayName === name) {
            foundMod = m;
            break;
          }
          if (Array.isArray(m?.flavors)) {
            const sub = m.flavors.find(
              (f: any) =>
                f?.name === name ||
                f?.hash === name ||
                f?.dbId === name ||
                f?.displayName === name
            );
            if (sub) {
              foundMod = sub;
              break;
            }
          }
        }
      }

      if (!foundMod && supabase && name) {
        try {
          const targetId =
            typeof unwrapped === "object" ? unwrapped?.id || unwrapped?.dbId : null;
          let query = supabase.from("mods").select("*");
          if (targetId && /^[0-9a-f]{8}-/i.test(String(targetId))) {
            query = query.eq("id", targetId);
          } else {
            query = query.ilike("name", `%${name}%`).limit(1);
          }
          const { data } = await query.single();
          if (data) {
            foundMod = { ...data, dbId: data.id, isNexusView: true };
          }
        } catch {
          // Fall back to stub below
        }
      }

      if (!foundMod) {
        foundMod = { name: String(name || ""), isStub: true, displayName: String(name || "") };
      }
      setMetaNameInput(foundMod.displayName || foundMod.name);
      setMetaAuthorInput(foundMod.author || "");
      setMetaDescInput(foundMod.description || "");
      setMetaImageInput(foundMod.image_url || foundMod.imageUrl || "");
      if (setMetaUrlInput) setMetaUrlInput(foundMod.url || "");
      if (setMetaVersionInput) {
        setMetaVersionInput(foundMod.latest_version || foundMod.version || "");
      }
      setMetaAllowWriteInput(foundMod.allow_write || false);
      setActiveDossier(foundMod);
    },
    [
      modListIndex,
      displayModList,
      supabase,
      setMetaNameInput,
      setMetaAuthorInput,
      setMetaDescInput,
      setMetaImageInput,
      setMetaUrlInput,
      setMetaVersionInput,
      setMetaAllowWriteInput,
      setActiveDossier,
    ]
  );

  const handleResolveTier3Conflict = React.useCallback(
    (_e: any, t3List: any[], m: any, winnerName?: string) => {
      if (t3List && t3List.length > 0) {
        const rival = t3List[0];
        const modA = m.name;
        const modB = rival.rawName || rival.name;
        const modPair = `${modA} <<<<<->>>>> ${modB}`;

        if (winnerName) {
          if (winnerName === modA) {
            toggleInActiveSet(modB, false, false, true, { confirmedAlert: true });
            toggleInActiveSet(modA, false, false, true, { confirmedAlert: true });
            applyConflictOverride(modA, modPair, playSets[activePlaySetIndex]?.name);
          } else {
            toggleInActiveSet(modA, false, false, true, { confirmedAlert: true });
            toggleInActiveSet(modB, false, false, true, { confirmedAlert: true });
            applyConflictOverride(modB, modPair, playSets[activePlaySetIndex]?.name);
          }
        } else {
          toggleInActiveSet(modA, false, false, true, { confirmedAlert: true });
          setActiveTier3Conflict({
            mod_pair: modPair,
            modA,
            modB,
            severity_rank: 3,
          });
        }
      } else {
        toggleInActiveSet(m.name, false, false, true, { confirmedAlert: true });
      }
    },
    [toggleInActiveSet, applyConflictOverride, playSets, activePlaySetIndex, setActiveTier3Conflict]
  );

  const equippedHighlanderMap = React.useMemo(
    () =>
      buildEquippedHighlanderMap(
        Array.isArray(equippedDisplayMods) ? equippedDisplayMods : [],
        activeGameSchema
      ),
    [equippedDisplayMods, activeGameSchema]
  );

  const atomicIndex = React.useMemo<AtomicVaultIndex>(
    () => ({
      ...staticAtomicIndex,
      ...equippedHighlanderMap,
    }),
    [staticAtomicIndex, equippedHighlanderMap]
  );

  // Module-persisted per-card computation cache across scroll AND tab switches (Overview <-> Grid)
  const { computationCache, missingReqsCache, reqStemMatchCache } = React.useMemo(() => {
    const nextDeps = [
      activeSetMods,
      equippedDisplayMods,
      allPhysicalVaultMods,
      modListIndex,
      localSets,
      anarchyRules,
      localConflictsMemo,
      uppercaseEquippedMods,
      activeGameSchema,
      ownedDLC,
      maskedDLC,
      selectedVersion,
      tier2Hashes,
      t,
    ];
    if (!shallowDepsMatch(_persistedCompStateDeps, nextDeps)) {
      _persistedCompStateDeps = nextDeps;
      _persistedCardCompMap = new Map();
      _persistedMissingReqsMap = new WeakMap();
      _persistedReqStemMatchMap = new Map();
    }
    return {
      computationCache: _persistedCardCompMap,
      missingReqsCache: _persistedMissingReqsMap,
      reqStemMatchCache: _persistedReqStemMatchMap,
    };
  }, [
    activeSetMods,
    equippedDisplayMods,
    allPhysicalVaultMods,
    modListIndex,
    localSets,
    anarchyRules,
    localConflictsMemo,
    uppercaseEquippedMods,
    activeGameSchema,
    ownedDLC,
    maskedDLC,
    selectedVersion,
    tier2Hashes,
    t,
  ]);

  const resolveStemSubstringMatch = React.useCallback(
    (upperStem: string, excludeHash?: string) => {
      const cacheKey = excludeHash ? `${upperStem}::${excludeHash}` : upperStem;
      if (reqStemMatchCache.has(cacheKey)) {
        return reqStemMatchCache.get(cacheKey);
      }
      const spaced = upperStem.replace(/_/g, " ");
      const found =
        modListIndex.namesAndDisplayNames.find(
          (n: any) =>
            (!excludeHash || n.hash !== excludeHash) &&
            (n.displayNameUpper.includes(upperStem) ||
              n.displayNameSpaced.includes(spaced))
        )?.orig ?? null;
      reqStemMatchCache.set(cacheKey, found);
      return found;
    },
    [modListIndex, reqStemMatchCache]
  );

  const getMissingReqsForSingleMod = React.useCallback(
    (m: any): any[] => {
      if (!m || typeof m !== "object") return [];
      const cached = missingReqsCache.get(m);
      if (cached !== undefined) return cached;

      const modReqs: any[] = [];
      missingReqsCache.set(m, modReqs);
      const pushMissing = (reqOrStr: any, fallbackUrl?: string) => {
        const isObj = typeof reqOrStr === "object";
        const id = isObj ? reqOrStr.name || reqOrStr.id : reqOrStr;
        const finalUrl = isObj ? reqOrStr.url || reqOrStr.link : fallbackUrl;
        if (!modReqs.some((r: any) => r.id === id)) {
          modReqs.push({ id, url: finalUrl });
        }
      };

      const extRegex = atomicIndex.extRegex;

      if (m.requirements) {
        m.requirements.forEach((req: any) => {
          const reqIdStr = typeof req === "string" ? req : req.id || req.dbId;
          const reqName = typeof req === "string" ? req : req.name;
          const reqBaseName = reqName
            ?.split(/[\\/]/)
            .pop()
            ?.replace(extRegex, "")
            .toUpperCase();
          const isReqNumeric = !isNaN(Number(reqName));

          let match = null;
          if (reqIdStr) {
            match =
              modListIndex.byDbId.get(String(reqIdStr)) ||
              modListIndex.byHash.get(reqIdStr) ||
              modListIndex.byInterchangeableId.get(String(reqIdStr));
          }
          if (!match && !isReqNumeric && reqBaseName) {
            match = resolveStemSubstringMatch(reqBaseName);
          }

          if (!match) pushMissing(req);
        });
      }
      if (m.twins) {
        m.twins.forEach((twin: any) => {
          const twinId = typeof twin === "string" ? twin : twin.id || twin.dbId;
          const twinName = typeof twin === "string" ? twin : twin.name;
          const twinBaseName = twinName
            ?.split(/[\\/]/)
            .pop()
            ?.replace(extRegex, "")
            .toUpperCase();
          const isTwinNumeric = !isNaN(Number(twinName));

          let match = null;
          if (twinId) match = modListIndex.byDbId.get(String(twinId));
          if (!match && twinId) match = modListIndex.byHash.get(twinId);
          if (!match && twinId) match = modListIndex.byInterchangeableId.get(String(twinId));

          if (match && match.hash === m.hash) match = null;

          if (!match && !isTwinNumeric && twinBaseName) {
            match = resolveStemSubstringMatch(twinBaseName, m.hash);
          }

          if (!match) pushMissing(twin);
        });
      }

      return modReqs;
    },
    [atomicIndex, modListIndex, missingReqsCache, resolveStemSubstringMatch]
  );

  const computeCardState = React.useCallback(
    (mod: any) => {
      const isNameEquipped = (n: string) => cleanedActiveSet.has(n);
      const sharedExtRegex = atomicIndex.extRegex;
      const isEquipped = mod.isParent
        ? (mod.flavors || []).some((f: any) => cleanedActiveSet.has(f.name))
        : cleanedActiveSet.has(mod.name);

      let casualties: any[] = [];
      let swapList: any[] = [];
      let autoEquipList: any[] = [];
      let tier3List: any[] = [];
      let isFlavorSwapCard = false;
      let isBetaSwapCard = false;
      let exclusiveSlotName: string | undefined = undefined;

      if (isEquipped) {
        if (anarchyRules?.intercept !== false) {
          casualties = computeYeetCascadeForTarget({
            targetMod: mod,
            equippedPhysicalMods: equippedDisplayMods,
            atomicIndex,
            activeGameSchema,
            playSets: localSets,
            familyRulesEnabled: anarchyRules?.family !== false,
            dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
          });
        }
      } else {
        autoEquipList = computeAutoEquipPeersForTarget({
          targetMod: mod,
          allPhysicalMods: allPhysicalVaultMods,
          isModNameEquipped: isNameEquipped,
          atomicIndex,
          activeGameSchema,
          playSets: localSets,
          familyRulesEnabled: anarchyRules?.family !== false,
          dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
        });

        const swapCasualties: any[] = [];
        const conflictCasualties: any[] = [];
        const cardSlot =
          getCachedHighlanderSlot(mod) ||
          (mod.isVirtual && Array.isArray(mod.flavors)
            ? (() => {
                for (let fIdx = 0; fIdx < mod.flavors.length; fIdx++) {
                  const flSlot = getCachedHighlanderSlot(mod.flavors[fIdx]);
                  if (flSlot) return flSlot;
                }
                return null;
              })()
            : null);

        if (anarchyRules?.highlander !== false) {
          const myBaseFam = String(mod.baseFamilyId || mod.familyId || mod.dbId || "")
            .split("@")[0]
            .toLowerCase();
          const seenRivalKeys = new Set<string>();
          const rivalCandidates: any[] = [];
          const seenCandidates = new Set<any>();
          const addCandidates = (list: any[] | undefined) => {
            if (!list) return;
            for (let i = 0; i < list.length; i++) {
              const cand = list[i];
              if (cand && !seenCandidates.has(cand)) {
                seenCandidates.add(cand);
                rivalCandidates.push(cand);
              }
            }
          };
          if (cardSlot?.key) {
            addCandidates(equippedHighlanderMap.bySlotKey.get(cardSlot.key));
          }
          if (!mod.isVirtual && myBaseFam) {
            addCandidates(equippedHighlanderMap.byBaseFamily.get(myBaseFam));
          }
          if (!mod.isVirtual && mod.communityGroupId != null) {
            addCandidates(
              equippedHighlanderMap.byCommunityGroupId.get(String(mod.communityGroupId))
            );
          }

          for (let i = 0; i < rivalCandidates.length; i++) {
            const m = rivalCandidates[i];
            if (!m || m.name === mod.name) continue;
            if (
              !mod.isVirtual &&
              areCoupledTwins(mod, m, {
                activeGameSchema,
                playSets: localSets,
                extRegex: sharedExtRegex,
              })
            ) {
              continue;
            }
            const mSlot =
              equippedHighlanderMap.slotByModName.get(m.name) ??
              getCachedHighlanderSlot(m);
            const mBaseFam = String(m.baseFamilyId || m.familyId || m.dbId || "")
              .split("@")[0]
              .toLowerCase();
            const isSlotRival = Boolean(
              cardSlot &&
                mSlot &&
                mSlot.key === cardSlot.key &&
                (!myBaseFam || !mBaseFam || mBaseFam !== myBaseFam)
            );
            const isFlavorRival = Boolean(
              !mod.isVirtual &&
                mod.relationshipType === "flavor" &&
                m.relationshipType === "flavor" &&
                myBaseFam &&
                mBaseFam === myBaseFam
            );
            const isCommGroupRival = Boolean(
              !mod.isVirtual &&
                mod.communityGroupId != null &&
                m.communityGroupId != null &&
                String(mod.communityGroupId) === String(m.communityGroupId)
            );
            const isBetaRival = Boolean(
              !mod.isVirtual &&
                !mod._ungroupedFamilyId &&
                !m._ungroupedFamilyId &&
                isBetaBuildMod(mod) !== isBetaBuildMod(m) &&
                myBaseFam &&
                mBaseFam === myBaseFam
            );

            if (isSlotRival || isFlavorRival || isCommGroupRival || isBetaRival) {
              const dedupKey = isSlotRival ? mBaseFam || m.name : m.name;
              if (seenRivalKeys.has(dedupKey)) continue;
              seenRivalKeys.add(dedupKey);
              isFlavorSwapCard = true;
              if (isBetaRival || isBetaBuildMod(mod)) isBetaSwapCard = true;
              if (isSlotRival && cardSlot?.name) exclusiveSlotName = cardSlot.name;
              swapCasualties.push(
                toAffectedModItem(
                  {
                    ...m,
                    displayName: isSlotRival
                      ? m._parentDisplayName || m.displayName || m.name
                      : m.displayName || m.name,
                  },
                  isSlotRival
                    ? "swap_highlander"
                    : isBetaRival
                      ? "swap_beta"
                      : "swap_flavor",
                  { slotLabel: isSlotRival ? cardSlot?.name : undefined }
                )
              );
            }
          }
        }

        if (anarchyRules?.intercept !== false) {
          checkConflicts(mod, conflictCasualties, tier3List);
          if (mod.isVirtual && mod.flavors) {
            mod.flavors.forEach((f: any) => checkConflicts(f, conflictCasualties, tier3List));
          }
        } else {
          const dummyFatal: any[] = [];
          checkConflicts(mod, dummyFatal, tier3List);
          if (mod.isVirtual && mod.flavors) {
            mod.flavors.forEach((f: any) => checkConflicts(f, dummyFatal, tier3List));
          }
        }

        swapList = swapCasualties;
        casualties = Array.from(
          new Map(
            conflictCasualties.map((item: any) => [item.rawName || item.name || item, item])
          ).values()
        );
        tier3List = Array.from(
          new Map(
            tier3List.map((item: any) => [item.rawName || item.name || item, item])
          ).values()
        );
      }

      const missingReqs: any[] = [];
      const appendReqs = (m: any) => {
        const list = getMissingReqsForSingleMod(m);
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          if (!missingReqs.some((existing) => existing.id === r.id)) {
            missingReqs.push(r);
          }
        }
      };
      appendReqs(mod);
      if (mod.isVirtual && mod.flavors) {
        mod.flavors.forEach(appendReqs);
      }

      return {
        isEquipped,
        casualties,
        swapList,
        autoEquipList,
        tier3List,
        isFlavorSwapCard,
        isBetaSwapCard,
        exclusiveSlotName,
        missingReqs,
      };
    },
    [
      cleanedActiveSet,
      atomicIndex,
      equippedHighlanderMap,
      anarchyRules,
      equippedDisplayMods,
      activeGameSchema,
      localSets,
      allPhysicalVaultMods,
      checkConflicts,
      getMissingReqsForSingleMod,
    ]
  );

  const resolveFlavorCategory = React.useCallback((flavor: any): string => {
    const explicitCat = String(
      flavor?.category_override || flavor?.category || flavor?.subType || ""
    ).trim();
    if (
      explicitCat &&
      !/^(package|script|collection|folder|local|unknown|mod|module|artifact)$/i.test(explicitCat)
    ) {
      return explicitCat;
    }
    if (isScriptExtension(String(flavor?.name || flavor?.file_extension || ""), activeGameSchema)) {
      return "Script";
    }
    return explicitCat || "Module";
  }, [activeGameSchema]);

  const availableDrawerCategories = React.useMemo(() => {
    const flavors = expandedModEntry?.mod?.flavors || [];
    const set = new Set<string>();
    for (let i = 0; i < flavors.length; i++) {
      const cat = resolveFlavorCategory(flavors[i]);
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expandedModEntry, resolveFlavorCategory]);

  const filteredDrawerFlavors = React.useMemo(() => {
    const mod = expandedModEntry?.mod;
    if (!mod) return [];
    const flavors = Array.isArray(mod.flavors) ? mod.flavors : [];
    const normQuery = deferredDrawerSearch
      .trim()
      .toLowerCase()
      .replace(/[_.\-/\\]+/g, " ")
      .replace(/\s+/g, " ");

    return flavors.filter((flavor: any) => {
      const isEquipped = cleanedActiveSet.has(flavor.name);
      if (drawerEquipFilter === "EQUIPPED" && !isEquipped) return false;
      if (drawerEquipFilter === "UNEQUIPPED" && isEquipped) return false;

      if (drawerCategoryFilter !== "ALL") {
        const cat = resolveFlavorCategory(flavor);
        if (cat.toLowerCase() !== drawerCategoryFilter.toLowerCase()) return false;
      }

      if (drawerStatusFilter !== "ALL") {
        const rawStatus = String(flavor.status || "").toLowerCase();
        const isLocalOnly =
          !flavor.dbId ||
          rawStatus === "local" ||
          rawStatus === "unverified" ||
          String(flavor.version || "").toLowerCase() === "v.local";
        if (drawerStatusFilter === "UNVERIFIED") {
          if (!isLocalOnly) return false;
        } else if (rawStatus !== drawerStatusFilter.toLowerCase()) {
          return false;
        }
      }

      if (normQuery) {
        const disp = formatDisplayName(flavor.displayName || flavor.name || "")
          .toLowerCase()
          .replace(/[_.\-/\\]+/g, " ");
        const rawName = String(flavor.name || "")
          .toLowerCase()
          .replace(/[_.\-/\\]+/g, " ");
        const auth = String(flavor.author || mod.author || "")
          .toLowerCase()
          .replace(/[_.\-/\\]+/g, " ");
        const catStr = resolveFlavorCategory(flavor).toLowerCase();
        if (
          !disp.includes(normQuery) &&
          !rawName.includes(normQuery) &&
          !auth.includes(normQuery) &&
          !catStr.includes(normQuery)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    expandedModEntry,
    deferredDrawerSearch,
    drawerEquipFilter,
    drawerCategoryFilter,
    drawerStatusFilter,
    cleanedActiveSet,
    resolveFlavorCategory,
  ]);

  const visibleDrawerFlavors = React.useMemo(
    () =>
      filteredDrawerFlavors.length > drawerVisibleLimit
        ? filteredDrawerFlavors.slice(0, drawerVisibleLimit)
        : filteredDrawerFlavors,
    [filteredDrawerFlavors, drawerVisibleLimit]
  );

  React.useEffect(() => {
    if (drawerVisibleLimit >= filteredDrawerFlavors.length) return;
    const node = drawerSentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          React.startTransition(() => {
            setDrawerVisibleLimit((prev) =>
              Math.min(filteredDrawerFlavors.length, prev + 25)
            );
          });
        }
      },
      { root: drawerScrollRef.current, rootMargin: "320px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawerVisibleLimit, filteredDrawerFlavors.length, expandedFolder]);

  const hasActiveDrawerFilters =
    drawerEquipFilter !== "ALL" ||
    drawerCategoryFilter !== "ALL" ||
    drawerStatusFilter !== "ALL";

  const drawerFilterPopoverContent = React.useMemo(
    () => (
      <div className="flex flex-col w-[440px] p-4 max-w-[calc(100vw-40px)] text-left">
        <DrawerFilterSection
          t={t}
          title={t("blueprint", "{Blueprint}")}
          value={drawerEquipFilter}
          onChange={(val: "ALL" | "EQUIPPED" | "UNEQUIPPED") =>
            setDrawerEquipFilter(val)
          }
          options={[
            { id: "ALL", label: t("filter_all", "All") },
            {
              id: "EQUIPPED",
              label: t("filter_in_blueprint", "In {Blueprint}"),
            },
            {
              id: "UNEQUIPPED",
              label: t("filter_not_equipped", "Not Equipped"),
            },
          ]}
        />

        {availableDrawerCategories.length > 1 && (
          <DrawerFilterSection
            t={t}
            title={t("filter_category", "Filter Category")}
            value={drawerCategoryFilter}
            onChange={(val: string) => setDrawerCategoryFilter(val)}
            options={[
              { id: "ALL", label: t("filter_all", "All") },
              ...availableDrawerCategories.map((cat) => ({
                id: cat,
                label:
                  cat === "Script"
                    ? t("type_script", "Script")
                    : cat === "Module" || cat === "Package"
                      ? t("type_package", "Module")
                      : cat,
              })),
            ]}
          />
        )}

        <DrawerFilterSection
          t={t}
          title={t("filter_status", "Filter Status")}
          value={drawerStatusFilter}
          onChange={(val: string) => setDrawerStatusFilter(val)}
          options={[
            { id: "ALL", label: t("filter_all", "All") },
            { id: "stable", label: t("status_stable", "STABLE") },
            { id: "UNVERIFIED", label: t("unverified", "Unverified") },
            { id: "unstable", label: t("label_unstable", "Unstable") },
            { id: "corrupted", label: t("status_corrupted", "Corrupted") },
          ]}
        />

        {hasActiveDrawerFilters && (
          <button
            type="button"
            onClick={() => {
              setDrawerEquipFilter("ALL");
              setDrawerCategoryFilter("ALL");
              setDrawerStatusFilter("ALL");
            }}
            className="mt-1 px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[11px] font-bold text-[var(--text)] hover:text-[var(--accent)] flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
              {t("icon_filter_alt_off", "filter_alt_off")}
            </span>
            <span>{t("btn_clear", "Clear Filters")}</span>
          </button>
        )}
      </div>
    ),
    [
      t,
      drawerEquipFilter,
      availableDrawerCategories,
      drawerCategoryFilter,
      drawerStatusFilter,
      hasActiveDrawerFilters,
    ]
  );

  const drawerComputations = React.useMemo(() => {
    const map = new Map();
    const mod = expandedModEntry?.mod;
    if (!mod) return map;

    const modBaseCasualties: any[] = [];
    const modBaseTier3: any[] = [];
    checkConflicts(mod, modBaseCasualties, modBaseTier3);

    let modRawDLC: string[] = [];
    if (mod.requiredDLC) {
      if (typeof mod.requiredDLC === 'string') {
        try { modRawDLC.push(...JSON.parse(mod.requiredDLC)); }
        catch { modRawDLC.push(...mod.requiredDLC.replace(/[\{\}\[\]]/g, '').split(',').map((s: string) => s.replace(/^"/, '').replace(/"$/, '').trim())); }
      } else if (Array.isArray(mod.requiredDLC)) {
        modRawDLC.push(...mod.requiredDLC);
      }
    }
    const modVersionMismatch = Boolean(
      mod.compatible_versions &&
      mod.compatible_versions.length > 0 &&
      selectedVersion &&
      selectedVersion !== "" &&
      !isVersionMatch(mod.compatible_versions, selectedVersion)
    );

    const getDrawerDeepCasualties = (seeds: any[]) => {
      let queue = [...seeds];
      let seen = new Set<string>();
      let result: any[] = [];
      while (queue.length > 0) {
        const current = queue.shift();
        if (!current || seen.has(current.name)) continue;
        seen.add(current.name);
        result.push(current);
        const dependents = dependencyGraph.get(current.name) || [];
        queue.push(...dependents);
      }
      return result;
    };

    visibleDrawerFlavors.forEach((flavor: any) => {
      const isFlavorEquipped = cleanedActiveSet.has(flavor.name);

      let drawerCasualties: any[] = [];
      let drawerSwapList: any[] = [];
      let drawerAutoEquipList: any[] = [];
      let isSwappedState = false;
      let isBetaSwap = false;
      let drawerExclusiveSlotName: string | undefined = undefined;

      if (!isFlavorEquipped) {
        drawerAutoEquipList = computeAutoEquipPeersForTarget({
          targetMod: flavor,
          allPhysicalMods: allPhysicalVaultMods,
          isModNameEquipped: (n) => cleanedActiveSet.has(n),
          atomicIndex,
          activeGameSchema,
          playSets: localSets,
          familyRulesEnabled: anarchyRules?.family !== false,
          dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
        });

        const flavorSlot = resolveModHighlanderSlot(flavor);
        const flavorBaseFam = String(flavor.baseFamilyId || flavor.familyId || flavor.dbId || "").split("@")[0].toLowerCase();
        const localRivals =
          anarchyRules?.highlander !== false && flavor.relationshipType === "flavor"
            ? (mod.flavors || []).filter(
              (f: any) =>
                f.name !== flavor.name &&
                f.relationshipType === "flavor" &&
                cleanedActiveSet.has(f.name) &&
                !areArchetypes(flavor.hash, f.hash)
            )
            : [];
        const globalRivals =
          anarchyRules?.highlander !== false &&
            (flavorSlot || flavor.communityGroupId || isBetaBuildMod(flavor) || equippedDisplayMods.some((em: any) => isBetaBuildMod(em)))
            ? equippedDisplayMods.filter((m: any) => {
              if (m.name === flavor.name) return false;
              if (areCoupledTwins(flavor, m, { activeGameSchema, playSets: localSets, extRegex: atomicIndex.extRegex })) return false;
              const mSlot = resolveModHighlanderSlot(m);
              const mBaseFam = String(m.baseFamilyId || m.familyId || m.dbId || "").split("@")[0].toLowerCase();
              const isSameHighlanderSlot =
                Boolean(flavorSlot && mSlot && mSlot.key === flavorSlot.key) &&
                (!flavorBaseFam || !mBaseFam || mBaseFam !== flavorBaseFam);
              const isSameCommunityGroup =
                Boolean(flavor.communityGroupId && String(m.communityGroupId) === String(flavor.communityGroupId));
              const isBetaRival =
                !flavor._ungroupedFamilyId &&
                !m._ungroupedFamilyId &&
                isBetaBuildMod(flavor) !== isBetaBuildMod(m) &&
                (String(m.familyId) === String(flavor.familyId) ||
                  String(m.dbId) === String(flavor.familyId || flavor.dbId));
              if (isSameHighlanderSlot || isSameCommunityGroup || isBetaRival) {
                if (areArchetypes(flavor.hash, m.hash)) return false;
                return true;
              }
              return false;
            })
            : [];
        const allRivalsRaw = [...localRivals, ...globalRivals].filter((v, i, a) => a.findIndex(t => t.name === v.name) === i);
        const seenDrawerFams = new Set<string>();
        const dedupedRivals: any[] = [];
        allRivalsRaw.forEach((rv: any) => {
          const isIntra = localRivals.some((lr: any) => lr.name === rv.name);
          const famKey = isIntra
            ? rv.name
            : String(rv.baseFamilyId || rv.familyId || rv.dbId || rv.name || "").split("@")[0].toLowerCase();
          if (famKey && !seenDrawerFams.has(famKey)) {
            seenDrawerFams.add(famKey);
            dedupedRivals.push({
              ...rv,
              displayName: isIntra ? (rv.displayName || rv.name) : (rv._parentDisplayName || rv.displayName || rv.name),
            });
          }
        });
        drawerSwapList = getDrawerDeepCasualties(dedupedRivals);

        if (localRivals.length > 0 || globalRivals.length > 0) {
          if (flavorSlot && globalRivals.some((gr: any) => resolveModHighlanderSlot(gr)?.key === flavorSlot.key)) {
            drawerExclusiveSlotName = flavorSlot.name;
          }
          const hasBeta = [...localRivals, ...globalRivals].some(r => isBetaBuildMod(r));
          if (isBetaBuildMod(flavor) || hasBeta) {
            isBetaSwap = true;
          } else {
            isSwappedState = true;
          }
        }
      } else {
        if (anarchyRules?.intercept !== false) {
          drawerCasualties = computeYeetCascadeForTarget({
            targetMod: flavor,
            equippedPhysicalMods: equippedDisplayMods,
            atomicIndex,
            activeGameSchema,
            playSets: localSets,
            familyRulesEnabled: anarchyRules?.family !== false,
            dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
          });
        }
      }

      let flavorTier3: any[] = [];
      if (!isFlavorEquipped) {
        const conflictDrawerCas: any[] = [];
        if (anarchyRules?.intercept !== false) {
          if (modBaseCasualties.length > 0) conflictDrawerCas.push(...modBaseCasualties);
          if (modBaseTier3.length > 0) flavorTier3.push(...modBaseTier3);
          checkConflicts(flavor, conflictDrawerCas, flavorTier3);
        } else {
          const dummyFatal: any[] = [];
          if (modBaseTier3.length > 0) flavorTier3.push(...modBaseTier3);
          checkConflicts(flavor, dummyFatal, flavorTier3);
        }

        drawerCasualties = Array.from(
          new Map(conflictDrawerCas.map((item: any) => [item.rawName || item.name || item, item])).values()
        );
        flavorTier3 = Array.from(
          new Map(flavorTier3.map((item: any) => [item.rawName || item.name || item, item])).values()
        );
      }

      let rawFlavorDLC: string[] = [...modRawDLC];
      if (flavor.requiredDLC) {
        if (typeof flavor.requiredDLC === 'string') {
          try { rawFlavorDLC.push(...JSON.parse(flavor.requiredDLC)); }
          catch { rawFlavorDLC.push(...flavor.requiredDLC.replace(/[\{\}\[\]]/g, '').split(',').map((s: string) => s.replace(/^"/, '').replace(/"$/, '').trim())); }
        }
        else if (Array.isArray(flavor.requiredDLC)) rawFlavorDLC.push(...flavor.requiredDLC);
      }

      let flavorDLC = Array.from(new Set(rawFlavorDLC))
        .map((p: string) => String(p).replace(/[\{\}\[\]"']/g, "").trim())
        .filter((p: string) => {
          const code = p.split(' ')[0].toUpperCase().trim();
          return Boolean(code) && code !== "BASE";
        });
      const missingPacks = flavorDLC.filter((p: string) => {
        const baseCode = p.split(' ')[0].toUpperCase().trim();
        return !ownedDLC.includes(baseCode) || maskedDLC.includes(baseCode);
      });
      const flavorMissingReqs = (flavor && typeof flavor === "object" ? getMissingReqsForSingleMod(flavor) : undefined) ?? flavor?.missingReqs;
      const modMissingReqs = (mod && typeof mod === "object" ? getMissingReqsForSingleMod(mod) : undefined) ?? mod?.missingReqs;
      const hasMissingDeps = Boolean((flavorMissingReqs && flavorMissingReqs.length > 0) || (modMissingReqs && modMissingReqs.length > 0));

      const flavorVersionMismatch = Boolean(
        (flavor.compatible_versions && flavor.compatible_versions.length > 0 && selectedVersion && selectedVersion !== "" && !isVersionMatch(flavor.compatible_versions, selectedVersion)) ||
        modVersionMismatch
      );
      const flavorGhostReason = flavorVersionMismatch ? "VERSION_MISMATCH" : (missingPacks.length > 0 ? "MISSING_DLC" : null);
      const isFlavorGhosted = missingPacks.length > 0 || hasMissingDeps || Boolean(flavorVersionMismatch);

      map.set(flavor.hash || flavor.name, {
        isFlavorEquipped,
        drawerCasualties,
        drawerSwapList,
        drawerAutoEquipList,
        flavorTier3,
        isSwappedState,
        isBetaSwap,
        drawerExclusiveSlotName,
        missingPacks,
        hasMissingDeps,
        flavorVersionMismatch,
        flavorGhostReason,
        isFlavorGhosted
      });
    });

    return map;
  }, [expandedModEntry, visibleDrawerFlavors, cleanedActiveSet, equippedDisplayMods, allPhysicalVaultMods, atomicIndex, dependencyGraph, activeGameSchema, localSets, anarchyRules, ownedDLC, maskedDLC, selectedVersion, checkConflicts, areArchetypes, getMissingReqsForSingleMod]);


  const gridLayoutClass =
    vaultLayout === "list"
      ? "grid grid-cols-[repeat(auto-fill,minmax(450px,1fr))] gap-6"
      : vaultLayout === "compact"
        ? "grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-5"
        : "sa-card-grid";

  return (
    <div
      ref={virtual.containerRef}
      className="w-full pb-24"
      style={{ overflowAnchor: "none" }}
    >
      <div
        style={{ height: virtual.topPadding, overflowAnchor: "none" }}
        aria-hidden="true"
      />
      <div
        ref={virtual.gridRef}
        id="vault-grid-container"
        className={`${gridLayoutClass} pl-2 pr-6 relative`}
        style={{ overflowAnchor: "none" }}
      >
        {sourceMods.length === 0 ? (
          <EmptyState
            icon={t("icon_search_off", "search_off")}
            title={t("registry_no_mods", "No {Mods} Found")}
            subtitle={t("vault_no_results_sub", "Try adjusting your search criteria or filters.")}
            action={
              hasActiveFilters && onResetFilters ? (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="px-4 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,rgba(255,255,255,0.30))] text-xs font-black tracking-wide text-[var(--text)] hover:text-[var(--accent)] flex items-center gap-2 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                    {t("icon_filter_alt_off", "filter_alt_off")}
                  </span>
                  <span>{t("btn_clear", "Clear Filters")}</span>
                </button>
              ) : undefined
            }
            className="col-span-full py-24"
          />
        ) : (
          visibleModsSlice.map((mod: any, sliceIdx: number) => {
            const absIndex = virtual.isVirtualized ? virtual.startIndex + sliceIdx : sliceIdx;
            const mainKey = String(mod.hash || mod.name || absIndex);
            let comp =
              mod && typeof mod === "object"
                ? computationCache.get(mod)
                : undefined;
            if (!comp) {
              comp = computeCardState(mod);
              if (mod && typeof mod === "object") {
                computationCache.set(mod, comp);
              }
            }
            const { isEquipped, casualties, swapList, autoEquipList, tier3List, isFlavorSwapCard, isBetaSwapCard, exclusiveSlotName, missingReqs } = comp;

            let renderedMod = mod;

            const renderedModCard = (
              <ModCard
                layout={vaultLayout}
                id={`mod-card-${mainKey}`}
                mod={renderedMod}
                gameVersion={selectedVersion}
                ownedDLC={ownedDLC}
                maskedDLC={maskedDLC}
                isInActiveSet={isEquipped}
                casualtyList={casualties}
                swapList={swapList}
                autoEquipList={autoEquipList}
                anarchyRules={anarchyRules}
                tier3List={tier3List}
                missingDeps={missingReqs}
                isSelfBetaSwap={isBetaSwapCard ? true : undefined}
                exclusiveSlotName={exclusiveSlotName}
                onToggleSet={(e: any, overrideBroken: boolean = false, keepBoth: boolean = false) => {
                  e.stopPropagation();
                  toggleInActiveSet(mod.name, !overrideBroken, isEquipped, !isEquipped, {
                    confirmedSwap: !keepBoth,
                    skipHighlanderSwap: Boolean(keepBoth),
                    confirmedAlert: true,
                  });
                }}
                onInspectItem={handleInspectModTarget}
                onResolveConflict={handleResolveTier3Conflict}
                onSelect={() => {
                  setMetaNameInput(mod.displayName || mod.name);
                  setMetaAuthorInput(mod.author || "");
                  setMetaDescInput(mod.description || "");
                  setMetaImageInput(
                    mod.image_url || mod.imageUrl || "",
                  );
                  if (setMetaUrlInput) setMetaUrlInput(mod.url || "");
                  if (setMetaVersionInput) setMetaVersionInput(mod.latest_version || mod.version || "");
                  setMetaAllowWriteInput(mod.allow_write || false);
                  setActiveDossier(mod);
                }}
                isParent={mod.isParent}
                isGhostPlaceholder={expandedFolder === mainKey}
                isExpanded={expandedFolder === mainKey}
                isFlavorSwap={isFlavorSwapCard}
                onExpand={() =>
                  setExpandedFolder((prev: string | null) =>
                    prev === mainKey ? null : mainKey,
                  )
                }
                isBulkMode={isBulkMode}
                hideIneligible={hideGhostCards}
                isSelected={selectedModsSet.has(mod.name)}
                onToggleSelect={(e?: React.MouseEvent) => {
                  if (e?.shiftKey && lastClickedIndexRef.current !== null) {
                    const start = Math.min(lastClickedIndexRef.current, absIndex);
                    const end = Math.max(lastClickedIndexRef.current, absIndex);
                    const rangeNames = sourceMods
                      .slice(start, end + 1)
                      .map((m: any) => m?.name)
                      .filter(Boolean);
                    setSelectedMods((prev: string[]) =>
                      Array.from(new Set([...(Array.isArray(prev) ? prev : []), ...rangeNames]))
                    );
                  } else {
                    lastClickedIndexRef.current = absIndex;
                    setSelectedMods((prev: string[]) =>
                      prev.includes(mod.name)
                        ? prev.filter((n: string) => n !== mod.name)
                        : [...prev, mod.name],
                    );
                  }
                }}
                onContextMenu={props.onContextMenu ? (e: any) => props.onContextMenu(e, mod) : undefined}
              />
            );

            return (
              <React.Fragment key={mainKey}>
                {renderedModCard}

                {expandedFolder === mainKey && (
                  <AccordionDrawer isOpen={true}>
                    <div
                      className="w-full glass-panel rounded-3xl p-6 md:p-8 border border-[color-mix(in_srgb,var(--accent)_25%,rgba(255,255,255,0.16))] shadow-[0_24px_60px_rgba(0,0,0,0.45)] flex flex-col gap-6 relative isolate"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Unified Full-Width Folder Header */}
                      <div className="flex flex-wrap gap-4 items-center justify-between pb-5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] relative z-20 w-full">
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="w-12 h-12 rounded-2xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined !text-[24px] text-[var(--accent)]">
                              {t("icon_folder_open", "folder_open")}
                            </span>
                          </div>
                          <div className="flex flex-col gap-1.5 min-w-0">
                            <h3 className="text-xl md:text-2xl font-black text-[var(--text)] tracking-tight leading-tight truncate">
                              {formatDisplayName(renderedMod.displayName || renderedMod.name)}
                            </h3>
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0">
                                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                  {t("icon_account_tree", "account_tree")}
                                </span>
                                <span>
                                  {t("nav_exploring", "Exploring")}{" "}
                                  {filteredDrawerFlavors.length !== (renderedMod.flavors || []).length
                                    ? `${filteredDrawerFlavors.length} / ${(renderedMod.flavors || []).length}`
                                    : (renderedMod.flavors || []).length}{" "}
                                  {t("term_mods", "Artifacts")}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 w-full md:w-auto relative z-30">
                          <div className="flex-1 md:w-80 lg:w-96" onClick={(e) => e.stopPropagation()}>
                            <ActionPill
                              searchQuery={drawerSearchQuery}
                              setSearchQuery={setDrawerSearchQuery}
                              searchPlaceholder={t("search_ph", "Search {mods}...")}
                              primaryPopover={{
                                icon: t("icon_tune", "tune"),
                                label: t("filters", "Filters"),
                                content: drawerFilterPopoverContent,
                              }}
                              className="!w-full !max-w-full"
                            />
                          </div>
                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const wsId = useStore.getState().activeWorkspaceId;
                                const isLocalFolder = Boolean(
                                  renderedMod.name?.startsWith("LOCAL_SET_") ||
                                    (renderedMod.isVirtual &&
                                      renderedMod.isLocalOverride &&
                                      !renderedMod.isCollection)
                                );
                                setDrawerSearchQuery("");
                                setExpandedFolder(null);
                                if (isLocalFolder) {
                                  const folderId = String(
                                    renderedMod.dbId ||
                                      String(renderedMod.name || "").replace(
                                        /^LOCAL_SET_/,
                                        ""
                                      )
                                  ).trim();
                                  if (folderId) {
                                    if (typeof props.onDeleteLocalFolders === "function") {
                                      props.onDeleteLocalFolders([folderId]);
                                    } else {
                                      const key = `sanctuary_${wsId}_playsets`;
                                      try {
                                        const cur = JSON.parse(
                                          localStorage.getItem(key) || "[]"
                                        );
                                        if (Array.isArray(cur)) {
                                          const next = cur.filter(
                                            (s: any) => String(s?.id || "") !== folderId
                                          );
                                          localStorage.setItem(key, JSON.stringify(next));
                                          useStore.getState().setPlaySets(next);
                                        }
                                      } catch {}
                                      window.dispatchEvent(
                                        new CustomEvent(LOCAL_UNGROUP_CHANGED_EVENT)
                                      );
                                    }
                                  }
                                } else if (renderedMod.isCollection) {
                                  ungroupLocalCollectionOrFamily(
                                    wsId,
                                    `set:${String(renderedMod.dbId)}`
                                  );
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
                                    `family:${String(
                                      renderedMod.baseFamilyId || renderedMod.dbId
                                    )}`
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
                              className="w-11 h-11 rounded-2xl glass-surface hover:bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] hover:text-[var(--warning)] hover:border-[color-mix(in_srgb,var(--warning)_35%,transparent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--text)] transition-colors shadow-sm shrink-0 cursor-pointer pointer-events-auto"
                            >
                              <span className="material-symbols-outlined !text-[20px]">
                                {t("icon_call_split", "call_split")}
                              </span>
                            </button>
                            <HoverTooltip
                              title={t("break_up_locally", "Break Up Locally")}
                              subtitle={
                                renderedMod.name?.startsWith("LOCAL_SET_") ||
                                (renderedMod.isVirtual &&
                                  renderedMod.isLocalOverride &&
                                  !renderedMod.isCollection)
                                  ? t("dissolve_local_folder", "Break Up Local Folder")
                                  : renderedMod.isCollection
                                    ? t(
                                        "break_up_collection",
                                        "Break Up Collection Locally"
                                      )
                                    : t(
                                        "ungroup_mod_suite",
                                        "Break Up {Mod} Suite Locally"
                                      )
                              }
                              icon={t("icon_call_split", "call_split")}
                              variant="warning"
                              align="right"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrawerSearchQuery("");
                              setExpandedFolder(null);
                            }}
                            className="w-11 h-11 rounded-2xl glass-surface hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] hover:text-[var(--danger)] hover:border-[color-mix(in_srgb,var(--danger)_35%,transparent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--text)] transition-colors shadow-sm shrink-0 cursor-pointer pointer-events-auto"
                          >
                            <span className="material-symbols-outlined !text-[20px]">
                              {t("icon_close", "close")}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Folder Sub-Cards Grid */}
                      <div className="w-full relative z-10">
                        {filteredDrawerFlavors.length === 0 ? (
                          <EmptyState
                            icon={t("icon_search_off", "search_off")}
                            title={t("registry_no_mods", "No {Mods} Found")}
                            minHeightClass="min-h-[180px]"
                            className="col-span-full py-6"
                          />
                        ) : (
                          <div
                            ref={drawerScrollRef}
                            onScroll={(e) => {
                              if (drawerVisibleLimit >= filteredDrawerFlavors.length) return;
                              const el = e.currentTarget;
                              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 360) {
                                React.startTransition(() => {
                                  setDrawerVisibleLimit((prev) =>
                                    Math.min(filteredDrawerFlavors.length, prev + 25)
                                  );
                                });
                              }
                            }}
                            className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5 max-h-[520px] lg:max-h-[620px] overflow-y-auto custom-scrollbar p-1"
                          >
                            {visibleDrawerFlavors.map((flavor: any, subIdx: number) => {
                              const comp = drawerComputations.get(flavor.hash || flavor.name) || { isFlavorEquipped: cleanedActiveSet.has(flavor.name), drawerCasualties: [], drawerSwapList: [], drawerAutoEquipList: [], flavorTier3: [], isSwappedState: false, isBetaSwap: false, drawerExclusiveSlotName: undefined, missingPacks: [], hasMissingDeps: false, flavorVersionMismatch: false, flavorGhostReason: null, isFlavorGhosted: false };
                              const { isFlavorEquipped, drawerCasualties, drawerSwapList, drawerAutoEquipList, flavorTier3, isSwappedState, isBetaSwap, drawerExclusiveSlotName, flavorGhostReason, isFlavorGhosted } = comp;

                              const flavorMissingReqs = (flavor && typeof flavor === "object" ? getMissingReqsForSingleMod(flavor) : undefined) ?? flavor?.missingReqs ?? [];
                              const modMissingReqs = (mod && typeof mod === "object" ? getMissingReqsForSingleMod(mod) : undefined) ?? mod?.missingReqs ?? [];
                              const combinedMissingDeps = [...flavorMissingReqs, ...modMissingReqs].filter((v, i, a) => a.findIndex(t => t.id === v.id) === i);

                              return (
                                <ModCard
                                  compact={true}
                                  hideHitBox={true}
                                  key={`sub-${flavor.hash || flavor.name}-${subIdx}`}
                                  mod={flavor}
                                  gameVersion={selectedVersion}
                                  ownedDLC={ownedDLC}
                                  maskedDLC={maskedDLC}
                                  isInActiveSet={isFlavorEquipped}
                                  casualtyList={drawerCasualties}
                                  swapList={drawerSwapList}
                                  autoEquipList={drawerAutoEquipList}
                                  anarchyRules={anarchyRules}
                                  tier3List={flavorTier3 || []}
                                  missingDeps={combinedMissingDeps}
                                  flavorGhostReason={flavorGhostReason}
                                  isSelfGhosted={isFlavorGhosted}
                                  isSelfSwapped={isSwappedState}
                                  isSelfBetaSwap={isBetaSwap}
                                  exclusiveSlotName={drawerExclusiveSlotName}
                                  onInspectItem={handleInspectModTarget}
                                  onResolveConflict={handleResolveTier3Conflict}
                                  onToggleSet={async (e: any, overrideBroken: boolean = false, keepBoth: boolean = false) => {
                                    e.stopPropagation();
                                    setDrawerConfirmHash(null);
                                    await toggleInActiveSet(
                                      flavor.name,
                                      !overrideBroken,
                                      isFlavorEquipped,
                                      !isFlavorEquipped,
                                      {
                                        confirmedSwap: !keepBoth,
                                        skipHighlanderSwap: Boolean(keepBoth),
                                        confirmedAlert: true,
                                      }
                                    );
                                  }}
                                  onContextMenu={(e: any) => {
                                    if (props.onContextMenu) {
                                      props.onContextMenu(e, flavor);
                                    }
                                  }}
                                  onSelect={() => {
                                    setMetaNameInput(flavor.displayName || flavor.name);
                                    setMetaAuthorInput(flavor.author || mod.author || "");
                                    setMetaVersionInput(flavor.version || mod.version || "");
                                    setMetaDescInput(flavor.description || mod.description || "");
                                    setMetaImageInput(flavor.image_url || flavor.imageUrl || mod.image_url || mod.imageUrl || "");
                                    setMetaAllowWriteInput(flavor.allow_write || mod.allow_write || false);
                                    setActiveDossier(flavor);
                                  }}
                                />
                              );
                            })}
                            {drawerVisibleLimit < filteredDrawerFlavors.length && (
                              <div ref={drawerSentinelRef} className="col-span-full h-2" />
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </AccordionDrawer>
                )}
              </React.Fragment>
            );
          })
        )}
      </div>
      <div
        style={{ height: virtual.bottomPadding, overflowAnchor: "none" }}
        aria-hidden="true"
      />
    </div>
  );
});



