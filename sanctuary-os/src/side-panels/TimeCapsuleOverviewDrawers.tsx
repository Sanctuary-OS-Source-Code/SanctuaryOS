import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  VAULT_CHIP_CLASS,
} from "../shared";
import {
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
} from "../components/universal/UniversalLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { openSanctuaryContextMenu } from "../shared-components/ContextMenu";
import { isDesktop } from "../utils/envUtils";
import { isPlaceholderWorkspaceKey } from "../utils/workspaceConfigMatch";

export interface TimeCapsuleDuplicateItem {
  name: string;
  title: string;
  versionLabel: string;
  formattedDate: string;
  isEngine: boolean;
  isZeroDelta: boolean;
  reason: "zero_delta" | "same_version";
  sizeMb: number;
  logicalSizeMb: number;
  timestampSec: number;
  keptAnchorName?: string;
  keptAnchorTitle?: string;
  keptAnchorDate?: string;
  keptAnchorIsLatest?: boolean;
}

export interface TimeCapsuleDiagnosticsSummary {
  cleanLiveVersion: string;
  normalizedLiveVersion: string;
  latestWorldDate: string;
  latestWorldAgeDays: number | null;
  latestWorldVersion: string;
  latestEngineDate: string;
  latestEngineAgeDays: number | null;
  latestEngineVersion: string;
  liveWorldSealed: boolean;
  liveEngineSealed: boolean;
  sealedEngineVersions: string[];
  previousEngineVersion: string;
  isWorldStale: boolean;
  totalPhysicalMb: number;
  totalLogicalMb: number;
  cowSavedMb: number;
  duplicates: TimeCapsuleDuplicateItem[];
  zeroDeltaDuplicates: TimeCapsuleDuplicateItem[];
  sameVersionDuplicates: TimeCapsuleDuplicateItem[];
  reclaimableDuplicateMb: number;
}

export function normalizeCapsuleVersionKey(raw: unknown): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^v\.?/i, "")
    .replace(/[^0-9a-z.+-]/g, "");
}

export interface DefconBackupEvaluationInput {
  backupList: any[];
  currentDiskVer?: string | null;
  source?:
    | "active_defcon"
    | "missed_defcon"
    | "local_patch"
    | "silent_hotfix"
    | "pending_update"
    | "launch_check";
  backupTarget?: number;
  hasWorldPath: boolean;
  hasEnginePath: boolean;
  worldHasLiveDrift?: boolean | null;
}

export interface DefconBackupEvaluationResult {
  normalizedDiskVer: string;
  cleanDiskVersionLabel: string;
  engineAlreadySealedForBuild: boolean;
  matchingWorldBackupName: string | null;
  worldAlreadyCurrentForBuild: boolean;
  needWorldBackup: boolean;
  needEngineBackup: boolean;
  alreadyFullyProtected: boolean;
  hasPreviousEngineBuild: boolean;
  previousEngineVersionLabel: string;
}

function parseSnapshotQuickMeta(rawEntry: any): {
  name: string;
  isEngine: boolean;
  rawVersion: string;
  normVersion: string;
  timestampSec: number;
} {
  const rawName =
    typeof rawEntry === "string" ? rawEntry : String(rawEntry?.name || "");
  const name = rawName.replace(/^Secured:\s*/i, "").trim();
  const stripped = name
    .replace(/\.tar\.zst$/i, "")
    .replace(/\.tar$/i, "")
    .replace(/\.zst$/i, "");
  const isEngine = name.toLowerCase().includes("engine");

  let rawVersion = "";
  let timestampSec = 0;
  if (stripped.includes("--")) {
    const parts = stripped.split("--");
    rawVersion = String(parts[1] || "").trim();
    const ts = Number(parts[parts.length - 1]);
    if (Number.isFinite(ts) && ts > 0) timestampSec = ts;
  } else {
    const parts = stripped.split("_");
    rawVersion = parts.find((p) => p.includes(".")) || "";
    const ts = Number(parts[parts.length - 1]);
    if (Number.isFinite(ts) && ts > 0) timestampSec = ts;
  }

  return {
    name,
    isEngine,
    rawVersion,
    normVersion: normalizeCapsuleVersionKey(rawVersion),
    timestampSec,
  };
}

export function findMatchingWorldSnapshotForBuild(
  backupList: any[],
  currentDiskVer?: string | null
): string | null {
  const normDisk = normalizeCapsuleVersionKey(currentDiskVer);
  let bestName: string | null = null;
  let bestTs = -1;

  for (const item of backupList || []) {
    const meta = parseSnapshotQuickMeta(item);
    if (!meta.name || meta.isEngine) continue;
    if (normDisk && meta.normVersion !== normDisk) continue;
    if (meta.timestampSec > bestTs) {
      bestTs = meta.timestampSec;
      bestName = meta.name;
    }
  }
  return bestName;
}

