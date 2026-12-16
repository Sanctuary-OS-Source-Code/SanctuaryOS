import { useState, useEffect, useMemo, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../LexiconContext";
import {
  ViewHeader,
  CustomDropdown,
  CustomDatePicker,
  DashboardStatTile,
  HoverTabDrawer,
  VerticalTabButton,
  ActionPill,
  ActionButton,
  HoverTooltip,
} from "../shared";
import { TimeCapsuleSidePanel } from "../side-panels/TimeCapsuleSidePanels";
import {
  analyzeTimeCapsuleBackups,
  TimeCapsuleDefconShieldSidePanel,
  TimeCapsuleDuplicatesSidePanel,
} from "../side-panels/TimeCapsuleOverviewDrawers";
import { useModalStore } from "../store/modalStore";
import {
  CommandScreenBody,
  CommandScreenLayout,
  CommandScreenMain,
  CommandScreenMetricTile,
  CommandScreenQuickLink,
  CommandScreenSidebar,
  StatTileCarousel,
} from "../hub-components/SharedCommandScreenLayout";
import {
  formatOverviewTabMeta,
  HubOverviewSection,
} from "../components/universal/UniversalLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import { openSanctuaryContextMenu } from "../shared-components/ContextMenu";
import { VAULT_CHIP_CLASS } from "../shared-components/constants";
import { useStore } from "../store";
import { tauriBridge } from "../lib/tauri-bridge";
import { formatSanctuaryDate } from "../utils/dateUtils";
import { isDesktop } from "../utils/envUtils";

export default function TimeCapsule({
  selectedVersion,
  triggerPrePatchSnapshot,
  triggerFullEngineBackup,
  restoreGameBackup,
  deleteBackup,
  backupList,
  getBackupSignature,
}: any) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const defconLevel = useStore((s) => s.defconLevel);
  const isPatchDetected = useStore((s) => s.isPatchDetected);
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const storeDocsPath = useStore((s) => s.docsPath);
  const showDefconAlert = useModalStore((s) => s.showDefconAlert);

  const [isSidePanelOpen, setIsSidePanelOpen] = useState(false);
  const [isDuplicatesDrawerOpen, setIsDuplicatesDrawerOpen] = useState(false);
  const [isDefconDrawerOpen, setIsDefconDrawerOpen] = useState(false);
  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState<
    string | null
  >(null);
  const [confirmDeleteBackup, setConfirmDeleteBackup] = useState<string | null>(
    null
  );
  const [confirmSealWorld, setConfirmSealWorld] = useState<boolean>(false);
  const [confirmSealEngine, setConfirmSealEngine] = useState<boolean>(false);
  const [confirmDualSeal, setConfirmDualSeal] = useState<boolean>(false);
  const [config, setConfig] = useState<any>(null);
  const [ripReport, setRipReport] = useState<any>(null);
  const [selectedBackupForInspection, setSelectedBackupForInspection] =
    useState<string | null>(null);

  const handleDeleteBackupAndScanOrphans = (backupName: string) => {
    if (!deleteBackup) return;
    deleteBackup(backupName);
    if (!isDesktop() || !String(backupName || "").startsWith("Engine_Core")) {
      return;
    }
    setTimeout(async () => {
      try {
        const store = useStore.getState();
        const vaultPath = store.vaultPath;
        if (!vaultPath || vaultPath === "web") return;
        const protectedHashes = new Set<string>();
        for (const bp of store.playSets || []) {
          if (bp?.modHashes && typeof bp.modHashes === "object") {
            Object.values(bp.modHashes).forEach((h: any) => {
              if (typeof h === "string" && h.trim()) {
                protectedHashes.add(h.trim().toLowerCase());
              }
            });
          }
        }
        const report: any = await invoke("scan_orphaned_mod_archives", {
          vaultPath,
          liveGameVersion: String(selectedVersion || store.selectedVersion || ""),
          protectedHashes: Array.from(protectedHashes),
        });
        const count = Number(report?.candidates?.length || 0);
        if (count > 0) {
          store.pushStatus(
            t(
              "timecapsule_orphaned_mods_notice",
              "{0} orphaned {mod} archives match removed game backups. Review under System Preferences -> Vault & Storage to purge."
            ).replace("{0}", String(count)),
            "info"
          );
        }
      } catch {}
    }, 400);
  };

  const [activeTab, setActiveTab] = useState("LANDING");
  const [searchQuery, setSearchQuery] = useState("");
  const [versionFilter, setVersionFilter] = useState("ALL");
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string | null>(null);

  const loadConfigAndRip = useCallback(async () => {
    if (!isDesktop()) return;
    try {
      const data = await invoke<any>("get_saved_coordinates");
      setConfig(data);
      if (data?.live_path) {
        const docsDir =
          storeDocsPath || data.docs_path || data.user_data_path || "";
        const vaultDir = data.vault_path || "";
        const report = await tauriBridge
          .inspectLocalGameBuildRip(
            data.live_path,
            activeGameSchema,
            docsDir,
            vaultDir
          )
          .catch(() => null);
        setRipReport(report);
      }
    } catch (err) {
      console.error(err);
    }
  }, [activeGameSchema, storeDocsPath]);

  useEffect(() => {
    void loadConfigAndRip();
    const onCoordsUpdated = () => {
      void loadConfigAndRip();
    };
    window.addEventListener("sanctuary-coordinates-updated", onCoordsUpdated);
    return () =>
      window.removeEventListener(
        "sanctuary-coordinates-updated",
        onCoordsUpdated
      );
  }, [loadConfigAndRip]);

  useEffect(() => {
    const handleTourInspector = (e: Event) => {
      const open = Boolean((e as CustomEvent)?.detail?.open);
      if (open) {
        const firstBackup = backupList?.[0];
        const firstName =
          typeof firstBackup === "string"
            ? firstBackup
            : firstBackup?.name || "World_State--Preview";
        setSelectedBackupForInspection(firstName);
        setIsSidePanelOpen(true);
      } else {
        setIsSidePanelOpen(false);
        setSelectedBackupForInspection(null);
      }
    };
    window.addEventListener(
      "sanctuary-tour-time-capsule-panel",
      handleTourInspector
    );
    return () =>
      window.removeEventListener(
        "sanctuary-tour-time-capsule-panel",
        handleTourInspector
      );
  }, [backupList]);

  const getBackupTimestamp = useCallback(
    (backup: any): number => {
      const backupName =
        typeof backup === "string" ? backup : backup?.name || "";
      const sig = getBackupSignature ? getBackupSignature(backupName) : null;
      if (sig?.timestamp && sig.timestamp !== "0") {
        const parsed = Number(sig.timestamp);
        if (!isNaN(parsed) && parsed > 0) return parsed;
      }
      const clean = backupName
        .replace(/\.tar\.zst$/i, "")
        .replace(/\.zst$/i, "");
      const parts = clean.includes("--")
        ? clean.split("--")
        : clean.split("_");
      const last = parts[parts.length - 1];
      const num = Number(last);
      return !isNaN(num) ? num : 0;
    },
    [getBackupSignature]
  );

  const totalWorldSize =
    backupList?.reduce(
      (acc: number, b: any) =>
        acc + (b.name?.toLowerCase().includes("world") ? b.size_mb || 0 : 0),
      0
    ) || 0;
  const totalEngineSize =
    backupList?.reduce(
      (acc: number, b: any) =>
        acc + (b.name?.toLowerCase().includes("engine") ? b.size_mb || 0 : 0),
      0
    ) || 0;

  const uniqueVersions = useMemo(() => {
    const versions = new Set<string>();
    (backupList || []).forEach((backup: any) => {
      const backupName = typeof backup === "string" ? backup : backup.name;
      const sig = getBackupSignature ? getBackupSignature(backupName) : null;
      if (sig?.version) versions.add(sig.version);
    });
    return Array.from(versions);
  }, [backupList, getBackupSignature]);

  const passesFilters = (backup: any) => {
    const backupName = typeof backup === "string" ? backup : backup.name;
    const sig = getBackupSignature ? getBackupSignature(backupName) : null;
    const title =
      sig?.alias ||
      (sig?.isEngine
        ? t("engine_full", "Engine Core")
        : t("world_state", "World State"));

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const ver = (sig?.version || "").toLowerCase();
      if (
        !title.toLowerCase().includes(q) &&
        !backupName.toLowerCase().includes(q) &&
        !ver.includes(q)
      ) {
        return false;
      }
    }

    if (versionFilter !== "ALL") {
      if (sig?.version !== versionFilter) return false;
    }

    if (startDate || endDate) {
      if (!sig?.timestamp || sig.timestamp === "0") return false;
      const backupDate = new Date(Number(sig.timestamp) * 1000);
      backupDate.setHours(0, 0, 0, 0);

      if (startDate) {
        const sd = new Date(startDate);
        sd.setHours(0, 0, 0, 0);
        if (backupDate < sd) return false;
      }
      if (endDate) {
        const ed = new Date(endDate);
        ed.setHours(0, 0, 0, 0);
        if (backupDate > ed) return false;
      }
    }

    return true;
  };

  const { allWorldSorted, allEngineSorted, oldestWorldName, oldestEngineName } =
    useMemo(() => {
      const allWorld: any[] = [];
      const allEngine: any[] = [];
      (backupList || []).forEach((b: any) => {
        const name = typeof b === "string" ? b : b?.name || "";
        if (!name) return;
        const sig = getBackupSignature ? getBackupSignature(name) : null;
        const isEng = sig
          ? sig.isEngine
          : name.toLowerCase().includes("engine");
        if (isEng) allEngine.push(b);
        else allWorld.push(b);
      });
      allWorld.sort(
        (a: any, b: any) => getBackupTimestamp(b) - getBackupTimestamp(a)
      );
      allEngine.sort(
        (a: any, b: any) => getBackupTimestamp(b) - getBackupTimestamp(a)
      );
      const lastWorld = allWorld[allWorld.length - 1];
      const lastEngine = allEngine[allEngine.length - 1];
      return {
        allWorldSorted: allWorld,
        allEngineSorted: allEngine,
        oldestWorldName:
          typeof lastWorld === "string" ? lastWorld : lastWorld?.name || null,
        oldestEngineName:
          typeof lastEngine === "string"
            ? lastEngine
            : lastEngine?.name || null,
      };
    }, [backupList, getBackupSignature, getBackupTimestamp]);

  const worldBackups = useMemo(
    () => allWorldSorted.filter((b: any) => passesFilters(b)),
    [
      allWorldSorted,
      searchQuery,
      versionFilter,
      startDate,
      endDate,
      getBackupSignature,
    ]
  );

  const engineBackups = useMemo(
    () => allEngineSorted.filter((b: any) => passesFilters(b)),
    [
      allEngineSorted,
      searchQuery,
      versionFilter,
      startDate,
      endDate,
      getBackupSignature,
    ]
  );

  const formatSizeMb = useCallback(
    (mb: number) => {
      if (!mb || mb <= 0) return `0.00 ${t("unit_mb", "MB")}`;
      if (mb < 1) {
        const kb = Math.max(0.1, mb * 1024);
        return `${kb.toFixed(1)} ${t("unit_kb", "KB")}`;
      }
      if (mb < 1000) {
        return `${mb.toFixed(2)} ${t("unit_mb", "MB")}`;
      }
      return `${(mb / 1024).toFixed(2)} ${t("unit_gb", "GB")}`;
    },
    [t]
  );

  const effectiveLiveVersion =
    selectedVersion || ripReport?.game_version || "";
  const cleanActiveVersion = effectiveLiveVersion
    ? `${t("tc_version_prefix", "v.")}${String(effectiveLiveVersion)
        .replace(/^v\.?/i, "")
        .trim()}`
    : "";

  const diagnostics = useMemo(
    () =>
      analyzeTimeCapsuleBackups({
        worldBackups: allWorldSorted,
        engineBackups: allEngineSorted,
        oldestWorldName,
        oldestEngineName,
        selectedVersion: effectiveLiveVersion,
        getBackupSignature,
        getBackupTimestamp,
        formatDate: (tsSec: number) =>
          formatSanctuaryDate(tsSec * 1000, dateFormat),
      }),
    [
      allWorldSorted,
      allEngineSorted,
      oldestWorldName,
      oldestEngineName,
      effectiveLiveVersion,
      getBackupSignature,
      getBackupTimestamp,
      dateFormat,
    ]
  );

  const handleRunDualPrePatchSeal = useCallback(async () => {
    setConfirmDualSeal(false);
    if (triggerPrePatchSnapshot) {
      await triggerPrePatchSnapshot(true);
    }
    if (triggerFullEngineBackup) {
      await triggerFullEngineBackup(true);
    }
  }, [triggerPrePatchSnapshot, triggerFullEngineBackup]);

  const handleOpenInspector = useCallback((backupName: string) => {
    setSelectedBackupForInspection(backupName);
    setIsSidePanelOpen(true);
  }, []);

  const isDefconActive = Boolean(
    isPatchDetected ||
      showDefconAlert ||
      (typeof defconLevel === "number" && defconLevel > 0 && defconLevel < 5)
  );
  const hasPendingStorefrontUpdate = Boolean(
    ripReport?.pending_update?.update_pending
  );
  const atRiskFilesCount = Number(
    ripReport?.pending_update?.at_risk_deployed_files?.length || 0
  );
  const agencyLevel = Number(config?.engine_agency_level ?? 2);
  const backupTarget = Number(config?.defcon_backup_target ?? 0);
  const capacityGb = Number(config?.vault_capacity_gb ?? 0);
  const capacityUsedPct =
    capacityGb > 0
      ? Math.round((diagnostics.totalPhysicalMb / (capacityGb * 1024)) * 100)
      : 0;
  const isNearCapacity = capacityGb > 0 && capacityUsedPct >= 85;

  const formatAgeBadge = (ageDays: number | null): string => {
    if (ageDays === null) return t("none", "None");
    if (ageDays === 0) return t("tc_age_today", "Today");
    if (ageDays === 1) return t("tc_age_yesterday", "1d ago");
    return t("tc_age_days_ago", "{0}d ago").replace("{0}", String(ageDays));
  };

  const renderSealCard = (isEngine: boolean) => {
    const isConfirming = isEngine ? confirmSealEngine : confirmSealWorld;
    const setConfirming = isEngine ? setConfirmSealEngine : setConfirmSealWorld;
    const categoryIcon = isEngine
      ? t("icon_settings", "settings")
      : t("icon_public", "public");

    return (
      <LiquidGlassAlertCard
        isAlertCard={true}
        icon={categoryIcon}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        tintedBorder={true}
        badgeIcon={t("icon_add_circle", "add_circle")}
        badgeLabel={
          cleanActiveVersion || t("tc_card_new_badge", "New Snapshot")
        }
        overline={
          isEngine
            ? t("engine_full", "Engine Core")
            : t("world_state", "World State")
        }
        title={
          isEngine
            ? t("btn_seal_engine", "Seal Engine Core")
            : t("btn_seal_state", "Seal World State")
        }
        description={
          isEngine
            ? t(
                "tc_seal_engine_desc",
                "Capture game installation binaries, delta patches, and base game data."
              )
            : t(
                "tc_seal_world_desc",
                "Capture save states, user assets, and configuration files using hardlink deduplication."
              )
        }
        onClick={() => !isConfirming && setConfirming(true)}
        footer={
          !isConfirming ? (
            <ActionButton
              variant="glass"
              icon={t("icon_add_circle", "add_circle")}
              label={t("create_new_snapshot", "Create New Snapshot")}
              onClick={() => setConfirming(true)}
              className="w-full [&_span.material-symbols-outlined]:!text-[var(--warning)]"
            />
          ) : (
            <div className="grid grid-cols-2 gap-2 w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_check", "check")}
                label={t("confirm", "Confirm")}
                onClick={() => {
                  if (isEngine) {
                    triggerFullEngineBackup && triggerFullEngineBackup();
                  } else {
                    triggerPrePatchSnapshot && triggerPrePatchSnapshot();
                  }
                  setConfirming(false);
                }}
                className="w-full [&_span.material-symbols-outlined]:!text-[var(--warning)]"
              />
              <ActionButton
                variant="glass"
                icon={t("icon_close", "close")}
                label={t("cancel", "Cancel")}
                onClick={() => setConfirming(false)}
                className="w-full"
              />
            </div>
          )
        }
      />
    );
  };

  const renderBackupCard = (backup: any, index: number) => {
    const backupName = typeof backup === "string" ? backup : backup.name;
    const sizeMb = typeof backup === "string" ? 0 : backup.size_mb || 0;
    const logicalSizeMb =
      typeof backup === "string"
        ? 0
        : typeof backup.logical_size_mb === "number"
          ? backup.logical_size_mb
          : sizeMb;

    const sig = getBackupSignature ? getBackupSignature(backupName) : null;
    const isEngine = sig
      ? sig.isEngine
      : backupName.toLowerCase().includes("engine");
    const rawAlias = (sig?.alias || "").replace(/^Secured:\s*/i, "").trim();
    const isDefaultAlias =
      !rawAlias ||
      rawAlias.toLowerCase() === "world state" ||
      rawAlias.toLowerCase() === "engine core";
    const categoryLabel = isEngine
      ? t("engine_full", "Engine Core")
      : t("world_state", "World State");
    const icon = isEngine
      ? t("icon_settings", "settings")
      : t("icon_public", "public");

    const themeColor = isEngine
      ? "text-[var(--danger)]"
      : "text-[var(--accent)]";
    const themeBorder = isEngine
      ? "border-[color-mix(in_srgb,var(--danger)_38%,transparent)]"
      : "border-[color-mix(in_srgb,var(--accent)_38%,transparent)]";
    const themeHoverBorder = isEngine
      ? "hover:border-[color-mix(in_srgb,var(--danger)_48%,transparent)]"
      : "hover:border-[color-mix(in_srgb,var(--accent)_48%,transparent)]";

    const versionLabel = sig?.version || backupName.replace(".tar.zst", "");
    const isLatest = index === 0;
    const isBaselineSnapshot =
      backupName === (isEngine ? oldestEngineName : oldestWorldName);
    const isZeroDelta = !isBaselineSnapshot && sizeMb <= 0.00005;
    const showSeparateLogicalSize = !isBaselineSnapshot && logicalSizeMb > 0;
    const isConfirmingRestore = confirmRestoreBackup === backupName;
    const isConfirmingDelete = confirmDeleteBackup === backupName;

    const formattedDate =
      sig?.timestamp && sig.timestamp !== "0"
        ? formatSanctuaryDate(Number(sig.timestamp) * 1000, dateFormat)
        : "";

    const cardTitle = isDefaultAlias ? versionLabel : rawAlias;
    const cardSubtitle = isDefaultAlias
      ? formattedDate
        ? `${categoryLabel} • ${formattedDate}`
        : categoryLabel
      : formattedDate
        ? `${versionLabel} • ${formattedDate}`
        : versionLabel;

    const bannerTopRight = isLatest
      ? t("lineage_latest", "Latest")
      : formattedDate || t("verified", "Verified");

    const bannerBottom = isBaselineSnapshot
      ? t("tc_cow_baseline_status", "Copy-on-Write • Baseline")
      : isZeroDelta
        ? t("tc_cow_dedup_status", "Copy-on-Write • 0 MB Delta")
        : `${t("tc_badge_delta", "Delta")}: ${formatSizeMb(sizeMb)} / ${formatSizeMb(logicalSizeMb || sizeMb)}`;

    return (
      <UniversalCard
        key={backupName}
        layout="vertical"
        title={cardTitle}
        subtitle={cardSubtitle}
        icon={icon}
        bannerTopLabel={categoryLabel}
        bannerTopRightLabel={bannerTopRight}
        bannerBottomLabel={bannerBottom}
        onClick={() => handleOpenInspector(backupName)}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, {
            title: cardTitle,
            subtitle: cardSubtitle,
            statusLabel: isZeroDelta
              ? t("tc_delta_filter_dedup", "Hardlinked")
              : formatSizeMb(sizeMb),
            statusColorClass: isEngine
              ? "text-[var(--danger)]"
              : "text-[var(--accent)]",
            icon,
            iconColorClass: isEngine
              ? "text-[var(--danger)]"
              : "text-[var(--accent)]",
            items: [
              {
                id: "inspect",
                label: t("tc_card_inspect_cta", "Inspect Snapshot"),
                icon: t("icon_open_in_new", "open_in_new"),
                onClick: () => handleOpenInspector(backupName),
              },
              {
                id: "restore",
                label: t("btn_restore", "Restore"),
                icon: t("icon_restore", "restore"),
                variant: "success",
                onClick: () => {
                  useModalStore
                    .getState()
                    .setRestoreType(isEngine ? "engine" : "world");
                  if (restoreGameBackup) restoreGameBackup(backupName);
                },
              },
              {
                id: "delete",
                label: t("btn_delete", "{Delete}"),
                icon: t("icon_delete_forever", "delete_forever"),
                variant: "danger",
                dividerBefore: true,
                onClick: () => {
                  handleDeleteBackupAndScanOrphans(backupName);
                },
              },
            ],
          });
        }}
        className={themeHoverBorder}
        imageOverlay={
          isLatest || isBaselineSnapshot ? (
            <div className="absolute top-3 left-3 flex items-center gap-1.5 z-30 pointer-events-none">
              <span className={VAULT_CHIP_CLASS}>
                <span
                  className={`material-symbols-outlined !text-[12px] ${
                    isLatest ? "text-[var(--success)]" : "text-[var(--accent)]"
                  }`}
                >
                  {isLatest
                    ? t("icon_check_circle", "check_circle")
                    : t("icon_anchor", "anchor")}
                </span>
                <span
                  className={
                    isLatest ? "text-[var(--success)]" : "text-[var(--accent)]"
                  }
                >
                  {isLatest
                    ? t("lineage_latest", "Latest")
                    : t("tc_delta_badge_baseline", "Baseline")}
                </span>
              </span>
            </div>
          ) : undefined
        }
        badges={
          <>
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  isZeroDelta ? "text-[var(--subtext)]" : themeColor
                }`}
              >
                {isZeroDelta
                  ? t("icon_link", "link")
                  : t("icon_hard_drive", "hard_drive")}
              </span>
              <span>
                {isBaselineSnapshot
                  ? `${t("tc_delta_badge_baseline", "Baseline")}: ${formatSizeMb(logicalSizeMb || sizeMb)}`
                  : isZeroDelta
                    ? t("tc_delta_filter_dedup", "Hardlinked")
                    : `${t("tc_badge_delta", "Delta")}: ${formatSizeMb(sizeMb)}`}
              </span>
            </div>
            {showSeparateLogicalSize && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {t("icon_inventory_2", "inventory_2")}
                </span>
                <span>
                  {`${t("tc_badge_total", "Total")}: ${formatSizeMb(logicalSizeMb)}`}
                </span>
              </div>
            )}
          </>
        }
        footer={
          <div
            className="flex items-center justify-between gap-2 w-full"
            onClick={(e) => e.stopPropagation()}
          >
            {isConfirmingRestore ? (
              <div className="grid grid-cols-2 gap-2 w-full">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRestoreBackup(null);
                    useModalStore
                      .getState()
                      .setRestoreType(isEngine ? "engine" : "world");
                    if (restoreGameBackup) restoreGameBackup(backupName);
                  }}
                  className={`w-full h-8 rounded-xl glass-surface border ${themeBorder} ${themeColor} hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] text-[10px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer`}
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_check", "check")}
                  </span>
                  <span>{t("confirm", "Confirm")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRestoreBackup(null)}
                  className="w-full h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] text-[10px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_close", "close")}
                  </span>
                  <span>{t("btn_cancel", "Cancel")}</span>
                </button>
              </div>
            ) : isConfirmingDelete ? (
              <div className="grid grid-cols-2 gap-2 w-full">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteBackup(null);
                    handleDeleteBackupAndScanOrphans(backupName);
                  }}
                  className="w-full h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] text-[10px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_check", "check")}
                  </span>
                  <span>{t("confirm", "Confirm")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteBackup(null)}
                  className="w-full h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] text-[10px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_close", "close")}
                  </span>
                  <span>{t("btn_cancel", "Cancel")}</span>
                </button>
              </div>
            ) : (
              <>
                <span className="text-[10px] font-bold text-[var(--subtext)] opacity-70 truncate flex items-center gap-1">
                  {formattedDate ? (
                    <>
                      <span className="material-symbols-outlined !text-[12px]">
                        {t("icon_schedule", "schedule")}
                      </span>
                      <span>{formattedDate}</span>
                    </>
                  ) : (
                    t("tc_card_inspect_cta", "Inspect Snapshot")
                  )}
                </span>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmRestoreBackup(backupName)}
                    className={`px-3 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:${themeBorder} text-[var(--text)] hover:${themeColor} text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-all cursor-pointer`}
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_restore", "restore")}
                    </span>
                    {t("btn_restore", "Restore")}
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteBackup(backupName)}
                    className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center transition-all relative cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[15px]">
                      {t("icon_delete", "delete")}
                    </span>
                    <HoverTooltip
                      title={t("btn_delete", "{Delete}")}
                      variant="danger"
                    />
                  </button>
                </div>
              </>
            )}
          </div>
        }
      />
    );
  };

  // Build Needs Attention items for Overview
  const needsAttentionCards: React.ReactNode[] = [];
  if (isDefconActive || hasPendingStorefrontUpdate) {
    needsAttentionCards.push(
      <LiquidGlassAlertCard
        key="tc-attn-defcon"
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_crisis_alert", "crisis_alert")}
        accentVar="var(--danger)"
        iconColorClass="text-[var(--danger)]"
        badgeIcon={t("icon_shield", "shield")}
        badgeLabel={
          hasPendingStorefrontUpdate
            ? t("tc_badge_update_staged", "Update Staged")
            : `${t("tc_defcon_level_prefix", "DEFCON")} ${defconLevel || 1}`
        }
        overline={t("tc_defcon_hero_overline", "Pre-Patch Emergency Protocol")}
        title={
          hasPendingStorefrontUpdate
            ? t("tc_attn_pending_update_title", "Storefront Game Patch Staged on Disk")
            : t("tc_attn_defcon_active_title", "DEFCON Patch Lockdown Active")
        }
        description={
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
                "tc_attn_defcon_active_desc",
                "A game patch alert is active on this workspace. Capture a fresh World State and Engine Core snapshot before launching or updating."
              )
        }
        actionLabel={t("tc_btn_emergency_seal_rig", "Emergency Seal Rig")}
        actionIcon={t("icon_bolt", "bolt")}
        actionVariant="danger"
        onAction={() => void handleRunDualPrePatchSeal()}
        onClick={() => setIsDefconDrawerOpen(true)}
      />
    );
  }

  const worldNeedsSeal =
    allWorldSorted.length === 0 ||
    !diagnostics.liveWorldSealed ||
    diagnostics.isWorldStale;

  if (worldNeedsSeal) {
    const isUnsealedBuild =
      allWorldSorted.length > 0 &&
      Boolean(diagnostics.normalizedLiveVersion) &&
      !diagnostics.liveWorldSealed;
    needsAttentionCards.push(
      <LiquidGlassAlertCard
        key="tc-attn-world-cadence"
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_public", "public")}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        badgeIcon={t("icon_schedule", "schedule")}
        badgeLabel={
          allWorldSorted.length === 0
            ? t("tc_badge_no_world_seal", "Unsealed")
            : formatAgeBadge(diagnostics.latestWorldAgeDays)
        }
        overline={t("world_state", "World State")}
        title={
          allWorldSorted.length === 0
            ? t("tc_attn_no_world_title", "No World State Snapshot Captured")
            : isUnsealedBuild
              ? t(
                  "tc_attn_world_version_gap_title",
                  "World State Unsealed for {0}"
                ).replace("{0}", diagnostics.cleanLiveVersion)
              : t("tc_attn_world_stale_title", "World State Backup Aging")
        }
        description={
          allWorldSorted.length === 0
            ? t(
                "tc_attn_no_world_desc",
                "Seal your first World State snapshot to protect save progressions, user assets, and configuration files."
              )
            : isUnsealedBuild
              ? t(
                  "tc_attn_world_version_gap_desc",
                  "Latest World State was sealed on {0} ({1}). Capture a fresh snapshot for live build {2}."
                )
                  .replace(
                    "{0}",
                    diagnostics.latestWorldDate || t("unknown", "Earlier")
                  )
                  .replace(
                    "{1}",
                    diagnostics.latestWorldVersion || t("world_state", "World State")
                  )
                  .replace("{2}", diagnostics.cleanLiveVersion)
              : t(
                  "tc_attn_world_stale_desc",
                  "Your most recent World State snapshot was captured on {0} ({1}). Seal a fresh checkpoint before your next session."
                )
                  .replace("{0}", diagnostics.latestWorldDate)
                  .replace("{1}", formatAgeBadge(diagnostics.latestWorldAgeDays))
        }
        actionLabel={t("btn_seal_state", "Seal World State")}
        actionIcon={t("icon_add_circle", "add_circle")}
        actionVariant="warning"
        onAction={() => triggerPrePatchSnapshot && triggerPrePatchSnapshot()}
      />
    );
  }

  const engineNeedsSeal =
    Boolean(config?.live_path) &&
    (allEngineSorted.length === 0 ||
      (Boolean(diagnostics.normalizedLiveVersion) &&
        !diagnostics.liveEngineSealed));

  if (engineNeedsSeal) {
    needsAttentionCards.push(
      <LiquidGlassAlertCard
        key="tc-attn-engine-parity"
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_settings", "settings")}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        badgeIcon={t("icon_terminal", "terminal")}
        badgeLabel={
          allEngineSorted.length === 0
            ? t("tc_badge_no_world_seal", "Unsealed")
            : diagnostics.cleanLiveVersion || t("tc_parity_unsealed_short", "Build Drift")
        }
        overline={t("engine_full", "Engine Core")}
        title={
          allEngineSorted.length === 0
            ? t("tc_attn_no_engine_title", "No Engine Core Baseline Sealed")
            : t(
                "tc_attn_engine_version_gap_title",
                "Engine Core Unsealed for {0}"
              ).replace("{0}", diagnostics.cleanLiveVersion)
        }
        description={
          allEngineSorted.length === 0
            ? t(
                "tc_attn_no_engine_desc",
                "Seal your installation binaries so you can roll back immediately if an unwanted patch breaks core script {mods}."
              )
            : t(
                "tc_attn_engine_version_gap_desc",
                "Latest Engine Core archive is {0} ({1}). Seal live build {2} via Copy-on-Write hardlinks so only changed patch bytes use disk space."
              )
                .replace(
                  "{0}",
                  diagnostics.latestEngineVersion || t("engine_full", "Engine Core")
                )
                .replace(
                  "{1}",
                  diagnostics.latestEngineDate || t("unknown", "Earlier")
                )
                .replace("{2}", diagnostics.cleanLiveVersion)
        }
        actionLabel={t("btn_seal_engine", "Seal Engine Core")}
        actionIcon={t("icon_add_circle", "add_circle")}
        actionVariant="warning"
        onAction={() => triggerFullEngineBackup && triggerFullEngineBackup()}
      />
    );
  }

  if (diagnostics.duplicates.length > 0) {
    needsAttentionCards.push(
      <LiquidGlassAlertCard
        key="tc-attn-duplicates"
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_file_copy", "file_copy")}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        badgeIcon={t("icon_cleaning_services", "cleaning_services")}
        badgeLabel={`${diagnostics.duplicates.length} ${t("tc_dup_found_badge", "Redundant")}`}
        overline={t("tc_dup_overline", "Timeline Hygiene")}
        title={t("tc_dup_card_title", "Duplicate & Same-Build Snapshots")}
        description={t(
          "tc_dup_card_desc",
          "Detected {0} zero-delta hardlinked clones and {1} extra same-version revisions ({2} reclaimable delta storage)."
        )
          .replace("{0}", String(diagnostics.zeroDeltaDuplicates.length))
          .replace("{1}", String(diagnostics.sameVersionDuplicates.length))
          .replace("{2}", formatSizeMb(diagnostics.reclaimableDuplicateMb))}
        actionLabel={t("tc_btn_review_duplicates", "Review Duplicates")}
        actionIcon={t("icon_open_in_new", "open_in_new")}
        actionVariant="glass"
        onAction={() => setIsDuplicatesDrawerOpen(true)}
        onClick={() => setIsDuplicatesDrawerOpen(true)}
      />
    );
  }

  if (isNearCapacity) {
    needsAttentionCards.push(
      <LiquidGlassAlertCard
        key="tc-attn-capacity"
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_storage", "storage")}
        accentVar={capacityUsedPct >= 100 ? "var(--danger)" : "var(--warning)"}
        iconColorClass={
          capacityUsedPct >= 100
            ? "text-[var(--danger)]"
            : "text-[var(--warning)]"
        }
        badgeIcon={t("icon_hard_drive", "hard_drive")}
        badgeLabel={`${capacityUsedPct}%`}
        overline={t("vault_capacity", "{Backups} Limit")}
        title={t("tc_attn_capacity_title", "{Backups} Storage Allocation High")}
        description={t(
          "tc_attn_capacity_desc",
          "Physical delta archives occupy {0} of your {1} GB allocation. Prune redundant revisions or raise your capacity limit."
        )
          .replace("{0}", formatSizeMb(diagnostics.totalPhysicalMb))
          .replace("{1}", String(capacityGb))}
        actionLabel={t("tc_defcon_panel_title", "DEFCON Patch Shield & Retention")}
        actionIcon={t("icon_tune", "tune")}
        actionVariant="glass"
        onAction={() => setIsDefconDrawerOpen(true)}
        onClick={() => setIsDefconDrawerOpen(true)}
      />
    );
  }

  const overviewTabMeta = formatOverviewTabMeta({
    issueCount: needsAttentionCards.length,
    fallbackNumber: cleanActiveVersion || t("status_healthy", "Healthy"),
    hasDanger:
      isDefconActive || hasPendingStorefrontUpdate || capacityUsedPct >= 100,
    t,
  });

  const newestOverallBackup = useMemo(() => {
    const candidates = [allWorldSorted[0], allEngineSorted[0]].filter(Boolean);
    if (!candidates.length) return null;
    candidates.sort(
      (a: any, b: any) => getBackupTimestamp(b) - getBackupTimestamp(a)
    );
    const top = candidates[0];
    return typeof top === "string" ? top : top?.name || null;
  }, [allWorldSorted, allEngineSorted, getBackupTimestamp]);

  const defconTargetLabel =
    backupTarget === 1
      ? t("world_state", "World State")
      : backupTarget === 2
        ? t("engine_full", "Engine Core")
        : t("tc_target_both_val", "World + Engine");

  const defconQuickSubtitle = hasPendingStorefrontUpdate
    ? t("tc_qa_defcon_pending_sub", "Storefront Update Staged on Disk")
    : isDefconActive
      ? `${t("tc_defcon_level_prefix", "DEFCON")} ${defconLevel || 1} • ${t("tc_defcon_hero_lockdown", "Patch Lockdown Active")}`
      : agencyLevel === 2
        ? `${t("tc_agency_auto_label", "Auto-Seal")} • ${defconTargetLabel}`
        : agencyLevel === 1
          ? `${t("tc_agency_prompt_label", "Ask First")} • ${defconTargetLabel}`
          : t("tc_qa_defcon_off_sub", "Lone Wolf • Auto-Seal Disabled");

  const defconMetricValue = hasPendingStorefrontUpdate
    ? t("tc_badge_update_staged", "Update Staged")
    : isDefconActive
      ? `${t("tc_defcon_level_prefix", "DEFCON")} ${defconLevel || 1}`
      : agencyLevel === 2
        ? t("tc_agency_auto_label", "Auto-Seal")
        : agencyLevel === 1
          ? t("tc_agency_prompt_label", "Ask First")
          : t("off", "OFF");

  const FilterContent = () => (
    <div className="flex flex-col gap-4 min-w-[280px]">
      <div className="flex flex-col gap-2">
        <label className="text-[10px] font-black tracking-widest text-[var(--subtext)] uppercase">
          {t("game_version", "Game Version")}
        </label>
        <CustomDropdown
          disableTint={true}
          variant="panel"
          value={versionFilter}
          onChange={(val: string[]) => setVersionFilter(val[0])}
          options={[
            { id: "ALL", label: t("filter_all", "All") },
            ...uniqueVersions.map((v: string) => ({ id: v, label: v })),
          ]}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label className="text-[10px] font-black tracking-widest text-[var(--subtext)] uppercase">
          {t("date_range", "Date Range")}
        </label>
        <div className="flex items-center gap-2">
          <CustomDatePicker
            value={startDate}
            onChange={setStartDate}
            placeholder={t("filter_start_date", "Start Date")}
          />
          <span className="text-[var(--subtext)] text-[10px] uppercase font-bold opacity-50 px-1">
            {t("tc_date_to", "to")}
          </span>
          <CustomDatePicker
            value={endDate}
            onChange={setEndDate}
            placeholder={t("filter_end_date", "End Date")}
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-0 animate-in fade-in duration-700 pb-32 w-full">
      <ViewHeader
        title={t("term_backups", "Time Capsule")}
        subtitle={t(
          "backups_subtitle",
          "Backups, restores, and versioned world states"
        )}
        icon={t("icon_history", "history")}
        iconColorClass="text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)]"
        breadcrumb={
          activeTab !== "LANDING"
            ? activeTab === "WORLD"
              ? t("world_state", "World State")
              : t("engine_full", "Engine Core")
            : undefined
        }
        onTitleClick={() => setActiveTab("LANDING")}
      >
        <div className="flex-1 xl:w-auto w-full mb-4 md:mb-0 max-w-sm">
          <ActionPill
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={
              (t("timecapsule_search", "Search Chronograms...") as string) ||
              "Search Chronograms..."
            }
            primaryPopover={{
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters") || "Filters",
              content: <FilterContent />,
            }}
          />
        </div>
      </ViewHeader>

      <div className="md:hidden">
        <HoverTabDrawer
          title={t("term_backups", "Time Capsule")}
          activeTab={activeTab}
          setTab={setActiveTab}
        >
          <VerticalTabButton
            id="LANDING"
            icon={overviewTabMeta.icon}
            label={t("tab_landing", "Overview")}
            activeTab={activeTab}
            setTab={setActiveTab}
          />
          <VerticalTabButton
            id="WORLD"
            icon={t("icon_public", "public")}
            label={t("world_state", "World State")}
            activeTab={activeTab}
            setTab={setActiveTab}
          />
          <VerticalTabButton
            id="ENGINE"
            icon={t("icon_settings", "settings")}
            label={t("engine_full", "Engine Core")}
            activeTab={activeTab}
            setTab={setActiveTab}
          />
        </HoverTabDrawer>
      </div>

      <div className="flex flex-col w-full gap-3 mb-8 md:mb-10">
        <StatTileCarousel>
          <DashboardStatTile
            variant="tab"
            icon={overviewTabMeta.icon}
            label={t("tab_landing", "Overview")}
            number={overviewTabMeta.number}
            colorClass={overviewTabMeta.colorClass}
            onClick={() => setActiveTab("LANDING")}
            isActive={activeTab === "LANDING"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_public", "public")}
            label={t("world_state", "World State")}
            number={`${worldBackups.length} / ${formatSizeMb(totalWorldSize)}`}
            onClick={() => setActiveTab("WORLD")}
            isActive={activeTab === "WORLD"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_settings", "settings")}
            label={t("engine_full", "Engine Core")}
            number={`${engineBackups.length} / ${formatSizeMb(totalEngineSize)}`}
            onClick={() => setActiveTab("ENGINE")}
            isActive={activeTab === "ENGINE"}
          />
        </StatTileCarousel>
      </div>

      <div className="flex flex-col gap-10">
        {activeTab === "LANDING" && (
          <CommandScreenLayout>
            <CommandScreenBody>
              <CommandScreenMain>
                {needsAttentionCards.length > 0 && (
                  <HubOverviewSection
                    icon={t(
                      "icon_notification_important",
                      "notification_important"
                    )}
                    iconColorClass={
                      isDefconActive ||
                      hasPendingStorefrontUpdate ||
                      capacityUsedPct >= 100
                        ? "text-[var(--danger)]"
                        : "text-[var(--warning)]"
                    }
                    title={t(
                      "spoke_overview_needs_attention",
                      "Needs Attention"
                    )}
                    subtitle={t(
                      "tc_needs_attention_sub",
                      "Live DEFCON patch intercepts, unsealed build versions, aging backups, and duplicate timeline hygiene."
                    )}
                  >
                    {needsAttentionCards}
                  </HubOverviewSection>
                )}

                <HubOverviewSection
                  icon={t("icon_public", "public")}
                  iconColorClass="text-[var(--accent)]"
                  title={t("recent_world_states", "Recent World States")}
                  subtitle={
                    diagnostics.latestWorldDate
                      ? `${t("tc_last_sealed_prefix", "Last Sealed")}: ${diagnostics.latestWorldDate} (${formatAgeBadge(diagnostics.latestWorldAgeDays)})`
                      : t(
                          "tc_world_section_sub",
                          "Save progressions, user assets, and configuration checkpoints."
                        )
                  }
                  onJump={() => setActiveTab("WORLD")}
                  jumpTooltip={t("world_state", "World State")}
                >
                  {renderSealCard(false)}
                  {worldBackups
                    .slice(0, 5)
                    .map((b: any, idx: number) => renderBackupCard(b, idx))}
                </HubOverviewSection>

                <HubOverviewSection
                  icon={t("icon_settings", "settings")}
                  iconColorClass="text-[var(--danger)]"
                  title={t("recent_engine_cores", "Recent Engine Cores")}
                  subtitle={
                    diagnostics.latestEngineDate
                      ? `${t("tc_last_sealed_prefix", "Last Sealed")}: ${diagnostics.latestEngineDate} (${diagnostics.latestEngineVersion || formatAgeBadge(diagnostics.latestEngineAgeDays)})`
                      : t(
                          "tc_engine_section_sub",
                          "Copy-on-Write deduplicated game installation binaries and pre-patch rollbacks."
                        )
                  }
                  onJump={() => setActiveTab("ENGINE")}
                  jumpTooltip={t("engine_full", "Engine Core")}
                >
                  {renderSealCard(true)}
                  {engineBackups
                    .slice(0, 5)
                    .map((b: any, idx: number) => renderBackupCard(b, idx))}
                </HubOverviewSection>
              </CommandScreenMain>

              <CommandScreenSidebar
                title={t("command_operations", "Command Operations")}
                icon={t("icon_bolt", "bolt")}
                metricsTitle={t("tc_metrics_heading", "{Backups} Telemetry")}
                metricsIcon={t("icon_monitoring", "monitoring")}
                metrics={[
                  <CommandScreenMetricTile
                    key="tc-metric-world"
                    icon={t("icon_public", "public")}
                    value={
                      diagnostics.latestWorldDate ||
                      formatAgeBadge(diagnostics.latestWorldAgeDays)
                    }
                    label={t("tc_metric_last_world", "Last World Seal")}
                    valueColorClass={
                      worldNeedsSeal
                        ? "text-[var(--warning)]"
                        : "text-[var(--success)]"
                    }
                    onClick={() => setActiveTab("WORLD")}
                  />,
                  <CommandScreenMetricTile
                    key="tc-metric-engine"
                    icon={t("icon_settings", "settings")}
                    value={
                      diagnostics.latestEngineDate ||
                      formatAgeBadge(diagnostics.latestEngineAgeDays)
                    }
                    label={t("tc_metric_last_engine", "Last Engine Seal")}
                    valueColorClass={
                      engineNeedsSeal
                        ? "text-[var(--warning)]"
                        : allEngineSorted.length > 0
                          ? "text-[var(--success)]"
                          : "text-[var(--subtext)]"
                    }
                    onClick={() => setActiveTab("ENGINE")}
                  />,
                  <CommandScreenMetricTile
                    key="tc-metric-cow"
                    icon={t("icon_link", "link")}
                    value={formatSizeMb(diagnostics.cowSavedMb)}
                    label={t("tc_metric_cow_saved", "CoW Space Saved")}
                    valueColorClass="text-[var(--success)]"
                    onClick={() => setIsDuplicatesDrawerOpen(true)}
                  />,
                  <CommandScreenMetricTile
                    key="tc-metric-disk"
                    icon={t("icon_hard_drive", "hard_drive")}
                    value={
                      capacityGb > 0
                        ? `${formatSizeMb(diagnostics.totalPhysicalMb)} (${capacityUsedPct}%)`
                        : formatSizeMb(diagnostics.totalPhysicalMb)
                    }
                    label={t("tc_metric_disk_used", "Physical Footprint")}
                    valueColorClass={
                      isNearCapacity
                        ? "text-[var(--warning)]"
                        : "theme-text-accent"
                    }
                    onClick={() => setIsDefconDrawerOpen(true)}
                  />,
                  <CommandScreenMetricTile
                    key="tc-metric-dups"
                    icon={t("icon_file_copy", "file_copy")}
                    value={String(diagnostics.duplicates.length)}
                    label={t("tc_metric_duplicates", "Duplicate Snapshots")}
                    valueColorClass={
                      diagnostics.duplicates.length > 0
                        ? "text-[var(--warning)]"
                        : "text-[var(--success)]"
                    }
                    onClick={() => setIsDuplicatesDrawerOpen(true)}
                  />,
                  <CommandScreenMetricTile
                    key="tc-metric-defcon"
                    icon={t("icon_shield", "shield")}
                    value={defconMetricValue}
                    label={t("tc_metric_defcon_shield", "DEFCON Shield")}
                    valueColorClass={
                      isDefconActive || hasPendingStorefrontUpdate
                        ? "text-[var(--danger)]"
                        : agencyLevel === 0
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                    }
                    onClick={() => setIsDefconDrawerOpen(true)}
                  />,
                ]}
              >
                <CommandScreenQuickLink
                  icon={
                    isDefconActive || hasPendingStorefrontUpdate
                      ? t("icon_crisis_alert", "crisis_alert")
                      : t("icon_shield", "shield")
                  }
                  isAlert={isDefconActive || hasPendingStorefrontUpdate}
                  iconColorClass={
                    agencyLevel === 0
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                  }
                  title={t("tc_qa_defcon_title", "DEFCON Patch Shield")}
                  subtitle={defconQuickSubtitle}
                  onClick={() => setIsDefconDrawerOpen(true)}
                />

                <CommandScreenQuickLink
                  icon={
                    confirmDualSeal
                      ? t("icon_check_circle", "check_circle")
                      : t("icon_layers", "layers")
                  }
                  isActive={confirmDualSeal}
                  iconColorClass={
                    confirmDualSeal
                      ? "text-[var(--warning)]"
                      : "text-[var(--accent)]"
                  }
                  title={
                    confirmDualSeal
                      ? t(
                          "tc_qa_dual_seal_confirm_title",
                          "Click Again to Confirm Dual Seal"
                        )
                      : t("tc_qa_dual_seal_title", "Seal Full Rig (World + Engine)")
                  }
                  subtitle={
                    confirmDualSeal
                      ? t(
                          "tc_qa_dual_seal_confirm_sub",
                          "Captures World State followed by Engine Core"
                        )
                      : cleanActiveVersion
                        ? `${cleanActiveVersion} • ${t("tc_target_both_val", "World + Engine")}`
                        : t(
                            "tc_qa_dual_seal_sub",
                            "Capture Both Save Progression & Game Binaries"
                          )
                  }
                  onClick={() => {
                    if (!confirmDualSeal) {
                      setConfirmDualSeal(true);
                      setTimeout(() => setConfirmDualSeal(false), 6000);
                    } else {
                      void handleRunDualPrePatchSeal();
                    }
                  }}
                />

                <CommandScreenQuickLink
                  icon={t("icon_file_copy", "file_copy")}
                  iconColorClass={
                    diagnostics.duplicates.length > 0
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                  }
                  title={t("tc_qa_duplicates_title", "Duplicate Snapshot Auditor")}
                  subtitle={
                    diagnostics.duplicates.length > 0
                      ? t(
                          "tc_qa_duplicates_found_sub",
                          "{0} Zero-Delta • {1} Same-Build Revisions"
                        )
                          .replace(
                            "{0}",
                            String(diagnostics.zeroDeltaDuplicates.length)
                          )
                          .replace(
                            "{1}",
                            String(diagnostics.sameVersionDuplicates.length)
                          )
                      : t(
                          "tc_qa_duplicates_clean_sub",
                          "Timeline Clean • 0 Redundant Clones"
                        )
                  }
                  onClick={() => setIsDuplicatesDrawerOpen(true)}
                />

                {newestOverallBackup && (
                  <CommandScreenQuickLink
                    icon={t("icon_compare_arrows", "compare_arrows")}
                    iconColorClass="text-[var(--accent)]"
                    title={t(
                      "tc_qa_inspect_latest_title",
                      "Inspect Latest Snapshot Diff"
                    )}
                    subtitle={
                      diagnostics.latestEngineDate || diagnostics.latestWorldDate
                        ? `${diagnostics.latestWorldDate || diagnostics.latestEngineDate} • ${t("tc_qa_inspect_latest_sub", "Compare Against Live Disk")}`
                        : t("tc_qa_inspect_latest_sub", "Compare Against Live Disk")
                    }
                    onClick={() => handleOpenInspector(newestOverallBackup)}
                  />
                )}
              </CommandScreenSidebar>
            </CommandScreenBody>
          </CommandScreenLayout>
        )}

        {activeTab === "WORLD" && (
          <HubOverviewSection
            icon={t("icon_public", "public")}
            iconColorClass="text-[var(--accent)]"
            title={t("world_state", "World State")}
            subtitle={t(
              "tc_world_section_sub",
              "Save progressions, user assets, and configuration checkpoints."
            )}
            gridClassName="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 w-full"
          >
            {renderSealCard(false)}
            {worldBackups.map((b: any, idx: number) =>
              renderBackupCard(b, idx)
            )}
          </HubOverviewSection>
        )}

        {activeTab === "ENGINE" && (
          <HubOverviewSection
            icon={t("icon_settings", "settings")}
            iconColorClass="text-[var(--danger)]"
            title={t("engine_full", "Engine Core")}
            subtitle={t(
              "tc_engine_section_sub",
              "Copy-on-Write deduplicated game installation binaries and pre-patch rollbacks."
            )}
            gridClassName="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 w-full"
          >
            {renderSealCard(true)}
            {engineBackups.map((b: any, idx: number) =>
              renderBackupCard(b, idx)
            )}
          </HubOverviewSection>
        )}
      </div>

      <TimeCapsuleSidePanel
        isOpen={isSidePanelOpen}
        onClose={() => setIsSidePanelOpen(false)}
        selectedBackup={selectedBackupForInspection}
        config={config}
        getBackupSignature={getBackupSignature}
        onRestoreBackup={(name: string, isEng: boolean) => {
          useModalStore.getState().setRestoreType(isEng ? "engine" : "world");
          if (restoreGameBackup) restoreGameBackup(name);
        }}
      />

      <TimeCapsuleDuplicatesSidePanel
        isOpen={isDuplicatesDrawerOpen}
        onClose={() => setIsDuplicatesDrawerOpen(false)}
        diagnostics={diagnostics}
        formatSizeMb={formatSizeMb}
        onInspectSnapshot={(name) => {
          setIsDuplicatesDrawerOpen(false);
          handleOpenInspector(name);
        }}
        onDeleteSnapshot={handleDeleteBackupAndScanOrphans}
      />

      <TimeCapsuleDefconShieldSidePanel
        isOpen={isDefconDrawerOpen}
        onClose={() => setIsDefconDrawerOpen(false)}
        config={config}
        onConfigUpdated={setConfig}
        ripReport={ripReport}
        diagnostics={diagnostics}
        isDefconActive={isDefconActive}
        defconLevel={Number(defconLevel || 5)}
        onRunDualSeal={() => void handleRunDualPrePatchSeal()}
      />
    </div>
  );
}
