import { useState, useMemo, useDeferredValue, useEffect } from "react";
import {
  getExtensionRegex,
  getKnownDlcCatalog,
  isVaultArtifactVisible,
  parseStringArray,
  resolveModHighlanderSlot,
} from "../shared";
import { useStore } from "../store";
import { getCachedCertificatesMap } from "../components/LabVerificationGate";
import {
  resolveModHealthStatus,
  resolveModSyncSource,
} from "../utils/modSyncAndStatus";

export function isSandboxVaultArtifact(m: any): boolean {
  if (!m) return false;
  const h = String(m.hash || "").toLowerCase();
  if (
    h.startsWith("dev_sandbox_") ||
    h.startsWith("dev_vault_") ||
    h.startsWith("dev_recipe_")
  ) {
    return true;
  }
  if (typeof m.status === "string" && m.status.toUpperCase().includes("SANDBOX")) {
    return true;
  }
  const phys = String(m.physical_path || m.name || "").toLowerCase();
  if (
    phys &&
    (phys.includes("/dev/sandbox") ||
      phys.includes("\\dev\\sandbox") ||
      phys.includes("/dev/") ||
      phys.includes("\\dev\\"))
  ) {
    return true;
  }
  if (
    m.isVirtual &&
    Array.isArray(m.flavors) &&
    m.flavors.length > 0 &&
    m.flavors.every((f: any) => isSandboxVaultArtifact(f))
  ) {
    return true;
  }
  return false;
}

export function isVaultModLabVerified(
  m: any,
  certMap: Record<string, any>
): boolean {
  if (!m) return false;
  if (
    m.isVirtual &&
    Array.isArray(m.flavors) &&
    m.flavors.length > 0
  ) {
    return m.flavors.every((f: any) => isVaultModLabVerified(f, certMap));
  }
  if (m.lab_verified === true || m.homestead_verified === true || m.is_lab_verified === true) {
    return true;
  }
  if (m.hash && certMap[String(m.hash)]?.verified) {
    return true;
  }
  return false;
}

const _persistedVaultFilterState = {
  searchQuery: "",
  filterSource: "ALL",
  filterStatus: "ALL",
  equipFilter: "OVERVIEW",
  activeCategory: "ALL",
  activeSubType: "ALL",
  exclusiveSlotFilter: "ALL",
  dlcFilter: "ALL",
};

export function requestVaultFilterStatus(nextStatus: string) {
  _persistedVaultFilterState.filterStatus = nextStatus || "ALL";
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("sanctuary-vault-set-filter-status", {
        detail: { status: _persistedVaultFilterState.filterStatus },
      })
    );
  }
}