export function evaluateDefconBackupPlan(
  input: DefconBackupEvaluationInput
): DefconBackupEvaluationResult {
  const {
    backupList,
    currentDiskVer,
    source = "active_defcon",
    backupTarget = 0,
    hasWorldPath,
    hasEnginePath,
    worldHasLiveDrift,
  } = input;

  const rawDisk = String(currentDiskVer || "").trim();
  const normalizedDiskVer = normalizeCapsuleVersionKey(rawDisk);
  const cleanDiskVersionLabel = rawDisk
    ? `v.${rawDisk.replace(/^v\.?/i, "").trim()}`
    : "";

  let engineAlreadySealedForBuild = false;
  let bestPrevEngineVer = "";
  let bestPrevEngineTs = -1;

  for (const item of backupList || []) {
    const meta = parseSnapshotQuickMeta(item);
    if (!meta.name || !meta.isEngine) continue;
    if (
      source !== "silent_hotfix" &&
      normalizedDiskVer &&
      meta.normVersion === normalizedDiskVer
    ) {
      engineAlreadySealedForBuild = true;
    } else if (meta.normVersion && meta.normVersion !== normalizedDiskVer) {
      if (meta.timestampSec > bestPrevEngineTs) {
        bestPrevEngineTs = meta.timestampSec;
        bestPrevEngineVer = meta.rawVersion
          ? `v.${meta.rawVersion.replace(/^v\.?/i, "").trim()}`
          : "";
      }
    }
  }

  const matchingWorldBackupName = findMatchingWorldSnapshotForBuild(
    backupList,
    currentDiskVer
  );
  const worldAlreadyCurrentForBuild =
    Boolean(matchingWorldBackupName) && worldHasLiveDrift === false;

  const target = Number(backupTarget ?? 0);
  const wantsWorld =
    target === 1
      ? hasWorldPath
      : target === 2
        ? !hasEnginePath && hasWorldPath
        : hasWorldPath;
  const wantsEngine =
    target === 2
      ? hasEnginePath
      : target === 1
        ? !hasWorldPath && hasEnginePath
        : hasEnginePath;

  const needEngineBackup = wantsEngine && !engineAlreadySealedForBuild;
  const needWorldBackup = wantsWorld && !worldAlreadyCurrentForBuild;
  const alreadyFullyProtected = !needEngineBackup && !needWorldBackup;

  return {
    normalizedDiskVer,
    cleanDiskVersionLabel,
    engineAlreadySealedForBuild,
    matchingWorldBackupName,
    worldAlreadyCurrentForBuild,
    needWorldBackup,
    needEngineBackup,
    alreadyFullyProtected,
    hasPreviousEngineBuild: Boolean(bestPrevEngineVer),
    previousEngineVersionLabel: bestPrevEngineVer,
  };
}

export function analyzeTimeCapsuleBackups(params: {
  worldBackups: any[];
  engineBackups: any[];
  oldestWorldName: string | null;
  oldestEngineName: string | null;
  selectedVersion?: string | null;
  getBackupSignature?: (name: string) => any;
  getBackupTimestamp: (backup: any) => number;
  formatDate: (tsSec: number) => string;
  nowMs?: number;
  staleThresholdDays?: number;
}): TimeCapsuleDiagnosticsSummary {
  const {
    worldBackups,
    engineBackups,
    oldestWorldName,
    oldestEngineName,
    selectedVersion,
    getBackupSignature,
    getBackupTimestamp,
    formatDate,
    nowMs = Date.now(),
    staleThresholdDays = 14,
  } = params;

  const rawLive = String(selectedVersion || "").trim();
  const normalizedLiveVersion = normalizeCapsuleVersionKey(rawLive);
  const cleanLiveVersion = rawLive
    ? `v.${rawLive.replace(/^v\.?/i, "").trim()}`
    : "";

  let totalPhysicalMb = 0;
  let totalLogicalMb = 0;

  const worldVersions = new Set<string>();
  const engineVersions = new Set<string>();
  const orderedEngineVersionLabels: string[] = [];
  const duplicates: TimeCapsuleDuplicateItem[] = [];

  const scanLane = (
    list: any[],
    isEngine: boolean,
    oldestName: string | null,
    versionSet: Set<string>
  ) => {
    const seenVersionCounts = new Map<string, number>();
    const keptAnchorByVersion = new Map<
      string,
      { name: string; title: string; date: string; isLatest: boolean }
    >();
    let latestLaneAnchor: {
      name: string;
      title: string;
      date: string;
      isLatest: boolean;
    } | null = null;

    list.forEach((backup: any, idx: number) => {
      const name = typeof backup === "string" ? backup : backup?.name || "";
      if (!name) return;
      const sizeMb = typeof backup === "string" ? 0 : Number(backup?.size_mb || 0);
      const logicalSizeMb =
        typeof backup === "string"
          ? 0
          : typeof backup?.logical_size_mb === "number" && backup.logical_size_mb > 0
            ? Number(backup.logical_size_mb)
            : sizeMb;

      totalPhysicalMb += Math.max(0, sizeMb);
      totalLogicalMb += Math.max(sizeMb, logicalSizeMb);

      const sig = getBackupSignature ? getBackupSignature(name) : null;
      const versionLabel = String(
        sig?.version || name.replace(/\.tar\.zst$/i, "").replace(/\.zst$/i, "")
      ).trim();
      const normVer = normalizeCapsuleVersionKey(versionLabel);
      if (normVer) {
        if (isEngine && !versionSet.has(normVer)) {
          orderedEngineVersionLabels.push(versionLabel);
        }
        versionSet.add(normVer);
      }

      const rawAlias = String(sig?.alias || "")
        .replace(/^Secured:\s*/i, "")
        .trim();
      const isDefaultAlias =
        !rawAlias ||
        rawAlias.toLowerCase() === "world state" ||
        rawAlias.toLowerCase() === "engine core";
      const title = isDefaultAlias ? versionLabel : rawAlias;
      const tsSec = getBackupTimestamp(backup);
      const formattedDate = tsSec > 0 ? formatDate(tsSec) : "";

      const isLatestInLane = idx === 0;
      const isBaseline = Boolean(oldestName && name === oldestName);
      const isZeroDelta = !isBaseline && sizeMb <= 0.00005;

      if (isLatestInLane) {
        latestLaneAnchor = {
          name,
          title,
          date: formattedDate,
          isLatest: true,
        };
      }

      const prevCountForVer = normVer ? seenVersionCounts.get(normVer) || 0 : 0;
      if (normVer) {
        seenVersionCounts.set(normVer, prevCountForVer + 1);
        if (!keptAnchorByVersion.has(normVer)) {
          keptAnchorByVersion.set(normVer, {
            name,
            title,
            date: formattedDate,
            isLatest: isLatestInLane,
          });
        }
      }

      const anchor =
        (normVer ? keptAnchorByVersion.get(normVer) : undefined) ||
        latestLaneAnchor ||
        undefined;

      // Never mark the #0 latest snapshot or the CoW baseline anchor as a prunable duplicate
      if (!isLatestInLane && !isBaseline) {
        if (isZeroDelta) {
          duplicates.push({
            name,
            title,
            versionLabel,
            formattedDate,
            isEngine,
            isZeroDelta: true,
            reason: "zero_delta",
            sizeMb,
            logicalSizeMb,
            timestampSec: tsSec,
            keptAnchorName: anchor?.name,
            keptAnchorTitle: anchor?.title,
            keptAnchorDate: anchor?.date,
            keptAnchorIsLatest: anchor?.isLatest,
          });
        } else if (normVer && prevCountForVer >= 1) {
          duplicates.push({
            name,
            title,
            versionLabel,
            formattedDate,
            isEngine,
            isZeroDelta: false,
            reason: "same_version",
            sizeMb,
            logicalSizeMb,
            timestampSec: tsSec,
            keptAnchorName: anchor?.name,
            keptAnchorTitle: anchor?.title,
            keptAnchorDate: anchor?.date,
            keptAnchorIsLatest: anchor?.isLatest,
          });
        }
      }
    });
  };

  scanLane(worldBackups, false, oldestWorldName, worldVersions);
  scanLane(engineBackups, true, oldestEngineName, engineVersions);

  const extractLatestMeta = (list: any[]) => {
    if (!list.length) {
      return { date: "", ageDays: null as number | null, version: "" };
    }
    const top = list[0];
    const name = typeof top === "string" ? top : top?.name || "";
    const sig = getBackupSignature ? getBackupSignature(name) : null;
    const tsSec = getBackupTimestamp(top);
    const date = tsSec > 0 ? formatDate(tsSec) : "";
    const ageDays =
      tsSec > 0
        ? Math.max(0, Math.floor((nowMs - tsSec * 1000) / (1000 * 60 * 60 * 24)))
        : null;
    const version = String(sig?.version || "").trim();
    return { date, ageDays, version };
  };

  const latestWorld = extractLatestMeta(worldBackups);
  const latestEngine = extractLatestMeta(engineBackups);

  const liveWorldSealed = normalizedLiveVersion
    ? worldVersions.has(normalizedLiveVersion)
    : worldBackups.length > 0;
  const liveEngineSealed = normalizedLiveVersion
    ? engineVersions.has(normalizedLiveVersion)
    : engineBackups.length > 0;
  const previousEngineVersion =
    orderedEngineVersionLabels.find(
      (lbl) => normalizeCapsuleVersionKey(lbl) !== normalizedLiveVersion
    ) || "";

  const isWorldStale =
    worldBackups.length > 0 &&
    latestWorld.ageDays !== null &&
    latestWorld.ageDays >= staleThresholdDays;

  const cowSavedMb = Math.max(0, totalLogicalMb - totalPhysicalMb);
  const zeroDeltaDuplicates = duplicates.filter((d) => d.reason === "zero_delta");
  const sameVersionDuplicates = duplicates.filter((d) => d.reason === "same_version");
  const reclaimableDuplicateMb = duplicates.reduce(
    (sum, d) => sum + Math.max(0, d.sizeMb),
    0
  );

  return {
    cleanLiveVersion,
    normalizedLiveVersion,
    latestWorldDate: latestWorld.date,
    latestWorldAgeDays: latestWorld.ageDays,
    latestWorldVersion: latestWorld.version,
    latestEngineDate: latestEngine.date,
    latestEngineAgeDays: latestEngine.ageDays,
    latestEngineVersion: latestEngine.version,
    liveWorldSealed,
    liveEngineSealed,
    sealedEngineVersions: orderedEngineVersionLabels,
    previousEngineVersion,
    isWorldStale,
    totalPhysicalMb,
    totalLogicalMb,
    cowSavedMb,
    duplicates,
    zeroDeltaDuplicates,
    sameVersionDuplicates,
    reclaimableDuplicateMb,
  };
}

