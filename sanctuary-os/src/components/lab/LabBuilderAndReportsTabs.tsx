import { useMemo, useState } from "react";
import {
  ActionButton,
  EmptyState,
  HoverTooltip,
  ModSearchDropdown,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  getModIcon,
} from "../../shared";
import {
  CommandScreenLayout,
  CommandScreenSectionHeading,
  DashboardStatTile,
} from "../../hub-components/SharedCommandScreenLayout";
import { SidePanelHeroCard, UniversalGroup } from "../layouts/ElevatedHubLayout";
import { LiquidGlassAlertCard } from "../patch-readiness/LiquidGlassReadinessWidgets";
import { UniversalCard } from "../universal/UniversalCard";
import { DynamicArtifactPreviewBanner } from "../../chameleon-components/ThemeCard";
import {
  openSanctuaryContextMenu,
  SanctuaryContextMenuItem,
} from "../../shared-components/ContextMenu";
import { VAULT_CHIP_CLASS } from "../../shared-components/constants";
import { useStore } from "../../store";
import { supabase } from "../../supabase";
import { useVirtualWindow } from "../../hooks/useVirtualWindow";
import { KnownErrorRulesManager } from "../KnownExceptionRules";
import {
  resolveLabReportNumber,
  getCleanModBaseName,
  getModExtensionLabel,
  getModVersionLabel,
  resolveRealReportMod,
} from "../../utils/logScrubber";
import { parseLabTimestamp } from "./labHelpers";

type ReportsDrawerFilter = "all" | "fail" | "pass";

