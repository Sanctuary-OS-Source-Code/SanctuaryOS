import React, { useState } from "react";
import { HoverTooltip, formatDisplayName, getModIcon, getExtensionRegex, isScriptExtension, cleanSearchName, mapDlcCode, isVersionMatch, formatVersionRangesLabel, parseStringArray, openModDossier } from "../shared";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { UniversalCard } from "../components/universal/UniversalCard";
import { DynamicArtifactPreviewBanner } from "../chameleon-components/ThemeCard";
import { getModBadgePresentation } from "../utils/modSyncAndStatus";
import {
  formatReadableAlertModTitle,
  getModIsBrokenForVersion,
  getModIsUnstable,
  resolveModCardCornerTheme,
} from "../utils/atomicEquipLogic";

const _sharedShortDateFormatter =
  typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function"
    ? new Intl.DateTimeFormat()
    : null;
const _formattedDateStringCache = new Map<string, string>();

function formatCachedShortDate(rawDate: any): string | null {
  if (!rawDate) return null;
  const key = String(rawDate);
  const hit = _formattedDateStringCache.get(key);
  if (hit !== undefined) return hit;
  const ts = Date.parse(key);
  if (Number.isNaN(ts)) return null;
  const formatted = _sharedShortDateFormatter
    ? _sharedShortDateFormatter.format(ts)
    : new Date(ts).toLocaleDateString();
  if (_formattedDateStringCache.size > 4000) {
    _formattedDateStringCache.clear();
  }
  _formattedDateStringCache.set(key, formatted);
  return formatted;
}

interface CachedModCardStaticMeta {
  schemaRef: any;
  reqCount: number;
  rawDLC: string[];
  modVersions: string[];
  flavorWithVersions: Array<{ flavor: any; versions: string[] }>;
  familyVersion: string;
  formattedTitle: string;
}

const _modCardStaticMetaCache = new WeakMap<object, CachedModCardStaticMeta>();

function getVersionsArray(target: any): string[] {
  const v = target?.compatible_versions;
  return typeof v === "string"
    ? v.split(",").map((s: string) => s.trim()).filter(Boolean)
    : Array.isArray(v)
      ? v.map((s: any) => String(s || "").trim()).filter(Boolean)
      : [];
}

