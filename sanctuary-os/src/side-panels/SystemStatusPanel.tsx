import React, { useEffect, useState, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  PillarInfoCard,
  ActionButton,
} from "../shared";
import { useModalStore } from "../store/modalStore";
import { useStore } from "../store";
import { useLexicon } from "../LexiconContext";
import packageJson from "../../package.json";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../utils/envUtils";
import { useCloudSyncGuard } from "../utils/cloudSyncGuard";
import { LegacyGameFolderUntanglerCard } from "../components/CartographerMigrationWizardSection";

function AnimatedNumber({ value, suffix = "" }: { value: number; suffix?: string }) {
  const [displayValue, setDisplayValue] = useState(0);

  useEffect(() => {
    let animationFrameId: number;
    const startTime = performance.now();
    const duration = 1200;

    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setDisplayValue(value * ease);
      if (progress < 1) {
        animationFrameId = requestAnimationFrame(animate);
      }
    };
    animationFrameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationFrameId);
  }, [value]);

  const hasDecimals = value % 1 !== 0;
  const formatted = hasDecimals ? displayValue.toFixed(2) : Math.round(displayValue);

  return (
    <>
      {formatted}
      {suffix ? ` ${suffix}` : ""}
    </>
  );
}

export function SystemStatusPanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const selectedVersion = useStore((state) => state.selectedVersion);
  const ownedDLC = useStore((state) => state.ownedDLC || []);
  const maskedDLC = useStore((state) => state.maskedDLC || []);
  const {
    updatePayload,
    setIsUpdatePanelOpen,
    setUpdatePayload,
    openCloudSyncGuard,
    setIsDlcManagerOpen,
  } = useModalStore(
    useShallow((s) => ({
      updatePayload: s.updatePayload,
      setIsUpdatePanelOpen: s.setIsUpdatePanelOpen,
      setUpdatePayload: s.setUpdatePayload,
      openCloudSyncGuard: s.openCloudSyncGuard,
      setIsDlcManagerOpen: s.setIsDlcManagerOpen,
    }))
  );
  const cloudSyncGuard = useCloudSyncGuard(activeWorkspaceId);
  const setStatus = useStore((state) => state.setStatus);
  const setActiveSetName = useStore((state) => state.setActiveSetName);
  const [hasSymlinkPerms, setHasSymlinkPerms] = useState<boolean | null>(null);
  const [enginePreflight, setEnginePreflight] = useState<any>(null);
  const [isPreflightBusy, setIsPreflightBusy] = useState(false);
  const [telemetry, setTelemetry] = useState<any>(null);
  const [vaultSize, setVaultSize] = useState<number | null>(null);
  const [artifactsSize, setArtifactsSize] = useState<number | null>(null);
  const [dataSize, setDataSize] = useState<number | null>(null);
  const [sandboxSize, setSandboxSize] = useState<number | null>(null);
  const [timeCapsuleSize, setTimeCapsuleSize] = useState<number | null>(null);
  const [appFootprint, setAppFootprint] = useState<any>(null);
  const prevFootprintRef = useRef<any>(null);
  const prevTimeRef = useRef<number>(0);

  useEffect(() => {
    if (isOpen) {
      if (isDesktop()) {
        invoke<boolean>("check_symlink_permissions")
          .then((ok) => setHasSymlinkPerms(Boolean(ok)))
          .catch(() => setHasSymlinkPerms(null));
        invoke("inspect_workspace_engine_preflight", {})
          .then((rep) => setEnginePreflight(rep))
          .catch(() => setEnginePreflight(null));
        void cloudSyncGuard.refresh(true);
      }
      invoke("fetch_system_telemetry")
        .then((res: any) => {
          setTelemetry(res);
        })
        .catch(async () => {
          let diskUsed = 0;
          let diskTotal = 0;
          try {
            if (navigator.storage && navigator.storage.estimate) {
              const est = await navigator.storage.estimate();
              diskUsed = est.usage || 0;
              diskTotal = est.quota || 0;
            }
          } catch {}
          setTelemetry({
            host_os: (navigator as any).userAgentData?.platform || navigator.platform || "Web / PWA",
            logical_cores: navigator.hardwareConcurrency || 4,
            total_memory: ((navigator as any).deviceMemory || 8) * 1024 ** 3,
            disk_used: diskUsed,
            disk_total: diskTotal,
          });
        });

      const fetchFootprint = () => {
        invoke("fetch_app_footprint")
          .then((res: any) => {
            const now = performance.now();
            const prev = prevFootprintRef.current;

            if (prev && prevTimeRef.current > 0) {
              const timeDelta = (now - prevTimeRef.current) / 1000;
              const readSpeed = Math.max(0, (res.disk_read - prev.disk_read) / timeDelta);
              const writeSpeed = Math.max(
                0,
                (res.disk_written - prev.disk_written) / timeDelta
              );

              setAppFootprint({
                ...res,
                disk_read_speed: readSpeed,
                disk_write_speed: writeSpeed,
              });
            } else {
              setAppFootprint({
                ...res,
                disk_read_speed: 0,
                disk_write_speed: 0,
              });
            }

            prevFootprintRef.current = res;
            prevTimeRef.current = now;
          })
          .catch(() => {
            const jsMem = (performance as any)?.memory?.usedJSHeapSize || 64 * 1024 * 1024;
            setAppFootprint({
              cpu_usage: 1,
              memory_used: jsMem,
              memory_private: jsMem,
              disk_read_speed: 0,
              disk_write_speed: 0,
            });
          });
      };

      fetchFootprint();
      const interval = setInterval(fetchFootprint, 3000);

      invoke("get_saved_coordinates")
        .then(async (config: any) => {
          if (config && config.vault_path) {
            try {
              const { join, dirname } = await import("@tauri-apps/api/path");
              const vaultRoot = String(config.vault_path);
              const parentRoot = await dirname(vaultRoot).catch(() => vaultRoot);
              const [
                dataInVault,
                dataInParent,
                devInVault,
                devInParent,
              ] = await Promise.all([
                join(vaultRoot, "Data"),
                join(parentRoot, "Data"),
                join(vaultRoot, "Dev"),
                join(parentRoot, "Dev"),
              ]);

              const [aSize, dSizeLocal, dSizeParent, sSizeLocal, sSizeParent, backups] = await Promise.all([
                // Active workspace Vault mods: exclude Backups, Data, Dev so nothing is double-counted
                invoke<number>("get_directory_size", {
                  path: vaultRoot,
                  excludeDirs: ["Backups", "Data", "Dev", "Quarantine"],
                }).catch(() => 0),
                invoke<number>("get_directory_size", { path: dataInVault }).catch(() => 0),
                dataInParent !== dataInVault
                  ? invoke<number>("get_directory_size", { path: dataInParent }).catch(() => 0)
                  : Promise.resolve(0),
                invoke<number>("get_directory_size", { path: devInVault }).catch(() => 0),
                devInParent !== devInVault
                  ? invoke<number>("get_directory_size", { path: devInParent }).catch(() => 0)
                  : Promise.resolve(0),
                invoke<any[]>("get_backups", {
                  vaultPath: vaultRoot,
                }).catch(() => []),
              ]);
              const dSize = Number(dSizeLocal || 0) || Number(dSizeParent || 0);
              const sSize = Number(sSizeLocal || 0) || Number(sSizeParent || 0);
              const bSize = backups.reduce(
                (acc, b) => acc + (b.size_mb || 0) * 1048576,
                0
              );

              setArtifactsSize(Number(aSize || 0));
              setDataSize(dSize);
              setSandboxSize(sSize);
              setTimeCapsuleSize(bSize);

              // Total Vault Footprint is the exact sum of non-overlapping components
              setVaultSize(Number(aSize || 0) + dSize + sSize + bSize);
            } catch (err) {
              console.error("Failed to get vault sub-sizes", err);
            }
          }
        })
        .catch((err) => console.error("Failed to get config", err));

      return () => clearInterval(interval);
    }
  }, [isOpen]);

  const parseBytes = (bytes: number) => {
    if (!bytes || bytes <= 0) return { val: 0, unit: "B" };
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return {
      val: parseFloat((bytes / Math.pow(k, i)).toFixed(2)),
      unit: sizes[i] || "B",
    };
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("sys_telemetry_title", "System Telemetry")}
      subtitle={t("sys_panel_desc", "Hardware & Environment Telemetry")}
      icon={t("icon_memory", "memory")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[620px] max-w-[100vw]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_memory", "memory")}
          overline={t("sys_telemetry_title", "System Telemetry")}
          title={t("sys_panel_desc", "Hardware & Environment Telemetry")}
          badge={
            telemetry
              ? t("sys_stat_connected_status", "Connected")
              : t("sys_stat_scanning_status", "Scanning...")
          }
          badgeIcon={t("icon_cloud", "cloud")}
          variant={telemetry ? "success" : "accent"}
        />

        <UniversalGroup
          title={t("sys_info_game_dlc", "Game Version & DLC")}
          icon={t("icon_sports_esports", "sports_esports")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StatBox
              label={t("target_patch", "Detected Game Version")}
              value={selectedVersion || t("unknown", "Unknown")}
              icon={t("icon_verified_user", "verified_user")}
              iconColorClass="text-[var(--success)]"
            />
            <StatBox
              label={t("dlc_manager_title", "Owned DLC Packs")}
              value={
                maskedDLC.length > 0
                  ? `${ownedDLC.length} (${maskedDLC.length} ${t("disabled", "Disabled")})`
                  : `${ownedDLC.length} ${t("dlc_packs_short", "Packs")}`
              }
              icon={t("icon_extension", "extension")}
              iconColorClass={maskedDLC.length > 0 ? "text-[var(--warning)]" : "text-[var(--accent)]"}
              tooltipTitle={t("dlc_manager_title", "DLC Manager")}
              tooltipSubtitle={t(
                "sys_stat_dlc_click_desc",
                "Click to inspect detected DLC packs, manage ownership, or toggle packs off on launch."
              )}
              onClick={() => setIsDlcManagerOpen(true)}
            />
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("sys_info_os", "System Environment")}
          icon={t("icon_devices", "devices")}
          delayClass="delay-100"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(() => {
              const activeUpdatePayload = isDesktop() ? updatePayload : null;
              const installedVersion = String(packageJson.version || "")
                .replace(/^v/i, "")
                .trim();
              const targetUpdateVersion = activeUpdatePayload
                ? String(activeUpdatePayload.version || "")
                    .replace(/^v/i, "")
                    .trim()
                : "";
              const isDevUpdate = Boolean(
                activeUpdatePayload?.isDevChannel || /dev/i.test(targetUpdateVersion)
              );
              const channelSuffix =
                installedVersion === targetUpdateVersion
                  ? ` (${
                      isDevUpdate
                        ? t("release_notes_meta_channel_dev", "Dev")
                        : t("release_notes_meta_channel_stable", "Stable")
                    })`
                  : "";
              return (
                <StatBox
                  label={
                    activeUpdatePayload
                      ? isDevUpdate
                        ? t("sys_stat_dev_update_available", "Dev Build Available")
                        : t("card_update_available", "Update Available")
                      : t("sys_stat_version", "Build Version")
                  }
                  value={
                    activeUpdatePayload && targetUpdateVersion ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span>v{installedVersion}</span>
                        <span className="material-symbols-outlined !text-[16px] text-[var(--success)]">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                        <span className="text-[var(--success)]">
                          v{targetUpdateVersion}
                          {channelSuffix}
                        </span>
                      </span>
                    ) : (
                      `v${installedVersion}`
                    )
                  }
                  icon={
                    activeUpdatePayload
                      ? t("icon_system_update_alt", "system_update_alt")
                      : t("icon_tag", "tag")
                  }
                  iconColorClass={
                    activeUpdatePayload ? "text-[var(--success)]" : "text-[var(--accent)]"
                  }
                  tooltipSubtitle={
                    activeUpdatePayload
                      ? t(
                          "sys_stat_click_to_update",
                          "Click to view release notes and install update"
                        )
                      : t("sys_stat_up_to_date", "Sanctuary OS is up to date")
                  }
                  className={
                    activeUpdatePayload
                      ? "!border-[color-mix(in_srgb,var(--success)_40%,transparent)] hover:!border-[var(--success)]"
                      : ""
                  }
                  onClick={(e: React.MouseEvent<HTMLDivElement>) => {
                    if (!isDesktop()) return;
                    if (e.altKey) {
                      setUpdatePayload({
                        version: "9.9.9",
                        date: new Date().toISOString(),
                        body: "This is a simulated update payload for UI testing.",
                        downloadAndInstall: async () => {
                          console.log("Simulating install...");
                        },
                      } as any);
                    } else if (activeUpdatePayload) {
                      setIsUpdatePanelOpen(true);
                    }
                  }}
                />
              );
            })()}
            <StatBox
              label={t("sys_stat_os_name", "Operating System")}
              value={telemetry?.host_os || navigator.userAgent}
              tooltipSubtitle={telemetry?.host_os || navigator.userAgent}
              icon={t("icon_devices", "devices")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("sys_stat_cores", "Logical Cores")}
              value={
                telemetry ? (
                  <AnimatedNumber
                    value={telemetry.logical_cores}
                    suffix={t("sys_stat_cores_suffix", "Cores")}
                  />
                ) : (
                  t("scanning", "Scanning...")
                )
              }
              icon={t("icon_memory", "memory")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("sys_stat_ram", "Est. Device Memory")}
              value={
                telemetry ? (
                  <AnimatedNumber
                    value={Math.round(telemetry.total_memory / 1024 ** 3)}
                    suffix={t("unit_gb", "GB")}
                  />
                ) : (
                  t("scanning", "Scanning...")
                )
              }
              icon={t("icon_speed", "speed")}
              iconColorClass="text-[var(--success)]"
            />
          </div>
        </UniversalGroup>

        {isDesktop() && (
          <UniversalGroup
            title={t("sys_checks_group_title", "Projection & Folder Safety")}
            icon={t("icon_verified_user", "verified_user")}
            delayClass="delay-150"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <StatBox
                label={t("sys_check_symlink_label", "Symlink Projection")}
                value={
                  hasSymlinkPerms === null
                    ? t("scanning", "Scanning...")
                    : hasSymlinkPerms
                      ? t("enabled", "Enabled")
                      : t("perm_restricted", "Permissions Restricted")
                }
                icon={
                  hasSymlinkPerms === false
                    ? t("icon_warning", "warning")
                    : t("icon_link", "link")
                }
                iconColorClass={
                  hasSymlinkPerms === false
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
                tooltipTitle={t("sys_check_symlink_label", "Symlink Clearance")}
                tooltipSubtitle={
                  hasSymlinkPerms === false
                    ? t(
                        "perm_hover_desc",
                        "Click to permanently unlock cross-drive Symlink permissions via 1-click Windows UAC (no Admin mode needed on future launches)."
                      )
                    : t(
                        "sys_check_symlink_ok_desc",
                        "Cross-drive symlink projection is unlocked."
                      )
                }
                tooltipVariant={hasSymlinkPerms === false ? "warning" : "default"}
                onClick={
                  hasSymlinkPerms === false
                    ? async () => {
                        try {
                          await invoke("open_developer_settings");
                        } finally {
                          const ok = await invoke<boolean>(
                            "check_symlink_permissions"
                          ).catch(() => false);
                          setHasSymlinkPerms(ok);
                        }
                      }
                    : undefined
                }
              />
              <StatBox
                label={t("sys_check_cloud_label", "OneDrive / Cloud Guard")}
                value={
                  cloudSyncGuard.isLoading && !cloudSyncGuard.report
                    ? t("scanning", "Scanning...")
                    : cloudSyncGuard.hasUnconsentedInterference
                      ? t("cloud_guard_status_flagged", "{0} Flagged").replace(
                          "{0}",
                          String(cloudSyncGuard.unconsentedFindings.length)
                        )
                      : cloudSyncGuard.hasInterference
                        ? t("cloud_guard_status_consented", "Allowed (Consented)")
                        : t("cloud_guard_status_clear", "Local Only")
                }
                icon={t("icon_cloud_sync", "cloud_sync")}
                iconColorClass={
                  cloudSyncGuard.hasUnconsentedInterference
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
                tooltipTitle={t("cloud_guard_panel_title", "Cloud-Sync Folder Guard")}
                tooltipSubtitle={t(
                  "sys_check_cloud_click_desc",
                  "Click to inspect OneDrive, iCloud, Dropbox, Google Drive & cloud-sync status or manage folder consent."
                )}
                tooltipVariant={
                  cloudSyncGuard.hasUnconsentedInterference ? "warning" : "default"
                }
                onClick={() => openCloudSyncGuard()}
              />
            </div>
          </UniversalGroup>
        )}

        {isDesktop() && enginePreflight && (
          <UniversalGroup
            title={t("sys_engine_preflight_group", "Engine Preflight & Anti-Cheat Shield")}
            icon={t("icon_shield", "shield")}
            delayClass="delay-150"
          >
            <div className="flex flex-col gap-3">
              <LegacyGameFolderUntanglerCard
                showWhenClean={true}
                onAfterUntangle={() => {
                  invoke("inspect_workspace_engine_preflight", {})
                    .then((rep) => setEnginePreflight(rep))
                    .catch(() => {});
                }}
              />
              <PillarInfoCard
                icon={
                  enginePreflight.anticheat?.requires_offline_guard_or_disarm
                    ? t("icon_gpp_maybe", "gpp_maybe")
                    : t("icon_verified_user", "verified_user")
                }
                iconColorClass={
                  enginePreflight.anticheat?.requires_offline_guard_or_disarm
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
                title={
                  enginePreflight.anticheat?.anticheat_detected
                    ? `${t("anticheat_shield_header", "Anti-Cheat Shield")} (${
                        enginePreflight.anticheat.provider ||
                        t("detected", "Detected")
                      })`
                    : t("sys_root_hook_integrity_title", "Game Root Hook Integrity")
                }
                description={
                  (enginePreflight.anticheat?.dirty_root_hooks?.length || 0) > 0
                    ? `${t(
                        "sys_dirty_root_hooks_desc",
                        "Active native root hooks detected in game directory:"
                      )} ${enginePreflight.anticheat.dirty_root_hooks.join(", ")}`
                    : t(
                        "sys_clean_vanilla_root_desc",
                        "Zero foreign native hooks in game root. Safe for online & vanilla execution."
                      )
                }
                headerAction={
                  (enginePreflight.anticheat?.dirty_root_hooks?.length || 0) > 0 ? (
                    <button
                      type="button"
                      disabled={isPreflightBusy}
                      onClick={async () => {
                        setIsPreflightBusy(true);
                        try {
                          const rep: any = await invoke("disarm_to_pure_vanilla", {});
                          if (rep?.online_safe) {
                            setActiveSetName(null);
                          }
                          setStatus(
                            rep?.message ||
                              t("anticheat_disarmed_ok", "Disarmed to Pure Vanilla.")
                          );
                          const refreshed = await invoke(
                            "inspect_workspace_engine_preflight",
                            {}
                          ).catch(() => null);
                          if (refreshed) setEnginePreflight(refreshed);
                        } catch (e) {
                          setStatus(String(e));
                        } finally {
                          setIsPreflightBusy(false);
                        }
                      }}
                      className="h-8 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_30%,transparent)] disabled:opacity-45 disabled:pointer-events-none text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-all shrink-0"
                    >
                      <span className="material-symbols-outlined !text-[14px] text-[var(--warning)] shrink-0">
                        {t("icon_cleaning_services", "cleaning_services")}
                      </span>
                      <span>
                        {t("anticheat_btn_disarm_vanilla", "Disarm to Pure Vanilla")}
                      </span>
                    </button>
                  ) : undefined
                }
                footerLeft={
                  enginePreflight.anticheat?.offline_launch_args?.length > 0
                    ? `${t("sys_offline_args_label", "Offline Guard Args")}: ${enginePreflight.anticheat.offline_launch_args.join(" ")}`
                    : t("sys_vanilla_baseline_verified", "Baseline Monitored")
                }
                badgeLabel={
                  enginePreflight.anticheat?.online_safe
                    ? t("sys_online_safe_badge", "Online Safe")
                    : t("sys_dirty_root_badge", "Root Hooks Active")
                }
                badgeIcon={
                  enginePreflight.anticheat?.online_safe
                    ? t("icon_check_circle", "check_circle")
                    : t("icon_warning", "warning")
                }
                badgeColorClass={
                  enginePreflight.anticheat?.online_safe
                    ? "text-[var(--success)]"
                    : "text-[var(--warning)]"
                }
              />

              {Array.isArray(enginePreflight.frameworks) &&
                enginePreflight.frameworks.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {enginePreflight.frameworks.map((fw: any) => {
                      const isMissingRequired =
                        !fw.installed && fw.required_by_active_mods;
                      return (
                        <PillarInfoCard
                          key={fw.id}
                          icon={
                            fw.installed
                              ? t("icon_extension", "extension")
                              : isMissingRequired
                                ? t("icon_error", "error")
                                : t("icon_info", "info")
                          }
                          iconColorClass={
                            fw.installed
                              ? "text-[var(--success)]"
                              : isMissingRequired
                                ? "text-[var(--danger)]"
                                : "text-[var(--subtext)]"
                          }
                          title={fw.label}
                          subtitle={
                            fw.installed && fw.matched_path
                              ? fw.matched_path
                              : Array.isArray(fw.expected_paths) &&
                                  fw.expected_paths.length > 0
                                ? fw.expected_paths.join(" • ")
                                : undefined
                          }
                          footerLeft={
                            fw.version_sensitive
                              ? t("sys_fw_patch_sensitive", "Patch-Sensitive")
                              : t("sys_fw_engine_loader", "Engine Loader")
                          }
                          badgeLabel={
                            fw.installed
                              ? t("installed", "Installed")
                              : isMissingRequired
                                ? t("missing", "Missing")
                                : t("optional", "Optional")
                          }
                          badgeIcon={
                            fw.installed
                              ? t("icon_check_circle", "check_circle")
                              : isMissingRequired
                                ? t("icon_warning", "warning")
                                : t("icon_remove_circle_outline", "remove_circle_outline")
                          }
                          badgeColorClass={
                            fw.installed
                              ? "text-[var(--success)]"
                              : isMissingRequired
                                ? "text-[var(--danger)]"
                                : "text-[var(--subtext)]"
                          }
                        />
                      );
                    })}
                  </div>
                )}

              {Array.isArray(enginePreflight.external_tool_pins) &&
                enginePreflight.external_tool_pins.length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    {enginePreflight.external_tool_pins.map((pin: any) => {
                      const leaf =
                        String(pin.executable_path || "")
                          .split(/[\\/]/)
                          .pop() || pin.hook_id;
                      const shortSha = String(pin.sha256 || "").slice(0, 16);
                      return (
                        <PillarInfoCard
                          key={pin.executable_path || pin.hook_id}
                          icon={
                            pin.approved
                              ? t("icon_lock", "lock")
                              : t("icon_gpp_maybe", "gpp_maybe")
                          }
                          iconColorClass={
                            pin.approved
                              ? "text-[var(--success)]"
                              : pin.hash_changed
                                ? "text-[var(--danger)]"
                                : "text-[var(--warning)]"
                          }
                          title={pin.label || leaf}
                          subtitle={`${leaf} • SHA-256: ${shortSha}…`}
                          footerLeft={t("tofu_pin_footer", "TOFU Binary Pin")}
                          badgeLabel={
                            pin.approved
                              ? t("tofu_status_pinned", "SHA-256 Pinned")
                              : pin.hash_changed
                                ? t("tofu_status_changed", "Hash Changed")
                                : t("tofu_status_unpinned", "Approval Needed")
                          }
                          badgeIcon={
                            pin.approved
                              ? t("icon_verified", "verified")
                              : t("icon_warning", "warning")
                          }
                          badgeColorClass={
                            pin.approved
                              ? "text-[var(--success)]"
                              : pin.hash_changed
                                ? "text-[var(--danger)]"
                                : "text-[var(--warning)]"
                          }
                        >
                          <div className="pt-1 flex flex-wrap items-center gap-2">
                            {!pin.approved ? (
                              <ActionButton
                                icon={t("icon_verified", "verified")}
                                label={t("tofu_btn_approve_pin", "Approve & Pin SHA-256")}
                                variant="accent"
                                disabled={isPreflightBusy}
                                onClick={async () => {
                                  setIsPreflightBusy(true);
                                  try {
                                    const cfg: any = await invoke("get_saved_coordinates");
                                    if (cfg?.vault_path) {
                                      await invoke("approve_external_tool_sha256", {
                                        vaultPath: String(cfg.vault_path),
                                        executablePath: String(pin.executable_path),
                                        expectedSha256: String(pin.sha256),
                                      });
                                      const refreshed = await invoke(
                                        "inspect_workspace_engine_preflight",
                                        {}
                                      ).catch(() => null);
                                      if (refreshed) setEnginePreflight(refreshed);
                                    }
                                  } catch (e) {
                                    setStatus(String(e));
                                  } finally {
                                    setIsPreflightBusy(false);
                                  }
                                }}
                              />
                            ) : (
                              <ActionButton
                                icon={t("icon_link_off", "link_off")}
                                label={t("tofu_btn_revoke_pin", "Revoke Pin")}
                                variant="default"
                                disabled={isPreflightBusy}
                                onClick={async () => {
                                  setIsPreflightBusy(true);
                                  try {
                                    const cfg: any = await invoke("get_saved_coordinates");
                                    if (cfg?.vault_path) {
                                      await invoke("revoke_external_tool_sha256", {
                                        vaultPath: String(cfg.vault_path),
                                        executablePath: String(pin.executable_path),
                                      });
                                      const refreshed = await invoke(
                                        "inspect_workspace_engine_preflight",
                                        {}
                                      ).catch(() => null);
                                      if (refreshed) setEnginePreflight(refreshed);
                                    }
                                  } catch (e) {
                                    setStatus(String(e));
                                  } finally {
                                    setIsPreflightBusy(false);
                                  }
                                }}
                              />
                            )}
                          </div>
                        </PillarInfoCard>
                      );
                    })}
                  </div>
                )}
            </div>
          </UniversalGroup>
        )}

        <UniversalGroup
          title={t("sys_info_app_footprint", "Sanctuary OS Footprint")}
          icon={t("icon_memory", "memory")}
          delayClass="delay-200"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <StatBox
              label={t("sys_stat_cpu", "CPU")}
              value={
                appFootprint ? (
                  <AnimatedNumber value={appFootprint.cpu_usage} suffix="%" />
                ) : (
                  t("scanning", "Scanning...")
                )
              }
              icon={t("icon_speed", "speed")}
              iconColorClass="text-[var(--warning)]"
            />
            <StatBox
              label={t("sys_stat_app_memory", "Memory")}
              value={
                appFootprint ? (
                  (() => {
                    const s = parseBytes(appFootprint.memory_used);
                    return <AnimatedNumber value={s.val} suffix={s.unit} />;
                  })()
                ) : (
                  t("scanning", "Scanning...")
                )
              }
              tooltipSubtitle={
                appFootprint
                  ? `${t("sys_stat_working_set", "Working Set")}: ${(() => {
                      const s = parseBytes(appFootprint.memory_used);
                      return `${s.val} ${s.unit}`;
                    })()} / ${t("sys_stat_private_set", "Private Bytes")}: ${(() => {
                      const s = parseBytes(appFootprint.memory_private);
                      return `${s.val} ${s.unit}`;
                    })()}`
                  : undefined
              }
              icon={t("icon_memory", "memory")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("sys_stat_disk_io", "Disk I/O")}
              value={
                appFootprint ? (
                  (() => {
                    const s = parseBytes(
                      (appFootprint.disk_read_speed || 0) + (appFootprint.disk_write_speed || 0),
                    );
                    return <AnimatedNumber value={s.val} suffix={`${s.unit}/s`} />;
                  })()
                ) : (
                  t("scanning", "Scanning...")
                )
              }
              tooltipSubtitle={
                appFootprint
                  ? `${t("sys_stat_total_disk_read", "Disk Read")}: ${(() => {
                      const s = parseBytes(appFootprint.disk_read_speed);
                      return `${s.val} ${s.unit}/s`;
                    })()} / ${t("sys_stat_total_disk_write", "Disk Write")}: ${(() => {
                      const s = parseBytes(appFootprint.disk_write_speed);
                      return `${s.val} ${s.unit}/s`;
                    })()}`
                  : undefined
              }
              icon={t("icon_swap_vert", "swap_vert")}
              iconColorClass="text-[var(--success)]"
            />
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("sys_info_storage", "Storage & Vault")}
          icon={t("icon_storage", "storage")}
          delayClass="delay-300"
        >
          <div className="grid grid-cols-2 gap-3">
            <StatBox
              label={t("sys_stat_usage", "Local Storage Used")}
              value={
                telemetry ? (
                  (() => {
                    const used = parseBytes(telemetry.disk_used);
                    const total = parseBytes(telemetry.disk_total);
                    return `${used.val} ${used.unit} / ${total.val} ${total.unit}`;
                  })()
                ) : (
                  t("scanning", "Scanning...")
                )
              }
              icon={t("icon_data_usage", "data_usage")}
              iconColorClass="text-[var(--accent)]"
            />

            {vaultSize !== null && (
              <>
                <StatBox
                  label={t("sys_stat_vault", "{Vault} Footprint")}
                  value={(() => {
                    const s = parseBytes(vaultSize);
                    return <AnimatedNumber value={s.val} suffix={s.unit} />;
                  })()}
                  icon={t("icon_folder_special", "folder_special")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("term_mods", "Vault")}
                  value={(() => {
                    const s = parseBytes(artifactsSize || 0);
                    return <AnimatedNumber value={s.val} suffix={s.unit} />;
                  })()}
                  icon={t("icon_inventory_2", "inventory_2")}
                  iconColorClass="text-[var(--success)]"
                />
                <StatBox
                  label={t("sys_stat_data", "Data Matrix")}
                  value={(() => {
                    const s = parseBytes(dataSize || 0);
                    return <AnimatedNumber value={s.val} suffix={s.unit} />;
                  })()}
                  icon={t("icon_database", "database")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("filter_dev", "Sandbox")}
                  value={(() => {
                    const s = parseBytes(sandboxSize || 0);
                    return <AnimatedNumber value={s.val} suffix={s.unit} />;
                  })()}
                  icon={t("icon_science", "science")}
                  iconColorClass="text-[var(--warning)]"
                />
                <StatBox
                  label={t("term_backups", "Time Capsule")}
                  value={(() => {
                    const s = parseBytes(timeCapsuleSize || 0);
                    return <AnimatedNumber value={s.val} suffix={s.unit} />;
                  })()}
                  icon={t("icon_history", "history")}
                  iconColorClass="text-[var(--accent)]"
                />
              </>
            )}
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