export function TimeCapsuleDuplicatesSidePanel({
  isOpen,
  onClose,
  diagnostics,
  formatSizeMb,
  onInspectSnapshot,
  onDeleteSnapshot,
}: {
  isOpen: boolean;
  onClose: () => void;
  diagnostics: TimeCapsuleDiagnosticsSummary;
  formatSizeMb: (mb: number) => string;
  onInspectSnapshot: (name: string) => void;
  onDeleteSnapshot: (name: string) => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const [confirmPruneMode, setConfirmPruneMode] = useState<"zero" | "all" | null>(null);
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
  const [confirmGroupPrune, setConfirmGroupPrune] = useState(false);

  const handleBatchPrune = (mode: "zero" | "all") => {
    const targets =
      mode === "zero" ? diagnostics.zeroDeltaDuplicates : diagnostics.duplicates;
    if (!targets.length) return;
    targets.forEach((item) => {
      onDeleteSnapshot(item.name);
    });
    setConfirmPruneMode(null);
    pushStatus(
      t(
        "tc_pruned_zero_delta_toast",
        "Pruned {0} redundant snapshots while preserving latest & baseline anchors."
      ).replace("{0}", String(targets.length)),
      "success"
    );
  };

  // Group redundant items by lane + build anchor: ONE card per group, opening a secondary card drawer
  const groupedByAnchor = (() => {
    const map = new Map<
      string,
      {
        key: string;
        isEngine: boolean;
        versionLabel: string;
        anchorName?: string;
        anchorTitle: string;
        anchorDate: string;
        anchorIsLatest: boolean;
        items: TimeCapsuleDuplicateItem[];
      }
    >();
    diagnostics.duplicates.forEach((item) => {
      const groupKey = `${item.isEngine ? "eng" : "wld"}::${
        item.keptAnchorName || normalizeCapsuleVersionKey(item.versionLabel) || item.versionLabel
      }`;
      let group = map.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          isEngine: item.isEngine,
          versionLabel: item.versionLabel,
          anchorName: item.keptAnchorName,
          anchorTitle: item.keptAnchorTitle || item.versionLabel,
          anchorDate: item.keptAnchorDate || "",
          anchorIsLatest: Boolean(item.keptAnchorIsLatest),
          items: [],
        };
        map.set(groupKey, group);
      }
      group.items.push(item);
    });
    return Array.from(map.values());
  })();

  const activeGroup = activeGroupKey
    ? groupedByAnchor.find((g) => g.key === activeGroupKey) || null
    : null;

  const handlePruneGroup = (items: TimeCapsuleDuplicateItem[]) => {
    if (!items.length) return;
    items.forEach((item) => {
      onDeleteSnapshot(item.name);
    });
    setConfirmGroupPrune(false);
    setActiveGroupKey(null);
    pushStatus(
      t(
        "tc_pruned_zero_delta_toast",
        "Pruned {0} redundant snapshots while preserving latest & baseline anchors."
      ).replace("{0}", String(items.length)),
      "success"
    );
  };

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={() => {
          setConfirmPruneMode(null);
          setConfirmGroupPrune(false);
          setActiveGroupKey(null);
          onClose();
        }}
        widthClass="w-[94vw] md:w-[760px] lg:w-[820px]"
        title={t("tc_dup_auditor_title", "Duplicate & Redundant Snapshots")}
        subtitle={t(
          "tc_dup_auditor_sub",
          "Zero-Delta Copy-on-Write Clones & Older Same-Build Revisions"
        )}
        icon={t("icon_file_copy", "file_copy")}
        headerActions={
          diagnostics.duplicates.length > 0 ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_cleaning_services", "cleaning_services")}
                variant="warning"
                tooltip={t("tc_btn_prune_all_redundant", "Prune All Redundant Snapshots")}
                onClick={() =>
                  setConfirmPruneMode((prev) => (prev === "all" ? null : "all"))
                }
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-5 w-full pb-10">
          <SidePanelHeroCard
            icon={t("icon_hard_drive", "hard_drive")}
            overline={t("term_backups", "{Backups}")}
            title={t("tc_dup_hero_title", "Timeline Cleanup & Protected Anchors")}
            subtitle={t(
              "tc_dup_hero_groups_sub",
              "Select a build group card below to inspect all redundant snapshots for that version while keeping its newest protected anchor intact."
            )}
            badge={`${diagnostics.duplicates.length} ${t("tc_dup_found_badge", "Redundant")}`}
            badgeIcon={t("icon_file_copy", "file_copy")}
            variant={diagnostics.duplicates.length > 0 ? "warning" : "success"}
          />

          <UniversalGroup
            title={t("tc_dup_telemetry_heading", "Deduplication Footprint")}
            icon={t("icon_monitoring", "monitoring")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <StatBox
                label={t("tc_metric_cow_saved", "CoW Space Saved")}
                value={formatSizeMb(diagnostics.cowSavedMb)}
                icon={t("icon_link", "link")}
                iconColorClass="text-[var(--success)]"
              />
              <StatBox
                label={t("tc_dup_reclaimable_label", "Reclaimable Space")}
                value={formatSizeMb(diagnostics.reclaimableDuplicateMb)}
                icon={t("icon_cleaning_services", "cleaning_services")}
                iconColorClass={
                  diagnostics.reclaimableDuplicateMb > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--subtext)]"
                }
              />
              <StatBox
                label={t("tc_dup_zero_delta_short", "Identical Clones")}
                value={String(diagnostics.zeroDeltaDuplicates.length)}
                icon={t("icon_content_copy", "content_copy")}
                iconColorClass={
                  diagnostics.zeroDeltaDuplicates.length > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
              />
              <StatBox
                label={t("tc_dup_same_ver_short", "Older Build Revisions")}
                value={String(diagnostics.sameVersionDuplicates.length)}
                icon={t("icon_history", "history")}
                iconColorClass={
                  diagnostics.sameVersionDuplicates.length > 0
                    ? "text-[var(--accent)]"
                    : "text-[var(--success)]"
                }
              />
            </div>

            {diagnostics.duplicates.length > 0 && (
              <div className="pt-1 flex flex-col gap-2 w-full">
                {confirmPruneMode === null ? (
                  <div
                    className={`grid gap-2.5 w-full ${
                      diagnostics.zeroDeltaDuplicates.length > 0 &&
                      diagnostics.sameVersionDuplicates.length > 0
                        ? "grid-cols-1 sm:grid-cols-2"
                        : "grid-cols-1"
                    }`}
                  >
                    {diagnostics.zeroDeltaDuplicates.length > 0 && (
                      <ActionButton
                        variant="glass"
                        className="w-full [&_span.material-symbols-outlined]:!text-[var(--warning)]"
                        icon={t("icon_content_copy", "content_copy")}
                        label={`${t("tc_btn_prune_zero_delta_short", "Prune 0 B Clones")} (${diagnostics.zeroDeltaDuplicates.length})`}
                        onClick={() => setConfirmPruneMode("zero")}
                      />
                    )}
                    {diagnostics.sameVersionDuplicates.length > 0 && (
                      <ActionButton
                        variant="glass"
                        className="w-full [&_span.material-symbols-outlined]:!text-[var(--danger)]"
                        icon={t("icon_cleaning_services", "cleaning_services")}
                        label={`${t("tc_btn_prune_all_short", "Prune All Redundant")} (${diagnostics.duplicates.length})`}
                        onClick={() => setConfirmPruneMode("all")}
                      />
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 w-full">
                    <ActionButton
                      variant="danger"
                      className="w-full"
                      icon={t("icon_check", "check")}
                      label={
                        confirmPruneMode === "zero"
                          ? `${t("confirm", "Confirm")} (${diagnostics.zeroDeltaDuplicates.length})`
                          : `${t("confirm", "Confirm")} (${diagnostics.duplicates.length})`
                      }
                      onClick={() => handleBatchPrune(confirmPruneMode)}
                    />
                    <ActionButton
                      variant="glass"
                      className="w-full"
                      icon={t("icon_close", "close")}
                      label={t("cancel", "Cancel")}
                      onClick={() => setConfirmPruneMode(null)}
                    />
                  </div>
                )}
              </div>
            )}
          </UniversalGroup>

          <UniversalGroup
            title={t("tc_dup_groups_heading", "Build Groups with Redundant Snapshots")}
            icon={t("icon_inventory_2", "inventory_2")}
            count={groupedByAnchor.length}
          >
            {groupedByAnchor.length === 0 ? (
              <EmptyState
                icon={t("icon_verified", "verified")}
                title={t("tc_dup_empty_title", "Zero Redundant Snapshots")}
                subtitle={t(
                  "tc_dup_empty_sub",
                  "Every snapshot in your timeline represents a distinct build anchor or unique save progression."
                )}
                className="py-10"
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                {groupedByAnchor.map((group) => {
                  const categoryLabel = group.isEngine
                    ? t("engine_full", "Engine Core")
                    : t("world_state", "World State");
                  const laneIcon = group.isEngine
                    ? t("icon_settings", "settings")
                    : t("icon_public", "public");
                  const groupReclaimableMb = group.items.reduce(
                    (sum, item) => sum + Math.max(0, item.sizeMb),
                    0
                  );
                  const zeroCount = group.items.filter((i) => i.isZeroDelta).length;
                  const revCount = group.items.length - zeroCount;

                  return (
                    <UniversalCard
                      key={group.key}
                      layout="vertical-compact"
                      title={group.anchorTitle}
                      subtitle={
                        group.anchorDate
                          ? `${categoryLabel} • ${t("tc_dup_kept_prefix", "Kept")}: ${group.anchorDate}`
                          : categoryLabel
                      }
                      icon={laneIcon}
                      statusColor={group.isEngine ? "danger" : "accent"}
                      onClick={() => {
                        setConfirmGroupPrune(false);
                        setActiveGroupKey(group.key);
                      }}
                      onContextMenu={(e) => {
                        openSanctuaryContextMenu(e, [
                          {
                            label: t("tc_dup_open_group", "View Duplicates"),
                            icon: t("icon_layers", "layers"),
                            onClick: () => {
                              setConfirmGroupPrune(false);
                              setActiveGroupKey(group.key);
                            },
                          },
                          ...(group.anchorName
                            ? [
                                {
                                  label: t("tc_dup_inspect_anchor", "Inspect Kept Anchor"),
                                  icon: t("icon_verified_user", "verified_user"),
                                  onClick: () => onInspectSnapshot(group.anchorName!),
                                },
                              ]
                            : []),
                          {
                            label: `${t("tc_dup_prune_group_btn", "Prune Group")} (${group.items.length})`,
                            icon: t("icon_delete", "delete"),
                            variant: "danger" as const,
                            dividerBefore: true,
                            onClick: () => handlePruneGroup(group.items),
                          },
                        ]);
                      }}
                      imageOverlay={
                        <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 pointer-events-none">
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                              {t("icon_verified_user", "verified_user")}
                            </span>
                            <span className="text-[var(--success)]">
                              {group.anchorIsLatest
                                ? t("tc_dup_kept_latest_badge", "Kept (Latest)")
                                : t("tc_dup_kept_anchor_badge", "Kept (Newer)")}
                            </span>
                          </span>
                        </div>
                      }
                      badges={
                        <>
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                              {t("icon_file_copy", "file_copy")}
                            </span>
                            <span className="text-[var(--warning)]">
                              {group.items.length} {t("tc_dup_found_badge", "Redundant")}
                            </span>
                          </span>
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_cleaning_services", "cleaning_services")}
                            </span>
                            <span>
                              {groupReclaimableMb > 0.00005
                                ? formatSizeMb(groupReclaimableMb)
                                : t("tc_dup_zero_delta_chip", "0 B Clones")}
                            </span>
                          </span>
                        </>
                      }
                      footer={
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="text-[11px] font-semibold text-[var(--subtext)] truncate">
                            {zeroCount > 0 && revCount > 0
                              ? `${zeroCount} ${t("tc_dup_clones_short", "Clones")} • ${revCount} ${t("tc_dup_revs_short", "Revisions")}`
                              : zeroCount > 0
                                ? `${zeroCount} ${t("tc_dup_zero_delta_short", "Identical Clones")}`
                                : `${revCount} ${t("tc_dup_same_ver_short", "Older Build Revisions")}`}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--subtext)] group-hover/card:text-[var(--accent)] transition-colors shrink-0 ml-auto">
                            <span>{t("tc_dup_open_group", "View Duplicates")}</span>
                            <span className="material-symbols-outlined !text-[14px]">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </span>
                        </div>
                      }
                    />
                  );
                })}
              </div>
            )}
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* Secondary Stacked SidePanel: Lists all actual duplicate cards inside the selected Build Group */}
      <SidePanel
        isOpen={Boolean(isOpen && activeGroup)}
        onClose={() => {
          setConfirmGroupPrune(false);
          setActiveGroupKey(null);
        }}
        widthClass="w-[94vw] md:w-[760px] lg:w-[820px]"
        title={activeGroup?.anchorTitle || t("tc_dup_auditor_title", "Duplicate & Redundant Snapshots")}
        subtitle={
          activeGroup
            ? `${
                activeGroup.isEngine
                  ? t("engine_full", "Engine Core")
                  : t("world_state", "World State")
              } • ${activeGroup.items.length} ${t("tc_dup_found_badge", "Redundant")}`
            : undefined
        }
        icon={
          activeGroup?.isEngine
            ? t("icon_settings", "settings")
            : t("icon_public", "public")
        }
        headerActions={
          activeGroup && activeGroup.items.length > 0 ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_cleaning_services", "cleaning_services")}
                variant="warning"
                tooltip={`${t("tc_dup_prune_group_btn", "Prune Group")} (${activeGroup.items.length})`}
                onClick={() => setConfirmGroupPrune((prev) => !prev)}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        {activeGroup && (
          <div className="flex flex-col gap-5 w-full pb-10">
            <SidePanelHeroCard
              icon={t("icon_verified_user", "verified_user")}
              overline={t("tc_dup_protected_anchor_overline", "Protected Anchor (Kept)")}
              title={activeGroup.anchorTitle}
              subtitle={
                activeGroup.anchorDate
                  ? t(
                      "tc_dup_protected_anchor_sub",
                      "Sanctuary keeps this {0} snapshot from {1} protected. All cards below are older redundant copies of this exact build."
                    )
                      .replace(
                        "{0}",
                        activeGroup.isEngine
                          ? t("engine_full", "Engine Core")
                          : t("world_state", "World State")
                      )
                      .replace("{1}", activeGroup.anchorDate)
                  : t(
                      "tc_dup_protected_anchor_nodate_sub",
                      "Sanctuary keeps the newest anchor snapshot for this build protected while allowing you to prune older redundant copies below."
                    )
              }
              badge={
                activeGroup.anchorIsLatest
                  ? t("tc_dup_kept_latest_badge", "Kept (Latest)")
                  : t("tc_dup_kept_anchor_badge", "Kept (Newer)")
              }
              badgeIcon={t("icon_verified_user", "verified_user")}
              variant="success"
            />

            <div className="flex flex-col gap-2 w-full">
              {!confirmGroupPrune ? (
                <div
                  className={`grid gap-2.5 w-full ${
                    activeGroup.anchorName ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
                  }`}
                >
                  {activeGroup.anchorName && (
                    <ActionButton
                      variant="glass"
                      className="w-full"
                      icon={t("icon_verified_user", "verified_user")}
                      label={t("tc_dup_inspect_anchor", "Inspect Kept Anchor")}
                      onClick={() => onInspectSnapshot(activeGroup.anchorName!)}
                    />
                  )}
                  <ActionButton
                    variant="glass"
                    className="w-full [&_span.material-symbols-outlined]:!text-[var(--warning)]"
                    icon={t("icon_cleaning_services", "cleaning_services")}
                    label={`${t("tc_dup_prune_group_btn", "Prune Group")} (${activeGroup.items.length})`}
                    onClick={() => setConfirmGroupPrune(true)}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 w-full">
                  <ActionButton
                    variant="danger"
                    className="w-full"
                    icon={t("icon_check", "check")}
                    label={`${t("confirm", "Confirm")} (${activeGroup.items.length})`}
                    onClick={() => handlePruneGroup(activeGroup.items)}
                  />
                  <ActionButton
                    variant="glass"
                    className="w-full"
                    icon={t("icon_close", "close")}
                    label={t("cancel", "Cancel")}
                    onClick={() => setConfirmGroupPrune(false)}
                  />
                </div>
              )}
            </div>

            <UniversalGroup
              title={t("tc_dup_group_cards_heading", "Redundant Snapshots in Group")}
              icon={t("icon_file_copy", "file_copy")}
              count={activeGroup.items.length}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                {activeGroup.items.map((item) => {
                  const categoryLabel = item.isEngine
                    ? t("engine_full", "Engine Core")
                    : t("world_state", "World State");

                  return (
                    <UniversalCard
                      key={item.name}
                      layout="vertical-compact"
                      title={item.title}
                      subtitle={
                        item.formattedDate
                          ? `${categoryLabel} • ${item.formattedDate}`
                          : categoryLabel
                      }
                      icon={
                        item.isZeroDelta
                          ? t("icon_content_copy", "content_copy")
                          : t("icon_history", "history")
                      }
                      statusColor={item.isZeroDelta ? "warning" : "accent"}
                      onClick={() => onInspectSnapshot(item.name)}
                      onContextMenu={(e) => {
                        openSanctuaryContextMenu(e, [
                          {
                            label: t("inspect", "Inspect"),
                            icon: t("icon_visibility", "visibility"),
                            onClick: () => onInspectSnapshot(item.name),
                          },
                          {
                            label: t("btn_delete", "{Delete}"),
                            icon: t("icon_delete", "delete"),
                            variant: "danger",
                            dividerBefore: true,
                            onClick: () => onDeleteSnapshot(item.name),
                          },
                        ]);
                      }}
                      imageOverlay={
                        <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 pointer-events-none">
                          <span className={VAULT_CHIP_CLASS}>
                            <span
                              className={`material-symbols-outlined !text-[12px] ${
                                item.isZeroDelta
                                  ? "text-[var(--warning)]"
                                  : "text-[var(--accent)]"
                              }`}
                            >
                              {item.isZeroDelta
                                ? t("icon_content_copy", "content_copy")
                                : t("icon_history", "history")}
                            </span>
                            <span
                              className={
                                item.isZeroDelta
                                  ? "text-[var(--warning)]"
                                  : "text-[var(--accent)]"
                              }
                            >
                              {item.isZeroDelta
                                ? t("tc_dup_reason_zero_delta", "0 B Identical Clone")
                                : t("tc_dup_reason_same_build", "Older Revision")}
                            </span>
                          </span>
                        </div>
                      }
                      badges={
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_hard_drive", "hard_drive")}
                          </span>
                          <span>
                            {`${t("tc_badge_delta", "Delta")}: ${formatSizeMb(item.sizeMb)}`}
                          </span>
                        </span>
                      }
                      footer={
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="text-[11px] font-semibold text-[var(--subtext)] truncate">
                            {item.formattedDate || categoryLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--subtext)] group-hover/card:text-[var(--accent)] transition-colors shrink-0 ml-auto">
                            <span>{t("inspect", "Inspect")}</span>
                            <span className="material-symbols-outlined !text-[14px]">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </span>
                        </div>
                      }
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        )}
      </SidePanel>
    </>
  );
}

export function TimeCapsuleDefconShieldSidePanel({
  isOpen,
  onClose,
  config,
  onConfigUpdated,
  ripReport,
  diagnostics,
  isDefconActive,
  defconLevel,
  onRunDualSeal,
}: {
  isOpen: boolean;
  onClose: () => void;
  config: any;
  onConfigUpdated: (nextConfig: any) => void;
  ripReport: any;
  diagnostics: TimeCapsuleDiagnosticsSummary;
  isDefconActive: boolean;
  defconLevel: number;
  onRunDualSeal: () => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const setView = useStore((s) => s.setView);
  const [savingPatch, setSavingPatch] = useState(false);

  const agencyLevel = Number(config?.engine_agency_level ?? 2);
  const backupTarget = Number(config?.defcon_backup_target ?? 0);
  const worldRetention = Number(config?.world_retention_cycles ?? 5) || 5;
  const engineRetention = Number(config?.engine_retention_cycles ?? 5) || 5;

  const hasPendingStorefrontUpdate = Boolean(
    ripReport?.pending_update?.update_pending
  );
  const atRiskFilesCount = Number(
    ripReport?.pending_update?.at_risk_deployed_files?.length || 0
  );
  const buildFingerprint = String(ripReport?.build_fingerprint || "").trim();

  const applyConfigPatch = async (patch: Record<string, number>) => {
    if (!isDesktop() || savingPatch) return;
    setSavingPatch(true);
    try {
      const globalCfg: any = await invoke("get_global_config").catch(() => null);
      const currentCoords: any =
        config || (await invoke("get_saved_coordinates").catch(() => null)) || {};
      const storeActiveId = useStore.getState().activeWorkspaceId;
      const targetId =
        (!isPlaceholderWorkspaceKey(currentCoords?.id) ? currentCoords.id : null) ||
        (!isPlaceholderWorkspaceKey(storeActiveId) ? storeActiveId : null) ||
        "default_workspace";

      const nextCoords = { ...currentCoords, ...patch };
      onConfigUpdated(nextCoords);

      if (globalCfg && Array.isArray(globalCfg.workspaces)) {
        const updatedWorkspaces = globalCfg.workspaces.map((ws: any) => {
          const matches =
            String(ws?.id || "").toLowerCase() === String(targetId).toLowerCase() ||
            String(ws?.schema_id || "").toLowerCase() ===
              String(currentCoords?.schema_id || targetId).toLowerCase();
          return matches ? { ...ws, ...patch } : ws;
        });
        await invoke("save_coordinates", {
          config: {
            ...globalCfg,
            workspaces: updatedWorkspaces,
          },
        });
        window.dispatchEvent(new Event("sanctuary-coordinates-updated"));
      }
      pushStatus(
        t("tc_defcon_shield_saved_toast", "DEFCON Patch Shield preferences updated."),
        "success"
      );
    } catch (err: any) {
      pushStatus(
        err?.message || t("tc_defcon_shield_save_err", "Failed to save Patch Shield setting."),
        "error"
      );
    } finally {
      setSavingPatch(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[94vw] md:w-[780px] lg:w-[860px]"
      title={t("tc_defcon_panel_title", "DEFCON Patch Shield & Retention")}
      subtitle={t(
        "tc_defcon_panel_sub",
        "Automated Pre-Patch Emergency Seals, RIP Build Fingerprinting & Cycle Policies"
      )}
      icon={t("icon_shield", "shield")}
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_tune", "tune")}
            tooltip={t("tc_open_full_engine_prefs", "Open Engine & {Backups} Preferences")}
            onClick={() => {
              try {
                localStorage.setItem("sanctuary_settings_tab", "TIMECAPSULE");
              } catch {}
              onClose();
              setView("settings");
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={
            isDefconActive || hasPendingStorefrontUpdate
              ? t("icon_crisis_alert", "crisis_alert")
              : agencyLevel === 0
                ? t("icon_shield_moon", "shield_moon")
                : t("icon_verified_user", "verified_user")
          }
          overline={t("tc_defcon_hero_overline", "Pre-Patch Emergency Protocol")}
          title={
            hasPendingStorefrontUpdate
              ? t("tc_defcon_hero_pending_update", "Pending Storefront Update Staged on Disk")
              : isDefconActive
                ? `${t("tc_defcon_level_prefix", "DEFCON")} ${defconLevel || 1} — ${t("tc_defcon_hero_lockdown", "Patch Lockdown Active")}`
                : agencyLevel === 2
                  ? t("tc_defcon_hero_armed_auto", "Auto-Seal Patch Shield Armed")
                  : agencyLevel === 1
                    ? t("tc_defcon_hero_armed_prompt", "Interactive Patch Intercept Armed")
                    : t("tc_defcon_hero_lone_wolf", "Lone Wolf Mode — Automatic Patch Seals Off")
          }
          subtitle={
            hasPendingStorefrontUpdate
              ? atRiskFilesCount > 0
                ? t(
                    "tc_defcon_pending_at_risk_desc",
                    "An incoming storefront update is staged on disk ({0} deployed {mod} routes in path). Index your current patch pointers now (~9s), then let your launcher update normally."
                  ).replace("{0}", String(atRiskFilesCount))
                : t(
                    "tc_defcon_pending_clean_desc",
                    "An incoming storefront update is staged on disk. Index your current patch pointers first, let the launcher update, then index the new version so you never have to redownload."
                  )
              : t(
                  "tc_defcon_hero_pointer_desc",
                  "Smart version-aware DEFCON shield: skips redundant work if your current patch was already indexed when it dropped, lets your game launcher update normally, and indexes the new version's hardlink pointers so you can swap versions anytime."
                )
          }
          variant={
            isDefconActive || hasPendingStorefrontUpdate
              ? "danger"
              : agencyLevel === 0
                ? "warning"
                : "success"
          }
        />

        <UniversalGroup
          title={t("tc_defcon_live_radar_heading", "Live Build & Patch Readiness")}
          icon={t("icon_radar", "radar")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StatBox
              label={t("game_version", "Live Game Build")}
              value={diagnostics.cleanLiveVersion || t("unknown", "Local")}
              icon={t("icon_terminal", "terminal")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("tc_rip_fingerprint_label", "Offline RIP Fingerprint")}
              value={
                buildFingerprint
                  ? buildFingerprint.replace(/^rip1:/i, "").slice(0, 12)
                  : t("tc_rip_standby", "Verified on Desktop")
              }
              icon={t("icon_fingerprint", "fingerprint")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("tc_world_build_parity_label", "World State Parity")}
              value={
                diagnostics.liveWorldSealed
                  ? t("tc_parity_sealed", "Current Build Sealed")
                  : t("tc_parity_unsealed", "Unsealed for Current Build")
              }
              icon={t("icon_public", "public")}
              iconColorClass={
                diagnostics.liveWorldSealed
                  ? "text-[var(--success)]"
                  : "text-[var(--warning)]"
              }
            />
            <StatBox
              label={t("tc_engine_build_parity_label", "Engine Core Parity")}
              value={
                diagnostics.liveEngineSealed
                  ? t("tc_parity_indexed", "Current Build Indexed")
                  : t("tc_parity_unsealed", "Unsealed for Current Build")
              }
              icon={t("icon_link", "link")}
              iconColorClass={
                diagnostics.liveEngineSealed
                  ? "text-[var(--success)]"
                  : "text-[var(--warning)]"
              }
            />
          </div>

          {isDesktop() && (
            <div className="pt-1">
              <ActionButton
                variant="accent"
                className="w-full"
                icon={t("icon_bolt", "bolt")}
                label={
                  diagnostics.liveEngineSealed &&
                  diagnostics.liveWorldSealed &&
                  !diagnostics.isWorldStale
                    ? t(
                        "tc_btn_refresh_checkpoint_now",
                        "Current Patch Already Indexed — Capture Extra Checkpoint"
                      )
                    : diagnostics.liveEngineSealed
                      ? t(
                          "tc_btn_seal_world_only_now",
                          "Engine Indexed — Seal Latest World State Progress"
                        )
                      : t(
                          "tc_btn_smart_prepatch_index",
                          "Index Unsealed Build Pointers Now (World + Engine)"
                        )
                }
                onClick={() => {
                  onClose();
                  onRunDualSeal();
                }}
              />
            </div>
          )}
        </UniversalGroup>

        <UniversalGroup
          title={t("tc_patch_flow_heading", "Zero-Copy Patch-Day Workflow")}
          icon={t("icon_swap_horiz", "swap_horiz")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StatBox
              label={t("tc_flow_step1_label", "1. DEFCON Alarm")}
              value={t("tc_flow_step1_val", "Index Current Patch (Skips If Done)")}
              icon={t("icon_crisis_alert", "crisis_alert")}
              iconColorClass="text-[var(--danger)]"
            />
            <StatBox
              label={t("tc_flow_step2_label", "2. Let Launcher Update")}
              value={t("tc_flow_step2_val", "Don't Fight Storefront Patcher")}
              icon={t("icon_download", "download")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("tc_flow_step3_label", "3. Index New Patch")}
              value={t("tc_flow_step3_val", "~9s Delta Pointers • 0 Redownloads")}
              icon={t("icon_link", "link")}
              iconColorClass="text-[var(--warning)]"
            />
            <StatBox
              label={t("tc_flow_step4_label", "4. Swap Pointers")}
              value={t("tc_flow_step4_val", "Instant Version Switch Anytime")}
              icon={t("icon_swap_horiz", "swap_horiz")}
              iconColorClass="text-[var(--success)]"
            />
          </div>
        </UniversalGroup>

        {isDesktop() && (
          <>
            <UniversalGroup
              title={t("engine_agency", "Emergency Backup Level")}
              icon={t("icon_security", "security")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <DashboardStatTile
                  variant="filter"
                  isActive={agencyLevel === 2}
                  icon={t("icon_bolt", "bolt")}
                  label={t("tc_agency_auto_label", "Auto-Seal")}
                  value={t("tc_agency_auto_val", "Seal on Patch")}
                  onClick={() => void applyConfigPatch({ engine_agency_level: 2 })}
                />
                <DashboardStatTile
                  variant="filter"
                  isActive={agencyLevel === 1}
                  icon={t("icon_notifications_active", "notifications_active")}
                  label={t("tc_agency_prompt_label", "Ask First")}
                  value={t("tc_agency_prompt_val", "Alert & Confirm")}
                  onClick={() => void applyConfigPatch({ engine_agency_level: 1 })}
                />
                <DashboardStatTile
                  variant="filter"
                  isActive={agencyLevel === 0}
                  icon={t("icon_notifications_off", "notifications_off")}
                  label={t("tc_agency_off_label", "Lone Wolf")}
                  value={t("disabled", "Disabled")}
                  onClick={() => void applyConfigPatch({ engine_agency_level: 0 })}
                />
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t("defcon_target", "Emergency Backup Target")}
              icon={t("icon_layers", "layers")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <DashboardStatTile
                  variant="filter"
                  isActive={backupTarget === 0}
                  icon={t("icon_verified_user", "verified_user")}
                  label={t("tc_target_both_label", "Full Shield")}
                  value={t("tc_target_both_val", "World + Engine")}
                  onClick={() => void applyConfigPatch({ defcon_backup_target: 0 })}
                />
                <DashboardStatTile
                  variant="filter"
                  isActive={backupTarget === 1}
                  icon={t("icon_public", "public")}
                  label={t("world_state", "World State")}
                  value={t("tc_target_world_val", "Saves & User Data")}
                  onClick={() => void applyConfigPatch({ defcon_backup_target: 1 })}
                />
                <DashboardStatTile
                  variant="filter"
                  isActive={backupTarget === 2}
                  icon={t("icon_settings", "settings")}
                  label={t("engine_full", "Engine Core")}
                  value={t("tc_target_engine_val", "Game Binaries")}
                  onClick={() => void applyConfigPatch({ defcon_backup_target: 2 })}
                />
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t("tc_retention_summary_heading", "Rolling Retention Cycles")}
              icon={t("icon_auto_delete", "auto_delete")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StatBox
                  label={t("world_retention", "World State Retention")}
                  value={`${worldRetention} ${t("tc_cycles_unit", "Snapshots")}`}
                  icon={t("icon_public", "public")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("engine_retention", "Engine Core Retention")}
                  value={`${engineRetention} ${t("tc_cycles_unit", "Snapshots")}`}
                  icon={t("icon_settings", "settings")}
                  iconColorClass="text-[var(--danger)]"
                />
              </div>
            </UniversalGroup>
          </>
        )}
      </div>
    </SidePanel>
  );
}
