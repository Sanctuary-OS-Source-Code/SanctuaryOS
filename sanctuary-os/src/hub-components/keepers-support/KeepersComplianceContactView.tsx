import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { supabaseAuth } from "../../supabase";
import {
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
} from "../../shared";
import { UniversalSearch } from "../../components/universal/UniversalLayout";
import {
  ElevatedHubLayout,
  formatOverviewTabMeta,
} from "../../components/layouts/ElevatedHubLayout";
import {
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenQuickLink,
  CommandScreenSectionHeading,
  CommandScreenSidebar,
} from "../SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import KeeperSupportSettings from "../KeeperSupportSettings";
import DmcaOversightQueueSection, {
  DmcaAllNoticesSidePanel,
  DmcaLaneLeadCard,
  DmcaNoticeCard,
  DmcaNoticeReviewSidePanel,
  fetchDmcaQueueNotices,
} from "../compliance/DmcaOversightQueueSection";
import {
  type DmcaLaneId,
  type DmcaNoticeTypeFilter,
  filterDmcaNotices,
  getNoticeActiveTimerInfo,
  isSpokeTargetDmcaNotice,
  partitionDmcaNoticesByLane,
  type ResolvedDmcaTargetEntry,
} from "../compliance/dmcaQueueHelpers";
import {
  fetchKeeperReportActPreservations,
  ReportActPreservationCard,
  ReportActPreservationSidePanel,
  type ReportActPreservationRecord,
} from "../compliance/ReportActPreservationSidePanel";
import {
  fetchSpokeComplianceInfractions,
  updateKeeperSpokeInfraction,
  type SpokeComplianceInfraction,
  type SpokeInfractionSeverity,
} from "../../utils/spokeInfractionsClient";
import {
  SpokeInfractionCard,
  SpokeInfractionDossierSidePanel,
} from "../../side-panels/SpokeInfractionDossierSidePanel";
import { KeeperSpokeInfractionsSidePanel } from "../../side-panels/KeeperSpokeInfractionsSidePanel";
import { invalidateHubCommandCache } from "../../utils/hubCommandCache";
import type { FiveTabId } from "./useKeepersTicketsDomain";

export type KeepersComplianceTabId =
  | "overview"
  | "report_act"
  | "take_it_down"
  | "dmca"
  | "infractions";

type ReportActFilterStatus = "all" | "pending_ncmec" | "active_hold" | "settled";
type InfractionStatusFilter = "active" | "resolved" | "all";
type InfractionSeverityFilter = "all" | SpokeInfractionSeverity;

function mapInitialComplianceTab(
  raw?: KeepersComplianceTabId | FiveTabId | "contact_email" | "settings"
): KeepersComplianceTabId {
  if (!raw) return "overview";
  if (
    raw === "report_act" ||
    raw === "take_it_down" ||
    raw === "dmca" ||
    raw === "infractions" ||
    raw === "overview"
  ) {
    return raw;
  }
  return "overview";
}

