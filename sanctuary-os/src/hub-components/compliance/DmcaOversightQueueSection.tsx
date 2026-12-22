import { useEffect, useMemo, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { supabaseAuth } from "../../supabase";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  handleOpenUrl,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  StatBox,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import {
  UniversalGroup,
  UniversalSearch,
  UniversalTextArea,
} from "../../components/universal/UniversalLayout";
import { CommandScreenSectionHeading } from "../SharedCommandScreenLayout";
import { StatutoryVaultKeyCustodyCard } from "./StatutoryVaultKeyCustodyCard";
import {
  detectOfflinePrivateKeyFormat,
  unsealStatutoryEnvelopeLocally,
} from "../../lib/statutoryHybridVaultKeys";
import { SidePanelPillToggle } from "../../components/layouts/ElevatedHubLayout";
import { invalidateHubCommandCache } from "../../utils/hubCommandCache";
import { formatSanctuaryDate } from "../../utils/dateUtils";
import {
  fetchSpokeComplianceInfractions,
  formatInfractionSeverityMeta,
  formatInfractionStatusMeta,
  formatInfractionTypeLabel,
  pushKeeperSpokeDmcaAlert,
  recordKeeperSpokeInfraction,
  updateKeeperSpokeInfraction,
  type SpokeComplianceInfraction,
  type SpokeInfractionSeverity,
} from "../../utils/spokeInfractionsClient";
import {
  SpokeTargetDossierSidePanel,
  type SpokeTargetPreResolvedMeta,
} from "../../landing/SpokeTargetDossierSidePanel";
import type { LegalTargetItem } from "../../landing/DmcaAndLegalFlowSteps";
import {
  fetchDmcaQueueNotices,
  filterDmcaNotices,
  getNoticeActiveTimerInfo,
  getNoticeStatusMeta,
  getNoticeTypeLabel,
  isSpokeTargetDmcaNotice,
  makeTargetLookupKey,
  normalizeExternalUrl,
  partitionDmcaNoticesByLane,
  resolveActiveGatewayGameId,
  type DmcaLaneId,
  type DmcaNoticeTypeFilter,
  type ResolvedDmcaTargetEntry,
} from "./dmcaQueueHelpers";
import {
  fetchKeeperReportActPreservations,
  ReportActPreservationCard,
  ReportActPreservationSidePanel,
  type ReportActPreservationRecord,
} from "./ReportActPreservationSidePanel";
import {
  ComplianceQuickTemplatePicker,
  getDmcaTriageTemplates,
  getKeeperInfractionTemplates,
  getTakeItDownTriageTemplates,
} from "./complianceTemplates";

export { fetchDmcaQueueNotices } from "./dmcaQueueHelpers";
export type {
  ResolvedDmcaTargetEntry,
  DmcaQueueFetchResult,
} from "./dmcaQueueHelpers";

type DmcaTriageDecisionId =
  | "VALIDATE_TAKEDOWN"
  | "HOLD_VERIFY_AUTHORITY"
  | "ACCEPT_COUNTER_NOTICE"
  | "RECORD_COURT_ACTION_FILED"
  | "RESTORE_MATERIAL"
  | "ESCALATE_REPORT_ACT_TIER7"
  | "REJECT_DEFECTIVE_ID"
  | "REJECT_NON_COPYRIGHT"
  | "REJECT_OTHER";

const DECISION_TO_BACKEND_ACTION: Record<
  DmcaTriageDecisionId,
  | "VALIDATE_TAKEDOWN"
  | "HOLD_VERIFY_AUTHORITY"
  | "REJECT_NOTICE"
  | "ACCEPT_COUNTER_NOTICE"
  | "RECORD_COURT_ACTION_FILED"
  | "RESTORE_MATERIAL"
  | "ESCALATE_REPORT_ACT_TIER7"
> = {
  VALIDATE_TAKEDOWN: "VALIDATE_TAKEDOWN",
  HOLD_VERIFY_AUTHORITY: "HOLD_VERIFY_AUTHORITY",
  ACCEPT_COUNTER_NOTICE: "ACCEPT_COUNTER_NOTICE",
  RECORD_COURT_ACTION_FILED: "RECORD_COURT_ACTION_FILED",
  RESTORE_MATERIAL: "RESTORE_MATERIAL",
  ESCALATE_REPORT_ACT_TIER7: "ESCALATE_REPORT_ACT_TIER7",
  REJECT_DEFECTIVE_ID: "REJECT_NOTICE",
  REJECT_NON_COPYRIGHT: "REJECT_NOTICE",
  REJECT_OTHER: "REJECT_NOTICE",
};

function openSafeReferenceUrl(rawUrl?: string | null) {
  const safe = normalizeExternalUrl(rawUrl);
  if (safe) handleOpenUrl(safe);
}

interface DmcaNoticeCardProps {
  notice: any;
  resolvedTargetsMap?: Record<string, ResolvedDmcaTargetEntry>;
  gamesMap?: Record<string, any>;
  showScopeChip?: boolean;
  onSelect: (notice: any) => void;
}

export function DmcaNoticeCard({
  notice,
  resolvedTargetsMap = {},
  gamesMap = {},
  showScopeChip = false,
  onSelect,
}: DmcaNoticeCardProps) {
  const { t } = useLexicon();
  const meta = getNoticeStatusMeta(notice, t);
  const typeLabel = getNoticeTypeLabel(notice, t);
  const timerInfo = getNoticeActiveTimerInfo(notice, t);
  const isSpoke = isSpokeTargetDmcaNotice(notice);
  const identifiers: string[] = Array.isArray(notice?.target_identifiers)
    ? notice.target_identifiers
    : [];
  const sid = String(notice?.target_spoke_id || "hub").trim();
  const primaryResolved = identifiers
    .map((id) => resolvedTargetsMap[makeTargetLookupKey(sid, id)])
    .find(Boolean);
  const scopeLabel =
    notice?.target_spoke_name ||
    notice?.metadata?.target_spoke_name ||
    gamesMap[sid]?.name ||
    t("dmca_scope_core", "Keepers Core");
  const shortNoticeRef = `#${String(notice?.id || "").slice(0, 8)}`;
  const orgOrAgentLabel = String(
    notice?.decrypted_contact?.company_or_agent || ""
  ).trim();

  const cardTitle =
    primaryResolved?.item?.title || `${typeLabel} ${shortNoticeRef}`;
  const cardSubtitle = [
    typeLabel,
    orgOrAgentLabel || scopeLabel,
    timerInfo.text || shortNoticeRef,
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <UniversalCard
      layout="vertical"
      statusColor={meta.color}
      icon={meta.iconName}
      bannerTopLabel={typeLabel}
      bannerTopRightLabel={timerInfo.text || `#${String(notice?.id || "").slice(0, 8)}`}
      bannerBottomLabel={
        primaryResolved?.item?.subtitle
          ? `${t("by_prefix", "By")} ${primaryResolved.item.subtitle}`
          : scopeLabel
      }
      title={cardTitle}
      subtitle={<span className="no-text-case text-[11px]">{cardSubtitle}</span>}
      description={
        notice?.work_description ? (
          <span className="line-clamp-2 text-xs text-[var(--subtext)]">
            {notice.work_description}
          </span>
        ) : undefined
      }
      imageOverlay={
        <span className={`${VAULT_CHIP_CLASS} min-w-0 max-w-full`}>
          <span className={`material-symbols-outlined !text-[12px] shrink-0 ${meta.iconColorClass}`}>
            {meta.iconName}
          </span>
          <span className={`truncate ${timerInfo.isDangerWindow ? "text-[var(--danger)]" : ""}`}>
            {meta.label}
          </span>
        </span>
      }
      badges={
        <>
          {timerInfo.text && (
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] shrink-0 ${
                  timerInfo.isDangerWindow
                    ? "text-[var(--danger)]"
                    : timerInfo.kind === "settled"
                      ? "text-[var(--success)]"
                      : "text-[var(--warning)]"
                }`}
              >
                {timerInfo.isDangerWindow
                  ? t("icon_alarm", "alarm")
                  : t("icon_schedule", "schedule")}
              </span>
              <span
                className={
                  timerInfo.isDangerWindow
                    ? "text-[var(--danger)] font-black"
                    : ""
                }
              >
                {timerInfo.text}
              </span>
            </span>
          )}
          {Boolean(notice?.metadata?.auto_purged_36h_at) && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--danger)]">
                {t("icon_bolt", "bolt")}
              </span>
              <span className="text-[var(--danger)]">
                {t("take_it_down_36h_auto_purged_chip", "36h Auto-Purged")}
              </span>
            </span>
          )}
        </>
      }
      onClick={() => onSelect(notice)}
      className="w-full h-full"
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[10px] font-black opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
            <span className="material-symbols-outlined !text-[12px]">
              {t("icon_calendar_today", "calendar_today")}
            </span>
            <span>
              {notice?.created_at
                ? new Date(notice.created_at).toLocaleDateString()
                : ""}
            </span>
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] capitalize tracking-widest transition-colors flex items-center gap-1 shrink-0">
            <span>
              {isSpoke && showScopeChip
                ? t("dmca_view_copy_btn", "View Copy")
                : t("dmca_review_notice_btn", "Review Notice")}
            </span>
            <span className="material-symbols-outlined !text-sm">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    />
  );
}

interface DmcaLaneLeadCardProps {
  lane: DmcaLaneId;
  count: number;
  overdueCount?: number;
  noticeTypeFilter?: DmcaNoticeTypeFilter;
  onClick: () => void;
  className?: string;
}

export function DmcaLaneLeadCard({
  lane,
  count,
  overdueCount = 0,
  noticeTypeFilter = "all",
  onClick,
  className = "",
}: DmcaLaneLeadCardProps) {
  const { t } = useLexicon();
  const isTakeItDown = noticeTypeFilter === "take_it_down_only";

  const tone =
    lane === "urgent"
      ? overdueCount > 0 || isTakeItDown
        ? overdueCount > 0
          ? "danger"
          : count > 0
            ? "warning"
            : isTakeItDown
              ? "danger"
              : "success"
        : "success"
      : lane === "pending"
        ? "warning"
        : "success";

  const toneVar =
    tone === "danger"
      ? "var(--danger)"
      : tone === "warning"
        ? "var(--warning)"
        : tone === "success"
          ? "var(--success)"
          : "var(--accent)";

  const iconName =
    lane === "urgent"
      ? overdueCount > 0
        ? t("icon_warning", "warning")
        : isTakeItDown
          ? t("icon_policy", "policy")
          : t("icon_gavel", "gavel")
      : lane === "pending"
        ? t("icon_hourglass_top", "hourglass_top")
        : t("icon_task_alt", "task_alt");

  const chipText =
    lane === "urgent"
      ? overdueCount > 0
        ? `${overdueCount} ${t("dmca_chip_overdue", "Overdue")}`
        : count > 0
          ? `${count} ${t("dmca_lane_urgent_short", "Urgent")}`
          : t("dmca_chip_sla_clear", "SLA Clear")
      : lane === "pending"
        ? `${count} ${t("pending", "Pending")}`
        : `${count} ${t("dmca_lane_settled_short", "Settled")}`;

  const overline = isTakeItDown
    ? lane === "urgent"
      ? t(
          "take_it_down_lead_urgent_overline",
          "47 U.S.C. § 223a • ~$53,088 FTC Statutory Window"
        )
      : lane === "pending"
        ? t(
            "take_it_down_lead_pending_overline",
            "Tier 6 Holds & Representative Verification"
          )
        : t("take_it_down_lead_settled_overline", "Completed § 223a Record")
    : lane === "urgent"
      ? t("dmca_lead_urgent_overline", "Statutory 48h SLA & Expiring Timers")
      : lane === "pending"
        ? t("dmca_lead_t5_pending_overline", "Tier 5 Holds & Authority Verification")
        : t("dmca_lead_settled_overline", "Completed Compliance Record");

  const title = isTakeItDown
    ? lane === "urgent"
      ? t("take_it_down_lead_urgent_title", "48-Hour NCII & Duplicate-Hash Scrub")
      : lane === "pending"
        ? t("take_it_down_lead_pending_title", "Paused Authority & Guardian Checks")
        : t("dmca_lead_settled_title", "Settled & Archived Notices")
    : lane === "urgent"
      ? t("dmca_lead_urgent_title", "Urgent & New Notices")
      : lane === "pending"
        ? t("dmca_lead_pending_title", "Pending & Counter Windows")
        : t("dmca_lead_settled_title", "Settled & Archived Notices");

  const callout = isTakeItDown
    ? lane === "urgent"
      ? t(
          "take_it_down_lead_urgent_callout",
          "Red Final-12h Countdown & Hour-36 Auto-Purge"
        )
      : lane === "pending"
        ? t(
            "take_it_down_lead_pending_callout",
            "Victim Identity Sealed • Non-Counter-Noticeable"
          )
        : t(
            "take_it_down_lead_settled_callout",
            "Suppressed Tier 6 Hashes & Out-of-Scope Rejections"
          )
    : lane === "urgent"
      ? t("dmca_lead_urgent_callout", "Overdue & Soonest Expiring Timers Ranked First")
      : lane === "pending"
        ? t("dmca_lead_pending_callout", "10–14 Business Day Window & Paused Holds")
        : t("dmca_lead_settled_callout", "Restored Material & Rejected Deficient Notices");

  const body = isTakeItDown
    ? lane === "urgent"
      ? t(
          "take_it_down_lead_urgent_body",
          "Overdue duplicate hashes carry ~$53,088 FTC civil penalty exposure. Timers highlight red inside the final 12 hours and Keepers Core auto-purges matching SHA-256 hashes at Hour 36 if untouched."
        )
      : lane === "pending"
        ? t(
            "take_it_down_lead_pending_body",
            "Active Tier 6 soft-hidden records paused while staff verify parent, legal guardian, or authorized representative standing under Pub. L. 119-12."
          )
        : t(
            "take_it_down_lead_settled_body",
            "Historical record of permanently suppressed Tier 6 NCII / AI deepfake hashes and rejected out-of-scope filings."
          )
    : lane === "urgent"
      ? t(
          "dmca_lead_urgent_body",
          "Prioritizes overdue 48-hour Spoke SLAs, newly filed takedowns, and any active window expiring within 48 hours."
        )
      : lane === "pending"
        ? t(
            "dmca_lead_t5_pending_body",
            "Active Tier 5 soft-holds, 10–14 business day counter-notice waiting windows, and filings paused pending claimant authority verification."
          )
        : t(
            "dmca_lead_settled_body",
            "Historical record of restored material, rejected § 512(c)(3) / § 102(b) notices, and closed compliance actions."
          );

  const ctaLabel =
    lane === "urgent"
      ? `${t("dmca_open_all_urgent", "View All Urgent")} (${count})`
      : lane === "pending"
        ? `${t("dmca_open_all_pending", "View All Pending")} (${count})`
        : `${t("dmca_open_all_settled", "View Settled Archive")} (${count})`;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className={`glass-panel rounded-[var(--radius)] p-5 flex flex-col gap-3.5 relative overflow-hidden h-full cursor-pointer transition-all duration-300 hover:shadow-2xl group/lead ${className}`}
      style={{
        backgroundColor: `color-mix(in srgb, ${toneVar} 4%, transparent)`,
        borderColor: `color-mix(in srgb, ${toneVar} 24%, transparent)`,
      }}
    >
      <div
        className="pointer-events-none absolute inset-0 rounded-[inherit]"
        style={{
          background: `radial-gradient(circle at 88% 12%, color-mix(in srgb, ${toneVar} 14%, transparent) 0%, transparent 62%)`,
        }}
      />
      <span
        className="material-symbols-outlined absolute -right-3 -bottom-4 !text-[84px] opacity-[0.04] pointer-events-none select-none rotate-[-10deg]"
        style={{ color: toneVar }}
      >
        {iconName}
      </span>

      <div className="flex items-center justify-between gap-3 relative z-10">
        <div
          className="w-11 h-11 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0"
          style={{ color: toneVar }}
        >
          <span className="material-symbols-outlined !text-[22px]">{iconName}</span>
        </div>
        <span className={VAULT_CHIP_CLASS}>
          <span
            className="material-symbols-outlined !text-[12px]"
            style={{ color: toneVar }}
          >
            {iconName}
          </span>
          <span>{chipText}</span>
        </span>
      </div>

      <div className="flex flex-col gap-1 relative z-10">
        <span
          className="text-[10px] font-mono font-black uppercase tracking-[0.14em] leading-snug"
          style={{ color: toneVar }}
        >
          {overline}
        </span>
        <h3 className="text-base font-black text-[var(--text)] tracking-tight leading-snug m-0 group-hover/lead:text-[var(--accent)] transition-colors">
          {title}
        </h3>
      </div>

      <div
        className="px-3 py-2 rounded-xl glass-surface border flex items-center gap-2 relative z-10"
        style={{
          borderColor: `color-mix(in srgb, ${toneVar} 24%, transparent)`,
          backgroundColor: `color-mix(in srgb, ${toneVar} 6%, transparent)`,
        }}
      >
        <span
          className="material-symbols-outlined !text-[15px] shrink-0"
          style={{ color: toneVar }}
        >
          {t("icon_info", "info")}
        </span>
        <span
          className="text-[10px] font-mono font-bold uppercase tracking-wider leading-snug"
          style={{ color: toneVar }}
        >
          {callout}
        </span>
      </div>

      <p className="text-[11px] text-[var(--subtext)] opacity-90 leading-relaxed m-0 relative z-10 no-text-case">
        {body}
      </p>

      <div className="pt-3 mt-auto border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-widest relative z-10">
        <span className="text-[var(--subtext)] opacity-75">
          {t("dmca_tab_label", "DMCA & Legal")}
        </span>
        <span
          className="flex items-center gap-1 shrink-0 transition-transform group-hover/lead:translate-x-0.5"
          style={{ color: toneVar }}
        >
          <span>{ctaLabel}</span>
          <span className="material-symbols-outlined !text-[14px]">
            {t("icon_arrow_forward", "arrow_forward")}
          </span>
        </span>
      </div>
    </div>
  );
}

interface DmcaAllNoticesSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  initialLane?: DmcaLaneId;
  notices: any[];
  noticeTypeFilter?: DmcaNoticeTypeFilter;
  resolvedTargetsMap?: Record<string, ResolvedDmcaTargetEntry>;
  gamesMap?: Record<string, any>;
  isKeepersView?: boolean;
  initialScopeFilter?: string;
  onSelectNotice: (notice: any) => void;
  onRefresh?: () => Promise<void> | void;
}

export function DmcaAllNoticesSidePanel({
  isOpen,
  onClose,
  initialLane = "urgent",
  notices,
  noticeTypeFilter = "all",
  resolvedTargetsMap = {},
  gamesMap = {},
  isKeepersView = false,
  initialScopeFilter = "all",
  onSelectNotice,
  onRefresh,
}: DmcaAllNoticesSidePanelProps) {
  const { t } = useLexicon();
  const [activeLane, setActiveLane] = useState<DmcaLaneId>(initialLane);
  const [drawerSearch, setDrawerSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState<string>(initialScopeFilter);

  useEffect(() => {
    if (isOpen) {
      setActiveLane(initialLane);
      setScopeFilter(initialScopeFilter);
    }
  }, [isOpen, initialLane, initialScopeFilter]);

  const spokeOptions = useMemo(() => {
    const map = new Map<string, string>();
    Object.values(gamesMap || {}).forEach((g: any) => {
      if (g?.id) map.set(String(g.id), String(g.name || g.schema_id || g.id));
    });
    (notices || []).forEach((n: any) => {
      const sid = String(n?.target_spoke_id || "").trim();
      if (sid && !map.has(sid)) {
        map.set(
          sid,
          String(n?.target_spoke_name || n?.metadata?.target_spoke_name || sid)
        );
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, label: name }));
  }, [gamesMap, notices]);

  const scopedFiltered = useMemo(
    () =>
      filterDmcaNotices(notices, {
        searchQuery: drawerSearch,
        scopeFilter: isKeepersView ? scopeFilter : "all",
        noticeTypeFilter,
        resolvedTargetsMap,
        gamesMap,
      }),
    [notices, drawerSearch, isKeepersView, scopeFilter, noticeTypeFilter, resolvedTargetsMap, gamesMap]
  );

  const lanes = useMemo(
    () => partitionDmcaNoticesByLane(scopedFiltered, t),
    [scopedFiltered, t]
  );

  const visibleList =
    activeLane === "urgent"
      ? lanes.urgent
      : activeLane === "pending"
        ? lanes.pending
        : lanes.settled;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("dmca_drawer_all_title", "DMCA & Legal Compliance Queue")}
      subtitle={t(
        "dmca_drawer_all_sub",
        "Inspect overdue SLAs, active hold windows, and settled records"
      )}
      icon={t("icon_gavel", "gavel")}
      iconColorClass="text-[var(--warning)]"
      widthClass="w-[92vw] md:w-[880px]"
      backdropZ="z-[50000]"
      panelZ="z-[50001]"
      headerActions={
        onRefresh ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_refresh", "refresh")}
              tooltip={t("refresh", "Refresh")}
              onClick={onRefresh}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 pb-8">
        <SidePanelFilterBar className="grid-cols-3 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={activeLane === "urgent"}
            icon={t("icon_warning", "warning")}
            label={t("dmca_lane_urgent_short", "Urgent")}
            value={lanes.urgent.length}
            colorClass={
              lanes.urgent.length > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"
            }
            onClick={() => setActiveLane("urgent")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={activeLane === "pending"}
            icon={t("icon_hourglass_top", "hourglass_top")}
            label={t("pending", "Pending")}
            value={lanes.pending.length}
            colorClass="text-[var(--warning)]"
            onClick={() => setActiveLane("pending")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={activeLane === "settled"}
            icon={t("icon_task_alt", "task_alt")}
            label={t("dmca_lane_settled_short", "Settled")}
            value={lanes.settled.length}
            colorClass="text-[var(--success)]"
            onClick={() => setActiveLane("settled")}
          />
        </SidePanelFilterBar>

        <div
          className={`grid grid-cols-1 ${
            isKeepersView ? "md:grid-cols-12" : ""
          } gap-3 items-end`}
        >
          <div className={isKeepersView ? "md:col-span-7" : ""}>
            <UniversalSearch
              value={drawerSearch}
              onChange={setDrawerSearch}
              placeholder={t("nav_search", "Search...")}
            />
          </div>
          {isKeepersView && (
            <div className="md:col-span-5">
              <CustomDropdown
                disableTint={true}
                value={scopeFilter}
                onChange={(vals: string[]) => setScopeFilter(vals[0] || "all")}
                options={[
                  {
                    id: "all",
                    label: t("audit_scope_all", "All (Core + Spokes)"),
                  },
                  {
                    id: "hub",
                    label: t("dmca_scope_hub_only", "Keepers Core (Hub Only)"),
                  },
                  {
                    id: "spokes",
                    label: t("audit_scope_spokes", "Partner Spokes"),
                  },
                  ...spokeOptions,
                ]}
              />
            </div>
          )}
        </div>

        {visibleList.length === 0 ? (
          <EmptyState
            icon={t("icon_gavel", "gavel")}
            title={t("dmca_queue_empty", "No DMCA or Legal Compliance Notices")}
            className="py-12"
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleList.map((notice) => (
              <DmcaNoticeCard
                key={notice.id}
                notice={notice}
                resolvedTargetsMap={resolvedTargetsMap}
                gamesMap={gamesMap}
                showScopeChip={isKeepersView}
                onSelect={onSelectNotice}
              />
            ))}
          </div>
        )}
      </div>
    </SidePanel>
  );
}

interface DmcaNoticeReviewSidePanelProps {
  notice: any | null;
  isOpen: boolean;
  onClose: () => void;
  resolvedTargetsMap?: Record<string, ResolvedDmcaTargetEntry>;
  gamesMap?: Record<string, any>;
  isKeepersView?: boolean;
  backdropZ?: string;
  panelZ?: string;
  onRefresh?: () => Promise<void> | void;
  onTriageCompleted?: () => void;
}

export function DmcaNoticeReviewSidePanel({
  notice,
  isOpen,
  onClose,
  resolvedTargetsMap = {},
  gamesMap = {},
  isKeepersView = false,
  backdropZ = "z-[50100]",
  panelZ = "z-[50101]",
  onRefresh,
  onTriageCompleted,
}: DmcaNoticeReviewSidePanelProps) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const [decision, setDecision] = useState<DmcaTriageDecisionId>("VALIDATE_TAKEDOWN");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [isActing, setIsActing] = useState(false);
  const [dossierTarget, setDossierTarget] = useState<{
    item: LegalTargetItem;
    spokeGame: any | null;
    preResolved?: SpokeTargetPreResolvedMeta;
  } | null>(null);
  const [noticeInfractions, setNoticeInfractions] = useState<SpokeComplianceInfraction[]>([]);
  const [loadingInfractions, setLoadingInfractions] = useState(false);
  const [directiveNote, setDirectiveNote] = useState("");
  const [alsoRecordInfraction, setAlsoRecordInfraction] = useState(false);
  const [infractionSeverity, setInfractionSeverity] =
    useState<SpokeInfractionSeverity>("strike");
  const [pushingWayfinderAlert, setPushingWayfinderAlert] = useState(false);
  const [recordingInfractionOnly, setRecordingInfractionOnly] = useState(false);
  const [resolvingInfractionId, setResolvingInfractionId] = useState<string | null>(null);
  const [showSealedLegalPii, setShowSealedLegalPii] = useState(false);
  const [unsealedContact, setUnsealedContact] = useState<Record<string, any> | null>(null);
  const [isUnsealingContact, setIsUnsealingContact] = useState(false);
  const [offlinePrivKeyJwk, setOfflinePrivKeyJwk] = useState("");
  const [showOfflineKeyPrompt, setShowOfflineKeyPrompt] = useState(false);
  const [isNotifyingMason, setIsNotifyingMason] = useState(false);

  const presetNotesByDecision: Partial<Record<DmcaTriageDecisionId, string>> = {
    RECORD_COURT_ACTION_FILED: t(
      "dmca_preset_court_action_note",
      "Frozen under 17 U.S.C. § 512(g)(2)(C): Original claimant provided written notice that a federal court action has been filed to restrain the subscriber — automatic 10–14 business day restoration cancelled."
    ),
    REJECT_DEFECTIVE_ID: t(
      "dmca_preset_defective_id_note",
      "Rejected under 17 U.S.C. § 512(c)(3)(A): Notice uses an alias/incomplete identity, missing physical street address, or omits exact target UUID/hash/{Blueprint} identifiers."
    ),
    REJECT_NON_COPYRIGHT: t(
      "dmca_preset_non_copyright_note",
      "Rejected under 17 U.S.C. § 102(b): Copyright covers original expression only — claims over {mod} concepts/ideas, gameplay mechanics, titles, or personal disputes fail statutory subject-matter requirements."
    ),
    HOLD_VERIFY_AUTHORITY: t(
      "dmca_preset_verify_authority_note",
      "Paused pending 17 U.S.C. § 512(c)(3)(A)(i)/(vi) authority verification: Claimant must verify corporate domain email or written authorization to act on behalf of the stated rights holder before content is permanently suppressed."
    ),
    ESCALATE_REPORT_ACT_TIER7: t(
      "dmca_preset_escalate_report_act_t7_note",
      "Escalated to Keepers Core Tier 7 Federal REPORT Act (18 U.S.C. § 2258A) 1-Year Forensic Preservation Vault — zero tip-off enforced."
    ),
  };

  useEffect(() => {
    if (!notice) return;
    const defaultDecision: DmcaTriageDecisionId =
      notice.notice_type === "dmca_counter"
        ? "ACCEPT_COUNTER_NOTICE"
        : notice.authority_check_recommended
          ? "HOLD_VERIFY_AUTHORITY"
          : "VALIDATE_TAKEDOWN";
    setDecision(defaultDecision);
    setResolutionNotes(
      defaultDecision === "HOLD_VERIFY_AUTHORITY"
        ? presetNotesByDecision.HOLD_VERIFY_AUTHORITY || ""
        : ""
    );
    setDossierTarget(null);
    setDirectiveNote("");
    setShowSealedLegalPii(false);
    setUnsealedContact(null);
    setOfflinePrivKeyJwk("");
    setShowOfflineKeyPrompt(false);
    const nextTimer = getNoticeActiveTimerInfo(notice, t);
    setAlsoRecordInfraction(Boolean(nextTimer.isOverdue));
    setInfractionSeverity(nextTimer.isOverdue ? "strike" : "warning");
  }, [notice?.id]);

  const loadNoticeInfractions = async () => {
    if (!notice?.id || !isKeepersView || !isSpokeTargetDmcaNotice(notice)) {
      setNoticeInfractions([]);
      return;
    }
    setLoadingInfractions(true);
    try {
      const res = await fetchSpokeComplianceInfractions({
        isKeepersHub: true,
        spokeId: notice.target_spoke_id ? String(notice.target_spoke_id) : undefined,
        dmcaNoticeId: String(notice.id),
      });
      setNoticeInfractions(res.infractions);
    } catch {
      setNoticeInfractions([]);
    } finally {
      setLoadingInfractions(false);
    }
  };

  useEffect(() => {
    if (isOpen && notice?.id && isKeepersView && isSpokeTargetDmcaNotice(notice)) {
      loadNoticeInfractions();
    }
  }, [isOpen, notice?.id, isKeepersView]);

  const statusMeta = getNoticeStatusMeta(notice, t);
  const typeLabel = getNoticeTypeLabel(notice, t);
  const timerInfo = getNoticeActiveTimerInfo(notice, t);
  const isSpokeNotice = isSpokeTargetDmcaNotice(notice);
  const isReadOnlySpokeCopy = Boolean(isKeepersView && isSpokeNotice);
  const sid = String(notice?.target_spoke_id || "hub").trim();
  const scopeLabel =
    notice?.target_spoke_name ||
    notice?.metadata?.target_spoke_name ||
    gamesMap[sid]?.name ||
    t("dmca_scope_core", "Keepers Core");

  const presetStringsSet = new Set(
    Object.values(presetNotesByDecision)
      .filter(Boolean)
      .map((s) => String(s).trim())
  );

  const handleDecisionChange = (vals: string[]) => {
    const nextDecision = (vals[0] || "VALIDATE_TAKEDOWN") as DmcaTriageDecisionId;
    setDecision(nextDecision);
    const nextPreset = presetNotesByDecision[nextDecision];
    const currentTrimmed = resolutionNotes.trim();
    if (nextPreset && (!currentTrimmed || presetStringsSet.has(currentTrimmed))) {
      setResolutionNotes(nextPreset);
    } else if (!nextPreset && presetStringsSet.has(currentTrimmed)) {
      setResolutionNotes("");
    }
  };

  const missingTriageReason = !resolutionNotes.trim()
    ? t("identities_req_reason", "Reason is required.")
    : "";

  const handleApplyDecision = async () => {
    if (!notice || isActing || isReadOnlySpokeCopy || missingTriageReason) return;
    const backendAction = DECISION_TO_BACKEND_ACTION[decision];

    setIsActing(true);
    try {
      const token = useStore.getState().session?.access_token || "";
      const targetGameId = isSpokeTargetDmcaNotice(notice)
        ? notice.target_spoke_id || resolveActiveGatewayGameId()
        : null;
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: {
          ...(targetGameId ? { game_id: targetGameId } : {}),
          action: "execute_dmca_triage_action",
          payload: {
            notice_id: notice.id,
            triage_action: backendAction,
            resolution_notes: resolutionNotes.trim(),
            caller_context: isKeepersView ? "keepers_core" : "spoke_oversight",
          },
        },
      });
      if (error || data?.error || data?.ok === false) {
        throw new Error(error?.message || data?.error || "Failed to triage notice");
      }

      invalidateHubCommandCache("oversight");
      invalidateHubCommandCache("wayfinder");
      invalidateHubCommandCache("keeper");
      invalidateHubCommandCache("mason");

      useStore
        .getState()
        .pushStatus(
          backendAction === "VALIDATE_TAKEDOWN"
            ? notice.notice_type === "take_it_down_ncii"
              ? t(
                  "take_it_down_triage_validated_t6_toast",
                  "TAKE IT DOWN removal validated — target and duplicate SHA-256 hashes suppressed at Tier 6."
                )
              : t(
                  "dmca_triage_validated_toast",
                  "DMCA takedown validated — target soft-delisted (Tier 5) and public {Blueprint} hashes stripped."
                )
            : backendAction === "HOLD_VERIFY_AUTHORITY"
              ? t(
                  "dmca_triage_authority_hold_toast",
                  "Notice paused for claimant authority verification — 48h SLA paused and content kept live."
                )
              : backendAction === "RESTORE_MATERIAL"
                ? t(
                    "dmca_triage_restored_toast",
                    "Material restored to public visibility (Tier 0) and strike adjusted."
                  )
                  : backendAction === "ACCEPT_COUNTER_NOTICE"
                    ? t(
                        "dmca_triage_counter_toast",
                        "Counter-notice accepted — 10–14 business day statutory clock started."
                      )
                    : backendAction === "RECORD_COURT_ACTION_FILED"
                      ? t(
                          "dmca_triage_court_action_toast",
                          "Court action recorded under § 512(g)(2)(C) — automatic restoration frozen."
                        )
                      : backendAction === "ESCALATE_REPORT_ACT_TIER7"
                      ? t(
                          "dmca_triage_report_act_t7_toast",
                          "Escalated to Tier 7 REPORT Act Vault — 1-year forensic preservation sealed and uploader tip-offs suppressed."
                        )
                      : t("dmca_triage_rejected_toast", "DMCA notice rejected as incomplete/invalid."),
          "success"
        );
      onClose();
      await onRefresh?.();
      onTriageCompleted?.();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setIsActing(false);
    }
  };

  const linkedMasonInfo = notice?.linked_mason || notice?.metadata?.linked_mason || null;
  const linkedMasonProfileId: string | null =
    linkedMasonInfo?.profile_id || notice?.affected_user_id || null;
  const linkedMasonDisplay = linkedMasonInfo?.username
    ? `@${linkedMasonInfo.username}${
        linkedMasonInfo.mason_name &&
        linkedMasonInfo.mason_name.toLowerCase() !==
          String(linkedMasonInfo.username).toLowerCase()
          ? ` (${linkedMasonInfo.mason_name})`
          : ""
      }`
    : linkedMasonInfo?.mason_name || null;

  const handleNotifyLinkedMason = async () => {
    if (!notice || isReadOnlySpokeCopy || !linkedMasonProfileId || isNotifyingMason) return;
    setIsNotifyingMason(true);
    try {
      const token = useStore.getState().session?.access_token || "";
      const targetGameId = isSpokeTargetDmcaNotice(notice)
        ? notice.target_spoke_id || resolveActiveGatewayGameId()
        : null;
      const noteForMason =
        resolutionNotes.trim() ||
        t(
          "dmca_forward_to_mason_default_note",
          "Forwarded for creator review and 17 U.S.C. § 512(g)(3) counter-notice eligibility."
        );
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: {
          ...(targetGameId ? { game_id: targetGameId } : {}),
          action: "execute_dmca_triage_action",
          payload: {
            notice_id: notice.id,
            triage_action: "NOTIFY_LINKED_MASON",
            resolution_notes: noteForMason,
            caller_context: "spoke_oversight",
          },
        },
      });
      if (error || data?.error || data?.ok === false) {
        throw new Error(error?.message || data?.error || "Failed to notify linked creator");
      }
      invalidateHubCommandCache("mason");
      useStore
        .getState()
        .pushStatus(
          t(
            "dmca_mason_notified_toast",
            "DMCA notice forwarded to the linked {Mason} account for Workshop review."
          ),
          "success"
        );
      await onRefresh?.();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setIsNotifyingMason(false);
    }
  };

  const identifiers: string[] = Array.isArray(notice?.target_identifiers)
    ? notice.target_identifiers
    : [];
  const primaryResolvedTarget = identifiers
    .map((idTok) => resolvedTargetsMap[makeTargetLookupKey(sid, idTok)])
    .find(Boolean);

  const inferredInfractionType =
    timerInfo.kind === "counter_window" ? "dmca_counter_overdue" : "dmca_sla_overdue";

  const handlePushWayfinderEscalationAlert = async () => {
    if (!notice || !notice.target_spoke_id || pushingWayfinderAlert) return;
    setPushingWayfinderAlert(true);
    try {
      const overdueSummary = timerInfo.text
        ? `${timerInfo.kind === "counter_window" ? t("dmca_counter_window_stat", "Counter Window") : t("dmca_sla_window_label", "SLA / Window")}: ${timerInfo.text}`
        : "";
      await pushKeeperSpokeDmcaAlert({
        notice_id: String(notice.id),
        spoke_id: String(notice.target_spoke_id),
        target_title: primaryResolvedTarget?.item?.title || "",
        overdue_summary: overdueSummary,
        directive_note: directiveNote.trim(),
        is_urgent: true,
        record_infraction: alsoRecordInfraction,
        infraction_type: inferredInfractionType,
        infraction_severity: infractionSeverity,
        infraction_reason: directiveNote.trim() || undefined,
      });
      invalidateHubCommandCache("keeper");
      invalidateHubCommandCache("wayfinder");
      useStore
        .getState()
        .pushStatus(
          alsoRecordInfraction
            ? t(
                "dmca_pushed_alert_and_infraction_toast",
                "Urgent Wayfinder alert dispatched and formal SLA infraction recorded."
              )
            : t(
                "dmca_pushed_wayfinder_alert_toast",
                "Urgent DMCA escalation alert pushed to Partner Spoke Wayfinders."
              ),
          "success"
        );
      setDirectiveNote("");
      await loadNoticeInfractions();
      await onRefresh?.();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setPushingWayfinderAlert(false);
    }
  };

  const handleLogStandaloneNoticeInfraction = async () => {
    if (!notice || !notice.target_spoke_id || recordingInfractionOnly) return;
    setRecordingInfractionOnly(true);
    try {
      const noticeRef = `#${String(notice.id).slice(0, 8)}`;
      const overdueSummary = timerInfo.text ? ` (${timerInfo.text})` : "";
      await recordKeeperSpokeInfraction({
        spoke_id: String(notice.target_spoke_id),
        dmca_notice_id: String(notice.id),
        infraction_type: inferredInfractionType,
        severity: infractionSeverity,
        title: `${t("dmca_tab_label", "DMCA & Legal")} ${noticeRef}${overdueSummary}`,
        reason:
          directiveNote.trim() ||
          `${t("dmca_infraction_default_reason", "Statutory DMCA compliance window violation recorded on Notice")} ${noticeRef}${overdueSummary}.`,
        push_wayfinder_alert: false,
      });
      invalidateHubCommandCache("keeper");
      useStore
        .getState()
        .pushStatus(
          t("spoke_infraction_recorded_toast", "Partner Spoke compliance infraction recorded."),
          "success"
        );
      setDirectiveNote("");
      await loadNoticeInfractions();
      await onRefresh?.();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setRecordingInfractionOnly(false);
    }
  };

  const handleResolveNoticeInfraction = async (infractionId: string) => {
    setResolvingInfractionId(infractionId);
    try {
      await updateKeeperSpokeInfraction({
        infraction_id: infractionId,
        status: "resolved",
        resolution_notes: t(
          "infraction_resolved_from_dmca_review",
          "Resolved by Keepers Core via DMCA Compliance Oversight."
        ),
      });
      useStore
        .getState()
        .pushStatus(
          t("spoke_infraction_resolved_toast", "Compliance infraction marked resolved."),
          "success"
        );
      await loadNoticeInfractions();
      await onRefresh?.();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setResolvingInfractionId(null);
    }
  };

  const activeDecryptedContact = unsealedContact || notice?.decrypted_contact || null;

  const handleToggleAuditedUnseal = async () => {
    if (!notice || !isKeepersView || isUnsealingContact) return;
    if (showSealedLegalPii) {
      setShowSealedLegalPii(false);
      setUnsealedContact(null);
      setOfflinePrivKeyJwk("");
      setShowOfflineKeyPrompt(false);
      return;
    }
    if (notice.decrypted_contact?.email || notice.decrypted_contact?.full_legal_name) {
      setUnsealedContact(notice.decrypted_contact);
      setShowSealedLegalPii(true);
      return;
    }
    if (notice.metadata?.offline_public_key_sealed && !detectOfflinePrivateKeyFormat(offlinePrivKeyJwk)) {
      setShowOfflineKeyPrompt(true);
      return;
    }
    setIsUnsealingContact(true);
    try {
      // Red-Team MED-01: the offline private key is NEVER sent to the gateway. The gateway releases the
      // sealed envelope (audited) and we decrypt locally with a client-computed AAD context.
      const token = useStore.getState().session?.access_token || "";
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: {
          action: "execute_dmca_triage_action",
          payload: {
            notice_id: notice.id,
            triage_action: "UNSEAL_LEGAL_CONTACT",
            resolution_notes:
              resolutionNotes.trim() ||
              "Audited Keepers Core statutory legal service unseal",
            caller_context: "keepers_core",
          },
        },
      });
      if (error || data?.error) {
        throw new Error(
          error?.message ||
            data?.error ||
            t("dmca_unseal_failed_toast", "Failed to unseal the statutory contact envelope.")
        );
      }
      let contact = data?.decrypted_contact || null;
      if (data?.requires_local_unseal && data?.sealed_envelope) {
        if (!detectOfflinePrivateKeyFormat(offlinePrivKeyJwk)) {
          setShowOfflineKeyPrompt(true);
          useStore
            .getState()
            .pushStatus(
              t(
                "dmca_offline_privkey_bundle_required_toast",
                "Offline private key required to unseal this asymmetric statutory envelope (hybrid bundle or legacy P-256 JWK)."
              ),
              "warning"
            );
          return;
        }
        contact = await unsealStatutoryEnvelopeLocally({
          sealedEnvelope: String(data.sealed_envelope),
          expectedAadContext: `dmca:${notice.id}`,
          serverAadContext: data.aad_context,
          privateKeyMaterial: offlinePrivKeyJwk,
        });
        if (!contact) {
          throw new Error(
            t(
              "statutory_local_unseal_failed_toast",
              "Local unseal failed. Check that this is the offline private key matching the envelope."
            )
          );
        }
      }
      if (!contact) {
        throw new Error(
          t("dmca_unseal_failed_toast", "Failed to unseal the statutory contact envelope.")
        );
      }
      setUnsealedContact(contact);
      setShowSealedLegalPii(true);
      setShowOfflineKeyPrompt(false);
      setOfflinePrivKeyJwk("");
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setIsUnsealingContact(false);
    }
  };

  return (
    <>
      <SidePanel
        isOpen={isOpen && Boolean(notice)}
        onClose={onClose}
        title={t("dmca_admin_panel_title", "DMCA & Legal Notice")}
        subtitle={
          notice
            ? `#${String(notice.id).slice(0, 8)} • ${statusMeta.label}`
            : ""
        }
        icon={t("icon_gavel", "gavel")}
        iconColorClass="text-[var(--warning)]"
        widthClass="w-[92vw] md:w-[760px]"
        backdropZ={backdropZ}
        panelZ={panelZ}
        headerActions={
          onRefresh || !isReadOnlySpokeCopy ? (
            <PanelHeaderGroup>
              {onRefresh && (
                <PanelHeaderButton
                  icon={t("icon_refresh", "refresh")}
                  tooltip={t("refresh", "Refresh")}
                  onClick={onRefresh}
                />
              )}
              {!isReadOnlySpokeCopy && (
                <PanelHeaderButton
                  icon={
                    isActing
                      ? t("icon_sync", "sync")
                      : t("icon_check_circle", "check_circle")
                  }
                  variant="accent"
                  disabled={isActing || Boolean(missingTriageReason)}
                  tooltip={
                    missingTriageReason ||
                    t("dmca_apply_decision_btn", "Apply Triage Decision")
                  }
                  onClick={handleApplyDecision}
                />
              )}
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        {notice && (
          <div className="flex flex-col gap-4 pb-8">
            <SidePanelHeroCard
              icon={t("icon_copyright", "copyright")}
              overline={
                isReadOnlySpokeCopy
                  ? `${scopeLabel} • #${String(notice.id).slice(0, 8)} • ${t("dmca_spoke_view_copy_badge", "View Copy")}`
                  : `${scopeLabel} • #${String(notice.id).slice(0, 8)}`
              }
              title={
                primaryResolvedTarget?.item?.title ||
                `${typeLabel} #${String(notice.id).slice(0, 8)}`
              }
              description={
                notice.decrypted_contact?.company_or_agent
                  ? `${t("dmca_represented_by_prefix", "Filed on behalf of")} ${notice.decrypted_contact.company_or_agent}`
                  : undefined
              }
              badge={statusMeta.label}
              badgeIcon={statusMeta.iconName}
              variant={statusMeta.variant}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                <StatBox
                  label={t("dmca_request_type_label", "Request Type")}
                  value={typeLabel}
                  icon={t("icon_gavel", "gavel")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={
                    timerInfo.kind === "counter_window"
                      ? t("dmca_counter_window_stat", "Counter Window")
                      : timerInfo.text
                        ? t("dmca_sla_window_label", "SLA / Window")
                        : t("dmca_scope_label", "Target Scope")
                  }
                  value={timerInfo.text || scopeLabel}
                  icon={
                    timerInfo.isDangerWindow
                      ? t("icon_warning", "warning")
                      : timerInfo.kind === "counter_window"
                        ? t("icon_hourglass_top", "hourglass_top")
                        : t("icon_schedule", "schedule")
                  }
                  iconColorClass={
                    timerInfo.isDangerWindow
                      ? "text-[var(--danger)]"
                      : timerInfo.kind === "settled"
                        ? "text-[var(--success)]"
                        : "text-[var(--warning)]"
                  }
                />
                <StatBox
                  label={t("dmca_sworn_standing_stat", "Sworn Standing")}
                  value={t("dmca_perjury_attested_short", "Perjury Attested")}
                  icon={t("icon_verified_user", "verified_user")}
                  iconColorClass="text-[var(--success)]"
                />
              </div>
            </SidePanelHeroCard>

            {notice.notice_type === "take_it_down_ncii" &&
              (timerInfo.isDangerWindow || Boolean(notice.metadata?.auto_purged_36h_at)) && (
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--danger)_34%,transparent)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] flex items-start gap-3 no-text-case">
                  <span className="material-symbols-outlined !text-[20px] text-[var(--danger)] shrink-0 mt-0.5">
                    {t("icon_notification_important", "notification_important")}
                  </span>
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <span className="text-xs font-black text-[var(--danger)]">
                      {notice.metadata?.auto_purged_36h_at
                        ? t(
                            "take_it_down_36h_banner_title",
                            "Hour-36 Keepers Core Duplicate-Hash Auto-Purge Executed"
                          )
                        : t(
                            "take_it_down_final_12h_banner_title",
                            "Final 12-Hour Federal TAKE IT DOWN Window (~$53,088 FTC Penalty Exposure)"
                          )}
                    </span>
                    <p className="text-xs text-[var(--text)] opacity-90 leading-relaxed m-0">
                      {notice.metadata?.auto_purged_36h_at
                        ? t(
                            "take_it_down_36h_banner_body",
                            "Keepers Core automatically swept and soft-hidden all identical SHA-256 binary copies across this Partner Spoke at Hour 36 to prevent an overdue 48-hour FTC violation (~$53,088 statutory civil penalty). Complete human triage review immediately."
                          )
                        : t(
                            "take_it_down_final_12h_banner_body",
                            "Less than 12 hours remain on the 48-hour statutory removal window (47 U.S.C. § 223a). Validate removal to ensure all duplicate SHA-256 hashes across the Spoke remain scrubbed before Hour 48."
                          )}
                    </p>
                  </div>
                </div>
              )}

            {/* Statutory Filing Verification & Sealed Contact Vault (Zero Unsolicited PII Disclosure) */}
            <UniversalGroup
              title={t(
                "dmca_statutory_standing_heading",
                "Statutory Standing & Sealed Contact Vault"
              )}
              icon={t("icon_shield_lock", "shield_lock")}
              headerAction={
                isKeepersView &&
                String(notice.sealed_legal_contact || "") !==
                  "shredded:victim-pii-purged-post-resolution" ? (
                  <ActionButton
                    variant="glass"
                    icon={
                      isUnsealingContact
                        ? t("icon_sync", "sync")
                        : showSealedLegalPii
                          ? t("icon_lock", "lock")
                          : t("icon_lock_open", "lock_open")
                    }
                    disabled={isUnsealingContact}
                    onClick={handleToggleAuditedUnseal}
                    className="!h-8 !px-3 !text-[10px]"
                  >
                    {isUnsealingContact
                      ? t("loading", "Loading...")
                      : showSealedLegalPii
                        ? t("dmca_reseal_contact_btn", "Re-Seal Contact PII")
                        : t(
                            "dmca_unseal_contact_btn",
                            "Unseal Contact (Legal Service Only)"
                          )}
                  </ActionButton>
                ) : undefined
              }
            >
              {isKeepersView && showOfflineKeyPrompt && !showSealedLegalPii && (
                <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_28%,transparent)] flex flex-col gap-2.5 no-text-case">
                  <UniversalTextArea
                    label={t(
                      "dmca_offline_privkey_bundle_label",
                      "Offline Statutory Private Key (Hybrid Bundle or Legacy P-256 JWK)"
                    )}
                    value={offlinePrivKeyJwk}
                    onChange={setOfflinePrivKeyJwk}
                    rows={3}
                    placeholder={t(
                      "dmca_offline_privkey_bundle_placeholder",
                      "Paste the ssv2priv. bundle or a legacy P-256 private JWK"
                    )}
                    className="font-mono text-xs"
                  />
                  <span className="text-[11px] text-[var(--subtext)]">
                    {t(
                      "statutory_local_unseal_hint",
                      "Decrypted locally in your browser. The private key is never sent to the server."
                    )}
                  </span>
                  <div className="flex justify-end gap-2">
                    <ActionButton
                      variant="glass"
                      label={t("cancel", "Cancel")}
                      onClick={() => {
                        setShowOfflineKeyPrompt(false);
                        setOfflinePrivKeyJwk("");
                      }}
                    />
                    <ActionButton
                      variant="accent"
                      icon={t("icon_lock_open", "lock_open")}
                      disabled={
                        !detectOfflinePrivateKeyFormat(offlinePrivKeyJwk) || isUnsealingContact
                      }
                      label={t("dmca_decrypt_envelope_btn", "Unseal Envelope")}
                      onClick={handleToggleAuditedUnseal}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                <StatBox
                  label={t("dmca_claimant_entity_label", "Claimant Representation")}
                  value={
                    activeDecryptedContact?.company_or_agent ||
                    notice.metadata?.claimant_company_or_agent ||
                    t("dmca_individual_sealed_label", "Individual Rights Holder (Sealed)")
                  }
                  icon={t("icon_domain", "domain")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("dmca_contact_vault_status_label", "Contact & Address PII")}
                  value={
                    isKeepersView && showSealedLegalPii
                      ? t("dmca_contact_unsealed_short", "Unsealed for Statutory Service")
                      : t("dmca_contact_sealed_short", "Sealed Until Required by Law")
                  }
                  icon={
                    isKeepersView && showSealedLegalPii
                      ? t("icon_lock_open", "lock_open")
                      : t("icon_lock", "lock")
                  }
                  iconColorClass={
                    isKeepersView && showSealedLegalPii
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                  }
                />
              </div>

              {isKeepersView && showSealedLegalPii ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--warning)_24%,transparent)]">
                    <span className="text-[10px] font-black uppercase text-[var(--subtext)]">
                      {t("dmca_legal_name_label", "Full Legal Name")}
                    </span>
                    <div className="font-bold text-[var(--text)] mt-0.5 no-text-case">
                      {activeDecryptedContact?.full_legal_name ||
                        notice.claimant_name_masked ||
                        t("none", "None")}
                    </div>
                  </div>
                  <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--warning)_24%,transparent)]">
                    <span className="text-[10px] font-black uppercase text-[var(--subtext)]">
                      {t("dmca_email_short_label", "Email Address")}
                    </span>
                    <div className="font-mono font-bold text-[var(--text)] no-text-case mt-0.5 break-all">
                      {activeDecryptedContact?.email ||
                        notice.reply_email_masked ||
                        t("none", "None")}
                    </div>
                  </div>
                  {activeDecryptedContact?.phone && (
                    <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--warning)_24%,transparent)]">
                      <span className="text-[10px] font-black uppercase text-[var(--subtext)]">
                        {t("dmca_phone_label", "Phone Number")}
                      </span>
                      <div className="font-mono font-bold text-[var(--text)] no-text-case mt-0.5">
                        {activeDecryptedContact.phone}
                      </div>
                    </div>
                  )}
                  {activeDecryptedContact?.physical_address && (
                    <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--warning)_24%,transparent)]">
                      <span className="text-[10px] font-black uppercase text-[var(--subtext)]">
                        {t("dmca_physical_address_label", "Mailing Address")}
                      </span>
                      <div className="font-medium text-[var(--text)] whitespace-pre-wrap mt-0.5 no-text-case">
                        {activeDecryptedContact.physical_address}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5 text-xs no-text-case">
                  <span className="material-symbols-outlined !text-[17px] text-[var(--success)] shrink-0 mt-0.5">
                    {t("icon_shield_lock", "shield_lock")}
                  </span>
                  <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                    {t(
                      "dmca_sealed_pii_privacy_note",
                      "Personal legal names, email addresses, telephone numbers, and physical street addresses are vaulted in Keepers Core and withheld from triage views unless statutory disclosure is required by law (valid 17 U.S.C. § 512(g) counter-notice service or subpoena)."
                    )}
                  </span>
                </div>
              )}

              {notice.authority_check_recommended && (
                <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] flex items-start gap-2.5">
                  <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
                    {t("icon_warning", "warning")}
                  </span>
                  <div className="flex flex-col gap-0.5 min-w-0 no-text-case">
                    <span className="text-xs font-black text-[var(--warning)] no-text-case">
                      {t("dmca_authority_mismatch_title", "Authority Verification Recommended")}
                    </span>
                    <span className="text-[11px] text-[var(--subtext)] leading-relaxed no-text-case">
                      {t(
                        "dmca_authority_mismatch_redacted_body",
                        "Claimant listed an organization or studio agent while filing from a consumer webmail domain rather than a corporate domain. Pause with Hold — Verify Authority before acting unless authorization is confirmed."
                      )}
                    </span>
                  </div>
                </div>
              )}
            </UniversalGroup>

            {/* Card-Based Reported Targets, Reference Work & Sworn Claim Statement */}
            <UniversalGroup
              title={t("dmca_admin_sec_targets", "Reported Content & Reference")}
              icon={t("icon_fingerprint", "fingerprint")}
            >
              {(identifiers.length > 0 || Boolean(notice.work_url)) && (
                <div
                  className={`grid grid-cols-1 ${
                    identifiers.length + (notice.work_url ? 1 : 0) > 1
                      ? "sm:grid-cols-2"
                      : ""
                  } gap-4 w-full`}
                >
                  {identifiers.map((idToken) => {
                    const resolvedEntry =
                      resolvedTargetsMap[makeTargetLookupKey(sid, idToken)];
                    const isUrl = /^https?:\/\//i.test(idToken);
                    const fallbackItem: LegalTargetItem = {
                      identifier: idToken,
                      kind: "mod",
                      title: idToken,
                      subtitle: scopeLabel,
                    };
                    const cardItem = resolvedEntry?.item || fallbackItem;
                    const isHashToken = /^[0-9a-f]{64}$/i.test(idToken);
                    const tierNum = resolvedEntry?.preResolved?.complianceTier;
                    const cardSubtitle = resolvedEntry
                      ? [
                          resolvedEntry.item.subtitle
                            ? `${t("by_prefix", "By")} ${resolvedEntry.item.subtitle}`
                            : scopeLabel,
                          `#${resolvedEntry.identifier.slice(0, 8)}`,
                        ]
                          .filter(Boolean)
                          .join(" • ")
                      : isHashToken
                        ? `SHA-256: ${idToken.slice(0, 12)}...${idToken.slice(-8)}`
                        : `${scopeLabel} • #${idToken.slice(0, 8)}`;

                    const handleTargetClick = () => {
                      if (isUrl) {
                        openSafeReferenceUrl(idToken);
                      } else {
                        setDossierTarget({
                          item: cardItem,
                          spokeGame:
                            resolvedEntry?.spokeGame || gamesMap[sid] || null,
                          preResolved: resolvedEntry?.preResolved,
                        });
                      }
                    };

                    return (
                      <UniversalCard
                        key={idToken}
                        layout="vertical-compact"
                        icon={
                          cardItem.kind === "blueprint"
                            ? t("icon_layers", "layers")
                            : t("icon_inventory_2", "inventory_2")
                        }
                        title={cardItem.title}
                        subtitle={cardSubtitle}
                        onClick={handleTargetClick}
                        imageOverlay={
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {cardItem.kind === "blueprint"
                                ? t("icon_layers", "layers")
                                : t("icon_deployed_code", "deployed_code")}
                            </span>
                            <span>
                              {typeof tierNum === "number"
                                ? `${t("stat_tier", "Tier")} ${tierNum}`
                                : t("reported_target_chip", "Reported Target")}
                            </span>
                          </span>
                        }
                        footer={
                          <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            <span className="truncate">{scopeLabel}</span>
                            <span className="text-[var(--text)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                              <span>
                                {isUrl
                                  ? t("btn_open", "Open")
                                  : t("view_dossier", "Inspect Dossier")}
                              </span>
                              <span className="material-symbols-outlined !text-sm">
                                {isUrl
                                  ? t("icon_open_in_new", "open_in_new")
                                  : t("icon_arrow_forward", "arrow_forward")}
                              </span>
                            </span>
                          </div>
                        }
                      />
                    );
                  })}

                  {notice.work_url && (
                    <UniversalCard
                      layout="vertical-compact"
                      icon={t("icon_link", "link")}
                      title={
                        notice.notice_type === "take_it_down_ncii"
                          ? t(
                              "take_it_down_submitted_context_url_title",
                              "Direct Link or Context URL"
                            )
                          : t(
                              "dmca_submitted_work_url_title",
                              "Original Work / Reference URL"
                            )
                      }
                      subtitle={String(notice.work_url).replace(/^https?:\/\//i, "")}
                      onClick={() => openSafeReferenceUrl(notice.work_url)}
                      imageOverlay={
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_public", "public")}
                          </span>
                          <span>{t("dmca_external_ref_chip", "External Reference")}</span>
                        </span>
                      }
                      footer={
                        <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          <span className="font-mono truncate">
                            {(() => {
                              try {
                                return new URL(
                                  normalizeExternalUrl(notice.work_url) || notice.work_url
                                ).hostname;
                              } catch {
                                return t("link", "Link");
                              }
                            })()}
                          </span>
                          <span className="text-[var(--text)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                            <span>{t("dmca_open_reference_url", "Open Link")}</span>
                            <span className="material-symbols-outlined !text-sm">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                          </span>
                        </div>
                      }
                    />
                  )}
                </div>
              )}

              {notice.work_description && (
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5 no-text-case">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("dmca_sworn_statement_label", "Sworn Claim & Infringement Statement")}
                  </span>
                  <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                    {notice.work_description}
                  </p>
                </div>
              )}
            </UniversalGroup>

            {/* Linked Mason Account, Auto-Filter Status & Counter-Notice Relay */}
            {(notice.notice_type === "dmca_takedown" ||
              notice.notice_type === "take_it_down_ncii") && (
              <UniversalGroup
                title={
                  notice.notice_type === "take_it_down_ncii"
                    ? t(
                        "take_it_down_t6_visibility_group_title",
                        "Statutory Tier 6 Soft-Hide, Hash Scrub & Victim Privacy Shield"
                      )
                    : t(
                        "dmca_linked_mason_relay_heading",
                        "Linked {Mason} & Counter-Notice Relay"
                      )
                }
                icon={
                  notice.notice_type === "take_it_down_ncii"
                    ? t("icon_shield_lock", "shield_lock")
                    : t("icon_architecture", "architecture")
                }
                headerAction={
                  notice.metadata?.counter_notice_id ? (
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_gavel", "gavel")}
                      </span>
                      <span className="text-[var(--accent)]">
                        {t("dmca_counter_filed_chip", "Counter-Notice Filed")}
                      </span>
                    </span>
                  ) : notice.metadata?.mason_notified_at ? (
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                        {t("icon_mark_email_read", "mark_email_read")}
                      </span>
                      <span className="text-[var(--success)]">
                        {t("dmca_mason_notified_chip", "{Mason} Notified")}
                      </span>
                    </span>
                  ) : undefined
                }
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                  <StatBox
                    label={t("dmca_linked_mason_stat", "Linked {Mason} Account")}
                    value={
                      linkedMasonProfileId
                        ? linkedMasonDisplay ||
                          `#${String(linkedMasonProfileId).slice(0, 8)}`
                        : linkedMasonDisplay
                          ? `${linkedMasonDisplay} (${t("status_unlinked", "Unlinked")})`
                          : t("dmca_no_linked_mason", "No Linked {Mason} Account")
                    }
                    icon={
                      linkedMasonProfileId
                        ? t("icon_verified", "verified")
                        : t("icon_person_off", "person_off")
                    }
                    iconColorClass={
                      linkedMasonProfileId
                        ? "text-[var(--success)]"
                        : "text-[var(--subtext)]"
                    }
                  />
                  <StatBox
                    label={t("dmca_auto_filter_stat", "Public {Nexus} Visibility")}
                    value={
                      notice.relay_status === "ESCALATED_REPORT_ACT_TIER6" ||
                      notice.relay_status === "ESCALATED_REPORT_ACT_TIER7"
                        ? t(
                            "dmca_visibility_tier7_lockdown",
                            "Tier 7 Lockdown (REPORT Act § 2258A)"
                          )
                        : notice.relay_status === "REJECTED_INVALID" ||
                            notice.relay_status === "RESTORED"
                          ? t("dmca_visibility_live_tier0", "Live on {Nexus} (Tier 0)")
                          : notice.relay_status === "VALIDATED_PERMANENT_SUPPRESSION"
                            ? t(
                                "dmca_visibility_take_it_down_t6_suppressed",
                                "Suppressed (Tier 6 • TAKE IT DOWN)"
                              )
                            : notice.relay_status === "VALIDATED_HOLD" ||
                                notice.relay_status === "COUNTER_NOTICE_PENDING_10_14D"
                              ? t("dmca_visibility_tier5_hold", "Soft-Delisted (Tier 5 Hold)")
                              : notice.notice_type === "take_it_down_ncii"
                                ? t(
                                    "take_it_down_visibility_auto_t6",
                                    "Auto Soft-Hidden + Hash Scrub (Tier 6)"
                                  )
                                : t(
                                    "dmca_visibility_auto_filtered",
                                    "Auto Soft-Hidden (Tier 5)"
                                  )
                    }
                    icon={
                      notice.relay_status === "REJECTED_INVALID" ||
                      notice.relay_status === "RESTORED"
                        ? t("icon_public", "public")
                        : t("icon_visibility_off", "visibility_off")
                    }
                    iconColorClass={
                      notice.relay_status === "REJECTED_INVALID" ||
                      notice.relay_status === "RESTORED"
                        ? "text-[var(--success)]"
                        : notice.relay_status === "ESCALATED_REPORT_ACT_TIER6" ||
                          notice.relay_status === "ESCALATED_REPORT_ACT_TIER7"
                          ? "text-[var(--danger)]"
                          : "text-[var(--warning)]"
                    }
                  />
                </div>

                {notice.notice_type === "take_it_down_ncii" && (
                  <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_24%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] flex items-start gap-2.5 text-xs no-text-case">
                    <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
                      {t("icon_shield_lock", "shield_lock")}
                    </span>
                    <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                      {t(
                        "take_it_down_oversight_privacy_shield_note",
                        "Federal TAKE IT DOWN Act (Pub. L. 119-12): Victim identity and contact details are strictly sealed and are never forwarded to the uploader. Validated 48-hour NCII / deepfake removals are not subject to § 512(g) counter-notice restoration."
                      )}
                    </span>
                  </div>
                )}

                {notice.metadata?.counter_notice_statement && (
                  <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--accent)_28%,transparent)] flex flex-col gap-1.5 no-text-case">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                      {t(
                        "dmca_creator_counter_statement_label",
                        "{Mason} § 512(g)(3) Counter-Notice Statement"
                      )}
                    </span>
                    <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                      {notice.metadata.counter_notice_statement}
                    </p>
                  </div>
                )}

                {!isReadOnlySpokeCopy &&
                  notice.notice_type === "dmca_takedown" &&
                  Boolean(linkedMasonProfileId) &&
                  ![
                    "REJECTED_INVALID",
                    "RESTORED",
                    "ESCALATED_REPORT_ACT_TIER6",
                    "ESCALATED_REPORT_ACT_TIER7",
                  ].includes(String(notice.relay_status || "").toUpperCase()) && (
                    <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_24%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-col gap-0.5 min-w-0 no-text-case">
                        <span className="text-xs font-black text-[var(--text)]">
                          {t(
                            "dmca_send_to_mason_card_title",
                            "Forward Claim to Linked {Mason} Workshop"
                          )}
                        </span>
                        <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                          {t(
                            "dmca_send_to_mason_card_desc",
                            "Send an alert directly to the linked {Mason} so they can inspect this claim and submit an in-app § 512(g)(3) counter-notice."
                          )}
                        </span>
                      </div>
                      <ActionButton
                        variant="accent"
                        icon={
                          isNotifyingMason
                            ? t("icon_sync", "sync")
                            : t("icon_forward_to_inbox", "forward_to_inbox")
                        }
                        disabled={isNotifyingMason || isActing}
                        onClick={handleNotifyLinkedMason}
                        className="shrink-0"
                        label={
                          isNotifyingMason
                            ? t("ui_btn_processing", "Processing...")
                            : notice.metadata?.mason_notified_at
                              ? t("dmca_resend_to_mason_btn", "Re-Send to {Mason}")
                              : t("dmca_send_to_mason_btn", "Send to {Mason}")
                        }
                      />
                    </div>
                  )}
              </UniversalGroup>
            )}

            {isReadOnlySpokeCopy ? (
              <>
                <UniversalGroup
                  title={t("dmca_spoke_view_copy_title", "Partner Spoke Relay Copy (Read-Only)")}
                  icon={t("icon_visibility", "visibility")}
                >
                  <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_24%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] flex items-start gap-2.5 text-xs no-text-case">
                    <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
                      {t("icon_info", "info")}
                    </span>
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="font-black text-[var(--text)]">
                        {t(
                          "dmca_spoke_custody_note_title",
                          "Triaged Directly by Partner Spoke Wayfinder & Oversight"
                        )}
                      </span>
                      <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                        {t(
                          "dmca_spoke_custody_note_body",
                          "Sanctuary Foundry is non-custodial over Partner Spoke catalogs. This record is a read-only Keepers Core audit copy to track the 48-hour statutory relay SLA before Partner Spoke gateway review."
                        )}
                      </span>
                    </div>
                  </div>

                  {notice.resolution_notes && (
                    <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-1 text-xs no-text-case">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("dmca_latest_spoke_note", "Recorded Spoke Triage Note")}
                      </span>
                      <span className="text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words">
                        {notice.resolution_notes}
                      </span>
                    </div>
                  )}
                </UniversalGroup>

                {Boolean(notice.target_spoke_id) && (
                  <UniversalGroup
                    title={t(
                      "dmca_keeper_spoke_escalation_title",
                      "Partner Spoke SLA Enforcement & Infractions"
                    )}
                    icon={t("icon_campaign", "campaign")}
                    headerColorClass={timerInfo.isOverdue ? "text-[var(--danger)]" : undefined}
                  >
                    {notice.metadata?.last_wayfinder_alert_at && (
                      <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] flex items-center justify-between gap-2 text-xs no-text-case">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="material-symbols-outlined !text-[16px] text-[var(--warning)] shrink-0">
                            {t("icon_podcasts", "podcasts")}
                          </span>
                          <span className="text-[var(--text)] font-bold truncate">
                            {`${t("dmca_last_wayfinder_alert_sent", "Wayfinder Escalation Alert Sent")} (${Number(notice.metadata?.wayfinder_escalation_count || 1)}x)`}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-[var(--subtext)] shrink-0">
                          {formatSanctuaryDate(notice.metadata.last_wayfinder_alert_at, dateFormat)}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <SidePanelPillToggle
                          checked={alsoRecordInfraction}
                          onChange={setAlsoRecordInfraction}
                          label={t(
                            "dmca_also_record_infraction_toggle",
                            "Also Log Formal SLA Infraction"
                          )}
                          icon={t("icon_gavel", "gavel")}
                          variant={timerInfo.isOverdue ? "danger" : "warning"}
                        />
                        <div className="flex flex-col gap-1">
                          <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                            {t("infraction_severity_label", "Infraction Severity")}
                          </label>
                          <div className="h-10">
                            <CustomDropdown
                              disableTint={true}
                              searchable={false}
                              value={infractionSeverity}
                              onChange={(vals: string[]) =>
                                setInfractionSeverity(
                                  (vals[0] || "strike") as SpokeInfractionSeverity
                                )
                              }
                              options={[
                                {
                                  id: "warning",
                                  label: t("infraction_sev_warning", "Warning"),
                                },
                                {
                                  id: "strike",
                                  label: t("infraction_sev_strike", "Strike"),
                                },
                                {
                                  id: "critical",
                                  label: t("infraction_sev_critical", "Critical Strike"),
                                },
                              ]}
                            />
                          </div>
                        </div>
                      </div>

                      <ComplianceQuickTemplatePicker
                        templates={getKeeperInfractionTemplates(
                          t,
                          notice.notice_type === "take_it_down_ncii"
                        )}
                        currentValue={directiveNote}
                        onSelect={setDirectiveNote}
                        label={t(
                          "keeper_infraction_templates_label",
                          "Escalation & Infraction Templates"
                        )}
                      />

                      <UniversalTextArea
                        label={t(
                          "dmca_keeper_directive_note_label",
                          "Keeper Escalation Directive / Infraction Note (Optional)"
                        )}
                        value={directiveNote}
                        onChange={setDirectiveNote}
                        rows={3}
                        placeholder={t(
                          "dmca_keeper_directive_note_ph",
                          "Add instructions for the Partner Spoke Wayfinders or document the SLA compliance breach..."
                        )}
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <ActionButton
                          variant={timerInfo.isOverdue ? "danger" : "accent"}
                          icon={t("icon_campaign", "campaign")}
                          disabled={pushingWayfinderAlert || recordingInfractionOnly}
                          className="w-full justify-center !py-2.5"
                          onClick={handlePushWayfinderEscalationAlert}
                          label={
                            pushingWayfinderAlert
                              ? t("loading", "Loading...")
                              : alsoRecordInfraction
                                ? t(
                                    "dmca_push_alert_and_infraction_btn",
                                    "Push Wayfinder Alert & Log Infraction"
                                  )
                                : t(
                                    "dmca_push_wayfinder_alert_btn",
                                    "Push Urgent Alert to Wayfinders"
                                  )
                          }
                        />
                        <ActionButton
                          variant="glass"
                          icon={t("icon_gpp_bad", "gpp_bad")}
                          disabled={pushingWayfinderAlert || recordingInfractionOnly}
                          className="w-full justify-center !py-2.5"
                          onClick={handleLogStandaloneNoticeInfraction}
                          label={
                            recordingInfractionOnly
                              ? t("loading", "Loading...")
                              : t("record_infraction_only_btn", "Log Infraction Without Alert")
                          }
                        />
                      </div>

                      {notice.relay_status !== "ESCALATED_REPORT_ACT_TIER6" &&
                        notice.relay_status !== "ESCALATED_REPORT_ACT_TIER7" && (
                        <ActionButton
                          variant="danger"
                          icon={isActing ? t("icon_sync", "sync") : t("icon_gpp_bad", "gpp_bad")}
                          disabled={isActing}
                          className="w-full justify-center !py-2.5"
                          onClick={async () => {
                            if (isActing) return;
                            setIsActing(true);
                            try {
                              const token = useStore.getState().session?.access_token || "";
                              const { data, error } = await supabaseAuth.functions.invoke(
                                "game-gateway",
                                {
                                  headers: token
                                    ? { Authorization: `Bearer ${token}` }
                                    : undefined,
                                  body: {
                                    game_id: notice.target_spoke_id,
                                    action: "escalate_spoke_report_act",
                                    payload: {
                                      target_spoke_id: notice.target_spoke_id,
                                      source_notice_id: notice.id,
                                      target_identifiers: notice.target_identifiers || [],
                                      work_url: notice.work_url || null,
                                      notes:
                                        directiveNote.trim() ||
                                        "Emergency Keepers Core escalation to Tier 7 Federal REPORT Act (§ 2258A) 1-Year Preservation Vault.",
                                    },
                                  },
                                }
                              );
                              if (error || data?.error || data?.ok === false) {
                                throw new Error(
                                  error?.message ||
                                    data?.error ||
                                    "Failed to escalate to REPORT Act Vault"
                                );
                              }
                              invalidateHubCommandCache("keeper");
                              invalidateHubCommandCache("oversight");
                              useStore
                                .getState()
                                .pushStatus(
                                  t(
                                    "dmca_triage_report_act_t7_toast",
                                    "Escalated to Tier 7 REPORT Act Vault — 1-year forensic preservation sealed and uploader tip-offs suppressed."
                                  ),
                                  "success"
                                );
                              onClose();
                              await onRefresh?.();
                            } catch (err: any) {
                              useStore
                                .getState()
                                .pushStatus(err?.message || String(err), "error");
                            } finally {
                              setIsActing(false);
                            }
                          }}
                          label={t(
                            "dmca_keeper_emergency_report_act_t7_btn",
                            "Emergency Tier 7 Lockdown — Seal 1-Year REPORT Act Capsule (§ 2258A)"
                          )}
                        />
                      )}
                    </div>

                    <div className="flex flex-col gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                        {`${t("recorded_notice_infractions", "Recorded Infractions for This Notice")} (${noticeInfractions.length})`}
                      </span>
                      {loadingInfractions ? (
                        <span className="text-xs text-[var(--subtext)] px-1">
                          {t("loading", "Loading...")}
                        </span>
                      ) : noticeInfractions.length === 0 ? (
                        <span className="text-xs text-[var(--subtext)] opacity-75 px-1 no-text-case">
                          {t(
                            "no_notice_infractions_yet",
                            "No formal compliance infractions logged for this DMCA notice."
                          )}
                        </span>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {noticeInfractions.map((inf) => {
                            const sevMeta = formatInfractionSeverityMeta(inf.severity, t);
                            const stMeta = formatInfractionStatusMeta(inf.status, t);
                            return (
                              <div
                                key={inf.id}
                                className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2 text-xs no-text-case"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex flex-col gap-0.5 min-w-0">
                                    <span className="font-black text-[var(--text)] break-words">
                                      {inf.title}
                                    </span>
                                    <span className="text-[10px] font-mono text-[var(--subtext)]">
                                      {`${formatInfractionTypeLabel(inf.infraction_type, t)} • ${formatSanctuaryDate(inf.created_at, dateFormat)}`}
                                    </span>
                                  </div>
                                  <div className="ml-auto flex items-center gap-1.5 shrink-0">
                                    <span className={VAULT_CHIP_CLASS}>
                                      <span
                                        className={`material-symbols-outlined !text-[12px] ${sevMeta.colorClass}`}
                                      >
                                        {sevMeta.iconName}
                                      </span>
                                      <span className={sevMeta.colorClass}>{sevMeta.label}</span>
                                    </span>
                                    <span className={VAULT_CHIP_CLASS}>
                                      <span
                                        className={`material-symbols-outlined !text-[12px] ${stMeta.colorClass}`}
                                      >
                                        {stMeta.iconName}
                                      </span>
                                      <span className={stMeta.colorClass}>{stMeta.label}</span>
                                    </span>
                                  </div>
                                </div>
                                <span className="text-[11px] text-[var(--subtext)] leading-relaxed whitespace-pre-wrap break-words">
                                  {inf.reason}
                                </span>
                                {inf.acknowledgment_note && (
                                  <div className="rounded-lg px-2.5 py-1.5 glass-surface border border-[color-mix(in_srgb,var(--warning)_24%,transparent)] text-[11px] text-[var(--text)]">
                                    <span className="font-black text-[var(--warning)] mr-1.5">
                                      {t("wayfinder_response_prefix", "Wayfinder Note:")}
                                    </span>
                                    {inf.acknowledgment_note}
                                  </div>
                                )}
                                {inf.status !== "resolved" && (
                                  <div className="flex justify-end">
                                    <ActionButton
                                      variant="glass"
                                      icon={t("icon_check_circle", "check_circle")}
                                      disabled={resolvingInfractionId === inf.id}
                                      label={
                                        resolvingInfractionId === inf.id
                                          ? t("loading", "Loading...")
                                          : t("resolve_infraction_btn", "Mark Infraction Resolved")
                                      }
                                      onClick={() => handleResolveNoticeInfraction(inf.id)}
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </UniversalGroup>
                )}
              </>
            ) : (
              <UniversalGroup
                title={t("dmca_triage_actions_title", "Oversight & Wayfinder Triage Actions")}
                icon={t("icon_admin_panel_settings", "admin_panel_settings")}
              >
                {notice.resolution_notes && (
                  <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-1 text-xs no-text-case">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("dmca_prior_audit_note", "Prior Triage / Audit Note")}
                    </span>
                    <span className="text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words">
                      {notice.resolution_notes}
                    </span>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1 leading-tight">
                    {t("dmca_triage_decision_label", "Triage Decision")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={decision}
                    onChange={handleDecisionChange}
                    options={[
                      {
                        id: "VALIDATE_TAKEDOWN",
                        label:
                          notice.notice_type === "take_it_down_ncii"
                            ? t(
                                "take_it_down_btn_validate_t6_suppress",
                                "Validate 48h TAKE IT DOWN Removal (Permanent Tier 6 + Duplicate Hash Scrub)"
                              )
                            : t("dmca_btn_validate_hold", "Validate & Soft-Hide (Tier 5)"),
                      },
                      {
                        id: "HOLD_VERIFY_AUTHORITY",
                        label: t("dmca_btn_hold_authority", "Hold — Verify Authority (Pause SLA)"),
                      },
                      ...(notice.notice_type !== "take_it_down_ncii"
                        ? [
                            {
                              id: "ACCEPT_COUNTER_NOTICE",
                              label: t(
                                "dmca_btn_accept_counter",
                                "Start 10–14d Counter Window"
                              ),
                            },
                            {
                              id: "RECORD_COURT_ACTION_FILED",
                              label: t(
                                "dmca_btn_record_court_action",
                                "Freeze Restoration — § 512(g)(2)(C) Court Action Filed"
                              ),
                            },
                          ]
                        : []),
                      {
                        id: "RESTORE_MATERIAL",
                        label: t("dmca_btn_restore_material", "Restore Material (Tier 0)"),
                      },
                      {
                        id: "ESCALATE_REPORT_ACT_TIER7",
                        label: t(
                          "dmca_btn_escalate_report_act_t7",
                          "Escalate Tier 7 — Federal REPORT Act (§ 2258A / 1-Yr NCMEC Vault)"
                        ),
                      },
                      {
                        id: "REJECT_DEFECTIVE_ID",
                        label: t("dmca_opt_reject_defective_id", "Reject — § 512(c)(3) Fake / Defective Identity"),
                      },
                      {
                        id: "REJECT_NON_COPYRIGHT",
                        label: t("dmca_opt_reject_non_copyright", "Reject — § 102(b) Idea / Mechanics / Non-Copyrightable"),
                      },
                      {
                        id: "REJECT_OTHER",
                        label: t("dmca_opt_reject_other", "Reject — Other Statutory Deficiency"),
                      },
                    ]}
                  />
                </div>

                <ComplianceQuickTemplatePicker
                  templates={
                    notice.notice_type === "take_it_down_ncii"
                      ? getTakeItDownTriageTemplates(t)
                      : getDmcaTriageTemplates(t)
                  }
                  currentValue={resolutionNotes}
                  onSelect={setResolutionNotes}
                />

                <UniversalTextArea
                  label={`${t("dmca_resolution_notes_label", "Triage Resolution / Audit Notes")} *`}
                  value={resolutionNotes}
                  onChange={setResolutionNotes}
                  className="min-h-[92px] no-text-case"
                  placeholder={t(
                    "dmca_resolution_notes_ph",
                    "Document statutory compliance evaluation, takedown window dates, or deficiency details..."
                  )}
                />

                <ActionButton
                  disabled={isActing || Boolean(missingTriageReason)}
                  onClick={handleApplyDecision}
                  variant={
                    decision === "VALIDATE_TAKEDOWN" ||
                    decision === "ESCALATE_REPORT_ACT_TIER7"
                      ? "danger"
                      : "primary"
                  }
                  className="w-full"
                  icon={isActing ? t("icon_sync", "sync") : t("icon_check_circle", "check_circle")}
                  label={
                    isActing
                      ? t("ui_btn_processing", "Processing...")
                      : t("dmca_apply_decision_btn", "Apply Triage Decision")
                  }
                  tooltip={missingTriageReason || undefined}
                />
              </UniversalGroup>
            )}
          </div>
        )}
      </SidePanel>

      <SpokeTargetDossierSidePanel
        isOpen={Boolean(dossierTarget)}
        onClose={() => setDossierTarget(null)}
        item={dossierTarget?.item || null}
        spokeGame={dossierTarget?.spokeGame || null}
        preResolved={dossierTarget?.preResolved}
        backdropZ="z-[50200]"
        panelZ="z-[50201]"
      />
    </>
  );
}

interface DmcaOversightQueueSectionProps {
  searchQuery?: string;
  filterGameId?: string;
  scopeFilter?: string;
  noticeTypeFilter?: DmcaNoticeTypeFilter;
  includeReportActSection?: boolean;
  activityFilter?: "all" | "active" | "settled";
  isKeepersView?: boolean;
  onCountChange?: (activeCount: number) => void;
  onAvailableSpokesChange?: (spokes: Array<{ id: string; name: string }>) => void;
  onTriageCompleted?: () => void;
}

export default function DmcaOversightQueueSection({
  searchQuery = "",
  filterGameId,
  scopeFilter = "all",
  noticeTypeFilter = "all",
  includeReportActSection = false,
  activityFilter = "all",
  isKeepersView = false,
  onCountChange,
  onAvailableSpokesChange,
  onTriageCompleted,
}: DmcaOversightQueueSectionProps) {
  const { t } = useLexicon();
  const [notices, setNotices] = useState<any[]>([]);
  const [reportActRecords, setReportActRecords] = useState<
    ReportActPreservationRecord[]
  >([]);
  const [gamesMap, setGamesMap] = useState<Record<string, any>>({});
  const [resolvedTargetsMap, setResolvedTargetsMap] = useState<
    Record<string, ResolvedDmcaTargetEntry>
  >({});
  const [isLoading, setIsLoading] = useState(true);
  const [selectedNotice, setSelectedNotice] = useState<any | null>(null);
  const [selectedPreservation, setSelectedPreservation] =
    useState<ReportActPreservationRecord | null>(null);
  const [allDrawerLane, setAllDrawerLane] = useState<DmcaLaneId | null>(null);

  const loadQueue = async () => {
    setIsLoading(true);
    try {
      const [res, preservations] = await Promise.all([
        fetchDmcaQueueNotices({
          filterGameId,
          isKeepersHub: Boolean(isKeepersView),
        }),
        isKeepersView
          ? fetchKeeperReportActPreservations().catch(() => [])
          : Promise.resolve([] as ReportActPreservationRecord[]),
      ]);
      setNotices(res.notices);
      setReportActRecords(preservations);
      setGamesMap(res.gamesMap);
      setResolvedTargetsMap(res.resolvedTargetsMap);
      const pendingNcmecCount = preservations.filter(
        (p) => p.preservation_status === "PENDING_NCMEC_REPORT"
      ).length;
      onCountChange?.(res.activeCount + pendingNcmecCount);

      if (onAvailableSpokesChange) {
        const spokeMap = new Map<string, string>();
        Object.values(res.gamesMap || {}).forEach((g: any) => {
          if (g?.id) spokeMap.set(String(g.id), String(g.name || g.schema_id || g.id));
        });
        (res.notices || []).forEach((n: any) => {
          const sid = String(n?.target_spoke_id || "").trim();
          if (sid && !spokeMap.has(sid)) {
            spokeMap.set(
              sid,
              String(n?.target_spoke_name || n?.metadata?.target_spoke_name || sid)
            );
          }
        });
        onAvailableSpokesChange(
          Array.from(spokeMap.entries()).map(([id, name]) => ({ id, name }))
        );
      }

      setSelectedNotice((prev: any) =>
        prev ? res.notices.find((n: any) => n.id === prev.id) || null : null
      );
      setSelectedPreservation((prev) =>
        prev ? preservations.find((p) => p.id === prev.id) || null : null
      );
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
  }, [filterGameId]);

  const filteredNotices = useMemo(
    () =>
      filterDmcaNotices(notices, {
        searchQuery,
        scopeFilter: isKeepersView ? scopeFilter : "all",
        noticeTypeFilter,
        resolvedTargetsMap,
        gamesMap,
      }),
    [notices, searchQuery, isKeepersView, scopeFilter, noticeTypeFilter, resolvedTargetsMap, gamesMap]
  );

  const lanes = useMemo(
    () => partitionDmcaNoticesByLane(filteredNotices, t),
    [filteredNotices, t]
  );

  const filteredReportActRecords = useMemo(() => {
    if (!isKeepersView) return [];
    const q = searchQuery.trim().toLowerCase();
    return reportActRecords.filter((rec) => {
      if (scopeFilter === "hub" && rec.target_scope !== "hub") return false;
      if (scopeFilter === "spokes" && rec.target_scope !== "spoke") return false;
      if (
        scopeFilter !== "all" &&
        scopeFilter !== "hub" &&
        scopeFilter !== "spokes" &&
        String(rec.target_spoke_id || "") !== scopeFilter
      ) {
        return false;
      }
      if (activityFilter === "active") {
        if (
          rec.preservation_status === "DISMISSED_FALSE_POSITIVE" ||
          rec.preservation_status === "RETENTION_EXPIRED_PURGED"
        ) {
          return false;
        }
      } else if (activityFilter === "settled") {
        if (
          rec.preservation_status !== "DISMISSED_FALSE_POSITIVE" &&
          rec.preservation_status !== "RETENTION_EXPIRED_PURGED"
        ) {
          return false;
        }
      }
      if (!q) return true;
      const hay = [
        rec.id,
        rec.ncmec_report_id,
        rec.report_category,
        rec.target_spoke_name,
        rec.forensic_summary?.report_narrative,
        ...(rec.forensic_summary?.matched_artifacts || []).map((a) => a.name),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [isKeepersView, reportActRecords, scopeFilter, activityFilter, searchQuery]);

  if (isLoading) {
    return (
      <EmptyState
        icon={t("icon_sync", "sync")}
        title={t("comp_scanning", "Scanning...")}
      />
    );
  }

  const overdueCount = filteredNotices.filter(
    (n) => Boolean(n?.is_sla_overdue) || getNoticeActiveTimerInfo(n, t).isDangerWindow
  ).length;
  const showActiveLanes = activityFilter === "all" || activityFilter === "active";
  const showSettledLane = activityFilter === "all" || activityFilter === "settled";

  return (
    <>
      <div className="flex flex-col gap-10 w-full">
        {isKeepersView && includeReportActSection && filteredReportActRecords.length > 0 && (
          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_gpp_bad", "gpp_bad")}
              iconColorClass="text-[var(--danger)]"
              title={t(
                "report_act_vault_section_title",
                "Federal REPORT Act & NCMEC 1-Year Preservation Vault"
              )}
              subtitle={t(
                "report_act_vault_t7_section_sub",
                "Tier 7 Lockdown • 18 U.S.C. § 2258A(h) Encrypted Forensic & Commingled Records • Zero Tip-Off"
              )}
            />
            <div className="sa-card-grid w-full">
              {filteredReportActRecords.map((rec) => (
                <ReportActPreservationCard
                  key={rec.id}
                  record={rec}
                  gamesMap={gamesMap}
                  onSelect={setSelectedPreservation}
                />
              ))}
            </div>
          </div>
        )}

        {showActiveLanes && (
          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_warning", "warning")}
              iconColorClass={
                overdueCount > 0
                  ? "text-[var(--danger)]"
                  : lanes.urgent.length > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
              }
              title={t("dmca_lead_urgent_title", "Urgent & New Notices")}
              subtitle={t(
                "dmca_lead_urgent_callout",
                "Overdue & Soonest Expiring Timers Ranked First"
              )}
              onJump={() => setAllDrawerLane("urgent")}
              jumpTooltip={`${t("dmca_open_all_urgent", "View All Urgent")} (${lanes.urgent.length})`}
            />
            <div className="sa-card-grid w-full">
              <DmcaLaneLeadCard
                lane="urgent"
                count={lanes.urgent.length}
                overdueCount={overdueCount}
                noticeTypeFilter={noticeTypeFilter}
                onClick={() => setAllDrawerLane("urgent")}
              />
              {lanes.urgent.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={notice.id}
                  notice={notice}
                  resolvedTargetsMap={resolvedTargetsMap}
                  gamesMap={gamesMap}
                  showScopeChip={isKeepersView}
                  onSelect={setSelectedNotice}
                />
              ))}
            </div>
          </div>
        )}

        {showActiveLanes && (
          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_hourglass_top", "hourglass_top")}
              iconColorClass={
                lanes.pending.length > 0 ? "text-[var(--warning)]" : "text-[var(--accent)]"
              }
              title={
                noticeTypeFilter === "take_it_down_only"
                  ? t("take_it_down_lead_pending_title", "Paused Authority & Guardian Checks")
                  : t("dmca_lead_pending_title", "Pending & Counter Windows")
              }
              subtitle={
                noticeTypeFilter === "take_it_down_only"
                  ? t(
                      "take_it_down_lead_pending_callout",
                      "Victim Identity Sealed • Non-Counter-Noticeable"
                    )
                  : t(
                      "dmca_lead_pending_callout",
                      "10–14 Business Day Window & Paused Holds"
                    )
              }
              onJump={() => setAllDrawerLane("pending")}
              jumpTooltip={`${t("dmca_open_all_pending", "View All Pending")} (${lanes.pending.length})`}
            />
            <div className="sa-card-grid w-full">
              <DmcaLaneLeadCard
                lane="pending"
                count={lanes.pending.length}
                noticeTypeFilter={noticeTypeFilter}
                onClick={() => setAllDrawerLane("pending")}
              />
              {lanes.pending.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={notice.id}
                  notice={notice}
                  resolvedTargetsMap={resolvedTargetsMap}
                  gamesMap={gamesMap}
                  showScopeChip={isKeepersView}
                  onSelect={setSelectedNotice}
                />
              ))}
            </div>
          </div>
        )}

        {showSettledLane && (
          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_task_alt", "task_alt")}
              iconColorClass="text-[var(--success)]"
              title={t("dmca_lead_settled_title", "Settled & Archived Notices")}
              subtitle={t(
                "dmca_lead_settled_callout",
                "Restored Material & Rejected Deficient Notices"
              )}
              onJump={() => setAllDrawerLane("settled")}
              jumpTooltip={`${t("dmca_open_all_settled", "View Settled Archive")} (${lanes.settled.length})`}
            />
            <div className="sa-card-grid w-full">
              <DmcaLaneLeadCard
                lane="settled"
                count={lanes.settled.length}
                noticeTypeFilter={noticeTypeFilter}
                onClick={() => setAllDrawerLane("settled")}
              />
              {lanes.settled.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={notice.id}
                  notice={notice}
                  resolvedTargetsMap={resolvedTargetsMap}
                  gamesMap={gamesMap}
                  showScopeChip={isKeepersView}
                  onSelect={setSelectedNotice}
                />
              ))}
            </div>
          </div>
        )}

        {isKeepersView && noticeTypeFilter === "dmca_only" && <StatutoryVaultKeyCustodyCard />}
      </div>

      <DmcaAllNoticesSidePanel
        isOpen={Boolean(allDrawerLane)}
        onClose={() => setAllDrawerLane(null)}
        initialLane={allDrawerLane || "urgent"}
        notices={notices}
        noticeTypeFilter={noticeTypeFilter}
        resolvedTargetsMap={resolvedTargetsMap}
        gamesMap={gamesMap}
        isKeepersView={isKeepersView}
        initialScopeFilter={isKeepersView ? scopeFilter : "all"}
        onSelectNotice={setSelectedNotice}
        onRefresh={loadQueue}
      />

      <DmcaNoticeReviewSidePanel
        notice={selectedNotice}
        isOpen={Boolean(selectedNotice)}
        onClose={() => setSelectedNotice(null)}
        resolvedTargetsMap={resolvedTargetsMap}
        gamesMap={gamesMap}
        isKeepersView={isKeepersView}
        onRefresh={loadQueue}
        onTriageCompleted={onTriageCompleted}
      />

      {isKeepersView && (
        <ReportActPreservationSidePanel
          record={selectedPreservation}
          isOpen={Boolean(selectedPreservation)}
          onClose={() => setSelectedPreservation(null)}
          gamesMap={gamesMap}
          onRefresh={loadQueue}
        />
      )}
    </>
  );
}
