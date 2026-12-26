import { useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { supabaseServices } from "../lib/supabase-services";
import { tauriBridge } from "../lib/tauri-bridge";
import { useModalStore } from "../store/modalStore";
import { useStore } from "../store";
import { supabase, hasActiveGameDatabase } from "../supabase";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../utils/envUtils";
import {
  evaluateDefconBackupPlan,
  findMatchingWorldSnapshotForBuild,
  type DefconBackupEvaluationResult,
} from "../side-panels/TimeCapsuleOverviewDrawers";
import {
  dispatchSanctuaryNotification,
  getNotificationMode,
  clearDeliveredNotification,
  syncCrossDeviceNotificationState,
} from "../utils/notificationHelper";
import { clearDefconSnapshotGap, recordDefconSnapshotGap } from "../utils/defconSnapshotGap";

const MAX_HANDLED_INCIDENTS = 30;
const AUDIT_NET_DEDUP_WINDOW_MS = 2 * 60 * 1000;

function normalizeWorkspaceDefconScope(rawWorkspaceId?: string | null): string {
  const cleaned = String(rawWorkspaceId || "").trim().toLowerCase();
  if (!cleaned || cleaned === "default_workspace" || cleaned === "default_schema") {
    return "";
  }
  return cleaned;
}

function readHandledIncidents(wsScope: string): string[] {
  try {
    const raw = localStorage.getItem(`sanctuary_defcon_handled_incidents_${wsScope}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function recordHandledIncidents(wsScope: string, ids: string[]) {
  if (!ids.length) return;
  try {
    const existing = readHandledIncidents(wsScope);
    const merged = Array.from(new Set([...existing, ...ids])).slice(-MAX_HANDLED_INCIDENTS);
    localStorage.setItem(
      `sanctuary_defcon_handled_incidents_${wsScope}`,
      JSON.stringify(merged)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function parseIncidentEpochMs(incidentId: string): number {
  const sep = incidentId.indexOf(":");
  if (sep < 0) return 0;
  const tail = incidentId.slice(sep + 1);
  const parsed = Date.parse(tail);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanVersionString(raw: unknown): string {
  return String(raw || "")
    .trim()
    .replace(/^v(?=\d)/i, "")
    .replace(/[^0-9A-Za-z.+-]/g, "");
}

export function useDefconRadar(
  t: (key: string, fallback?: string) => string,
  askCustom: any,
  triggerPrePatchSnapshot: any,
  triggerFullEngineBackup: any
) {
  const {
    isPatchDetected,
    setIsPatchDetected,
    defconLevel,
    setDefconLevel,
    activeWorkspaceId,
    isGameDatabasesSynced,
    activeGameSchema,
  } = useStore(
    useShallow((s) => ({
      isPatchDetected: s.isPatchDetected,
      setIsPatchDetected: s.setIsPatchDetected,
      defconLevel: s.defconLevel,
      setDefconLevel: s.setDefconLevel,
      activeWorkspaceId: s.activeWorkspaceId,
      isGameDatabasesSynced: s.isGameDatabasesSynced,
      activeGameSchema: s.activeGameSchema,
    }))
  );
  const { showDefconAlert, setShowDefconAlert } = useModalStore(
    useShallow((s) => ({
      showDefconAlert: s.showDefconAlert,
      setShowDefconAlert: s.setShowDefconAlert,
    }))
  );

  const evaluatingRef = useRef(false);
  const promptOpenForScopeRef = useRef<string | null>(null);
  const tRef = useRef(t);
  const askCustomRef = useRef(askCustom);
  const prePatchSnapshotRef = useRef(triggerPrePatchSnapshot);
  const fullEngineBackupRef = useRef(triggerFullEngineBackup);

  tRef.current = t;
  askCustomRef.current = askCustom;
  prePatchSnapshotRef.current = triggerPrePatchSnapshot;
  fullEngineBackupRef.current = triggerFullEngineBackup;

  useEffect(() => {
    const wsScope = normalizeWorkspaceDefconScope(activeWorkspaceId);
    if (!wsScope) {
      setIsPatchDetected(false);
      setShowDefconAlert(false);
      return;
    }

    let cancelled = false;
    const baseNotifId = `defcon:${wsScope}:level_1`;

    const dispatchOsOrAppNotification = async (incidentId: string) => {
      const mode = getNotificationMode("defcon", wsScope);
      if (mode === "NONE") return;
      const activeSession = useStore.getState().session;
      if (activeSession?.user?.id) {
        await syncCrossDeviceNotificationState(activeSession);
      }
      if (cancelled) return;
      dispatchSanctuaryNotification({
        uniqueId: `${baseNotifId}:${incidentId}`,
        category: "defcon",
        spokeId: wsScope,
        title: tRef.current(
          "notif_defcon_os_title",
          "Game Patch Detected — Safety Lockdown"
        ),
        body: tRef.current(
          "notif_defcon_os_body",
          "A new game update was detected. Sanctuary OS has engaged safety protocols to protect your {mods} and saves."
        ),
        data: { type: "defcon", workspaceId: activeWorkspaceId },
      });
    };

    const runConfiguredDefconBackups = async (
      config: any,
      plan?: DefconBackupEvaluationResult
    ) => {
      const backupTarget = Number(config?.defcon_backup_target ?? 0);
      const state = useStore.getState();
      const hasWorldPath = Boolean(
        (state.docsPath || config?.docs_path || config?.user_data_path) &&
          config?.vault_path
      );
      const hasEnginePath = Boolean(config?.live_path && config?.vault_path);
      if (!hasWorldPath && !hasEnginePath) return;

      const runWorld = plan
        ? plan.needWorldBackup
        : backupTarget === 1
          ? hasWorldPath
          : backupTarget === 2
            ? !hasEnginePath && hasWorldPath
            : hasWorldPath;
      const runEngine = plan
        ? plan.needEngineBackup
        : backupTarget === 2
          ? hasEnginePath
          : backupTarget === 1
            ? !hasWorldPath && hasEnginePath
            : hasEnginePath;

      if (!runWorld && !runEngine) return;

      useModalStore.getState().setCompletedBackups([]);
      useModalStore.getState().setIsDefconBackupSession(true);
      setShowDefconAlert(true);

      if (runWorld) {
        await prePatchSnapshotRef.current(true);
      }
      if (runEngine) {
        await fullEngineBackupRef.current(true);
      }

      if (useModalStore.getState().completedBackups.length === 0) {
        setShowDefconAlert(false);
        useModalStore.getState().setIsDefconBackupSession(false);
        return;
      }

      const nowStr = String(Date.now());
      // Post-Dev.21 Audit §3.4: an Engine Core snapshot for this build closes any standing "No Pre-Patch Snapshot" gap
      if (runEngine || plan?.engineAlreadySealedForBuild) {
        clearDefconSnapshotGap(wsScope);
      }
      try {
        localStorage.setItem(`sanctuary_defcon_backup_done_${wsScope}`, "true");
        localStorage.setItem(`sanctuary_defcon_last_backup_at_${wsScope}`, nowStr);
        localStorage.setItem("sanctuary_defcon_backup_done", "true");
      } catch {
        // Ignore storage errors
      }
    };

    const inspectWorkspaceBackupReadiness = async (
      config: any,
      knownDiskVer?: string,
      source:
        | "active_defcon"
        | "missed_defcon"
        | "local_patch"
        | "silent_hotfix"
        | "pending_update" = "active_defcon"
    ): Promise<{
      resolvedDiskVer: string;
      resolvedBuildFp: string;
      plan: DefconBackupEvaluationResult;
    }> => {
      const state = useStore.getState();
      const docsDir =
        state.docsPath || config?.docs_path || config?.user_data_path || "";
      const vaultDir = String(config?.vault_path || "").trim();
      const hasWorldPath = Boolean(docsDir && vaultDir);
      const hasEnginePath = Boolean(config?.live_path && vaultDir);

      let resolvedDiskVer = cleanVersionString(
        knownDiskVer || state.selectedVersion || ""
      );
      let resolvedBuildFp = "";

      if (!resolvedDiskVer && config?.live_path) {
        const rip = await tauriBridge
          .inspectLocalGameBuildRip(
            config.live_path,
            state.activeGameSchema,
            docsDir,
            vaultDir
          )
          .catch(() => null);
        if (rip?.game_version) {
          resolvedDiskVer = cleanVersionString(rip.game_version);
        }
        if (rip?.build_fingerprint) {
          resolvedBuildFp = String(rip.build_fingerprint).trim();
        }
      }

      const freshBackups: any[] = vaultDir
        ? await invoke<any[]>("get_backups", { vaultPath: vaultDir }).catch(
            () => state.backupList || []
          )
        : state.backupList || [];

      let worldHasLiveDrift: boolean | null = null;
      const matchingWorldName = findMatchingWorldSnapshotForBuild(
        freshBackups,
        resolvedDiskVer
      );
      if (matchingWorldName && hasWorldPath && vaultDir) {
        const diffs: any[] | null = await invoke<any[]>("diff_backup", {
          vaultPath: vaultDir,
          docsPath: docsDir,
          backupName: matchingWorldName,
        }).catch(() => null);
        if (Array.isArray(diffs)) {
          worldHasLiveDrift = diffs.some(
            (d: any) =>
              !String(d?.path || "")
                .split("/")
                .some((p: string) => p.startsWith(".")) &&
              d?.status !== "Identical"
          );
        }
      }

      const plan = evaluateDefconBackupPlan({
        backupList: freshBackups,
        currentDiskVer: resolvedDiskVer,
        source,
        backupTarget: Number(config?.defcon_backup_target ?? 0),
        hasWorldPath,
        hasEnginePath,
        worldHasLiveDrift,
      });

      return { resolvedDiskVer, resolvedBuildFp, plan };
    };

    const executeDesktopDefconProtocol = async (opts: {
      incidentIds: string[];
      source: "active_defcon" | "missed_defcon" | "local_patch" | "silent_hotfix" | "pending_update";
      currentDiskVer?: string;
      currentBuildFp?: string;
      atRiskFilesCount?: number;
      latestAuditCreatedAt?: string;
    }) => {
      const {
        incidentIds,
        source,
        currentDiskVer,
        currentBuildFp,
        atRiskFilesCount = 0,
        latestAuditCreatedAt,
      } = opts;
      if (!incidentIds.length || cancelled) return;

      if (!isDesktop()) {
        // Web/PWA: surface status & notification without consuming Desktop open action
        dispatchOsOrAppNotification(incidentIds[0]);
        return;
      }

      const config: any = await tauriBridge.getSavedCoordinates().catch(() => null);
      if (cancelled || !config) return;

      const state = useStore.getState();
      const hasConfiguredPaths = Boolean(
        config.vault_path &&
          (config.live_path ||
            state.docsPath ||
            config.docs_path ||
            config.user_data_path)
      );
      if (!hasConfiguredPaths) {
        // Defer handling until workspace directories are configured
        return;
      }

      // Offline Local Sandbox Workspaces (`sandbox_*`) never auto-hijack the UI with background DEFCON patch alerts
      if (
        config.is_local_sandbox === true ||
        String(config.id || activeWorkspaceId || "")
          .trim()
          .toLowerCase()
          .startsWith("sandbox_")
      ) {
        return;
      }

      // 0 = Lone Wolf (No Alert), 1 = Alert & Ask First (Default), 2 = Explicit Opt-In Auto Backup on Open
      const agency = Number(config.engine_agency_level ?? 1);

      const { resolvedDiskVer, resolvedBuildFp, plan } =
        await inspectWorkspaceBackupReadiness(config, currentDiskVer, source);
      if (cancelled) return;

      const effectiveVer = resolvedDiskVer || currentDiskVer || "";
      const effectiveFp = currentBuildFp || resolvedBuildFp || "";

      const finalizeIncidentState = () => {
        recordHandledIncidents(wsScope, incidentIds);
        try {
          if (effectiveVer) {
            localStorage.setItem(
              `sanctuary_defcon_known_version_${wsScope}`,
              effectiveVer
            );
          }
          if (effectiveFp) {
            localStorage.setItem(
              `sanctuary_defcon_known_build_fp_${wsScope}`,
              effectiveFp
            );
          }
          const stamp =
            latestAuditCreatedAt || new Date(Date.now() + 15_000).toISOString();
          localStorage.setItem(`sanctuary_defcon_last_checked_at_${wsScope}`, stamp);
        } catch {
          // Ignore storage errors
        }
      };

      if (agency === 0) {
        // LONE WOLF: Zero alerts, zero toasts, zero modals — but keep a silent, persistent gap marker so the
        // {Backups} view can show "No Pre-Patch Snapshot" until this build is indexed (Post-Dev.21 Audit §3.4).
        finalizeIncidentState();
        if (plan.alreadyFullyProtected) {
          clearDefconSnapshotGap(wsScope);
        } else {
          recordDefconSnapshotGap(wsScope, {
            version: effectiveVer,
            buildFingerprint: effectiveFp,
            reason: "lone_wolf",
          });
        }
        return;
      }

      // Smart Version-Aware Skip: If the current patch was already indexed in Time Capsule
      // when it first dropped (and saves have zero unindexed drift), never waste the user's time!
      if (plan.alreadyFullyProtected) {
        finalizeIncidentState();
        clearDefconSnapshotGap(wsScope);
        try {
          localStorage.setItem(`sanctuary_defcon_backup_done_${wsScope}`, "true");
          localStorage.setItem("sanctuary_defcon_backup_done", "true");
        } catch {}
        useStore.getState().pushStatus?.(
          tRef
            .current(
              "defcon_already_sealed_toast",
              "DEFCON Shield: Build {0} is already indexed in {Backups}. Let your launcher update normally when the patch lands."
            )
            .replace(
              "{0}",
              plan.cleanDiskVersionLabel || tRef.current("active", "Active")
            ),
          "info"
        );
        return;
      }

      dispatchOsOrAppNotification(incidentIds[0]);

      if (agency === 1) {
        // ALERT ON DESKTOP OPEN (or live DEFCON)
        if (promptOpenForScopeRef.current === wsScope) return;
        promptOpenForScopeRef.current = wsScope;

        const verDisplay =
          plan.cleanDiskVersionLabel ||
          (effectiveVer ? `v.${effectiveVer}` : tRef.current("active", "Current"));

        const promptMessage =
          source === "local_patch"
            ? tRef
                .current(
                  "defcon_prompt_new_patch_landed",
                  "Update {0} has landed on disk.\n\nIndex {0} pointers in {Backups} now (~9s, zero data copying) so you never have to redownload this patch when swapping versions?"
                )
                .replace(/\{0\}/g, verDisplay)
            : source === "silent_hotfix"
              ? tRef.current(
                  "defcon_prompt_silent_hotfix",
                  "A silent game binary hotfix was detected on disk via RIP Build Fingerprinting (unchanged version string).\n\nIndex the updated pointers in {Backups} now?"
                )
              : plan.engineAlreadySealedForBuild && plan.needWorldBackup
                ? tRef
                    .current(
                      "defcon_prompt_world_only_engine_ready",
                      "DEFCON Patch Alert: Engine Core {0} is already indexed in {Backups}.\n\nSeal your latest World State save progress now before letting your launcher install the update?"
                    )
                    .replace("{0}", verDisplay)
                : source === "missed_defcon"
                  ? tRef
                      .current(
                        "defcon_prompt_missed_alert",
                        "A DEFCON 1 patch alert was issued while Sanctuary OS was closed.\n\nIndex build {0} in {Backups} now before updating?"
                      )
                      .replace("{0}", verDisplay)
                  : source === "pending_update"
                    ? atRiskFilesCount > 0
                      ? tRef.current(
                          "defcon_prompt_pending_update_at_risk",
                          "A pending storefront update is staged on disk, and deployed {mod} hooks sit in its path.\n\nIndex your current build in {Backups} first, then let your launcher update normally?"
                        )
                      : tRef.current(
                          "defcon_prompt_pending_update",
                          "A pending storefront game update is queued on disk.\n\nIndex your current build in {Backups} first, then let your launcher install the update?"
                        )
                    : tRef
                        .current(
                          "defcon_prompt_patch_detected",
                          "DEFCON Patch Alert: Index your current build ({0}) pointers in {Backups} now, then let your game launcher update normally?"
                        )
                        .replace("{0}", verDisplay);

        try {
          const proceed = await askCustomRef.current(
            promptMessage,
            false,
            tRef.current("defcon_btn_backup", "Backup"),
            tRef.current("defcon_btn_skip", "Skip"),
            true,
            tRef.current("tile_global_alert", "Global Alert")
          );
          finalizeIncidentState();
          try {
            localStorage.setItem(
              `sanctuary_defcon_intercept_shown_${wsScope}`,
              "true"
            );
            localStorage.setItem("sanctuary_defcon_intercept_shown", "true");
          } catch {}

          if (proceed && !cancelled) {
            await runConfiguredDefconBackups(config, plan);
          } else if (!proceed) {
            // Dismissed once: DEFCON will not re-prompt for this incident, so record the standing gap instead.
            recordDefconSnapshotGap(wsScope, {
              version: effectiveVer,
              buildFingerprint: effectiveFp,
              reason: "dismissed",
            });
          }
        } finally {
          if (promptOpenForScopeRef.current === wsScope) {
            promptOpenForScopeRef.current = null;
          }
        }
        return;
      }

      // AUTO BACKUP ON DESKTOP OPEN (agency === 2)
      finalizeIncidentState();
      await runConfiguredDefconBackups(config, plan);
    };

    const evaluateDefconState = async () => {
      if (evaluatingRef.current || cancelled) return;
      evaluatingRef.current = true;

      try {
        const handledSet = new Set(readHandledIncidents(wsScope));
        const pendingIncidentIds: string[] = [];
        let primarySource:
          | "active_defcon"
          | "missed_defcon"
          | "local_patch"
          | "silent_hotfix"
          | "pending_update" = "active_defcon";
        let currentDiskVer = "";
        let currentBuildFp = "";
        let atRiskFilesCount = 0;
        let latestAuditCreatedAt = "";
        let networkActiveLockdown = false;

        // 1. 100% Offline local disk RIP engine build, silent hotfix, pending storefront update & clean vanilla baseline check (Desktop)
        if (isDesktop()) {
          const config: any = await tauriBridge
            .getSavedCoordinates()
            .catch(() => null);
          if (config?.live_path) {
            const activeSchema = useStore.getState().activeGameSchema;
            const docsDir = config.docs_path || config.user_data_path || "";
            const vaultDir = config.vault_path || "";
            const ripReport = await tauriBridge
              .inspectLocalGameBuildRip(
                config.live_path,
                activeSchema,
                docsDir,
                vaultDir
              )
              .catch(() => null);

            const rawVer =
              ripReport?.game_version ||
              (await tauriBridge
                .ripGameVersion(config.live_path, activeSchema, docsDir)
                .catch(() => ""));
            currentDiskVer = cleanVersionString(rawVer);
            currentBuildFp = String(ripReport?.build_fingerprint || "").trim();

            const prevKnownVer =
              localStorage.getItem(`sanctuary_defcon_known_version_${wsScope}`) ||
              "";
            const prevKnownFp =
              localStorage.getItem(`sanctuary_defcon_known_build_fp_${wsScope}`) ||
              "";

            if (!prevKnownVer && currentDiskVer) {
              try {
                localStorage.setItem(
                  `sanctuary_defcon_known_version_${wsScope}`,
                  currentDiskVer
                );
              } catch {}
            }
            if (!prevKnownFp && currentBuildFp) {
              try {
                localStorage.setItem(
                  `sanctuary_defcon_known_build_fp_${wsScope}`,
                  currentBuildFp
                );
              } catch {}
            }

            // Ensure Clean Vanilla File Baseline exists locally for offline integrity & external tool output isolation.
            // Gate the 15,000-file SHA-256 disk walk behind `currentBuildFp` so normal boots do 0 MB/s disk IO
            // unless the game executable/depot fingerprint actually changed or baseline was never verified.
            if (vaultDir && currentBuildFp && !ripReport?.pending_update?.update_pending) {
              const baselineFpKey = `sanctuary_vanilla_baseline_fp_${wsScope}`;
              let lastVerifiedBaselineFp: string | null = null;
              try {
                lastVerifiedBaselineFp = localStorage.getItem(baselineFpKey);
              } catch {}

              if (lastVerifiedBaselineFp !== currentBuildFp) {
                tauriBridge
                  .captureOrVerifyVanillaBaseline(
                    config.live_path,
                    vaultDir,
                    activeSchema,
                    docsDir,
                    false
                  )
                  .then((rep) => {
                    if (rep?.build_fingerprint && rep.status !== "drift_detected") {
                      try {
                        localStorage.setItem(baselineFpKey, rep.build_fingerprint);
                      } catch {}
                    }
                  })
                  .catch(() => null);
              }
            }

            // Always surface new version landings (`prevKnownVer -> currentDiskVer`) so the user indexes
            // the new patch pointers right away and never has to redownload the patch when swapping versions!
            // `evaluateDefconBackupPlan` automatically skips redundant work if `currentDiskVer` was already indexed
            // (for example, right after swapping pointers back to an already-sealed earlier build!).
            if (
              prevKnownVer &&
              currentDiskVer &&
              prevKnownVer !== currentDiskVer
            ) {
              const verIncident = `local_ver:${prevKnownVer}->${currentDiskVer}`;
              if (!handledSet.has(verIncident)) {
                pendingIncidentIds.push(verIncident);
                primarySource = "local_patch";
              }
            } else if (
              prevKnownFp &&
              currentBuildFp &&
              prevKnownFp !== currentBuildFp
            ) {
              // Silent hotfix: game binary/depot changed on disk without updating .exe FileVersion string!
              const fpIncident = `local_hotfix:${prevKnownFp}->${currentBuildFp}`;
              if (!handledSet.has(fpIncident)) {
                pendingIncidentIds.push(fpIncident);
                primarySource = "silent_hotfix";
              }
            }

            // Pre-update readiness check: inspect pending Steam/Epic update on disk before it installs
            if (ripReport?.pending_update?.update_pending) {
              const pu = ripReport.pending_update;
              atRiskFilesCount = Array.isArray(pu.at_risk_deployed_files)
                ? pu.at_risk_deployed_files.length
                : 0;
              const pendingTag =
                pu.target_build_id ||
                pu.current_build_id ||
                String(pu.bytes_to_download || pu.state_flags || "queued");
              const pendingIncident = `local_pending:${pu.storefront}:${pendingTag}`;
              if (!handledSet.has(pendingIncident)) {
                pendingIncidentIds.push(pendingIncident);
                if (pendingIncidentIds.length === 1) {
                  primarySource = "pending_update";
                }
              }
            }
          }
        }

        // 2. Cloud Spoke DEFCON check (Active DEFCON 1 + Missed DEFCON 1 while closed)
        const canQueryCloud =
          typeof navigator !== "undefined" &&
          navigator.onLine &&
          localStorage.getItem("sanctuary_local_only") !== "true" &&
          hasActiveGameDatabase();

        if (canQueryCloud) {
          try {
            const { data: netStatus } = await supabase
              .from("global_network_status")
              .select("id, defcon_level, updated_at")
              .maybeSingle();

            if (netStatus && !cancelled) {
              const lvl = Number(netStatus.defcon_level ?? 5);
              setDefconLevel(lvl);

              if (lvl < 5) {
                networkActiveLockdown = true;
                const activeIncidentId = `net_active:${
                  netStatus.updated_at || `lvl_${lvl}`
                }`;
                if (!handledSet.has(activeIncidentId)) {
                  pendingIncidentIds.unshift(activeIncidentId);
                  primarySource = "active_defcon";
                }
              } else {
                clearDeliveredNotification(baseNotifId);
                try {
                  localStorage.removeItem(
                    `sanctuary_defcon_backup_done_${wsScope}`
                  );
                  localStorage.removeItem(
                    `sanctuary_defcon_intercept_shown_${wsScope}`
                  );
                  localStorage.removeItem("sanctuary_defcon_backup_done");
                  localStorage.removeItem("sanctuary_defcon_intercept_shown");
                } catch {}
              }
            }

            // Check if DEFCON 1 was triggered & stood down while Desktop was closed
            if (isDesktop() && !cancelled) {
              const lastCheckedKey = `sanctuary_defcon_last_checked_at_${wsScope}`;
              const lastCheckedIso = localStorage.getItem(lastCheckedKey);

              if (!lastCheckedIso) {
                // Seed baseline on first-ever boot of this workspace so historical logs aren't replayed
                try {
                  localStorage.setItem(lastCheckedKey, new Date().toISOString());
                } catch {}
              } else {
                const { data: missedRows } = await supabase
                  .from("audit_logs")
                  .select("id, created_at, action")
                  .eq("target_table", "global_network_status")
                  .ilike("action", "%Triggered%DEFCON%")
                  .gt("created_at", lastCheckedIso)
                  .order("created_at", { ascending: false })
                  .limit(1);

                if (Array.isArray(missedRows) && missedRows.length > 0) {
                  const row = missedRows[0];
                  latestAuditCreatedAt = String(row.created_at || "");
                  const auditMs = Date.parse(latestAuditCreatedAt) || 0;
                  const missedIncidentId = `net_missed:${
                    row.id || latestAuditCreatedAt
                  }`;

                  // Deduplicate if this audit row corresponds to an already-handled live net_active event
                  const matchesHandledNetEvent = Array.from(handledSet).some(
                    (id) => {
                      if (!id.startsWith("net_active:")) return false;
                      const netMs = parseIncidentEpochMs(id);
                      return (
                        netMs > 0 &&
                        auditMs > 0 &&
                        Math.abs(auditMs - netMs) < AUDIT_NET_DEDUP_WINDOW_MS
                      );
                    }
                  );

                  if (matchesHandledNetEvent) {
                    recordHandledIncidents(wsScope, [missedIncidentId]);
                    try {
                      localStorage.setItem(
                        lastCheckedKey,
                        latestAuditCreatedAt || new Date().toISOString()
                      );
                    } catch {}
                  } else if (!handledSet.has(missedIncidentId)) {
                    pendingIncidentIds.push(missedIncidentId);
                    if (!networkActiveLockdown) {
                      primarySource = "missed_defcon";
                    }
                  }
                } else {
                  try {
                    localStorage.setItem(
                      lastCheckedKey,
                      new Date().toISOString()
                    );
                  } catch {}
                }
              }
            }
          } catch (err) {
            console.error("Failed to evaluate cloud DEFCON status", err);
          }
        }

        if (cancelled) return;

        if (networkActiveLockdown || pendingIncidentIds.length > 0) {
          setIsPatchDetected(true);
        } else {
          setIsPatchDetected(false);
        }

        if (pendingIncidentIds.length > 0) {
          await executeDesktopDefconProtocol({
            incidentIds: pendingIncidentIds,
            source: primarySource,
            currentDiskVer,
            currentBuildFp,
            atRiskFilesCount,
            latestAuditCreatedAt,
          });
        }
      } finally {
        evaluatingRef.current = false;
      }
    };

    evaluateDefconState();

    const interval = setInterval(evaluateDefconState, 3600000);
    const handleOnline = () => {
      evaluateDefconState();
    };
    window.addEventListener("online", handleOnline);

    let defconSub: any = null;
    if (
      typeof navigator !== "undefined" &&
      navigator.onLine &&
      localStorage.getItem("sanctuary_local_only") !== "true" &&
      hasActiveGameDatabase()
    ) {
      defconSub = supabaseServices.subscribeToDefcon((payload: any) => {
        if (cancelled) return;
        const newLevel = Number(payload.new?.defcon_level ?? 5);
        if (newLevel < 5) {
          setIsPatchDetected(true);
          setDefconLevel(newLevel);
          const liveIncidentId = `net_active:${
            payload.new?.updated_at || new Date().toISOString()
          }`;
          const handled = new Set(readHandledIncidents(wsScope));
          if (!handled.has(liveIncidentId)) {
            executeDesktopDefconProtocol({
              incidentIds: [liveIncidentId],
              source: "active_defcon",
              latestAuditCreatedAt: new Date(Date.now() + 15_000).toISOString(),
            }).catch(console.error);
          }
        } else {
          setIsPatchDetected(false);
          setDefconLevel(newLevel || 5);
          setShowDefconAlert(false);
          clearDeliveredNotification(baseNotifId);
          try {
            localStorage.removeItem(`sanctuary_defcon_backup_done_${wsScope}`);
            localStorage.removeItem(
              `sanctuary_defcon_intercept_shown_${wsScope}`
            );
            localStorage.removeItem("sanctuary_defcon_backup_done");
            localStorage.removeItem("sanctuary_defcon_intercept_shown");
          } catch {}
        }
      });
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("online", handleOnline);
      if (defconSub) defconSub.unsubscribe();
    };
  }, [activeWorkspaceId, isGameDatabasesSynced, activeGameSchema?.id]);

  return {
    isPatchDetected,
    defconLevel,
    showDefconAlert,
    setShowDefconAlert,
    setDefconLevel,
  };
}
