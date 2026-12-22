import React, { useState, useEffect, useCallback, Suspense } from "react";
import {
  findWorkspaceByIdentifier,
  supabase,
  supabaseAuth,
  spokeOversightFrom,
} from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { SanctuaryAlertsSidePanel } from "../../side-panels/SanctuaryAlertsSidePanel";
import { ServerHealthSidePanel } from "../../side-panels/WayfinderSidePanels";
import WayfinderKeeperSidePanel from "../../side-panels/WayfinderKeeperSidePanel";
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import {
  CommandMalwareManifestSidePanel,
  CommandComplianceReviewSidePanel,
  CommandReportResolutionSidePanel,
} from "../../side-panels/HubCommandQuickPanels";
import {
  DmcaAllNoticesSidePanel,
  DmcaLaneLeadCard,
  DmcaNoticeCard,
  DmcaNoticeReviewSidePanel,
  fetchDmcaQueueNotices,
  type ResolvedDmcaTargetEntry,
} from "../compliance/DmcaOversightQueueSection";
import {
  partitionDmcaNoticesByLane,
  type DmcaLaneId,
} from "../compliance/dmcaQueueHelpers";
import { EmptyState, VAULT_CHIP_CLASS } from "../../shared";
import {
  WAYFINDER_DIRECTIVE_CATEGORIES,
  copyKeeperTemplateToWayfinderPost,
  matchesWayfinderBroadcastAudience,
  resolveActiveSpokeAudienceContext,
} from "../../utils/wayfinderAlertPipeline";
import {
  acknowledgeWayfinderSpokeInfraction,
  fetchSpokeComplianceInfractions,
  type SpokeComplianceInfraction,
} from "../../utils/spokeInfractionsClient";
import {
  SpokeInfractionCard,
  SpokeInfractionDossierSidePanel,
} from "../../side-panels/SpokeInfractionDossierSidePanel";
import {
  MasonApplicationCard,
  MasonApplicationReviewSidePanel,
} from "../../side-panels/MasonApplicationReviewSidePanel";
import {
  fetchSpokeMasonApplications,
  type MasonVerificationApplication,
} from "../../utils/masonVerificationClient";
import {
  fetchSpokeStaffApplicationsForReview,
  type SpokeStaffApplication,
} from "../../utils/spokeStaffApplicationsClient";
import {
  SpokeStaffApplicationCard,
  SpokeStaffApplicationReviewSidePanel,
} from "../../side-panels/SpokeStaffApplicationSidePanels";
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenSidebar,
  CommandScreenStats,
  CommandScreenMain,
  SystemBroadcastsGrid,
  CommandScreenMetricTile,
  CommandScreenQuickLink,
  DashboardStatTile,
  AlertStatTile,
  CommandScreenSectionHeading,
} from "../SharedCommandScreenLayout";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../../components/patch-readiness/LiquidGlassReadinessWidgets";
import { SpokeSchemaUpdateSidePanel } from "../../side-panels/SpokeSchemaUpdateSidePanel";
import { useSpokeSchemaUpdateStatus } from "../../hooks/useSpokeSchemaUpdateStatus";
import { OPEN_SPOKE_SCHEMA_UPDATE_EVENT, resolveSpokeUpdateTone } from "../../utils/spokeSchemaReleases";
import { MasterSchemaUpdateSidePanel } from "../../side-panels/MasterSchemaUpdateSidePanel";
import { useMasterSchemaBaselineStatus } from "../../hooks/useMasterSchemaBaselineStatus";
import { OPEN_MASTER_SCHEMA_UPDATE_EVENT } from "../../utils/masterSchemaBaseline";
import { formatSanctuaryDate } from "../../utils/dateUtils";
import {
  getHubCommandCache,
  setHubCommandCache,
  isTicketOpenStatus,
  buildTicketModLookupMap,
  routeSpokeTicketsForRole,
  executeHubTicketAction,
  claimOrReleaseHubTicket,
} from "../../utils/hubCommandCache";

const MasonPostViewer = React.lazy(() => import("../../side-panels/MasonPostViewer"));
const AuditLogViewer = React.lazy(() =>
  import("../../side-panels/SAAuditLogViewer").then((m) => ({
    default: m.AuditLogViewer,
  }))
);

interface WayfinderCommandSnapshot {
  stats: {
    tickets: number;
    complianceFlags: number;
    pendingCompliance: number;
    dmcaActive: number;
    dmcaOverdue: number;
    malwareTotal: number;
    pendingManifests: number;
    reportQueue: number;
    citizens: number;
    masons: number;
    staff: number;
    spokeThemes: number;
    spokeLexicons: number;
    auditLogs: number;
    networkLatency: number;
    networkStatus: string;
  };
  broadcasts: any[];
  urgentBroadcast: any | null;
  hasActiveUrgentAlert?: boolean;
  recentSupport: any[];
  recentMalware: any[];
  recentCompliance: any[];
  recentReports: any[];
  dmcaNotices: any[];
  dmcaGamesMap: Record<string, any>;
  dmcaResolvedTargetsMap: Record<string, ResolvedDmcaTargetEntry>;
  spokeInfractions?: SpokeComplianceInfraction[];
}

const DEFAULT_WAYFINDER_SNAPSHOT: WayfinderCommandSnapshot = {
  stats: {
    tickets: 0,
    complianceFlags: 0,
    pendingCompliance: 0,
    dmcaActive: 0,
    dmcaOverdue: 0,
    malwareTotal: 0,
    pendingManifests: 0,
    reportQueue: 0,
    citizens: 0,
    masons: 0,
    staff: 0,
    spokeThemes: 0,
    spokeLexicons: 0,
    auditLogs: 0,
    networkLatency: 0,
    networkStatus: "ONLINE",
  },
  broadcasts: [],
  urgentBroadcast: null,
  recentSupport: [],
  recentMalware: [],
  recentCompliance: [],
  recentReports: [],
  dmcaNotices: [],
  dmcaGamesMap: {},
  dmcaResolvedTargetsMap: {},
  spokeInfractions: [],
};