export function useModFiltering(
  displayModList: any[],
  _playSets: any[],
  _activeSetName: string,
  activeGameSchema: any,
  _t: any,
  isActive = true
) {
  const [searchQuery, setSearchQueryState] = useState(
    () => _persistedVaultFilterState.searchQuery
  );
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [filterSource, setFilterSourceState] = useState(
    () => _persistedVaultFilterState.filterSource
  );
  const [filterStatus, setFilterStatusState] = useState(
    () => _persistedVaultFilterState.filterStatus
  );
  const [equipFilter, setEquipFilterState] = useState(
    () => _persistedVaultFilterState.equipFilter
  );
  const [activeCategory, setActiveCategoryState] = useState(
    () => _persistedVaultFilterState.activeCategory
  );
  const [activeSubType, setActiveSubTypeState] = useState(
    () => _persistedVaultFilterState.activeSubType
  );
  const [exclusiveSlotFilter, setExclusiveSlotFilterState] = useState(
    () => _persistedVaultFilterState.exclusiveSlotFilter
  );
  const [dlcFilter, setDlcFilterState] = useState(
    () => _persistedVaultFilterState.dlcFilter
  );
  const [expandedFolder, setExpandedFolder] = useState<string | null>(null);

  const setSearchQuery = (val: any) => {
    setSearchQueryState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.searchQuery = next;
      return next;
    });
  };
  const setFilterSource = (val: any) => {
    setFilterSourceState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.filterSource = next;
      return next;
    });
  };
  const setFilterStatus = (val: any) => {
    setFilterStatusState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.filterStatus = next;
      return next;
    });
  };
  const setEquipFilter = (val: any) => {
    setEquipFilterState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.equipFilter = next;
      return next;
    });
  };
  const setActiveCategory = (val: any) => {
    setActiveCategoryState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.activeCategory = next;
      return next;
    });
  };
  const setActiveSubType = (val: any) => {
    setActiveSubTypeState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.activeSubType = next;
      return next;
    });
  };
  const setExclusiveSlotFilter = (val: any) => {
    setExclusiveSlotFilterState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.exclusiveSlotFilter = next;
      return next;
    });
  };
  const setDlcFilter = (val: any) => {
    setDlcFilterState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      _persistedVaultFilterState.dlcFilter = next;
      return next;
    });
  };

  const rawModList = useStore((s: any) => s.modList);
  const activeWorkspaceId = useStore((s: any) => s.activeWorkspaceId);
  const ownedDLC = useStore((s: any) => s.ownedDLC);
  const maskedDLC = useStore((s: any) => s.maskedDLC);

  useEffect(() => {
    const onDlcFilterEvent = (e: any) => {
      const nextFilter = String(
        e?.detail?.filter || (e?.detail?.dlcId ? `DLC:${e.detail.dlcId}` : "")
      ).trim();
      if (!nextFilter) return;
      setDlcFilter(nextFilter);
      setEquipFilter("ALL");
    };
    const onFilterStatusEvent = (e: any) => {
      const nextStatus = String(e?.detail?.status || "ALL").trim() || "ALL";
      setFilterStatus(nextStatus);
    };
    window.addEventListener("sanctuary-vault-filter-dlc", onDlcFilterEvent);
    window.addEventListener("sanctuary-vault-set-filter-status", onFilterStatusEvent);
    return () => {
      window.removeEventListener("sanctuary-vault-filter-dlc", onDlcFilterEvent);
      window.removeEventListener("sanctuary-vault-set-filter-status", onFilterStatusEvent);
    };
  }, []);

  const isMissingLabTab = equipFilter === "MISSING_LAB";

  const filteredMods = useMemo(() => {
    if (!isActive) return displayModList;
    const searchLower = deferredSearchQuery.toLowerCase();
    const activeCatUpper = activeCategory.toUpperCase();
    const activeSubUpper = activeSubType.toUpperCase();
    const filterSourceUpper = String(filterSource || "ALL").toUpperCase();
    const filterStatusUpper = String(filterStatus || "ALL").toUpperCase();
    const dlcFilterRaw = String(dlcFilter || "ALL").trim();
    const dlcFilterUpper = dlcFilterRaw.toUpperCase();
    const needsLabCheck = filterStatusUpper === "MISSING_LAB" || isMissingLabTab;
    const needsMissingDepsCheck = filterStatusUpper === "MISSING_DEPS";
    const certMap = needsLabCheck ? getCachedCertificatesMap() : {};

    const dlcTypeByPackId = new Map<string, string>();
    if (dlcFilterUpper.startsWith("TYPE:")) {
      const catalog = getKnownDlcCatalog(activeWorkspaceId || "default");
      for (const entry of catalog) {
        if (entry.id && entry.type) {
          dlcTypeByPackId.set(
            entry.id.trim().toUpperCase(),
            entry.type.trim().toUpperCase()
          );
        }
      }
    }
    const ownedDlcSet = new Set<string>(
      (Array.isArray(ownedDLC) ? ownedDLC : []).map((d: any) =>
        String(d || "").trim().toUpperCase()
      )
    );
    const maskedDlcSet = new Set<string>(
      (Array.isArray(maskedDLC) ? maskedDLC : []).map((d: any) =>
        String(d || "").trim().toUpperCase()
      )
    );

    const extRegex = getExtensionRegex(activeGameSchema);
    const byDbId = new Map<string, any>();
    const byHash = new Map<string, any>();
    const displayNamesUpper: Array<{ hash: string; up: string; spaced: string }> = [];
    if (needsMissingDepsCheck) {
      const scanPool = Array.isArray(rawModList) && rawModList.length > 0 ? rawModList : displayModList;
      for (const item of scanPool || []) {
        if (!item) continue;
        const reg = (p: any) => {
          if (!p || p.isVirtual) return;
          if (p.dbId) byDbId.set(String(p.dbId), p);
          if (p.hash) byHash.set(String(p.hash), p);
          if (Array.isArray(p.interchangeableIds)) {
            p.interchangeableIds.forEach((id: any) => {
              if (id) byDbId.set(String(id), p);
            });
          }
          const dn = String(p.displayName || p.name || "").toUpperCase();
          if (dn) {
            displayNamesUpper.push({
              hash: String(p.hash || ""),
              up: dn,
              spaced: dn.replace(/_/g, " "),
            });
          }
        };
        if (item.isVirtual && Array.isArray(item.flavors)) {
          item.flavors.forEach(reg);
        } else {
          reg(item);
        }
      }
    }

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
          let match = idStr ? byDbId.get(String(idStr)) || byHash.get(String(idStr)) : null;
          if (match && excludeSelfHash && match.hash === excludeSelfHash) match = null;
          if (!match && !isNumeric && baseName) {
            const spaced = baseName.replace(/_/g, " ");
            const found = displayNamesUpper.find(
              (n) =>
                (!excludeSelfHash || n.hash !== excludeSelfHash) &&
                (n.up.includes(baseName) || n.spaced.includes(spaced))
            );
            if (found) match = found;
          }
          if (!match) return true;
        }
        return false;
      };
      if (checkRefs(m.requirements)) return true;
      if (checkRefs(m.twins, m.hash)) return true;
      return false;
    };

    const res = displayModList.reduce((acc: any[], mod: any) => {
      if (!mod) return acc;
      if (
        mod.isVirtual &&
        (mod.hash?.startsWith("local_set_") || mod.name?.startsWith("LOCAL_SET_"))
      ) {
        const dbIdStr = String(mod.dbId || "");
        if (!dbIdStr.startsWith("f_") && !dbIdStr.startsWith("local_")) {
          return acc;
        }
      }

      const isLocalFolderCard = Boolean(
        mod.isVirtual &&
          (mod.hash?.startsWith("local_set_") || mod.name?.startsWith("LOCAL_SET_")) &&
          !mod.isCollection
      );

      const checkMatch = (m: any) => {
        if (!m.isVirtual && m.name) {
          if (!isVaultArtifactVisible(m.name, activeGameSchema)) {
            return false;
          }
        }
        const name = (m.displayName || m.name || "").toLowerCase();
        const author = (m.author || "").toLowerCase();
        const matchesSearch =
          !searchLower || name.includes(searchLower) || author.includes(searchLower);

        const modType = (m.category_override || m.type || "NONE").toUpperCase();
        const matchesCategory =
          activeCategory === "ALL" ||
          (activeCategory === "LOCAL_FOLDERS"
            ? isLocalFolderCard
            : modType === activeCatUpper);

        const subType = (m.sub_type || "").toUpperCase();
        const matchesSubType = activeSubType === "ALL" || subType === activeSubUpper;

        const matchesExclusiveSlot =
          exclusiveSlotFilter === "ALL"
            ? true
            : (() => {
                const mSlot = resolveModHighlanderSlot(m);
                return exclusiveSlotFilter === "ANY_SLOT"
                  ? Boolean(mSlot?.key)
                  : mSlot?.key === exclusiveSlotFilter;
              })();

        const matchesSource =
          filterSourceUpper === "ALL"
            ? true
            : filterSourceUpper === "SANDBOX"
              ? isSandboxVaultArtifact(m)
              : filterSourceUpper === "LOCAL_FOLDERS"
                ? isLocalFolderCard
                : (() => {
                    const mSyncSource = resolveModSyncSource(m);
                    return filterSourceUpper === "NEXUS"
                      ? mSyncSource === "nexus"
                      : filterSourceUpper === "EDGE"
                        ? mSyncSource === "edge"
                        : filterSourceUpper === "LOCAL"
                          ? mSyncSource === "local"
                          : true;
                  })();

        let matchesStatus = true;
        if (isMissingLabTab && (isLocalFolderCard || isVaultModLabVerified(m, certMap))) {
          matchesStatus = false;
        } else if (filterStatusUpper !== "ALL") {
          if (filterStatusUpper === "MISSING_LAB") {
            matchesStatus = !isLocalFolderCard && !isVaultModLabVerified(m, certMap);
          } else if (filterStatusUpper === "MISSING_DEPS") {
            matchesStatus = hasMissingVaultDeps(m);
          } else {
            const mHealth = resolveModHealthStatus(m);
            if (filterStatusUpper === "STABLE") {
              matchesStatus = mHealth === "stable";
            } else if (filterStatusUpper === "UNSTABLE") {
              matchesStatus = mHealth === "unstable";
            } else if (filterStatusUpper === "CORRUPTED" || filterStatusUpper === "BROKEN") {
              matchesStatus = mHealth === "corrupted" || mHealth === "quarantined";
            } else if (filterStatusUpper === "OUTDATED") {
              matchesStatus = mHealth === "outdated";
            } else if (filterStatusUpper === "UNRATED" || filterStatusUpper === "UNKNOWN") {
              matchesStatus = mHealth === "unrated";
            }
          }
        }

        let matchesDlc = true;
        if (dlcFilterUpper !== "ALL") {
          const rawPacks = parseStringArray(m.requiredDLC ?? m.required_dlc)
            .map((p: string) => String(p || "").split(" ")[0].trim().toUpperCase())
            .filter((code: string) => Boolean(code) && code !== "BASE" && code !== "NONE");
          if (dlcFilterUpper === "BASE_ONLY") {
            matchesDlc = rawPacks.length === 0;
          } else if (dlcFilterUpper === "ANY_DLC") {
            matchesDlc = rawPacks.length > 0;
          } else if (dlcFilterUpper === "MISSING_DLC") {
            matchesDlc = rawPacks.some(
              (code: string) => !ownedDlcSet.has(code) || maskedDlcSet.has(code)
            );
          } else if (dlcFilterUpper.startsWith("DLC:")) {
            const targetPack = dlcFilterUpper.slice(4).trim();
            matchesDlc = Boolean(targetPack && rawPacks.includes(targetPack));
          } else if (dlcFilterUpper.startsWith("TYPE:")) {
            const targetType = dlcFilterUpper.slice(5).trim();
            matchesDlc = rawPacks.some(
              (code: string) => dlcTypeByPackId.get(code) === targetType
            );
          }
        }

        return (
          matchesSearch &&
          matchesSource &&
          matchesStatus &&
          matchesCategory &&
          matchesSubType &&
          matchesExclusiveSlot &&
          matchesDlc
        );
      };

      if (mod.isVirtual) {
        const origFlavors = mod.flavors || [];
        const matchingFlavors = origFlavors.filter((f: any) => checkMatch(f));
        const selfMatches = checkMatch(mod);
        if (matchingFlavors.length > 0 || selfMatches) {
          if (matchingFlavors.length === origFlavors.length || matchingFlavors.length === 0) {
            acc.push(mod);
          } else {
            acc.push({
              ...mod,
              flavors: matchingFlavors,
            });
          }
        }
      } else if (checkMatch(mod)) {
        acc.push(mod);
      }
      return acc;
    }, []);
    return res;
  }, [
    isActive,
    isMissingLabTab,
    displayModList,
    rawModList,
    activeWorkspaceId,
    ownedDLC,
    maskedDLC,
    deferredSearchQuery,
    filterSource,
    filterStatus,
    activeCategory,
    activeSubType,
    exclusiveSlotFilter,
    dlcFilter,
    activeGameSchema,
  ]);

  return {
    searchQuery,
    setSearchQuery,
    filterSource,
    setFilterSource,
    filterStatus,
    setFilterStatus,
    equipFilter,
    setEquipFilter,
    activeCategory,
    setActiveCategory,
    activeSubType,
    setActiveSubType,
    exclusiveSlotFilter,
    setExclusiveSlotFilter,
    dlcFilter,
    setDlcFilter,
    expandedFolder,
    setExpandedFolder,
    filteredMods,
  };
}