function renderLabReportUniversalCard({
  report,
  reportsToList,
  modList,
  activeGameSchema,
  selectedVersion,
  shelterActive,
  t,
  setSelectedReport,
  onOpenDossier,
  setActiveLabMod,
  setStagedExtras,
  setConflictTarget,
  setConflictExtras,
  setActiveTab,
  setShowBenchDrawer,
  onCloseDrawerBeforeNavigate,
  submitLabReport,
  canSubmitLabReportItem,
  compact = false,
}: {
  report: any;
  reportsToList: any[];
  modList: any[];
  activeGameSchema: any;
  selectedVersion?: string;
  shelterActive?: boolean;
  t: any;
  setSelectedReport: (r: any) => void;
  onOpenDossier?: (m: any) => void;
  setActiveLabMod: (m: any) => void;
  setStagedExtras: (list: any[]) => void;
  setConflictTarget: (m: any) => void;
  setConflictExtras: (list: any[]) => void;
  setActiveTab: (tab: string) => void;
  setShowBenchDrawer?: (open: boolean) => void;
  onCloseDrawerBeforeNavigate?: () => void;
  submitLabReport?: (r: any) => void;
  canSubmitLabReportItem: (primaryMod: any, item: any) => boolean;
  compact?: boolean;
}) {
  const isError = Boolean(report.errorFound);
  const cardReportNum = resolveLabReportNumber(report, reportsToList);
  const resolvedCardMod = resolveRealReportMod(
    report.mod,
    report.stagedExtras,
    modList
  );
  const modVer = getModVersionLabel(
    resolvedCardMod,
    modList,
    report.stagedExtras
  );
  const modExt = getModExtensionLabel(
    resolvedCardMod,
    activeGameSchema,
    modList,
    report.stagedExtras
  );

  return (
    <UniversalCard
      key={report.id || `report-${cardReportNum}`}
      layout={compact ? "vertical-compact" : "vertical"}
      onClick={() => setSelectedReport(report)}
      onContextMenu={(e) => {
        const menuItems: SanctuaryContextMenuItem[] = [
          {
            label: t("view_details", "View Details"),
            icon: t("icon_visibility", "visibility"),
            onClick: () => setSelectedReport(report),
          },
        ];
        if (resolvedCardMod && onOpenDossier) {
          menuItems.push({
            label: t("inspect", "Inspect"),
            icon: t("icon_deployed_code", "deployed_code"),
            onClick: () => onOpenDossier(resolvedCardMod),
          });
        }
        if (resolvedCardMod) {
          menuItems.push({
            label: t("tab_env_builder", "Environment Builder"),
            icon: t("icon_science", "science"),
            onClick: () => {
              onCloseDrawerBeforeNavigate?.();
              setActiveLabMod(resolvedCardMod);
              setStagedExtras(
                Array.isArray(report.stagedExtras) ? report.stagedExtras : []
              );
              setConflictTarget(report.conflictTarget || null);
              setConflictExtras(
                Array.isArray(report.conflictExtras) ? report.conflictExtras : []
              );
              setActiveTab("BUILDER");
              setShowBenchDrawer?.(true);
            },
          });
        }
        if (report.logSnippet) {
          menuItems.push({
            label: t("copy_log", "Copy Log"),
            icon: t("icon_content_copy", "content_copy"),
            dividerBefore: true,
            onClick: () =>
              navigator.clipboard?.writeText(String(report.logSnippet)),
          });
        }
        if (
          isError &&
          submitLabReport &&
          canSubmitLabReportItem(resolvedCardMod, report)
        ) {
          menuItems.push({
            label: t("lab_action_submit_diag_title", "Submit To Diagnostics"),
            icon: t("icon_send", "send"),
            variant: "warning",
            dividerBefore: !report.logSnippet,
            onClick: () => {
              submitLabReport(report);
            },
          });
        }
        openSanctuaryContextMenu(e, menuItems);
      }}
      icon={
        isError
          ? t("icon_warning", "warning")
          : t("icon_check_circle", "check_circle")
      }
      title={
        report.mod
          ? getCleanModBaseName(resolvedCardMod)
          : t("ecosystem_forge", "Ecosystem Forge")
      }
      subtitle={
        report.conflictTarget
          ? `${t("vs", "vs")} ${getCleanModBaseName(report.conflictTarget)}`
          : t("target_engine_core", "Target: Engine Core Only")
      }
      imageOverlay={
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-20 pointer-events-none">
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                isError ? "text-[var(--danger)]" : "text-[var(--success)]"
              }`}
            >
              {isError
                ? t("icon_warning", "warning")
                : t("icon_check_circle", "check_circle")}
            </span>
            <span>
              {isError
                ? t("fatal_collision", "Fatal Collision")
                : t("successful_injection", "Successful Injection")}
            </span>
          </span>
        </div>
      }
      badges={
        <>
          <span className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_terminal", "terminal")}
            </span>
            <span className="font-mono">{`Lab_Report_${cardReportNum}`}</span>
          </span>
          {modExt && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_deployed_code", "deployed_code")}
              </span>
              <span>{modExt}</span>
            </span>
          )}
          <span className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
              {t("icon_sell", "sell")}
            </span>
            <span>
              {modVer ? `v${modVer}` : selectedVersion || t("unknown", "Unknown")}
            </span>
          </span>
        </>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          {report.isConcluding && shelterActive ? (
            <span className="text-[10px] font-black text-amber-400 animate-pulse truncate">
              {t("status_pending_review", "Pending Review")}
            </span>
          ) : (
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
              {parseLabTimestamp(report.time).toLocaleDateString([], {
                month: "short",
                day: "numeric",
              })}{" "}
              &bull;{" "}
              {parseLabTimestamp(report.time).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })}
            </span>
          )}
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
            {t("view_details", "View Details")}
            <span className="material-symbols-outlined !text-[14px]">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    />
  );
}

function LabBuilderSection({
  activeLabMod,
  setActiveLabMod,
  modList,
  onOpenDossier,
  shelterActive,
  conflictTarget,
  setConflictTarget,
  t,
  activeGameSchema,
  linkedTool,
  airgapStatus,
  testSaveStatus,
  setShowTestSaveModal,
  memoryDismissedRef,
  stagedExtras,
  setStagedExtras,
  conflictExtras,
  setConflictExtras,
  missingDeps,
  setShowTestPanel,
  handleToggleAirgap,
  builderSearch,
  builderFilter,
  runCombinedHotSwap,
  builderSymbioticMods,
  builderPrimaryAdversaryMods,
  builderExtraAdversaryMods,
  abortLab,
  testedModHashes,
  filteredBuilderCandidates,
  builderBaseMods,
  onClearBuilderFilters,
  showBenchDrawer,
  setShowBenchDrawer,
}: any) {
  const showImages = useStore((state: any) => state.showImages);

  const stageCandidateAsPrimary = (candidate: any, openDrawer: boolean) => {
    memoryDismissedRef.current = false;
    setActiveLabMod(candidate);
    if (candidate?.hash) {
      if (stagedExtras.some((x: any) => x.hash === candidate.hash)) {
        setStagedExtras(
          stagedExtras.filter((x: any) => x.hash !== candidate.hash)
        );
      }
      if (conflictTarget?.hash === candidate.hash) {
        setConflictTarget(null);
      }
      if (conflictExtras.some((x: any) => x.hash === candidate.hash)) {
        setConflictExtras(
          conflictExtras.filter((x: any) => x.hash !== candidate.hash)
        );
      }
    }
    if (openDrawer) {
      setShowBenchDrawer?.(true);
    }
  };

  const gridEntries = useMemo(() => {
    const leadSentinel = { __isLeadBenchCard: true };
    return [leadSentinel, ...(Array.isArray(filteredBuilderCandidates) ? filteredBuilderCandidates : [])];
  }, [filteredBuilderCandidates]);

  const virtual = useVirtualWindow({
    count: gridEntries.length,
    estimateSize: 316,
    gap: 24,
    overscan: 3,
    threshold: 28,
  });

  const visibleEntries = useMemo(
    () =>
      virtual.isVirtualized
        ? gridEntries.slice(virtual.startIndex, virtual.endIndex)
        : gridEntries,
    [gridEntries, virtual.isVirtualized, virtual.startIndex, virtual.endIndex]
  );

  const stagedPrimaryTitle = activeLabMod
    ? getCleanModBaseName(activeLabMod)
    : "";

  const benchSummaryParts = useMemo(() => {
    const parts: string[] = [];
    if (stagedExtras.length > 0) {
      parts.push(
        `+${stagedExtras.length} ${t("lab_role_dependency", "Dependency")}`
      );
    }
    if (conflictTarget) {
      parts.push(
        `${t("vs", "vs")} ${getCleanModBaseName(conflictTarget)}${
          conflictExtras.length > 0 ? ` (+${conflictExtras.length})` : ""
        }`
      );
    }
    parts.push(
      testSaveStatus?.active_test_save?.file_name
        ? `${t("lab_bench_save_label", "Test Save")}: ${testSaveStatus.active_test_save.file_name}`
        : t("lab_airgap_auto_on_run", "Auto on Launch")
    );
    return parts.join(" • ");
  }, [stagedExtras, conflictTarget, conflictExtras, testSaveStatus, t]);

  const renderBenchModCard = (
    m: any,
    opts: {
      iconColorClass: string;
      onRemove: () => void;
      companionMods?: any[];
    }
  ) => {
    const itemExt = getModExtensionLabel(
      m,
      activeGameSchema,
      modList,
      opts.companionMods
    );
    const itemVer = getModVersionLabel(m, modList, opts.companionMods);
    const itemMeta =
      [itemExt, itemVer && itemVer !== "Local" ? `v${itemVer}` : ""]
        .filter(Boolean)
        .join(" • ") || t("term_mod", "{Mod}");

    return (
      <div
        key={m.hash || m.name}
        className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className={`w-10 h-10 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 ${opts.iconColorClass}`}
          >
            <span className="material-symbols-outlined !text-[19px]">
              {getModIcon(m, activeGameSchema, t)}
            </span>
          </div>
          <div className="flex flex-col min-w-0 flex-1">
            <span className="text-xs font-black text-[var(--text)] truncate">
              {getCleanModBaseName(m)}
            </span>
            <span className="text-[10px] font-semibold text-[var(--subtext)] truncate">
              {itemMeta}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenDossier && (
            <button
              type="button"
              onClick={() => onOpenDossier(m)}
              className="relative group/inspbtn w-8 h-8 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[15px]">
                {t("icon_deployed_code", "deployed_code")}
              </span>
              <HoverTooltip
                className="z-[100] !right-0 !translate-x-0 !left-auto"
                title={t("inspect", "Inspect")}
              />
            </button>
          )}
          <button
            type="button"
            onClick={opts.onRemove}
            className="w-8 h-8 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined !text-[15px]">
              {t("icon_close", "close")}
            </span>
          </button>
        </div>
      </div>
    );
  };

  const renderLeadBenchCard = () => {
    if (shelterActive) {
      return (
        <LiquidGlassAlertCard
          key="__lab_lead_bench_card"
          icon={t("icon_radar", "radar")}
          accentVar="var(--success)"
          iconColorClass="text-[var(--success)]"
          badgeIcon={t("icon_science", "science")}
          badgeLabel={t("active", "Active")}
          overline={t("lab_test_bench_title", "Active Test Bench")}
          title={
            stagedPrimaryTitle ||
            t("test_running_wait", "Sandbox monitoring is active...")
          }
          description={benchSummaryParts}
          actionIcon={t("icon_radar", "radar")}
          actionLabel={t("btn_view_test", "View Active Test")}
          onClick={() => setShowTestPanel(true)}
          onAction={() => setShowTestPanel(true)}
        />
      );
    }

    if (activeLabMod) {
      return (
        <LiquidGlassAlertCard
          key="__lab_lead_bench_card"
          icon={t("icon_science", "science")}
          accentVar="var(--accent)"
          iconColorClass="text-[var(--accent)]"
          badgeIcon={t("icon_check_circle", "check_circle")}
          badgeLabel={t("selected", "Selected")}
          overline={t("lab_test_bench_title", "Active Test Bench")}
          title={stagedPrimaryTitle}
          description={benchSummaryParts}
          actionIcon={t("icon_bolt", "bolt")}
          actionLabel={t("btn_initiate_swap", "Conduct Experiment")}
          onClick={() => setShowBenchDrawer?.(true)}
          onAction={() => setShowBenchDrawer?.(true)}
        />
      );
    }

    return (
      <LiquidGlassAlertCard
        key="__lab_lead_bench_card"
        icon={t("icon_science", "science")}
        accentVar="var(--accent)"
        iconColorClass="text-[var(--accent)]"
        badgeIcon={t("icon_biotech", "biotech")}
        badgeLabel={t("term_lab", "{Lab}")}
        overline={t("tab_lab_builder", "Environment Builder")}
        title={t("lab_test_bench_title", "Active Test Bench")}
        description={t(
          "lab_lead_bench_idle_desc",
          "Click any {mod} card to stage an isolated sandbox run, or open the Test Bench to configure dependencies, conflict checks, and save safeguards."
        )}
        actionIcon={t("icon_tune", "tune")}
        actionLabel={t("configure", "Configure")}
        onClick={() => setShowBenchDrawer?.(true)}
        onAction={() => setShowBenchDrawer?.(true)}
      />
    );
  };

  return (
    <>
      <div className="flex flex-col gap-5 animate-in fade-in slide-in-from-bottom-8 duration-700 w-full pb-32">
        <CommandScreenSectionHeading
          title={t("lab_vault_catalog_title", "{Vault} {Mods}")}
          subtitle={t(
            "lab_vault_catalog_subtitle",
            "Select a {mod} to isolate and test in the sandbox"
          )}
          icon={t("icon_inventory_2", "inventory_2")}
          onJump={() => setShowBenchDrawer?.(true)}
        />

        {filteredBuilderCandidates.length === 0 ? (
          <div className="sa-card-grid">
            {renderLeadBenchCard()}
            <EmptyState
              icon={
                builderSearch || builderFilter !== "all"
                  ? t("icon_search_off", "search_off")
                  : t("icon_science", "science")
              }
              title={
                builderSearch || builderFilter !== "all"
                  ? t("no_matches", "No matches found")
                  : t("shared_no_signatures", "No Signatures Found")
              }
              action={
                (builderSearch || builderFilter !== "all") && onClearBuilderFilters ? (
                  <ActionButton
                    variant="glass"
                    icon={t("icon_filter_alt_off", "filter_alt_off")}
                    label={t("clear", "Clear")}
                    onClick={onClearBuilderFilters}
                  />
                ) : undefined
              }
              className="col-span-full py-12"
            />
          </div>
        ) : (
          <div ref={virtual.containerRef} className="w-full">
            {virtual.topPadding > 0 && (
              <div
                style={{ height: `${virtual.topPadding}px` }}
                aria-hidden="true"
              />
            )}

            <div ref={virtual.gridRef} className="sa-card-grid">
              {visibleEntries.map((entry: any, localIdx: number) => {
                if (entry?.__isLeadBenchCard) {
                  return renderLeadBenchCard();
                }

                const candidate = entry;
                const realIdx = virtual.isVirtualized
                  ? virtual.startIndex + localIdx
                  : localIdx;

                const isPrimaryStaged = Boolean(
                  activeLabMod &&
                    ((candidate.hash && activeLabMod.hash === candidate.hash) ||
                      (!candidate.hash && activeLabMod.name === candidate.name))
                );
                const isExtraStaged = Boolean(
                  candidate.hash &&
                    stagedExtras.some((e: any) => e.hash === candidate.hash)
                );
                const isConflictStaged = Boolean(
                  candidate.hash &&
                    ((conflictTarget &&
                      conflictTarget.hash === candidate.hash) ||
                      conflictExtras.some(
                        (e: any) => e.hash === candidate.hash
                      ))
                );
                const isAnyStaged =
                  isPrimaryStaged || isExtraStaged || isConflictStaged;
                const isTested = Boolean(
                  candidate?.hash && testedModHashes.has(candidate.hash)
                );
                const candExt = getModExtensionLabel(
                  candidate,
                  activeGameSchema,
                  modList
                );
                const candVer = getModVersionLabel(candidate, modList);
                const candAuthor =
                  candidate.author || candidate.master_author || "";
                const candStatusLower = String(
                  candidate?.status || ""
                ).toLowerCase();
                const isFlagged =
                  candStatusLower.includes("unstable") ||
                  candStatusLower.includes("corrupted") ||
                  candStatusLower.includes("broken");

                const cleanTitle = getCleanModBaseName(candidate);
                const modIcon = getModIcon(candidate, activeGameSchema, t);
                const rawImg = candidate.image_url || candidate.imageUrl || "";
                const coverImg =
                  showImages &&
                  rawImg &&
                  String(rawImg) !== "null" &&
                  String(rawImg).trim() !== ""
                    ? String(rawImg)
                    : undefined;

                let statusIcon = t("icon_schedule", "schedule");
                let statusColor = "text-[var(--subtext)]";
                let statusLabel = t("lab_status_untested", "Untested");

                if (isFlagged) {
                  statusIcon = t("icon_warning", "warning");
                  statusColor = "text-[var(--warning)]";
                  statusLabel = t("label_unstable", "Unstable");
                } else if (isTested) {
                  statusIcon = t("icon_check_circle", "check_circle");
                  statusColor = "text-[var(--success)]";
                  statusLabel = t("lab_status_tested", "Tested");
                }

                let benchRoleChip: {
                  icon: string;
                  color: string;
                  label: string;
                } | null = null;
                if (isPrimaryStaged) {
                  benchRoleChip = {
                    icon: t("icon_science", "science"),
                    color: "text-[var(--accent)]",
                    label: t("lab_role_primary", "Primary {Mod}"),
                  };
                } else if (isExtraStaged) {
                  benchRoleChip = {
                    icon: t("icon_hub", "hub"),
                    color: "text-[var(--accent)]",
                    label: t("lab_role_dependency", "Dependency"),
                  };
                } else if (isConflictStaged) {
                  benchRoleChip = {
                    icon: t("icon_compare_arrows", "compare_arrows"),
                    color: "text-[var(--warning)]",
                    label: t("lab_role_conflict", "Conflict Check"),
                  };
                }

                return (
                  <UniversalCard
                    key={candidate.hash || `${candidate.name}-${realIdx}`}
                    layout="vertical"
                    isActive={isAnyStaged}
                    image={coverImg}
                    icon={!coverImg ? modIcon : undefined}
                    customIcon={
                      <DynamicArtifactPreviewBanner
                        data={candidate}
                        icon={modIcon}
                        heightClass="h-full"
                      />
                    }
                    title={cleanTitle}
                    subtitle={
                      candAuthor &&
                      String(candAuthor).trim().toLowerCase() !== "unknown"
                        ? getCleanModBaseName(candAuthor)
                        : t("unknown", "Unknown")
                    }
                    onClick={() => {
                      if (shelterActive) {
                        setShowBenchDrawer?.(true);
                        return;
                      }
                      if (isAnyStaged) {
                        setShowBenchDrawer?.(true);
                        return;
                      }
                      stageCandidateAsPrimary(candidate, true);
                    }}
                    onContextMenu={(e) => {
                      const menuItems: SanctuaryContextMenuItem[] = [
                        {
                          label: isPrimaryStaged
                            ? t("lab_test_bench_title", "Active Test Bench")
                            : t("lab_role_primary", "Primary {Mod}"),
                          icon: t("icon_science", "science"),
                          variant: "accent",
                          onClick: () => {
                            if (isPrimaryStaged) {
                              setShowBenchDrawer?.(true);
                            } else {
                              stageCandidateAsPrimary(candidate, true);
                            }
                          },
                        },
                      ];

                      if (activeLabMod && !isPrimaryStaged) {
                        menuItems.push({
                          label: isExtraStaged
                            ? t("remove", "Remove")
                            : t("lab_add_as_dep", "Add as Dependency"),
                          icon: isExtraStaged
                            ? t("icon_close", "close")
                            : t("icon_hub", "hub"),
                          onClick: () => {
                            if (isExtraStaged) {
                              setStagedExtras(
                                stagedExtras.filter(
                                  (x: any) => x.hash !== candidate.hash
                                )
                              );
                            } else {
                              setStagedExtras([...stagedExtras, candidate]);
                            }
                          },
                        });
                        menuItems.push({
                          label: isConflictStaged
                            ? t("remove", "Remove")
                            : t(
                                "lab_set_as_conflict",
                                "Test Conflict Against"
                              ),
                          icon: isConflictStaged
                            ? t("icon_close", "close")
                            : t("icon_compare_arrows", "compare_arrows"),
                          onClick: () => {
                            if (isConflictStaged) {
                              if (conflictTarget?.hash === candidate.hash) {
                                setConflictTarget(null);
                              }
                              setConflictExtras(
                                conflictExtras.filter(
                                  (x: any) => x.hash !== candidate.hash
                                )
                              );
                            } else {
                              setConflictTarget(candidate);
                            }
                          },
                        });
                      }

                      if (isPrimaryStaged && !shelterActive) {
                        menuItems.push({
                          label: t("clear", "Clear"),
                          icon: t("icon_restart_alt", "restart_alt"),
                          variant: "danger",
                          onClick: () => abortLab(),
                        });
                      }

                      if (onOpenDossier) {
                        menuItems.push({
                          label: t("inspect", "Inspect"),
                          icon: t("icon_deployed_code", "deployed_code"),
                          dividerBefore: true,
                          onClick: () => onOpenDossier(candidate),
                        });
                      }
                      openSanctuaryContextMenu(e, menuItems);
                    }}
                    imageOverlay={
                      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-20 pointer-events-none max-w-[88%]">
                        {benchRoleChip && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span
                              className={`material-symbols-outlined !text-[12px] ${benchRoleChip.color}`}
                            >
                              {benchRoleChip.icon}
                            </span>
                            <span>{benchRoleChip.label}</span>
                          </span>
                        )}
                        <span className={VAULT_CHIP_CLASS}>
                          <span
                            className={`material-symbols-outlined !text-[12px] ${statusColor}`}
                          >
                            {statusIcon}
                          </span>
                          <span>{statusLabel}</span>
                        </span>
                      </div>
                    }
                    badges={
                      <>
                        {candExt && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                              {t("icon_deployed_code", "deployed_code")}
                            </span>
                            <span>{candExt}</span>
                          </span>
                        )}
                        {candVer && candVer !== "Local" && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                              {t("icon_sell", "sell")}
                            </span>
                            <span>{`v${candVer}`}</span>
                          </span>
                        )}
                      </>
                    }
                    footer={
                      <div className="flex items-center justify-between w-full gap-2">
                        <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
                          {benchRoleChip ? benchRoleChip.label : statusLabel}
                        </span>
                        <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0 ml-auto">
                          {isAnyStaged
                            ? t("configure", "Configure")
                            : t("select", "Select")}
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

            {virtual.bottomPadding > 0 && (
              <div
                style={{ height: `${virtual.bottomPadding}px` }}
                aria-hidden="true"
              />
            )}
          </div>
        )}
      </div>

      {/* ACTIVE TEST BENCH SIDE PANEL DRAWER */}
      <SidePanel
        isOpen={Boolean(showBenchDrawer)}
        onClose={() => setShowBenchDrawer?.(false)}
        widthClass="w-[92vw] md:w-[680px]"
        backdropZ="z-[39500]"
        panelZ="z-[39501]"
        icon={t("icon_science", "science")}
        iconColorClass={
          shelterActive ? "text-[var(--success)]" : "text-[var(--accent)]"
        }
        title={t("lab_test_bench_title", "Active Test Bench")}
        subtitle={t(
          "lab_test_bench_subtitle",
          "Configure dependencies, conflicts, and sandbox safeguards"
        )}
        headerActions={
          activeLabMod && !shelterActive ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_restart_alt", "restart_alt")}
                variant="danger"
                tooltip={t("clear", "Clear")}
                onClick={abortLab}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-5 w-full pb-10">
          <SidePanelHeroCard
            icon={
              shelterActive
                ? t("icon_radar", "radar")
                : t("icon_science", "science")
            }
            overline={t("tab_lab_builder", "Environment Builder")}
            title={
              stagedPrimaryTitle ||
              t("lab_empty_primary_title", "Select a {Mod} to Test")
            }
            subtitle={
              activeLabMod
                ? benchSummaryParts
                : t(
                    "lab_test_bench_subtitle",
                    "Configure dependencies, conflicts, and sandbox safeguards"
                  )
            }
            badge={
              shelterActive
                ? t("active", "Active")
                : activeLabMod
                  ? t("selected", "Selected")
                  : t("term_lab", "{Lab}")
            }
            badgeIcon={
              shelterActive
                ? t("icon_radar", "radar")
                : t("icon_science", "science")
            }
            variant={shelterActive ? "success" : "accent"}
          >
            <div className="flex flex-col gap-2 w-full pt-1">
              {!shelterActive ? (
                <>
                  <div className="flex items-center gap-2 w-full">
                    <ActionButton
                      variant="accent"
                      className="flex-1"
                      disabled={!activeLabMod}
                      icon={t("icon_bolt", "bolt")}
                      label={t("btn_initiate_swap", "Conduct Experiment")}
                      onClick={() => {
                        setShowBenchDrawer?.(false);
                        runCombinedHotSwap();
                      }}
                    />
                    {activeLabMod && (
                      <ActionButton
                        variant="glass"
                        icon={t("icon_restart_alt", "restart_alt")}
                        label={t("clear", "Clear")}
                        onClick={abortLab}
                      />
                    )}
                  </div>
                  {linkedTool && activeLabMod && (
                    <ActionButton
                      variant="glass"
                      className="w-full"
                      icon={t("icon_build_circle", "build_circle")}
                      label={`${t("lab_btn_launch_tool", "Launch Linked Tool")} (${linkedTool.name})`}
                      onClick={() => {
                        setShowBenchDrawer?.(false);
                        runCombinedHotSwap(linkedTool.path);
                      }}
                    />
                  )}
                </>
              ) : (
                <ActionButton
                  variant="primary"
                  className="w-full"
                  icon={t("icon_radar", "radar")}
                  label={t("btn_view_test", "View Active Test")}
                  onClick={() => {
                    setShowBenchDrawer?.(false);
                    setShowTestPanel(true);
                  }}
                />
              )}
            </div>
          </SidePanelHeroCard>

          {/* STEP 1: PRIMARY MOD */}
          <UniversalGroup
            title={t("lab_slot_primary_title", "1. Primary {Mod}")}
            icon={t("icon_science", "science")}
            headerAction={
              activeLabMod ? (
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                    {t("icon_check_circle", "check_circle")}
                  </span>
                  <span>{t("selected", "Selected")}</span>
                </span>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-3">
              {!activeLabMod ? (
                <ModSearchDropdown
                  modList={
                    Array.isArray(builderBaseMods) && builderBaseMods.length > 0
                      ? builderBaseMods
                      : filteredBuilderCandidates
                  }
                  selectedItem={null}
                  onSelect={(m: any) => {
                    if (m) stageCandidateAsPrimary(m, false);
                  }}
                  onClear={() => {}}
                  placeholder={t(
                    "lab_empty_primary_title",
                    "Select a {Mod} to Test"
                  )}
                />
              ) : (
                renderBenchModCard(activeLabMod, {
                  iconColorClass: "text-[var(--accent)]",
                  onRemove: abortLab,
                  companionMods: stagedExtras,
                })
              )}

              {activeLabMod && missingDeps.length > 0 && (
                <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-[var(--text)]">
                    <span className="material-symbols-outlined !text-[14px] text-[var(--danger)]">
                      {t("icon_warning", "warning")}
                    </span>
                    <span>{t("missing_deps", "Missing Dependencies")}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {missingDeps.map((depObj: any, idx: any) => {
                      const depName =
                        typeof depObj === "string"
                          ? depObj
                          : depObj.displayName ||
                            depObj.name ||
                            t("unknown", "Unknown");
                      const depId = typeof depObj === "string" ? null : depObj.id;
                      return (
                        <button
                          key={depId || idx}
                          type="button"
                          onClick={async () => {
                            if (!onOpenDossier) return;
                            let data = null;
                            if (depId) {
                              const { data: d } = await supabase
                                .from("mods")
                                .select("*")
                                .eq("id", depId)
                                .eq("compliance_tier", 0)
                                .in("status", [
                                  "stable",
                                  "unstable",
                                  "corrupted",
                                  "pending",
                                ])
                                .single();
                              data = d;
                            } else {
                              const searchTerms = depName
                                .split(" ")
                                .map((term: string) => term.trim())
                                .filter(Boolean)
                                .join("%");
                              const { data: d } = await supabase
                                .from("mods")
                                .select("*")
                                .ilike("name", `%${searchTerms}%`)
                                .eq("compliance_tier", 0)
                                .in("status", [
                                  "stable",
                                  "unstable",
                                  "corrupted",
                                  "pending",
                                ])
                                .limit(1)
                                .maybeSingle();
                              data = d;
                            }
                            if (data) {
                              onOpenDossier({ ...data, isNexusView: true });
                            } else {
                              onOpenDossier({
                                name: depName,
                                displayName: depName,
                                isNexusView: true,
                              });
                            }
                          }}
                          className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--text)_25%,transparent)] cursor-pointer transition-colors`}
                        >
                          <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                            {t("icon_warning", "warning")}
                          </span>
                          <span>{getCleanModBaseName(depName)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </UniversalGroup>

          {/* STEP 2: DEPENDENCIES */}
          <UniversalGroup
            title={t("lab_slot_deps_title", "2. Dependencies")}
            icon={t("icon_hub", "hub")}
            count={stagedExtras.length}
          >
            <div className="flex flex-col gap-2.5">
              <ModSearchDropdown
                modList={builderSymbioticMods}
                selectedItem={null}
                onSelect={(m: any) => {
                  if (m && !stagedExtras.find((e: any) => e.hash === m.hash)) {
                    setStagedExtras([...stagedExtras, m]);
                  }
                }}
                onClear={() => {}}
                placeholder={t("add_extra", "Add extra dependency...")}
              />

              {stagedExtras.length > 0 ? (
                <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto custom-scrollbar pr-0.5">
                  {stagedExtras.map((m: any) =>
                    renderBenchModCard(m, {
                      iconColorClass: "text-[var(--accent)]",
                      onRemove: () =>
                        setStagedExtras(
                          stagedExtras.filter((x: any) => x.hash !== m.hash)
                        ),
                      companionMods: activeLabMod ? [activeLabMod] : undefined,
                    })
                  )}
                </div>
              ) : (
                <span className="text-[11px] font-medium text-[var(--subtext)] opacity-75 px-0.5">
                  {t(
                    "lab_builder_no_deps_hint",
                    "No extra dependencies staged — only the primary {mod} will load."
                  )}
                </span>
              )}
            </div>
          </UniversalGroup>

          {/* STEP 3: OPTIONAL CONFLICT CHECK */}
          <UniversalGroup
            title={t("lab_slot_conflict_title", "3. Conflict Check")}
            icon={t("icon_compare_arrows", "compare_arrows")}
            headerAction={
              <span className={VAULT_CHIP_CLASS}>
                <span>{t("lab_optional_label", "Optional")}</span>
              </span>
            }
          >
            <div className="flex flex-col gap-2.5">
              {!conflictTarget ? (
                <ModSearchDropdown
                  modList={builderPrimaryAdversaryMods}
                  selectedItem={conflictTarget}
                  onSelect={setConflictTarget}
                  onClear={() => setConflictTarget(null)}
                  placeholder={t(
                    "lab_conflict_ph",
                    "Test compatibility against another {mod}..."
                  )}
                />
              ) : (
                <ModSearchDropdown
                  modList={builderExtraAdversaryMods}
                  selectedItem={null}
                  onSelect={(m: any) => {
                    if (
                      m &&
                      !conflictExtras.find((e: any) => e.hash === m.hash)
                    ) {
                      setConflictExtras([...conflictExtras, m]);
                    }
                  }}
                  onClear={() => {}}
                  placeholder={t("add_extra", "Add extra dependency...")}
                />
              )}

              {conflictTarget && (
                <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto custom-scrollbar pr-0.5">
                  {renderBenchModCard(conflictTarget, {
                    iconColorClass: "text-[var(--warning)]",
                    onRemove: () => {
                      setConflictTarget(null);
                      setConflictExtras([]);
                    },
                    companionMods: conflictExtras,
                  })}

                  {conflictExtras.map((m: any) =>
                    renderBenchModCard(m, {
                      iconColorClass: "text-[var(--subtext)]",
                      onRemove: () =>
                        setConflictExtras(
                          conflictExtras.filter((x: any) => x.hash !== m.hash)
                        ),
                      companionMods: conflictTarget
                        ? [conflictTarget]
                        : undefined,
                    })
                  )}
                </div>
              )}
            </div>
          </UniversalGroup>

          {/* STEP 4: SANDBOX SAFEGUARDS */}
          <UniversalGroup
            title={t("lab_safeguards_group_title", "4. Sandbox Safeguards")}
            icon={t("icon_shield", "shield")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setShowTestSaveModal(true)}
                className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] flex items-center gap-3 text-left transition-colors cursor-pointer min-w-0"
              >
                <div
                  className={`w-9 h-9 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 ${
                    testSaveStatus?.has_test_save
                      ? "text-[var(--accent)]"
                      : "text-[var(--warning)]"
                  }`}
                >
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_save", "save")}
                  </span>
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] truncate">
                    {t("lab_bench_save_label", "Test Save")}
                  </span>
                  <span className="text-xs font-bold text-[var(--text)] truncate">
                    {testSaveStatus?.active_test_save?.file_name ||
                      t("lab_test_save_btn_setup", "Set Up Test Save")}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleToggleAirgap(!airgapStatus.active)}
                className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] flex items-center gap-3 text-left transition-colors cursor-pointer min-w-0"
              >
                <div
                  className={`w-9 h-9 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 ${
                    airgapStatus.active
                      ? "text-[var(--success)]"
                      : "text-[var(--subtext)]"
                  }`}
                >
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_shield_lock", "shield_lock")}
                  </span>
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] truncate">
                    {t("lab_save_airgap_title", "Save Airgap Shield")}
                  </span>
                  <span className="text-xs font-bold text-[var(--text)] truncate">
                    {airgapStatus.active
                      ? t("enabled", "Enabled")
                      : t("lab_airgap_auto_on_run", "Auto on Launch")}
                  </span>
                </div>
              </button>
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>
    </>
  );
}