export function WayfinderCommandScreen({
  setTab,
  setComplianceFilter,
  onOpenMasonProfile,
  onOpenDefcon,
  onOpenVerifyHash,
  onOpenManualFlag,
  onOpenMetadataEditor,
}: any) {
  const { t } = useLexicon();
  const session = useStore((s) => s.session);
  const workspaces = useStore((s) => s.workspaces);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const defconLevel = useStore((s) => s.defconLevel);
  const dateFormat = useStore((s) => s.dateFormat);

  const activeWs = findWorkspaceByIdentifier(workspaces, activeWorkspaceId);
  const activeSpokeIdentity =
    activeWs?.name ||
    activeGameSchema?.display_name ||
    activeGameSchema?.name ||
    activeWorkspaceId ||
    "global";

  const userId = session?.user?.id || "";
  const cacheScope = `${activeWorkspaceId || "global"}:${activeSpokeIdentity}:${userId || "anon"}`;

  const [snapshot, setSnapshot] = useState<WayfinderCommandSnapshot>(
    () =>
      getHubCommandCache<WayfinderCommandSnapshot>("wayfinder", cacheScope) ||
      DEFAULT_WAYFINDER_SNAPSHOT
  );

  const [healthOpen, setHealthOpen] = useState(false);
  const [isSchemaUpdateOpen, setIsSchemaUpdateOpen] = useState(false);
  const spokeGameId = String(activeWs?.game_id || activeWs?.id || activeWorkspaceId || "");
  // Sovereign self-service schema updates: a lagging Spoke is not broken, it is behind a published release.
  const schemaStatus = useSpokeSchemaUpdateStatus(spokeGameId, Boolean(spokeGameId && activeWs?.supabase_url));
  const hasSchemaUpdate = schemaStatus.pending.length > 0;
  useEffect(() => {
    const open = () => setIsSchemaUpdateOpen(true);
    window.addEventListener(OPEN_SPOKE_SCHEMA_UPDATE_EVENT, open);
    return () => window.removeEventListener(OPEN_SPOKE_SCHEMA_UPDATE_EVENT, open);
  }, []);
  // Keepers own the Master Schema SHAPE; a Spoke missing new baseline keys gets a one-click additive update.
  const [isMasterSchemaUpdateOpen, setIsMasterSchemaUpdateOpen] = useState(false);
  const masterSchemaStatus = useMasterSchemaBaselineStatus(
    spokeGameId,
    activeWs?.schema_id || null,
    Boolean(spokeGameId && activeWs?.supabase_url)
  );
  const hasMasterSchemaUpdate = masterSchemaStatus.updateAvailable;
  const masterSchemaMissingCount = masterSchemaStatus.missingPaths.length;
  useEffect(() => {
    const open = () => setIsMasterSchemaUpdateOpen(true);
    window.addEventListener(OPEN_MASTER_SCHEMA_UPDATE_EVENT, open);
    return () => window.removeEventListener(OPEN_MASTER_SCHEMA_UPDATE_EVENT, open);
  }, []);
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const [isKeeperSupportOpen, setIsKeeperSupportOpen] = useState(false);
  const [isAuditDrawerOpen, setIsAuditDrawerOpen] = useState(false);
  const [viewingPost, setViewingPost] = useState<any | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const [selectedManifest, setSelectedManifest] = useState<any | null>(null);
  const [selectedComplianceMod, setSelectedComplianceMod] = useState<any | null>(null);
  const [selectedReport, setSelectedReport] = useState<any | null>(null);
  const [selectedDmcaNotice, setSelectedDmcaNotice] = useState<any | null>(null);
  const [allDmcaLane, setAllDmcaLane] = useState<DmcaLaneId | null>(null);
  const [selectedInfraction, setSelectedInfraction] =
    useState<SpokeComplianceInfraction | null>(null);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const [pendingMasonApps, setPendingMasonApps] = useState<MasonVerificationApplication[]>([]);
  const [selectedMasonApp, setSelectedMasonApp] =
    useState<MasonVerificationApplication | null>(null);
  const [pendingStaffApps, setPendingStaffApps] = useState<SpokeStaffApplication[]>([]);
  const [selectedStaffApp, setSelectedStaffApp] =
    useState<SpokeStaffApplication | null>(null);

  const loadPendingMasonApps = useCallback(() => {
    if (!userId) {
      setPendingMasonApps([]);
      setPendingStaffApps([]);
      return;
    }
    fetchSpokeMasonApplications()
      .then((rows) => {
        setPendingMasonApps(rows.filter((r) => r.status === "pending"));
      })
      .catch(() => {});
    fetchSpokeStaffApplicationsForReview()
      .then((res) => {
        setPendingStaffApps(
          (res.applications || []).filter((r) => r.status === "pending")
        );
      })
      .catch(() => {});
  }, [userId]);

  useEffect(() => {
    loadPendingMasonApps();
    const handler = () => loadPendingMasonApps();
    window.addEventListener("sanctuary-mason-applications-updated", handler);
    window.addEventListener("sanctuary-staff-applications-updated", handler);
    return () => {
      window.removeEventListener("sanctuary-mason-applications-updated", handler);
      window.removeEventListener("sanctuary-staff-applications-updated", handler);
    };
  }, [loadPendingMasonApps]);

  const handleCopyKeeperTemplate = useCallback(
    (post: any) => {
      copyKeeperTemplateToWayfinderPost(post, {
        onNavigateToWayfinderDispatch: () => setTab("wf_comms_title"),
        statusToast: t(
          "wayfinder_template_copied_toast",
          "Alert template copied into a new Spoke {Dispatch} draft."
        ),
      });
    },
    [setTab, t]
  );

  const handleAcknowledgeInfraction = async (
    inf: SpokeComplianceInfraction,
    note: string
  ) => {
    setAcknowledgingId(inf.id);
    try {
      await acknowledgeWayfinderSpokeInfraction({
        infraction_id: inf.id,
        acknowledgment_note: note || "",
        spoke_id: inf.spoke_id,
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "wayfinder_infraction_acknowledged_toast",
            "Compliance infraction acknowledged and logged to Keepers Core."
          ),
          "success"
        );
      setSelectedInfraction((prev) =>
        prev && prev.id === inf.id
          ? {
              ...prev,
              status: "acknowledged",
              acknowledgment_note: note || prev.acknowledgment_note,
            }
          : prev
      );
      await refreshWayfinderDashboard();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          err?.message ||
            t("wayfinder_infraction_ack_failed", "Failed to acknowledge infraction."),
          "error"
        );
    } finally {
      setAcknowledgingId(null);
    }
  };

  const schemaVersion = Number(activeGameSchema?.schema_version || 1);
  const schemaExtensionsCount = Array.isArray(activeGameSchema?.file_extensions)
    ? activeGameSchema.file_extensions.length
    : 0;
  const schemaRoutesCount = Array.isArray(activeGameSchema?.install_routes)
    ? activeGameSchema.install_routes.length
    : 0;

  const refreshWayfinderDashboard = useCallback(async () => {
    const pingStart = Date.now();
    const [
      hubBroadcastsRes,
      ticketsRes,
      categoriesRes,
      complianceModsRes,
      pendingComplianceRes,
      tier5ModsRes,
      malwareReportsRes,
      nexusReportsRes,
      blueprintReportsRes,
      contentFlagsRes,
      citizensRes,
      masonsRes,
      staffRes,
      spokeThemesRes,
      spokeLexiconsRes,
      auditLogsRes,
      dmcaQueueRes,
      spokeInfractionsRes,
    ] = await Promise.all([
      supabaseAuth
        .from("keeper_system_broadcasts")
        .select("*")
        .eq("is_active", true)
        .in("category", [...WAYFINDER_DIRECTIVE_CATEGORIES])
        .order("created_at", { ascending: false })
        .limit(60),
      supabase
        .from("sanctuary_tickets")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase.from("sanctuary_support_categories").select("*"),
      spokeOversightFrom("mods")
        .select("id, name, master_author, status, status_reason, compliance_tier, updated_at, created_at", {
          count: "exact",
        })
        .gte("compliance_tier", 1)
        .lte("compliance_tier", 7)
        .order("updated_at", { ascending: false })
        .limit(6),
      spokeOversightFrom("mods")
        .select("id, name, master_author, status, status_reason, compliance_tier, updated_at, created_at", {
          count: "exact",
        })
        .gte("compliance_tier", 1)
        .lte("compliance_tier", 7)
        .in("status", ["pending", "under_review", "unverified"])
        .order("updated_at", { ascending: false })
        .limit(6),
      spokeOversightFrom("mods")
        .select("id", { count: "exact", head: true })
        .eq("compliance_tier", 8),
      supabase
        .from("malware_reports")
        .select("*", { count: "exact" })
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(6),
      supabase
        .from("nexus_reports")
        .select("*, nexus_assets(id, name, asset_type)")
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
      supabase
        .from("blueprint_reports")
        .select("*, blueprints(id, name)")
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
      supabase
        .from("content_flags")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase
        .from("masons")
        .select("id", { count: "exact", head: true })
        .eq("is_verified", true),
      supabase
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .in("role", ["architect", "senior_architect", "oversight", "wayfinder"]),
      supabase.from("sanctuary_themes").select("id", { count: "exact", head: true }),
      supabase.from("sanctuary_lexicons").select("id", { count: "exact", head: true }),
      supabase.from("audit_logs").select("id", { count: "exact", head: true }),
      fetchDmcaQueueNotices().catch(() => null),
      fetchSpokeComplianceInfractions().catch(() => null),
    ]);

    const latency = Date.now() - pingStart;
    const spokeCtx = resolveActiveSpokeAudienceContext();
    const foundryName = t("author_sanctuary_team", "Sanctuary Foundry");

    const eligibleHubPosts = (hubBroadcastsRes?.data || [])
      .filter((p: any) => matchesWayfinderBroadcastAudience(p, spokeCtx))
      .map((p: any) => ({
        ...p,
        _sourceTable: "keeper_system_broadcasts",
        masons: {
          ...(p.masons || {}),
          name: foundryName,
        },
      }));

    const isPinnedPost = (p: any) =>
      p?.is_pinned === true || String(p?.is_pinned).toLowerCase() === "true";

    const mergedBroadcasts = [...eligibleHubPosts]
      .sort((a, b) => {
        const aPin = isPinnedPost(a) ? 1 : 0;
        const bPin = isPinnedPost(b) ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        return (
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        );
      })
      .slice(0, 3);

    const activeUrgentBroadcast = eligibleHubPosts.find(isPinnedPost) || null;
    let urgentBroadcast = activeUrgentBroadcast;
    const dismissedAlertId = sessionStorage.getItem("dismissedAlertId");
    if (urgentBroadcast && String(urgentBroadcast.id) === dismissedAlertId) {
      urgentBroadcast = null;
    }

    // 1:1 Wayfinder Support Queue (case-insensitive + targeted/escalated parity)
    const rawOpenTickets = (ticketsRes?.data || []).filter((tk: any) =>
      isTicketOpenStatus(tk.status)
    );
    const modLookup = await buildTicketModLookupMap(rawOpenTickets);
    const wayfinderTickets = routeSpokeTicketsForRole(
      rawOpenTickets,
      categoriesRes?.data || [],
      modLookup,
      "wayfinder",
      userId
    );

    const unifiedReports: any[] = [
      ...(nexusReportsRes?.data || []).map((r: any) => ({
        id: r.id,
        source: "nexus",
        status: r.status,
        title: r.nexus_assets?.name || t("unknown_asset", "Unknown Asset"),
        reason: r.reason,
        reporter_name: r.reporter_name,
        target_id: r.asset_id,
        created_at: r.created_at,
      })),
      ...(blueprintReportsRes?.data || []).map((r: any) => ({
        id: r.id,
        source: "blueprint",
        status: r.status,
        title: r.blueprints?.name || t("term_blueprint", "{Blueprint}"),
        reason: r.reason,
        reporter_name: r.reporter_name,
        target_id: r.blueprint_id,
        created_at: r.created_at,
      })),
      ...(contentFlagsRes?.data || []).map((r: any) => ({
        id: r.id,
        source: "comm-link",
        content_type: r.content_type,
        status: r.status,
        title:
          r.content_type === "comment"
            ? t("flagged_comment", "Flagged Comment")
            : t("flagged_dispatch", "Flagged {Dispatch}"),
        reason: r.reason,
        reporter_name: r.reporter_name,
        target_id: r.target_id,
        created_at: r.created_at,
      })),
    ].sort(
      (a, b) =>
        new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );

    const pendingManifests =
      malwareReportsRes?.count ?? (malwareReportsRes?.data?.length || 0);
    const tier5Count = tier5ModsRes?.count || 0;
    const pendingComplianceCount =
      pendingComplianceRes?.count ?? (pendingComplianceRes?.data?.length || 0);

    const seenComplianceIds = new Set<string>();
    const prioritizedCompliance: any[] = [];
    [...(pendingComplianceRes?.data || []), ...(complianceModsRes?.data || [])].forEach(
      (mod: any) => {
        if (!mod?.id || seenComplianceIds.has(String(mod.id))) return;
        seenComplianceIds.add(String(mod.id));
        prioritizedCompliance.push(mod);
      }
    );

    const nextSnapshot: WayfinderCommandSnapshot = {
      stats: {
        tickets: wayfinderTickets.length,
        complianceFlags:
          complianceModsRes?.count ?? (complianceModsRes?.data?.length || 0),
        pendingCompliance: pendingComplianceCount,
        dmcaActive: dmcaQueueRes?.activeCount ?? 0,
        dmcaOverdue: dmcaQueueRes?.overdueCount ?? 0,
        malwareTotal: tier5Count + pendingManifests,
        pendingManifests,
        reportQueue: unifiedReports.length,
        citizens: citizensRes?.count || 0,
        masons: masonsRes?.count || 0,
        staff: staffRes?.count || 0,
        spokeThemes: spokeThemesRes?.count || 0,
        spokeLexicons: spokeLexiconsRes?.count || 0,
        auditLogs: auditLogsRes?.count || 0,
        networkLatency: latency,
        networkStatus: latency > 5000 ? "DEGRADED" : "ONLINE",
      },
      broadcasts: mergedBroadcasts,
      urgentBroadcast,
      hasActiveUrgentAlert: Boolean(activeUrgentBroadcast),
      recentSupport: wayfinderTickets.slice(0, 3),
      recentMalware: (malwareReportsRes?.data || []).slice(0, 3),
      recentCompliance: prioritizedCompliance.slice(0, 3),
      recentReports: unifiedReports.slice(0, 3),
      dmcaNotices: dmcaQueueRes?.notices || [],
      dmcaGamesMap: dmcaQueueRes?.gamesMap || {},
      dmcaResolvedTargetsMap: dmcaQueueRes?.resolvedTargetsMap || {},
      spokeInfractions: spokeInfractionsRes?.infractions || [],
    };

    setSnapshot(nextSnapshot);
    setHubCommandCache("wayfinder", cacheScope, nextSnapshot);
  }, [cacheScope, t, userId]);

  useEffect(() => {
    const cached = getHubCommandCache<WayfinderCommandSnapshot>("wayfinder", cacheScope);
    if (cached) setSnapshot(cached);
    refreshWayfinderDashboard();
  }, [cacheScope, refreshWayfinderDashboard]);

  const {
    stats,
    broadcasts = [],
    urgentBroadcast = null,
    recentSupport = [],
    recentMalware = [],
    recentCompliance = [],
    recentReports = [],
  } = snapshot;

  const dmcaLanes = partitionDmcaNoticesByLane(snapshot.dmcaNotices || [], t);
  const leadDmcaLane: DmcaLaneId =
    dmcaLanes.urgent.length > 0
      ? "urgent"
      : dmcaLanes.pending.length > 0
        ? "pending"
        : "settled";
  const leadDmcaCount =
    leadDmcaLane === "urgent"
      ? dmcaLanes.urgent.length
      : leadDmcaLane === "pending"
        ? dmcaLanes.pending.length
        : dmcaLanes.settled.length;
  const inlineDmcaNotices = (
    dmcaLanes.active.length > 0 ? dmcaLanes.active : dmcaLanes.settled
  ).slice(0, 2);

  const openSchemaEscalations = (snapshot.spokeInfractions || []).filter(
    (inf) => inf.infraction_type === "schema_update_overdue" && inf.status !== "resolved"
  );
  const schemaUpdateTone = hasSchemaUpdate
    ? resolveSpokeUpdateTone(schemaStatus.timeline, openSchemaEscalations)
    : "success";
  const schemaUpdateColorClass =
    schemaUpdateTone === "danger"
      ? "text-[var(--danger)]"
      : schemaUpdateTone === "warning"
        ? "text-[var(--warning)]"
        : "text-[var(--accent)]";
  const schemaUpdateAccentVar =
    schemaUpdateTone === "danger"
      ? "var(--danger)"
      : schemaUpdateTone === "warning"
        ? "var(--warning)"
        : "var(--accent)";
  const schemaUpdateAlertTone: "accent" | "warning" | "danger" =
    schemaUpdateTone === "danger"
      ? "danger"
      : schemaUpdateTone === "warning"
        ? "warning"
        : "accent";

  return (
    <CommandScreenLayout>
      {/* 1. TOP STAT TILES */}
      <CommandScreenStats>
        {urgentBroadcast && (
          <AlertStatTile
            broadcast={urgentBroadcast}
            active={true}
            onClick={() =>
              setViewingPost({
                ...urgentBroadcast,
                content: urgentBroadcast.message || urgentBroadcast.content,
                mason_id: "system",
                views: 0,
                likes: 0,
                replies: 0,
              })
            }
          />
        )}
        {/* Global Alert always leads; a pending schema update keeps its own tile right after it */}
        {hasSchemaUpdate ? (
          <DashboardStatTile
            icon={t("icon_system_update_alt", "system_update_alt")}
            number={`v${schemaStatus.currentVersion} → v${schemaStatus.latestVersion}`}
            label={
              schemaStatus.timeline.highestPriority === "critical" || schemaStatus.timeline.skipsWarningStep
                ? t("spoke_db_critical_update_available", "Critical DB Update")
                : schemaStatus.timeline.hasSecurityRelease
                  ? t("spoke_db_security_update_available", "Database Security Update")
                  : t("spoke_db_update_title", "Spoke Database Update")
            }
            colorClass={schemaUpdateColorClass}
            onClick={() => setIsSchemaUpdateOpen(true)}
            tooltipTitle={t("spoke_db_update_title", "Spoke Database Update")}
            tooltipSubtitle={t(
              "spoke_schema_tile_hover",
              "Your Spoke database is healthy but behind a newer published SQL release. Click to review and apply it."
            )}
          />
        ) : !urgentBroadcast ? (
          <DashboardStatTile
            icon={t("icon_dns", "dns")}
            number={`${stats.networkLatency}ms`}
            label={t("spoke_health_tile", "Spoke Health")}
            colorClass={
              stats.networkStatus === "ONLINE"
                ? "text-[var(--success)]"
                : "text-[var(--warning)]"
            }
            onClick={() => setHealthOpen(true)}
            tooltipTitle={t("spoke_health_tile", "Spoke Health")}
            tooltipSubtitle={`${t("status", "Status")}: ${stats.networkStatus} • ${stats.networkLatency}ms`}
          />
        ) : null}
        {hasMasterSchemaUpdate && (
          <DashboardStatTile
            icon={t("icon_schema", "schema")}
            number={
              masterSchemaMissingCount > 0
                ? `+${masterSchemaMissingCount}`
                : `v${masterSchemaStatus.baselineVersion}`
            }
            label={t("master_schema_update_title", "Master Schema Update")}
            colorClass="text-[var(--accent)]"
            onClick={() => setIsMasterSchemaUpdateOpen(true)}
            tooltipTitle={t("master_schema_update_title", "Master Schema Update")}
            tooltipSubtitle={t(
              "master_schema_tile_hover",
              "Keepers Core added new Master Schema Default sections. Click to add them in one step — your existing values stay unchanged."
            )}
          />
        )}
        <DashboardStatTile
          icon={t("icon_local_activity", "local_activity")}
          value={stats.tickets}
          label={t("support_queue", "Support Queue")}
          colorClass={stats.tickets > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
          onClick={() => setTab("sanctuary_tickets")}
          tooltipTitle={t("support_queue", "Support Queue")}
          tooltipSubtitle={
            recentSupport[0]?.subject ||
            t(
              "cmd_tile_spoke_support_hover",
              "Review escalated Spoke support dossiers and specialist queues."
            )
          }
        />
        <DashboardStatTile
          icon={t("icon_policy", "policy")}
          value={stats.complianceFlags}
          label={t("tab_compliance", "Compliance")}
          colorClass={stats.complianceFlags > 0 ? "text-[var(--warning)]" : "theme-text-accent"}
          onClick={() => {
            if (setComplianceFilter) setComplianceFilter("overview");
            setTab("compliance");
          }}
          tooltipTitle={t("tab_compliance", "Compliance")}
          tooltipSubtitle={t(
            "cmd_tile_compliance_hover",
            "Inspect FCL classification tiers, statutory queues, and pending compliance reviews."
          )}
        />
        <DashboardStatTile
          icon={t("icon_coronavirus", "coronavirus")}
          value={stats.malwareTotal}
          label={t("malware_manifests", "Malware & Manifests")}
          colorClass={stats.malwareTotal > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
          onClick={() => {
            if (setComplianceFilter) setComplianceFilter("overview");
            setTab("malware_oversight");
          }}
          tooltipTitle={t("malware_manifests", "Malware & Manifests")}
          tooltipSubtitle={t(
            "cmd_tile_malware_hover",
            "Audit Tier 8 threat signatures, heuristic triggers, and pending manifest submissions."
          )}
        />
        <DashboardStatTile
          icon={t("icon_flag", "flag")}
          value={stats.reportQueue}
          label={t("nexus_reports", "{Nexus} Reports")}
          colorClass={stats.reportQueue > 0 ? "text-[var(--danger)]" : "theme-text-accent"}
          onClick={() => setTab("reports")}
          tooltipTitle={t("nexus_reports", "{Nexus} Reports")}
          tooltipSubtitle={
            recentReports[0]?.reason ||
            t(
              "cmd_tile_reports_hover",
              "Triage open {Citizen} catalog flags and broken metadata reports."
            )
          }
        />
      </CommandScreenStats>

      {/* 2. BODY */}
      <CommandScreenBody>
        <CommandScreenMain>
          {/* Updates lane: Spoke Schema Update (self-service; Keepers Core never patches a sovereign Spoke) + Keepers Master Schema baseline */}
          {(hasSchemaUpdate || hasMasterSchemaUpdate) && (
            <div className="flex flex-col gap-4">
              {hasSchemaUpdate && hasMasterSchemaUpdate ? (
                <CommandScreenSectionHeading
                  icon={t("icon_system_update_alt", "system_update_alt")}
                  iconColorClass={schemaUpdateColorClass}
                  title={t("command_updates_available_heading", "Updates Available")}
                  subtitle={t(
                    "command_updates_available_sub",
                    "A newer Spoke database schema and new Master Schema Default sections are ready. Your data is safe."
                  )}
                />
              ) : hasSchemaUpdate ? (
                <CommandScreenSectionHeading
                  icon={t("icon_system_update_alt", "system_update_alt")}
                  iconColorClass={schemaUpdateColorClass}
                  title={t("spoke_db_update_title", "Spoke Database Update")}
                  subtitle={t(
                    "spoke_schema_section_sub",
                    "A newer Spoke database SQL release is published. Your data is safe — apply it in one click."
                  )}
                  onJump={() => setIsSchemaUpdateOpen(true)}
                  jumpTooltip={t("spoke_schema_review_apply", "Review & Apply")}
                />
              ) : (
                <CommandScreenSectionHeading
                  icon={t("icon_schema", "schema")}
                  iconColorClass="text-[var(--accent)]"
                  title={t("master_schema_update_title", "Master Schema Update")}
                  subtitle={t(
                    "master_schema_section_sub",
                    "Keepers Core added new Master Schema Default sections. Add them in one click — your existing values stay unchanged."
                  )}
                  onJump={() => setIsMasterSchemaUpdateOpen(true)}
                  jumpTooltip={t("spoke_schema_review_apply", "Review & Apply")}
                />
              )}
              <div className="sa-card-grid w-full">
                {hasSchemaUpdate && (
                <LiquidGlassAlertCard
                  icon={t("icon_system_update_alt", "system_update_alt")}
                  accentVar={schemaUpdateAccentVar}
                  iconColorClass={schemaUpdateColorClass}
                  badgeIcon={
                    schemaStatus.timeline.highestPriority === "critical" || schemaStatus.timeline.skipsWarningStep
                      ? t("icon_gpp_maybe", "gpp_maybe")
                      : schemaStatus.timeline.hasSecurityRelease
                        ? t("icon_shield", "shield")
                        : t("icon_new_releases", "new_releases")
                  }
                  badgeLabel={
                    schemaStatus.timeline.highestPriority === "critical" || schemaStatus.timeline.skipsWarningStep
                      ? t("spoke_schema_priority_critical", "Critical Security")
                      : schemaStatus.timeline.hasSecurityRelease
                        ? t("spoke_schema_priority_high", "High Priority")
                        : t("spoke_schema_improvement_chip", "Improvement")
                  }
                  overline={t("spoke_db_update_title", "Spoke Database Update")}
                  title={`${t("spoke_db_label", "Spoke Database")} v${schemaStatus.currentVersion} → v${schemaStatus.latestVersion}`}
                  description={
                    schemaStatus.timeline.skipsWarningStep && schemaStatus.timeline.strikeDueAt
                      ? `${t(
                          "spoke_schema_card_desc_fasttrack",
                          "High-priority security release. Apply to stay compliant."
                        )} ${t("spoke_schema_strike_on", "Compliance Strike on")} ${formatSanctuaryDate(
                          schemaStatus.timeline.strikeDueAt,
                          dateFormat
                        )}.`
                      : schemaStatus.timeline.warningDueAt
                        ? `${t(
                            "spoke_schema_card_desc",
                            "Nothing is broken. Apply the latest schema release to pick up new fixes."
                          )} ${t("spoke_schema_warning_on", "Compliance Warning on")} ${formatSanctuaryDate(
                            schemaStatus.timeline.warningDueAt,
                            dateFormat
                          )}.`
                        : t(
                            "spoke_schema_card_desc",
                            "Nothing is broken. Apply the latest schema release to pick up new fixes."
                          )
                  }
                  actionLabel={t("spoke_schema_review_apply", "Review & Apply")}
                  actionIcon={t("icon_arrow_forward", "arrow_forward")}
                  actionVariant={
                    schemaUpdateTone === "danger"
                      ? "danger"
                      : schemaUpdateTone === "warning"
                        ? "warning"
                        : "accent"
                  }
                  onAction={() => setIsSchemaUpdateOpen(true)}
                  onClick={() => setIsSchemaUpdateOpen(true)}
                />
                )}
                {hasMasterSchemaUpdate && (
                  <LiquidGlassAlertCard
                    icon={t("icon_schema", "schema")}
                    accentVar="var(--accent)"
                    iconColorClass="text-[var(--accent)]"
                    badgeIcon={t("icon_add_circle", "add_circle")}
                    badgeLabel={
                      masterSchemaMissingCount > 0
                        ? `${masterSchemaMissingCount} ${t("missing_keys_stat", "Missing Keys")}`
                        : t("spoke_schema_improvement_chip", "Improvement")
                    }
                    overline={t("spoke_schema_update_available", "Update Available")}
                    title={`${t("master_schema_default_template", "Master Schema Default")} v${masterSchemaStatus.baselineVersion}`}
                    description={t(
                      "master_schema_card_desc",
                      "Nothing is broken. Keepers Core added new Master Schema Default sections; add them with one click and your existing values stay exactly as they are."
                    )}
                    actionLabel={t("spoke_schema_review_apply", "Review & Apply")}
                    actionIcon={t("icon_arrow_forward", "arrow_forward")}
                    actionVariant="accent"
                    onAction={() => setIsMasterSchemaUpdateOpen(true)}
                    onClick={() => setIsMasterSchemaUpdateOpen(true)}
                  />
                )}
              </div>
            </div>
          )}
          {/* Pending Verified {Mason} & Staff Zero-PII Applications */}
          {(pendingMasonApps.length > 0 || pendingStaffApps.length > 0) && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_verified_user", "verified_user")}
                iconColorClass="text-[var(--warning)]"
                title={t("identity_pending_all_clearances_heading", "{Mason} & Staff Applications")}
                subtitle={t(
                  "spoke_mason_apps_section_sub",
                  "Incoming Zero-PII creator verification requests and unlinked {Mason} profile claims."
                )}
                onJump={() => setTab("identities")}
                jumpTooltip={`${t("identities_and_masons_title", "Identity & {Masons}")} (${pendingMasonApps.length + pendingStaffApps.length})`}
              />
              <div className="sa-card-grid w-full">
                {pendingMasonApps.slice(0, 2).map((app) => (
                  <MasonApplicationCard
                    key={app.id}
                    app={app}
                    onSelect={setSelectedMasonApp}
                  />
                ))}
                {pendingStaffApps.slice(0, 3 - Math.min(2, pendingMasonApps.length)).map((app) => (
                  <SpokeStaffApplicationCard
                    key={app.id}
                    app={app}
                    onSelect={setSelectedStaffApp}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Keepers Core Global Alerts & Directives */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_satellite_alt", "satellite_alt")}
              title={t("wayfinder_keeper_directives_heading", "Keepers Core Alerts & Directives")}
              subtitle={t(
                "wayfinder_keeper_directives_sub",
                "Global alerts and targeted Wayfinder directives from Keepers Core"
              )}
              onJump={() => setIsAlertsOpen(true)}
              jumpTooltip={t("sanctuary_alerts", "Sanctuary Alerts")}
            />
            <SystemBroadcastsGrid
              broadcasts={broadcasts}
              setViewingPost={setViewingPost}
            />
          </div>

          {Array.isArray(snapshot.spokeInfractions) &&
            snapshot.spokeInfractions.filter((inf) => inf.status !== "resolved").length > 0 && (
              <div className="flex flex-col gap-4">
                <CommandScreenSectionHeading
                  icon={t("icon_gpp_bad", "gpp_bad")}
                  iconColorClass="text-[var(--danger)]"
                  title={t(
                    "spoke_infractions_wayfinder_heading",
                    "Partner Spoke Compliance Infractions"
                  )}
                  subtitle={t(
                    "spoke_infractions_wayfinder_sub",
                    "Formal SLA & compliance violations recorded by Keepers Core requiring immediate Wayfinder remediation"
                  )}
                />
                <div className="sa-card-grid w-full">
                  {snapshot.spokeInfractions
                    .filter((inf) => inf.status !== "resolved")
                    .map((inf) => (
                      <SpokeInfractionCard
                        key={inf.id}
                        infraction={inf}
                        onSelect={setSelectedInfraction}
                      />
                    ))}
                </div>
              </div>
            )}

          {/* DMCA & Legal Compliance -> Opens DmcaNoticeReviewSidePanel Directly */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_gavel", "gavel")}
              iconColorClass={
                (stats.dmcaOverdue || 0) > 0
                  ? "text-[var(--danger)]"
                  : (stats.dmcaActive || 0) > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
              }
              title={t("dmca_tab_label", "DMCA & Legal")}
              subtitle={t(
                "oversight_dmca_sub",
                "Statutory § 512 takedown & counter-notice compliance queue (48h SLA)"
              )}
              onJump={() => {
                if (setComplianceFilter) setComplianceFilter("dmca");
                setTab("compliance");
              }}
              jumpTooltip={`${t("dmca_tab_label", "DMCA & Legal")} (${stats.dmcaActive || 0})`}
            />
            <div className="sa-card-grid w-full">
              <DmcaLaneLeadCard
                lane={leadDmcaLane}
                count={leadDmcaCount}
                overdueCount={stats.dmcaOverdue || 0}
                onClick={() => setAllDmcaLane(leadDmcaLane)}
              />
              {inlineDmcaNotices.map((notice: any) => (
                <DmcaNoticeCard
                  key={notice.id}
                  notice={notice}
                  resolvedTargetsMap={snapshot.dmcaResolvedTargetsMap || {}}
                  gamesMap={snapshot.dmcaGamesMap || {}}
                  onSelect={setSelectedDmcaNotice}
                />
              ))}
            </div>
          </div>

          {/* Spoke Control & Spoke Aesthetics Overview (Mirrors Master Schemas, Uplink, Chameleons & Lexicons!) */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_data_object", "data_object")}
              title={t("spoke_control_and_aesthetics_heading", "Spoke Control & Spoke Aesthetics")}
              subtitle={t(
                "spoke_control_and_aesthetics_sub",
                "Master Schema architecture, non-custodial Spoke sovereignty, and Spoke {Chameleon} / {Lexicon} packs"
              )}
              onJump={() => setTab("ide")}
              jumpTooltip={t("wf_tab_spoke_control", "Spoke Control")}
            />
            <div className="sa-card-grid w-full">
              <UniversalCard
                layout="vertical"
                icon={t("icon_data_object", "data_object")}
                title={t("master_schema_studio_card", "Master Schema Studio")}
                subtitle={`v${schemaVersion} • ${schemaExtensionsCount} ${t("extensions", "Extensions")} • ${schemaRoutesCount} ${t("routes", "Routes")}`}
                onClick={() => setTab("schemas")}
                imageOverlay={
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_verified", "verified")}
                    </span>
                    <span>v{schemaVersion}</span>
                  </span>
                }
                footer={
                  <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                    {t("open_wayfinder_ide", "Open Master Schema IDE")}
                    <span className="material-symbols-outlined !text-[12px]">
                      {t("icon_arrow_forward", "arrow_forward")}
                    </span>
                  </span>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                  {t(
                    "master_schema_studio_card_desc",
                    "Configure engine binaries, install routes, load-order strategy, cache targets, and exception rules."
                  )}
                </p>
              </UniversalCard>

              <UniversalCard
                layout="vertical"
                icon={t("icon_palette", "palette")}
                title={t("wf_tab_spoke_aesthetics", "Spoke Aesthetics")}
                subtitle={`${stats.spokeThemes} ${t("term_chameleons", "{Chameleons}")} • ${stats.spokeLexicons} ${t("term_lexicons", "{Lexicons}")}`}
                onClick={() => setTab("chameleons")}
                imageOverlay={
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_palette", "palette")}
                    </span>
                    <span>{stats.spokeThemes} {t("term_chameleons", "{Chameleons}")}</span>
                  </span>
                }
                footer={
                  <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                    {t("open_spoke_aesthetics", "Open Spoke Aesthetics")}
                    <span className="material-symbols-outlined !text-[12px]">
                      {t("icon_arrow_forward", "arrow_forward")}
                    </span>
                  </span>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                  {t(
                    "spoke_aesthetics_card_desc",
                    "Curate official Spoke {Chameleon} themes and sparse-delta {Lexicon} terminology overrides."
                  )}
                </p>
              </UniversalCard>

              <UniversalCard
                layout="vertical"
                icon={t("icon_volunteer_activism", "volunteer_activism")}
                title={t("spoke_sovereignty_card", "Spoke Uplink & Community Funding")}
                subtitle={`${stats.networkStatus} (${stats.networkLatency}ms)`}
                onClick={() => setTab("spoke_setup")}
                imageOverlay={
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                      {t("icon_check_circle", "check_circle")}
                    </span>
                    <span className="text-[var(--success)]">{stats.networkStatus}</span>
                  </span>
                }
                footer={
                  <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                    {t("open_spoke_control", "Open Spoke Control")}
                    <span className="material-symbols-outlined !text-[12px]">
                      {t("icon_arrow_forward", "arrow_forward")}
                    </span>
                  </span>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                  {t(
                    "spoke_sovereignty_card_desc",
                    "Manage Spoke database uplink credentials, 0%-fee community donations, and sovereignty controls."
                  )}
                </p>
              </UniversalCard>
            </div>
          </div>

          {/* Support Queue -> Opens TicketDossierSidePanel Directly */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_local_activity", "local_activity")}
              iconColorClass={stats.tickets > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
              title={t("support_queue", "Support Queue")}
              subtitle={t("wayfinder_support_sub", "Escalated and Wayfinder-assigned support tickets — click any item to inspect")}
              onJump={() => setTab("sanctuary_tickets")}
              jumpTooltip={`${t("support_queue", "Support Queue")} (${stats.tickets})`}
            />
            {recentSupport.length > 0 ? (
              <div className="sa-card-grid w-full">
                {recentSupport.map((tk: any) => (
                  <UniversalCard
                    key={tk.id}
                    layout="vertical"
                    icon={t("icon_local_activity", "local_activity")}
                    title={tk.title || t("support_ticket", "Support Ticket")}
                    subtitle={(tk.ticket_type || tk.category || t("general", "General")).replace(/_/g, " ")}
                    bannerTopLabel={String(tk.status || "OPEN").toUpperCase()}
                    bannerTopRightLabel={formatSanctuaryDate(tk.created_at, dateFormat)}
                    onClick={() => setSelectedTicket(tk)}
                    imageOverlay={
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                          {t("icon_confirmation_number", "confirmation_number")}
                        </span>
                        <span className="text-[var(--danger)]">{String(tk.status || "OPEN").toUpperCase()}</span>
                      </span>
                    }
                    footer={
                      <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                        {t("view_ticket", "Inspect Ticket")}
                        <span className="material-symbols-outlined !text-[12px]">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                      </span>
                    }
                  >
                    <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                      {tk.description || t("no_description", "No description provided.")}
                    </p>
                  </UniversalCard>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={t("icon_check_circle", "check_circle")}
                title={t("support_queue_clear", "Support Queue Clear")}
              />
            )}
          </div>

          {/* Malware, Compliance & {Nexus} Reports -> All Open SidePanels Directly */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_security", "security")}
              title={t("spoke_security_compliance_heading", "Malware Manifests, Compliance & Reports")}
              subtitle={t(
                "spoke_security_compliance_sub",
                "Click any threat manifest, compliance item, or content report to review in-drawer"
              )}
              onJump={() => {
                if (setComplianceFilter) {
                  setComplianceFilter(stats.pendingCompliance > 0 ? "pending" : "overview");
                }
                setTab("compliance");
              }}
              jumpTooltip={t("tab_compliance", "Compliance")}
            />
            {recentMalware.length === 0 &&
            recentCompliance.length === 0 &&
            recentReports.length === 0 ? (
              <EmptyState
                icon={t("icon_verified_user", "verified_user")}
                title={t("spoke_queues_all_clear", "Zero Pending Malware or Moderation Alerts")}
              />
            ) : (
              <div className="sa-card-grid w-full">
                {recentMalware.slice(0, 2).map((item: any) => {
                  const targetLabel =
                    item.mod_name ||
                    item.file_name ||
                    (item.detected_hash ? String(item.detected_hash).substring(0, 14) : "") ||
                    t("threat_manifest", "Threat Manifest");
                  return (
                    <UniversalCard
                      key={`mw-${item.id}`}
                      layout="vertical"
                      icon={t("icon_coronavirus", "coronavirus")}
                      title={targetLabel}
                      subtitle={item.matched_rule || t("malware_manifests", "Threat Manifest")}
                      bannerTopLabel={t("rating_malware", "Malware")}
                      bannerTopRightLabel={formatSanctuaryDate(item.created_at, dateFormat)}
                      onClick={() => setSelectedManifest(item)}
                      badges={
                        <span className={`${VAULT_CHIP_CLASS} !text-[var(--danger)] !border-[color-mix(in_srgb,var(--danger)_35%,transparent)]`}>
                          <span className="material-symbols-outlined !text-[12px]">
                            {t("icon_warning", "warning")}
                          </span>
                          <span>{t("threat_manifest", "Manifest")}</span>
                        </span>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                        {item.reason || item.matched_pattern || item.detected_hash}
                      </p>
                    </UniversalCard>
                  );
                })}

                {recentCompliance.slice(0, 2).map((mod: any) => (
                  <UniversalCard
                    key={`comp-${mod.id}`}
                    layout="vertical"
                    icon={t("icon_policy", "policy")}
                    title={mod.name || t("unknown", "Unknown")}
                    subtitle={mod.master_author || t("artifact", "{Mod}")}
                    bannerTopLabel={`${t("stat_tier", "Tier")} ${mod.compliance_tier}`}
                    bannerTopRightLabel={formatSanctuaryDate(
                      mod.updated_at || mod.created_at,
                      dateFormat
                    )}
                    onClick={() => setSelectedComplianceMod(mod)}
                    badges={
                      <span className={`${VAULT_CHIP_CLASS} !text-[var(--warning)] !border-[color-mix(in_srgb,var(--warning)_35%,transparent)]`}>
                        <span className="material-symbols-outlined !text-[12px]">
                          {t("icon_policy", "policy")}
                        </span>
                        <span>
                          {t("stat_tier", "Tier")} {mod.compliance_tier}
                        </span>
                      </span>
                    }
                  >
                    <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                      {`${t("status", "Status")}: ${String(mod.status || "verified")}`}
                    </p>
                  </UniversalCard>
                ))}

                {recentReports.slice(0, 2).map((rep: any) => (
                  <UniversalCard
                    key={`rep-${rep.source}-${rep.id}`}
                    layout="vertical"
                    icon={t("icon_flag", "flag")}
                    title={rep.title}
                    subtitle={rep.reporter_name || t("citizen", "{Citizen}")}
                    bannerTopLabel={String(rep.source).toUpperCase()}
                    bannerTopRightLabel={formatSanctuaryDate(rep.created_at, dateFormat)}
                    onClick={() => setSelectedReport(rep)}
                    badges={
                      <span className={`${VAULT_CHIP_CLASS} !text-[var(--danger)] !border-[color-mix(in_srgb,var(--danger)_35%,transparent)]`}>
                        <span className="material-symbols-outlined !text-[12px]">
                          {t("icon_flag", "flag")}
                        </span>
                        <span>{String(rep.source).toUpperCase()}</span>
                      </span>
                    }
                  >
                    <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                      {rep.reason || t("no_reason", "No reason provided")}
                    </p>
                  </UniversalCard>
                ))}
              </div>
            )}
          </div>
        </CommandScreenMain>

        {/* 3. QUICK OPERATIONS SIDEBAR + 2x3 HUB METRICS */}
        <CommandScreenSidebar
          title={t("command_operations", "Command Operations")}
          icon={t("icon_bolt", "bolt")}
          metricsSubtitle={t("wayfinder_metrics_sub", "Spoke Population, Schema & Aesthetic Footprint")}
          metrics={
            <>
              <CommandScreenMetricTile
                icon={t("icon_group", "group")}
                value={stats.citizens}
                label={t("term_citizens", "{Citizens}")}
                onClick={() => setTab("identities")}
              />
              <CommandScreenMetricTile
                icon={t("icon_construction", "construction")}
                value={stats.masons}
                label={t("verified_masons_metric", "Verified {Masons}")}
                onClick={() => setTab("linker")}
              />
              <CommandScreenMetricTile
                icon={t("icon_shield_person", "shield_person")}
                value={stats.staff}
                label={t("spoke_staff_metric", "Spoke Staff")}
                onClick={() => setTab("identities")}
              />
              <CommandScreenMetricTile
                icon={t("icon_data_object", "data_object")}
                value={`v${schemaVersion}`}
                label={t("tab_schemas", "Master Schema")}
                onClick={() => setTab("schemas")}
              />
              <CommandScreenMetricTile
                icon={t("icon_palette", "palette")}
                value={stats.spokeThemes + stats.spokeLexicons}
                label={t("wf_tab_spoke_aesthetics", "Spoke Aesthetics")}
                onClick={() => setTab("chameleons")}
              />
              <CommandScreenMetricTile
                icon={t("icon_history", "history")}
                value={stats.auditLogs}
                label={t("audit_logs", "Audit Logs")}
                onClick={() => setTab("audit_logs")}
              />
            </>
          }
        >
          {hasSchemaUpdate ? (
            <CommandScreenQuickLink
              icon={t("icon_system_update_alt", "system_update_alt")}
              title={t("spoke_health_tile", "Spoke Server Health")}
              subtitle={`${t("spoke_schema_update_available", "Update Available")} • v${schemaStatus.currentVersion} → v${schemaStatus.latestVersion}`}
              isAlert
              alertTone={schemaUpdateAlertTone}
              iconColorClass={schemaUpdateColorClass}
              onClick={() => setIsSchemaUpdateOpen(true)}
            />
          ) : (
            <CommandScreenQuickLink
              icon={t("icon_dns", "dns")}
              title={t("spoke_health_tile", "Spoke Server Health")}
              subtitle={`${stats.networkStatus} • ${stats.networkLatency}ms`}
              isActive={stats.networkStatus === "ONLINE"}
              onClick={() => setHealthOpen(true)}
            />
          )}
          {hasMasterSchemaUpdate && (
            <CommandScreenQuickLink
              icon={t("icon_schema", "schema")}
              title={t("master_schema_update_title", "Master Schema Update")}
              subtitle={`${t("spoke_schema_update_available", "Update Available")} • ${t("master_schema_default_template", "Master Schema Default")} v${masterSchemaStatus.baselineVersion}`}
              isAlert
              alertTone="accent"
              iconColorClass="text-[var(--accent)]"
              onClick={() => setIsMasterSchemaUpdateOpen(true)}
            />
          )}
          {onOpenDefcon && (
            <CommandScreenQuickLink
              icon={defconLevel === 1 ? t("icon_warning", "warning") : t("icon_security", "security")}
              title={t("defcon_title", "Lockdown Override")}
              subtitle={
                defconLevel === 1
                  ? t("lockdown_active_sub", "Emergency Patch Lockdown Engaged")
                  : t("lockdown_standby_sub", "Configure Global {Vault} Lockdown")
              }
              isAlert={defconLevel === 1}
              onClick={onOpenDefcon}
            />
          )}
          <CommandScreenQuickLink
            icon={t("icon_dynamic_feed", "dynamic_feed")}
            title={t("patch_and_mass_update_ql", "Patch & Mass Update")}
            subtitle={t("patch_and_mass_update_sub", "Manage Engine Versions, DLC & Bulk Compatibility")}
            onClick={() => setTab("game_versions")}
          />
          <CommandScreenQuickLink
            icon={t("icon_admin_panel_settings", "admin_panel_settings")}
            title={t("wf_keeper_support_title", "Contact Keepers")}
            subtitle={t("wf_keeper_support_subtitle", "Direct Escalation Channel to Sanctuary Keepers")}
            onClick={() => setIsKeeperSupportOpen(true)}
          />
          {pendingMasonApps.length > 0 && (
            <CommandScreenQuickLink
              icon={t("icon_verified_user", "verified_user")}
              title={t("spoke_tab_mason_apps", "{Mason} Applications")}
              subtitle={`${pendingMasonApps.length} ${t("pending", "Pending")}`}
              isAlert={true}
              onClick={() => setSelectedMasonApp(pendingMasonApps[0])}
            />
          )}
          {onOpenVerifyHash && (
            <CommandScreenQuickLink
              icon={t("icon_verified_user", "verified_user")}
              title={t("wf_hub_verify", "Verify SHA-256 Hash")}
              subtitle={t("verify_hash_sub", "Inspect Any Local File Against Cloud DNA")}
              onClick={onOpenVerifyHash}
            />
          )}
          {onOpenManualFlag && (
            <CommandScreenQuickLink
              icon={t("icon_gpp_bad", "gpp_bad")}
              title={t("manual_flag_title", "Manual Compliance / Malware Flag")}
              subtitle={t("manual_flag_sub", "Classify Hash or Add Spoke Signature")}
              onClick={() => onOpenManualFlag("")}
            />
          )}
          <CommandScreenQuickLink
            icon={t("icon_history", "history")}
            title={t("audit_logs", "Spoke Audit Logs")}
            subtitle={t("open_audit_drawer_sub", "Open Live Enforcement Ledger Drawer")}
            onClick={() => setIsAuditDrawerOpen(true)}
          />
          <CommandScreenQuickLink
            icon={
              snapshot.hasActiveUrgentAlert || urgentBroadcast
                ? t("icon_priority_high", "priority_high")
                : t("icon_campaign", "campaign")
            }
            title={t("sanctuary_alerts", "Sanctuary Alerts")}
            subtitle={
              snapshot.hasActiveUrgentAlert || urgentBroadcast
                ? t("urgent_alert_active", "Urgent Alert Active")
                : t("view_active_advisories", "View Platform Advisories")
            }
            isAlert={Boolean(snapshot.hasActiveUrgentAlert || urgentBroadcast)}
            onClick={() => setIsAlertsOpen(true)}
          />
        </CommandScreenSidebar>
      </CommandScreenBody>

      {/* DIRECT SIDE PANELS */}
      <SpokeSchemaUpdateSidePanel
        isOpen={isSchemaUpdateOpen}
        onClose={() => setIsSchemaUpdateOpen(false)}
        gameId={spokeGameId}
        supabaseUrl={activeWs?.supabase_url || ""}
        currentVersion={schemaStatus.currentVersion}
        latestVersion={schemaStatus.latestVersion}
        pending={schemaStatus.pending}
        timeline={schemaStatus.timeline}
        openEscalations={(snapshot.spokeInfractions || []).filter(
          (inf) => inf.infraction_type === "schema_update_overdue" && inf.status !== "resolved"
        )}
      />
      <MasterSchemaUpdateSidePanel
        isOpen={isMasterSchemaUpdateOpen}
        onClose={() => setIsMasterSchemaUpdateOpen(false)}
        gameId={spokeGameId}
        schemaIdHint={activeWs?.schema_id || null}
        spokeName={activeWs?.name || null}
        status={masterSchemaStatus}
        onOpenVisualStudio={() => {
          setIsMasterSchemaUpdateOpen(false);
          try {
            sessionStorage.setItem("sanctuary_open_live_schema_editor", "1");
          } catch { }
          setTab("schemas");
        }}
      />
      <ServerHealthSidePanel
        isOpen={healthOpen}
        onClose={() => setHealthOpen(false)}
        stats={stats}
        isKeepers={false}
      />
      <SanctuaryAlertsSidePanel
        isOpen={isAlertsOpen}
        onClose={() => setIsAlertsOpen(false)}
        tableName="keeper_system_broadcasts"
        wayfinderHubMode={true}
        onCopyTemplateToPost={handleCopyKeeperTemplate}
      />
      {userId && (
        <WayfinderKeeperSidePanel
          isOpen={isKeeperSupportOpen}
          onClose={() => setIsKeeperSupportOpen(false)}
          userId={userId}
        />
      )}

      <Suspense fallback={null}>
        {isAuditDrawerOpen && (
          <AuditLogViewer
            isSidePanel={true}
            isOpen={isAuditDrawerOpen}
            onClose={() => setIsAuditDrawerOpen(false)}
            viewerScope="wayfinder"
          />
        )}
        {viewingPost && (
          <MasonPostViewer
            post={viewingPost}
            onClose={() => setViewingPost(null)}
            userId={userId || "wayfinder"}
            onOpenMasonProfile={onOpenMasonProfile}
            onCopyTemplateToPost={(p) => {
              setViewingPost(null);
              handleCopyKeeperTemplate(p);
            }}
          />
        )}
      </Suspense>

      <TicketDossierSidePanel
        isOpen={Boolean(selectedTicket)}
        onClose={() => setSelectedTicket(null)}
        ticket={selectedTicket}
        tableName="sanctuary_tickets"
        canReply={true}
        currentUserId={userId}
        availableActions={["RESOLVED", "REJECTED", "PENDING"]}
        onEditMetadata={(hashOrId) => {
          setSelectedTicket(null);
          if (onOpenMetadataEditor) onOpenMetadataEditor(hashOrId);
        }}
        onClaim={async () => {
          const updated = await claimOrReleaseHubTicket({
            ticket: selectedTicket,
            currentUserId: userId,
            claim: true,
            actorRole: "wayfinder",
            t,
          });
          if (updated) {
            setSelectedTicket(updated);
            refreshWayfinderDashboard();
          }
        }}
        onRelease={async () => {
          const updated = await claimOrReleaseHubTicket({
            ticket: selectedTicket,
            currentUserId: userId,
            claim: false,
            t,
          });
          if (updated) {
            setSelectedTicket(updated);
            refreshWayfinderDashboard();
          }
        }}
        onReplyAdded={() => refreshWayfinderDashboard()}
        onTakeAction={async (actionType, reason) => {
          const ok = await executeHubTicketAction({
            ticket: selectedTicket,
            actionType,
            reason,
            actorRole: "wayfinder",
            t,
          });
          if (ok) {
            setSelectedTicket(null);
            refreshWayfinderDashboard();
          }
        }}
      />

      <CommandMalwareManifestSidePanel
        isOpen={Boolean(selectedManifest)}
        onClose={() => setSelectedManifest(null)}
        manifest={selectedManifest}
        onCompleted={refreshWayfinderDashboard}
        onOpenManualFlag={
          onOpenManualFlag
            ? () => onOpenManualFlag(selectedManifest?.detected_hash || "")
            : undefined
        }
        onOpenFullMalware={() => setTab("oversight_reports")}
      />

      <CommandComplianceReviewSidePanel
        isOpen={Boolean(selectedComplianceMod)}
        onClose={() => setSelectedComplianceMod(null)}
        modItem={selectedComplianceMod}
        onCompleted={refreshWayfinderDashboard}
        onOpenMetadataEditor={onOpenMetadataEditor}
        onOpenFullCompliance={() => {
          if (setComplianceFilter) setComplianceFilter("overview");
          setTab("compliance");
        }}
      />

      <CommandReportResolutionSidePanel
        isOpen={Boolean(selectedReport)}
        onClose={() => setSelectedReport(null)}
        report={selectedReport}
        onCompleted={refreshWayfinderDashboard}
        onOpenFullReports={() => setTab("reports")}
      />

      <MasonApplicationReviewSidePanel
        application={selectedMasonApp}
        isOpen={Boolean(selectedMasonApp)}
        onClose={() => setSelectedMasonApp(null)}
        onReviewed={() => {
          loadPendingMasonApps();
          refreshWayfinderDashboard();
        }}
      />

      <SpokeStaffApplicationReviewSidePanel
        application={selectedStaffApp}
        isOpen={Boolean(selectedStaffApp)}
        onClose={() => setSelectedStaffApp(null)}
        onReviewed={() => {
          loadPendingMasonApps();
          refreshWayfinderDashboard();
        }}
      />

      <DmcaAllNoticesSidePanel
        isOpen={Boolean(allDmcaLane)}
        onClose={() => setAllDmcaLane(null)}
        initialLane={allDmcaLane || "urgent"}
        notices={snapshot.dmcaNotices || []}
        resolvedTargetsMap={snapshot.dmcaResolvedTargetsMap || {}}
        gamesMap={snapshot.dmcaGamesMap || {}}
        onSelectNotice={setSelectedDmcaNotice}
        onRefresh={refreshWayfinderDashboard}
      />

      <SpokeInfractionDossierSidePanel
        infraction={selectedInfraction}
        isOpen={Boolean(selectedInfraction)}
        onClose={() => setSelectedInfraction(null)}
        onAcknowledge={handleAcknowledgeInfraction}
        acknowledgingId={acknowledgingId}
        prefetchedDmcaNotices={snapshot.dmcaNotices || []}
        prefetchedResolvedTargetsMap={snapshot.dmcaResolvedTargetsMap || {}}
        prefetchedGamesMap={snapshot.dmcaGamesMap || {}}
        onDmcaTriageCompleted={refreshWayfinderDashboard}
      />

      <DmcaNoticeReviewSidePanel
        notice={selectedDmcaNotice}
        isOpen={Boolean(selectedDmcaNotice)}
        onClose={() => setSelectedDmcaNotice(null)}
        resolvedTargetsMap={snapshot.dmcaResolvedTargetsMap || {}}
        gamesMap={snapshot.dmcaGamesMap || {}}
        onRefresh={refreshWayfinderDashboard}
        onTriageCompleted={refreshWayfinderDashboard}
      />
    </CommandScreenLayout>
  );
}
