import {
  cleanSearchName,
  formatDisplayName,
  formatVersionRangesLabel,
  getExtensionRegex,
  getHighestVersion,
  mapDlcCode,
  parseStringArray,
  resolveModHighlanderSlot,
  stripPriorityTierPrefix,
} from "../shared";
import { formatCleanModTitle } from "../side-panels/CommandIncompatiblePanel";

export type AtomicAlertReasonKind =
  | "twin"
  | "core"
  | "addon"
  | "flavor"
  | "folder_member"
  | "dependent"
  | "dependency"
  | "swap_flavor"
  | "swap_beta"
  | "swap_highlander"
  | "conflict_s4"
  | "conflict_s3"
  | "missing_dep"
  | "broken"
  | "unstable";

export interface AtomicAffectedModItem {
  name: string;
  rawName: string;
  displayName: string;
  roleTag?: string;
  dbId?: string;
  hash?: string;
  url?: string;
  note?: string;
  slotLabel?: string;
  reasonKind: AtomicAlertReasonKind;
  targetMod?: any;
}

const _highlanderSlotWeakCache = new WeakMap<
  object,
  { key: string; name: string; label: string; groupId?: string } | null
>();

export function getCachedHighlanderSlot(
  mod: any
): { key: string; name: string; label: string; groupId?: string } | null {
  if (!mod || typeof mod !== "object") return null;
  if (_highlanderSlotWeakCache.has(mod)) {
    return _highlanderSlotWeakCache.get(mod) ?? null;
  }
  const resolved = resolveModHighlanderSlot(mod) ?? null;
  _highlanderSlotWeakCache.set(mod, resolved);
  return resolved;
}

export interface StaticAtomicVaultIndex {
  extRegex: RegExp;
  allPhysicalMods: any[];
  byDbId: Map<string, any>;
  byHash: Map<string, any>;
  byFamily: Map<string, any[]>;
  byStem: Map<string, any[]>;
  modsWithTwins: any[];
  reverseTwinsByDbId: Map<string, any[]>;
  reverseTwinsByHash: Map<string, any[]>;
  reverseTwinsByStem: Map<string, any[]>;
  stemByModName: Map<string, string>;
}

export interface EquippedHighlanderMap {
  equippedPhysicalMods: any[];
  equippedNames: Set<string>;
  equippedWithReqs: any[];
  bySlotKey: Map<string, any[]>;
  byBaseFamily: Map<string, any[]>;
  byCommunityGroupId: Map<string, any[]>;
  slotByModName: Map<
    string,
    { key: string; name: string; label: string; groupId?: string } | null
  >;
  hasEquippedBetaMod: boolean;
}

export interface AtomicVaultIndex
  extends StaticAtomicVaultIndex,
    EquippedHighlanderMap {}

export function getModBaseNoScript(
  rawName: unknown,
  activeGameSchema?: any,
  precompiledExtRegex?: RegExp
): string {
  const str = String(rawName || "").trim();
  if (!str) return "";
  const extRegex = precompiledExtRegex || getExtensionRegex(activeGameSchema);
  return (
    str
      .split(/[\\/]/)
      .pop()
      ?.replace(extRegex, "")
      .toUpperCase()
      .replace(/[_\-\s]+SCRIPT(S)?$/i, "")
      .replace(/_SCRIPT(S)?$/i, "")
      .trim() || ""
  );
}

export function getModFamilyAnchorKey(mod: any): string {
  if (!mod || typeof mod !== "object") return "";
  if (mod._ungroupedFamilyId) return "";
  const raw = String(mod.baseFamilyId || mod.familyId || mod.dbId || "")
    .split("@")[0]
    .trim()
    .toLowerCase();
  if (
    !raw ||
    raw === "undefined" ||
    raw === "null" ||
    raw.startsWith("f_") ||
    raw.startsWith("local_")
  ) {
    return "";
  }
  return raw;
}

export function isBetaBuildMod(mod: any): boolean {
  if (!mod || typeof mod !== "object") return false;
  return (
    mod.relationshipType === "beta" ||
    (mod.relationshipType !== "core" &&
      String(mod.sub_type || "").toLowerCase() === "beta")
  );
}

export function buildStaticAtomicVaultIndex(
  allPhysicalMods: any[],
  activeGameSchema?: any
): StaticAtomicVaultIndex {
  const extRegex = getExtensionRegex(activeGameSchema);
  const byDbId = new Map<string, any>();
  const byHash = new Map<string, any>();
  const byFamily = new Map<string, any[]>();
  const byStem = new Map<string, any[]>();
  const modsWithTwins: any[] = [];
  const reverseTwinsByDbId = new Map<string, any[]>();
  const reverseTwinsByHash = new Map<string, any[]>();
  const reverseTwinsByStem = new Map<string, any[]>();
  const stemByModName = new Map<string, string>();

  const pushMapItem = (map: Map<string, any[]>, key: string, val: any) => {
    if (!key) return;
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(val);
  };

  for (let i = 0; i < allPhysicalMods.length; i++) {
    const pm = allPhysicalMods[i];
    if (!pm || pm.isVirtual || !pm.name) continue;
    if (pm.dbId) {
      const idStr = String(pm.dbId);
      byDbId.set(idStr, pm);
      byDbId.set(idStr.toLowerCase(), pm);
    }
    if (Array.isArray(pm.interchangeableIds)) {
      for (let j = 0; j < pm.interchangeableIds.length; j++) {
        const ic = pm.interchangeableIds[j];
        if (ic) {
          const icStr = String(ic);
          byDbId.set(icStr, pm);
          byDbId.set(icStr.toLowerCase(), pm);
        }
      }
    }
    if (pm.hash) {
      byHash.set(String(pm.hash).toLowerCase(), pm);
    }
    const fk = getModFamilyAnchorKey(pm);
    if (fk) {
      let arr = byFamily.get(fk);
      if (!arr) {
        arr = [];
        byFamily.set(fk, arr);
      }
      arr.push(pm);
    }
    const stem = getModBaseNoScript(pm.name, activeGameSchema, extRegex);
    stemByModName.set(pm.name, stem);
    if (stem) {
      let sArr = byStem.get(stem);
      if (!sArr) {
        sArr = [];
        byStem.set(stem, sArr);
      }
      sArr.push(pm);
    }
    if (Array.isArray(pm.twins) && pm.twins.length > 0) {
      modsWithTwins.push(pm);
      for (let tIdx = 0; tIdx < pm.twins.length; tIdx++) {
        const tw = pm.twins[tIdx];
        if (!tw) continue;
        const twId = String(typeof tw === "string" ? tw : tw.id || tw.dbId || tw.hash || "")
          .trim()
          .toLowerCase();
        const twName = String(typeof tw === "string" ? tw : tw.name || tw.displayName || "").trim();
        if (twId) {
          pushMapItem(reverseTwinsByDbId, twId, pm);
          pushMapItem(reverseTwinsByHash, twId, pm);
        }
        if (twName && isNaN(Number(twName))) {
          const twBase = getModBaseNoScript(twName, activeGameSchema, extRegex);
          if (twBase) {
            pushMapItem(reverseTwinsByStem, twBase, pm);
          }
        }
      }
    }
  }

  return {
    extRegex,
    allPhysicalMods,
    byDbId,
    byHash,
    byFamily,
    byStem,
    modsWithTwins,
    reverseTwinsByDbId,
    reverseTwinsByHash,
    reverseTwinsByStem,
    stemByModName,
  };
}