function getCachedModCardStaticMeta(mod: any, activeGameSchema: any): CachedModCardStaticMeta {
  if (mod && typeof mod === "object") {
    const existing = _modCardStaticMetaCache.get(mod);
    if (existing && existing.schemaRef === activeGameSchema) {
      return existing;
    }
  }

  const extRegex = getExtensionRegex(activeGameSchema);
  const normalizeReqName = (raw: any) =>
    String(raw || "")
      .replace(/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i, "")
      .split(/[\\/]/)
      .pop()
      ?.replace(extRegex, "")
      .replace(/\.(script|zip|rar|7z|tar|gz)$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\b(script|scripts|module|modules|artifact|pkg|core)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase() || "";

  const extractReqId = (raw: any) =>
    String(raw || "")
      .replace(/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i, "")
      .split("@")[0]
      .trim()
      .toLowerCase();

  const selfIds = new Set<string>();
  const selfNames = new Set<string>();
  const registerSelf = (item: any) => {
    if (!item) return;
    [item.dbId, item.baseFamilyId, item.id, item.hash].forEach((val) => {
      const cid = extractReqId(val);
      if (cid) selfIds.add(cid);
    });
    [item.name, item.displayName].forEach((val) => {
      const cname = normalizeReqName(val);
      if (cname) selfNames.add(cname);
    });
  };

  registerSelf(mod);
  if (Array.isArray(mod?.flavors)) {
    mod.flavors.forEach(registerSelf);
  }

  const rawReqs = [
    ...(Array.isArray(mod?.requirements) ? mod.requirements : []),
    ...(Array.isArray(mod?.flavors)
      ? mod.flavors.flatMap((f: any) =>
          Array.isArray(f?.requirements) ? f.requirements : []
        )
      : []),
  ];

  const uniqueReqs = new Set<string>();
  for (let i = 0; i < rawReqs.length; i++) {
    const r = rawReqs[i];
    if (!r) continue;
    const rId = extractReqId(typeof r === "string" ? r : r.id || r.dbId || r.hash || "");
    const rName = normalizeReqName(
      typeof r === "string" ? r : r.name || r.displayName || r.id || ""
    );
    if (rId && selfIds.has(rId)) continue;
    if (rName && selfNames.has(rName)) continue;
    const dedupKey = rName || rId;
    if (dedupKey) uniqueReqs.add(dedupKey);
  }

  let rawDLC: string[] = parseStringArray(mod?.requiredDLC);
  if (Array.isArray(mod?.flavors)) {
    for (let i = 0; i < mod.flavors.length; i++) {
      const f = mod.flavors[i];
      if (f?.requiredDLC) {
        const fDLC = parseStringArray(f.requiredDLC);
        for (let k = 0; k < fDLC.length; k++) {
          if (!rawDLC.includes(fDLC[k])) rawDLC.push(fDLC[k]);
        }
      }
    }
  }
  rawDLC = rawDLC.filter((p: string) => {
    const code = p.split(" ")[0].toUpperCase().trim();
    return Boolean(code) && code !== "BASE";
  });

  const modVersions = getVersionsArray(mod);
  const flavorWithVersions: Array<{ flavor: any; versions: string[] }> = [];
  if (mod?.isVirtual && Array.isArray(mod.flavors)) {
    for (let i = 0; i < mod.flavors.length; i++) {
      const fl = mod.flavors[i];
      const fv = getVersionsArray(fl);
      if (fv.length > 0) {
        flavorWithVersions.push({ flavor: fl, versions: fv });
      }
    }
  }

  let familyVersion = "Unknown";
  if (mod?.isVirtual) {
    const allFlavorRules = flavorWithVersions.flatMap((entry) => entry.versions).filter(Boolean);
    familyVersion =
      allFlavorRules.length > 0
        ? formatVersionRangesLabel(allFlavorRules)
        : modVersions.length > 0
          ? formatVersionRangesLabel(modVersions)
          : "Unknown";
  } else {
    familyVersion = modVersions.length > 0 ? formatVersionRangesLabel(modVersions) : "Unknown";
  }

  const built: CachedModCardStaticMeta = {
    schemaRef: activeGameSchema,
    reqCount: uniqueReqs.size,
    rawDLC,
    modVersions,
    flavorWithVersions,
    familyVersion,
    formattedTitle: formatDisplayName(mod?.displayName || mod?.name),
  };

  if (mod && typeof mod === "object") {
    _modCardStaticMetaCache.set(mod, built);
  }
  return built;
}

interface ModCardProps {
  mod: any;
  gameVersion?: string;
  isInActiveSet?: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onToggleSet: (e: React.MouseEvent, force?: boolean, keepBoth?: boolean) => void;
  ownedDLC?: string[];
  maskedDLC?: string[];
  casualtyList?: any[];
  swapList?: any[];
  autoEquipList?: any[];
  tier3List?: any[];
  missingDeps?: any[];
  isParent?: boolean;
  isExpanded?: boolean;
  onExpand?: (e?: any) => void;
  isBulkMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (e?: React.MouseEvent) => void;
  onResolveConflict?: any;
  anarchyRules?: any;
  hideIneligible?: boolean;
  isFlavorSwap?: boolean;
  exclusiveSlotName?: string;
  onInspectItem?: any;
  onContextMenu?: (e: React.MouseEvent) => void;
  id?: string;
  compact?: boolean;
  layout?: "standard" | "compact" | "list";
  isGhostPlaceholder?: boolean;
  hideHitBox?: boolean;
  flavorGhostReason?: any;
  isSelfGhosted?: boolean;
  isSelfSwapped?: boolean;
  isSelfBetaSwap?: boolean;
  _callbacksRef?: React.MutableRefObject<any>;
}

const EMPTY_MOD_ARRAY: any[] = [];

function ModCardInner({ mod, gameVersion, isInActiveSet, onSelect: _onSelect, onToggleSet: _onToggleSet, ownedDLC = EMPTY_MOD_ARRAY,
  maskedDLC = EMPTY_MOD_ARRAY, casualtyList = EMPTY_MOD_ARRAY, swapList, autoEquipList = EMPTY_MOD_ARRAY, tier3List = EMPTY_MOD_ARRAY, missingDeps = EMPTY_MOD_ARRAY, isParent = false, isExpanded = false, onExpand: _onExpand = () => { },
  isBulkMode = false, isSelected = false, onToggleSelect: _onToggleSelect, onResolveConflict: _onResolveConflict, anarchyRules = null, hideIneligible = false, isFlavorSwap = false, exclusiveSlotName,
  onInspectItem: _onInspectItem, onContextMenu: _onContextMenu, id, compact = false, layout = "standard", isGhostPlaceholder = false, hideHitBox = false, flavorGhostReason, isSelfGhosted, isSelfSwapped, isSelfBetaSwap, _callbacksRef }: ModCardProps) {
  const onSelect = (e: any) => (_callbacksRef?.current?.onSelect || _onSelect)?.(e);
  const onToggleSet = (e: any, force?: boolean, keepBoth?: boolean) => (_callbacksRef?.current?.onToggleSet || _onToggleSet)?.(e, force, keepBoth);
  const onExpand = (e?: any) => (_callbacksRef?.current?.onExpand || _onExpand)?.(e);
  const onToggleSelect = (e?: React.MouseEvent) => (_callbacksRef?.current?.onToggleSelect || _onToggleSelect)?.(e);
  const onResolveConflict = (e: any, t3: any, m: any, winner?: string) => (_callbacksRef?.current?.onResolveConflict || _onResolveConflict)?.(e, t3, m, winner);
  const inspectModTarget = (target: any) => {
    const customInspector = _callbacksRef?.current?.onInspectItem || _onInspectItem;
    const payload =
      typeof target === "object" && target !== null
        ? target.targetMod || target
        : target;
    if (customInspector) {
      customInspector(payload);
    } else if (payload) {
      openModDossier(payload);
    }
  };
  const onContextMenu = (_callbacksRef?.current?.onContextMenu || _onContextMenu) ? (e: any) => (_callbacksRef?.current?.onContextMenu || _onContextMenu)?.(e) : undefined;
  const activeGameSchema = useStore((state: any) => state.activeGameSchema);
  const { t } = useLexicon();
  const showImages = useStore((state: any) => state.showImages);
  const [confirmMode, setConfirmMode] = useState<'yeet' | 'pre_equip' | null>(null);
  const delayedConfirmMode = confirmMode;
  const [isToggling, setIsToggling] = useState(false);
  const pendingToggleRef = React.useRef(false);
  const toggleTimerRef = React.useRef<any>(null);

  React.useEffect(() => {
    if (toggleTimerRef.current) {
      clearTimeout(toggleTimerRef.current);
      toggleTimerRef.current = null;
    }
    pendingToggleRef.current = false;
    setIsToggling(false);
    setConfirmMode(null);
  }, [isInActiveSet]);

  React.useEffect(() => {
    return () => {
      if (toggleTimerRef.current) {
        clearTimeout(toggleTimerRef.current);
        toggleTimerRef.current = null;
      }
    };
  }, []);

  const triggerToggle = React.useCallback((e: any, force: boolean = false, keepBoth: boolean = false) => {
    if (pendingToggleRef.current) return;
    pendingToggleRef.current = true;
    setIsToggling(true);
    if (toggleTimerRef.current) clearTimeout(toggleTimerRef.current);
    toggleTimerRef.current = setTimeout(() => {
      pendingToggleRef.current = false;
      setIsToggling(false);
      toggleTimerRef.current = null;
    }, 260);
    onToggleSet(e, force, keepBoth);
  }, [onToggleSet]);

  const modIcon = React.useMemo(
    () => getModIcon(mod, activeGameSchema, t),
    [mod, activeGameSchema, t]
  );

  const staticMeta = getCachedModCardStaticMeta(mod, activeGameSchema);
  const { reqCount, rawDLC, modVersions, flavorWithVersions, familyVersion, formattedTitle } =
    staticMeta;

  const missingPacks =
    rawDLC.length > 0
      ? rawDLC.filter((p: string) => {
          const baseCode = p.split(" ")[0].toUpperCase().trim();
          return !ownedDLC.includes(baseCode) || maskedDLC.includes(baseCode);
        })
      : [];

  const hasMissingDeps = missingDeps.length > 0;

  const mismatchedFlavorVersions: string[] =
    gameVersion && flavorWithVersions.length > 0
      ? flavorWithVersions
          .filter((entry) => !isVersionMatch(entry.versions, gameVersion))
          .flatMap((entry) => entry.versions)
      : [];

  const isGameVersionMismatch = Boolean(
    gameVersion &&
      (mod.isVirtual && flavorWithVersions.length > 0
        ? mismatchedFlavorVersions.length > 0
        : modVersions.length > 0 && !isVersionMatch(modVersions, gameVersion))
  );

  const hasLiveGhostIssue = missingPacks.length > 0 || hasMissingDeps || isGameVersionMismatch;
  const isGhosted = isSelfGhosted !== undefined ? (isSelfGhosted && hasLiveGhostIssue) : hasLiveGhostIssue;

  if (hideIneligible && isGhosted) {
    return null;
  }

  const requiredVersions: string[] =
    mismatchedFlavorVersions.length > 0
      ? Array.from(new Set<string>(mismatchedFlavorVersions.map((v: any) => String(v || "")).filter(Boolean)))
      : modVersions.length > 0
        ? modVersions
        : [familyVersion];
  const isBetaSwap = isSelfBetaSwap !== undefined ? isSelfBetaSwap : (!isInActiveSet && (mod.relationshipType === 'beta' || (mod.relationshipType !== 'core' && mod.sub_type?.toLowerCase() === 'beta') || (mod.isVirtual && mod.flavors?.some((f: any) => f.relationshipType === 'beta' || (f.relationshipType !== 'core' && f.sub_type?.toLowerCase() === 'beta')))));
  const isSwappedState = isSelfSwapped !== undefined ? isSelfSwapped : ((isFlavorSwap || isBetaSwap) && !isInActiveSet);

  // Separate Swap Rivals from S4 Fatal Conflicts cleanly (while supporting legacy `casualtyList`-only callers)
  const resolvedSwapRivals: any[] = !isInActiveSet
    ? Array.isArray(swapList)
      ? swapList
      : isSwappedState
        ? casualtyList
        : []
    : [];
  const resolvedFatalConflicts: any[] = !isInActiveSet
    ? Array.isArray(swapList)
      ? casualtyList
      : isSwappedState
        ? []
        : casualtyList.filter(
            (c: any) =>
              !mod.flavors?.some(
                (f: any) =>
                  f.name === (c?.rawName || c?.name || c) ||
                  f.displayName === (c?.name || c)
              )
          )
    : [];
  const resolvedYeetCascade: any[] = isInActiveSet ? casualtyList : [];

  const rawModStatusUpper = String(mod?.status || "").toUpperCase();
  const isEligibleForBlueprintToggle =
    (!isGhostPlaceholder || isExpanded) &&
    !rawModStatusUpper.includes("QUARANTINED") &&
    !rawModStatusUpper.includes("ARCHIVED") &&
    !mod?.isArchived &&
    Boolean(_callbacksRef?.current?.onToggleSet || _onToggleSet);

  const getIsBroken = (m: any) => getModIsBrokenForVersion(m, gameVersion);
  const getIsUnstable = (m: any) => getModIsUnstable(m);

  const isSelfBroken = mod.isVirtual && mod.flavors ? mod.flavors.some(getIsBroken) : getIsBroken(mod);
  const brokenMods = (mod.isVirtual && mod.flavors ? mod.flavors.filter(getIsBroken) : []).concat(getIsBroken(mod) && !(mod.isVirtual && mod.flavors) ? [mod] : []);
  const unstableMods = (mod.isVirtual && mod.flavors ? mod.flavors.filter((f: any) => !getIsBroken(f) && getIsUnstable(f)) : []).concat(!getIsBroken(mod) && getIsUnstable(mod) && !(mod.isVirtual && mod.flavors) ? [mod] : []);

  const cornerTheme = resolveModCardCornerTheme({
    isInActiveSet: Boolean(isInActiveSet),
    isParentFolder: Boolean(isParent || mod?.isVirtual),
    yeetCascadeList: resolvedYeetCascade,
    autoEquipList,
    swapRivals: resolvedSwapRivals,
    isBetaSwap,
    exclusiveSlotName,
    fatalConflicts: resolvedFatalConflicts,
    tier3Conflicts: tier3List,
    missingDeps,
    missingPacks,
    isGameVersionMismatch: Boolean(isGhosted && isGameVersionMismatch),
    requiredVersions,
    brokenMods,
    unstableMods,
    activeGameSchema,
    t,
  });

  const resolveAlertItemTypeLabel = (item: any): string | null => {
    const target =
      typeof item === "object" && item !== null ? item.targetMod || item : null;
    if (target?.isCollection) return t("tab_cc", "Collection");
    const rawExt = String(
      target?.file_extension ||
        target?.name ||
        (typeof item === "object" ? item?.rawName || item?.name : item) ||
        ""
    ).toLowerCase();
    if (!rawExt) return null;
    if (
      isScriptExtension(rawExt, activeGameSchema) ||
      String(target?.type || "").toLowerCase().includes("script")
    ) {
      return t("type_script", "Script");
    }
    if (rawExt.includes(".")) {
      return t("module", "Module");
    }
    return null;
  };

  // Ghosted state acts as the at-a-glance pre-warning for anything with an issue, conflict, or swap if equipped
  const isShadowed = !isInActiveSet && (isGhosted || cornerTheme.isGhostedPreWarning);

  const chipClass =
    "px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0";
  const { syncSource, sourceBadge, statusBadge } = getModBadgePresentation(mod, t, {
    isSelfBroken,
    isVersionMismatch: mod?.ghostReason === "VERSION_MISMATCH",
  });

  const roleType = String(mod.relationshipType || mod._familyRole || "").toLowerCase();
  const roleBadgeLabel = mod.isCollection
    ? t("tab_cc", "Collection")
    : roleType === "core" && compact
      ? t("core_artifact", "Core {Mod}")
      : roleType === "twin"
        ? t("editor_twin", "Twin")
        : roleType === "flavor"
          ? t("studio_badge_flavor", "Flavor")
          : roleType === "beta"
            ? t("badge_beta", "Beta")
            : roleType === "addon"
              ? t("editor_addon", "Addon")
              : null;

  const modulesCount = Array.isArray(mod.flavors) && mod.flavors.length > 1
    ? mod.flavors.length
    : typeof mod.familyCount === "number" && mod.familyCount > 1
      ? mod.familyCount
      : typeof mod._familyChildrenCount === "number" && mod._familyChildrenCount > 0
        ? mod._familyChildrenCount
        : 0;

  const rawFileName = String(mod.file_extension || mod.name || "").toLowerCase();
  const isScript = isScriptExtension(rawFileName, activeGameSchema) || String(mod.type || "").toLowerCase().includes("script");
  const extLabel = isScript
    ? t("type_script", "Script")
    : !mod.isCollection
      ? t("module", "Module")
      : null;

  const getStatusRevisionValue = () => {
    let v = mod.latest_version || mod.version;
    if (!v && mod.isVirtual && mod.flavors) {
      const flavorV = mod.flavors.find((f: any) => f.latest_version || f.version);
      if (flavorV) v = flavorV.latest_version || flavorV.version;
    }
    return v || t("unknown", "Unknown");
  };

  const getStatusGameVersionValue = () =>
    mod.compatible_versions && mod.compatible_versions.length > 0
      ? formatVersionRangesLabel(mod.compatible_versions)
      : t("filter_all", "All");

  const getStatusUpdatedDateValue = () => {
    let dt = mod.updated_at;
    if (!dt && mod.isVirtual && mod.flavors) {
      const dates = mod.flavors
        .map((f: any) => f.updated_at)
        .filter(Boolean)
        .sort()
        .reverse();
      if (dates.length > 0) dt = dates[0];
    }
    return formatCachedShortDate(dt) || t("unknown", "Unknown");
  };

  const sourceBadgeNode = (
    <div className="group/badge relative cursor-help inline-flex pointer-events-auto" onClick={(e) => e.stopPropagation()}>
      <div className={chipClass}>
        <span className={`material-symbols-outlined !text-[12px] ${sourceBadge.iconColorClass}`}>
          {sourceBadge.icon}
        </span>
        <span>{sourceBadge.label}</span>
      </div>
      <HoverTooltip
        align="left"
        vAlign="bottom"
        icon={sourceBadge.icon}
        variant={sourceBadge.tooltipVariant}
        title={sourceBadge.label}
        subtitle={() => {
          const sourceTooltipDesc =
            syncSource === "edge"
              ? t("tooltip_source_edge", "Subscribed to an Ed25519-verifiable Static Edge feed.")
              : syncSource === "nexus"
                ? t("tooltip_source_nexus", "Synced with a verified Tier-0 {Nexus} registry entry.")
                : t("tooltip_source_local", "Managed locally inside your {Vault} with zero cloud transmission.");
          return (
            <>
              <div className="w-full">{sourceTooltipDesc}</div>
              <div className="w-full truncate mt-0.5">{t("revision", "Revision")}: {getStatusRevisionValue()}</div>
            </>
          );
        }}
      />
    </div>
  );

  const statusBadgeNode = statusBadge ? (
    <div className="group/badge relative cursor-help inline-flex pointer-events-auto" onClick={(e) => e.stopPropagation()}>
      <div className={chipClass}>
        <span className={`material-symbols-outlined !text-[12px] ${statusBadge.iconColorClass}`}>
          {statusBadge.icon}
        </span>
        <span>{statusBadge.label}</span>
      </div>
      <HoverTooltip
        align="left"
        vAlign="bottom"
        icon={statusBadge.icon}
        variant={Boolean(mod.status_reason) && statusBadge.tooltipVariant === "default" ? "warning" : statusBadge.tooltipVariant}
        title={statusBadge.label}
        subtitle={() => (
          <>
            <div className="w-full truncate">{t("revision", "Revision")}: {getStatusRevisionValue()}</div>
            <div className="w-full truncate">{t("label_game_version", "Game Version")}: {getStatusGameVersionValue()}</div>
            <div className="w-full truncate">{t("updated_date", "Last Updated")}: {getStatusUpdatedDateValue()}</div>
            {mod.status_reason && (
              <div className="w-full text-[var(--danger)] font-bold mt-0.5">{t("directive_note", "Rule Note")}: {mod.status_reason}</div>
            )}
          </>
        )}
      />
    </div>
  ) : null;

  const isCompactCard = layout === "compact" || compact;
  const isListLayout = layout === "list" && !compact;
  const resolvedUniversalLayout = isListLayout
    ? "horizontal"
    : isCompactCard
      ? "vertical-compact"
      : "vertical";
  const rawImageCandidate = mod.image_url || mod.imageUrl;
  const resolvedImage =
    showImages &&
    rawImageCandidate &&
    String(rawImageCandidate) !== "null" &&
    String(rawImageCandidate).trim() !== ""
      ? String(rawImageCandidate)
      : undefined;

  return (
    <div id={id} className={`relative group/shadow ${isListLayout && !delayedConfirmMode ? "min-h-[88px]" : "min-h-[160px]"} h-full flex flex-col z-10 ${delayedConfirmMode ? "z-[100]" : ""}`} style={{ borderRadius: 'var(--radius)' }}>
      {isGhostPlaceholder && (
        <div className="absolute inset-0 z-50 rounded-[var(--radius)] border border-dashed border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] pointer-events-none" />
      )}
      <div className="relative w-full h-full flex flex-col">

        <div
          className={`w-full h-full transition-opacity duration-200 ${
            confirmMode
              ? 'opacity-0 pointer-events-none'
              : isBulkMode && !isSelected
                ? 'opacity-45 hover:opacity-80'
                : 'opacity-100'
          }`}
        >
          <UniversalCard
            layout={resolvedUniversalLayout}
            isActive={false}
            isDisabled={delayedConfirmMode !== null}
            isGhosted={isShadowed}
            image={resolvedImage}
            icon={!resolvedImage || isListLayout ? modIcon : undefined}
            customIcon={
              !isListLayout && (!showImages || !resolvedImage) ? (
                <DynamicArtifactPreviewBanner
                  data={mod}
                  icon={modIcon}
                  compact={isCompactCard}
                  heightClass="h-full"
                />
              ) : undefined
            }
            renderFallbackIcon={
              !isListLayout && showImages && resolvedImage
                ? () => (
                    <DynamicArtifactPreviewBanner
                      data={mod}
                      icon={modIcon}
                      compact={isCompactCard}
                      heightClass="h-full"
                    />
                  )
                : undefined
            }
            imageOverlay={
              isListLayout ? undefined : (
                <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-30 pointer-events-auto max-w-[calc(100%-3.25rem)]">
                  {sourceBadgeNode}
                  {statusBadgeNode}
                </div>
              )
            }
            title={formattedTitle}
            subtitle={
              <div className="flex items-center gap-1.5 opacity-80 mt-0.5">
                <span>{!mod.author || String(mod.author).trim().toLowerCase() === "unknown" ? t("unknown", "Unknown") : mod.author}</span>
                {reqCount > 0 && (
                  <>
                    <span className="opacity-50">|</span>
                    <span className="theme-text-accent">{reqCount} {t("req_short", "REQ")}</span>
                  </>
                )}
              </div>
            }
            onClick={(e) => {
              if (isBulkMode && (_callbacksRef?.current?.onToggleSelect || _onToggleSelect)) {
                e.preventDefault();
                onToggleSelect(e);
                return;
              }
              onSelect(e);
            }}
            onContextMenu={(e) => {
              if (onContextMenu) {
                e.preventDefault();
                e.stopPropagation();
                onContextMenu(e);
              }
            }}
            draggable={!mod.name?.startsWith('LOCAL_SET_')}
            onDragStart={(e) => {
              if (mod.name?.startsWith('LOCAL_SET_')) return;
              e.dataTransfer.setData('sanctuary/mod-hash', mod.hash);
              e.dataTransfer.effectAllowed = 'copyMove';
              e.currentTarget.style.opacity = '0.5';
            }}
            onDragEnd={(e) => {
              e.currentTarget.style.opacity = '1';
            }}
            onDragOver={(e) => {
              if (mod.name?.startsWith('LOCAL_SET_')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                e.currentTarget.classList.add('shadow-[0_0_50px_rgba(var(--accent-rgb),0.5)]', 'sa-glass-active');
              }
            }}
            onDragLeave={(e) => {
              if (mod.name?.startsWith('LOCAL_SET_')) {
                e.currentTarget.classList.remove('shadow-[0_0_50px_rgba(var(--accent-rgb),0.5)]', 'sa-glass-active');
              }
            }}
            onDrop={(e) => {
              if (mod.name?.startsWith('LOCAL_SET_')) {
                e.preventDefault();
                e.currentTarget.classList.remove('shadow-[0_0_50px_rgba(var(--accent-rgb),0.5)]', 'sa-glass-active');
                const droppedHash = e.dataTransfer.getData('sanctuary/mod-hash');
                if (droppedHash) {
                  const localSts = JSON.parse(localStorage.getItem(`sanctuary_${useStore.getState().activeWorkspaceId}_playsets`) || "[]");
                  const updatedSets = localSts.map((ls: any) => ls.id === mod.dbId ? { ...ls, items: Array.from(new Set([...ls.items, droppedHash])) } : ls);
                  localStorage.setItem(`sanctuary_${useStore.getState().activeWorkspaceId}_playsets`, JSON.stringify(updatedSets));
                  if (window.dispatchEvent) {
                    window.dispatchEvent(new CustomEvent('runRadarSweep'));
                    window.dispatchEvent(new CustomEvent('showSystemAlert', { detail: { message: 'Artifact added to folder', type: 'success' } }));
                  }
                }
              }
            }}
            className={`w-full h-full ${confirmMode ? 'opacity-0 pointer-events-none' : ''} ${isBulkMode && isSelected ? 'sa-glass-active' : ''} ${isExpanded ? 'ring-2 ring-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-lg' : ''}`}
            badges={
              <div className="flex flex-wrap items-center gap-2">
                {isListLayout && sourceBadgeNode}
                {isListLayout && statusBadgeNode}
                {roleBadgeLabel && (
                  <div className={chipClass}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {mod.isCollection
                        ? t("icon_folder_special", "folder_special")
                        : roleType === "core"
                          ? t("icon_account_tree", "account_tree")
                          : t("icon_extension", "extension")}
                    </span>
                    <span>{roleBadgeLabel}</span>
                  </div>
                )}

                {extLabel && (
                  <div className={chipClass}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                      {isScript ? t("icon_terminal", "terminal") : t("icon_deployed_code", "deployed_code")}
                    </span>
                    <span className="text-[var(--subtext)]">{extLabel}</span>
                  </div>
                )}

                {mod.is_early_access && (
                  <div className={chipClass}>
                    <span className="material-symbols-outlined !text-[12px] text-purple-400">
                      {t("icon_science", "science")}
                    </span>
                    <span>{t("badge_early_access", "Early Access")}</span>
                  </div>
                )}

                {mod.is_paid && (
                  <div className={chipClass}>
                    <span className="material-symbols-outlined !text-[12px] text-amber-400">
                      {t("icon_monetization_on", "monetization_on")}
                    </span>
                    <span>{t("badge_paid", "Paid")}</span>
                  </div>
                )}
              </div>
            }
            actions={
              isBulkMode ? (
                <div className="flex items-center gap-1.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSelect(e);
                    }}
                    className={`w-7 h-7 rounded-lg glass-surface border flex items-center justify-center transition-all cursor-pointer pointer-events-auto ${
                      isSelected
                        ? 'sa-glass-active border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--accent)]'
                        : 'border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--subtext)] opacity-35 hover:opacity-75'
                    }`}
                  >
                    <span className="material-symbols-outlined !text-[15px]">
                      {t("icon_check", "check")}
                    </span>
                  </button>
                </div>
              ) : isEligibleForBlueprintToggle ? (
                <div className="flex items-center gap-1.5 pointer-events-auto">
                  <button
                    type="button"
                    disabled={isToggling}
                    aria-label={cornerTheme.headline}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isToggling) return;
                      if (isInActiveSet) {
                        if (resolvedYeetCascade.length > 0) {
                          setConfirmMode("yeet");
                        } else {
                          triggerToggle(e, false, false);
                        }
                      } else {
                        if (cornerTheme.requiresPreEquipAlert) {
                          setConfirmMode("pre_equip");
                        } else {
                          triggerToggle(e, true, false);
                        }
                      }
                    }}
                    className={`group/quicktoggle relative w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] flex items-center justify-center transition-all cursor-pointer pointer-events-auto disabled:opacity-50 ${cornerTheme.colorClass}`}
                  >
                    <span className="material-symbols-outlined !text-[16px] transition-transform duration-200 group-hover/quicktoggle:scale-110">
                      {cornerTheme.icon}
                    </span>
                    <HoverTooltip
                      align="right"
                      vAlign="bottom"
                      variant={cornerTheme.tooltipVariant}
                      icon={cornerTheme.icon}
                      title={cornerTheme.headline}
                      subtitle={
                        cornerTheme.sections.length > 0
                          ? () => (
                              <div className="flex flex-col gap-1.5 min-w-[180px] max-w-[260px] pt-0.5">
                                {cornerTheme.sections.map((sec, sIdx) => {
                                  const toneColor =
                                    sec.tone === "danger"
                                      ? "text-[var(--danger)]"
                                      : sec.tone === "warning"
                                        ? "text-[var(--warning)]"
                                        : "text-[var(--accent)]";
                                  return (
                                    <div
                                      key={sIdx}
                                      className={`flex flex-col gap-0.5 ${
                                        sIdx > 0
                                          ? "pt-1.5 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                                          : ""
                                      }`}
                                    >
                                      <span
                                        className={`text-[9px] font-black uppercase tracking-wider leading-none ${toneColor}`}
                                      >
                                        {sec.label}
                                      </span>
                                      <div className="flex flex-col gap-0.5">
                                        {sec.items.map((entry, eIdx) => (
                                          <span
                                            key={eIdx}
                                            className="text-[11px] font-semibold text-[var(--text)] whitespace-normal break-words leading-snug"
                                          >
                                            {entry}
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )
                          : undefined
                      }
                    />
                  </button>
                </div>
              ) : undefined
            }
            footer={
              isParent && !hideHitBox ? (
                <button
                  type="button"
                  className="group/hitbox relative w-full flex items-center justify-between cursor-pointer pointer-events-auto text-left py-0.5"
                  onClick={(e) => { e.stopPropagation(); onExpand(e); }}
                >
                  <div className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-[var(--text)]">
                    <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                      {t("icon_account_tree", "account_tree")}
                    </span>
                    <span>
                      +{mod.flavors?.length || modulesCount || 0} {t("badge_modules_count", "Modules")}
                    </span>
                  </div>
                  <div className={`flex items-center gap-1 font-black text-[9px] uppercase tracking-widest transition-colors ${isExpanded ? 'text-[var(--accent)]' : 'text-[var(--subtext)] group-hover/hitbox:text-[var(--text)]'}`}>
                    <span>{isExpanded ? t("btn_close", "Close") : t("nav_exploring", "Explore")}</span>
                    <span className={`material-symbols-outlined !text-[15px] transition-transform duration-300 ${isExpanded ? 'rotate-180 text-[var(--accent)]' : ''}`}>
                      {t("icon_expand_more", "expand_more")}
                    </span>
                  </div>
                </button>
              ) : modulesCount > 0 ? (
                <div className="flex items-center justify-between w-full py-0.5">
                  <div className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-[var(--text)]">
                    <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                      {t("icon_account_tree", "account_tree")}
                    </span>
                    <span>
                      +{modulesCount} {t("badge_modules_count", "Modules")}
                    </span>
                  </div>
                </div>
              ) : undefined
            }
          />
        </div>

        {delayedConfirmMode && (
          <div className={`absolute inset-0 z-[100] transition-opacity duration-200 ${confirmMode ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}>
            <UniversalCard
              layout={layout === "compact" || compact ? "vertical-compact" : "vertical"}
              title={<></>}
              image={undefined}
              className={` relative h-full w-full ${confirmMode ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
            >
              <div className="absolute inset-0 z-20 flex flex-col rounded-[inherit] overflow-hidden">

                {/* Header (Matches ModCard & ConflictCard Liquid Glass Header Chips) */}
                <div className="relative z-10 pt-3 pb-2 px-3.5 flex flex-row items-center justify-between gap-2 shrink-0">
                  <div className={chipClass}>
                    <span
                      className={`material-symbols-outlined !text-[12px] ${
                        delayedConfirmMode === "yeet" || cornerTheme.tooltipVariant === "danger"
                          ? "text-[var(--danger)]"
                          : cornerTheme.tooltipVariant === "warning"
                            ? "text-[var(--warning)]"
                            : "text-[var(--accent)]"
                      }`}
                    >
                      {delayedConfirmMode === "yeet"
                        ? t("icon_delete", "delete")
                        : cornerTheme.icon}
                    </span>
                    <span className="truncate">
                      {String(
                        delayedConfirmMode === "yeet"
                          ? t("yeet_cascade", "{Delete} Cascade:")
                          : cornerTheme.headline
                      ).replace(/:$/, "")}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setConfirmMode(null); }}
                    className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_30%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center shrink-0 transition-all cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[15px]">{t("icon_close", "close")}</span>
                  </button>
                </div>

                {/* Scrolling Content — Every {Mod} row is clickable to open ModDossier */}
                <div className="relative z-10 flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3.5 py-1.5 flex flex-col gap-2">
                  {delayedConfirmMode === "yeet" ? (
                    resolvedYeetCascade.map((c: any, i: number) => {
                      const itemTitle = formatReadableAlertModTitle(c);
                      const rk = typeof c === "object" ? String(c.reasonKind || "") : "";
                      const itemTypeLabel = resolveAlertItemTypeLabel(c);
                      const baseOverline =
                        rk === "twin"
                          ? `${t("artifact_removed", "Will {Remove}")} • ${t("editor_twin", "Twin")}`
                          : rk === "addon"
                            ? `${t("artifact_removed", "Will {Remove}")} • ${t("editor_addon", "Addon")}`
                            : rk === "dependent"
                              ? `${t("artifact_removed", "Will {Remove}")} • ${t("protocol_override", "Dependent")}`
                              : t("artifact_removed", "Will {Remove}");
                      const itemOverline = itemTypeLabel
                        ? `${baseOverline} • ${itemTypeLabel}`
                        : baseOverline;
                      const itemIcon =
                        rk === "twin"
                          ? t("icon_account_tree", "account_tree")
                          : t("icon_delete", "delete");
                      return (
                        <div
                          key={i}
                          onClick={(e) => {
                            e.stopPropagation();
                            inspectModTarget(c);
                          }}
                          className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                        >
                          <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined !text-[14px] text-[var(--danger)]">
                              {itemIcon}
                            </span>
                          </div>
                          <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                            <span className="text-[8.5px] font-black uppercase tracking-wider leading-none text-[var(--danger)] truncate">
                              {itemOverline}
                            </span>
                            <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                              {itemTitle}
                            </span>
                          </div>
                          <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                            {t("icon_open_in_new", "open_in_new")}
                          </span>
                          <HoverTooltip
                            onlyWhenTruncated
                            variant="danger"
                            icon={itemIcon}
                            title={itemTitle}
                            subtitle={itemOverline}
                          />
                        </div>
                      );
                    })
                  ) : (
                    <>
                      {/* 1. Fatal S4 Collisions (Swords) */}
                      {resolvedFatalConflicts.map((fc: any, i: number) => {
                        const itemTitle = formatReadableAlertModTitle(fc);
                        const itemTypeLabel = resolveAlertItemTypeLabel(fc);
                        const s4Overline = `${t("fatal_conflict", "Severity 4 Collision")} • ${t("artifact_removed", "Will {Remove}")}${
                          itemTypeLabel ? ` • ${itemTypeLabel}` : ""
                        }`;
                        return (
                          <div
                            key={`s4-${i}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              inspectModTarget(fc);
                            }}
                            className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                          >
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--danger)]">
                                {t("icon_swords", "swords")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black uppercase tracking-wider leading-none text-[var(--danger)] truncate">
                                {s4Overline}
                              </span>
                              <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                                {itemTitle}
                              </span>
                            </div>
                            <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="danger"
                              icon={t("icon_swords", "swords")}
                              title={itemTitle}
                              subtitle={fc?.note || t("fatal_conflict", "Severity 4 Collision")}
                            />
                          </div>
                        );
                      })}

                      {/* 2. Swaps (Flavors, Betas, Highlander Exclusive Slots) */}
                      {resolvedSwapRivals.map((rv: any, i: number) => {
                        const itemTitle = formatReadableAlertModTitle(rv);
                        const itemTypeLabel = resolveAlertItemTypeLabel(rv);
                        const baseOverline = exclusiveSlotName
                          ? `${t("flavor_replaced", "Will Replace")} • ${exclusiveSlotName}`
                          : isBetaSwap
                            ? `${t("flavor_replaced", "Will Replace")} • ${t("badge_beta", "Beta")}`
                            : t("flavor_replaced", "Will Replace");
                        const overline = itemTypeLabel
                          ? `${baseOverline} • ${itemTypeLabel}`
                          : baseOverline;
                        return (
                          <div
                            key={`sw-${i}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              inspectModTarget(rv);
                            }}
                            className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                          >
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                                {exclusiveSlotName
                                  ? t("icon_workspace_premium", "workspace_premium")
                                  : t("icon_swap_horiz", "swap_horiz")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black uppercase tracking-wider leading-none text-[var(--accent)] truncate">
                                {overline}
                              </span>
                              <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                                {itemTitle}
                              </span>
                            </div>
                            <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="accent"
                              icon={t("icon_swap_horiz", "swap_horiz")}
                              title={itemTitle}
                              subtitle={overline}
                            />
                          </div>
                        );
                      })}

                      {/* 3. Auto-Equipped Coupled Twins / Required Core / Dependencies */}
                      {autoEquipList.map((ae: any, i: number) => {
                        const itemTitle = formatReadableAlertModTitle(ae);
                        const rk = typeof ae === "object" ? String(ae.reasonKind || "") : "";
                        const itemTypeLabel = resolveAlertItemTypeLabel(ae);
                        const baseOverline =
                          rk === "twin"
                            ? `${t("will_also_equip", "Will Also Equip")} • ${t("editor_twin", "Twin")}`
                            : rk === "core"
                              ? `${t("will_also_equip", "Will Also Equip")} • ${t("core_artifact", "Core {Mod}")}`
                              : rk === "dependency"
                                ? `${t("will_also_equip", "Will Also Equip")} • ${t("req_short", "Required")}`
                                : t("will_also_equip", "Will Also Equip");
                        const overline = itemTypeLabel
                          ? `${baseOverline} • ${itemTypeLabel}`
                          : baseOverline;
                        return (
                          <div
                            key={`ae-${i}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              inspectModTarget(ae);
                            }}
                            className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                          >
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                                {rk === "twin"
                                  ? t("icon_account_tree", "account_tree")
                                  : t("icon_library_add", "library_add")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black uppercase tracking-wider leading-none text-[var(--accent)] truncate">
                                {overline}
                              </span>
                              <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                                {itemTitle}
                              </span>
                            </div>
                            <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="accent"
                              icon={t("icon_library_add", "library_add")}
                              title={itemTitle}
                              subtitle={overline}
                            />
                          </div>
                        );
                      })}

                      {/* 4. Corrupted / Broken & Unstable Health Warnings */}
                      {brokenMods.map((b: any, i: number) => {
                        const brokenTitle = formatReadableAlertModTitle(b);
                        const itemTypeLabel = resolveAlertItemTypeLabel(b);
                        return (
                          <div
                            key={`brk-${i}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              inspectModTarget(b);
                            }}
                            className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                          >
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--danger)]">
                                {t("icon_pest_control", "pest_control")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black text-[var(--danger)] uppercase tracking-wider leading-none truncate">
                                {itemTypeLabel
                                  ? `${t("status_corrupted", "Corrupted")} • ${itemTypeLabel}`
                                  : t("status_corrupted", "Corrupted")}
                              </span>
                              <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                                {brokenTitle}
                              </span>
                            </div>
                            <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="danger"
                              icon={t("icon_pest_control", "pest_control")}
                              title={brokenTitle}
                              subtitle={b?.status_reason || t("status_corrupted", "Corrupted")}
                            />
                          </div>
                        );
                      })}

                      {unstableMods.map((u: any, i: number) => {
                        const unstableTitle = formatReadableAlertModTitle(u);
                        const itemTypeLabel = resolveAlertItemTypeLabel(u);
                        return (
                          <div
                            key={`unst-${i}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              inspectModTarget(u);
                            }}
                            className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                          >
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                                {t("icon_warning", "warning")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black text-[var(--warning)] uppercase tracking-wider leading-none truncate">
                                {itemTypeLabel
                                  ? `${t("label_unstable", "Unstable")} • ${itemTypeLabel}`
                                  : t("label_unstable", "Unstable")}
                              </span>
                              <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                                {unstableTitle}
                              </span>
                            </div>
                            <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="warning"
                              icon={t("icon_warning", "warning")}
                              title={unstableTitle}
                              subtitle={u?.status_reason || t("label_unstable", "Unstable")}
                            />
                          </div>
                        );
                      })}

                      {/* 5. Missing Dependencies, Game Version Mismatch & Missing DLC */}
                      {hasMissingDeps && missingDeps.map((req: any) => {
                        const reqIdStr = String(typeof req === "string" ? req : (req.id || req.name || ""));
                        const depLabel = formatReadableAlertModTitle(
                          cleanSearchName(reqIdStr, activeGameSchema)
                        );
                        return (
                          <div
                            key={`dep-${reqIdStr}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              inspectModTarget(req);
                            }}
                            className="relative flex items-center gap-2.5 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] py-2.5 px-3 min-h-[50px] rounded-xl transition-colors cursor-pointer group/inspect"
                          >
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--danger)]">
                                {t("icon_extension_off", "extension_off")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black text-[var(--danger)] uppercase tracking-wider leading-none">
                                {t("badge_missing_dep", "Missing Dependency")}
                              </span>
                              <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/inspect:text-[var(--accent)] transition-colors tracking-tight leading-snug line-clamp-2 break-words">
                                {depLabel}
                              </span>
                            </div>
                            <span className="material-symbols-outlined !text-[14px] text-[var(--subtext)] group-hover/inspect:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="danger"
                              icon={t("icon_extension_off", "extension_off")}
                              title={depLabel}
                              subtitle={t("badge_missing_dep", "Missing Dependency")}
                            />
                          </div>
                        );
                      })}

                      {Boolean(isGhosted && isGameVersionMismatch) && (
                        <div className="relative flex items-center gap-2.5 shrink-0 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] py-2 px-3 min-h-[44px] rounded-xl">
                          <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                              {t("icon_update_disabled", "update_disabled")}
                            </span>
                          </div>
                          <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                            <span className="text-[8.5px] font-black text-[var(--warning)] uppercase tracking-wider leading-none">
                              {t("required_version", "Required Game Version")}
                            </span>
                            <span className="text-[11px] font-black text-[var(--text)] tracking-tight leading-tight truncate">
                              {formatVersionRangesLabel(requiredVersions || [])}
                            </span>
                          </div>
                          <HoverTooltip
                            onlyWhenTruncated
                            variant="warning"
                            icon={t("icon_update_disabled", "update_disabled")}
                            title={formatVersionRangesLabel(requiredVersions || [])}
                            subtitle={t("required_version", "Required Game Version")}
                          />
                        </div>
                      )}

                      {missingPacks.length > 0 && missingPacks.map((p: string) => {
                        const dlcName = mapDlcCode(p);
                        return (
                          <div key={`dlc-${p}`} className="relative flex items-center gap-2.5 shrink-0 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] py-2 px-3 min-h-[44px] rounded-xl">
                            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--danger)]">
                                {t("icon_redeem", "redeem")}
                              </span>
                            </div>
                            <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                              <span className="text-[8.5px] font-black text-[var(--danger)] uppercase tracking-wider leading-none">
                                {t("missing_dlc", "Missing DLC")}
                              </span>
                              <span className="text-[11px] font-black text-[var(--text)] tracking-tight leading-tight truncate">
                                {dlcName}
                              </span>
                            </div>
                            <HoverTooltip
                              onlyWhenTruncated
                              variant="danger"
                              icon={t("icon_redeem", "redeem")}
                              title={dlcName}
                              subtitle={t("missing_dlc", "Missing DLC")}
                            />
                          </div>
                        );
                      })}

                      {/* 6. Severity 3 Collisions (Tuner Winner Selection + Inspect) */}
                      {tier3List.length > 0 && (
                        <div className="flex flex-col relative gap-1.5 pt-0.5">
                          <div className="text-[9px] font-black uppercase tracking-wider text-[var(--warning)] px-1 flex items-center gap-1">
                            <span className="material-symbols-outlined !text-[12px]">
                              {t("icon_tune", "tune")}
                            </span>
                            <span>{t("select_winner", "Select Winner")}</span>
                          </div>
                          <div className="relative flex flex-col gap-2">
                            <div className="relative flex items-center justify-start gap-2 shrink-0 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-all py-2 px-2.5 min-h-[44px] rounded-xl w-full">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmMode(null);
                                  setTimeout(() => {
                                    onResolveConflict(e, tier3List, mod, mod.name);
                                  }, 10);
                                }}
                                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group/btn"
                              >
                                <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                                  <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                                    {t("icon_tune", "tune")}
                                  </span>
                                </div>
                                <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                                  <span className="text-[8.5px] font-black text-[var(--warning)] uppercase tracking-wider leading-none">
                                    {t("enemy_a", "{Mod} A")}
                                  </span>
                                  <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/btn:text-[var(--warning)] tracking-tight leading-snug line-clamp-2 break-words">
                                    {formatReadableAlertModTitle(mod)}
                                  </span>
                                </div>
                                <span className="material-symbols-outlined !text-[15px] text-[var(--subtext)] group-hover/btn:text-[var(--warning)] transition-colors shrink-0">
                                  {t("icon_check_circle", "check_circle")}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  inspectModTarget(mod);
                                }}
                                className="w-6 h-6 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_42%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center shrink-0 cursor-pointer relative"
                              >
                                <span className="material-symbols-outlined !text-[13px]">
                                  {t("icon_open_in_new", "open_in_new")}
                                </span>
                                <HoverTooltip title={t("btn_inspect", "Inspect {Mod}")} />
                              </button>
                            </div>

                            {tier3List.map((t3Item: any, t3Idx: number) => {
                              const rivalRaw = t3Item?.rawName || t3Item?.name || t3Item;
                              const rivalTitle = formatReadableAlertModTitle(t3Item);
                              return (
                                <div
                                  key={`t3-${t3Idx}`}
                                  className="relative flex items-center justify-start gap-2 shrink-0 glass-surface bg-[color-mix(in_srgb,var(--text)_4%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] transition-all py-2.5 px-2.5 min-h-[50px] rounded-xl w-full"
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setConfirmMode(null);
                                      setTimeout(() => {
                                        onResolveConflict(e, tier3List, mod, rivalRaw);
                                      }, 10);
                                    }}
                                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group/btn"
                                  >
                                    <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0">
                                      <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                                        {t("icon_tune", "tune")}
                                      </span>
                                    </div>
                                    <div className="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
                                      <span className="text-[8.5px] font-black text-[var(--warning)] uppercase tracking-wider leading-none">
                                        {t("enemy_b", "{Mod} B")}
                                      </span>
                                      <span className="text-[11.5px] font-bold text-[var(--text)] group-hover/btn:text-[var(--warning)] tracking-tight leading-snug line-clamp-2 break-words">
                                        {rivalTitle}
                                      </span>
                                    </div>
                                    <span className="material-symbols-outlined !text-[15px] text-[var(--subtext)] group-hover/btn:text-[var(--warning)] transition-colors shrink-0">
                                      {t("icon_check_circle", "check_circle")}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      inspectModTarget(t3Item);
                                    }}
                                    className="w-6 h-6 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_42%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center shrink-0 cursor-pointer relative"
                                  >
                                    <span className="material-symbols-outlined !text-[13px]">
                                      {t("icon_open_in_new", "open_in_new")}
                                    </span>
                                    <HoverTooltip title={t("btn_inspect", "Inspect {Mod}")} />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Footer Actions */}
                <div className="w-full z-20 px-3.5 pb-3 pt-2 flex flex-row gap-2 shrink-0 isolate">
                  <div className="absolute top-0 left-3.5 right-3.5 h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent pointer-events-none" />
                  {delayedConfirmMode === "yeet" ? (
                    <>
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerToggle(e, true, false);
                          setConfirmMode(null);
                        }}
                        className="flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--danger)] font-black text-[9.5px] uppercase tracking-wider px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words transition-all cursor-pointer disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined !text-[13px] shrink-0">
                          {t("icon_delete", "delete")}
                        </span>
                        <span>{t("btn_purge_confirm", "{Remove} {Mods}")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmMode(null);
                        }}
                        className="flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] hover:text-[var(--success)] font-black text-[9.5px] uppercase tracking-wider transition-all px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[13px] shrink-0 text-[var(--success)]">
                          {t("icon_shield", "shield")}
                        </span>
                        <span>{t("btn_safety", "Back to Safety")}</span>
                      </button>
                    </>
                  ) : resolvedSwapRivals.length > 0 ? (
                    <>
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerToggle(e, true, false);
                          setConfirmMode(null);
                        }}
                        className="flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--accent)] font-black text-[9.5px] uppercase tracking-wider px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words transition-all cursor-pointer disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined !text-[13px] shrink-0">
                          {t("icon_swap_horiz", "swap_horiz")}
                        </span>
                        <span>{t("btn_swap_mods", "Swap {Mods}")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerToggle(e, true, true);
                          setConfirmMode(null);
                        }}
                        className="flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--subtext)] hover:text-[var(--warning)] font-black text-[9.5px] uppercase tracking-wider transition-all px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words cursor-pointer disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined !text-[13px] shrink-0 text-[var(--warning)]">
                          {t("icon_layers", "layers")}
                        </span>
                        <span>{t("btn_keep_both", "Keep Both")}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerToggle(e, true, false);
                          setConfirmMode(null);
                        }}
                        className={`flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] font-black text-[9.5px] uppercase tracking-wider transition-all px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words cursor-pointer disabled:opacity-50 ${
                          cornerTheme.tooltipVariant === "danger"
                            ? "text-[var(--danger)]"
                            : cornerTheme.tooltipVariant === "warning"
                              ? "text-[var(--warning)]"
                              : "text-[var(--accent)]"
                        }`}
                      >
                        <span className="material-symbols-outlined !text-[13px] shrink-0">
                          {cornerTheme.tooltipVariant === "accent"
                            ? t("icon_check_circle", "check_circle")
                            : t("icon_warning", "warning")}
                        </span>
                        <span>
                          {tier3List.length > 0 &&
                          resolvedFatalConflicts.length === 0 &&
                          brokenMods.length === 0 &&
                          !isGhosted
                            ? t("btn_ignore_conflict", "Ignore Conflict")
                            : cornerTheme.tooltipVariant === "accent"
                              ? t("btn_equip", "Equip {Mod}")
                              : t("btn_equip_anyway", "Proceed Anyway")}
                        </span>
                      </button>
                      {mod.isParent && brokenMods.length > 0 && (
                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerToggle(e, false, false);
                            setConfirmMode(null);
                          }}
                          className="flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[var(--text)] font-black text-[9.5px] uppercase tracking-wider transition-all px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words cursor-pointer disabled:opacity-50"
                        >
                          <span>{t("btn_add_not_broken", "Add Not Corrupted")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmMode(null);
                        }}
                        className="flex-1 glass-surface min-w-0 py-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] hover:text-[var(--success)] font-black text-[9.5px] uppercase tracking-wider transition-all px-2.5 min-h-[34px] flex items-center justify-center gap-1.5 leading-tight whitespace-normal text-center break-words cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[13px] shrink-0 text-[var(--success)]">
                          {t("icon_shield", "shield")}
                        </span>
                        <span>{t("btn_safety", "Back to Safety")}</span>
                      </button>
                    </>
                  )}
                </div>

              </div>
            </UniversalCard>
          </div>
        )}
      </div>
    </div>
  );
}