export default function KeepersComplianceContactView({
  initialTab,
}: {
  userRole?: string;
  masonProfileId?: string;
  onEditMetadata?: (hash: string) => void;
  initialTab?: KeepersComplianceTabId | FiveTabId | "contact_email" | "settings";
} = {}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const setKeepersActiveTab = useStore((s) => s.setKeepersActiveTab);

  const [activeTab, setActiveTab] = useState<KeepersComplianceTabId>(() =>
    mapInitialComplianceTab(initialTab)
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<string>("all");
  const [legalActivityFilter, setLegalActivityFilter] = useState<
    "all" | "active" | "settled"
  >("all");
  const [reportActStatusFilter, setReportActStatusFilter] =
    useState<ReportActFilterStatus>("all");
  const [infractionStatusFilter, setInfractionStatusFilter] =
    useState<InfractionStatusFilter>("all");
  const [infractionSeverityFilter, setInfractionSeverityFilter] =
    useState<InfractionSeverityFilter>("all");

  // Legal & Compliance Settings SidePanel state
  const [isLegalSettingsOpen, setIsLegalSettingsOpen] = useState(
    initialTab === "settings"
  );
  const [legalSettingsSearch, setLegalSettingsSearch] = useState("");
  const [legalSettingsStatusFilter, setLegalSettingsStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const [legalSettingsCount, setLegalSettingsCount] = useState(0);
  const openLegalCatRef = useRef<(() => void) | null>(null);

  const [dmcaNotices, setDmcaNotices] = useState<any[]>([]);
  const [reportActRecords, setReportActRecords] = useState<
    ReportActPreservationRecord[]
  >([]);
  const [spokeInfractions, setSpokeInfractions] = useState<
    SpokeComplianceInfraction[]
  >([]);
  const [spokesDirectory, setSpokesDirectory] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [dmcaGamesMap, setDmcaGamesMap] = useState<Record<string, any>>({});
  const [dmcaResolvedTargetsMap, setDmcaResolvedTargetsMap] = useState<
    Record<string, ResolvedDmcaTargetEntry>
  >({});
  const [dmcaLoading, setDmcaLoading] = useState(true);

  const [selectedNotice, setSelectedNotice] = useState<any | null>(null);
  const [selectedPreservation, setSelectedPreservation] =
    useState<ReportActPreservationRecord | null>(null);
  const [selectedInfraction, setSelectedInfraction] =
    useState<SpokeComplianceInfraction | null>(null);
  const [resolvingInfractionId, setResolvingInfractionId] = useState<
    string | null
  >(null);
  const [infractionsDrawerState, setInfractionsDrawerState] = useState<{
    open: boolean;
    view: "active" | "resolved" | "record";
    severity: SpokeInfractionSeverity;
    severityFilter: "all" | SpokeInfractionSeverity;
  }>({
    open: false,
    view: "record",
    severity: "warning",
    severityFilter: "all",
  });
  const [allDrawerState, setAllDrawerState] = useState<{
    lane: DmcaLaneId;
    typeFilter: DmcaNoticeTypeFilter;
  } | null>(null);

  const loadComplianceQueues = useCallback(async () => {
    setDmcaLoading(true);
    try {
      const [res, preservations, infRes, gamesRes] = await Promise.all([
        fetchDmcaQueueNotices({ isKeepersHub: true }),
        fetchKeeperReportActPreservations().catch(
          () => [] as ReportActPreservationRecord[]
        ),
        fetchSpokeComplianceInfractions({ isKeepersHub: true }).catch(() => ({
          infractions: [] as SpokeComplianceInfraction[],
          openCountsBySpoke: {},
          strikeCountsBySpoke: {},
        })),
        supabaseAuth
          .from("sanctuary_games")
          .select("id, name, schema_id")
          .order("name", { ascending: true })
          .then(({ data }) => data || [], () => []),
      ]);
      setDmcaNotices(res.notices);
      setReportActRecords(preservations);
      setSpokeInfractions(infRes.infractions);
      setDmcaGamesMap(res.gamesMap);
      setDmcaResolvedTargetsMap(res.resolvedTargetsMap);
      setSpokesDirectory(
        (gamesRes as any[])
          .filter((g) => g?.id)
          .map((g) => ({
            id: String(g.id),
            name: String(g.name || g.schema_id || g.id),
          }))
      );
      setSelectedNotice((prev: any) =>
        prev ? res.notices.find((n: any) => n.id === prev.id) || null : null
      );
      setSelectedPreservation((prev) =>
        prev ? preservations.find((p) => p.id === prev.id) || null : null
      );
      setSelectedInfraction((prev) =>
        prev
          ? infRes.infractions.find((inf) => inf.id === prev.id) || null
          : null
      );
    } catch {
      // Errors surface in console/status via helpers
    } finally {
      setDmcaLoading(false);
    }
  }, []);

  useEffect(() => {
    loadComplianceQueues();
    const onUpdated = () => {
      loadComplianceQueues();
    };
    window.addEventListener("sanctuary-compliance-updated", onUpdated);
    return () =>
      window.removeEventListener("sanctuary-compliance-updated", onUpdated);
  }, [loadComplianceQueues]);

  const availableSpokesList = useMemo(() => {
    const map = new Map<string, string>();
    spokesDirectory.forEach((s) => map.set(s.id, s.name));
    Object.values(dmcaGamesMap || {}).forEach((g: any) => {
      if (g?.id) map.set(String(g.id), String(g.name || g.schema_id || g.id));
    });
    spokeInfractions.forEach((inf) => {
      if (inf.spoke_id && !map.has(String(inf.spoke_id))) {
        map.set(String(inf.spoke_id), String(inf.spoke_name || inf.spoke_id));
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [dmcaGamesMap, spokeInfractions, spokesDirectory]);

  const scopeOptions = useMemo(() => {
    const map = new Map<string, string>();
    availableSpokesList.forEach((s) => map.set(s.id, s.name));
    (dmcaNotices || []).forEach((n: any) => {
      const sid = String(n?.target_spoke_id || "").trim();
      if (sid && !map.has(sid)) {
        map.set(
          sid,
          String(n?.target_spoke_name || n?.metadata?.target_spoke_name || sid)
        );
      }
    });
    (reportActRecords || []).forEach((r) => {
      const sid = String(r?.target_spoke_id || "").trim();
      if (sid && !map.has(sid)) {
        map.set(sid, String(r?.target_spoke_name || sid));
      }
    });
    return [
      { id: "all", label: t("audit_scope_all", "All (Core + Spokes)") },
      { id: "hub", label: t("dmca_scope_hub_only", "Keepers Core (Hub Only)") },
      { id: "spokes", label: t("audit_scope_spokes", "Partner Spokes") },
      ...Array.from(map.entries()).map(([id, label]) => ({ id, label })),
    ];
  }, [availableSpokesList, dmcaNotices, reportActRecords, t]);

  const spokeOnlyOptions = useMemo(
    () => [
      { id: "all", label: t("audit_scope_spokes", "Partner Spokes") },
      ...availableSpokesList.map((s) => ({ id: s.id, label: s.name })),
    ],
    [availableSpokesList, t]
  );

  const takeItDownNotices = useMemo(
    () =>
      filterDmcaNotices(dmcaNotices, {
        searchQuery,
        scopeFilter,
        noticeTypeFilter: "take_it_down_only",
        resolvedTargetsMap: dmcaResolvedTargetsMap,
        gamesMap: dmcaGamesMap,
      }),
    [dmcaGamesMap, dmcaNotices, dmcaResolvedTargetsMap, scopeFilter, searchQuery]
  );

  const dmcaOnlyNotices = useMemo(
    () =>
      filterDmcaNotices(dmcaNotices, {
        searchQuery,
        scopeFilter,
        noticeTypeFilter: "dmca_only",
        resolvedTargetsMap: dmcaResolvedTargetsMap,
        gamesMap: dmcaGamesMap,
      }),
    [dmcaGamesMap, dmcaNotices, dmcaResolvedTargetsMap, scopeFilter, searchQuery]
  );

  const takeItDownLanes = useMemo(
    () => partitionDmcaNoticesByLane(takeItDownNotices, t),
    [takeItDownNotices, t]
  );

  const dmcaOnlyLanes = useMemo(
    () => partitionDmcaNoticesByLane(dmcaOnlyNotices, t),
    [dmcaOnlyNotices, t]
  );

  const dangerTakeItDownNotices = useMemo(
    () =>
      takeItDownLanes.active.filter(
        (n) =>
          Boolean(n?.is_sla_overdue) || getNoticeActiveTimerInfo(n, t).isDangerWindow
      ),
    [takeItDownLanes.active, t]
  );

  const overdueDmcaOnlyNotices = useMemo(
    () =>
      dmcaOnlyLanes.active.filter(
        (n) => Boolean(n?.is_sla_overdue) || getNoticeActiveTimerInfo(n, t).isOverdue
      ),
    [dmcaOnlyLanes.active, t]
  );

  const openHubDmcaNotices = useMemo(
    () => dmcaOnlyLanes.active.filter((n) => !isSpokeTargetDmcaNotice(n)),
    [dmcaOnlyLanes.active]
  );

  const filteredReportActRecords = useMemo(() => {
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
      if (reportActStatusFilter === "pending_ncmec") {
        if (rec.preservation_status !== "PENDING_NCMEC_REPORT") return false;
      } else if (reportActStatusFilter === "active_hold") {
        if (
          rec.preservation_status !== "NCMEC_REPORTED_PRESERVING" &&
          rec.preservation_status !== "LAW_ENFORCEMENT_HOLD"
        ) {
          return false;
        }
      } else if (reportActStatusFilter === "settled") {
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
  }, [reportActRecords, reportActStatusFilter, scopeFilter, searchQuery]);

  const pendingNcmecRecords = useMemo(
    () =>
      reportActRecords.filter(
        (r) => r.preservation_status === "PENDING_NCMEC_REPORT"
      ),
    [reportActRecords]
  );

  const activeReportActCount = useMemo(
    () =>
      reportActRecords.filter(
        (r) =>
          r.preservation_status !== "DISMISSED_FALSE_POSITIVE" &&
          r.preservation_status !== "RETENTION_EXPIRED_PURGED"
      ).length,
    [reportActRecords]
  );

  const openInfractions = useMemo(
    () => spokeInfractions.filter((inf) => inf.status !== "resolved"),
    [spokeInfractions]
  );

  const openStrikeInfractions = useMemo(
    () =>
      openInfractions.filter(
        (inf) => inf.severity === "strike" || inf.severity === "critical"
      ),
    [openInfractions]
  );

  const filteredInfractions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return spokeInfractions.filter((inf) => {
      if (scopeFilter === "hub") return false;
      if (
        scopeFilter !== "all" &&
        scopeFilter !== "spokes" &&
        String(inf.spoke_id || "") !== scopeFilter
      ) {
        return false;
      }
      if (infractionStatusFilter === "active" && inf.status === "resolved") {
        return false;
      }
      if (infractionStatusFilter === "resolved" && inf.status !== "resolved") {
        return false;
      }
      if (
        infractionSeverityFilter !== "all" &&
        inf.severity !== infractionSeverityFilter
      ) {
        return false;
      }
      if (!q) return true;
      const hay = [
        inf.title,
        inf.reason,
        inf.spoke_name,
        inf.infraction_type,
        inf.acknowledgment_note,
        inf.resolution_notes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    infractionSeverityFilter,
    infractionStatusFilter,
    scopeFilter,
    searchQuery,
    spokeInfractions,
  ]);

  const warningInfractions = useMemo(
    () => filteredInfractions.filter((inf) => inf.severity === "warning"),
    [filteredInfractions]
  );
  const strikeInfractions = useMemo(
    () => filteredInfractions.filter((inf) => inf.severity === "strike"),
    [filteredInfractions]
  );
  const criticalInfractions = useMemo(
    () => filteredInfractions.filter((inf) => inf.severity === "critical"),
    [filteredInfractions]
  );

  const openWarningsCount = useMemo(
    () =>
      warningInfractions.filter((inf) => inf.status !== "resolved").length,
    [warningInfractions]
  );
  const openStrikesCount = useMemo(
    () =>
      strikeInfractions.filter((inf) => inf.status !== "resolved").length,
    [strikeInfractions]
  );
  const openCriticalCount = useMemo(
    () =>
      criticalInfractions.filter((inf) => inf.status !== "resolved").length,
    [criticalInfractions]
  );

  const handleKeeperResolveInfraction = useCallback(
    async (
      inf: SpokeComplianceInfraction,
      resolutionNote: string,
      nextStatus: "resolved" | "open"
    ) => {
      setResolvingInfractionId(inf.id);
      try {
        await updateKeeperSpokeInfraction({
          infraction_id: inf.id,
          status: nextStatus,
          resolution_notes:
            nextStatus === "resolved"
              ? (resolutionNote || "").trim() ||
                t(
                  "infraction_resolved_default_note",
                  "Compliance issue verified resolved by Keepers Core."
                )
              : (resolutionNote || "").trim(),
        });
        pushStatus(
          nextStatus === "resolved"
            ? t("infraction_status_resolved_toast", "Spoke infraction marked resolved.")
            : t("infraction_status_reopened_toast", "Spoke infraction reopened."),
          "success"
        );
        invalidateHubCommandCache();
        await loadComplianceQueues();
      } catch (err: any) {
        pushStatus(
          err?.message ||
            t("infraction_update_err", "Failed to update infraction status"),
          "error"
        );
      } finally {
        setResolvingInfractionId(null);
      }
    },
    [loadComplianceQueues, pushStatus, t]
  );

  const hasComplianceDanger =
    pendingNcmecRecords.length > 0 ||
    dangerTakeItDownNotices.length > 0 ||
    overdueDmcaOnlyNotices.length > 0 ||
    openStrikeInfractions.length > 0;

  const overviewIssueCount =
    pendingNcmecRecords.length +
    takeItDownLanes.active.length +
    overdueDmcaOnlyNotices.length +
    openHubDmcaNotices.length +
    openInfractions.length;

  const overviewTotalCount =
    activeReportActCount +
    takeItDownLanes.active.length +
    dmcaOnlyLanes.active.length +
    openInfractions.length;

  const overviewMeta = formatOverviewTabMeta({
    issueCount: overviewIssueCount,
    fallbackNumber: overviewTotalCount,
    hasDanger: hasComplianceDanger,
    t,
  });

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...overviewMeta,
    },
    {
      id: "report_act",
      label: t("report_act_tab_short", "Report Act"),
      icon: t("icon_gpp_bad", "gpp_bad"),
      number: activeReportActCount.toString(),
      colorClass:
        pendingNcmecRecords.length > 0
          ? "text-[var(--danger)]"
          : activeReportActCount > 0
            ? "text-[var(--warning)]"
            : "text-[var(--subtext)]",
    },
    {
      id: "take_it_down",
      label: t("take_it_down_tab_short", "Take It Down"),
      icon: t("icon_policy", "policy"),
      number: takeItDownLanes.active.length.toString(),
      colorClass:
        dangerTakeItDownNotices.length > 0
          ? "text-[var(--danger)]"
          : takeItDownLanes.active.length > 0
            ? "text-[var(--warning)]"
            : "text-[var(--success)]",
    },
    {
      id: "dmca",
      label: t("dmca_short_tab", "DMCA"),
      icon: t("icon_copyright", "copyright"),
      number: dmcaOnlyLanes.active.length.toString(),
      colorClass:
        overdueDmcaOnlyNotices.length > 0
          ? "text-[var(--danger)]"
          : dmcaOnlyLanes.active.length > 0
            ? "text-[var(--warning)]"
            : "text-[var(--success)]",
    },
    {
      id: "infractions",
      label: t("spoke_infractions_tab_short", "Infractions"),
      icon: t("icon_gavel", "gavel"),
      number: openInfractions.length.toString(),
      colorClass:
        openStrikeInfractions.length > 0
          ? "text-[var(--danger)]"
          : openInfractions.length > 0
            ? "text-[var(--warning)]"
            : "text-[var(--success)]",
    },
  ];

  const openInfractionDrawer = (options: {
    view: "active" | "resolved" | "record";
    severity?: SpokeInfractionSeverity;
    severityFilter?: "all" | SpokeInfractionSeverity;
  }) => {
    setInfractionsDrawerState({
      open: true,
      view: options.view,
      severity: options.severity || "warning",
      severityFilter: options.severityFilter || "all",
    });
  };

  const renderOverview = () => {
    const attentionDmcaList: any[] = [];
    const seenNotices = new Set<string>();
    for (const n of [
      ...takeItDownLanes.active,
      ...overdueDmcaOnlyNotices,
      ...openHubDmcaNotices,
    ]) {
      if (n?.id && !seenNotices.has(n.id)) {
        seenNotices.add(n.id);
        attentionDmcaList.push(n);
      }
    }

    const hasAnyAttention =
      pendingNcmecRecords.length > 0 ||
      attentionDmcaList.length > 0 ||
      openInfractions.length > 0;

    return (
      <CommandScreenBody>
        <CommandScreenMain>
          {hasAnyAttention && (
            <section className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                icon={t("icon_notification_important", "notification_important")}
                iconColorClass={
                  hasComplianceDanger ? "text-[var(--danger)]" : "text-[var(--warning)]"
                }
                title={t("spoke_overview_needs_attention", "Needs Attention")}
                subtitle={t(
                  "keepers_legal_attention_sub",
                  "Pending NCMEC CyberTipline capsules, 48-hour TAKE IT DOWN notices, overdue Spoke DMCA SLAs, and open Spoke infractions"
                )}
              />
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
                {pendingNcmecRecords.slice(0, 2).map((rec) => (
                  <ReportActPreservationCard
                    key={`attn-ra-${rec.id}`}
                    record={rec}
                    gamesMap={dmcaGamesMap}
                    onSelect={setSelectedPreservation}
                  />
                ))}
                {attentionDmcaList.slice(0, 3).map((notice) => (
                  <DmcaNoticeCard
                    key={`attn-notice-${notice.id}`}
                    notice={notice}
                    resolvedTargetsMap={dmcaResolvedTargetsMap}
                    gamesMap={dmcaGamesMap}
                    showScopeChip={true}
                    onSelect={setSelectedNotice}
                  />
                ))}
                {openInfractions.slice(0, 2).map((inf) => (
                  <SpokeInfractionCard
                    key={`attn-inf-${inf.id}`}
                    infraction={inf}
                    showSpokeBadge={true}
                    onSelect={setSelectedInfraction}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Domain Row 1: Federal REPORT Act 1-Year Preservation Vault (Tier 7) */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_gpp_bad", "gpp_bad")}
              iconColorClass={
                pendingNcmecRecords.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--accent)]"
              }
              title={t(
                "report_act_vault_section_title",
                "Federal REPORT Act & NCMEC 1-Year Preservation Vault"
              )}
              subtitle={t(
                "report_act_vault_t7_section_sub",
                "Tier 7 Lockdown • 18 U.S.C. § 2258A(h) Encrypted Forensic & Commingled Records • Zero Tip-Off"
              )}
              onJump={() => setActiveTab("report_act")}
              jumpTooltip={t("report_act_tab_short", "Report Act")}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t("icon_shield_lock", "shield_lock")}
                accentVar={
                  pendingNcmecRecords.length > 0 ? "var(--danger)" : "var(--accent)"
                }
                iconColorClass={
                  pendingNcmecRecords.length > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--accent)]"
                }
                badgeIcon={t("icon_lock_clock", "lock_clock")}
                badgeLabel={
                  pendingNcmecRecords.length > 0
                    ? `${pendingNcmecRecords.length} ${t("report_act_status_pending_ncmec", "Pending NCMEC Report")}`
                    : `${activeReportActCount} ${t("status_active", "Active")}`
                }
                overline="18 U.S.C. §§ 2258A–2258C • Tier 7"
                title={t("report_act_keepers_lead_title", "1-Year Encrypted Forensic Vault")}
                description={t(
                  "report_act_keepers_lead_desc",
                  "Export unsealed JSON evidence packets for NCMEC CyberTipline ESP submission, anchor 1-year statutory preservation holds, and enforce global suspect lockouts."
                )}
                actionLabel={t("report_act_open_vault_btn", "Open REPORT Act Vault")}
                actionIcon={t("icon_arrow_forward", "arrow_forward")}
                actionVariant={pendingNcmecRecords.length > 0 ? "danger" : "glass"}
                onAction={() => setActiveTab("report_act")}
                onClick={() => setActiveTab("report_act")}
              />
              {reportActRecords.slice(0, 2).map((rec) => (
                <ReportActPreservationCard
                  key={`ra-row-${rec.id}`}
                  record={rec}
                  gamesMap={dmcaGamesMap}
                  onSelect={setSelectedPreservation}
                />
              ))}
            </div>
          </section>

          {/* Domain Row 2: Federal TAKE IT DOWN Act 48h Watch (Tier 6) */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_policy", "policy")}
              iconColorClass={
                dangerTakeItDownNotices.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--warning)]"
              }
              title={t("take_it_down_section_title", "Take It Down Act • 48h FTC Watch")}
              subtitle={t(
                "take_it_down_keepers_section_sub",
                "47 U.S.C. § 223a • Network-Wide 48h NCII / AI Deepfake Watch & Hour-36 Auto-Hash-Purge"
              )}
              onJump={() => setActiveTab("take_it_down")}
              jumpTooltip={t("take_it_down_tab_short", "Take It Down")}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t("icon_policy", "policy")}
                accentVar={
                  dangerTakeItDownNotices.length > 0 ? "var(--danger)" : "var(--warning)"
                }
                iconColorClass={
                  dangerTakeItDownNotices.length > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--warning)]"
                }
                badgeIcon={t("icon_alarm", "alarm")}
                badgeLabel={
                  dangerTakeItDownNotices.length > 0
                    ? `${dangerTakeItDownNotices.length} ${t("take_it_down_status_final_12h", "Final 12h / Overdue")}`
                    : `${takeItDownLanes.active.length} ${t("status_active", "Active")}`
                }
                overline={t("take_it_down_overline_t6", "47 U.S.C. § 223a • Tier 6")}
                title={t("take_it_down_keepers_lead_title", "48-Hour FTC Safeguard & Hour-36 Watchdog")}
                description={t(
                  "take_it_down_keepers_lead_desc",
                  "Monitors Partner Spoke 48-hour removal timers (~$53,088 FTC breach exposure) and automatically scrubs identical SHA-256 hashes across untouched Spokes at Hour 36."
                )}
                actionLabel={t("take_it_down_open_tab_btn", "Open Take It Down Queue")}
                actionIcon={t("icon_arrow_forward", "arrow_forward")}
                actionVariant={dangerTakeItDownNotices.length > 0 ? "danger" : "glass"}
                onAction={() => setActiveTab("take_it_down")}
                onClick={() => setActiveTab("take_it_down")}
              />
              {takeItDownLanes.active.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={`tid-k-row-${notice.id}`}
                  notice={notice}
                  resolvedTargetsMap={dmcaResolvedTargetsMap}
                  gamesMap={dmcaGamesMap}
                  showScopeChip={true}
                  onSelect={setSelectedNotice}
                />
              ))}
            </div>
          </section>

          {/* Domain Row 3: DMCA Safe Harbor Relay (Tier 5) */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_copyright", "copyright")}
              iconColorClass={
                overdueDmcaOnlyNotices.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--warning)]"
              }
              title={t("dmca_section_title", "DMCA Safe Harbor & Counter Windows")}
              subtitle={t(
                "keepers_dmca_view_copy_note",
                "Keepers Core notices & read-only Partner Spoke 48-hour SLA relay copies"
              )}
              onJump={() => setActiveTab("dmca")}
              jumpTooltip={t("dmca_short_tab", "DMCA")}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <DmcaLaneLeadCard
                lane="urgent"
                count={dmcaOnlyLanes.urgent.length}
                overdueCount={overdueDmcaOnlyNotices.length}
                noticeTypeFilter="dmca_only"
                onClick={() =>
                  setAllDrawerState({ lane: "urgent", typeFilter: "dmca_only" })
                }
              />
              {dmcaOnlyLanes.active.slice(0, 2).map((notice) => (
                <DmcaNoticeCard
                  key={`dmca-k-row-${notice.id}`}
                  notice={notice}
                  resolvedTargetsMap={dmcaResolvedTargetsMap}
                  gamesMap={dmcaGamesMap}
                  showScopeChip={true}
                  onSelect={setSelectedNotice}
                />
              ))}
            </div>
          </section>

          {/* Domain Row 4: Cross-Spoke Infractions & Warnings Ledger */}
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_gavel", "gavel")}
              iconColorClass={
                openStrikeInfractions.length > 0
                  ? "text-[var(--danger)]"
                  : openInfractions.length > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
              }
              title={t(
                "spoke_infractions_section_title",
                "Spoke Infractions & Warnings"
              )}
              subtitle={t(
                "spoke_infractions_keepers_section_sub",
                "Network-wide Partner Spoke SLA infractions, warnings, and covenant strikes without diving into individual Spoke controls"
              )}
              onJump={() => setActiveTab("infractions")}
              jumpTooltip={t("spoke_infractions_tab_short", "Infractions")}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={openInfractions.length > 0}
                tintedBorder={true}
                icon={t("icon_gavel", "gavel")}
                accentVar={
                  openStrikeInfractions.length > 0
                    ? "var(--danger)"
                    : openInfractions.length > 0
                      ? "var(--warning)"
                      : "var(--success)"
                }
                iconColorClass={
                  openStrikeInfractions.length > 0
                    ? "text-[var(--danger)]"
                    : openInfractions.length > 0
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                }
                badgeIcon={
                  openInfractions.length > 0
                    ? t("icon_report", "report")
                    : t("icon_verified_user", "verified_user")
                }
                badgeLabel={
                  openInfractions.length > 0
                    ? `${openInfractions.length} ${t("infraction_status_open", "Open")}`
                    : t("spoke_standing_clean", "Clean Standing")
                }
                overline={t(
                  "spoke_infractions_lead_overline",
                  "Partner Covenant & SLA Standing"
                )}
                title={t(
                  "spoke_infractions_lead_title",
                  "Network Spoke Infractions Ledger"
                )}
                description={t(
                  "spoke_infractions_lead_desc",
                  "Inspect, issue, or resolve compliance warnings and formal SLA strikes across every Partner Spoke from one unified ledger."
                )}
                actionLabel={t(
                  "spoke_infractions_open_tab_btn",
                  "Open Infractions Ledger"
                )}
                actionIcon={t("icon_arrow_forward", "arrow_forward")}
                actionVariant={
                  openStrikeInfractions.length > 0 ? "danger" : "glass"
                }
                onAction={() => setActiveTab("infractions")}
                onClick={() => setActiveTab("infractions")}
              />
              {openInfractions.slice(0, 2).map((inf) => (
                <SpokeInfractionCard
                  key={`inf-row-${inf.id}`}
                  infraction={inf}
                  showSpokeBadge={true}
                  onSelect={setSelectedInfraction}
                />
              ))}
            </div>
          </section>
        </CommandScreenMain>

        <CommandScreenSidebar
          title={t("command_operations", "Command Operations")}
          icon={t("icon_bolt", "bolt")}
        >
          <CommandScreenQuickLink
            icon={t("icon_gpp_bad", "gpp_bad")}
            isAlert={pendingNcmecRecords.length > 0}
            iconColorClass="text-[var(--danger)]"
            title={t("report_act_tab_short", "Report Act")}
            subtitle={`${activeReportActCount} ${t("status_active", "Active")} • 18 U.S.C. § 2258A Vault`}
            onClick={() => setActiveTab("report_act")}
          />
          <CommandScreenQuickLink
            icon={t("icon_policy", "policy")}
            isAlert={dangerTakeItDownNotices.length > 0}
            iconColorClass="text-[var(--warning)]"
            title={t("take_it_down_tab_short", "Take It Down")}
            subtitle={`${takeItDownLanes.active.length} ${t("status_active", "Active")} • 48h § 223a Watch`}
            onClick={() => setActiveTab("take_it_down")}
          />
          <CommandScreenQuickLink
            icon={t("icon_copyright", "copyright")}
            isAlert={overdueDmcaOnlyNotices.length > 0}
            iconColorClass="text-[var(--warning)]"
            title={t("dmca_short_tab", "DMCA")}
            subtitle={`${dmcaOnlyLanes.active.length} ${t("status_active", "Active")} • § 512 Safe Harbor`}
            onClick={() => setActiveTab("dmca")}
          />
          <CommandScreenQuickLink
            icon={t("icon_gavel", "gavel")}
            isAlert={openStrikeInfractions.length > 0}
            iconColorClass={
              openStrikeInfractions.length > 0
                ? "text-[var(--danger)]"
                : "text-[var(--warning)]"
            }
            title={t("spoke_infractions_tab_short", "Infractions")}
            subtitle={`${openInfractions.length} ${t("infraction_status_open", "Open")} • ${openStrikeInfractions.length} ${t("spoke_strikes_stat", "Recorded Strikes")}`}
            onClick={() => setActiveTab("infractions")}
          />
          <CommandScreenQuickLink
            icon={t("icon_settings", "settings")}
            iconColorClass="text-[var(--subtext)]"
            title={t(
              "keepers_legal_settings_panel_title",
              "Legal & Compliance {Settings}"
            )}
            subtitle={t(
              "keepers_legal_settings_panel_sub",
              "Statutory routing & legal intake categories"
            )}
            onClick={() => setIsLegalSettingsOpen(true)}
          />
          <CommandScreenQuickLink
            icon={t("icon_mail", "mail")}
            iconColorClass="text-[var(--accent)]"
            title={t("keepers_tab_email_relay", "Email Relay")}
            subtitle={t(
              "keepers_email_threads_subtitle",
              "Two-way inbound & outbound correspondence via Sanctuary Foundry Relay"
            )}
            onClick={() => setKeepersActiveTab("keepers_email")}
          />
        </CommandScreenSidebar>
      </CommandScreenBody>
    );
  };

  const renderReportActTab = () => {
    if (dmcaLoading && filteredReportActRecords.length === 0) {
      return (
        <EmptyState
          icon={t("icon_sync", "sync")}
          title={t("ui_btn_processing", "Processing...")}
        />
      );
    }

    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 pb-16 w-full">
        <LiquidGlassAlertCard
          isAlertCard={true}
          tintedBorder={true}
          icon={t("icon_shield_lock", "shield_lock")}
          accentVar={
            pendingNcmecRecords.length > 0 ? "var(--danger)" : "var(--accent)"
          }
          iconColorClass={
            pendingNcmecRecords.length > 0
              ? "text-[var(--danger)]"
              : "text-[var(--accent)]"
          }
          badgeIcon={t("icon_lock_clock", "lock_clock")}
          badgeLabel={
            pendingNcmecRecords.length > 0
              ? `${pendingNcmecRecords.length} ${t("report_act_status_pending_ncmec", "Pending NCMEC Report")}`
              : `${activeReportActCount} ${t("status_active", "Active")}`
          }
          overline="18 U.S.C. §§ 2258A–2258C • Tier 7"
          title={t(
            "report_act_keepers_lead_card_title",
            "Tier 7 Encrypted 1-Year Forensic Vault"
          )}
          description={t(
            "report_act_keepers_tab_banner_body",
            "All records below are sealed in Keepers Core AES-256-GCM storage with strict zero uploader tip-off. Export ESP JSON packets for NCMEC CyberTipline submission, record CyberTipline confirmation IDs, manage Law Enforcement preservation holds, or purge expired ciphertext after 1 year."
          )}
          actionLabel={t("refresh", "Refresh")}
          actionIcon={t("icon_sync", "sync")}
          actionVariant={pendingNcmecRecords.length > 0 ? "danger" : "glass"}
          onAction={loadComplianceQueues}
          onClick={loadComplianceQueues}
        />
        {filteredReportActRecords.map((rec) => (
          <ReportActPreservationCard
            key={rec.id}
            record={rec}
            gamesMap={dmcaGamesMap}
            onSelect={setSelectedPreservation}
          />
        ))}
      </div>
    );
  };

  const renderInfractionsTab = () => {
    if (dmcaLoading && spokeInfractions.length === 0) {
      return (
        <EmptyState
          icon={t("icon_sync", "sync")}
          title={t("ui_btn_processing", "Processing...")}
        />
      );
    }

    const showWarnings =
      infractionSeverityFilter === "all" ||
      infractionSeverityFilter === "warning";
    const showStrikes =
      infractionSeverityFilter === "all" ||
      infractionSeverityFilter === "strike";
    const showCritical =
      infractionSeverityFilter === "all" ||
      infractionSeverityFilter === "critical";

    return (
      <div className="flex flex-col gap-10 pb-16 w-full">
        {/* Lane 1: Warnings (Add Card + 5 Most Recent) */}
        {showWarnings && (
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_warning", "warning")}
              iconColorClass={
                openWarningsCount > 0
                  ? "text-[var(--warning)]"
                  : "text-[var(--subtext)]"
              }
              title={t("infraction_lane_warnings_title", "Warnings")}
              subtitle={t(
                "infraction_lane_warnings_sub",
                "Formal compliance & 48h SLA cure advisories • 5 most recent"
              )}
              onJump={() =>
                openInfractionDrawer({
                  view: "active",
                  severity: "warning",
                  severityFilter: "warning",
                })
              }
              jumpTooltip={`${t("infraction_lane_warnings_title", "Warnings")} (${warningInfractions.length})`}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={openWarningsCount > 0}
                tintedBorder={true}
                icon={t("icon_warning", "warning")}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={
                  openWarningsCount > 0
                    ? t("icon_warning", "warning")
                    : t("icon_check_circle", "check_circle")
                }
                badgeLabel={
                  openWarningsCount > 0
                    ? `${openWarningsCount} ${t("infraction_status_open", "Open")}`
                    : `${warningInfractions.length} ${t("infraction_lane_warnings_title", "Warnings")}`
                }
                overline={t(
                  "infraction_lane_warnings_overline",
                  "Advisory Tier • Cure Window"
                )}
                title={t(
                  "infraction_add_warning_card_title",
                  "Record Spoke Warning"
                )}
                description={t(
                  "infraction_add_warning_card_desc",
                  "Issue an official SLA cure notice or Partner Covenant advisory to a Partner Spoke without logging a formal strike."
                )}
                actionLabel={t("infraction_add_warning_btn", "Add Warning")}
                actionIcon={t("icon_add_alert", "add_alert")}
                actionVariant="glass"
                onAction={() =>
                  openInfractionDrawer({
                    view: "record",
                    severity: "warning",
                    severityFilter: "warning",
                  })
                }
                onClick={() =>
                  openInfractionDrawer({
                    view: "record",
                    severity: "warning",
                    severityFilter: "warning",
                  })
                }
              />
              {warningInfractions.slice(0, 5).map((inf) => (
                <SpokeInfractionCard
                  key={inf.id}
                  infraction={inf}
                  showSpokeBadge={true}
                  onSelect={setSelectedInfraction}
                />
              ))}
            </div>
          </section>
        )}

        {/* Lane 2: Strikes (Add Card + 5 Most Recent) */}
        {showStrikes && (
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_gavel", "gavel")}
              iconColorClass={
                openStrikesCount > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--warning)]"
              }
              title={t("infraction_lane_strikes_title", "Strikes")}
              subtitle={t(
                "infraction_lane_strikes_sub",
                "Recorded 48-hour statutory SLA breaches & covenant strikes • 5 most recent"
              )}
              onJump={() =>
                openInfractionDrawer({
                  view: "active",
                  severity: "strike",
                  severityFilter: "strike",
                })
              }
              jumpTooltip={`${t("infraction_lane_strikes_title", "Strikes")} (${strikeInfractions.length})`}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={openStrikesCount > 0}
                tintedBorder={true}
                icon={t("icon_gavel", "gavel")}
                accentVar={
                  openStrikesCount > 0 ? "var(--danger)" : "var(--warning)"
                }
                iconColorClass={
                  openStrikesCount > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--warning)]"
                }
                badgeIcon={
                  openStrikesCount > 0
                    ? t("icon_report", "report")
                    : t("icon_verified_user", "verified_user")
                }
                badgeLabel={
                  openStrikesCount > 0
                    ? `${openStrikesCount} ${t("infraction_status_open", "Open")}`
                    : `${strikeInfractions.length} ${t("infraction_lane_strikes_title", "Strikes")}`
                }
                overline={t(
                  "infraction_lane_strikes_overline",
                  "Enforcement Tier • Standing Ledger"
                )}
                title={t(
                  "infraction_add_strike_card_title",
                  "Record Formal SLA Strike"
                )}
                description={t(
                  "infraction_add_strike_card_desc",
                  "Log a formal statutory SLA breach or Hour-36 TAKE IT DOWN non-response strike on a Partner Spoke's standing ledger."
                )}
                actionLabel={t("infraction_add_strike_btn", "Add Strike")}
                actionIcon={t("icon_gavel", "gavel")}
                actionVariant={openStrikesCount > 0 ? "danger" : "glass"}
                onAction={() =>
                  openInfractionDrawer({
                    view: "record",
                    severity: "strike",
                    severityFilter: "strike",
                  })
                }
                onClick={() =>
                  openInfractionDrawer({
                    view: "record",
                    severity: "strike",
                    severityFilter: "strike",
                  })
                }
              />
              {strikeInfractions.slice(0, 5).map((inf) => (
                <SpokeInfractionCard
                  key={inf.id}
                  infraction={inf}
                  showSpokeBadge={true}
                  onSelect={setSelectedInfraction}
                />
              ))}
            </div>
          </section>
        )}

        {/* Lane 3: Critical Strikes (Add Card + 5 Most Recent) */}
        {showCritical && (
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_gpp_bad", "gpp_bad")}
              iconColorClass={
                openCriticalCount > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--subtext)]"
              }
              title={t(
                "infraction_lane_critical_title",
                "Critical Strikes"
              )}
              subtitle={t(
                "infraction_lane_critical_sub",
                "Severe covenant violations & node-severance review events • 5 most recent"
              )}
              onJump={() =>
                openInfractionDrawer({
                  view: "active",
                  severity: "critical",
                  severityFilter: "critical",
                })
              }
              jumpTooltip={`${t("infraction_lane_critical_title", "Critical Strikes")} (${criticalInfractions.length})`}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t("icon_gpp_bad", "gpp_bad")}
                accentVar="var(--danger)"
                iconColorClass="text-[var(--danger)]"
                badgeIcon={
                  openCriticalCount > 0
                    ? t("icon_gpp_bad", "gpp_bad")
                    : t("icon_shield", "shield")
                }
                badgeLabel={
                  openCriticalCount > 0
                    ? `${openCriticalCount} ${t("infraction_status_open", "Open")}`
                    : `${criticalInfractions.length} ${t("infraction_severity_critical", "Critical")}`
                }
                overline={t(
                  "infraction_lane_critical_overline",
                  "Critical Tier • Severance Review"
                )}
                title={t(
                  "infraction_add_critical_card_title",
                  "Record Critical Strike"
                )}
                description={t(
                  "infraction_add_critical_card_desc",
                  "Document an acute statutory or security covenant violation requiring immediate remediation or Partner Spoke severance review."
                )}
                actionLabel={t(
                  "infraction_add_critical_btn",
                  "Add Critical Strike"
                )}
                actionIcon={t("icon_gpp_bad", "gpp_bad")}
                actionVariant="danger"
                onAction={() =>
                  openInfractionDrawer({
                    view: "record",
                    severity: "critical",
                    severityFilter: "critical",
                  })
                }
                onClick={() =>
                  openInfractionDrawer({
                    view: "record",
                    severity: "critical",
                    severityFilter: "critical",
                  })
                }
              />
              {criticalInfractions.slice(0, 5).map((inf) => (
                <SpokeInfractionCard
                  key={inf.id}
                  infraction={inf}
                  showSpokeBadge={true}
                  onSelect={setSelectedInfraction}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    );
  };

  const primaryPopover =
    activeTab === "overview"
      ? undefined
      : activeTab === "report_act"
        ? {
            icon: t("icon_tune", "tune"),
            label: t("filters", "Filters"),
            content: (
              <div className="flex flex-col w-[320px] p-4 max-w-[calc(100vw-40px)] gap-4">
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("dmca_scope_label", "Target Scope")}
                  </span>
                  <CustomDropdown
                    flat={true}
                    variant="pill"
                    value={scopeFilter}
                    onChange={(v: string[]) => setScopeFilter(v[0] || "all")}
                    options={scopeOptions}
                    disableTint={true}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("status", "Status")}
                  </span>
                  <CustomDropdown
                    flat={true}
                    variant="pill"
                    value={reportActStatusFilter}
                    onChange={(v: string[]) =>
                      setReportActStatusFilter(
                        (v[0] as ReportActFilterStatus) || "all"
                      )
                    }
                    options={[
                      { id: "all", label: t("all", "All") },
                      {
                        id: "pending_ncmec",
                        label: t(
                          "report_act_status_pending_ncmec",
                          "Pending NCMEC Report"
                        ),
                      },
                      {
                        id: "active_hold",
                        label: t(
                          "report_act_filter_active_hold",
                          "1-Yr Preservation / LE Hold"
                        ),
                      },
                      {
                        id: "settled",
                        label: t("dmca_filter_settled_only", "Settled Only"),
                      },
                    ]}
                    disableTint={true}
                  />
                </div>
              </div>
            ),
          }
        : activeTab === "take_it_down" || activeTab === "dmca"
          ? {
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters"),
              content: (
                <div className="flex flex-col w-[320px] p-4 max-w-[calc(100vw-40px)] gap-4">
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("dmca_scope_label", "Target Scope")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={scopeFilter}
                      onChange={(v: string[]) => setScopeFilter(v[0] || "all")}
                      options={scopeOptions}
                      disableTint={true}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("status", "Status")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={legalActivityFilter}
                      onChange={(v: string[]) =>
                        setLegalActivityFilter((v[0] as any) || "all")
                      }
                      options={[
                        {
                          id: "all",
                          label: t("dmca_filter_all_notices", "All Notices"),
                        },
                        {
                          id: "active",
                          label: t("dmca_filter_active_only", "Active Only"),
                        },
                        {
                          id: "settled",
                          label: t("dmca_filter_settled_only", "Settled Only"),
                        },
                      ]}
                      disableTint={true}
                    />
                  </div>
                </div>
              ),
            }
          : {
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters"),
              content: (
                <div className="flex flex-col w-[320px] p-4 max-w-[calc(100vw-40px)] gap-4">
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("keepers_tab_partner_spokes", "Partner Spokes")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={
                        scopeFilter === "hub" || scopeFilter === "spokes"
                          ? "all"
                          : scopeFilter
                      }
                      onChange={(v: string[]) => setScopeFilter(v[0] || "all")}
                      options={spokeOnlyOptions}
                      disableTint={true}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("status", "Status")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={infractionStatusFilter}
                      onChange={(v: string[]) =>
                        setInfractionStatusFilter(
                          (v[0] as InfractionStatusFilter) || "all"
                        )
                      }
                      options={[
                        {
                          id: "all",
                          label: t("all", "All"),
                        },
                        {
                          id: "active",
                          label: t("dmca_filter_active_only", "Active Only"),
                        },
                        {
                          id: "resolved",
                          label: t("resolved", "Resolved"),
                        },
                      ]}
                      disableTint={true}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("spoke_infraction_severity_label", "Infraction Severity")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={infractionSeverityFilter}
                      onChange={(v: string[]) =>
                        setInfractionSeverityFilter(
                          (v[0] as InfractionSeverityFilter) || "all"
                        )
                      }
                      options={[
                        { id: "all", label: t("all", "All") },
                        {
                          id: "warning",
                          label: t("infraction_lane_warnings_title", "Warnings"),
                        },
                        {
                          id: "strike",
                          label: t("infraction_lane_strikes_title", "Strikes"),
                        },
                        {
                          id: "critical",
                          label: t(
                            "infraction_lane_critical_title",
                            "Critical Strikes"
                          ),
                        },
                      ]}
                      disableTint={true}
                    />
                  </div>
                </div>
              ),
            };

  return (
    <ElevatedHubLayout
      headerTitle={t("keepers_tab_legal_compliance", "Legal & Compliance")}
      headerSubtitle={t(
        "keepers_legal_compliance_subtitle",
        "Federal REPORT Act 1-Year Vault, TAKE IT DOWN Act 48h Watch, DMCA Safe Harbor Relay, and Spoke Infractions."
      )}
      headerIcon={t("icon_gavel", "gavel")}
      headerIconColorClass="text-[var(--warning)]"
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("nav_search", "Search...")}
      hideSearch={activeTab === "overview"}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => {
        setActiveTab(id as KeepersComplianceTabId);
      }}
      primaryPopover={primaryPopover}
      actions={[
        {
          id: "legal_settings",
          icon: t("icon_settings", "settings"),
          label: t(
            "keepers_legal_settings_panel_title",
            "Legal & Compliance {Settings}"
          ),
          onClick: () => setIsLegalSettingsOpen(true),
        },
        {
          id: "refresh_legal",
          icon: t("icon_sync", "sync"),
          label: t("refresh", "Refresh"),
          onClick: loadComplianceQueues,
        },
      ]}
    >
      {activeTab === "overview" ? (
        renderOverview()
      ) : activeTab === "report_act" ? (
        renderReportActTab()
      ) : activeTab === "take_it_down" ? (
        <DmcaOversightQueueSection
          isKeepersView={true}
          noticeTypeFilter="take_it_down_only"
          scopeFilter={scopeFilter}
          activityFilter={legalActivityFilter}
          searchQuery={searchQuery}
          onTriageCompleted={loadComplianceQueues}
        />
      ) : activeTab === "dmca" ? (
        <DmcaOversightQueueSection
          isKeepersView={true}
          noticeTypeFilter="dmca_only"
          scopeFilter={scopeFilter}
          activityFilter={legalActivityFilter}
          searchQuery={searchQuery}
          onTriageCompleted={loadComplianceQueues}
        />
      ) : (
        renderInfractionsTab()
      )}

      <DmcaAllNoticesSidePanel
        isOpen={Boolean(allDrawerState)}
        onClose={() => setAllDrawerState(null)}
        initialLane={allDrawerState?.lane || "urgent"}
        notices={dmcaNotices}
        noticeTypeFilter={allDrawerState?.typeFilter || "all"}
        resolvedTargetsMap={dmcaResolvedTargetsMap}
        gamesMap={dmcaGamesMap}
        isKeepersView={true}
        initialScopeFilter={scopeFilter}
        onSelectNotice={setSelectedNotice}
        onRefresh={loadComplianceQueues}
      />

      <DmcaNoticeReviewSidePanel
        notice={selectedNotice}
        isOpen={Boolean(selectedNotice)}
        onClose={() => setSelectedNotice(null)}
        resolvedTargetsMap={dmcaResolvedTargetsMap}
        gamesMap={dmcaGamesMap}
        isKeepersView={true}
        onRefresh={loadComplianceQueues}
      />

      <ReportActPreservationSidePanel
        record={selectedPreservation}
        isOpen={Boolean(selectedPreservation)}
        onClose={() => setSelectedPreservation(null)}
        gamesMap={dmcaGamesMap}
        onRefresh={loadComplianceQueues}
      />

      <KeeperSpokeInfractionsSidePanel
        isOpen={infractionsDrawerState.open}
        onClose={() =>
          setInfractionsDrawerState((prev) => ({ ...prev, open: false }))
        }
        availableSpokes={availableSpokesList}
        overdueNoticeCount={overdueDmcaOnlyNotices.length}
        initialView={infractionsDrawerState.view}
        initialSeverity={infractionsDrawerState.severity}
        initialSeverityFilter={infractionsDrawerState.severityFilter}
        onChanged={loadComplianceQueues}
      />

      <SpokeInfractionDossierSidePanel
        infraction={selectedInfraction}
        isOpen={Boolean(selectedInfraction)}
        onClose={() => setSelectedInfraction(null)}
        isKeepersView={true}
        resolvingId={resolvingInfractionId}
        onKeeperResolve={handleKeeperResolveInfraction}
      />

      <SidePanel
        isOpen={isLegalSettingsOpen}
        onClose={() => setIsLegalSettingsOpen(false)}
        title={t(
          "keepers_legal_settings_panel_title",
          "Legal & Compliance {Settings}"
        )}
        subtitle={t(
          "keepers_legal_settings_panel_sub",
          "Statutory routing & legal intake categories"
        )}
        icon={t("icon_settings", "settings")}
        iconColorClass="text-[var(--warning)]"
        widthClass="w-[92vw] md:w-[820px]"
        backdropZ="z-[100040]"
        panelZ="z-[100041]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_add", "add")}
              variant="accent"
              tooltip={t("support_add_cat", "Add Category")}
              onClick={() => openLegalCatRef.current?.()}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 pb-8">
          <SidePanelHeroCard
            icon={t("icon_gavel", "gavel")}
            overline={t("keepers_tab_legal_compliance", "Legal & Compliance")}
            title={t(
              "keepers_legal_settings_panel_title",
              "Legal & Compliance {Settings}"
            )}
            description={t(
              "keepers_legal_settings_hero_desc",
              "Manage statutory legal, DMCA, TAKE IT DOWN, and privacy intake categories and custom routing fields."
            )}
            badge={`${legalSettingsCount} ${t("all_classes", "All Categories")}`}
            badgeIcon={t("icon_category", "category")}
            variant="warning"
          />

          <SidePanelFilterBar className="grid-cols-1 sm:grid-cols-3 gap-2.5">
            <DashboardStatTile
              variant="filter"
              icon={t("icon_category", "category")}
              label={t("all", "All")}
              value={legalSettingsCount}
              colorClass="text-[var(--accent)]"
              isActive={legalSettingsStatusFilter === "all"}
              onClick={() => setLegalSettingsStatusFilter("all")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_check_circle", "check_circle")}
              label={t("support_active_only", "Active Only")}
              value="✓"
              colorClass="text-[var(--success)]"
              isActive={legalSettingsStatusFilter === "active"}
              onClick={() => setLegalSettingsStatusFilter("active")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_block", "block")}
              label={t("support_inactive_only", "Inactive Only")}
              value="—"
              colorClass="text-[var(--subtext)]"
              isActive={legalSettingsStatusFilter === "inactive"}
              onClick={() => setLegalSettingsStatusFilter("inactive")}
            />
          </SidePanelFilterBar>

          <UniversalSearch
            value={legalSettingsSearch}
            onChange={setLegalSettingsSearch}
            placeholder={t("nav_search", "Search...")}
          />

          <KeeperSupportSettings
            embedded={true}
            inSidePanel={true}
            supportDomain="compliance"
            externalSearch={legalSettingsSearch}
            statusFilter={legalSettingsStatusFilter}
            openCatRef={openLegalCatRef}
          onCountsChange={setLegalSettingsCount}
          />
        </div>
      </SidePanel>
    </ElevatedHubLayout>
  );
}
