import {
  getHighestVersion,
  formatVersionRangesLabel,
  getExtensionRegex,
  isVersionMatch,
  parseStringArray,
  cleanSearchName,
  formatDisplayName,
  stripPriorityTierPrefix,
  resolveModHighlanderSlot,
} from "../shared";
import {
  extractCleanUuid,
  collectAllCandidateUuids,
  normTitleForMatch,
} from "../mod-dossier/dossierHelpersAndFetch";
import {
  areCoupledTwins,
  computeAutoEquipPeersForTarget,
  computeYeetCascadeForTarget,
  getModIsUnstable,
  toAffectedModItem,
  type AtomicAffectedModItem,
} from "../utils/atomicEquipLogic";

export function useModDossierEquipAlerts({
  onToggleInActiveSet,
  activeGameSchema,
  selectedVersion,
  storePlaySets,
  anarchyRules,
  effectiveOwnedDLC,
  effectiveMaskedDLC,
  setDossierAlertPending,
  vaultIndex,
  mod,
  selectedKid,
  setSelectedKid,
  isModNameEquipped,
  groupedKids,
  groupedRelations,
  kids,
  getVersions,
  familyVersion,
}: any) {
  const getBatchCasualties = (
    targetNames: string[],
    _rootLabel?: string
  ): AtomicAffectedModItem[] => {
    if (!targetNames || targetNames.length === 0 || anarchyRules?.intercept === false) {
      return [];
    }
    const normLookup = (s: string) =>
      stripPriorityTierPrefix(String(s || ""), activeGameSchema)
        .replace(/\\/g, "/")
        .toLowerCase();

    const byNormRel = new Map<string, any>();
    const byNormBase = new Map<string, any>();
    const equippedPhysicalMods: any[] = [];

    for (const pm of vaultIndex.physicalMods) {
      if (!pm?.name) continue;
      const nr = normLookup(pm.name);
      if (nr && !byNormRel.has(nr)) byNormRel.set(nr, pm);
      const nb = nr.split("/").pop() || "";
      if (nb && !byNormBase.has(nb)) byNormBase.set(nb, pm);
      if (isModNameEquipped(pm.name)) {
        equippedPhysicalMods.push(pm);
      }
    }

    const resolveTargetMod = (tName: string): any => {
      const direct =
        vaultIndex.physicalByName.get(tName)?.[0] ||
        vaultIndex.physicalByName.get(tName.toLowerCase())?.[0];
      if (direct) return direct;
      const tNorm = normLookup(tName);
      const tBase = tNorm.split("/").pop() || tNorm;
      return (
        byNormRel.get(tNorm) ||
        byNormBase.get(tBase) ||
        (mod?.name === tName || normLookup(mod?.name || "") === tNorm ? mod : null)
      );
    };

    const resolvedInitials: any[] = [];
    const seenInitialNames = new Set<string>();
    for (const tn of targetNames) {
      const found = resolveTargetMod(tn);
      if (found) {
        if (found.isVirtual && Array.isArray(found.flavors)) {
          for (const fl of found.flavors) {
            if (fl?.name && !seenInitialNames.has(fl.name)) {
              seenInitialNames.add(fl.name);
              resolvedInitials.push(fl);
            }
          }
        } else if (found.name && !seenInitialNames.has(found.name)) {
          seenInitialNames.add(found.name);
          resolvedInitials.push(found);
        }
      }
    }
    if (resolvedInitials.length === 0) return [];

    const localSets = Array.isArray(storePlaySets) ? storePlaySets : [];
    const cascadeMap = new Map<string, AtomicAffectedModItem>();

    // When unequipping a multi-file batch / folder / suite, treat it as a virtual folder target
    // so EVERY equipped file in the batch + any coupled twins/dependents are shown for consent!
    if (resolvedInitials.length > 1) {
      const syntheticVirtualTarget = {
        isVirtual: true,
        flavors: resolvedInitials,
      };
      const batchItems = computeYeetCascadeForTarget({
        targetMod: syntheticVirtualTarget,
        equippedPhysicalMods,
        activeGameSchema,
        playSets: localSets,
        familyRulesEnabled: anarchyRules?.family !== false,
        dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
      });
      for (const it of batchItems) {
        cascadeMap.set(it.rawName, it);
      }
      return Array.from(cascadeMap.values());
    }

    // Single physical file unequip: include self + all coupled twins, orphaned addons, & dependents if >=1 peer is affected
    const singleTarget = resolvedInitials[0];
    const peerItems = computeYeetCascadeForTarget({
      targetMod: singleTarget,
      equippedPhysicalMods,
      activeGameSchema,
      playSets: localSets,
      familyRulesEnabled: anarchyRules?.family !== false,
      dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
    });
    if (peerItems.length === 0) return [];

    const selfRole = String(singleTarget.relationshipType || "").toLowerCase();
    cascadeMap.set(
      singleTarget.name,
      toAffectedModItem(
        singleTarget,
        selfRole === "twin" ? "twin" : "core"
      )
    );
    for (const it of peerItems) {
      if (!cascadeMap.has(it.rawName)) {
        cascadeMap.set(it.rawName, it);
      }
    }
    return Array.from(cascadeMap.values());
  };

  const getCasualties = (targetName: string): AtomicAffectedModItem[] =>
    getBatchCasualties([targetName]);

  const evaluatePreEquipAlerts = (
    targetNames: string[],
    explicitItems: any[] = []
  ) => {
    const extRegex = getExtensionRegex(activeGameSchema);
    const resolvedTargets: any[] = [];
    const seenNames = new Set<string>();
    const targetNameSet = new Set<string>(targetNames);

    const addTargetObj = (obj: any) => {
      if (!obj) return;
      const key = String(obj.name || obj.hash || obj.dbId || "");
      if (key && seenNames.has(key)) return;
      if (key) seenNames.add(key);
      resolvedTargets.push(obj);
    };

    explicitItems.forEach(addTargetObj);
    const flavorByName = new Map<string, any>();
    if (Array.isArray(mod?.flavors)) {
      mod.flavors.forEach((f: any) => {
        if (f?.name) flavorByName.set(f.name, f);
      });
    }
    targetNames.forEach((n) => {
      const found =
        vaultIndex.physicalByName.get(n)?.[0] ||
        vaultIndex.physicalByName.get(n.toLowerCase())?.[0] ||
        flavorByName.get(n) ||
        (mod?.name === n ? mod : null);
      if (found) addTargetObj(found);
    });
    if (resolvedTargets.length === 0 && mod) {
      addTargetObj(mod);
    }

    // 1. Game Version Mismatch
    const mismatchedTargets = selectedVersion
      ? resolvedTargets.filter((tm) => {
          const vList = getVersions(tm).filter(Boolean);
          return vList.length > 0 && !isVersionMatch(vList, selectedVersion);
        })
      : [];
    const mismatchedVersionsList = Array.from(
      new Set(mismatchedTargets.flatMap((tm) => getVersions(tm)).filter(Boolean))
    );
    const effectiveTargetVer =
      mismatchedVersionsList.length > 0
        ? formatVersionRangesLabel(mismatchedVersionsList)
        : familyVersion;

    const isGameVersionMismatch = mismatchedTargets.length > 0;

    // 2. Missing DLC
    const rawDlcSet = new Set<string>();
    const collectDlc = (item: any) => {
      if (!item?.requiredDLC) return;
      parseStringArray(item.requiredDLC).forEach((d: string) => {
        const code = d.split(" ")[0].toUpperCase().trim();
        if (code && code !== "BASE") rawDlcSet.add(d.trim());
      });
    };
    collectDlc(mod);
    resolvedTargets.forEach(collectDlc);
    const missingPacks = Array.from(rawDlcSet).filter((p: string) => {
      const baseCode = p.split(" ")[0].toUpperCase().trim();
      return (
        !effectiveOwnedDLC.includes(baseCode) ||
        effectiveMaskedDLC.includes(baseCode)
      );
    });

    // 3. Missing Dependencies & Twins
    const missingDeps: any[] = [];
    const seenMissingKeys = new Set<string>();
    const selfUuids = new Set<string>();
    const selfBaseNames = new Set<string>();
    [mod, ...resolvedTargets, ...(mod?.flavors || [])].forEach((item) => {
      if (!item) return;
      collectAllCandidateUuids(item).forEach((u) => selfUuids.add(u));
      if (item.name) {
        selfBaseNames.add(
          String(item.name)
            .split(/[\\/]/)
            .pop()
            ?.replace(extRegex, "")
            .toLowerCase() || ""
        );
      }
    });

    groupedRelations.forEach((rel: any) => {
      if (rel && rel.isInstalled === false) {
        const key = String(rel.dbId || rel.hash || rel._groupedTitle || "").toLowerCase();
        if (key && !seenMissingKeys.has(key)) {
          seenMissingKeys.add(key);
          missingDeps.push(rel);
        }
      }
    });

    resolvedTargets.forEach((tm) => {
      const reqList = [
        ...(Array.isArray(tm?.requirements) ? tm.requirements : []),
        ...(Array.isArray(tm?.requires) ? tm.requires : []),
        ...(Array.isArray(tm?.twins) ? tm.twins : []),
      ];
      reqList.forEach((req: any) => {
        if (!req) return;
        const rawId =
          typeof req === "string" ? req : req.id || req.dbId || req.hash || "";
        const cleanId = extractCleanUuid(rawId).toLowerCase();
        const rawName =
          typeof req === "string"
            ? req.split("@").pop() || req
            : req.name || req.displayName || String(rawId);
        const baseName =
          String(rawName)
            .split(/[\\/]/)
            .pop()
            ?.replace(extRegex, "")
            .toLowerCase() || "";

        if (cleanId && selfUuids.has(cleanId)) return;
        if (baseName && selfBaseNames.has(baseName)) return;

        let installedMatch: any = null;
        if (cleanId) {
          installedMatch =
            vaultIndex.physicalByUuid.get(cleanId)?.[0] ||
            vaultIndex.virtualByUuid.get(cleanId) ||
            null;
        }
        if (!installedMatch && rawId) {
          installedMatch =
            vaultIndex.physicalByHash.get(String(rawId).toLowerCase())?.[0] ||
            null;
        }
        if (!installedMatch && baseName && isNaN(Number(baseName))) {
          const normTitle = normTitleForMatch(rawName);
          if (normTitle) {
            installedMatch = vaultIndex.physicalByNormTitle.get(normTitle)?.[0] || null;
          }
          if (!installedMatch) {
            installedMatch = vaultIndex.physicalMods.find((m: any) => {
              const mDisp = String(m.displayName || m.name || "").toLowerCase();
              return (
                mDisp.includes(baseName) ||
                mDisp.replace(/_/g, " ").includes(baseName.replace(/_/g, " "))
              );
            });
          }
        }
        if (!installedMatch) {
          const dedupKey = cleanId || baseName || String(rawId).toLowerCase();
          if (dedupKey && !seenMissingKeys.has(dedupKey)) {
            seenMissingKeys.add(dedupKey);
            missingDeps.push(
              typeof req === "object"
                ? req
                : { id: cleanId || rawId, name: cleanSearchName(rawName, activeGameSchema) }
            );
          }
        }
      });
    });

    // 4. Broken / Corrupted Status
    const getIsBrokenMod = (m: any) => {
      if (!m) return false;
      const st = String(m.status || "").toLowerCase();
      let broken = st === "broken" || st === "corrupted";
      if (
        broken &&
        st === "broken" &&
        m.compatible_versions &&
        m.compatible_versions.length > 0 &&
        selectedVersion
      ) {
        if (selectedVersion !== getHighestVersion(getVersions(m))) {
          broken = false;
        }
      }
      return broken;
    };
    const brokenMods = resolvedTargets.filter(getIsBrokenMod);
    if (brokenMods.length === 0 && getIsBrokenMod(mod) && !mod.isVirtual) {
      brokenMods.push(mod);
    }
    const unstableMods = resolvedTargets.filter(
      (tm) => !getIsBrokenMod(tm) && getModIsUnstable(tm)
    );
    if (
      unstableMods.length === 0 &&
      !getIsBrokenMod(mod) &&
      getModIsUnstable(mod) &&
      !mod.isVirtual
    ) {
      unstableMods.push(mod);
    }

    // 4b. Linked Auto-Equip Peers (Coupled Twins, Required Parent Core, Installed Unequipped Dependencies, or Multi-File Suite)
    const localSets = Array.isArray(storePlaySets) ? storePlaySets : [];
    const autoEquipMap = new Map<string, AtomicAffectedModItem>();
    const autoSource =
      resolvedTargets.length > 1
        ? { isVirtual: true, flavors: resolvedTargets }
        : resolvedTargets[0];
    if (autoSource) {
      const peers = computeAutoEquipPeersForTarget({
        targetMod: autoSource,
        allPhysicalMods: vaultIndex.physicalMods,
        isModNameEquipped,
        activeGameSchema,
        playSets: localSets,
        familyRulesEnabled: anarchyRules?.family !== false,
        dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
      });
      for (const p of peers) {
        if (!targetNameSet.has(p.rawName) || resolvedTargets.length > 1) {
          autoEquipMap.set(p.rawName, p);
        }
      }
    }
    const autoEquipItems = Array.from(autoEquipMap.values());

    // 5. Flavor / Beta Swap Rivals & 6. Severity 4 / Severity 3 Collisions
    const flavorRivals: any[] = [];
    const fatalConflicts: any[] = [];
    const tier3Conflicts: any[] = [];
    const seenRivals = new Set<string>();
    const seenFatal = new Set<string>();
    const seenTier3 = new Set<string>();

    const getModBaseFamilyKey = (x: any): string =>
      String(x?.baseFamilyId || x?.familyId || x?.dbId || x?.name || "")
        .split("@")[0]
        .trim()
        .toLowerCase();

    const equippedModObjects = vaultIndex.physicalMods.filter(
      (m: any) => m?.name && !targetNameSet.has(m.name) && isModNameEquipped(m.name)
    );
    const equippedRivalCandidates = equippedModObjects.filter(
      (eq: any) =>
        resolveModHighlanderSlot(eq) != null ||
        eq.relationshipType === "flavor" ||
        eq.communityGroupId != null ||
        eq.relationshipType === "beta"
    );
    const equippedWithConflicts = equippedModObjects.filter(
      (eq: any) => Array.isArray(eq.conflicts) && eq.conflicts.length > 0
    );
    const equippedByUuid = new Map<string, any>();
    const equippedByCleanName = new Map<string, any>();
    for (const eq of equippedModObjects) {
      collectAllCandidateUuids(eq).forEach((u) => {
        if (!equippedByUuid.has(u)) equippedByUuid.set(u, eq);
      });
      const eqBase =
        String(eq.name || "")
          .split(/[\\/]/)
          .pop()
          ?.replace(extRegex, "")
          .toUpperCase()
          .replace(/_SCRIPT(S)?$/i, "") || "";
      if (eqBase && !equippedByCleanName.has(eqBase)) {
        equippedByCleanName.set(eqBase, eq);
      }
      const eqDisp = String(eq.displayName || "").toUpperCase();
      if (eqDisp && !equippedByCleanName.has(eqDisp)) {
        equippedByCleanName.set(eqDisp, eq);
      }
    }

    const matchedExclusiveSlots: string[] = [];

    resolvedTargets.forEach((tm) => {
      if (!tm) return;
      if (anarchyRules?.highlander !== false) {
        const allowParentSlotFallback =
          tm.relationshipType !== "addon" && tm.relationshipType !== "flavor";
        const tmSlot =
          resolveModHighlanderSlot(tm) ||
          (allowParentSlotFallback ? resolveModHighlanderSlot(mod) : null);
        const tmBaseFam = getModBaseFamilyKey(tm);
        if (
          tmSlot != null ||
          tm.relationshipType === "flavor" ||
          tm.communityGroupId != null ||
          tm.relationshipType === "beta" ||
          equippedRivalCandidates.length > 0
        ) {
          equippedRivalCandidates.forEach((eq: any) => {
            if (eq.name === tm.name) return;
            const eqSlot = resolveModHighlanderSlot(eq);
            const eqBaseFam = getModBaseFamilyKey(eq);
            const areSameModTwins = areCoupledTwins(tm, eq, {
              activeGameSchema,
              playSets: Array.isArray(storePlaySets) ? storePlaySets : [],
            });
            const isHighlanderSlotRival = Boolean(
              tmSlot &&
              eqSlot &&
              tmSlot.key === eqSlot.key &&
              !areSameModTwins
            );
            const isIntraFamilyFlavorRival = Boolean(
              tm.relationshipType === "flavor" &&
              eq.relationshipType === "flavor" &&
              tmBaseFam &&
              eqBaseFam === tmBaseFam
            );
            const isCommunityRival = Boolean(
              tm.communityGroupId &&
              eq.communityGroupId &&
              String(tm.communityGroupId) === String(eq.communityGroupId)
            );
            const isBetaRival =
              ((tm.relationshipType === "beta" && eq.relationshipType !== "beta") ||
                (tm.relationshipType !== "beta" && eq.relationshipType === "beta")) &&
              (tm.familyId || tm.dbId) &&
              (String(eq.familyId) === String(tm.familyId || tm.dbId) ||
                String(eq.dbId) === String(tm.familyId || tm.dbId));

            if (
              isHighlanderSlotRival ||
              isIntraFamilyFlavorRival ||
              isCommunityRival ||
              isBetaRival
            ) {
              const isModuleScoped =
                eq.relationshipType === "addon" ||
                eq.relationshipType === "flavor" ||
                (tmBaseFam && eqBaseFam === tmBaseFam);
              const rivalKey =
                isHighlanderSlotRival && !isModuleScoped ? eqBaseFam || eq.name : eq.name;
              if (!seenRivals.has(rivalKey)) {
                seenRivals.add(rivalKey);
                let displayTitle = eq.displayName || eq.name || "";
                if (isHighlanderSlotRival && !isModuleScoped && (eq.familyId || eq.dbId)) {
                  const parentCandidates =
                    vaultIndex.byUuid.get(
                      extractCleanUuid(eq.baseFamilyId, eq.familyId, eq.dbId).toLowerCase()
                    ) || [];
                  const virtualParent = parentCandidates.find((p: any) => p?.isVirtual && p?.displayName);
                  if (virtualParent?.displayName) {
                    displayTitle = virtualParent.displayName;
                  }
                }
                if (
                  isHighlanderSlotRival &&
                  tmSlot?.label &&
                  !matchedExclusiveSlots.includes(tmSlot.label)
                ) {
                  matchedExclusiveSlots.push(tmSlot.label);
                }
                flavorRivals.push({
                  ...eq,
                  _displayTitle: displayTitle,
                  _slotLabel: isHighlanderSlotRival ? tmSlot?.label : undefined,
                });
              }
            }
          });
        }
      }

      const tmBase =
        String(tm.name || "")
          .split(/[\\/]/)
          .pop()
          ?.replace(extRegex, "")
          .toUpperCase()
          .replace(/_SCRIPT(S)?$/i, "") || "";
      const tmDispUpper = String(tm.displayName || "").toUpperCase();
      const tmUuidSet = new Set(collectAllCandidateUuids(tm));

      const allTargetConflicts = [
        ...(Array.isArray(tm.conflicts) ? tm.conflicts : []),
        ...(Array.isArray(mod?.conflicts) ? mod.conflicts : []),
      ];

      allTargetConflicts.forEach((c: any) => {
        if (!c) return;
        const rank = Number(c.severity_rank || 4);
        const enemyId = c.enemy_id ? extractCleanUuid(c.enemy_id).toLowerCase() : "";
        const enemyClean = c.enemy_name
          ? String(c.enemy_name)
            .replace(/\.[^/.]+$/i, "")
            .toUpperCase()
            .replace(/_SCRIPT(S)?$/i, "")
          : "";

        const matchedEquipped =
          (enemyId ? equippedByUuid.get(enemyId) : null) ||
          (enemyClean ? equippedByCleanName.get(enemyClean) : null);

        if (matchedEquipped) {
          if (rank === 4 && anarchyRules?.intercept !== false) {
            if (!seenFatal.has(matchedEquipped.name)) {
              seenFatal.add(matchedEquipped.name);
              fatalConflicts.push(matchedEquipped);
            }
          } else if (rank === 3) {
            if (!seenTier3.has(matchedEquipped.name)) {
              seenTier3.add(matchedEquipped.name);
              tier3Conflicts.push(matchedEquipped);
            }
          }
        }
      });

      equippedWithConflicts.forEach((eq: any) => {
        eq.conflicts.forEach((c: any) => {
          if (!c) return;
          const rank = Number(c.severity_rank || 4);
          const enemyId = c.enemy_id ? extractCleanUuid(c.enemy_id).toLowerCase() : "";
          const enemyClean = c.enemy_name
            ? String(c.enemy_name)
              .replace(/\.[^/.]+$/i, "")
              .toUpperCase()
              .replace(/_SCRIPT(S)?$/i, "")
            : "";
          const isMatch =
            (enemyId && tmUuidSet.has(enemyId)) ||
            (enemyClean && (tmBase === enemyClean || tmDispUpper === enemyClean));
          if (isMatch) {
            if (rank === 4 && anarchyRules?.intercept !== false) {
              if (!seenFatal.has(eq.name)) {
                seenFatal.add(eq.name);
                fatalConflicts.push(eq);
              }
            } else if (rank === 3) {
              if (!seenTier3.has(eq.name)) {
                seenTier3.add(eq.name);
                tier3Conflicts.push(eq);
              }
            }
          }
        });
      });
    });

    const hasAnyAlert =
      isGameVersionMismatch ||
      missingPacks.length > 0 ||
      missingDeps.length > 0 ||
      brokenMods.length > 0 ||
      unstableMods.length > 0 ||
      flavorRivals.length > 0 ||
      fatalConflicts.length > 0 ||
      tier3Conflicts.length > 0 ||
      autoEquipItems.length > 0;

    return {
      hasAnyAlert,
      isGameVersionMismatch,
      requiredGameVersion: effectiveTargetVer,
      missingPacks,
      missingDeps,
      brokenMods,
      unstableMods,
      autoEquipItems,
      flavorRivals,
      exclusiveSlotName: matchedExclusiveSlots[0] || "",
      fatalConflicts,
      tier3Conflicts,
    };
  };

  const allEquippableManifestNames = (() => {
    const set = new Set<string>();
    const addValidName = (n: any) => {
      if (
        n &&
        typeof n === "string" &&
        !/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i.test(n)
      ) {
        set.add(n);
      }
    };

    if (groupedKids.length > 0) {
      groupedKids.forEach((kidGroup: any) => {
        if (kidGroup?.isInstalled === false) return;
        const gMods: any[] =
          Array.isArray(kidGroup?._groupedMods) &&
            kidGroup._groupedMods.length > 0
            ? kidGroup._groupedMods
            : [kidGroup];
        gMods.forEach((gm: any) => addValidName(gm?.name));
      });
    } else if (kids.length > 0) {
      kids.forEach((k: any) => addValidName(k?.name));
    } else if (!mod.isVirtual) {
      addValidName(mod.name);
    }

    return Array.from(set);
  })();

  const allEquipped =
    allEquippableManifestNames.length > 0 &&
    allEquippableManifestNames.every((n) => isModNameEquipped(n));

  const triggerYeetCascadeAlert = (
    casualties: AtomicAffectedModItem[],
    onConfirm: () => void
  ) => {
    setDossierAlertPending({
      mode: "yeet_cascade",
      casualties,
      onConfirm,
    });
  };

  const safeToggle = (targetName: string, forceMode?: "add" | "remove") => {
    if (!targetName) return;
    const isCurrentlyEquipped = isModNameEquipped(targetName);
    const shouldRemove =
      forceMode === "remove"
        ? true
        : forceMode === "add"
          ? false
          : isCurrentlyEquipped;
    const doToggle = (swapOpts?: {
      confirmedSwap?: boolean;
      skipHighlanderSwap?: boolean;
    }) => {
      onToggleInActiveSet(
        targetName,
        false,
        shouldRemove,
        !shouldRemove,
        { ...swapOpts, confirmedAlert: true }
      );
      if (
        selectedKid &&
        selectedKid.name === targetName &&
        shouldRemove
      ) {
        setSelectedKid(null);
      }
    };

    if (shouldRemove) {
      const c = getCasualties(targetName);
      if (c.length > 0) {
        triggerYeetCascadeAlert(c, () => doToggle());
        return;
      }
    } else {
      const alerts = evaluatePreEquipAlerts([targetName]);
      if (alerts.hasAnyAlert) {
        setDossierAlertPending({
          mode: "pre_equip",
          targetLabel: formatDisplayName(targetName),
          ...alerts,
          onConfirm: () => doToggle({ confirmedSwap: true }),
          onKeepBoth:
            alerts.flavorRivals.length > 0
              ? () => doToggle({ skipHighlanderSwap: true })
              : undefined,
        });
        return;
      }
    }
    doToggle({ confirmedSwap: true });
  };

  const safeToggleGroup = (groupItem: any) => {
    const groupMods: any[] =
      Array.isArray(groupItem?._groupedMods) && groupItem._groupedMods.length > 0
        ? groupItem._groupedMods
        : Array.isArray(groupItem?.flavors) && groupItem.flavors.length > 0
          ? groupItem.flavors
          : [groupItem];
    const validNames = Array.from(
      new Set(
        groupMods
          .map((gm: any) => gm?.name)
          .filter(
            (n: any) =>
              n &&
              typeof n === "string" &&
              !/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i.test(n)
          )
      )
    );
    if (validNames.length === 0) {
      if (groupItem?.name) safeToggle(groupItem.name);
      return;
    }

    const isGroupEquipped = validNames.some((n) => isModNameEquipped(n));
    const performGroupToggle = (swapOpts?: {
      confirmedSwap?: boolean;
      skipHighlanderSwap?: boolean;
    }) => {
      if (isGroupEquipped) {
        const toRem = validNames.filter((n) => isModNameEquipped(n));
        if (toRem.length > 0) {
          onToggleInActiveSet(toRem, false, true, false, { confirmedAlert: true });
        }
      } else {
        onToggleInActiveSet(validNames, false, false, true, {
          ...swapOpts,
          confirmedAlert: true,
        });
      }
    };

    const groupLabel =
      groupItem?._groupedTitle ||
      groupItem?.displayName ||
      formatDisplayName(validNames[0]);

    if (isGroupEquipped) {
      const c = getBatchCasualties(validNames, groupLabel);
      if (c.length > 0) {
        triggerYeetCascadeAlert(c, () => performGroupToggle());
        return;
      }
    } else {
      const alerts = evaluatePreEquipAlerts(validNames, [groupItem, ...groupMods]);
      if (alerts.hasAnyAlert) {
        setDossierAlertPending({
          mode: "pre_equip",
          targetLabel: groupLabel,
          ...alerts,
          onConfirm: () => performGroupToggle({ confirmedSwap: true }),
          onKeepBoth:
            alerts.flavorRivals.length > 0
              ? () => performGroupToggle({ skipHighlanderSwap: true })
              : undefined,
        });
        return;
      }
    }

    performGroupToggle({ confirmedSwap: true });
  };

  const handleToggleAll = () => {
    if (allEquippableManifestNames.length === 0) {
      if (mod?.name) safeToggle(mod.name);
      return;
    }

    const rootLabel =
      mod.displayName ||
      (mod.name || "").replace(/^(FOLDER_|SET_|LOCAL_SET_)/i, "");

    if (allEquipped) {
      const equippedNames = allEquippableManifestNames.filter((n) =>
        isModNameEquipped(n)
      );
      const doRemoveAll = () => {
        if (equippedNames.length > 0) {
          onToggleInActiveSet(equippedNames, false, true, false, {
            confirmedAlert: true,
          });
        }
      };

      const c = getBatchCasualties(equippedNames, rootLabel);
      if (c.length > 0) {
        triggerYeetCascadeAlert(c, doRemoveAll);
        return;
      }
      doRemoveAll();
    } else {
      const unequippedNames = allEquippableManifestNames.filter(
        (n) => !isModNameEquipped(n)
      );
      const doEquipAll = (swapOpts?: {
        confirmedSwap?: boolean;
        skipHighlanderSwap?: boolean;
      }) => {
        if (unequippedNames.length > 0) {
          onToggleInActiveSet(unequippedNames, false, false, true, {
            ...swapOpts,
            confirmedAlert: true,
          });
        }
      };
      const alerts = evaluatePreEquipAlerts(unequippedNames, [mod]);
      if (alerts.hasAnyAlert) {
        setDossierAlertPending({
          mode: "pre_equip",
          targetLabel: rootLabel,
          ...alerts,
          onConfirm: () => doEquipAll({ confirmedSwap: true }),
          onKeepBoth:
            alerts.flavorRivals.length > 0
              ? () => doEquipAll({ skipHighlanderSwap: true })
              : undefined,
        });
        return;
      }
      doEquipAll({ confirmedSwap: true });
    }
  };

  return {
    allEquippableManifestNames,
    allEquipped,
    safeToggle,
    safeToggleGroup,
    handleToggleAll,
  };
}