export function buildEquippedHighlanderMap(
  equippedPhysicalMods: any[],
  _activeGameSchema?: any
): EquippedHighlanderMap {
  const equippedWithReqs: any[] = [];
  const equippedNames = new Set<string>();
  const bySlotKey = new Map<string, any[]>();
  const byBaseFamily = new Map<string, any[]>();
  const byCommunityGroupId = new Map<string, any[]>();
  const slotByModName = new Map<
    string,
    { key: string; name: string; label: string; groupId?: string } | null
  >();
  let hasEquippedBetaMod = false;

  for (let i = 0; i < equippedPhysicalMods.length; i++) {
    const em = equippedPhysicalMods[i];
    if (!em || em.isVirtual || !em.name) continue;
    equippedNames.add(em.name);
    const fk = getModFamilyAnchorKey(em);
    const role = String(em.relationshipType || "").toLowerCase();
    const hasReqs =
      (Array.isArray(em.requirements) && em.requirements.length > 0) ||
      (Array.isArray(em.requires) && em.requires.length > 0) ||
      (Array.isArray(em.twins) && em.twins.length > 0) ||
      Boolean(fk && (role === "addon" || role === "flavor"));
    if (hasReqs) {
      equippedWithReqs.push(em);
    }
    if (isBetaBuildMod(em)) {
      hasEquippedBetaMod = true;
    }

    const slot = getCachedHighlanderSlot(em);
    slotByModName.set(em.name, slot);
    if (slot?.key) {
      let sList = bySlotKey.get(slot.key);
      if (!sList) {
        sList = [];
        bySlotKey.set(slot.key, sList);
      }
      sList.push(em);
    }

    const baseFam = String(em.baseFamilyId || em.familyId || em.dbId || "")
      .split("@")[0]
      .toLowerCase();
    if (baseFam) {
      let fList = byBaseFamily.get(baseFam);
      if (!fList) {
        fList = [];
        byBaseFamily.set(baseFam, fList);
      }
      fList.push(em);
    }

    if (em.communityGroupId != null) {
      const cgKey = String(em.communityGroupId);
      let cList = byCommunityGroupId.get(cgKey);
      if (!cList) {
        cList = [];
        byCommunityGroupId.set(cgKey, cList);
      }
      cList.push(em);
    }
  }

  return {
    equippedPhysicalMods,
    equippedNames,
    equippedWithReqs,
    bySlotKey,
    byBaseFamily,
    byCommunityGroupId,
    slotByModName,
    hasEquippedBetaMod,
  };
}

export function buildAtomicVaultIndex(
  allPhysicalMods: any[],
  equippedPhysicalMods: any[],
  activeGameSchema?: any
): AtomicVaultIndex {
  return {
    ...buildStaticAtomicVaultIndex(allPhysicalMods, activeGameSchema),
    ...buildEquippedHighlanderMap(equippedPhysicalMods, activeGameSchema),
  };
}

export function areArchetypePeersInSets(
  hashA: unknown,
  hashB: unknown,
  playSets?: any[]
): boolean {
  const h1 = String(hashA || "").trim();
  const h2 = String(hashB || "").trim();
  if (!h1 || !h2 || h1 === h2 || !Array.isArray(playSets)) return false;
  for (let i = 0; i < playSets.length; i++) {
    const arch = playSets[i]?.archetypes;
    if (!arch) continue;
    const coreMatchA = arch.core === h1;
    const coreMatchB = arch.core === h2;
    const twinMatchA = Array.isArray(arch.twins) && arch.twins.includes(h1);
    const twinMatchB = Array.isArray(arch.twins) && arch.twins.includes(h2);
    if ((coreMatchA || twinMatchA) && (coreMatchB || twinMatchB)) {
      return true;
    }
  }
  return false;
}

function doesExplicitTwinsArrayReference(
  sourceMod: any,
  candidateMod: any,
  activeGameSchema?: any,
  extRegex?: RegExp
): boolean {
  if (!Array.isArray(sourceMod?.twins) || sourceMod.twins.length === 0 || !candidateMod) {
    return false;
  }
  const candId = String(candidateMod.dbId || candidateMod.id || "").trim().toLowerCase();
  const candHash = String(candidateMod.hash || "").trim().toLowerCase();
  const candBase = getModBaseNoScript(candidateMod.name, activeGameSchema, extRegex);
  const candDispUpper = String(candidateMod.displayName || "")
    .toUpperCase()
    .replace(/_/g, " ")
    .trim();
  const candInterchangeable = new Set<string>(
    Array.isArray(candidateMod.interchangeableIds)
      ? candidateMod.interchangeableIds.map((x: any) => String(x || "").toLowerCase())
      : []
  );

  return sourceMod.twins.some((tw: any) => {
    if (!tw) return false;
    const twId = String(typeof tw === "string" ? tw : tw.id || tw.dbId || tw.hash || "")
      .trim()
      .toLowerCase();
    const twName = String(typeof tw === "string" ? tw : tw.name || tw.displayName || "").trim();
    if (twId) {
      if (candId && twId === candId) return true;
      if (candHash && twId === candHash) return true;
      if (candInterchangeable.has(twId)) return true;
    }
    if (twName && isNaN(Number(twName))) {
      const twBase = getModBaseNoScript(twName, activeGameSchema, extRegex);
      if (twBase && candBase && twBase === candBase) return true;
      const twSpaced = twBase.replace(/_/g, " ");
      if (twSpaced && twSpaced.length > 2 && candDispUpper && candDispUpper === twSpaced) {
        return true;
      }
    }
    return false;
  });
}

