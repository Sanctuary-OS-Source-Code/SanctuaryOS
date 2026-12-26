import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import { UniversalGroup } from "./universal/UniversalLayout";
import { ActionButton, PillarInfoCard, VAULT_CHIP_CLASS } from "../shared";

interface DetectedExternalManager {
  manager_kind: string;
  label: string;
  source_dir: string;
  estimated_mod_count: number;
  profile_count: number;
}

export interface LegacyHookFinding {
  rel_path: string;
  category: string;
  size_bytes: number;
  is_framework: boolean;
  companion_sidecars: string[];
}

export interface LegacyConflictFinding {
  id: string;
  severity: string;
  kind: string;
  files: string[];
}

export interface ShadowArchiveFinding {
  rel_path: string;
  status: "stale_patch_mismatch" | "redundant_identical_clone" | "modified_monolithic_shadow" | string;
  shadow_size_bytes: number;
  vanilla_size_bytes: number;
  shadow_mtime_secs: number;
  vanilla_mtime_secs: number;
}

export interface ImportableLegacyModUnit {
  unit_id: string;
  display_name: string;
  unit_kind: string;
  file_count: number;
  total_bytes: number;
  source_rel_paths: string[];
}

export interface ParkedLegacyCapsuleSummary {
  capsule_id: string;
  created_at_secs: number;
  parked_file_count: number;
  rescued_mod_count: number;
  total_bytes: number;
  mode: string;
}

export interface LegacyInstallInspectionReport {
  is_clean_vanilla: boolean;
  live_root: string;
  mods_dir: string;
  untracked_root_hooks: LegacyHookFinding[];
  duplicate_loader_conflicts: LegacyConflictFinding[];
  stale_shadow_archives: ShadowArchiveFinding[];
  importable_mod_units: ImportableLegacyModUnit[];
  parked_capsules: ParkedLegacyCapsuleSummary[];
  foreign_file_count: number;
  reclaimable_bytes: number;
}

interface LegacyUntangleExecutionReport {
  capsule_id: string;
  capsule_dir: string;
  rescued_mod_units: string[];
  rescued_file_count: number;
  parked_file_count: number;
  reclaimed_bytes: number;
  baseline_captured: boolean;
  is_now_clean_vanilla: boolean;
}

function formatCompactBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export function LegacyGameFolderUntanglerCard({
  livePath,
  modsPath,
  vaultPath,
  showWhenClean = false,
  onAfterUntangle,
}: {
  livePath?: string;
  modsPath?: string;
  vaultPath?: string;
  showWhenClean?: boolean;
  onAfterUntangle?: () => void;
}) {
  const { t } = useLexicon();
  const [report, setReport] = useState<LegacyInstallInspectionReport | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const refreshInspection = useCallback(async () => {
    if (!isDesktop()) return;
    try {
      const res = await invoke<LegacyInstallInspectionReport>("inspect_legacy_game_install", {
        livePath: livePath?.trim() ? livePath.trim() : null,
        modsPath: modsPath?.trim() ? modsPath.trim() : null,
        vaultPath: vaultPath?.trim() ? vaultPath.trim() : null,
      });
      setReport(res);
    } catch {
      setReport(null);
    }
  }, [livePath, modsPath, vaultPath]);

  useEffect(() => {
    void refreshInspection();
  }, [refreshInspection]);

  if (!isDesktop() || !report) return null;

  const hasDirtyFindings = !report.is_clean_vanilla;
  const hasParkedCapsules = Array.isArray(report.parked_capsules) && report.parked_capsules.length > 0;
  if (!hasDirtyFindings && !hasParkedCapsules && !showWhenClean) {
    return null;
  }

  const staleMismatchCount = report.stale_shadow_archives.filter(
    (a) => a.status === "stale_patch_mismatch"
  ).length;
  const hasCriticalCrashRisk =
    staleMismatchCount > 0 ||
    report.duplicate_loader_conflicts.some((c) => c.severity === "critical");

  const handleUntangle = async (mode: "import_and_park" | "park_all_to_vanilla") => {
    setIsBusy(true);
    try {
      const exec = await invoke<LegacyUntangleExecutionReport>("untangle_legacy_game_install", {
        mode,
        keepFrameworks: false,
        livePath: livePath?.trim() ? livePath.trim() : null,
        modsPath: modsPath?.trim() ? modsPath.trim() : null,
        vaultPath: vaultPath?.trim() ? vaultPath.trim() : null,
      });
      window.dispatchEvent(new CustomEvent("sanctuary-trigger-radar-sweep"));
      window.dispatchEvent(new CustomEvent("force-radar-sweep"));
      const summaryMsg =
        exec.rescued_mod_units.length > 0
          ? t(
              "untangle_toast_imported_and_parked",
              "Untangled game folder: imported {0} {Mods} into your {Vault} and parked {1} legacy files ({2}) in {Backups}."
            )
              .replace("{0}", String(exec.rescued_mod_units.length))
              .replace("{1}", String(exec.parked_file_count))
              .replace("{2}", formatCompactBytes(exec.reclaimed_bytes))
          : t(
              "untangle_toast_parked_clean",
              "Parked {0} legacy files ({1}) in {Backups}. Game folder is now clean vanilla."
            )
              .replace("{0}", String(exec.parked_file_count))
              .replace("{1}", formatCompactBytes(exec.reclaimed_bytes));
      useStore.getState().pushStatus(summaryMsg, "success");
      await refreshInspection();
      onAfterUntangle?.();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(String(err?.message || err), "error");
    } finally {
      setIsBusy(false);
    }
  };

  const handleRestoreLatestCapsule = async () => {
    const latest = report.parked_capsules[0];
    if (!latest) return;
    setIsBusy(true);
    try {
      const restoredCount = await invoke<number>("restore_untangled_legacy_capsule", {
        capsuleId: latest.capsule_id,
        livePath: livePath?.trim() ? livePath.trim() : null,
        modsPath: modsPath?.trim() ? modsPath.trim() : null,
        vaultPath: vaultPath?.trim() ? vaultPath.trim() : null,
      });
      useStore.getState().pushStatus(
        t(
          "untangle_toast_restored_capsule",
          "Restored {0} parked legacy files back to the game directory."
        ).replace("{0}", String(restoredCount)),
        "info"
      );
      await refreshInspection();
      onAfterUntangle?.();
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <PillarInfoCard
      icon={
        !hasDirtyFindings
          ? t("icon_verified", "verified")
          : hasCriticalCrashRisk
            ? t("icon_report", "report")
            : t("icon_cleaning_services", "cleaning_services")
      }
      iconColorClass={
        !hasDirtyFindings
          ? "text-[var(--success)]"
          : hasCriticalCrashRisk
            ? "text-[var(--danger)]"
            : "text-[var(--warning)]"
      }
      title={
        !hasDirtyFindings
          ? t("untangle_clean_vanilla_title", "Clean Vanilla Game Folder Verified")
          : t("untangle_dirty_detected_title", "Pre-Modded Legacy Game Folder Detected")
      }
      description={
        !hasDirtyFindings
          ? t(
              "untangle_clean_vanilla_desc",
              "Zero unmanaged shadow archives or stray native hooks in the game folder. All {Mods} project cleanly via symlinks without touching vanilla archives."
            )
          : hasCriticalCrashRisk
            ? t(
                "untangle_critical_shadow_desc",
                "Outdated shadow archives or duplicate proxy loader DLLs were found in your game directory and can crash the game on boot. Untangle in one click to rescue standalone {Mods} into your {Vault} and park stale files safely in {Backups}—no game reinstall required."
              )
            : t(
                "untangle_standard_dirty_desc",
                "Unmanaged legacy files were found directly inside your game directory. Untangle them into your {Vault} and {Backups} so your game folder stays clean vanilla and {Mods} project purely via symlinks."
              )
      }
      footerLeft={
        hasDirtyFindings
          ? `${formatCompactBytes(report.reclaimable_bytes)} • ${report.foreign_file_count} ${t(
              "untangle_unmanaged_files_count",
              "Unmanaged Files"
            )}`
          : hasParkedCapsules
            ? `${report.parked_capsules.length} ${t(
                "untangle_parked_capsules_label",
                "Parked Legacy Capsule(s) in {Backups}"
              )}`
            : t("untangle_zero_touch_symlink_mode", "Zero-Touch Symlink Mode")
      }
      badgeLabel={
        !hasDirtyFindings
          ? t("untangle_badge_pure_vanilla", "Pure Vanilla")
          : hasCriticalCrashRisk
            ? t("untangle_badge_crash_risk", "Crash Risk")
            : t("untangle_badge_needs_untangle", "Needs Untangle")
      }
      badgeIcon={
        !hasDirtyFindings
          ? t("icon_check_circle", "check_circle")
          : hasCriticalCrashRisk
            ? t("icon_error", "error")
            : t("icon_warning", "warning")
      }
      badgeColorClass={
        !hasDirtyFindings
          ? "text-[var(--success)]"
          : hasCriticalCrashRisk
            ? "text-[var(--danger)]"
            : "text-[var(--warning)]"
      }
    >
      {hasDirtyFindings && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {report.duplicate_loader_conflicts.length > 0 && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                {t("icon_call_merge", "call_merge")}
              </span>
              <span className="text-[var(--danger)]">
                {report.duplicate_loader_conflicts.length}{" "}
                {t("untangle_chip_duplicate_loaders", "Duplicate Loader Conflict(s)")}
              </span>
            </span>
          )}
          {report.stale_shadow_archives.length > 0 && (
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  staleMismatchCount > 0 ? "text-[var(--danger)]" : "text-[var(--warning)]"
                }`}
              >
                {t("icon_archive", "archive")}
              </span>
              <span
                className={
                  staleMismatchCount > 0 ? "text-[var(--danger)]" : "text-[var(--warning)]"
                }
              >
                {report.stale_shadow_archives.length}{" "}
                {staleMismatchCount > 0
                  ? t("untangle_chip_stale_shadow_archives", "Outdated Shadow Archive(s)")
                  : t("untangle_chip_shadow_clones", "Shadow Archive Clone(s)")}
              </span>
            </span>
          )}
          {report.untracked_root_hooks.length > 0 && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                {t("icon_memory", "memory")}
              </span>
              <span>
                {report.untracked_root_hooks.length}{" "}
                {t("untangle_chip_root_hooks", "Unmanaged Root Hook(s)")}
              </span>
            </span>
          )}
          {report.importable_mod_units.length > 0 && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_inventory_2", "inventory_2")}
              </span>
              <span className="text-[var(--success)]">
                {report.importable_mod_units.length}{" "}
                {t("untangle_chip_rescuable_mods", "Rescuable {Mods}")}
              </span>
            </span>
          )}
        </div>
      )}

      {(hasDirtyFindings || hasParkedCapsules) && (
        <div className="pt-1.5 flex flex-wrap items-center gap-2">
          {hasDirtyFindings && report.importable_mod_units.length > 0 && (
            <ActionButton
              type="button"
              variant="accent"
              disabled={isBusy}
              icon={
                isBusy
                  ? t("icon_progress_activity", "progress_activity")
                  : t("icon_drive_file_move", "drive_file_move")
              }
              label={t("untangle_btn_import_and_clean", "Untangle & Import {Mods} to {Vault}")}
              onClick={() => void handleUntangle("import_and_park")}
            />
          )}
          {hasDirtyFindings && (
            <ActionButton
              type="button"
              variant={report.importable_mod_units.length > 0 ? "glass" : "warning"}
              disabled={isBusy}
              icon={t("icon_cleaning_services", "cleaning_services")}
              label={t("untangle_btn_park_pure_vanilla", "Park All to Pure Vanilla")}
              onClick={() => void handleUntangle("park_all_to_vanilla")}
            />
          )}
          {hasParkedCapsules && (
            <ActionButton
              type="button"
              variant="glass"
              disabled={isBusy}
              icon={t("icon_restore", "restore")}
              label={t("untangle_btn_restore_parked", "Restore Parked Legacy Files")}
              onClick={() => void handleRestoreLatestCapsule()}
            />
          )}
        </div>
      )}
    </PillarInfoCard>
  );
}

export function CartographerMigrationWizardSection({
  vaultPath,
  livePath,
  modsPath,
  docsPath,
}: {
  vaultPath: string;
  livePath: string;
  modsPath?: string;
  docsPath: string;
}) {
  const { t } = useLexicon();
  const [detectedManagers, setDetectedManagers] = useState<DetectedExternalManager[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [migratingDir, setMigratingDir] = useState<string | null>(null);
  const [migratedSummary, setMigratedSummary] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop()) return;
    let cancelled = false;
    setIsScanning(true);
    invoke<DetectedExternalManager[]>("detect_external_mod_managers", {
      livePath: livePath || null,
      docsPath: docsPath || null,
    })
      .then((res) => {
        if (!cancelled && Array.isArray(res)) {
          setDetectedManagers(res);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsScanning(false);
      });
    return () => {
      cancelled = true;
    };
  }, [livePath, docsPath]);

  if (!isDesktop()) return null;

  const runMigrationFromDir = async (sourceDir: string) => {
    if (!vaultPath.trim()) {
      useStore
        .getState()
        .pushStatus(
          t("status_vault_required", "Configure your {Vault} folder before migrating external {mods}."),
          "warning"
        );
      return;
    }
    setMigratingDir(sourceDir);
    try {
      const report = await invoke<{
        detected_manager: string;
        hardlinked_count: number;
        copied_count: number;
        blueprints: Array<{ name: string; mods: string[]; load_order: string[] }>;
      }>("import_external_mod_manager", {
        sourceDir,
        vaultPath,
        zeroCopyHardlink: true,
      });

      const incomingBps = Array.isArray(report?.blueprints) ? report.blueprints : [];
      if (incomingBps.length > 0) {
        const currentSets = useStore.getState().playSets || [];
        const nextList = [...currentSets];
        for (const bp of incomingBps) {
          const base = String(bp?.name || t("exodus_default_bp_name", "Migrated {Blueprint}")).trim();
          let finalName = base;
          let idx = 1;
          while (nextList.some((s: any) => String(s?.name || "").toLowerCase() === finalName.toLowerCase())) {
            finalName = `${base} (${idx})`;
            idx++;
          }
          nextList.push({
            name: finalName,
            mods: Array.isArray(bp?.mods) ? bp.mods : [],
            loadOrder: Array.isArray(bp?.load_order) ? bp.load_order : [],
          });
        }
        useStore.getState().setPlaySets(nextList);
      }

      window.dispatchEvent(new CustomEvent("sanctuary-trigger-radar-sweep"));
      const totalImported = (report?.hardlinked_count || 0) + (report?.copied_count || 0);
      const summary = `${totalImported} ${t("term_mods", "{Mods}")} (${report?.hardlinked_count || 0} ${t("exodus_hardlinked_label", "zero-copy links")}, ${incomingBps.length} ${t("term_blueprints", "{Blueprints}")})`;
      setMigratedSummary(summary);
      useStore
        .getState()
        .pushStatus(`${t("exodus_import_done", "Migrated external manager:")} ${summary}`, "success");
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(`${t("alert_import_failed", "Import Failed:")} ${String(err?.message || err)}`, "error");
    } finally {
      setMigratingDir(null);
    }
  };

  const handleBrowseAndMigrate = async () => {
    try {
      const picked = await open({ directory: true, multiple: false });
      if (picked && typeof picked === "string") {
        await runMigrationFromDir(picked);
      }
    } catch {}
  };

  return (
    <div className="flex flex-col gap-3">
      {livePath.trim().length > 0 && (
        <LegacyGameFolderUntanglerCard
          livePath={livePath}
          modsPath={modsPath}
          vaultPath={vaultPath}
          showWhenClean={false}
        />
      )}

      <UniversalGroup
        title={t("cartographer_migration_title", "Migrate External Mod Manager (Optional Zero-Copy)")}
        icon={t("icon_drive_file_move", "drive_file_move")}
        headerAction={
          <div className="flex items-center gap-2 ml-auto">
            {migratedSummary && (
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_check_circle", "check_circle")}
                </span>
                <span className="text-[var(--success)]">{migratedSummary}</span>
              </span>
            )}
            <ActionButton
              type="button"
              variant="glass"
              disabled={Boolean(migratingDir)}
              icon={t("icon_folder_open", "folder_open")}
              label={t("btn_browse", "Browse")}
              onClick={() => void handleBrowseAndMigrate()}
            />
          </div>
        }
      >
        <span className="text-[11px] font-medium text-[var(--subtext)] opacity-85">
          {t(
            "cartographer_migration_desc",
            "Import existing profiles and downloads from Mod Organizer 2, Vortex, r2modman, or LSX managers via zero-copy NTFS hardlinks without duplicating disk space."
          )}
        </span>

        {isScanning ? (
          <div className="text-[11px] font-semibold text-[var(--subtext)] flex items-center gap-2 py-1">
            <span className="material-symbols-outlined !text-[14px] animate-spin text-[var(--accent)]">
              {t("icon_sync", "sync")}
            </span>
            <span>{t("loading", "Loading...")}</span>
          </div>
        ) : detectedManagers.length > 0 ? (
          <div className="flex flex-col gap-2">
            {detectedManagers.slice(0, 4).map((mgr) => {
              const isMigrating = migratingDir === mgr.source_dir;
              return (
                <div
                  key={mgr.source_dir}
                  className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-xs font-bold text-[var(--text)] truncate">{mgr.label}</span>
                    <span className="text-[10px] font-mono text-[var(--subtext)] truncate">
                      {mgr.source_dir}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 ml-auto shrink-0">
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_deployed_code", "deployed_code")}
                      </span>
                      <span>
                        {mgr.estimated_mod_count} {t("term_mods", "{Mods}")}
                      </span>
                    </span>
                    <ActionButton
                      type="button"
                      variant="accent"
                      disabled={Boolean(migratingDir) || !vaultPath.trim()}
                      icon={isMigrating ? t("icon_progress_activity", "progress_activity") : t("icon_drive_file_move", "drive_file_move")}
                      label={t("btn_migrate_now", "Migrate")}
                      onClick={() => void runMigrationFromDir(mgr.source_dir)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </UniversalGroup>
    </div>
  );
}
