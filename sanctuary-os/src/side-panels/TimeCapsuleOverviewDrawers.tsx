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
  const duplicates: TimeCapsuleDuplicateItem[] = [];

  const scanLane = (
    list: any[],
    isEngine: boolean,
    oldestName: string | null,
    versionSet: Set<string>
  ) => {
    const seenVersionCounts = new Map<string, number>();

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

      const prevCountForVer = normVer ? seenVersionCounts.get(normVer) || 0 : 0;
      if (normVer) {
        seenVersionCounts.set(normVer, prevCountForVer + 1);
      }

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
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [confirmPruneZeroDelta, setConfirmPruneZeroDelta] = useState(false);

  const handlePruneAllZeroDelta = () => {
    const targets = diagnostics.zeroDeltaDuplicates;
    if (!targets.length) return;
    targets.forEach((item) => {
      onDeleteSnapshot(item.name);
    });
    setConfirmPruneZeroDelta(false);
    pushStatus(
      t(
        "tc_pruned_zero_delta_toast",
        "Pruned {0} zero-delta duplicate snapshots while preserving latest & baseline anchors."
      ).replace("{0}", String(targets.length)),
      "success"
    );
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={() => {
        setConfirmDeleteName(null);
        setConfirmPruneZeroDelta(false);
        onClose();
      }}
      widthClass="w-[94vw] md:w-[780px] lg:w-[860px]"
      title={t("tc_dup_auditor_title", "Duplicate & Redundant Snapshots")}
      subtitle={t(
        "tc_dup_auditor_sub",
        "Zero-Delta Copy-on-Write Clones & Same-Version Revision Hygiene"
      )}
      icon={t("icon_file_copy", "file_copy")}
      headerActions={
        diagnostics.zeroDeltaDuplicates.length > 0 ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_cleaning_services", "cleaning_services")}
              variant="warning"
              tooltip={t("tc_btn_prune_zero_delta", "Prune Zero-Delta Clones")}
              onClick={() => setConfirmPruneZeroDelta((prev) => !prev)}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={t("icon_hard_drive", "hard_drive")}
          overline={t("term_backups", "{Backups}")}
          title={t("tc_dup_hero_title", "Copy-on-Write Deduplication & Snapshot Hygiene")}
          subtitle={t(
            "tc_dup_hero_sub",
            "Zero-delta clones occupy ~0 B on disk thanks to hardlink deduplication, while older same-version delta revisions can be pruned safely to declutter your timeline. Latest and baseline anchors are always protected."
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
              label={t("tc_dup_reclaimable_label", "Reclaimable Delta Space")}
              value={formatSizeMb(diagnostics.reclaimableDuplicateMb)}
              icon={t("icon_cleaning_services", "cleaning_services")}
              iconColorClass={
                diagnostics.reclaimableDuplicateMb > 0
                  ? "text-[var(--warning)]"
                  : "text-[var(--subtext)]"
              }
            />
            <StatBox
              label={t("tc_dup_zero_delta_count", "Zero-Delta Clones (0 B)")}
              value={String(diagnostics.zeroDeltaDuplicates.length)}
              icon={t("icon_content_copy", "content_copy")}
              iconColorClass={
                diagnostics.zeroDeltaDuplicates.length > 0
                  ? "text-[var(--warning)]"
                  : "text-[var(--success)]"
              }
            />
            <StatBox
              label={t("tc_dup_same_ver_count", "Same-Build Extra Revisions")}
              value={String(diagnostics.sameVersionDuplicates.length)}
              icon={t("icon_history", "history")}
              iconColorClass={
                diagnostics.sameVersionDuplicates.length > 0
                  ? "text-[var(--accent)]"
                  : "text-[var(--success)]"
              }
            />
          </div>

          {diagnostics.zeroDeltaDuplicates.length > 0 && (
            <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
              {!confirmPruneZeroDelta ? (
                <ActionButton
                  variant="glass"
                  className="w-full [&_span.material-symbols-outlined]:!text-[var(--warning)]"
                  icon={t("icon_cleaning_services", "cleaning_services")}
                  label={`${t("tc_btn_prune_zero_delta", "Prune Zero-Delta Clones")} (${diagnostics.zeroDeltaDuplicates.length})`}
                  onClick={() => setConfirmPruneZeroDelta(true)}
                />
              ) : (
                <div className="grid grid-cols-2 gap-2.5 w-full">
                  <ActionButton
                    variant="danger"
                    icon={t("icon_check", "check")}
                    label={t("confirm", "Confirm")}
                    onClick={handlePruneAllZeroDelta}
                  />
                  <ActionButton
                    variant="glass"
                    icon={t("icon_close", "close")}
                    label={t("cancel", "Cancel")}
                    onClick={() => setConfirmPruneZeroDelta(false)}
                  />
                </div>
              )}
            </div>
          )}
        </UniversalGroup>

        <UniversalGroup
          title={t("tc_dup_candidates_heading", "Redundant Snapshots")}
          icon={t("icon_inventory_2", "inventory_2")}
          count={diagnostics.duplicates.length}
        >
          {diagnostics.duplicates.length === 0 ? (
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {diagnostics.duplicates.map((item) => {
                const categoryLabel = item.isEngine
                  ? t("engine_full", "Engine Core")
                  : t("world_state", "World State");
                const isConfirming = confirmDeleteName === item.name;
                return (
                  <UniversalCard
                    key={item.name}
                    layout="vertical"
                    icon={
                      item.isEngine
                        ? t("icon_settings", "settings")
                        : t("icon_public", "public")
                    }
                    bannerTopLabel={categoryLabel}
                    bannerTopRightLabel={item.formattedDate || item.versionLabel}
                    title={item.title}
                    subtitle={
                      item.formattedDate
                        ? `${categoryLabel} • ${item.formattedDate}`
                        : categoryLabel
                    }
                    onClick={() => onInspectSnapshot(item.name)}
                    badges={
                      <>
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
                              : t("icon_layers", "layers")}
                          </span>
                          <span
                            className={
                              item.isZeroDelta
                                ? "text-[var(--warning)]"
                                : "text-[var(--accent)]"
                            }
                          >
                            {item.isZeroDelta
                              ? t("tc_dup_chip_zero_delta", "0 B Identical Clone")
                              : t("tc_dup_chip_same_build", "Same-Build Revision")}
                          </span>
                        </span>
                        {!item.isZeroDelta && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                              {t("icon_hard_drive", "hard_drive")}
                            </span>
                            <span>{`${t("tc_badge_delta", "Delta")}: ${formatSizeMb(item.sizeMb)}`}</span>
                          </span>
                        )}
                      </>
                    }
                    footer={
                      <div
                        className="flex items-center justify-between gap-2 w-full"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isConfirming ? (
                          <div className="grid grid-cols-2 gap-2 w-full">
                            <ActionButton
                              variant="danger"
                              icon={t("icon_check", "check")}
                              label={t("confirm", "Confirm")}
                              onClick={() => {
                                setConfirmDeleteName(null);
                                onDeleteSnapshot(item.name);
                              }}
                            />
                            <ActionButton
                              variant="glass"
                              icon={t("icon_close", "close")}
                              label={t("cancel", "Cancel")}
                              onClick={() => setConfirmDeleteName(null)}
                            />
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onInspectSnapshot(item.name)}
                              className="px-3 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[var(--text)] hover:text-[var(--accent)] text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-all cursor-pointer"
                            >
                              <span className="material-symbols-outlined !text-[14px]">
                                {t("icon_compare_arrows", "compare_arrows")}
                              </span>
                              <span>{t("tc_card_inspect_cta", "Inspect Snapshot")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteName(item.name)}
                              className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center transition-all cursor-pointer"
                            >
                              <span className="material-symbols-outlined !text-[15px]">
                                {t("icon_delete", "delete")}
                              </span>
                            </button>
                          </>
                        )}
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
                    "An incoming storefront update was detected on disk before launch, and {0} deployed {mod} routes sit in its overwrite path. Seal your rig before launching!"
                  ).replace("{0}", String(atRiskFilesCount))
                : t(
                    "tc_defcon_pending_clean_desc",
                    "An incoming storefront update is staged on disk. Capture a pre-update snapshot now so you can roll back cleanly if {mods} break."
                  )
              : t(
                  "tc_defcon_hero_desc",
                  "Links Spoke DEFCON alerts and 100% offline RIP binary build fingerprinting directly to {Backups}—sealing your World State and Engine Core before game patches overwrite live files."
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
                  ? t("tc_parity_sealed", "Current Build Sealed")
                  : t("tc_parity_unsealed", "Unsealed for Current Build")
              }
              icon={t("icon_settings", "settings")}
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
                label={t(
                  "tc_btn_dual_prepatch_seal",
                  "Run Dual Pre-Patch Seal Now (World + Engine)"
                )}
                onClick={() => {
                  onClose();
                  onRunDualSeal();
                }}
              />
            </div>
          )}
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