export function areCoupledTwins(
  modA: any,
  modB: any,
  options?: {
    activeGameSchema?: any;
    playSets?: any[];
    extRegex?: RegExp;
  }
): boolean {
  if (!modA || !modB || modA.isVirtual || modB.isVirtual) return false;
  if (modA === modB || (modA.name && modA.name === modB.name)) return false;
  if (modA._ungroupedFamilyId || modB._ungroupedFamilyId) return false;

  const roleA = String(modA.relationshipType || "").toLowerCase();
  const roleB = String(modB.relationshipType || "").toLowerCase();
  if (roleA === "addon" || roleB === "addon") return false;
  if (roleA === "flavor" || roleB === "flavor") return false;
  if (isBetaBuildMod(modA) !== isBetaBuildMod(modB)) return false;
  if (
    modA.communityGroupId != null &&
    modB.communityGroupId != null &&
    String(modA.communityGroupId) === String(modB.communityGroupId)
  ) {
    return false;
  }

  const schema = options?.activeGameSchema;
  const extRx = options?.extRegex;

  if (areArchetypePeersInSets(modA.hash, modB.hash, options?.playSets)) {
    return true;
  }

  if (
    doesExplicitTwinsArrayReference(modA, modB, schema, extRx) ||
    doesExplicitTwinsArrayReference(modB, modA, schema, extRx)
  ) {
    return true;
  }

  const famA = getModFamilyAnchorKey(modA);
  const famB = getModFamilyAnchorKey(modB);
  if (famA && famB && famA === famB) {
    const aIsTrunk = !roleA || roleA === "core" || roleA === "twin";
    const bIsTrunk = !roleB || roleB === "core" || roleB === "twin";
    if (aIsTrunk && bIsTrunk) {
      const vA = String(modA.version || "").trim();
      const vB = String(modB.version || "").trim();
      const sharesVersion =
        !vA ||
        !vB ||
        vA.toLowerCase() === "v.local" ||
        vB.toLowerCase() === "v.local" ||
        vA === vB ||
        roleA === "twin" ||
        roleB === "twin";
      if (sharesVersion) return true;
    }
  }

  const baseA = getModBaseNoScript(modA.name, schema, extRx);
  const baseB = getModBaseNoScript(modB.name, schema, extRx);
  if (baseA && baseB && baseA === baseB) {
    return true;
  }

  return false;
}