function LabReportsSection({
  reportsToList,
  filteredReports,
  logFilter,
  modList,
  activeGameSchema,
  selectedVersion,
  shelterActive,
  t,
  setSelectedReport,
  onOpenDossier,
  setActiveLabMod,
  setStagedExtras,
  setConflictTarget,
  setConflictExtras,
  setActiveTab,
  setShowBenchDrawer,
  submitLabReport,
  canSubmitLabReportItem,
}: any) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerFilter, setDrawerFilter] =
    useState<ReportsDrawerFilter>("all");
  const [drawerSearch, setDrawerSearch] = useState("");

  const openReportsDrawer = (initialFilter: ReportsDrawerFilter) => {
    setDrawerFilter(initialFilter);
    setDrawerOpen(true);
  };

  const fatalReports = useMemo(
    () =>
      (Array.isArray(filteredReports) ? filteredReports : []).filter((r: any) =>
        Boolean(r.errorFound)
      ),
    [filteredReports]
  );

  const successfulReports = useMemo(
    () =>
      (Array.isArray(filteredReports) ? filteredReports : []).filter(
        (r: any) => !r.errorFound
      ),
    [filteredReports]
  );

  const allReportsSource = useMemo(
    () => (Array.isArray(reportsToList) ? reportsToList : []),
    [reportsToList]
  );

  const allFatalCount = useMemo(
    () => allReportsSource.filter((r: any) => Boolean(r.errorFound)).length,
    [allReportsSource]
  );

  const allSuccessfulCount = useMemo(
    () => allReportsSource.filter((r: any) => !r.errorFound).length,
    [allReportsSource]
  );

  const drawerFilteredReports = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return allReportsSource.filter((report: any) => {
      const isErr = Boolean(report.errorFound);
      if (drawerFilter === "fail" && !isErr) return false;
      if (drawerFilter === "pass" && isErr) return false;
      if (!q) return true;

      const reportNum = resolveLabReportNumber(report, allReportsSource);
      const resolvedMod = resolveRealReportMod(
        report.mod,
        report.stagedExtras,
        modList
      );
      const cleanName = getCleanModBaseName(resolvedMod).toLowerCase();
      const rawName = String(
        resolvedMod?.name || report.mod?.name || report.mod || ""
      ).toLowerCase();
      const vsName = report.conflictTarget
        ? getCleanModBaseName(report.conflictTarget).toLowerCase()
        : "";
      const modExt = String(
        getModExtensionLabel(
          resolvedMod,
          activeGameSchema,
          modList,
          report.stagedExtras
        ) || ""
      ).toLowerCase();
      const modVer = String(
        getModVersionLabel(resolvedMod, modList, report.stagedExtras) || ""
      ).toLowerCase();
      const snippet = String(report.logSnippet || "").toLowerCase();
      const reportTag = `lab_report_${reportNum}`;

      return (
        cleanName.includes(q) ||
        rawName.includes(q) ||
        vsName.includes(q) ||
        reportTag.includes(q) ||
        String(reportNum) === q ||
        modExt.includes(q) ||
        modVer.includes(q) ||
        snippet.includes(q)
      );
    });
  }, [allReportsSource, drawerFilter, drawerSearch, modList, activeGameSchema]);

  const drawerVirtual = useVirtualWindow({
    count: drawerFilteredReports.length,
    estimateSize: 235,
    gap: 14,
    overscan: 3,
    threshold: 15,
    columns: 3,
  });

  const visibleDrawerReports = useMemo(
    () =>
      drawerVirtual.isVirtualized
        ? drawerFilteredReports.slice(
            drawerVirtual.startIndex,
            drawerVirtual.endIndex
          )
        : drawerFilteredReports,
    [
      drawerFilteredReports,
      drawerVirtual.isVirtualized,
      drawerVirtual.startIndex,
      drawerVirtual.endIndex,
    ]
  );

  const showFatalLane = logFilter !== "pass";
  const showSuccessfulLane = logFilter !== "fail";

  return (
    <>
      <CommandScreenLayout className="animate-in fade-in slide-in-from-bottom-8 duration-700 pb-32">
        {allReportsSource.length === 0 ? (
          <EmptyState
            icon={t("icon_terminal", "terminal")}
            title={t("lab_reports_empty", "No Reports Generated Yet")}
            subtitle={t(
              "lab_reports_empty_desc",
              "Run a test in the Environment Builder to generate a report."
            )}
            action={
              <ActionButton
                variant="accent"
                icon={t("icon_science", "science")}
                label={t("tab_lab_builder", "Environment Builder")}
                onClick={() => setActiveTab("BUILDER")}
              />
            }
            className="py-16"
          />
        ) : (
          <div className="flex flex-col gap-10 w-full">
            {/* LANE 1: SUCCESSFUL OUTCOMES (1 LEAD ACTION CARD + TOP 7) */}
            {showSuccessfulLane && (
              <div className="flex flex-col gap-4 w-full">
                <CommandScreenSectionHeading
                  title={t(
                    "lab_reports_success_lane_title",
                    "Successful Outcomes"
                  )}
                  subtitle={t(
                    "lab_reports_success_lane_sub",
                    "Clean sandbox sessions verified with zero runtime exceptions"
                  )}
                  icon={t("icon_check_circle", "check_circle")}
                  iconColorClass="text-[var(--success)]"
                  onJump={() => openReportsDrawer("pass")}
                />

                <div className="sa-card-grid">
                  <LiquidGlassAlertCard
                    icon={t("icon_check_circle", "check_circle")}
                    accentVar="var(--success)"
                    iconColorClass="text-[var(--success)]"
                    badgeIcon={t("icon_verified", "verified")}
                    badgeLabel={`${successfulReports.length} ${t("status_stable", "Stable")}`}
                    overline={t("tab_lab_reports", "Lab Reports")}
                    title={t(
                      "lab_reports_success_lane_title",
                      "Successful Outcomes"
                    )}
                    description={t(
                      "lab_reports_success_lead_desc",
                      "Verified clean sandbox runs with zero runtime exceptions detected. Open the full searchable list to inspect all session certificates."
                    )}
                    actionIcon={t("icon_open_in_new", "open_in_new")}
                    actionLabel={`${t("view_all", "View All")} (${allSuccessfulCount})`}
                    onClick={() => openReportsDrawer("pass")}
                    onAction={() => openReportsDrawer("pass")}
                  />

                  {successfulReports.slice(0, 7).map((report: any) =>
                    renderLabReportUniversalCard({
                      report,
                      reportsToList: allReportsSource,
                      modList,
                      activeGameSchema,
                      selectedVersion,
                      shelterActive,
                      t,
                      setSelectedReport,
                      onOpenDossier,
                      setActiveLabMod,
                      setStagedExtras,
                      setConflictTarget,
                      setConflictExtras,
                      setActiveTab,
                      setShowBenchDrawer,
                      submitLabReport,
                      canSubmitLabReportItem,
                    })
                  )}
                </div>
              </div>
            )}

            {/* LANE 2: FATAL OUTCOMES (1 LEAD ACTION CARD + TOP 7) */}
            {showFatalLane && (
              <div className="flex flex-col gap-4 w-full">
                <CommandScreenSectionHeading
                  title={t("lab_reports_fatal_lane_title", "Fatal Outcomes")}
                  subtitle={t(
                    "lab_reports_fatal_lane_sub",
                    "Crash captures, exception logs, and detected {mod} collisions"
                  )}
                  icon={t("icon_warning", "warning")}
                  iconColorClass={
                    fatalReports.length > 0
                      ? "text-[var(--danger)]"
                      : "text-[var(--success)]"
                  }
                  onJump={() => openReportsDrawer("fail")}
                />

                <div className="sa-card-grid">
                  <LiquidGlassAlertCard
                    icon={
                      fatalReports.length > 0
                        ? t("icon_warning", "warning")
                        : t("icon_verified_user", "verified_user")
                    }
                    accentVar={
                      fatalReports.length > 0
                        ? "var(--danger)"
                        : "var(--success)"
                    }
                    iconColorClass={
                      fatalReports.length > 0
                        ? "text-[var(--danger)]"
                        : "text-[var(--success)]"
                    }
                    badgeIcon={t("icon_terminal", "terminal")}
                    badgeLabel={`${fatalReports.length} ${t("fatal", "Fatal")}`}
                    overline={t("tab_lab_reports", "Lab Reports")}
                    title={t("lab_reports_fatal_lane_title", "Fatal Outcomes")}
                    description={
                      fatalReports.length > 0
                        ? t(
                            "lab_reports_fatal_lead_desc",
                            "Sandbox sessions that triggered runtime exceptions, crashes, or collision faults. Open the full searchable list to inspect logs and diagnostics."
                          )
                        : t(
                            "lab_reports_zero_fatal_desc",
                            "Zero fatal exceptions or crashes recorded across your matching {Lab} reports."
                          )
                    }
                    actionIcon={t("icon_open_in_new", "open_in_new")}
                    actionLabel={`${t("view_all", "View All")} (${allFatalCount})`}
                    onClick={() => openReportsDrawer("fail")}
                    onAction={() => openReportsDrawer("fail")}
                  />

                  {fatalReports.slice(0, 7).map((report: any) =>
                    renderLabReportUniversalCard({
                      report,
                      reportsToList: allReportsSource,
                      modList,
                      activeGameSchema,
                      selectedVersion,
                      shelterActive,
                      t,
                      setSelectedReport,
                      onOpenDossier,
                      setActiveLabMod,
                      setStagedExtras,
                      setConflictTarget,
                      setConflictExtras,
                      setActiveTab,
                      setShowBenchDrawer,
                      submitLabReport,
                      canSubmitLabReportItem,
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </CommandScreenLayout>

      {/* FULL SEARCHABLE LAB REPORTS SIDE PANEL DRAWER (STACKS CLEANLY BELOW REPORT DETAIL DRAWER) */}
      <SidePanel
        isOpen={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setDrawerSearch("");
        }}
        widthClass="w-[95vw] md:w-[920px] lg:w-[1000px]"
        backdropZ="z-[39000]"
        panelZ="z-[39001]"
        icon={
          drawerFilter === "fail"
            ? t("icon_warning", "warning")
            : drawerFilter === "pass"
              ? t("icon_check_circle", "check_circle")
              : t("icon_terminal", "terminal")
        }
        iconColorClass={
          drawerFilter === "fail"
            ? "text-[var(--danger)]"
            : drawerFilter === "pass"
              ? "text-[var(--success)]"
              : "text-[var(--accent)]"
        }
        title={
          drawerFilter === "fail"
            ? t("lab_reports_fatal_lane_title", "Fatal Outcomes")
            : drawerFilter === "pass"
              ? t("lab_reports_success_lane_title", "Successful Outcomes")
              : t("tab_lab_reports", "Lab Reports")
        }
        subtitle={`${drawerFilteredReports.length} / ${allReportsSource.length} ${t("tab_lab_reports", "Lab Reports")}`}
      >
        <div className="flex flex-col gap-4 w-full pb-10">
          <SidePanelFilterBar>
            <DashboardStatTile
              variant="filter"
              icon={t("icon_terminal", "terminal")}
              label={t("filter_all", "All")}
              number={allReportsSource.length}
              isActive={drawerFilter === "all"}
              onClick={() => setDrawerFilter("all")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_check_circle", "check_circle")}
              label={t("lab_reports_success_lane_title", "Successful Outcomes")}
              number={allSuccessfulCount}
              isActive={drawerFilter === "pass"}
              onClick={() => setDrawerFilter("pass")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_warning", "warning")}
              label={t("lab_reports_fatal_lane_title", "Fatal Outcomes")}
              number={allFatalCount}
              isActive={drawerFilter === "fail"}
              onClick={() => setDrawerFilter("fail")}
            />
          </SidePanelFilterBar>

          {/* FULL SEARCH INPUT */}
          <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] flex items-center gap-2.5 transition-colors w-full">
            <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] shrink-0">
              {t("icon_search", "search")}
            </span>
            <input
              type="text"
              value={drawerSearch}
              onChange={(e) => setDrawerSearch(e.target.value)}
              placeholder={
                t(
                  "lab_reports_drawer_search_ph",
                  "Search reports by {mod} name, report #, conflict target, or log text..."
                ) as string
              }
              className="bg-transparent border-none outline-none text-xs font-semibold text-[var(--text)] placeholder:text-[var(--subtext)] placeholder:opacity-65 w-full min-w-0"
            />
            {drawerSearch.trim().length > 0 && (
              <button
                type="button"
                onClick={() => setDrawerSearch("")}
                className="w-6 h-6 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_close", "close")}
                </span>
              </button>
            )}
          </div>

          {drawerFilteredReports.length === 0 ? (
            <EmptyState
              icon={t("icon_search_off", "search_off")}
              title={t("no_matches", "No matches found")}
              action={
                drawerSearch || drawerFilter !== "all" ? (
                  <ActionButton
                    variant="glass"
                    icon={t("icon_filter_alt_off", "filter_alt_off")}
                    label={t("clear", "Clear")}
                    onClick={() => {
                      setDrawerSearch("");
                      setDrawerFilter("all");
                    }}
                  />
                ) : undefined
              }
              className="py-12"
            />
          ) : (
            <div ref={drawerVirtual.containerRef} className="w-full">
              {drawerVirtual.topPadding > 0 && (
                <div
                  style={{ height: `${drawerVirtual.topPadding}px` }}
                  aria-hidden="true"
                />
              )}

              <div
                ref={drawerVirtual.gridRef}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5"
              >
                {visibleDrawerReports.map((report: any) =>
                  renderLabReportUniversalCard({
                    report,
                    reportsToList: allReportsSource,
                    modList,
                    activeGameSchema,
                    selectedVersion,
                    shelterActive,
                    t,
                    setSelectedReport,
                    onOpenDossier,
                    setActiveLabMod,
                    setStagedExtras,
                    setConflictTarget,
                    setConflictExtras,
                    setActiveTab,
                    setShowBenchDrawer,
                    onCloseDrawerBeforeNavigate: () => setDrawerOpen(false),
                    submitLabReport,
                    canSubmitLabReportItem,
                    compact: true,
                  })
                )}
              </div>

              {drawerVirtual.bottomPadding > 0 && (
                <div
                  style={{ height: `${drawerVirtual.bottomPadding}px` }}
                  aria-hidden="true"
                />
              )}
            </div>
          )}
        </div>
      </SidePanel>
    </>
  );
}

export function LabBuilderAndReportsTabs(props: any) {
  const {
    activeTab,
    knownErrorSearch,
    setKnownErrorSearch,
    setKnownErrorFilter,
    knownErrorFilter,
    setKnownErrorLabBehavior,
    knownErrorLabBehavior,
    setKnownErrorFileHint,
    knownErrorFileHint,
    knownErrorSort,
  } = props;

  return (
    <>
      {activeTab === "BUILDER" && <LabBuilderSection {...props} />}

      {activeTab === "REPORTS" && <LabReportsSection {...props} />}

      {activeTab === "KNOWN_ERRORS" && (
        <div className="flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-8 duration-700 w-full pb-32">
          <KnownErrorRulesManager
            searchQuery={knownErrorSearch}
            onClearSearch={() => {
              setKnownErrorSearch("");
              setKnownErrorFilter("all");
              setKnownErrorLabBehavior("all");
              setKnownErrorFileHint("all");
            }}
            canEdit={false}
            severityFilter={knownErrorFilter}
            onSeverityFilterChange={setKnownErrorFilter}
            labBehaviorFilter={knownErrorLabBehavior}
            fileHintFilter={knownErrorFileHint}
            sortBy={knownErrorSort}
          />
        </div>
      )}
    </>
  );
}
