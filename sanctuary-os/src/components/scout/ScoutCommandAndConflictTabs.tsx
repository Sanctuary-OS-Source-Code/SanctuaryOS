import { useState } from "react";
import {
  EmptyState,
  ActionButton,
  ActionPill,
  countBlueprintArtifacts,
} from "../../shared";
import { formatDisplayName } from "../../shared";
import { UniversalCard } from "../universal/UniversalCard";
import { LiquidGlassAlertCard } from "../patch-readiness/LiquidGlassReadinessWidgets";
import ConflictCard from "../../shared-components/ConflictCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../../shared-components/ContextMenu";
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSidebar,
  CommandScreenQuickLink,
  CommandScreenMetricTile,
  CommandScreenSectionHeading,
} from "../../hub-components/SharedCommandScreenLayout";
import { VAULT_CHIP_CLASS } from "../../shared-components/constants";
import {
  MassConflictLaneTier,
  ScoutMassConflictSidePanel,
} from "./ScoutMassConflictSidePanel";

export function ScoutCommandAndConflictTabs({
  t,
  removeLoadOrderRule,
  loading,
  scanProgress,
  error,
  hasScanned,
  setShowUndoPanel,
  stats,
  playSets,
  activeGameSchema,
  scanScope,
  setScanScope,
  ignoredPairs,
  fatalConflicts,
  tuningConflicts,
  cloneConflicts,
  softConflicts,
  activeTab,
  setActiveTab,
  setOverrideTab,
  blueprintSearch,
  setBlueprintSearch,
  activeConflictSeverity,
  stripKnownModExt,
  compiledOrder,
  selectedForVault,
  setConfirmMassVault,
  confirmMassVault,
  isBulkMode,
  setIsBulkMode,
  setActiveConflictRes,
  hydrateCachedScope,
  runRadar,
  ignoreConflict,
  vaultSingleScript,
  applyOverride,
  batchVaultMods,
  batchIgnoreConflicts,
  batchApplyOverrides,
  totalOverridesCount,
  filteredFatal,
  filteredTuning,
  filteredClone,
  filteredSoft,
  getConflictLoadOrderInfo,
}: any) {
  const [massResolveLane, setMassResolveLane] =
    useState<MassConflictLaneTier | null>(null);

  const activeMassConflicts =
    massResolveLane === 4
      ? filteredFatal
      : massResolveLane === 3
        ? filteredTuning
        : massResolveLane === 2
          ? filteredClone
          : massResolveLane === 1
            ? filteredSoft
            : [];

  const totalProg = Number(scanProgress?.total || 0);
  const doneProg = Number(scanProgress?.processed || 0);
  const pctProg =
    totalProg > 0
      ? Math.min(100, Math.max(4, Math.round((doneProg / totalProg) * 100)))
      : 18;
  const phaseStr = String(scanProgress?.phase || "discovering");
  const liveProgressSubtitle =
    phaseStr === "correlating"
      ? t(
          "radar_prog_correlating_det",
          "Cross-referencing exclusive slots, declared rules, file paths, and duplicates..."
        )
      : totalProg > 0
        ? t(
            "radar_prog_analyzing_det",
            "Checking file paths & duplicate signatures: {0} / {1} ({2}%)"
          )
            .replace("{0}", doneProg.toLocaleString())
            .replace("{1}", totalProg.toLocaleString())
            .replace("{2}", String(pctProg))
        : t(
            "radar_prog_discovering",
            "Discovering active {mods} in {Blueprint}..."
          );

  const renderLiveScanCard = () => (
    <LiquidGlassAlertCard
      icon={t("icon_progress_activity", "progress_activity")}
      accentVar="var(--accent)"
      iconColorClass="text-[var(--accent)]"
      spinIcon={true}
      badgeIcon={t("icon_radar", "radar")}
      badgeLabel={totalProg > 0 ? `${pctProg}%` : scanScope || t("scanning", "Scanning")}
      overline={t("conflict_radar_title", "Conflict Radar")}
      title={t("scanning_title", "Scanning {Blueprint}...")}
      description={liveProgressSubtitle}
    >
      <div className="flex flex-col gap-2 w-full">
        <div className="w-full h-2 rounded-full glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] overflow-hidden p-[1px]">
          <div
            className={`h-full rounded-full bg-[var(--accent)] transition-all duration-200 ${
              totalProg === 0 ? "animate-pulse" : ""
            }`}
            style={{ width: `${pctProg}%` }}
          />
        </div>
        {scanProgress?.currentFile && (
          <span className="text-[11px] font-mono text-[var(--subtext)] opacity-80 truncate block">
            {scanProgress.currentFile}
          </span>
        )}
      </div>
    </LiquidGlassAlertCard>
  );

  return (
    <>
                    {activeTab === "COMMAND" && (() => {
                        const cycleCount = Array.isArray(compiledOrder?.cycles) ? compiledOrder.cycles.length : 0;
                        const actionableConflicts = [
                            ...fatalConflicts.map((c: any) => ({ item: c, tier: 4 })),
                            ...tuningConflicts.map((c: any) => ({ item: c, tier: 3 })),
                            ...cloneConflicts.map((c: any) => ({ item: c, tier: 2 })),
                        ];
                        const elevatedTierCount = Array.isArray(compiledOrder?.items)
                            ? compiledOrder.items.filter((it: any) => Boolean(it?.tierFolder)).length
                            : 0;
                        const scannedModCount = stats?.packages || (Array.isArray(compiledOrder?.items) ? compiledOrder.items.length : 0);
                        const hasNeedsAttention =
                            loading ||
                            !hasScanned ||
                            cycleCount > 0 ||
                            fatalConflicts.length > 0 ||
                            tuningConflicts.length > 0 ||
                            cloneConflicts.length > 0;

                        return (
                        <CommandScreenLayout>
                            <CommandScreenBody>
                                <CommandScreenMain>
                                    {hasNeedsAttention && (
                                        <div className="flex flex-col gap-4 w-full">
                                            <CommandScreenSectionHeading
                                                title={t("needs_attention", "Needs Attention")}
                                                subtitle={t(
                                                    "radar_attention_sub",
                                                    "Live collision diagnostics, duplicate variants, and load order rule integrity for your active {Blueprint}."
                                                )}
                                                icon={t("icon_warning_amber", "warning_amber")}
                                                iconColorClass={
                                                    cycleCount > 0 || fatalConflicts.length > 0
                                                        ? "text-[var(--danger)]"
                                                        : "text-[var(--warning)]"
                                                }
                                            />
                                            <div className="sa-card-grid">
                                                {loading ? (
                                                    renderLiveScanCard()
                                                ) : !hasScanned ? (
                                                    <LiquidGlassAlertCard
                                                        icon={t("icon_radar", "radar")}
                                                        accentVar="var(--accent)"
                                                        iconColorClass="text-[var(--accent)]"
                                                        badgeIcon={t("icon_map", "map")}
                                                        badgeLabel={scanScope || t("term_blueprint", "{Blueprint}")}
                                                        overline={t("conflict_radar_title", "Conflict Radar")}
                                                        title={t("radar_ready_scan_title", "Scan Active {Blueprint}")}
                                                        description={t(
                                                            "radar_ready_scan_desc",
                                                            "Inspect virtual file paths, container records, exclusive slots, and duplicate variants across your active {Blueprint}."
                                                        )}
                                                        actionIcon={t("icon_radar", "radar")}
                                                        actionLabel={t("btn_sweep", "Scan {Blueprint}")}
                                                        onAction={() => runRadar(scanScope)}
                                                    />
                                                ) : null}
                                                {cycleCount > 0 && (
                                                    <LiquidGlassAlertCard
                                                        icon={t("icon_sync_problem", "sync_problem")}
                                                        accentVar="var(--danger)"
                                                        iconColorClass="text-[var(--danger)]"
                                                        badgeIcon={t("icon_error", "error")}
                                                        badgeLabel={`${cycleCount} • ${t("conflict_kind_cycle", "Load Rule Loop")}`}
                                                        overline={t("load_order_rules", "Load Order Rules")}
                                                        title={t("lo_cycle_detected_title", "Circular Load Rule Loop")}
                                                        description={t(
                                                            "conflict_explain_cycle",
                                                            "Explicit Load Order rules form a circular loop. Flip or remove one rule to restore a valid load sequence."
                                                        )}
                                                        actionIcon={t("icon_rule", "rule")}
                                                        actionLabel={t("tab_overrides", "Overrides")}
                                                        onAction={() => setActiveTab("OVERRIDES")}
                                                    />
                                                )}
                                                {fatalConflicts.length > 0 && (
                                                    <LiquidGlassAlertCard
                                                        icon={t("icon_crisis_alert", "crisis_alert")}
                                                        accentVar="var(--danger)"
                                                        iconColorClass="text-[var(--danger)]"
                                                        badgeIcon={t("icon_error", "error")}
                                                        badgeLabel={`${fatalConflicts.length} • S4`}
                                                        overline={t("fatal_conflict", "Fatal Conflict")}
                                                        title={t("radar_fatal_alert_title", "Mutually Exclusive Collisions")}
                                                        description={t(
                                                            "radar_fatal_alert_desc",
                                                            "Executable scripts, exclusive slots, or target overwrites cannot run together. Keep one {mod} per clash."
                                                        )}
                                                        actionIcon={t("icon_troubleshoot", "troubleshoot")}
                                                        actionLabel={t("radar_inspect_btn", "Inspect & Resolve")}
                                                        onAction={() => setActiveTab("CONFLICTS")}
                                                    />
                                                )}
                                                {tuningConflicts.length > 0 && (
                                                    <LiquidGlassAlertCard
                                                        icon={t("icon_tune", "tune")}
                                                        accentVar="var(--warning)"
                                                        iconColorClass="text-[var(--warning)]"
                                                        badgeIcon={t("icon_layers", "layers")}
                                                        badgeLabel={`${tuningConflicts.length} • S3`}
                                                        overline={t("conflict_kind_records", "Shared Data Records")}
                                                        title={t("radar_override_alert_title", "Shared Record & Asset Overlaps")}
                                                        description={t(
                                                            "radar_override_alert_desc",
                                                            "Multiple {mods} modify shared records or virtual paths. Select a Load Order winner to lock priority."
                                                        )}
                                                        actionIcon={t("icon_low_priority", "low_priority")}
                                                        actionLabel={t("bp_select_winning_artifact", "Select Winner")}
                                                        onAction={() => setActiveTab("CONFLICTS")}
                                                    />
                                                )}
                                                {cloneConflicts.length > 0 && (
                                                    <LiquidGlassAlertCard
                                                        icon={t("icon_file_copy", "file_copy")}
                                                        accentVar="var(--accent)"
                                                        iconColorClass="text-[var(--accent)]"
                                                        badgeIcon={t("icon_content_copy", "content_copy")}
                                                        badgeLabel={`${cloneConflicts.length} • S2`}
                                                        overline={t("conflict_kind_variant", "Duplicate / Variant")}
                                                        title={t("radar_variant_alert_title", "Duplicate & Variant Copies")}
                                                        description={t(
                                                            "conflict_explain_variant",
                                                            "Multiple copies, versions, or mutually exclusive variants of the same {mod} are active. Keep your preferred variant and disable the extra one."
                                                        )}
                                                        actionIcon={t("icon_visibility", "visibility")}
                                                        actionLabel={t("radar_review_variants_btn", "Review Variants")}
                                                        onAction={() => setActiveTab("CONFLICTS")}
                                                    />
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {actionableConflicts.length > 0 && (
                                        <div className="flex flex-col gap-4 w-full">
                                            <CommandScreenSectionHeading
                                                title={t("radar_top_collisions", "Active Collisions")}
                                                subtitle={t(
                                                    "radar_top_collisions_sub",
                                                    "Click any collision card to inspect overlapping targets and lock your winner."
                                                )}
                                                icon={t("icon_troubleshoot", "troubleshoot")}
                                                onJump={() => setActiveTab("CONFLICTS")}
                                            />
                                            <div className="sa-card-grid">
                                                {actionableConflicts.slice(0, 3).map(({ item, tier }, idx) => (
                                                    <ConflictCard
                                                        key={`${item.mod_pair}_${idx}`}
                                                        conflict={item}
                                                        tier={tier}
                                                        loadOrderInfo={getConflictLoadOrderInfo ? getConflictLoadOrderInfo(item) : undefined}
                                                        onIgnore={ignoreConflict ? () => ignoreConflict(item.mod_pair) : undefined}
                                                        onClick={() => setActiveConflictRes(item)}
                                                    />
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    <div className="flex flex-col gap-4 w-full">
                                        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 w-full">
                                            <CommandScreenSectionHeading
                                                title={t("select_blueprint", "Select {Blueprint}")}
                                                subtitle={t("analyze_blueprint_desc", "Analyze the selected {blueprint}")}
                                                icon={t("icon_map", "map")}
                                                onJump={() => setActiveTab("LOAD_ORDER")}
                                            />
                                            {playSets.length > 3 && (
                                                <div className="w-full md:w-auto">
                                                    <ActionPill
                                                        searchQuery={blueprintSearch}
                                                        setSearchQuery={setBlueprintSearch}
                                                        searchPlaceholder={t("search_blueprints", "Search {Blueprints}...") as string}
                                                    />
                                                </div>
                                            )}
                                        </div>
                                        <div className="sa-card-grid">
                                            {playSets.filter((bp: any) => !blueprintSearch || bp.name.toLowerCase().includes(blueprintSearch.toLowerCase())).map((blueprint: any) => {
                                                const isTarget = scanScope === blueprint.name;
                                                const modCount = countBlueprintArtifacts(blueprint.mods, activeGameSchema);
                                                let bpStats: { fatal: number; tuning: number; clone: number } | null = null;
                                                try {
                                                    const rawStats = localStorage.getItem(`radar_stats_${blueprint.name}`);
                                                    if (rawStats) bpStats = JSON.parse(rawStats);
                                                } catch {}
                                                const bpConflictCount = isTarget && hasScanned
                                                    ? fatalConflicts.length + tuningConflicts.length + cloneConflicts.length
                                                    : bpStats
                                                    ? (bpStats.fatal || 0) + (bpStats.tuning || 0) + (bpStats.clone || 0)
                                                    : null;
                                                const bpFatalCount = isTarget && hasScanned ? fatalConflicts.length : bpStats?.fatal || 0;

                                                return (
                                                    <UniversalCard
                                                        key={blueprint.name}
                                                        layout="vertical"
                                                        isActive={isTarget}
                                                        onClick={() => {
                                                            setScanScope(blueprint.name);
                                                            if (hydrateCachedScope(blueprint.name, ignoredPairs)) {
                                                                setActiveTab("CONFLICTS");
                                                            } else {
                                                                runRadar(blueprint.name);
                                                            }
                                                        }}
                                                        onContextMenu={(e) => {
                                                            const menuItems: SanctuaryContextMenuItem[] = [
                                                                {
                                                                    label: t("btn_scan", "Scan"),
                                                                    icon: t("icon_radar", "radar"),
                                                                    onClick: () => {
                                                                        setScanScope(blueprint.name);
                                                                        runRadar(blueprint.name);
                                                                    },
                                                                },
                                                                {
                                                                    label: t("conflicts", "Conflicts"),
                                                                    icon: t("icon_warning", "warning"),
                                                                    dividerBefore: true,
                                                                    onClick: () => {
                                                                        setScanScope(blueprint.name);
                                                                        if (!hydrateCachedScope(blueprint.name, ignoredPairs)) {
                                                                            runRadar(blueprint.name);
                                                                        }
                                                                        setActiveTab("CONFLICTS");
                                                                    },
                                                                },
                                                                {
                                                                    label: t("tab_overrides", "Overrides"),
                                                                    icon: t("icon_rule", "rule"),
                                                                    onClick: () => {
                                                                        setScanScope(blueprint.name);
                                                                        setActiveTab("OVERRIDES");
                                                                    },
                                                                },
                                                                {
                                                                    label: t("tab_load_order", "Load Order"),
                                                                    icon: t("icon_low_priority", "low_priority"),
                                                                    onClick: () => {
                                                                        setScanScope(blueprint.name);
                                                                        setActiveTab("LOAD_ORDER");
                                                                    },
                                                                },
                                                            ];
                                                            openSanctuaryContextMenu(e, menuItems);
                                                        }}
                                                        icon={isTarget ? t("icon_verified_user", "verified_user") : t("icon_map", "map")}
                                                        title={blueprint.name}
                                                        subtitle={isTarget ? t("btn_deployed", "Deployed") : t("term_blueprint", "{Blueprint}")}
                                                        imageOverlay={
                                                            <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-20 pointer-events-none">
                                                                <span className={VAULT_CHIP_CLASS}>
                                                                    <span className={`material-symbols-outlined !text-[12px] ${isTarget ? "text-[var(--success)]" : "text-[var(--subtext)]"}`}>
                                                                        {isTarget ? t("icon_verified_user", "verified_user") : t("icon_schedule", "schedule")}
                                                                    </span>
                                                                    <span>
                                                                        {isTarget ? t("status_active", "Active") : t("status_standby", "Standby")}
                                                                    </span>
                                                                </span>
                                                            </div>
                                                        }
                                                        badges={
                                                            <>
                                                                <span className={VAULT_CHIP_CLASS}>
                                                                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                                                        {t("icon_extension", "extension")}
                                                                    </span>
                                                                    <span>
                                                                        {modCount} {t("artifacts_linked", "{Mods} Linked")}
                                                                    </span>
                                                                </span>
                                                                {bpConflictCount !== null && (
                                                                    <span className={VAULT_CHIP_CLASS}>
                                                                        <span
                                                                            className={`material-symbols-outlined !text-[12px] ${
                                                                                bpFatalCount > 0
                                                                                    ? "text-[var(--danger)]"
                                                                                    : bpConflictCount > 0
                                                                                    ? "text-[var(--warning)]"
                                                                                    : "text-[var(--success)]"
                                                                            }`}
                                                                        >
                                                                            {bpFatalCount > 0
                                                                                ? t("icon_error", "error")
                                                                                : bpConflictCount > 0
                                                                                ? t("icon_warning", "warning")
                                                                                : t("icon_verified", "verified")}
                                                                        </span>
                                                                        <span>
                                                                            {bpConflictCount > 0
                                                                                ? `${bpConflictCount} ${t("conflicts", "Conflicts")}`
                                                                                : t("tier_clean", "Clean")}
                                                                        </span>
                                                                    </span>
                                                                )}
                                                            </>
                                                        }
                                                        footer={
                                                            <div className="flex items-center justify-between w-full">
                                                                <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
                                                                    {isTarget ? t("radar_target_selected", "Active Scan Scope") : t("analyze_blueprint_desc", "Analyze the selected {blueprint}")}
                                                                </span>
                                                                <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                                                                    {bpConflictCount !== null ? t("conflicts", "Conflicts") : t("btn_sweep", "Scan {Blueprint}")}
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
                                    </div>
                                </CommandScreenMain>

                                <CommandScreenSidebar
                                    title={t("quick_actions", "Quick Actions")}
                                    icon={t("icon_bolt", "bolt")}
                                    metrics={
                                        <>
                                            <CommandScreenMetricTile
                                                icon={t("icon_deployed_code", "deployed_code")}
                                                value={scannedModCount}
                                                label={t("radar_metric_scanned", "Scanned {Mods}")}
                                                valueColorClass="theme-text-accent"
                                                onClick={() => setActiveTab("LOAD_ORDER")}
                                            />
                                            <CommandScreenMetricTile
                                                icon={t("icon_crisis_alert", "crisis_alert")}
                                                value={fatalConflicts.length}
                                                label={t("fatal_conflict", "Fatal Conflict")}
                                                valueColorClass={fatalConflicts.length > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
                                                onClick={() => setActiveTab("CONFLICTS")}
                                            />
                                            <CommandScreenMetricTile
                                                icon={t("icon_tune", "tune")}
                                                value={tuningConflicts.length}
                                                label={t("conflict_kind_records", "Shared Data Records")}
                                                valueColorClass={tuningConflicts.length > 0 ? "text-[var(--warning)]" : "theme-text-accent"}
                                                onClick={() => setActiveTab("CONFLICTS")}
                                            />
                                            <CommandScreenMetricTile
                                                icon={t("icon_file_copy", "file_copy")}
                                                value={cloneConflicts.length}
                                                label={t("conflict_kind_variant", "Duplicate / Variant")}
                                                valueColorClass={cloneConflicts.length > 0 ? "text-[var(--warning)]" : "theme-text-accent"}
                                                onClick={() => setActiveTab("CONFLICTS")}
                                            />
                                            <CommandScreenMetricTile
                                                icon={t("icon_rule", "rule")}
                                                value={totalOverridesCount}
                                                label={t("load_order_rules", "Load Order Rules")}
                                                valueColorClass="theme-text-accent"
                                                onClick={() => setActiveTab("OVERRIDES")}
                                            />
                                            <CommandScreenMetricTile
                                                icon={t("icon_low_priority", "low_priority")}
                                                value={elevatedTierCount}
                                                label={t("priority_tier", "Priority")}
                                                valueColorClass="theme-text-accent"
                                                onClick={() => setActiveTab("LOAD_ORDER")}
                                            />
                                        </>
                                    }
                                >
                                    <CommandScreenQuickLink
                                        icon={loading ? t("icon_sync", "sync") : t("icon_track_changes", "track_changes")}
                                        title={t("btn_sweep", "Scan {Blueprint}")}
                                        subtitle={t("analyze_blueprint_desc", "Analyze the selected {blueprint}")}
                                        onClick={() => runRadar(scanScope)}
                                        iconColorClass="text-[var(--accent)]"
                                    />
                                    <CommandScreenQuickLink
                                        icon={t("icon_warning", "warning")}
                                        title={t("total_conflicts", "Total Conflicts")}
                                        subtitle={`${fatalConflicts.length + tuningConflicts.length + cloneConflicts.length} ${t("conflicts", "Conflicts")}`}
                                        onClick={() => setActiveTab("CONFLICTS")}
                                        iconColorClass={
                                            fatalConflicts.length > 0
                                                ? "text-[var(--danger)]"
                                                : tuningConflicts.length + cloneConflicts.length > 0
                                                    ? "text-[var(--warning)]"
                                                    : "text-[var(--success)]"
                                        }
                                    />
                                    <CommandScreenQuickLink
                                        icon={t("icon_rule", "rule")}
                                        title={t("load_order_rules", "Load Order Rules")}
                                        subtitle={`${totalOverridesCount} ${t("overrides", "Overrides")}`}
                                        onClick={() => setActiveTab("OVERRIDES")}
                                        iconColorClass="text-[var(--accent)]"
                                    />
                                    <CommandScreenQuickLink
                                        icon={t("icon_low_priority", "low_priority")}
                                        title={t("schema_load_engine", "Load Order Engine")}
                                        subtitle={`${
                                            compiledOrder.strategy === "manifest_list"
                                                ? t("lo_strategy_manifest", "Manifest List (loadorder.txt)")
                                                : compiledOrder.strategy === "numeric_prefix"
                                                ? t("lo_strategy_prefix", "Numeric Prefix (001_)")
                                                : compiledOrder.strategy === "timestamp"
                                                ? t("lo_strategy_timestamp", "Timestamp Order")
                                                : t("lo_strategy_folder_agnostic", "Priority Override Tiers (Folder Depth)")
                                        }`}
                                        onClick={() => setActiveTab("LOAD_ORDER")}
                                        iconColorClass="text-[var(--accent)]"
                                    />
                                    {ignoredPairs.length > 0 && (
                                        <CommandScreenQuickLink
                                            icon={t("icon_visibility_off", "visibility_off")}
                                            title={t("total_ignores", "Total Ignored")}
                                            subtitle={`${ignoredPairs.length} ${t("ignored", "Ignored")}`}
                                            onClick={() => { setActiveTab("OVERRIDES"); setOverrideTab("IGNORED"); }}
                                            iconColorClass="text-[var(--warning)]"
                                        />
                                    )}
                                    <CommandScreenQuickLink
                                        icon={t("icon_undo", "undo")}
                                        title={t("revert", "Revert")}
                                        subtitle={t("undo_overrides_desc", "Undo overrides")}
                                        onClick={() => setShowUndoPanel(true)}
                                    />
                                </CommandScreenSidebar>
                            </CommandScreenBody>
                        </CommandScreenLayout>
                        );
                    })()}

                    {activeTab === "CONFLICTS" && (
                        <CommandScreenLayout>
                            <CommandScreenBody>
                                <CommandScreenMain>
                                    <div className="flex flex-col gap-10 w-full">

                                        {!hasScanned && !loading && !error && (
                                            <EmptyState
                                                icon={t("icon_track_changes", "track_changes")}
                                                title={t("landing_title", "System Standby")}
                                                subtitle={t("landing_desc", "Deploy the Conflict Scanner to scan your active load order for fatal structural clashes, tuning data overlaps, and duplicate asset clones. Neutralize threats before they destabilize your environment.")}
                                                action={
                                                    <ActionButton
                                                        variant="accent"
                                                        icon={t("icon_track_changes", "track_changes")}
                                                        label={t("btn_sweep", "Scan {Blueprint}")}
                                                        onClick={() => runRadar()}
                                                    />
                                                }
                                            />
                                        )}

                                        {loading && (
                                            <div className="sa-card-grid">
                                                {renderLiveScanCard()}
                                            </div>
                                        )}

                                        {hasScanned &&
                                            filteredFatal.length === 0 &&
                                            filteredTuning.length === 0 &&
                                            filteredClone.length === 0 &&
                                            filteredSoft.length === 0 &&
                                            compiledOrder.cycles.length === 0 &&
                                            !loading && (
                                            <EmptyState
                                                icon={t("icon_verified", "verified")}
                                                title={t("clear_title", "{Blueprint} Clear")}
                                                subtitle={t("clear_desc", "No conflicts were detected in your deployed {blueprint}.")}
                                            />
                                        )}

                                        {/* Severity 5: Circular Load Rule Loops */}
                                        {compiledOrder.cycles.length > 0 && (activeConflictSeverity === null || activeConflictSeverity === 5) && (
                                            <div className="flex flex-col gap-5 w-full">
                                                <CommandScreenSectionHeading
                                                    title={t("tier5_title", "Severity 5 • Circular Load Loops")}
                                                    subtitle={t("lo_cycle_desc", "Two or more {mods} are locked in an infinite load-order loop. Break one rule below to restore topological sorting.")}
                                                    icon={t("icon_sync_problem", "sync_problem")}
                                                    iconColorClass="text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_30%,transparent)]"
                                                />
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    {compiledOrder.cycles.map((cyc: any, cIdx: number) => (
                                                        <LiquidGlassAlertCard
                                                            key={`cycle_conf_${cIdx}`}
                                                            accentVar="var(--danger)"
                                                            iconColorClass="text-[var(--danger)]"
                                                            icon={t("icon_sync_problem", "sync_problem")}
                                                            badgeIcon={t("icon_error", "error")}
                                                            badgeLabel={t("conflict_kind_cycle", "Load Rule Loop")}
                                                            overline={t("load_order_rules", "Load Order Rules")}
                                                            title={cyc.chain
                                                                .map((node: string) =>
                                                                    stripKnownModExt(
                                                                        formatDisplayName(node, undefined, activeGameSchema)
                                                                    )
                                                                )
                                                                .join(" → ")}
                                                            description={t(
                                                                "conflict_explain_cycle",
                                                                "Explicit Load Order rules form a circular loop. Flip or remove one rule to restore a valid load sequence."
                                                            )}
                                                            actionLabel={t("lo_break_cycle", "Break Loop")}
                                                            actionIcon={t("icon_link_off", "link_off")}
                                                            actionVariant="danger"
                                                            onAction={() => {
                                                                if (cyc.ruleIds[0]) {
                                                                    removeLoadOrderRule(scanScope, cyc.ruleIds[0]);
                                                                }
                                                            }}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* 1. Incompatible {Mods} (Keep One): 1 Lead Card + Top 7 ConflictCards */}
                                        {hasScanned && filteredFatal.length > 0 && (activeConflictSeverity === null || activeConflictSeverity === 4) && (
                                            <div className="flex flex-col gap-5 w-full">
                                                <CommandScreenSectionHeading
                                                    title={t("radar_lane_incompatible", "Incompatible {Mods}")}
                                                    subtitle={t(
                                                        "radar_lane_incompatible_sub",
                                                        "These {mods} conflict directly and cannot run together — keep one active and move the other to standby."
                                                    )}
                                                    icon={t("icon_crisis_alert", "crisis_alert")}
                                                    iconColorClass="text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_30%,transparent)]"
                                                    onJump={() => setMassResolveLane(4)}
                                                />
                                                <div className="sa-card-grid">
                                                    <LiquidGlassAlertCard
                                                        accentVar="var(--danger)"
                                                        iconColorClass="text-[var(--danger)]"
                                                        icon={t("icon_crisis_alert", "crisis_alert")}
                                                        badgeIcon={t("icon_warning_amber", "warning_amber")}
                                                        badgeLabel={`${filteredFatal.length} ${t("conflicts", "Conflicts")}`}
                                                        overline={t("radar_chip_incompatible", "Incompatible")}
                                                        title={t("radar_s4_plain_title", "Choose One {Mod} to Keep")}
                                                        description={t(
                                                            "radar_s4_plain_desc",
                                                            "Both {mods} replace the exact same exclusive slot or code file. Open the resolver to pick which {mod} stays enabled."
                                                        )}
                                                        actionLabel={`${t("radar_view_all_resolve", "View All & Resolve")} (${filteredFatal.length})`}
                                                        actionIcon={t("icon_troubleshoot", "troubleshoot")}
                                                        onAction={() => setMassResolveLane(4)}
                                                    />

                                                    {filteredFatal.slice(0, 7).map((c: any) => (
                                                        <ConflictCard
                                                            key={c.mod_pair}
                                                            conflict={c}
                                                            tier={4}
                                                            loadOrderInfo={getConflictLoadOrderInfo(c)}
                                                            onClick={() => setActiveConflictRes(c)}
                                                            onRemoveA={() => vaultSingleScript(c.modA)}
                                                            onRemoveB={() => vaultSingleScript(c.modB)}
                                                            onIgnore={() => ignoreConflict(c.mod_pair)}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* 2. Load Order Overlaps (S3): 1 Lead Card + Top 7 ConflictCards */}
                                        {hasScanned && filteredTuning.length > 0 && (activeConflictSeverity === null || activeConflictSeverity === 3) && (
                                            <div className="flex flex-col gap-5 w-full">
                                                <CommandScreenSectionHeading
                                                    title={t("radar_lane_load_overlaps", "Load Order Overlaps")}
                                                    subtitle={t(
                                                        "radar_lane_load_overlaps_sub",
                                                        "Both {mods} edit the same game settings — pick which {mod} loads last so its changes take priority."
                                                    )}
                                                    icon={t("icon_tune", "tune")}
                                                    iconColorClass="text-[var(--warning)] border-[color-mix(in_srgb,var(--warning)_30%,transparent)]"
                                                    onJump={() => setMassResolveLane(3)}
                                                />
                                                <div className="sa-card-grid">
                                                    <LiquidGlassAlertCard
                                                        accentVar="var(--warning)"
                                                        iconColorClass="text-[var(--warning)]"
                                                        icon={t("icon_tune", "tune")}
                                                        badgeIcon={t("icon_layers", "layers")}
                                                        badgeLabel={`${filteredTuning.length} ${t("conflicts", "Conflicts")}`}
                                                        overline={t("radar_footer_choose_winner", "Choose Load Winner")}
                                                        title={t("radar_s3_plain_title", "Set Load Order Priority")}
                                                        description={t(
                                                            "radar_s3_plain_desc",
                                                            "Both {mods} can stay enabled together. Pick which {mod} wins each overlap, or accept your current Load Order in one click."
                                                        )}
                                                        actionLabel={`${t("radar_view_all_resolve", "View All & Resolve")} (${filteredTuning.length})`}
                                                        actionIcon={t("icon_low_priority", "low_priority")}
                                                        onAction={() => setMassResolveLane(3)}
                                                    />

                                                    {filteredTuning.slice(0, 7).map((c: any) => (
                                                        <ConflictCard
                                                            key={c.mod_pair}
                                                            conflict={c}
                                                            tier={3}
                                                            loadOrderInfo={getConflictLoadOrderInfo(c)}
                                                            onClick={() => setActiveConflictRes(c)}
                                                            onOverrideA={() => applyOverride(c.modA, c.mod_pair, undefined, c.modB)}
                                                            onOverrideB={() => applyOverride(c.modB, c.mod_pair, undefined, c.modA)}
                                                            onRemoveA={() => vaultSingleScript(c.modA)}
                                                            onRemoveB={() => vaultSingleScript(c.modB)}
                                                            onIgnore={() => ignoreConflict(c.mod_pair)}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* 3. Duplicate & Extra Copies (S2): 1 Lead Card + Top 7 ConflictCards */}
                                        {hasScanned && filteredClone.length > 0 && (activeConflictSeverity === null || activeConflictSeverity === 2) && (
                                            <div className="flex flex-col gap-5 w-full">
                                                <CommandScreenSectionHeading
                                                    title={t("radar_lane_duplicates", "Duplicate & Extra Copies")}
                                                    subtitle={t(
                                                        "radar_lane_duplicates_sub",
                                                        "Multiple copies, versions, or quality variants of the same {mod} are enabled — remove extra copies."
                                                    )}
                                                    icon={t("icon_file_copy", "file_copy")}
                                                    iconColorClass="text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)]"
                                                    onJump={() => setMassResolveLane(2)}
                                                />
                                                <div className="sa-card-grid">
                                                    <LiquidGlassAlertCard
                                                        accentVar="var(--accent)"
                                                        iconColorClass="text-[var(--accent)]"
                                                        icon={t("icon_file_copy", "file_copy")}
                                                        badgeIcon={t("icon_content_copy", "content_copy")}
                                                        badgeLabel={`${filteredClone.length} ${t("tc_dup_found_badge", "Redundant")}`}
                                                        overline={t("conflict_kind_variant", "Duplicate / Variant")}
                                                        title={t("radar_s2_plain_title", "Clean Up Extra Copies")}
                                                        description={t(
                                                            "radar_s2_plain_desc",
                                                            "Remove older versions or duplicate files in one click while keeping your preferred or newest copy active."
                                                        )}
                                                        actionLabel={`${t("radar_view_all_resolve", "View All & Resolve")} (${filteredClone.length})`}
                                                        actionIcon={t("icon_cleaning_services", "cleaning_services")}
                                                        onAction={() => setMassResolveLane(2)}
                                                    />

                                                    {filteredClone.slice(0, 7).map((c: any) => (
                                                        <ConflictCard
                                                            key={c.mod_pair}
                                                            conflict={c}
                                                            tier={2}
                                                            loadOrderInfo={getConflictLoadOrderInfo(c)}
                                                            onRemoveA={() => vaultSingleScript(c.modA)}
                                                            onRemoveB={() => vaultSingleScript(c.modB)}
                                                            onIgnore={() => ignoreConflict(c.mod_pair)}
                                                            onClick={() => setActiveConflictRes(c)}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* 4. Minor Shared Resources (Safe): 1 Lead Card + Top 7 ConflictCards */}
                                        {hasScanned && filteredSoft.length > 0 && (activeConflictSeverity === null || activeConflictSeverity === 1) && (
                                            <div className="flex flex-col gap-5 w-full">
                                                <CommandScreenSectionHeading
                                                    title={t("radar_lane_minor_safe", "Minor Shared Resources")}
                                                    subtitle={t(
                                                        "radar_lane_minor_safe_sub",
                                                        "Shared creator menus or harmless low-impact overrides — safe to leave as-is."
                                                    )}
                                                    icon={t("icon_check_circle", "check_circle")}
                                                    iconColorClass="text-[var(--subtext)] border-[color-mix(in_srgb,var(--text)_15%,transparent)]"
                                                    onJump={() => setMassResolveLane(1)}
                                                />
                                                <div className="sa-card-grid">
                                                    <LiquidGlassAlertCard
                                                        accentVar="var(--accent)"
                                                        iconColorClass="text-[var(--accent)]"
                                                        icon={t("icon_check_circle", "check_circle")}
                                                        badgeIcon={t("icon_info", "info")}
                                                        badgeLabel={`${filteredSoft.length} ${t("radar_chip_safe_overlap", "Safe Overlap")}`}
                                                        overline={t("radar_chip_safe_overlap", "Safe Overlap")}
                                                        title={t("radar_s1_plain_title", "Harmless Shared Assets")}
                                                        description={t(
                                                            "radar_s1_plain_desc",
                                                            "These {mods} share a creator framework snippet or minor texture record and do not count toward active alerts."
                                                        )}
                                                        actionLabel={`${t("radar_view_all_resolve", "View All & Resolve")} (${filteredSoft.length})`}
                                                        actionIcon={t("icon_layers", "layers")}
                                                        onAction={() => setMassResolveLane(1)}
                                                    />

                                                    {filteredSoft.slice(0, 7).map((c: any) => (
                                                        <ConflictCard
                                                            key={c.mod_pair}
                                                            conflict={c}
                                                            tier={1}
                                                            loadOrderInfo={getConflictLoadOrderInfo(c)}
                                                            onClick={() => setActiveConflictRes(c)}
                                                            onOverrideA={() => applyOverride(c.modA, c.mod_pair, undefined, c.modB)}
                                                            onOverrideB={() => applyOverride(c.modB, c.mod_pair, undefined, c.modA)}
                                                            onRemoveA={() => vaultSingleScript(c.modA)}
                                                            onRemoveB={() => vaultSingleScript(c.modB)}
                                                            onIgnore={() => ignoreConflict(c.mod_pair)}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </CommandScreenMain>
                            </CommandScreenBody>
                        </CommandScreenLayout>
                    )}

                    <ScoutMassConflictSidePanel
                        isOpen={massResolveLane !== null}
                        tier={massResolveLane}
                        onClose={() => setMassResolveLane(null)}
                        conflicts={activeMassConflicts}
                        activeGameSchema={activeGameSchema}
                        getConflictLoadOrderInfo={getConflictLoadOrderInfo}
                        onSelectConflict={(c) => setActiveConflictRes(c)}
                        onVaultSingle={vaultSingleScript}
                        onIgnoreSingle={ignoreConflict}
                        onOverrideSingle={applyOverride}
                        onBatchVaultMods={batchVaultMods}
                        onBatchIgnoreConflicts={batchIgnoreConflicts}
                        onBatchApplyOverrides={batchApplyOverrides}
                    />
    </>
  );
}