export function formatReadableAlertModTitle(rawInput: any): string {
  const rawStr =
    typeof rawInput === "string"
      ? rawInput
      : String(
          rawInput?._displayTitle ||
            rawInput?.displayName ||
            rawInput?.name ||
            rawInput?.rawName ||
            rawInput?.id ||
            ""
        );
  const base = (rawStr.split(/[\\/]/).pop() || rawStr)
    .replace(/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i, "")
    .replace(/\.[^/.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const formatted = formatCleanModTitle(formatDisplayName(base || rawStr));
  return formatted || formatDisplayName(base || rawStr);
}

export function toAffectedModItem(
  modObj: any,
  reasonKind: AtomicAlertReasonKind,
  extra?: { note?: string; slotLabel?: string; roleTag?: string }
): AtomicAffectedModItem {
  if (typeof modObj === "string") {
    return {
      name: modObj,
      rawName: modObj,
      displayName: formatReadableAlertModTitle(modObj),
      roleTag: extra?.roleTag,
      reasonKind,
      note: extra?.note,
      slotLabel: extra?.slotLabel,
    };
  }
  const rawName = String(modObj?.rawName || modObj?.name || modObj?.id || "");
  const cleanTitle = formatReadableAlertModTitle(modObj);
  return {
    name: cleanTitle || rawName,
    rawName: rawName || cleanTitle,
    displayName: cleanTitle,
    roleTag: extra?.roleTag,
    dbId: modObj?.dbId || modObj?.id,
    hash: modObj?.hash,
    url: modObj?.url,
    note: extra?.note ?? modObj?.note ?? modObj?.status_reason,
    slotLabel: extra?.slotLabel ?? modObj?._slotLabel,
    reasonKind,
    targetMod: modObj?.targetMod || modObj,
  };
}

export function doesModDependOnRemovedSet(
  candidateMod: any,
  removedState: {
    names: Set<string>;
    dbIds: Set<string>;
    hashes: Set<string>;
    familyKeys: Set<string>;
    baseStems: Set<string>;
    displayUpper: string[];
  },
  remainingEquippedFamilyTrunkKeys: Set<string>,
  activeGameSchema?: any,
  extRegex?: RegExp
): boolean {
  if (!candidateMod || candidateMod.isVirtual || !candidateMod.name) return false;
  if (removedState.names.has(candidateMod.name)) return false;

  const candRole = String(candidateMod.relationshipType || "").toLowerCase();
  const candFam = getModFamilyAnchorKey(candidateMod);
  if (
    candFam &&
    (candRole === "addon" || candRole === "flavor") &&
    removedState.familyKeys.has(candFam) &&
    !remainingEquippedFamilyTrunkKeys.has(candFam)
  ) {
    return true;
  }

  const reqs = [
    ...(Array.isArray(candidateMod.requirements) ? candidateMod.requirements : []),
    ...(Array.isArray(candidateMod.requires) ? candidateMod.requires : []),
    ...(Array.isArray(candidateMod.twins) ? candidateMod.twins : []),
  ];
  if (reqs.length === 0) return false;

  for (const r of reqs) {
    if (!r) continue;
    const reqId = String(typeof r === "string" ? r : r.id || r.dbId || r.hash || "")
      .split("@")[0]
      .trim();
    if (reqId) {
      if (removedState.dbIds.has(reqId) || removedState.dbIds.has(reqId.toLowerCase())) {
        return true;
      }
      if (removedState.hashes.has(reqId.toLowerCase())) return true;
      if (
        removedState.familyKeys.has(reqId.toLowerCase()) &&
        !remainingEquippedFamilyTrunkKeys.has(reqId.toLowerCase())
      ) {
        return true;
      }
    }
    const reqName = String(
      typeof r === "string" ? r.split("@").pop() || r : r.name || r.displayName || ""
    ).trim();
    if (reqName && isNaN(Number(reqName))) {
      const reqStem = getModBaseNoScript(reqName, activeGameSchema, extRegex);
      if (reqStem && removedState.baseStems.has(reqStem)) return true;
      if (reqStem && reqStem.length > 2) {
        const reqSpaced = reqStem.replace(/_/g, " ");
        if (
          removedState.displayUpper.some(
            (d) => d === reqStem || d === reqSpaced || d.includes(reqStem) || d.includes(reqSpaced)
          )
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

export function computeYeetCascadeForTarget({
  targetMod,
  equippedPhysicalMods,
  atomicIndex,
  activeGameSchema,
  playSets,
  familyRulesEnabled = true,
  dependenciesRulesEnabled = true,
}: {
  targetMod: any;
  equippedPhysicalMods: any[];
  atomicIndex?: AtomicVaultIndex;
  activeGameSchema?: any;
  playSets?: any[];
  familyRulesEnabled?: boolean;
  dependenciesRulesEnabled?: boolean;
}): AtomicAffectedModItem[] {
  if (!targetMod || !Array.isArray(equippedPhysicalMods) || equippedPhysicalMods.length === 0) {
    return [];
  }

  const extRx = atomicIndex?.extRegex || getExtensionRegex(activeGameSchema);
  const removedMap = new Map<string, AtomicAffectedModItem>();
  const removedNames = new Set<string>();
  const removedDbIds = new Set<string>();
  const removedHashes = new Set<string>();
  const removedFamilyKeys = new Set<string>();
  const removedBaseStems = new Set<string>();
  const removedDisplayUpper: string[] = [];

  const registerRemoved = (m: any, reasonKind: AtomicAlertReasonKind, includeInOutput: boolean) => {
    if (!m || m.isVirtual || !m.name) return;
    if (!removedNames.has(m.name)) {
      removedNames.add(m.name);
      if (m.dbId) {
        removedDbIds.add(String(m.dbId));
        removedDbIds.add(String(m.dbId).toLowerCase());
      }
      if (Array.isArray(m.interchangeableIds)) {
        m.interchangeableIds.forEach((id: any) => {
          if (id) {
            removedDbIds.add(String(id));
            removedDbIds.add(String(id).toLowerCase());
          }
        });
      }
      if (m.hash) removedHashes.add(String(m.hash).toLowerCase());
      const fam = getModFamilyAnchorKey(m);
      const role = String(m.relationshipType || "").toLowerCase();
      if (fam && (!role || role === "core" || role === "twin")) {
        removedFamilyKeys.add(fam);
      }
      const stem =
        atomicIndex?.stemByModName.get(m.name) ??
        getModBaseNoScript(m.name, activeGameSchema, extRx);
      if (stem) removedBaseStems.add(stem);
      const dispUp = String(m.displayName || m.name || "").toUpperCase();
      if (dispUp) {
        removedDisplayUpper.push(dispUp);
        const spaced = dispUp.replace(/_/g, " ");
        if (spaced !== dispUp) removedDisplayUpper.push(spaced);
      }
    }
    if (includeInOutput && !removedMap.has(m.name)) {
      removedMap.set(m.name, toAffectedModItem(m, reasonKind));
    }
  };

  const getEquippedTwinCandidates = (src: any): any[] => {
    if (!atomicIndex) return equippedPhysicalMods;
    const fk = getModFamilyAnchorKey(src);
    const stem =
      atomicIndex.stemByModName.get(src.name) ??
      getModBaseNoScript(src.name, activeGameSchema, extRx);
    const pool = new Set<any>();
    if (fk) {
      (atomicIndex.byFamily.get(fk) || []).forEach((c) => {
        if (atomicIndex.equippedNames.has(c.name)) pool.add(c);
      });
    }
    if (stem) {
      (atomicIndex.byStem.get(stem) || []).forEach((c) => {
        if (atomicIndex.equippedNames.has(c.name)) pool.add(c);
      });
    }
    if (Array.isArray(src.twins) && src.twins.length > 0) {
      equippedPhysicalMods.forEach((c) => pool.add(c));
    } else {
      atomicIndex.modsWithTwins.forEach((c) => {
        if (atomicIndex.equippedNames.has(c.name)) pool.add(c);
      });
    }
    if (Array.isArray(playSets) && playSets.length > 0) {
      equippedPhysicalMods.forEach((c) => {
        if (areArchetypePeersInSets(src.hash, c.hash, playSets)) pool.add(c);
      });
    }
    return Array.from(pool);
  };

  if (targetMod.isVirtual) {
    const anchor = String(targetMod.dbId || targetMod.familyId || targetMod.setId || "").trim();
    const flavorNameSet = new Set<string>(
      Array.isArray(targetMod.flavors)
        ? targetMod.flavors.map((f: any) => f?.name).filter(Boolean)
        : []
    );
    const folderMembers = equippedPhysicalMods.filter(
      (m: any) =>
        m &&
        !m.isVirtual &&
        m.name &&
        (flavorNameSet.has(m.name) ||
          (anchor &&
            (String(m.familyId) === anchor ||
              String(m.dbId) === anchor ||
              String(m.setId) === anchor ||
              String(m.localFolderId) === anchor)))
    );

    for (const member of folderMembers) {
      const mRole = String(member.relationshipType || "").toLowerCase();
      const rk: AtomicAlertReasonKind =
        mRole === "twin"
          ? "twin"
          : mRole === "addon"
            ? "addon"
            : mRole === "flavor"
              ? "flavor"
              : "folder_member";
      registerRemoved(member, rk, true);
    }

    if (familyRulesEnabled) {
      for (const member of folderMembers) {
        const cands = getEquippedTwinCandidates(member);
        for (const eq of cands) {
          if (!eq?.name || removedNames.has(eq.name)) continue;
          if (areCoupledTwins(member, eq, { activeGameSchema, playSets, extRegex: extRx })) {
            registerRemoved(eq, "twin", true);
          }
        }
      }
    }
  } else {
    registerRemoved(targetMod, "core", false);

    if (familyRulesEnabled) {
      let addedTwin = true;
      const checkedSources = new Set<string>();
      const sourceQueue: any[] = [targetMod];
      while (addedTwin) {
        addedTwin = false;
        while (sourceQueue.length > 0) {
          const src = sourceQueue.shift()!;
          if (!src?.name || checkedSources.has(src.name)) continue;
          checkedSources.add(src.name);
          const cands = getEquippedTwinCandidates(src);
          for (const eq of cands) {
            if (!eq?.name || removedNames.has(eq.name)) continue;
            if (areCoupledTwins(src, eq, { activeGameSchema, playSets, extRegex: extRx })) {
              registerRemoved(eq, "twin", true);
              sourceQueue.push(eq);
              addedTwin = true;
            }
          }
        }
      }

      const targetRole = String(targetMod.relationshipType || "").toLowerCase();
      const targetFam = getModFamilyAnchorKey(targetMod);
      const isTrunkMember =
        !targetRole ||
        targetRole === "core" ||
        targetRole === "twin" ||
        (targetMod.dbId && targetFam && String(targetMod.dbId).toLowerCase() === targetFam);
      if (isTrunkMember && targetFam) {
        const famPeers = atomicIndex
          ? (atomicIndex.byFamily.get(targetFam) || []).filter((m) =>
              atomicIndex.equippedNames.has(m.name)
            )
          : equippedPhysicalMods;
        for (const eq of famPeers) {
          if (!eq?.name || removedNames.has(eq.name)) continue;
          const eqFam = getModFamilyAnchorKey(eq);
          if (eqFam && eqFam === targetFam) {
            const eqRole = String(eq.relationshipType || "").toLowerCase();
            registerRemoved(
              eq,
              eqRole === "twin" ? "twin" : eqRole === "flavor" ? "flavor" : "addon",
              true
            );
          }
        }
      }
    }
  }

  if (dependenciesRulesEnabled) {
    const depCandidates = atomicIndex ? atomicIndex.equippedWithReqs : equippedPhysicalMods;
    let changed = true;
    while (changed) {
      changed = false;
      const remainingTrunkKeys = new Set<string>();
      for (const eq of equippedPhysicalMods) {
        if (!eq?.name || removedNames.has(eq.name)) continue;
        const eqRole = String(eq.relationshipType || "").toLowerCase();
        if (!eqRole || eqRole === "core" || eqRole === "twin") {
          const fk = getModFamilyAnchorKey(eq);
          if (fk) remainingTrunkKeys.add(fk);
        }
      }

      for (const eq of depCandidates) {
        if (!eq?.name || removedNames.has(eq.name)) continue;
        if (
          doesModDependOnRemovedSet(
            eq,
            {
              names: removedNames,
              dbIds: removedDbIds,
              hashes: removedHashes,
              familyKeys: removedFamilyKeys,
              baseStems: removedBaseStems,
              displayUpper: removedDisplayUpper,
            },
            remainingTrunkKeys,
            activeGameSchema,
            extRx
          )
        ) {
          registerRemoved(eq, "dependent", true);
          changed = true;
          if (familyRulesEnabled) {
            const cands = getEquippedTwinCandidates(eq);
            for (const peer of cands) {
              if (!peer?.name || removedNames.has(peer.name)) continue;
              if (areCoupledTwins(eq, peer, { activeGameSchema, playSets, extRegex: extRx })) {
                registerRemoved(peer, "twin", true);
              }
            }
          }
        }
      }
    }
  }

  return Array.from(removedMap.values());
}

/**
 * Computes EXTERNAL Vault files that will automatically be equipped alongside `targetMod`
 * when the user clicks Equip (`+`).
 *
 * Crucial UX Rule:
 * - On a Virtual Parent Card (`Suite` / `Collection` / `Local Folder`), its own internal child
 *   modules are ALREADY part of that card (`+N Modules`) — NEVER list a folder's own contents
 *   as `Will Also Equip`! Only return EXTERNAL dependencies / peers outside that folder!
 * - On a Single Physical Card (e.g. inside an expanded drawer or standalone card), returns its
 *   coupled Twin(s), required Family Core+Twin trunk (when equipping an Add-on/Flavor), and
 *   unequipped installed Required Dependencies!
 */
export function computeAutoEquipPeersForTarget({
  targetMod,
  allPhysicalMods,
  atomicIndex,
  isModNameEquipped,
  activeGameSchema,
  playSets,
  familyRulesEnabled = true,
  dependenciesRulesEnabled = true,
}: {
  targetMod: any;
  allPhysicalMods: any[];
  atomicIndex?: AtomicVaultIndex;
  isModNameEquipped: (name: string) => boolean;
  activeGameSchema?: any;
  playSets?: any[];
  familyRulesEnabled?: boolean;
  dependenciesRulesEnabled?: boolean;
}): AtomicAffectedModItem[] {
  if (!targetMod || !Array.isArray(allPhysicalMods) || allPhysicalMods.length === 0) {
    return [];
  }

  const idx =
    atomicIndex ||
    buildAtomicVaultIndex(
      allPhysicalMods,
      allPhysicalMods.filter((m) => m?.name && isModNameEquipped(m.name)),
      activeGameSchema
    );

  const plannedNames = new Set<string>();
  const autoAdded = new Map<string, AtomicAffectedModItem>();
  const queue: { mod: any; isInitialSelf: boolean }[] = [];

  const enqueueMod = (
    m: any,
    reasonKind: AtomicAlertReasonKind,
    isInitialSelf: boolean
  ) => {
    if (!m || m.isVirtual || !m.name) return;
    if (plannedNames.has(m.name)) return;
    plannedNames.add(m.name);
    if (!isInitialSelf && !isModNameEquipped(m.name)) {
      autoAdded.set(m.name, toAffectedModItem(m, reasonKind));
    }
    queue.push({ mod: m, isInitialSelf });
  };

  if (targetMod.isVirtual) {
    const rawKids: any[] = Array.isArray(targetMod.flavors)
      ? targetMod.flavors.filter((f: any) => f && !f.isVirtual && f.name)
      : [];
    const hasNonBetaInFam = new Set<string>();
    for (const k of rawKids) {
      const fk = getModFamilyAnchorKey(k);
      if (!isBetaBuildMod(k) && fk) hasNonBetaInFam.add(fk);
    }
    const seenFlavorFam = new Set<string>();
    for (const k of rawKids) {
      const fk = getModFamilyAnchorKey(k);
      if (isBetaBuildMod(k) && fk && hasNonBetaInFam.has(fk)) continue;
      if (String(k.relationshipType || "").toLowerCase() === "flavor" && fk) {
        if (seenFlavorFam.has(fk)) continue;
        seenFlavorFam.add(fk);
      }
      // Mark folder's own children as `isInitialSelf = true` so folder contents are NEVER listed
      // as external auto-equip alerts, while still traversing their external dependencies!
      enqueueMod(k, "folder_member", true);
    }
  } else {
    enqueueMod(targetMod, "core", true);
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const m = current.mod;

    if (familyRulesEnabled) {
      const fk = getModFamilyAnchorKey(m);
      const stem =
        idx.stemByModName.get(m.name) ??
        getModBaseNoScript(m.name, activeGameSchema, idx.extRegex);
      const peerPool = new Set<any>();
      if (fk) {
        const fArr = idx.byFamily.get(fk);
        if (fArr) for (let i = 0; i < fArr.length; i++) peerPool.add(fArr[i]);
      }
      if (stem) {
        const sArr = idx.byStem.get(stem);
        if (sArr) for (let i = 0; i < sArr.length; i++) peerPool.add(sArr[i]);
      }
      // O(1) forward twin resolution via indexed maps instead of O(N) allPhysicalMods scan
      if (Array.isArray(m.twins) && m.twins.length > 0) {
        for (let i = 0; i < m.twins.length; i++) {
          const tw = m.twins[i];
          if (!tw) continue;
          const twId = String(typeof tw === "string" ? tw : tw.id || tw.dbId || tw.hash || "")
            .trim()
            .toLowerCase();
          const twName = String(typeof tw === "string" ? tw : tw.name || tw.displayName || "").trim();
          if (twId) {
            const byIdHit = idx.byDbId.get(twId) || idx.byHash.get(twId);
            if (byIdHit) peerPool.add(byIdHit);
          }
          if (twName && isNaN(Number(twName))) {
            const twBase = getModBaseNoScript(twName, activeGameSchema, idx.extRegex);
            if (twBase) {
              const sHits = idx.byStem.get(twBase);
              if (sHits) for (let k = 0; k < sHits.length; k++) peerPool.add(sHits[k]);
            }
          }
        }
      }
      // O(1) reverse twin resolution via pre-indexed reverse maps instead of scanning modsWithTwins
      const mIdLower = String(m.dbId || m.id || "").trim().toLowerCase();
      if (mIdLower && idx.reverseTwinsByDbId) {
        const rHits = idx.reverseTwinsByDbId.get(mIdLower);
        if (rHits) for (let i = 0; i < rHits.length; i++) peerPool.add(rHits[i]);
      }
      if (Array.isArray(m.interchangeableIds) && idx.reverseTwinsByDbId) {
        for (let i = 0; i < m.interchangeableIds.length; i++) {
          const icLower = String(m.interchangeableIds[i] || "").trim().toLowerCase();
          const rHits = icLower ? idx.reverseTwinsByDbId.get(icLower) : undefined;
          if (rHits) for (let k = 0; k < rHits.length; k++) peerPool.add(rHits[k]);
        }
      }
      const mHashLower = String(m.hash || "").trim().toLowerCase();
      if (mHashLower && idx.reverseTwinsByHash) {
        const rHits = idx.reverseTwinsByHash.get(mHashLower);
        if (rHits) for (let i = 0; i < rHits.length; i++) peerPool.add(rHits[i]);
      }
      if (stem && idx.reverseTwinsByStem) {
        const rHits = idx.reverseTwinsByStem.get(stem);
        if (rHits) for (let i = 0; i < rHits.length; i++) peerPool.add(rHits[i]);
      }
      for (const peer of peerPool) {
        if (!peer?.name || plannedNames.has(peer.name)) continue;
        if (areCoupledTwins(m, peer, { activeGameSchema, playSets, extRegex: idx.extRegex })) {
          enqueueMod(peer, "twin", false);
        }
      }

      const role = String(m.relationshipType || "").toLowerCase();
      if ((role === "addon" || role === "flavor") && fk) {
        const famPeers = idx.byFamily.get(fk) || [];
        for (const fp of famPeers) {
          if (!fp?.name || plannedNames.has(fp.name) || isBetaBuildMod(fp)) continue;
          const fpRole = String(fp.relationshipType || "").toLowerCase();
          if (!fpRole || fpRole === "core" || fpRole === "twin") {
            enqueueMod(fp, fpRole === "twin" ? "twin" : "core", false);
          }
        }
      }
    }

    if (dependenciesRulesEnabled) {
      const reqs = [
        ...(Array.isArray(m.requirements) ? m.requirements : []),
        ...(Array.isArray(m.requires) ? m.requires : []),
      ];
      for (const req of reqs) {
        if (!req) continue;
        const reqId = String(
          typeof req === "string" ? req : req.id || req.dbId || req.hash || ""
        )
          .split("@")[0]
          .trim();
        const reqName = String(
          typeof req === "string" ? req.split("@").pop() || req : req.name || req.displayName || ""
        ).trim();

        let provider: any = null;
        if (reqId) {
          provider =
            idx.byDbId.get(reqId) ||
            idx.byDbId.get(reqId.toLowerCase()) ||
            idx.byHash.get(reqId.toLowerCase()) ||
            (idx.byFamily.get(reqId.toLowerCase()) || []).find(
              (cand) => !isBetaBuildMod(cand) && cand.relationshipType !== "addon"
            ) ||
            null;
        }
        if (!provider && reqName && isNaN(Number(reqName))) {
          const reqStem = getModBaseNoScript(reqName, activeGameSchema, idx.extRegex);
          if (reqStem) {
            provider = (idx.byStem.get(reqStem) || [])[0] || null;
          }
        }

        if (provider && provider.name && provider.name !== m.name) {
          const provFam = getModFamilyAnchorKey(provider);
          const alreadySatisfied =
            isModNameEquipped(provider.name) ||
            (provFam
              ? (idx.byFamily.get(provFam) || []).some(
                  (sib) =>
                    sib?.name &&
                    isModNameEquipped(sib.name) &&
                    sib.relationshipType !== "addon"
                )
              : false);
          if (!alreadySatisfied) {
            enqueueMod(provider, "dependency", false);
          }
        }
      }
    }
  }

  return Array.from(autoAdded.values());
}

export interface ModCardTooltipSection {
  label: string;
  items: string[];
  tone: "danger" | "warning" | "accent";
}

export interface ModCardCornerTheme {
  isGhostedPreWarning: boolean;
  requiresPreEquipAlert: boolean;
  icon: string;
  colorClass: string;
  tooltipVariant: "default" | "warning" | "danger" | "accent";
  headline: string;
  detailLines: string[];
  sections: ModCardTooltipSection[];
}

export function resolveModCardCornerTheme({
  isInActiveSet,
  isParentFolder = false,
  yeetCascadeList,
  autoEquipList,
  swapRivals,
  isBetaSwap,
  exclusiveSlotName,
  fatalConflicts,
  tier3Conflicts,
  missingDeps,
  missingPacks,
  isGameVersionMismatch,
  requiredVersions,
  brokenMods,
  unstableMods,
  activeGameSchema,
  t,
}: {
  isInActiveSet: boolean;
  isParentFolder?: boolean;
  yeetCascadeList: any[];
  autoEquipList: any[];
  swapRivals: any[];
  isBetaSwap?: boolean;
  exclusiveSlotName?: string;
  fatalConflicts: any[];
  tier3Conflicts: any[];
  missingDeps: any[];
  missingPacks: string[];
  isGameVersionMismatch: boolean;
  requiredVersions: string[];
  brokenMods: any[];
  unstableMods: any[];
  activeGameSchema?: any;
  t: (key: string, fallback: string) => string;
}): ModCardCornerTheme {
  const cleanUniqueTitles = (items: any[], max = 3): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const it of items) {
      // Never list own folder contents in hovertips!
      if (isParentFolder && typeof it === "object" && it?.reasonKind === "folder_member") {
        continue;
      }
      const clean = formatReadableAlertModTitle(it);
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
    if (out.length <= max) return out;
    return [...out.slice(0, max), `+${out.length - max}`];
  };

  if (isInActiveSet) {
    if (yeetCascadeList.length > 0) {
      const externalYeet = isParentFolder
        ? yeetCascadeList.filter(
            (it) => typeof it !== "object" || it?.reasonKind === "dependent"
          )
        : yeetCascadeList;
      const folderMemberCount = isParentFolder
        ? yeetCascadeList.length - externalYeet.length
        : 0;

      const sections: ModCardTooltipSection[] = [];
      if (folderMemberCount > 0) {
        sections.push({
          label: t("artifact_removed", "Will {Remove}"),
          items: [
            `${folderMemberCount} ${t("badge_modules_count", "Modules")}`,
          ],
          tone: "danger",
        });
      }
      if (externalYeet.length > 0) {
        sections.push({
          label: isParentFolder
            ? t("protocol_override", "Dependent")
            : t("artifact_removed", "Will {Remove}"),
          items: cleanUniqueTitles(externalYeet, 3),
          tone: "danger",
        });
      }

      const detailLines = sections.map((s) => `${s.label}: ${s.items.join(", ")}`);
      return {
        isGhostedPreWarning: false,
        requiresPreEquipAlert: false,
        icon: t("icon_remove", "remove"),
        colorClass: "text-[var(--success)] hover:text-[var(--danger)]",
        tooltipVariant: "danger",
        headline: `${t("yeet_cascade", "{Delete} Cascade")} (${yeetCascadeList.length})`,
        detailLines,
        sections,
      };
    }
    return {
      isGhostedPreWarning: false,
      requiresPreEquipAlert: false,
      icon: t("icon_remove", "remove"),
      colorClass: "text-[var(--success)] hover:text-[var(--danger)]",
      tooltipVariant: "danger",
      headline: t("remove_from_blueprint", "Remove from {Blueprint}"),
      detailLines: [],
      sections: [],
    };
  }

  const sections: ModCardTooltipSection[] = [];
  if (fatalConflicts.length > 0) {
    sections.push({
      label: t("fatal_conflict", "Severity 4 Collision"),
      items: cleanUniqueTitles(fatalConflicts),
      tone: "danger",
    });
  }
  if (brokenMods.length > 0 && !isParentFolder) {
    sections.push({
      label: t("status_corrupted", "Corrupted"),
      items: cleanUniqueTitles(brokenMods),
      tone: "danger",
    });
  } else if (brokenMods.length > 0 && isParentFolder) {
    sections.push({
      label: t("status_corrupted", "Corrupted"),
      items: [`${brokenMods.length} ${t("badge_modules_count", "Modules")}`],
      tone: "danger",
    });
  }
  if (missingDeps.length > 0) {
    const depNames = missingDeps.map((d) =>
      formatReadableAlertModTitle(
        cleanSearchName(
          String(typeof d === "string" ? d : d?.name || d?.displayName || d?.id || ""),
          activeGameSchema
        )
      )
    );
    sections.push({
      label: t("badge_missing_dep", "Missing Dependency"),
      items: Array.from(new Set(depNames)).slice(0, 3),
      tone: "danger",
    });
  }
  if (missingPacks.length > 0) {
    sections.push({
      label: t("missing_dlc", "Missing DLC"),
      items: missingPacks.map((p) => mapDlcCode(p)),
      tone: "danger",
    });
  }
  if (isGameVersionMismatch) {
    sections.push({
      label: t("required_version", "Required Game Version"),
      items: [formatVersionRangesLabel(requiredVersions)],
      tone: "warning",
    });
  }
  if (unstableMods.length > 0) {
    sections.push({
      label: t("label_unstable", "Unstable"),
      items: isParentFolder
        ? [`${unstableMods.length} ${t("badge_modules_count", "Modules")}`]
        : cleanUniqueTitles(unstableMods),
      tone: "warning",
    });
  }
  if (swapRivals.length > 0) {
    const swapLabel = exclusiveSlotName
      ? `${t("highlander_exclusive_slot", "Exclusive Slot")} (${exclusiveSlotName})`
      : isBetaSwap
        ? t("beta_swap_title", "Beta Variant Swap")
        : t("flavor_swap", "Flavor Swap");
    sections.push({
      label: swapLabel,
      items: cleanUniqueTitles(swapRivals),
      tone: "accent",
    });
  }
  if (tier3Conflicts.length > 0) {
    sections.push({
      label: t("tier3_conflict", "Severity 3 Collision"),
      items: cleanUniqueTitles(tier3Conflicts),
      tone: "warning",
    });
  }
  const externalAutoEquip = isParentFolder
    ? autoEquipList.filter(
        (it) => typeof it !== "object" || it?.reasonKind !== "folder_member"
      )
    : autoEquipList;
  if (externalAutoEquip.length > 0) {
    sections.push({
      label: t("will_also_equip", "Will Also Equip"),
      items: cleanUniqueTitles(externalAutoEquip),
      tone: "accent",
    });
  }

  const detailLines = sections.map((s) => `${s.label}: ${s.items.join(", ")}`);

  const hasIssueOrSwap =
    fatalConflicts.length > 0 ||
    brokenMods.length > 0 ||
    missingDeps.length > 0 ||
    missingPacks.length > 0 ||
    isGameVersionMismatch ||
    unstableMods.length > 0 ||
    swapRivals.length > 0 ||
    tier3Conflicts.length > 0;

  if (fatalConflicts.length > 0) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_swords", "swords"),
      colorClass: "text-[var(--danger)] hover:text-[var(--danger)]",
      tooltipVariant: "danger",
      headline: t("fatal_conflict", "Severity 4 Collision"),
      detailLines,
      sections,
    };
  }
  if (brokenMods.length > 0) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_pest_control", "pest_control"),
      colorClass: "text-[var(--danger)] hover:text-[var(--danger)]",
      tooltipVariant: "danger",
      headline: t("broken_artifacts", "Corrupted {Mods}"),
      detailLines,
      sections,
    };
  }
  if (missingDeps.length > 0) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_extension_off", "extension_off"),
      colorClass: "text-[var(--danger)] hover:text-[var(--danger)]",
      tooltipVariant: "danger",
      headline: t("missing_artifacts", "Missing {Mods}"),
      detailLines,
      sections,
    };
  }
  if (missingPacks.length > 0) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_redeem", "redeem"),
      colorClass: "text-[var(--danger)] hover:text-[var(--danger)]",
      tooltipVariant: "danger",
      headline: t("missing_dlc", "Missing DLC"),
      detailLines,
      sections,
    };
  }
  if (isGameVersionMismatch) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_update_disabled", "update_disabled"),
      colorClass: "text-[var(--warning)] hover:text-[var(--warning)]",
      tooltipVariant: "warning",
      headline: t("unsupported_version", "Unsupported Game Version"),
      detailLines,
      sections,
    };
  }
  if (unstableMods.length > 0) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_warning", "warning"),
      colorClass: "text-[var(--warning)] hover:text-[var(--warning)]",
      tooltipVariant: "warning",
      headline: t("unstable_mod_alert_title", "Unstable {Mod}"),
      detailLines,
      sections,
    };
  }
  if (swapRivals.length > 0) {
    const icon = exclusiveSlotName
      ? t("icon_workspace_premium", "workspace_premium")
      : isBetaSwap
        ? t("icon_science", "science")
        : t("icon_swap_horiz", "swap_horiz");
    const headline = exclusiveSlotName
      ? `${t("highlander_exclusive_slot", "Exclusive Slot")}: ${exclusiveSlotName}`
      : isBetaSwap
        ? t("beta_swap_title", "Beta Variant Swap")
        : t("flavor_swap", "Flavor Swap");
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon,
      colorClass: "text-[var(--accent)] hover:text-[var(--accent)]",
      tooltipVariant: "accent",
      headline,
      detailLines,
      sections,
    };
  }
  if (tier3Conflicts.length > 0) {
    return {
      isGhostedPreWarning: true,
      requiresPreEquipAlert: true,
      icon: t("icon_tune", "tune"),
      colorClass: "text-[var(--warning)] hover:text-[var(--warning)]",
      tooltipVariant: "warning",
      headline: t("tier3_conflict", "Severity 3 Collision"),
      detailLines,
      sections,
    };
  }
  if (externalAutoEquip.length > 0) {
    return {
      isGhostedPreWarning: hasIssueOrSwap,
      requiresPreEquipAlert: true,
      icon: t("icon_library_add", "library_add"),
      colorClass: "text-[var(--accent)] hover:text-[var(--accent)]",
      tooltipVariant: "accent",
      headline: `${t("linked_equip_cascade_title", "Linked {Mods} Auto-Equip")} (+${
        externalAutoEquip.length
      })`,
      detailLines,
      sections,
    };
  }

  return {
    isGhostedPreWarning: false,
    requiresPreEquipAlert: false,
    icon: t("icon_add", "add"),
    colorClass: "text-[var(--text)] hover:text-[var(--accent)]",
    tooltipVariant: "accent",
    headline: t("equip_in_blueprint", "Equip in {Blueprint}"),
    detailLines: [],
    sections: [],
  };
}

export function getModIsBrokenForVersion(
  mod: any,
  gameVersion?: string
): boolean {
  if (!mod || typeof mod !== "object") return false;
  const st = String(mod.status || "").toLowerCase().replace(/[\[\]]/g, "").trim();
  let broken = st === "broken" || st === "corrupted";
  if (broken && st === "broken" && gameVersion) {
    const vList = parseStringArray(mod.compatible_versions);
    if (vList.length > 0 && gameVersion !== getHighestVersion(vList)) {
      broken = false;
    }
  }
  return broken;
}

export function getModIsUnstable(mod: any): boolean {
  if (!mod || typeof mod !== "object") return false;
  const st = String(mod.status || "").toLowerCase().replace(/[\[\]]/g, "").trim();
  return st === "unstable";
}

export function normalizeBlueprintModPath(raw: unknown, activeGameSchema?: any): string {
  return stripPriorityTierPrefix(String(raw || ""), activeGameSchema)
    .replace(/\\/g, "/")
    .toLowerCase();
}
