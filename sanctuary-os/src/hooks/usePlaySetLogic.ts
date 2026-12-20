import { useShallow } from "zustand/react/shallow";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { useMemo, useCallback, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import { getExtensionRegex, formatDisplayName, deduplicateBlueprintArtifacts, stripPriorityTierPrefix, resolveModHighlanderSlot, isVersionMatch, parseStringArray } from "../shared";
import {
  areCoupledTwins,
  computeAutoEquipPeersForTarget,
  computeYeetCascadeForTarget,
  getModBaseNoScript,
  getModFamilyAnchorKey,
  getModIsBrokenForVersion,
  getModIsUnstable,
  toAffectedModItem,
  type AtomicAffectedModItem,
} from "../utils/atomicEquipLogic";

export * from "./playset/types";
export * from "./playset/loadOrderCompiler";
export * from "./playset/conflictPrecomputer";
import { usePlaySetLifecycleAndEquip } from "./playset/usePlaySetLifecycleAndEquip";
import { usePlaySetRulesAndMissing } from "./playset/usePlaySetRulesAndMissing";
export { useConflictOverride } from "./playset/conflictOverrideEngine";

interface ModIndicesBundle {
  modMap: Map<string, any>;
  hashToMod: Map<string, any>;
  baseToMod: Map<string, any>;
  byDbId: Map<string, any>;
  byFamilyOrDbId: Map<string, any[]>;
  byInterchangeableId: Map<string, any>;
  bySetId: Map<string, any[]>;
  byHighlanderSlot: Map<string, any[]>;
  byCommunityGroup: Map<string, any[]>;
  byParsedBaseName: Map<string, any[]>;
  normRelToMod: Map<string, any>;
  normBaseToMod: Map<string, any>;
  modsWithConflicts: any[];
  modsWithRequirements: any[];
  namesAndDisplayNames: {
    name: string;
    displayNameUpper: string;
    displayNameSpaced: string;
    orig: any;
  }[];
  precomputedBaseNames: Map<string, string>;
}

let cachedModIndicesListRef: any = null;
let cachedModIndicesSchemaRef: any = null;
let cachedModIndicesResult: ModIndicesBundle | null = null;
export function usePlaySetLogic() {
  const {
    playSets,
    setPlaySets,
    activePlaySetIndex,
    setActivePlaySetIndex,
    activeSetName,
    setActiveSetName,
    anarchyRules,
    modList,
    activeGameSchema,
    setStatus,
    ownedDLC,
    maskedDLC,
    setIgnoredGlobal,
    isGlobalConfigLoaded,
  } = useStore(
    useShallow((s) => ({
      playSets: s.playSets,
      setPlaySets: s.setPlaySets,
      activePlaySetIndex: s.activePlaySetIndex,
      setActivePlaySetIndex: s.setActivePlaySetIndex,
      activeSetName: s.activeSetName,
      setActiveSetName: s.setActiveSetName,
      anarchyRules: s.anarchyRules,
      modList: s.modList,
      activeGameSchema: s.activeGameSchema,
      setStatus: s.setStatus,
      ownedDLC: s.ownedDLC,
      maskedDLC: s.maskedDLC,
      setIgnoredGlobal: s.setIgnoredGlobal,
      isGlobalConfigLoaded: s.isGlobalConfigLoaded,
    }))
  );
  const { t } = useLexicon();
  const { setPendingImportSet, setMissingImportMods, isScanning, isSilentScanning } = useModalStore(
    useShallow((s) => ({
      setPendingImportSet: s.setPendingImportSet,
      setMissingImportMods: s.setMissingImportMods,
      isScanning: s.isScanning,
      isSilentScanning: s.isSilentScanning,
    }))
  );

  const {
    modMap,
    hashToMod,
    baseToMod,
    byDbId,
    byFamilyOrDbId,
    byInterchangeableId,
    bySetId,
    byHighlanderSlot,
    byCommunityGroup,
    byParsedBaseName,
    normRelToMod,
    normBaseToMod,
    modsWithConflicts,
    modsWithRequirements,
    namesAndDisplayNames,
    precomputedBaseNames,
  } = useMemo(() => {
    if (
      cachedModIndicesResult &&
      cachedModIndicesListRef === modList &&
      cachedModIndicesSchemaRef === activeGameSchema
    ) {
      return cachedModIndicesResult;
    }
    const extRegex = getExtensionRegex(activeGameSchema);
    const m1 = new Map<string, any>();
    const m2 = new Map<string, any>();
    const m3 = new Map<string, any>();
    const byDbId = new Map<string, any>();
    const byFamilyOrDbId = new Map<string, any[]>();
    const byInterchangeableId = new Map<string, any>();
    const bySetId = new Map<string, any[]>();
    const byHighlanderSlot = new Map<string, any[]>();
    const byCommunityGroup = new Map<string, any[]>();
    const byParsedBaseName = new Map<string, any[]>();
    const normRelToMod = new Map<string, any>();
    const normBaseToMod = new Map<string, any>();
    const modsWithConflicts: any[] = [];
    const modsWithRequirements: any[] = [];
    const namesAndDisplayNames: any[] = [];
    const precomputedBaseNames = new Map<string, string>();

    const pushToMap = (map: Map<string, any[]>, key: string, val: any) => {
      let arr = map.get(key);
      if (!arr) {
        arr = [];
        map.set(key, arr);
      }
      arr.push(val);
    };

    modList.forEach((m: any) => {
      if (!m?.name) return;
      m1.set(m.name, m);
      if (m.hash) m2.set(m.hash, m);
      const mBase = m.name.split(/[\\/]/).pop()?.replace(extRegex, "");
      if (mBase && !m3.has(mBase)) m3.set(mBase, m);
      const normRel = stripPriorityTierPrefix(String(m.name), activeGameSchema)
        .replace(/\\/g, "/")
        .toLowerCase();
      if (normRel && (!normRelToMod.has(normRel) || !m.isVirtual)) {
        normRelToMod.set(normRel, m);
      }
      const normBase = normRel.split("/").pop() || "";
      if (normBase && (!normBaseToMod.has(normBase) || !m.isVirtual)) {
        normBaseToMod.set(normBase, m);
      }
      if (m.familyId != null) pushToMap(byFamilyOrDbId, String(m.familyId), m);
      if (m.dbId != null && String(m.dbId) !== String(m.familyId)) {
        pushToMap(byFamilyOrDbId, String(m.dbId), m);
      }
      if (Array.isArray(m.interchangeableIds)) {
        for (const icId of m.interchangeableIds) {
          const k = String(icId);
          if (k && (!byInterchangeableId.has(k) || !m.isVirtual)) {
            byInterchangeableId.set(k, m);
          }
        }
      }
      if (m.setId != null) pushToMap(bySetId, String(m.setId), m);
      if (m.localFolderId != null && String(m.localFolderId) !== String(m.setId)) {
        pushToMap(bySetId, String(m.localFolderId), m);
      }
      if (!m.isVirtual) {
        if (m.dbId) byDbId.set(String(m.dbId), m);
        const hSlot = resolveModHighlanderSlot(m);
        if (hSlot) pushToMap(byHighlanderSlot, hSlot.key, m);
        if (m.communityGroupId != null) pushToMap(byCommunityGroup, String(m.communityGroupId), m);
        if (Array.isArray(m.conflicts) && m.conflicts.length > 0) {
          modsWithConflicts.push(m);
        }
        if (Array.isArray(m.requirements) && m.requirements.length > 0) {
          modsWithRequirements.push(m);
        }
        const dn = m.displayName || "";
        namesAndDisplayNames.push({
          name: m.name || "",
          displayNameUpper: dn.toUpperCase(),
          displayNameSpaced: dn.toUpperCase().replace(/_/g, " "),
          orig: m,
        });
      }
      const parsedBase =
        m.name
          .split(/[\\/]/)
          .pop()
          ?.replace(extRegex, "")
          .toUpperCase()
          .replace(/_SCRIPT(S)?$/i, "") || "";
      precomputedBaseNames.set(m.name, parsedBase);
      if (parsedBase) pushToMap(byParsedBaseName, parsedBase, m);
    });

    const computedResult = {
      modMap: m1,
      hashToMod: m2,
      baseToMod: m3,
      byDbId,
      byFamilyOrDbId,
      byInterchangeableId,
      bySetId,
      byHighlanderSlot,
      byCommunityGroup,
      byParsedBaseName,
      normRelToMod,
      normBaseToMod,
      modsWithConflicts,
      modsWithRequirements,
      namesAndDisplayNames,
      precomputedBaseNames,
    };
    cachedModIndicesListRef = modList;
    cachedModIndicesSchemaRef = activeGameSchema;
    cachedModIndicesResult = computedResult;
    return computedResult;
  }, [modList, activeGameSchema]);

  // Automatic Blueprint Self-Healing & Sanitization:
  // Once the Vault scan has settled (never during cold boot or mid-scan streaming),
  // automatically heal renamed/updated artifacts via DNA hash or extension-matched base name,
  // prune deleted ghost entries, and deduplicate Blueprint artifact lists.
  useEffect(() => {
    if (
      !isGlobalConfigLoaded ||
      isScanning ||
      isSilentScanning ||
      !Array.isArray(modList) ||
      modList.length === 0
    ) {
      return;
    }

    const extRegex = getExtensionRegex(activeGameSchema);
    const exactVaultMap = new Map<string, any>();
    const strippedLowerVaultMap = new Map<string, any>();
    const cleanLowerVaultMap = new Map<string, any>();
    const dnaVaultMap = new Map<string, any>();
    const baseExtVaultMap = new Map<string, any>();

    const indexVaultMod = (m: any) => {
      if (!m || m.isVirtual || !m.name) return;
      if (!exactVaultMap.has(m.name)) exactVaultMap.set(m.name, m);
      const stripped = stripPriorityTierPrefix(String(m.name), activeGameSchema);
      const strippedLow = stripped.replace(/\\/g, "/").toLowerCase();
      if (strippedLow && !strippedLowerVaultMap.has(strippedLow)) {
        strippedLowerVaultMap.set(strippedLow, m);
      }
      const cleanFile = stripped.split(/[\\/]/).pop() || stripped;
      const cleanLow = cleanFile.toLowerCase();
      if (cleanLow && !cleanLowerVaultMap.has(cleanLow)) {
        cleanLowerVaultMap.set(cleanLow, m);
      }
      if (m.hash && !dnaVaultMap.has(String(m.hash))) {
        dnaVaultMap.set(String(m.hash), m);
      }
      const dotIdx = cleanLow.lastIndexOf(".");
      const ext = dotIdx >= 0 ? cleanLow.slice(dotIdx) : "";
      const baseOnly = cleanFile.replace(extRegex, "").toLowerCase();
      if (baseOnly) {
        const compositeKey = `${baseOnly}::${ext}`;
        if (!baseExtVaultMap.has(compositeKey)) {
          baseExtVaultMap.set(compositeKey, m);
        }
      }
    };

    for (let i = 0; i < modList.length; i++) {
      const m = modList[i];
      if (!m) continue;
      if (m.isVirtual) {
        if (Array.isArray(m.flavors)) {
          for (let j = 0; j < m.flavors.length; j++) {
            indexVaultMod(m.flavors[j]);
          }
        }
        continue;
      }
      indexVaultMod(m);
    }

    if (exactVaultMap.size === 0) return;

    setPlaySets((currentPlaySets: any[]) => {
      if (!Array.isArray(currentPlaySets) || currentPlaySets.length === 0) {
        return currentPlaySets;
      }

      let anySetChanged = false;
      const cleanedPlaySets = currentPlaySets.map((set: any) => {
        if (!set || !Array.isArray(set.mods) || set.mods.length === 0) return set;

        let setChanged = false;
        const rawCandidates: string[] = [];
        const nextHashes: Record<string, string> = { ...(set.modHashes || {}) };
        const nextMeta: Record<string, any> = set.modMeta ? { ...set.modMeta } : {};
        const remapCleanLower = new Map<string, string>();

        for (let i = 0; i < set.mods.length; i++) {
          const rawMod = set.mods[i];
          const modName =
            typeof rawMod === "string"
              ? rawMod
              : String(rawMod?.name || rawMod?.path || "");
          if (
            !modName ||
            modName.startsWith("FOLDER_") ||
            modName.startsWith("SET_") ||
            modName.startsWith("LOCAL_SET_")
          ) {
            setChanged = true;
            continue;
          }

          const strippedName = stripPriorityTierPrefix(modName, activeGameSchema);
          const tierPrefix =
            modName.length > strippedName.length
              ? modName.slice(0, modName.length - strippedName.length)
              : "";
          const cleanFile = strippedName.split(/[\\/]/).pop() || strippedName;
          const cleanLow = cleanFile.toLowerCase();
          const strippedLow = strippedName.replace(/\\/g, "/").toLowerCase();

          // 1. Direct or path-moved match
          const directMod =
            exactVaultMap.get(modName) ||
            exactVaultMap.get(strippedName) ||
            strippedLowerVaultMap.get(strippedLow) ||
            cleanLowerVaultMap.get(cleanLow);

          if (directMod) {
            const canonicalVaultRel = stripPriorityTierPrefix(
              String(directMod.name),
              activeGameSchema
            );
            const resolvedEntry = tierPrefix
              ? `${tierPrefix}${canonicalVaultRel}`
              : exactVaultMap.has(modName)
                ? modName
                : directMod.name;

            if (resolvedEntry !== modName || typeof rawMod !== "string") {
              setChanged = true;
            }
            if (directMod.hash && nextHashes[resolvedEntry] !== directMod.hash) {
              nextHashes[resolvedEntry] = directMod.hash;
              if (resolvedEntry !== modName) delete nextHashes[modName];
            }
            rawCandidates.push(resolvedEntry);
            continue;
          }

          // 2. DNA Hash Self-Heal (file was renamed on disk)
          const oldHash =
            nextHashes[modName] || nextHashes[strippedName] || nextHashes[cleanFile];
          let healedMod = oldHash ? dnaVaultMap.get(String(oldHash)) : undefined;

          // 3. Extension-Safe Base-Name Self-Heal (version label updated in filename)
          if (!healedMod) {
            const dotIdx = cleanLow.lastIndexOf(".");
            const ext = dotIdx >= 0 ? cleanLow.slice(dotIdx) : "";
            const baseOnly = cleanFile.replace(extRegex, "").toLowerCase();
            if (baseOnly) {
              healedMod = baseExtVaultMap.get(`${baseOnly}::${ext}`);
            }
          }

          if (healedMod) {
            const canonicalVaultRel = stripPriorityTierPrefix(
              String(healedMod.name),
              activeGameSchema
            );
            const healedClean =
              canonicalVaultRel.split(/[\\/]/).pop() || canonicalVaultRel;
            const healedEntry = tierPrefix
              ? `${tierPrefix}${canonicalVaultRel}`
              : healedMod.name;

            rawCandidates.push(healedEntry);
            if (healedMod.hash) {
              nextHashes[healedEntry] = healedMod.hash;
            }
            if (healedEntry !== modName) {
              if (nextMeta[modName] && !nextMeta[healedEntry]) {
                nextMeta[healedEntry] = nextMeta[modName];
              }
              delete nextMeta[modName];
              delete nextHashes[modName];
            }
            if (cleanLow && healedClean.toLowerCase() !== cleanLow) {
              remapCleanLower.set(cleanLow, healedClean);
            }
            setChanged = true;
            continue;
          }

          // 4. Genuinely deleted/missing from Vault -> prune cleanly
          delete nextHashes[modName];
          delete nextHashes[strippedName];
          delete nextHashes[cleanFile];
          delete nextMeta[modName];
          delete nextMeta[strippedName];
          delete nextMeta[cleanFile];
          setChanged = true;
        }

        const dedupedMods = deduplicateBlueprintArtifacts(
          rawCandidates,
          activeGameSchema
        );
        if (dedupedMods.length !== set.mods.length) {
          setChanged = true;
        } else if (!setChanged) {
          for (let i = 0; i < dedupedMods.length; i++) {
            if (dedupedMods[i] !== set.mods[i]) {
              setChanged = true;
              break;
            }
          }
        }

        if (!setChanged) return set;

        anySetChanged = true;

        const survivingCleanLower = new Set<string>();
        dedupedMods.forEach((mPath: string) => {
          const s = stripPriorityTierPrefix(mPath, activeGameSchema);
          const c = (s.split(/[\\/]/).pop() || s).toLowerCase();
          if (c) survivingCleanLower.add(c);
        });

        let nextModTiers = set.modTiers;
        if (set.modTiers && typeof set.modTiers === "object") {
          const cleanedTiers: Record<string, string> = {};
          Object.entries(set.modTiers).forEach(([k, v]) => {
            const kClean = (k.split(/[\\/]/).pop() || k).toLowerCase();
            const remapped = remapCleanLower.get(kClean);
            const finalKey = remapped || k;
            const finalClean = (finalKey.split(/[\\/]/).pop() || finalKey).toLowerCase();
            if (survivingCleanLower.has(finalClean) && typeof v === "string") {
              cleanedTiers[finalKey] = v;
            }
          });
          nextModTiers = cleanedTiers;
        }

        let nextLoadOrder = set.loadOrder;
        if (Array.isArray(set.loadOrder)) {
          nextLoadOrder = set.loadOrder
            .map((n: string) => {
              const c = (String(n || "").split(/[\\/]/).pop() || String(n || "")).toLowerCase();
              return remapCleanLower.get(c) || n;
            })
            .filter((n: string) => {
              const c = (String(n || "").split(/[\\/]/).pop() || String(n || "")).toLowerCase();
              return survivingCleanLower.has(c);
            });
        }

        let nextLoadRules = set.loadRules;
        if (Array.isArray(set.loadRules)) {
          nextLoadRules = set.loadRules
            .map((r: any) => {
              if (!r?.modA || !r?.modB) return null;
              const cA = (String(r.modA).split(/[\\/]/).pop() || String(r.modA)).toLowerCase();
              const cB = (String(r.modB).split(/[\\/]/).pop() || String(r.modB)).toLowerCase();
              return {
                ...r,
                modA: remapCleanLower.get(cA) || r.modA,
                modB: remapCleanLower.get(cB) || r.modB,
              };
            })
            .filter((r: any) => {
              if (!r) return false;
              const cA = (String(r.modA).split(/[\\/]/).pop() || String(r.modA)).toLowerCase();
              const cB = (String(r.modB).split(/[\\/]/).pop() || String(r.modB)).toLowerCase();
              return survivingCleanLower.has(cA) && survivingCleanLower.has(cB);
            });
        }

        return {
          ...set,
          mods: dedupedMods,
          modHashes: nextHashes,
          modMeta: Object.keys(nextMeta).length > 0 ? nextMeta : undefined,
          modTiers: nextModTiers,
          loadOrder: nextLoadOrder,
          loadRules: nextLoadRules,
          ignoredGhosts: undefined,
        };
      });

      return anySetChanged ? cleanedPlaySets : currentPlaySets;
    });
  }, [
    isGlobalConfigLoaded,
    isScanning,
    isSilentScanning,
    modList,
    activeGameSchema,
    setPlaySets,
  ]);

  const toggleInActiveSet = useCallback(
    (
      targetNameOrNames: string | string[],
      excludeBroken: boolean = true,
      forceRemove: boolean = false,
      forceActive: boolean = false,
      swapOpts?: {
        confirmedSwap?: boolean;
        skipHighlanderSwap?: boolean;
        confirmedAlert?: boolean;
      }
    ) => {
      const targetList = (
        Array.isArray(targetNameOrNames) ? targetNameOrNames : [targetNameOrNames]
      ).filter((n) => typeof n === "string" && n.length > 0);
      if (targetList.length === 0) return;

      const isBetaModBuild = (m: any): boolean =>
        m?.relationshipType === "beta" ||
        (m?.relationshipType !== "core" &&
          String(m?.sub_type || m?.subType || "")
            .trim()
            .toLowerCase() === "beta");

      const getBatchFamilyKey = (x: any): string =>
        String(x?.baseFamilyId || x?.familyId || x?.dbId || x?.hash || x?.name || "")
          .split("@")[0]
          .trim()
          .toLowerCase();

      const isCollectionOrLocalFolderCard = (m: any): boolean =>
        Boolean(
          m?.isVirtual &&
            (m?.isCollection ||
              String(m?.name || "").startsWith("LOCAL_SET_") ||
              String(m?.hash || "").startsWith("local_set_"))
        );

      const areExplicitSameModTwins = (a: any, b: any): boolean => {
        if (!a || !b || a._ungroupedFamilyId || b._ungroupedFamilyId) return false;
        const aFam = getBatchFamilyKey(a);
        const bFam = getBatchFamilyKey(b);
        if (!aFam || aFam !== bFam) return false;
        const aCleanId = String(a.dbId || a.id || "").trim();
        const bCleanId = String(b.dbId || b.id || "").trim();
        return (
          a.relationshipType === "twin" ||
          b.relationshipType === "twin" ||
          (Array.isArray(a.interchangeableIds) &&
            Boolean(bCleanId) &&
            a.interchangeableIds.map(String).includes(bCleanId)) ||
          (Array.isArray(b.interchangeableIds) &&
            Boolean(aCleanId) &&
            b.interchangeableIds.map(String).includes(aCleanId)) ||
          Boolean(
            precomputedBaseNames.get(a.name) &&
              precomputedBaseNames.get(a.name) === precomputedBaseNames.get(b.name)
          )
        );
      };

      const hasDirectSeverity4Clash = (src: any, dst: any): boolean => {
        if (!src || !dst || !Array.isArray(src.conflicts) || src.conflicts.length === 0) {
          return false;
        }
        const dstClean = precomputedBaseNames.get(dst.name) || "";
        const dstDispUpper = String(dst.displayName || "").toUpperCase();
        return src.conflicts.some((c: any) => {
          if (Number(c?.severity_rank) !== 4) return false;
          if (c.enemy_id != null) {
            const eid = String(c.enemy_id);
            if (
              (dst.dbId != null && String(dst.dbId) === eid) ||
              (dst.hash != null && String(dst.hash) === eid) ||
              (dst.familyId != null && String(dst.familyId) === eid)
            ) {
              return true;
            }
          }
          if (c.enemy_name) {
            const targetClean = String(c.enemy_name)
              .replace(/\.[^/.]+$/i, "")
              .toUpperCase()
              .replace(/_SCRIPT(S)?$/i, "");
            if (
              targetClean &&
              (dstClean === targetClean || dstDispUpper === targetClean)
            ) {
              return true;
            }
          }
          return false;
        });
      };

      const partitionVirtualBatchKids = (opts: {
        rawKids: any[];
        isEquippedFn: (name: string) => boolean;
        isBrokenOrGhostedFn: (m: any) => boolean;
        applyBrokenExclusion: boolean;
        areArchetypesFn: (h1: string, h2: string) => boolean;
        highlanderEnabled: boolean;
        interceptEnabled: boolean;
      }): { selectedKids: any[]; skippedIntraBatchCount: number } => {
        const {
          rawKids,
          isEquippedFn,
          isBrokenOrGhostedFn,
          applyBrokenExclusion,
          areArchetypesFn,
          highlanderEnabled,
          interceptEnabled,
        } = opts;

        // 0. Exclude broken / ghosted when requested
        const step0 = applyBrokenExclusion
          ? rawKids.filter((k) => !isBrokenOrGhostedFn(k))
          : [...rawKids];

        // 1. Beta Isolation: exclude beta builds whenever a non-beta sibling from the same family exists in the batch
        const nonBetaFamilies = new Set<string>();
        for (const k of step0) {
          if (!isBetaModBuild(k)) {
            const fk = getBatchFamilyKey(k);
            if (fk) nonBetaFamilies.add(fk);
          }
        }
        const step1 = step0.filter((k) => {
          if (!isBetaModBuild(k)) return true;
          const fk = getBatchFamilyKey(k);
          return !(fk && nonBetaFamilies.has(fk));
        });

        // 2. Per-Family Flavor One-Of Selection: group flavors by baseFamilyId || familyId (not across entire Collection)
        const flavorsByFamily = new Map<string, any[]>();
        for (const k of step1) {
          if (k.relationshipType === "flavor") {
            const fk = getBatchFamilyKey(k) || k.name;
            const list = flavorsByFamily.get(fk) || [];
            list.push(k);
            flavorsByFamily.set(fk, list);
          }
        }
        const chosenFlavorNames = new Set<string>();
        flavorsByFamily.forEach((famFlavors) => {
          const picked =
            famFlavors.find((f) => isEquippedFn(f.name)) ||
            famFlavors.find((f) => !isBrokenOrGhostedFn(f)) ||
            famFlavors[0];
          if (picked?.name) chosenFlavorNames.add(picked.name);
        });
        const step2 = step1.filter(
          (k) => k.relationshipType !== "flavor" || chosenFlavorNames.has(k.name)
        );

        // 3. Intra-Batch Highlander Slot, Community Group & Severity-4 Rival Deduplication
        const indexed = step2.map((mod, origIdx) => ({ mod, origIdx }));
        indexed.sort((a, b) => {
          const aEq = isEquippedFn(a.mod.name) ? 1 : 0;
          const bEq = isEquippedFn(b.mod.name) ? 1 : 0;
          if (aEq !== bEq) return bEq - aEq;
          const aCore = a.mod.relationshipType === "core" ? 1 : 0;
          const bCore = b.mod.relationshipType === "core" ? 1 : 0;
          if (aCore !== bCore) return bCore - aCore;
          return a.origIdx - b.origIdx;
        });

        const accepted: { mod: any; origIdx: number }[] = [];
        const rejectedCrossFamilies = new Set<string>();
        let skippedIntraBatchCount = 0;

        const doItemsClashInBatch = (a: any, b: any): boolean => {
          if (!a || !b || a.name === b.name) return false;
          if (a.hash && b.hash && areArchetypesFn(a.hash, b.hash)) return false;
          const sameModTwins = areExplicitSameModTwins(a, b);
          if (highlanderEnabled) {
            const slotA = resolveModHighlanderSlot(a);
            const slotB = resolveModHighlanderSlot(b);
            if (slotA && slotB && slotA.key === slotB.key && !sameModTwins) {
              return true;
            }
            if (
              a.communityGroupId != null &&
              b.communityGroupId != null &&
              String(a.communityGroupId) === String(b.communityGroupId) &&
              !sameModTwins
            ) {
              return true;
            }
          }
          if (
            interceptEnabled &&
            (hasDirectSeverity4Clash(a, b) || hasDirectSeverity4Clash(b, a))
          ) {
            return true;
          }
          return false;
        };

        for (const cand of indexed) {
          const candFam = getBatchFamilyKey(cand.mod);
          if (
            candFam &&
            rejectedCrossFamilies.has(candFam) &&
            cand.mod.relationshipType !== "addon" &&
            cand.mod.relationshipType !== "flavor"
          ) {
            skippedIntraBatchCount++;
            continue;
          }
          const clashingWinner = accepted.find((acc) =>
            doItemsClashInBatch(cand.mod, acc.mod)
          );
          if (clashingWinner) {
            skippedIntraBatchCount++;
            const winnerFam = getBatchFamilyKey(clashingWinner.mod);
            if (
              candFam &&
              candFam !== winnerFam &&
              cand.mod.relationshipType !== "addon" &&
              cand.mod.relationshipType !== "flavor"
            ) {
              rejectedCrossFamilies.add(candFam);
            }
            continue;
          }
          accepted.push(cand);
        }

        accepted.sort((a, b) => a.origIdx - b.origIdx);
        return {
          selectedKids: accepted.map((entry) => entry.mod),
          skippedIntraBatchCount,
        };
      };

      // Unified Pre-Flight Atomic Logic Alert Gate:
      // Intercepts ANY direct equip or unequip call (Context Menu, Blueprints, Drawers, Shortcuts)
      // that affects another file (Twins, Add-ons, Dependents, Folders, Swaps) or has an active warning
      // (S4 Swords, S3 Tuner, Highlander, Missing DLC/Deps, Game Patch Mismatch, Broken/Unstable).
      if (!swapOpts?.confirmedAlert && !swapOpts?.confirmedSwap && !swapOpts?.skipHighlanderSwap) {
        const liveState = useStore.getState();
        const liveSet = liveState.playSets?.[activePlaySetIndex];
        const selectedVer = liveState.selectedVersion;
        if (liveSet && Array.isArray(liveSet.mods)) {
          const normPreRel = (n: string) =>
            stripPriorityTierPrefix(String(n || ""), activeGameSchema)
              .replace(/\\/g, "/")
              .toLowerCase();
          const normPreBase = (n: string) => normPreRel(n).split("/").pop() || "";

          const equippedExact = new Set<string>();
          const equippedRel = new Set<string>();
          const equippedBase = new Set<string>();
          for (const entry of liveSet.mods) {
            const rawStr =
              typeof entry === "string" ? entry : entry?.name || entry?.path || "";
            if (!rawStr) continue;
            equippedExact.add(rawStr);
            const rel = normPreRel(rawStr);
            if (rel) equippedRel.add(rel);
            const base = rel.split("/").pop() || "";
            if (base) equippedBase.add(base);
          }

          const isCurrentlyEquipped = (name: string): boolean => {
            if (!name) return false;
            if (equippedExact.has(name)) return true;
            const rel = normPreRel(name);
            if (rel && equippedRel.has(rel)) return true;
            const base = rel.split("/").pop() || "";
            return Boolean(base && equippedBase.has(base));
          };

          const allPhysicalVaultMods = modList.filter(
            (m: any) => m && !m.isVirtual && m.name
          );
          const equippedPhysicalMods = allPhysicalVaultMods.filter((m: any) =>
            isCurrentlyEquipped(m.name)
          );

          const preLocalSets = liveState.playSets || [];
          const preAreArchetypes = (h1: string, h2: string): boolean => {
            if (!h1 || !h2) return false;
            return preLocalSets.some(
              (s: any) =>
                (s?.archetypes?.core === h1 &&
                  (s.archetypes?.twins?.includes(h2) ||
                    s.archetypes?.addons?.includes(h2))) ||
                (s?.archetypes?.core === h2 &&
                  (s.archetypes?.twins?.includes(h1) ||
                    s.archetypes?.addons?.includes(h1))) ||
                ((s?.archetypes?.twins?.includes(h1) ||
                  s?.archetypes?.addons?.includes(h1)) &&
                  (s?.archetypes?.twins?.includes(h2) ||
                    s?.archetypes?.addons?.includes(h2)))
            );
          };

          const preIsBrokenOrGhosted = (mObj: any): boolean => {
            if (!mObj) return true;
            if (
              mObj.status === t("status_corrupted", "Corrupted") ||
              String(mObj.status || "").toUpperCase().includes("BROKEN") ||
              mObj.isGhosted
            ) {
              return true;
            }
            const rDLC = parseStringArray(mObj.requiredDLC);
            if (
              rDLC.some((dlc: string) => {
                const baseCode = String(dlc).split(" ")[0].toUpperCase();
                return (
                  baseCode &&
                  baseCode !== "BASE" &&
                  (!ownedDLC.includes(baseCode) || maskedDLC.includes(baseCode))
                );
              })
            ) {
              return true;
            }
            return false;
          };

          const unequippingTargets: any[] = [];
          const equippingTargets: any[] = [];
          const equippingPairs: { modObj: any; parentMod: any }[] = [];
          const equippingNamesSet = new Set<string>();
          const equippingTargetTitles: string[] = [];

          for (const targetName of targetList) {
            const targetMod =
              modMap.get(targetName) ||
              normRelToMod.get(normPreRel(targetName)) ||
              normBaseToMod.get(normPreBase(targetName));
            if (!targetMod) continue;

            const kids = targetMod.isVirtual
              ? Array.from(
                  new Set([
                    ...(byFamilyOrDbId.get(String(targetMod.dbId)) || []),
                    ...(bySetId.get(String(targetMod.dbId)) || []),
                    ...(Array.isArray(targetMod.flavors) ? targetMod.flavors : []),
                  ])
                ).filter((m: any) => m && !m.isVirtual && m.name)
              : [];

            const prePartitioned = targetMod.isVirtual
              ? partitionVirtualBatchKids({
                  rawKids: kids,
                  isEquippedFn: isCurrentlyEquipped,
                  isBrokenOrGhostedFn: preIsBrokenOrGhosted,
                  applyBrokenExclusion: excludeBroken,
                  areArchetypesFn: preAreArchetypes,
                  highlanderEnabled: anarchyRules?.highlander !== false,
                  interceptEnabled: anarchyRules?.intercept !== false,
                })
              : { selectedKids: [], skippedIntraBatchCount: 0 };

            const willEquip = forceRemove
              ? false
              : forceActive
                ? true
                : targetMod.isVirtual
                  ? isCollectionOrLocalFolderCard(targetMod) &&
                    prePartitioned.selectedKids.length > 0
                    ? !prePartitioned.selectedKids.every((k) =>
                        isCurrentlyEquipped(k.name)
                      )
                    : !kids.some((k) => isCurrentlyEquipped(k.name))
                  : !isCurrentlyEquipped(targetMod.name || targetName);

            if (!willEquip) {
              unequippingTargets.push(targetMod);
              continue;
            }

            equippingTargets.push(targetMod);
            equippingTargetTitles.push(
              formatDisplayName(targetMod.displayName || targetMod.name || targetName)
            );

            if (targetMod.isVirtual) {
              for (const k of prePartitioned.selectedKids) {
                if (k?.name) {
                  equippingNamesSet.add(k.name);
                  equippingPairs.push({ modObj: k, parentMod: targetMod });
                }
              }
            } else if (targetMod.name) {
              equippingNamesSet.add(targetMod.name);
              equippingPairs.push({ modObj: targetMod, parentMod: targetMod });
            }
          }

          // A. Pre-Flight Unequip (Yeet Cascade):
          if (
            unequippingTargets.length > 0 &&
            equippingTargets.length === 0 &&
            anarchyRules?.intercept !== false
          ) {
            const cascadeMap = new Map<string, AtomicAffectedModItem>();
            for (const ut of unequippingTargets) {
              const items = computeYeetCascadeForTarget({
                targetMod: ut,
                equippedPhysicalMods,
                activeGameSchema,
                playSets: preLocalSets,
                familyRulesEnabled: anarchyRules?.family !== false,
                dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
              });
              for (const it of items) {
                if (!cascadeMap.has(it.rawName)) {
                  cascadeMap.set(it.rawName, it);
                }
              }
            }
            if (cascadeMap.size > 0) {
              useModalStore.getState().setYeetConfirmPending({
                mode: "yeet_cascade",
                targetTitle:
                  unequippingTargets.length === 1
                    ? formatDisplayName(
                        unequippingTargets[0].displayName || unequippingTargets[0].name
                      )
                    : `${unequippingTargets.length} ${t("term_mods", "{Mods}")}`,
                casualties: Array.from(cascadeMap.values()),
                onConfirm: () =>
                  toggleInActiveSet(
                    targetList,
                    excludeBroken,
                    true,
                    false,
                    { confirmedAlert: true }
                  ),
              });
              return;
            }
          }

          // B. Pre-Flight Equip (Auto-Equip Twins/Deps/Suites + Swaps + Conflicts + Compatibility):
          if (equippingPairs.length > 0) {
            const getPreBaseFamilyKey = (x: any): string =>
              String(x?.baseFamilyId || x?.familyId || x?.dbId || x?.name || "")
                .split("@")[0]
                .trim()
                .toLowerCase();

            const seenRivalKeys = new Set<string>();
            const dedupedRivals: AtomicAffectedModItem[] = [];
            const matchedSlotLabels: string[] = [];
            const fatalConflicts: AtomicAffectedModItem[] = [];
            const tier3Conflicts: AtomicAffectedModItem[] = [];
            const seenFatal = new Set<string>();
            const seenTier3 = new Set<string>();
            const brokenMods: AtomicAffectedModItem[] = [];
            const unstableMods: AtomicAffectedModItem[] = [];
            const seenHealth = new Set<string>();
            const missingPacksSet = new Set<string>();
            const missingDeps: AtomicAffectedModItem[] = [];
            const seenMissingDep = new Set<string>();
            const mismatchedVersSet = new Set<string>();
            let isGameVersionMismatch = false;
            const autoEquipMap = new Map<string, AtomicAffectedModItem>();

            for (const et of equippingTargets) {
              const peers = computeAutoEquipPeersForTarget({
                targetMod: et,
                allPhysicalMods: allPhysicalVaultMods,
                isModNameEquipped: isCurrentlyEquipped,
                activeGameSchema,
                playSets: preLocalSets,
                familyRulesEnabled: anarchyRules?.family !== false,
                dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
              });
              for (const p of peers) {
                if (!equippingNamesSet.has(p.rawName) || et.isVirtual) {
                  if (!autoEquipMap.has(p.rawName)) autoEquipMap.set(p.rawName, p);
                }
              }
            }

            const extRegex = getExtensionRegex(activeGameSchema);

            for (const { modObj, parentMod } of equippingPairs) {
              // 1. Health & Game Version & DLC & Missing Deps
              if (getModIsBrokenForVersion(modObj, selectedVer) && !seenHealth.has(modObj.name)) {
                seenHealth.add(modObj.name);
                brokenMods.push(toAffectedModItem(modObj, "broken"));
              } else if (getModIsUnstable(modObj) && !seenHealth.has(modObj.name)) {
                seenHealth.add(modObj.name);
                unstableMods.push(toAffectedModItem(modObj, "unstable"));
              }

              const vList = parseStringArray(modObj.compatible_versions);
              if (selectedVer && vList.length > 0 && !isVersionMatch(vList, selectedVer)) {
                isGameVersionMismatch = true;
                vList.forEach((v) => mismatchedVersSet.add(v));
              }

              [...parseStringArray(modObj.requiredDLC), ...parseStringArray(parentMod?.requiredDLC)].forEach(
                (dlc: string) => {
                  const code = String(dlc).split(" ")[0].toUpperCase().trim();
                  if (
                    code &&
                    code !== "BASE" &&
                    (!ownedDLC.includes(code) || maskedDLC.includes(code))
                  ) {
                    missingPacksSet.add(dlc);
                  }
                }
              );

              const allReqs = [
                ...(Array.isArray(modObj.requirements) ? modObj.requirements : []),
                ...(Array.isArray(modObj.twins) ? modObj.twins : []),
              ];
              for (const req of allReqs) {
                if (!req) continue;
                const reqId = String(
                  typeof req === "string" ? req : req.id || req.dbId || req.hash || ""
                )
                  .split("@")[0]
                  .trim();
                const reqName = String(
                  typeof req === "string"
                    ? req.split("@").pop() || req
                    : req.name || req.displayName || reqId
                ).trim();
                const reqBase = reqName
                  .split(/[\\/]/)
                  .pop()
                  ?.replace(extRegex, "")
                  .toUpperCase()
                  .replace(/_SCRIPT(S)?$/i, "");
                let match = null;
                if (reqId) {
                  match =
                    byDbId.get(reqId) ||
                    hashToMod.get(reqId) ||
                    byInterchangeableId.get(reqId) ||
                    byFamilyOrDbId.get(reqId)?.find((m: any) => !m.isVirtual);
                }
                if (!match && reqBase && isNaN(Number(reqName))) {
                  match =
                    (byParsedBaseName.get(reqBase) || [])[0] ||
                    namesAndDisplayNames.find(
                      (n) =>
                        n.displayNameUpper.includes(reqBase) ||
                        n.displayNameSpaced.includes(reqBase.replace(/_/g, " "))
                    )?.orig;
                }
                if (!match) {
                  const dk = (reqId || reqBase || reqName).toLowerCase();
                  if (dk && !seenMissingDep.has(dk)) {
                    seenMissingDep.add(dk);
                    missingDeps.push(
                      toAffectedModItem(
                        typeof req === "object" ? req : { id: reqId || reqName, name: reqName },
                        "missing_dep"
                      )
                    );
                  }
                }
              }

              // 2. Highlander / Flavor / Beta Swaps
              if (anarchyRules?.highlander !== false) {
                const allowParentSlotFallback =
                  modObj.relationshipType !== "addon" && modObj.relationshipType !== "flavor";
                const modSlot =
                  resolveModHighlanderSlot(modObj) ||
                  (allowParentSlotFallback ? resolveModHighlanderSlot(parentMod) : null);
                const modBaseFam = getPreBaseFamilyKey(modObj);
                const rivalCandidates = new Set<any>();

                if (modSlot) {
                  const hs = byHighlanderSlot.get(modSlot.key);
                  if (hs) hs.forEach((m) => rivalCandidates.add(m));
                }
                if (modObj.communityGroupId != null) {
                  const cg = byCommunityGroup.get(String(modObj.communityGroupId));
                  if (cg) cg.forEach((m) => rivalCandidates.add(m));
                }
                const famKey = modObj.familyId || modObj.dbId;
                if (famKey != null) {
                  const fam = byFamilyOrDbId.get(String(famKey));
                  if (fam) fam.forEach((m) => rivalCandidates.add(m));
                }

                rivalCandidates.forEach((m: any) => {
                  if (
                    !m ||
                    m.isVirtual ||
                    !m.name ||
                    equippingNamesSet.has(m.name) ||
                    !isCurrentlyEquipped(m.name)
                  ) {
                    return;
                  }
                  if (areCoupledTwins(modObj, m, { activeGameSchema, playSets: preLocalSets })) {
                    return;
                  }
                  const mSlot = resolveModHighlanderSlot(m);
                  const mBaseFam = getPreBaseFamilyKey(m);
                  const isHighlanderSlotRival = Boolean(
                    modSlot && mSlot && mSlot.key === modSlot.key
                  );
                  const isIntraFamilyFlavorRival = Boolean(
                    modObj.relationshipType === "flavor" &&
                      m.relationshipType === "flavor" &&
                      modBaseFam &&
                      mBaseFam === modBaseFam
                  );
                  const isCommunityRival = Boolean(
                    m.communityGroupId &&
                      String(m.communityGroupId) === String(modObj.communityGroupId)
                  );
                  const isBetaRival =
                    !modObj._ungroupedFamilyId &&
                    !m._ungroupedFamilyId &&
                    isBetaModBuild(modObj) !== isBetaModBuild(m) &&
                    (String(m.familyId) === String(modObj.familyId) ||
                      String(m.dbId) === String(modObj.familyId || modObj.dbId));

                  if (
                    isHighlanderSlotRival ||
                    isIntraFamilyFlavorRival ||
                    isCommunityRival ||
                    isBetaRival
                  ) {
                    const isModuleScoped =
                      m.relationshipType === "addon" ||
                      m.relationshipType === "flavor" ||
                      (modBaseFam && mBaseFam === modBaseFam);
                    const dedupKey =
                      isHighlanderSlotRival && !isModuleScoped
                        ? mBaseFam || m.name
                        : m.name;
                    if (seenRivalKeys.has(dedupKey)) return;
                    seenRivalKeys.add(dedupKey);

                    let rivalTitle = formatDisplayName(m.displayName || m.name);
                    if (isHighlanderSlotRival && !isModuleScoped && (m.familyId || m.dbId)) {
                      const parentFolder = modList.find(
                        (vm: any) =>
                          vm?.isVirtual &&
                          (String(vm.dbId) === String(m.familyId || m.dbId) ||
                            String(vm.baseFamilyId || "").toLowerCase() === mBaseFam)
                      );
                      if (parentFolder?.displayName) {
                        rivalTitle = formatDisplayName(parentFolder.displayName);
                      }
                    }
                    if (
                      isHighlanderSlotRival &&
                      modSlot?.label &&
                      !matchedSlotLabels.includes(modSlot.label)
                    ) {
                      matchedSlotLabels.push(modSlot.label);
                    }
                    dedupedRivals.push(
                      toAffectedModItem(
                        { ...m, _displayTitle: rivalTitle },
                        isHighlanderSlotRival
                          ? "swap_highlander"
                          : isBetaRival
                            ? "swap_beta"
                            : "swap_flavor",
                        { slotLabel: isHighlanderSlotRival ? modSlot?.label : undefined }
                      )
                    );
                  }
                });
              }

              // 3. Severity 4 & Severity 3 Conflicts
              const modStem = getModBaseNoScript(modObj.name, activeGameSchema);
              const modDispUp = String(modObj.displayName || "").toUpperCase();
              const checkConfRow = (c: any, enemyObj: any) => {
                if (!c || !enemyObj?.name || equippingNamesSet.has(enemyObj.name)) return;
                if (!isCurrentlyEquipped(enemyObj.name)) return;
                if (preAreArchetypes(modObj.hash, enemyObj.hash)) return;
                const rank = Number(c.severity_rank || 4);
                if (rank === 4 && anarchyRules?.intercept !== false && !seenFatal.has(enemyObj.name)) {
                  seenFatal.add(enemyObj.name);
                  fatalConflicts.push(
                    toAffectedModItem(enemyObj, "conflict_s4", {
                      note: c.conflict_note || c.resolution_note,
                    })
                  );
                } else if (rank === 3 && !seenTier3.has(enemyObj.name)) {
                  seenTier3.add(enemyObj.name);
                  tier3Conflicts.push(
                    toAffectedModItem(enemyObj, "conflict_s3", {
                      note: c.conflict_note || c.resolution_note,
                    })
                  );
                }
              };

              if (Array.isArray(modObj.conflicts)) {
                for (const c of modObj.conflicts) {
                  let enemy: any = null;
                  if (c?.enemy_id) {
                    enemy =
                      byDbId.get(String(c.enemy_id)) ||
                      (byFamilyOrDbId.get(String(c.enemy_id)) || []).find(
                        (em: any) => !em.isVirtual && isCurrentlyEquipped(em.name)
                      );
                  }
                  if (!enemy && c?.enemy_name) {
                    const ec = getModBaseNoScript(c.enemy_name, activeGameSchema);
                    enemy = (byParsedBaseName.get(ec) || []).find((em: any) =>
                      isCurrentlyEquipped(em?.name)
                    );
                  }
                  if (enemy) checkConfRow(c, enemy);
                }
              }
              for (const eqM of modsWithConflicts) {
                if (!eqM?.name || !isCurrentlyEquipped(eqM.name)) continue;
                for (const c of eqM.conflicts || []) {
                  const matchId = c?.enemy_id && String(modObj.dbId) === String(c.enemy_id);
                  const ec = c?.enemy_name ? getModBaseNoScript(c.enemy_name, activeGameSchema) : "";
                  const matchName = Boolean(ec && (modStem === ec || modDispUp === ec));
                  if (matchId || matchName) {
                    checkConfRow(c, eqM);
                  }
                }
              }
            }

            const autoEquipItems = Array.from(autoEquipMap.values());
            const missingPacks = Array.from(missingPacksSet);
            const hasAnyEquipAlert =
              dedupedRivals.length > 0 ||
              fatalConflicts.length > 0 ||
              tier3Conflicts.length > 0 ||
              brokenMods.length > 0 ||
              unstableMods.length > 0 ||
              missingDeps.length > 0 ||
              missingPacks.length > 0 ||
              isGameVersionMismatch ||
              autoEquipItems.length > 0;

            if (hasAnyEquipAlert) {
              const targetTitle =
                equippingTargetTitles.length === 1
                  ? equippingTargetTitles[0]
                  : `${equippingTargetTitles.length} ${t("term_mods", "{Mods}")}`;
              useModalStore.getState().setYeetConfirmPending({
                mode: "pre_equip",
                targetTitle,
                slotName: matchedSlotLabels[0] || "",
                rivals: dedupedRivals,
                autoEquipItems,
                fatalConflicts,
                tier3Conflicts,
                brokenMods,
                unstableMods,
                missingDeps,
                missingPacks,
                isGameVersionMismatch,
                requiredGameVersion:
                  mismatchedVersSet.size > 0
                    ? Array.from(mismatchedVersSet).join(", ")
                    : "",
                selectedGameVersion: selectedVer || "",
                onConfirm: () =>
                  toggleInActiveSet(
                    targetList,
                    false,
                    false,
                    true,
                    { confirmedSwap: true, confirmedAlert: true }
                  ),
                onKeepBoth:
                  dedupedRivals.length > 0
                    ? () =>
                        toggleInActiveSet(
                          targetList,
                          false,
                          false,
                          true,
                          { skipHighlanderSwap: true, confirmedAlert: true }
                        )
                    : undefined,
              });
              return;
            }
          }
        }
      }

      console.time("PlaySetLogic: toggleInActiveSet");
      let totalSkippedIntraBatch = 0;
      setPlaySets((prevSets) => {
        const currentSet = prevSets[activePlaySetIndex];
        if (!currentSet) {
          console.timeEnd("PlaySetLogic: toggleInActiveSet");
          return prevSets;
        }
        const currentRules = anarchyRules || {
          highlander: true,
          family: true,
          dependencies: true,
          intercept: true,
        };
        const rawNewMods = new Set<any>(currentSet.mods);
        const healedMods = new Set<any>();
        const localSets = prevSets;
        const tierFolders: string[] = [];
        if (Array.isArray(activeGameSchema?.load_order?.priority_tiers)) {
          for (const tObj of activeGameSchema.load_order.priority_tiers) {
            const f = String(tObj?.folder || "").trim().toLowerCase();
            if (f && !tierFolders.includes(f)) tierFolders.push(f);
          }
        }
        const hasTierPrefix = (pathStr: string) => {
          const lower = pathStr.toLowerCase();
          return tierFolders.some(
            (tf) => lower.startsWith(`${tf}/`) || lower.startsWith(`${tf}\\`)
          );
        };
        const stripTierPrefix = (pathStr: string) => {
          let cur = pathStr;
          let changed = true;
          while (changed) {
            changed = false;
            const lower = cur.toLowerCase();
            for (const tf of tierFolders) {
              if (lower.startsWith(`${tf}/`) || lower.startsWith(`${tf}\\`)) {
                cur = cur.slice(tf.length + 1);
                changed = true;
                break;
              }
            }
          }
          return cur;
        };
        const sanctuaryMods = new Map<string, any>();
        rawNewMods.forEach((mObj: any) => {
          const m = typeof mObj === "string" ? mObj : mObj.name || mObj.path || "";
          if (hasTierPrefix(m)) {
            const cleanM = m.split(/[\\/]/).pop()?.toLowerCase();
            if (cleanM) sanctuaryMods.set(cleanM, mObj);
          }
        });

        rawNewMods.forEach((mObj: any) => {
          const m = typeof mObj === "string" ? mObj : mObj.name || mObj.path || "";
          if (hasTierPrefix(m)) {
            healedMods.add(mObj);
          } else {
            const cleanM = m.split(/[\\/]/).pop()?.toLowerCase();
            const foundSanc = cleanM ? sanctuaryMods.get(cleanM) : null;
            if (foundSanc) healedMods.add(foundSanc);
            else healedMods.add(mObj);
          }
        });
        const newMods = healedMods;

        const normRelPath = (n: string) =>
          stripTierPrefix(String(n || ""))
            .replace(/\\/g, "/")
            .toLowerCase();
        const normBaseName = (n: string) => normRelPath(n).split("/").pop() || "";

        // O(1) lookup maps synchronized with `newMods`
        const exactEntryMap = new Map<string, any>();
        const normRelEntryMap = new Map<string, any>();
        const baseNameEntryMap = new Map<string, any>();

        const indexEntry = (mObj: any) => {
          const strM = typeof mObj === "string" ? mObj : mObj?.name || mObj?.path || "";
          if (!strM) return;
          exactEntryMap.set(strM, mObj);
          const rel = normRelPath(strM);
          if (rel) normRelEntryMap.set(rel, mObj);
          const base = rel.split("/").pop() || "";
          if (base) baseNameEntryMap.set(base, mObj);
        };

        const unindexEntry = (mObj: any) => {
          const strM = typeof mObj === "string" ? mObj : mObj?.name || mObj?.path || "";
          if (!strM) return;
          if (exactEntryMap.get(strM) === mObj) exactEntryMap.delete(strM);
          const rel = normRelPath(strM);
          if (rel && normRelEntryMap.get(rel) === mObj) normRelEntryMap.delete(rel);
          const base = rel.split("/").pop() || "";
          if (base && baseNameEntryMap.get(base) === mObj) baseNameEntryMap.delete(base);
        };

        newMods.forEach(indexEntry);

        const findEntryInNewMods = (name: string): any => {
          if (!name) return undefined;
          const exact = exactEntryMap.get(name);
          if (exact !== undefined && newMods.has(exact)) return exact;
          const rel = normRelPath(name);
          if (rel) {
            const byRel = normRelEntryMap.get(rel);
            if (byRel !== undefined && newMods.has(byRel)) return byRel;
          }
          const base = rel.split("/").pop() || "";
          if (base) {
            const byBase = baseNameEntryMap.get(base);
            if (byBase !== undefined && newMods.has(byBase)) return byBase;
          }
          return undefined;
        };

        const hasInNewMods = (name: string) => findEntryInNewMods(name) !== undefined;

        const areArchetypes = (hash1: string, hash2: string) => {
          if (!hash1 || !hash2) return false;
          return localSets.some(
            (s: any) =>
              (s.archetypes?.core === hash1 &&
                (s.archetypes?.twins?.includes(hash2) ||
                  s.archetypes?.addons?.includes(hash2))) ||
              (s.archetypes?.core === hash2 &&
                (s.archetypes?.twins?.includes(hash1) ||
                  s.archetypes?.addons?.includes(hash1))) ||
              ((s.archetypes?.twins?.includes(hash1) ||
                s.archetypes?.addons?.includes(hash1)) &&
                (s.archetypes?.twins?.includes(hash2) ||
                  s.archetypes?.addons?.includes(hash2)))
          );
        };

        const checkGhosted = (mObj: any) => {
          if (mObj.isGhosted) return true;
          let rDLC = mObj.requiredDLC || [];
          if (typeof rDLC === "string")
            rDLC = rDLC
              .split(",")
              .map((s: string) => s.trim())
              .filter(Boolean);
          if (
            rDLC.some((dlc: string) => {
              const baseCode = dlc.split(" ")[0].toUpperCase();
              return !ownedDLC.includes(baseCode) || maskedDLC.includes(baseCode);
            })
          )
            return true;
          if (mObj.requirements) {
            const hasMissing = mObj.requirements.some((req: any) => {
              const reqId = typeof req === "string" ? req : req.id || req.dbId;
              const reqName = typeof req === "string" ? req : req.name;
              const reqBaseName =
                precomputedBaseNames.get(reqName) ||
                reqName
                  ?.split(/[\\/]/)
                  .pop()
                  ?.replace(getExtensionRegex(activeGameSchema), "")
                  .toUpperCase()
                  .replace(/_SCRIPT(S)?$/i, "") ||
                "";
              const isReqNumeric = !isNaN(Number(reqName));
              let match = null;
              if (reqId) {
                const reqKey = String(reqId);
                match =
                  byDbId.get(reqKey) ||
                  hashToMod.get(reqId) ||
                  byFamilyOrDbId.get(reqKey)?.find((m: any) => !m.isVirtual) ||
                  byInterchangeableId.get(reqKey);
              }
              if (!match && !isReqNumeric && reqBaseName) {
                match = namesAndDisplayNames.find(
                  (n) =>
                    n.displayNameUpper.includes(reqBaseName) ||
                    n.displayNameSpaced.includes(reqBaseName.replace(/_/g, " "))
                )?.orig;
              }
              return !match;
            });
            if (hasMissing) return true;
          }
          if (mObj.conflicts && mObj.conflicts.length > 0 && currentRules.intercept !== false) {
            const hasFatal = mObj.conflicts.some((c: any) => {
              if (c.severity_rank != 4) return false;
              if (c.enemy_id) {
                const enemyMod =
                  byDbId.get(String(c.enemy_id)) ||
                  byFamilyOrDbId.get(String(c.enemy_id))?.find((m: any) => !m.isVirtual);
                if (enemyMod && hasInNewMods(enemyMod.name)) {
                  if (mObj.hash && enemyMod.hash && areArchetypes(mObj.hash, enemyMod.hash)) {
                    return false;
                  }
                  return true;
                }
              }
              if (c.enemy_name) {
                const targetClean = c.enemy_name
                  .replace(/\.[^/.]+$/i, "")
                  .toUpperCase()
                  .replace(/_SCRIPT(S)?$/i, "");
                const cands = byParsedBaseName.get(targetClean) || [];
                for (const cand of cands) {
                  if (cand?.name && hasInNewMods(cand.name)) {
                    if (mObj.hash && cand.hash && areArchetypes(mObj.hash, cand.hash)) {
                      continue;
                    }
                    return true;
                  }
                }
              }
              return false;
            });
            if (hasFatal) return true;
          }
          return false;
        };

        const deletedInPass = new Set<string>();

        const removeEntryByName = (nameToRemove: string): boolean => {
          const entry = findEntryInNewMods(nameToRemove);
          if (entry === undefined) return false;
          unindexEntry(entry);
          newMods.delete(entry);
          deletedInPass.add(nameToRemove);
          return true;
        };

        const deepDelete = (nameToDelete: string, shallow: boolean = false) => {
          if (!removeEntryByName(nameToDelete)) return;

          const mDataDelete =
            modMap.get(nameToDelete) ||
            normRelToMod.get(normRelPath(nameToDelete)) ||
            normBaseToMod.get(normBaseName(nameToDelete));
          const targetClean = precomputedBaseNames.get(nameToDelete) || "";
          if (targetClean && !mDataDelete?._ungroupedFamilyId) {
            const sameBaseMods = byParsedBaseName.get(targetClean);
            if (sameBaseMods) {
              for (const sib of sameBaseMods) {
                if (
                  sib?.name &&
                  sib.name !== nameToDelete &&
                  !sib._ungroupedFamilyId &&
                  sib.relationshipType !== "addon" &&
                  sib.relationshipType !== "flavor"
                ) {
                  removeEntryByName(sib.name);
                }
              }
            }
          }

          if (mDataDelete && currentRules.family !== false && !mDataDelete._ungroupedFamilyId) {
            // Bidirectionally remove all coupled Twins (Core <-> Twin, Twin <-> Twin, archetypes, explicit twins[])
            const famAnchor = mDataDelete.familyId || mDataDelete.dbId;
            const twinPool = new Set<any>([
              ...(famAnchor ? byFamilyOrDbId.get(String(famAnchor)) || [] : []),
              ...(targetClean ? byParsedBaseName.get(targetClean) || [] : []),
            ]);
            if (Array.isArray(mDataDelete.twins) && mDataDelete.twins.length > 0) {
              modList.forEach((cand: any) => {
                if (!cand?.isVirtual && cand?.name && hasInNewMods(cand.name)) {
                  twinPool.add(cand);
                }
              });
            }
            twinPool.forEach((cand: any) => {
              if (
                cand?.name &&
                !cand.isVirtual &&
                hasInNewMods(cand.name) &&
                areCoupledTwins(mDataDelete, cand, {
                  activeGameSchema,
                  playSets: localSets,
                })
              ) {
                deepDelete(cand.name, true);
              }
            });

            // If removing a Core or Twin trunk member, cascade to equipped Add-ons / Flavors of that family
            const delRole = String(mDataDelete.relationshipType || "").toLowerCase();
            const isTrunk =
              !delRole ||
              delRole === "core" ||
              delRole === "twin" ||
              (mDataDelete.dbId &&
                famAnchor &&
                String(mDataDelete.dbId) === String(famAnchor));
            if (isTrunk && famAnchor && !shallow) {
              const famSibs = byFamilyOrDbId.get(String(famAnchor)) || [];
              famSibs.forEach((sib: any) => {
                if (sib?.name && !sib.isVirtual && hasInNewMods(sib.name)) {
                  deepDelete(sib.name, true);
                }
              });
            }

            const matchingSet = localSets.find(
              (s: any) =>
                s.archetypes?.core === mDataDelete.hash ||
                s.archetypes?.twins?.includes(mDataDelete.hash)
            );
            if (matchingSet) {
              const children = [
                matchingSet.archetypes?.core,
                ...(matchingSet.archetypes?.twins || []),
                ...(matchingSet.archetypes?.addons || []),
              ].filter(Boolean);
              children.forEach((childHash: string) => {
                const childMod = hashToMod.get(childHash);
                if (childMod && childMod.name && hasInNewMods(childMod.name)) {
                  deepDelete(childMod.name, true);
                }
              });
            }
          }
        };

        const getModBaseFamilyKey = (x: any): string =>
          String(x?.baseFamilyId || x?.familyId || x?.dbId || x?.name || "")
            .split("@")[0]
            .trim()
            .toLowerCase();

        const applyConflicts = (modObj: any) => {
          if (currentRules.highlander !== false && !swapOpts?.skipHighlanderSwap) {
            const rivalCandidates = new Set<any>();
            const modSlot = resolveModHighlanderSlot(modObj);
            const modBaseFam = getModBaseFamilyKey(modObj);
            if (modSlot) {
              const hs = byHighlanderSlot.get(modSlot.key);
              if (hs) hs.forEach((m) => rivalCandidates.add(m));
            }
            if (modObj.communityGroupId != null) {
              const cg = byCommunityGroup.get(String(modObj.communityGroupId));
              if (cg) cg.forEach((m) => rivalCandidates.add(m));
            }
            const famKey = modObj.familyId || modObj.dbId;
            if (famKey != null) {
              const fam = byFamilyOrDbId.get(String(famKey));
              if (fam) fam.forEach((m) => rivalCandidates.add(m));
            }

            rivalCandidates.forEach((m: any) => {
              if (!m || m.isVirtual || !m.name || m.name === modObj.name) return;
              if (!hasInNewMods(m.name)) return;
              const mSlot = resolveModHighlanderSlot(m);
              const mBaseFam = getModBaseFamilyKey(m);
              const mCleanId = String(m.dbId || m.id || "").trim();
              const isExplicitTwin =
                modObj.relationshipType === "twin" ||
                m.relationshipType === "twin" ||
                (Array.isArray(modObj.interchangeableIds) &&
                  mCleanId &&
                  modObj.interchangeableIds.map(String).includes(mCleanId)) ||
                Boolean(
                  precomputedBaseNames.get(modObj.name) &&
                  precomputedBaseNames.get(modObj.name) === precomputedBaseNames.get(m.name)
                );
              const areSameModTwins = Boolean(
                modBaseFam && mBaseFam === modBaseFam && isExplicitTwin
              );
              const isHighlanderSlotRival = Boolean(
                modSlot &&
                mSlot &&
                mSlot.key === modSlot.key &&
                !areSameModTwins
              );
              const isIntraFamilyFlavorRival = Boolean(
                modObj.relationshipType === "flavor" &&
                m.relationshipType === "flavor" &&
                modBaseFam &&
                mBaseFam === modBaseFam
              );
              const isCommunityRival = Boolean(
                m.communityGroupId &&
                String(m.communityGroupId) === String(modObj.communityGroupId)
              );
              const isBetaRival =
                !modObj._ungroupedFamilyId &&
                !m._ungroupedFamilyId &&
                isBetaModBuild(modObj) !== isBetaModBuild(m) &&
                (String(m.familyId) === String(modObj.familyId) ||
                  String(m.dbId) === String(modObj.familyId || modObj.dbId));

              if (
                isHighlanderSlotRival ||
                isIntraFamilyFlavorRival ||
                isCommunityRival ||
                isBetaRival
              ) {
                deepDelete(m.name, true);
                if (
                  isHighlanderSlotRival &&
                  mBaseFam !== modBaseFam &&
                  m.relationshipType !== "addon" &&
                  m.relationshipType !== "flavor" &&
                  (m.familyId || m.dbId)
                ) {
                  const rivalFam = byFamilyOrDbId.get(String(m.familyId || m.dbId));
                  if (rivalFam) {
                    rivalFam.forEach((sib: any) => {
                      const sibIsCoreOrCompanion =
                        sib.relationshipType !== "addon" && sib.relationshipType !== "flavor";
                      if (
                        sib &&
                        !sib.isVirtual &&
                        sib.name &&
                        hasInNewMods(sib.name) &&
                        getModBaseFamilyKey(sib) === mBaseFam &&
                        (sibIsCoreOrCompanion || !m.relationshipType || m.relationshipType === "core")
                      ) {
                        deepDelete(sib.name, true);
                      }
                    });
                  }
                }
                setStatus(
                  `${t("radar_intercept", "RADAR")}: ${formatDisplayName(modObj.displayName || modObj.name)} ${t("flavor_replaced", "Will Replace")} ${formatDisplayName(m.displayName || m.name)}.`
                );
              }
            });
          }
          if (modObj.conflicts && modObj.conflicts.length > 0 && currentRules.intercept !== false) {
            modObj.conflicts.forEach((c: any) => {
              if (c.severity_rank == 4 && currentRules.intercept !== false) {
                let matchedMod: any = null;
                if (c.enemy_id) {
                  const cand =
                    byDbId.get(String(c.enemy_id)) ||
                    byFamilyOrDbId.get(String(c.enemy_id))?.find((m: any) => !m.isVirtual && hasInNewMods(m.name));
                  if (cand && hasInNewMods(cand.name)) matchedMod = cand;
                }
                if (!matchedMod && c.enemy_name) {
                  const targetClean = c.enemy_name
                    .replace(/\.[^/.]+$/i, "")
                    .toUpperCase()
                    .replace(/_SCRIPT(S)?$/i, "");
                  const cands = byParsedBaseName.get(targetClean) || [];
                  matchedMod = cands.find((m: any) => m?.name && hasInNewMods(m.name));
                }
                if (matchedMod && matchedMod.name) {
                  deepDelete(matchedMod.name, true);
                  setStatus(
                    `${t("anarchy_intercept", "Conflict Intercept")}: ${formatDisplayName(matchedMod.displayName || matchedMod.name)} ${t("artifact_removed", "Will {Remove}")} due to collision with ${formatDisplayName(modObj.displayName || modObj.name)}.`
                  );
                }
              }
            });
          }
        };

        const batchAddedNames = new Set<string>();
        let isRecordingBatchPass = false;

        const addPathCleanly = (nameToAdd: string) => {
          if (!nameToAdd) return;
          const targetBase = normBaseName(nameToAdd);
          if (targetBase) {
            const existing = baseNameEntryMap.get(targetBase);
            if (existing !== undefined && newMods.has(existing)) {
              const strE =
                typeof existing === "string"
                  ? existing
                  : existing?.name || existing?.path || "";
              if (strE !== nameToAdd && stripTierPrefix(strE) === strE) {
                unindexEntry(existing);
                newMods.delete(existing);
              }
            }
          }
          newMods.add(nameToAdd);
          indexEntry(nameToAdd);
          if (isRecordingBatchPass) {
            batchAddedNames.add(nameToAdd);
          }
        };

        const addWithFamily = (modObj: any) => {
          if (!modObj || !modObj.name) return;
          if (
            excludeBroken &&
            (modObj.status === t("status_corrupted", "Corrupted") ||
              modObj.status?.includes("BROKEN") ||
              checkGhosted(modObj))
          ) {
            setStatus(
              t(
                "critical_action",
                "CRITICAL ACTION REQUIRED: Fatal conflicts require resolution before deployment"
              )
            );
            return;
          }
          addPathCleanly(modObj.name);
          applyConflicts(modObj);

          if (currentRules.intercept !== false && modsWithConflicts.length > 0) {
            const modObjClean = precomputedBaseNames.get(modObj.name) || "";
            const modObjDispUpper = modObj.displayName?.toUpperCase() || "";
            for (const activeM of modsWithConflicts) {
              if (!activeM?.name || activeM.name === modObj.name || !hasInNewMods(activeM.name)) {
                continue;
              }
              for (const c of activeM.conflicts) {
                if (c.severity_rank == 4) {
                  let isReverseMatch = false;
                  if (c.enemy_id && String(modObj.dbId) === String(c.enemy_id)) {
                    isReverseMatch = true;
                  }
                  if (!isReverseMatch && c.enemy_name) {
                    const targetClean = c.enemy_name
                      .replace(/\.[^/.]+$/i, "")
                      .toUpperCase()
                      .replace(/_SCRIPT(S)?$/i, "");
                    if (modObjClean === targetClean || modObjDispUpper === targetClean) {
                      isReverseMatch = true;
                    }
                  }
                  if (isReverseMatch) {
                    deepDelete(activeM.name, true);
                    setStatus(
                      `${t("anarchy_intercept", "Conflict Intercept")}: ${formatDisplayName(activeM.displayName || activeM.name)} ${t("artifact_removed", "Will {Remove}")} due to collision with ${formatDisplayName(modObj.displayName || modObj.name)}.`
                    );
                    break;
                  }
                }
              }
            }
          }

          const anchor = modObj.familyId || modObj.dbId;
          const modBaseName = precomputedBaseNames.get(modObj.name) || "";
          const candidateMods = new Set<any>();
          if (anchor && currentRules.family !== false) {
            const famCandidates = byFamilyOrDbId.get(String(anchor));
            if (famCandidates) famCandidates.forEach((c) => candidateMods.add(c));
          }
          if (modBaseName) {
            const baseCandidates = byParsedBaseName.get(modBaseName);
            if (baseCandidates) baseCandidates.forEach((c) => candidateMods.add(c));
          }

          candidateMods.forEach((m) => {
            if (!m || m.isVirtual || !m.name || m.name === modObj.name) return;
            const isTwinMatch = areCoupledTwins(modObj, m, {
              activeGameSchema,
              playSets: localSets,
            });
            const mRole = String(m.relationshipType || "").toLowerCase();
            const objRole = String(modObj.relationshipType || "").toLowerCase();
            const isRequiredParentTrunkForAddonOrFlavor =
              !modObj._ungroupedFamilyId &&
              !m._ungroupedFamilyId &&
              (objRole === "addon" || objRole === "flavor") &&
              (!mRole || mRole === "core" || mRole === "twin") &&
              !isBetaModBuild(m);

            if (
              (anchor &&
                currentRules.family !== false &&
                (String(m.familyId) === String(anchor) ||
                  String(m.dbId) === String(anchor))) ||
              isTwinMatch
            ) {
              const objV = modObj.version;
              const mV = m.version;
              const sharesVersion =
                !objV ||
                !mV ||
                objV === "v.Local" ||
                mV === "v.Local" ||
                objV === mV;
              if (!sharesVersion && !isTwinMatch && !isRequiredParentTrunkForAddonOrFlavor) {
                return;
              }

              const isRival =
                (mRole === "flavor" && m.name !== modObj.name) ||
                (isBetaModBuild(m) !== isBetaModBuild(modObj) &&
                  !isRequiredParentTrunkForAddonOrFlavor) ||
                (m.communityGroupId &&
                  String(m.communityGroupId) === String(modObj.communityGroupId) &&
                  m.name !== modObj.name);

              const isAddonOfTarget =
                mRole === "addon" ||
                (m.hash && modObj.hash
                  ? localSets.some(
                      (s: any) =>
                        (s.archetypes?.core === modObj.hash ||
                          s.archetypes?.twins?.includes(modObj.hash)) &&
                        s.archetypes?.addons?.includes(m.hash)
                    )
                  : false);

              if (
                !isRival &&
                !isAddonOfTarget &&
                !isBetaModBuild(m) &&
                (mRole === "twin" ||
                  mRole === "core" ||
                  !mRole ||
                  isTwinMatch ||
                  isRequiredParentTrunkForAddonOrFlavor)
              ) {
                if (
                  !(
                    excludeBroken &&
                    (m.status === t("status_corrupted", "Corrupted") ||
                      m.status?.includes("BROKEN") ||
                      checkGhosted(m))
                  )
                ) {
                  if (!deletedInPass.has(m.name) && !hasInNewMods(m.name)) {
                    applyConflicts(m);
                    addPathCleanly(m.name);
                  }
                }
              }
            }
          });
        };

        let didAnyEquip = false;
        let didAnyUnequip = false;
        const isBrokenOrGhostedInPass = (mObj: any): boolean =>
          Boolean(
            !mObj ||
              mObj.status === t("status_corrupted", "Corrupted") ||
              mObj.status?.includes("BROKEN") ||
              checkGhosted(mObj)
          );

        isRecordingBatchPass = true;
        for (const targetName of targetList) {
          const targetMod =
            modMap.get(targetName) ||
            normRelToMod.get(normRelPath(targetName)) ||
            normBaseToMod.get(normBaseName(targetName));

          if (!targetMod) {
            if (forceRemove) {
              if (removeEntryByName(targetName)) {
                didAnyUnequip = true;
                setStatus(
                  `${t("anarchy_intercept", "Conflict Intercept")}: ${formatDisplayName(targetName)} ${t("artifact_removed", "Will {Remove}")}.`
                );
              }
            }
            continue;
          }

          const kids = targetMod.isVirtual
            ? Array.from(
              new Set([
                ...(byFamilyOrDbId.get(String(targetMod.dbId)) || []),
                ...(bySetId.get(String(targetMod.dbId)) || []),
                ...(Array.isArray(targetMod.flavors) ? targetMod.flavors : []),
              ])
            ).filter((m: any) => m && !m.isVirtual && m.name)
            : [];

          const partitioned = targetMod.isVirtual
            ? partitionVirtualBatchKids({
                rawKids: kids,
                isEquippedFn: hasInNewMods,
                isBrokenOrGhostedFn: isBrokenOrGhostedInPass,
                applyBrokenExclusion: excludeBroken,
                areArchetypesFn: areArchetypes,
                highlanderEnabled:
                  currentRules.highlander !== false &&
                  !swapOpts?.skipHighlanderSwap,
                interceptEnabled: currentRules.intercept !== false,
              })
            : { selectedKids: [], skippedIntraBatchCount: 0 };

          let isEquipping = targetMod.isVirtual
            ? isCollectionOrLocalFolderCard(targetMod) &&
              partitioned.selectedKids.length > 0
              ? !partitioned.selectedKids.every((k) => hasInNewMods(k.name))
              : !kids.some((k) => hasInNewMods(k.name))
            : !hasInNewMods(targetMod.name || targetName);
          if (forceRemove) isEquipping = false;
          if (forceActive) isEquipping = true;

          if (isEquipping) {
            didAnyEquip = true;
            if (targetMod.isVirtual) {
              totalSkippedIntraBatch += partitioned.skippedIntraBatchCount;
              for (const k of partitioned.selectedKids) {
                if (hasInNewMods(k.name)) {
                  batchAddedNames.add(k.name);
                }
                addWithFamily(k);
              }
            } else {
              addWithFamily(targetMod);
            }
          } else {
            didAnyUnequip = true;
            const familyAnchor = targetMod.familyId || targetMod.dbId;
            const isMaster =
              targetMod.dbId && String(targetMod.dbId) === String(familyAnchor);
            const isArchetypeMember = localSets.some(
              (s: any) =>
                s.archetypes?.core === targetMod.hash ||
                s.archetypes?.twins?.includes(targetMod.hash)
            );

            if (
              targetMod.isVirtual ||
              (currentRules.family !== false &&
                !targetMod._ungroupedFamilyId &&
                (isMaster ||
                  targetMod.relationshipType === "core" ||
                  targetMod.relationshipType === "twin" ||
                  isArchetypeMember))
            ) {
              const famItems = new Set<any>([
                ...(familyAnchor ? byFamilyOrDbId.get(String(familyAnchor)) || [] : []),
                ...(targetMod.dbId ? bySetId.get(String(targetMod.dbId)) || [] : []),
                ...(Array.isArray(targetMod.flavors) ? targetMod.flavors : []),
              ]);
              famItems.forEach((m: any) => {
                if (m?.name && !m.isVirtual) deepDelete(m.name, false);
              });
            } else {
              deepDelete(targetMod.name || targetName, false);
            }
            if (forceRemove && targetList.length === 1) {
              setStatus(
                `${t("anarchy_intercept", "Conflict Intercept")}: ${formatDisplayName(targetMod.displayName || targetMod.name)} ${t("artifact_removed", "Will {Remove}")}.`
              );
            }
          }
        }
        isRecordingBatchPass = false;

        const doesProviderConflictWithBatch = (providerObj: any): boolean => {
          if (!providerObj || !providerObj.name || batchAddedNames.size === 0) {
            return false;
          }
          const providerGroup: any[] = [providerObj];
          const provAnchor = providerObj.familyId || providerObj.dbId;
          if (provAnchor && currentRules.family !== false) {
            const sibs = byFamilyOrDbId.get(String(provAnchor)) || [];
            for (const sib of sibs) {
              if (
                sib &&
                !sib.isVirtual &&
                sib.name &&
                sib.name !== providerObj.name &&
                !isBetaModBuild(sib) &&
                sib.relationshipType !== "flavor" &&
                sib.relationshipType !== "addon"
              ) {
                providerGroup.push(sib);
              }
            }
          }
          for (const bName of batchAddedNames) {
            if (!hasInNewMods(bName)) continue;
            const bMod =
              modMap.get(bName) ||
              normRelToMod.get(normRelPath(bName)) ||
              normBaseToMod.get(normBaseName(bName));
            if (!bMod) continue;
            for (const cand of providerGroup) {
              if (cand.name === bMod.name) continue;
              if (cand.hash && bMod.hash && areArchetypes(cand.hash, bMod.hash)) {
                continue;
              }
              const sameTwins = areExplicitSameModTwins(cand, bMod);
              if (
                currentRules.highlander !== false &&
                !swapOpts?.skipHighlanderSwap
              ) {
                const cSlot = resolveModHighlanderSlot(cand);
                const bSlot = resolveModHighlanderSlot(bMod);
                if (cSlot && bSlot && cSlot.key === bSlot.key && !sameTwins) {
                  return true;
                }
                if (
                  cand.communityGroupId != null &&
                  bMod.communityGroupId != null &&
                  String(cand.communityGroupId) ===
                    String(bMod.communityGroupId) &&
                  !sameTwins
                ) {
                  return true;
                }
                const cFam = getModBaseFamilyKey(cand);
                const bFam = getModBaseFamilyKey(bMod);
                if (
                  cand.relationshipType === "flavor" &&
                  bMod.relationshipType === "flavor" &&
                  cFam &&
                  cFam === bFam
                ) {
                  return true;
                }
                if (
                  !cand._ungroupedFamilyId &&
                  !bMod._ungroupedFamilyId &&
                  isBetaModBuild(cand) !== isBetaModBuild(bMod) &&
                  (String(cand.familyId) === String(bMod.familyId) ||
                    String(cand.dbId) ===
                      String(bMod.familyId || bMod.dbId))
                ) {
                  return true;
                }
              }
              if (
                currentRules.intercept !== false &&
                (hasDirectSeverity4Clash(cand, bMod) ||
                  hasDirectSeverity4Clash(bMod, cand))
              ) {
                return true;
              }
            }
          }
          return false;
        };

        // Single pass for forward dependencies after equipping
        let hasUnsatisfiedForwardDep = false;
        if (didAnyEquip && currentRules.dependencies !== false && modsWithRequirements.length > 0) {
          let checkAgain = true;
          while (checkAgain) {
            checkAgain = false;
            const currentEquipped = Array.from(newMods)
              .map((n) => modMap.get(typeof n === "string" ? n : n?.name || ""))
              .filter(Boolean);
            for (const mData of modsWithRequirements) {
              if (!mData?.name || !hasInNewMods(mData.name)) continue;
              for (const req of mData.requirements) {
                const reqId = typeof req === "string" ? req : req.id || req.dbId;
                const reqName = typeof req === "string" ? req : req.name;
                const reqBaseName =
                  precomputedBaseNames.get(reqName) ||
                  reqName
                    ?.split(/[\\/]/)
                    .pop()
                    ?.replace(getExtensionRegex(activeGameSchema), "")
                    .toUpperCase()
                    .replace(/_SCRIPT(S)?$/i, "") ||
                  "";
                const isReqNumeric = !isNaN(Number(reqName));

                const alreadySatisfied = currentEquipped.some((equipped: any) => {
                  return (
                    equipped &&
                    (String(equipped.dbId) === String(reqId) ||
                      (reqId &&
                        equipped.interchangeableIds &&
                        equipped.interchangeableIds.includes(String(reqId))) ||
                      (!isReqNumeric &&
                        reqBaseName &&
                        equipped.displayName &&
                        equipped.displayName.toUpperCase().includes(reqBaseName)))
                  );
                });
                if (!alreadySatisfied) {
                  let provider = null;
                  if (reqId) {
                    provider =
                      byDbId.get(String(reqId)) ||
                      hashToMod.get(reqId) ||
                      byFamilyOrDbId.get(String(reqId))?.find((m: any) => !m.isVirtual);
                    if (!provider)
                      provider = modList.find((m: any) =>
                        m.interchangeableIds?.includes(String(reqId))
                      );
                  }
                  if (!provider && !isReqNumeric && reqBaseName) {
                    provider = namesAndDisplayNames.find((n) =>
                      n.displayNameUpper.includes(reqBaseName)
                    )?.orig;
                  }
                  const providerName =
                    typeof provider === "string" ? provider : provider?.name;
                  if (provider && providerName && !deletedInPass.has(providerName)) {
                    if (
                      typeof provider === "object" &&
                      doesProviderConflictWithBatch(provider)
                    ) {
                      hasUnsatisfiedForwardDep = true;
                      continue;
                    }
                    const beforeSize = newMods.size;
                    addWithFamily(provider);
                    if (hasInNewMods(providerName)) {
                      if (newMods.size > beforeSize) {
                        checkAgain = true;
                      }
                    } else {
                      hasUnsatisfiedForwardDep = true;
                    }
                  } else {
                    hasUnsatisfiedForwardDep = true;
                  }
                }
              }
            }
          }
        }

        // Single pass for reverse dependency & orphan addon/twin cascade after unequipping or unsatisfied forward dependencies
        if (
          (didAnyUnequip || hasUnsatisfiedForwardDep) &&
          (currentRules.dependencies !== false || currentRules.family !== false)
        ) {
          let checkDepsAgain = true;
          while (checkDepsAgain) {
            checkDepsAgain = false;
            const currentEquipped = Array.from(newMods)
              .map(
                (n) =>
                  modMap.get(typeof n === "string" ? n : n?.name || "") ||
                  normRelToMod.get(normRelPath(typeof n === "string" ? n : n?.name || "")) ||
                  normBaseToMod.get(normBaseName(typeof n === "string" ? n : n?.name || ""))
              )
              .filter(Boolean);

            const activeFamilyTrunks = new Set<string>();
            for (const eq of currentEquipped) {
              const role = String(eq.relationshipType || "").toLowerCase();
              if (!role || role === "core" || role === "twin") {
                const fk = getModFamilyAnchorKey(eq);
                if (fk) activeFamilyTrunks.add(fk);
              }
            }

            // 1. Unequip intra-family Add-ons / Flavors whose Core+Twin trunk was removed
            if (currentRules.family !== false) {
              for (const eq of currentEquipped) {
                if (!eq?.name || !hasInNewMods(eq.name) || eq._ungroupedFamilyId) continue;
                const role = String(eq.relationshipType || "").toLowerCase();
                const fk = getModFamilyAnchorKey(eq);
                if ((role === "addon" || role === "flavor") && fk) {
                  const famAll = byFamilyOrDbId.get(fk) || [];
                  const famHasTrunkInVault = famAll.some((cand: any) => {
                    if (!cand || cand.isVirtual) return false;
                    const cr = String(cand.relationshipType || "").toLowerCase();
                    return !cr || cr === "core" || cr === "twin";
                  });
                  if (famHasTrunkInVault && !activeFamilyTrunks.has(fk)) {
                    deepDelete(eq.name, false);
                    checkDepsAgain = true;
                  }
                }
              }
            }

            // 2. Unequip external dependents whose requirements / twins are no longer satisfied
            if (currentRules.dependencies !== false && modsWithRequirements.length > 0) {
              for (const dep of modsWithRequirements) {
                if (!dep?.name || !hasInNewMods(dep.name)) continue;
                const isStillSatisfied = dep.requirements.every((r: any) => {
                  const reqId = typeof r === "string" ? r : r.id || r.dbId;
                  const reqName = typeof r === "string" ? r : r.name;
                  const reqBaseName =
                    precomputedBaseNames.get(reqName) ||
                    reqName
                      ?.split(/[\\/]/)
                      .pop()
                      ?.replace(getExtensionRegex(activeGameSchema), "")
                      .toUpperCase()
                      .replace(/_SCRIPT(S)?$/i, "") ||
                    "";
                  const isReqNumeric = !isNaN(Number(reqName));
                  return currentEquipped.some((equipped: any) => {
                    return (
                      equipped &&
                      hasInNewMods(equipped.name) &&
                      (String(equipped.dbId) === String(reqId) ||
                        (reqId && String(equipped.familyId) === String(reqId) && equipped.relationshipType !== "addon") ||
                        (reqId &&
                          equipped.interchangeableIds &&
                          equipped.interchangeableIds.includes(String(reqId))) ||
                        (!isReqNumeric &&
                          reqBaseName &&
                          (precomputedBaseNames.get(equipped.name) === reqBaseName ||
                            (equipped.displayName &&
                              equipped.displayName.toUpperCase().includes(reqBaseName)))))
                    );
                  });
                });
                if (!isStillSatisfied) {
                  deepDelete(dep.name, false);
                  checkDepsAgain = true;
                }
              }
            }
          }
        }

        const updatedSets = [...prevSets];

        const dedupedNewMods = deduplicateBlueprintArtifacts(
          Array.from(newMods),
          activeGameSchema
        );
        const nextModHashes: Record<string, string> = {};
        dedupedNewMods.forEach((mName: string) => {
          const mData =
            modMap.get(mName) ||
            modMap.get(stripPriorityTierPrefix(mName, activeGameSchema));
          if (mData && mData.hash) {
            nextModHashes[mName] = mData.hash;
          } else if (currentSet.modHashes && currentSet.modHashes[mName]) {
            nextModHashes[mName] = currentSet.modHashes[mName];
          }
        });

        updatedSets[activePlaySetIndex] = {
          ...currentSet,
          mods: dedupedNewMods,
          modHashes: nextModHashes,
          modMeta: currentSet.modMeta,
        };

        console.timeEnd("PlaySetLogic: toggleInActiveSet");
        return updatedSets;
      });
      if (totalSkippedIntraBatch > 0) {
        useStore
          .getState()
          .pushStatus(
            t(
              "intra_batch_rivals_skipped_toast",
              "Skipped {count} conflicting variant(s) in group to prevent a conflict loop."
            ).replace("{count}", String(totalSkippedIntraBatch)),
            "info"
          );
      }
    },
    [
      setPlaySets,
      activePlaySetIndex,
      anarchyRules,
      activeGameSchema,
      modMap,
      hashToMod,
      baseToMod,
      byDbId,
      byFamilyOrDbId,
      byInterchangeableId,
      bySetId,
      byHighlanderSlot,
      byCommunityGroup,
      byParsedBaseName,
      normRelToMod,
      normBaseToMod,
      modsWithConflicts,
      modsWithRequirements,
      namesAndDisplayNames,
      precomputedBaseNames,
      modList,
    ]
  );

  const {
    deletePlaySet,
    renamePlaySet,
    importPlaySet,
    finalizeImport,
    equipPlaySet,
  } = usePlaySetLifecycleAndEquip({
    playSets,
    setPlaySets,
    setActivePlaySetIndex,
    activeSetName,
    setActiveSetName,
    modList,
    activeGameSchema,
    setStatus,
    t,
    setPendingImportSet,
    setMissingImportMods,
    modMap,
    hashToMod,
    baseToMod,
  });
  const {
    getMissingStrings,
    ignoreMissingString,
    purgeMissingString,
    applyConflictOverride,
    setModPriorityTier,
    addLoadOrderRule,
    removeLoadOrderRule,
    flipLoadOrderRule,
    moveModInLoadOrder,
    toggleManualLoadOrderLock,
    autoSortBlueprintLoadOrder,
  } = usePlaySetRulesAndMissing({
    playSets,
    setPlaySets,
    activeGameSchema,
    setStatus,
    setIgnoredGlobal,
    t,
    modMap,
    hashToMod,
    baseToMod,
  });

  return {
    toggleInActiveSet,
    applyConflictOverride,
    setModPriorityTier,
    addLoadOrderRule,
    removeLoadOrderRule,
    flipLoadOrderRule,
    moveModInLoadOrder,
    toggleManualLoadOrderLock,
    autoSortBlueprintLoadOrder,
    deletePlaySet,
    renamePlaySet,
    importPlaySet,
    finalizeImport,
    equipPlaySet,
    getMissingStrings,
    ignoreMissingString,
    purgeMissingString,
  };
}