const arePropsEqual = (prev: any, next: any) => {
  return (
    prev.layout === next.layout &&
    prev.mod === next.mod &&
    prev.mod?.hash === next.mod?.hash &&
    prev.mod?.name === next.mod?.name &&
    prev.mod?.displayName === next.mod?.displayName &&
    prev.mod?.status === next.mod?.status &&
    prev.isInActiveSet === next.isInActiveSet &&
    prev.isExpanded === next.isExpanded &&
    prev.compact === next.compact &&
    prev.isGhostPlaceholder === next.isGhostPlaceholder &&
    prev.hideHitBox === next.hideHitBox &&
    prev.isSelected === next.isSelected &&
    (prev.missingDeps || []).length === (next.missingDeps || []).length &&
    prev.hideIneligible === next.hideIneligible &&
    prev.isBulkMode === next.isBulkMode &&
    prev.gameVersion === next.gameVersion &&
    prev.isFlavorSwap === next.isFlavorSwap &&
    prev.exclusiveSlotName === next.exclusiveSlotName &&
    (prev.casualtyList || []).length === (next.casualtyList || []).length &&
    (prev.swapList || []).length === (next.swapList || []).length &&
    (prev.autoEquipList || []).length === (next.autoEquipList || []).length &&
    (prev.tier3List || []).length === (next.tier3List || []).length &&
    prev.isSelfSwapped === next.isSelfSwapped &&
    prev.isSelfBetaSwap === next.isSelfBetaSwap &&
    prev.isSelfGhosted === next.isSelfGhosted &&
    prev.flavorGhostReason === next.flavorGhostReason &&
    Boolean(prev._callbacksRef?.current?.onInspectItem ?? prev.onInspectItem) === Boolean(next._callbacksRef?.current?.onInspectItem ?? next.onInspectItem) &&
    Boolean(prev._callbacksRef?.current?.onContextMenu ?? prev.onContextMenu) === Boolean(next._callbacksRef?.current?.onContextMenu ?? next.onContextMenu) &&
    true
  );
};

const MemoizedModCardInner = React.memo(ModCardInner, arePropsEqual);

export function ModCard(props: ModCardProps) {
  const callbacksRef = React.useRef({
    onSelect: props.onSelect,
    onToggleSet: props.onToggleSet,
    onExpand: props.onExpand,
    onToggleSelect: props.onToggleSelect,
    onResolveConflict: props.onResolveConflict,
    onInspectItem: props.onInspectItem,
    onContextMenu: props.onContextMenu,
  });
  callbacksRef.current = {
    onSelect: props.onSelect,
    onToggleSet: props.onToggleSet,
    onExpand: props.onExpand,
    onToggleSelect: props.onToggleSelect,
    onResolveConflict: props.onResolveConflict,
    onInspectItem: props.onInspectItem,
    onContextMenu: props.onContextMenu,
  };
  return <MemoizedModCardInner {...props} _callbacksRef={callbacksRef} />;
}

