import { useState, useEffect, useCallback } from "react";
import { supabase } from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { isLocalSandboxWorkspace } from "../../utils/externalWorkspaces";
import { SanctuaryAlertsSidePanel } from "../../side-panels/SanctuaryAlertsSidePanel";
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import {
  MasonDmcaClaimCard,
  MasonDmcaDisputeSidePanel,
  fetchMasonDmcaNotices,
  isMasonDmcaNoticeActive,
  type MasonDmcaNoticeRecord,
} from "../../side-panels/MasonDmcaDisputeSidePanel";
import {
  MasonComplianceAppealSidePanel,
  MasonComplianceFlagCard,
  fetchMasonComplianceFlags,
  isMasonComplianceFlagActive,
  type MasonComplianceFlagRecord,
} from "../../side-panels/MasonComplianceAppealSidePanel";
import {
  MasonVerificationApplicationSidePanel,
  getMasonProofStatusMeta,
} from "../../side-panels/MasonVerificationApplicationSidePanel";
import {
  fetchMyMasonApplicationState,
  type MasonVerificationApplication,
} from "../../utils/masonVerificationClient";
import { stripMarkdown, EmptyState, openModDossier, VAULT_CHIP_CLASS } from "../../shared";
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
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../../shared-components/ContextMenu";
import { formatSanctuaryDate } from "../../utils/dateUtils";
import { isDesktop } from "../../utils/envUtils";
import { escapePostgrestFilterValue } from "../../utils/postgrestUtils";
import {
  getHubCommandCache,
  setHubCommandCache,
  isTicketOpenStatus,
  filterMasonBugTickets,
  executeHubTicketAction,
  claimOrReleaseHubTicket,
} from "../../utils/hubCommandCache";
import { NEXUS_ELIGIBLE_MOD_STATUSES } from "../../utils/nexusCatalogStats";

interface MasonCommandSnapshot {
  stats: {
    artifacts: number;
    collections: number;
    posts: number;
    replies: number;
    bugs: number;
    support: number;
    followers: number;
    blueprints: number;
    chameleons: number;
    lexicons: number;
    templates: number;
    flaggedAssets: number;
  };
  broadcasts: any[];
  urgentBroadcast: any | null;
  hasActiveUrgentAlert?: boolean;
  recentBugs: any[];
  recentArtifacts: any[];
  recentPosts: any[];
  recentStudioAssets: any[];
  dmcaNotices?: MasonDmcaNoticeRecord[];
  complianceFlags?: MasonComplianceFlagRecord[];
}

const DEFAULT_MASON_SNAPSHOT: MasonCommandSnapshot = {
  stats: {
    artifacts: 0,
    collections: 0,
    posts: 0,
    replies: 0,
    bugs: 0,
    support: 0,
    followers: 0,
    blueprints: 0,
    chameleons: 0,
    lexicons: 0,
    templates: 0,
    flaggedAssets: 0,
  },
  broadcasts: [],
  urgentBroadcast: null,
  recentBugs: [],
  recentArtifacts: [],
  recentPosts: [],
  recentStudioAssets: [],
  dmcaNotices: [],
  complianceFlags: [],
};

function normalizeMasonSnapshot(
  raw?: Partial<MasonCommandSnapshot> | null
): MasonCommandSnapshot {
  if (!raw || typeof raw !== "object") return DEFAULT_MASON_SNAPSHOT;
  return {
    ...DEFAULT_MASON_SNAPSHOT,
    ...raw,
    stats: {
      ...DEFAULT_MASON_SNAPSHOT.stats,
      ...(raw.stats && typeof raw.stats === "object" ? raw.stats : {}),
    },
    broadcasts: Array.isArray(raw.broadcasts) ? raw.broadcasts : [],
    recentBugs: Array.isArray(raw.recentBugs) ? raw.recentBugs : [],
    recentArtifacts: Array.isArray(raw.recentArtifacts) ? raw.recentArtifacts : [],
    recentPosts: Array.isArray(raw.recentPosts) ? raw.recentPosts : [],
    recentStudioAssets: Array.isArray(raw.recentStudioAssets) ? raw.recentStudioAssets : [],
    dmcaNotices: Array.isArray(raw.dmcaNotices) ? raw.dmcaNotices : [],
    complianceFlags: Array.isArray(raw.complianceFlags) ? raw.complianceFlags : [],
  };
}

export function MasonCommandScreen({
  onNavigate,
  masonId,
  masonName,
  isVerifiedMason = false,
  session,
  onOpenRecentReplies,
  onOpenSupportDesk,
  onOpenNotepad,
  onOpenCreatorSettings,
  onViewProfile,
  setViewingPost,
  onOpenMetadataEditor,
}: any) {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const dateFormat = useStore((s) => s.dateFormat);
  const modList = useStore((s) => s.modList);

  const userId = session?.user?.id || "";
  const isLocalSandbox = isLocalSandboxWorkspace(activeWorkspaceId);
  const cacheScope = `${activeWorkspaceId || "global"}:${userId}:${masonId || "local"}:${isVerifiedMason ? "v" : "u"}`;

  const [snapshot, setSnapshot] = useState<MasonCommandSnapshot>(() =>
    normalizeMasonSnapshot(getHubCommandCache<MasonCommandSnapshot>("mason", cacheScope))
  );
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const [selectedBugTicket, setSelectedBugTicket] = useState<any | null>(null);
  const [selectedDmcaNotice, setSelectedDmcaNotice] =
    useState<MasonDmcaNoticeRecord | null>(null);
  const [selectedComplianceFlag, setSelectedComplianceFlag] =
    useState<MasonComplianceFlagRecord | null>(null);
  const [isApplyMasonOpen, setIsApplyMasonOpen] = useState(false);
  const [myMasonApp, setMyMasonApp] =
    useState<MasonVerificationApplication | null>(null);

  const loadMyMasonApp = useCallback(() => {
    if (isLocalSandbox || isVerifiedMason || !userId) {
      setMyMasonApp(null);
      return;
    }
    fetchMyMasonApplicationState()
      .then((res) => {
        if (res) {
          setMyMasonApp(
            res.latest_application && res.latest_application.status !== "withdrawn"
              ? res.latest_application
              : null
          );
        }
      })
      .catch(() => {});
  }, [isVerifiedMason, userId]);

  useEffect(() => {
    loadMyMasonApp();
    const handler = () => loadMyMasonApp();
    window.addEventListener("sanctuary-mason-applications-updated", handler);
    return () => {
      window.removeEventListener("sanctuary-mason-applications-updated", handler);
    };
  }, [loadMyMasonApp]);

  const localSandboxCount = Array.isArray(modList) ? modList.length : 0;

  const refreshMasonDashboard = useCallback(async () => {
    const ownerIds = Array.from(new Set([masonId, userId].filter(Boolean)));
    const targetRoleTag = isVerifiedMason ? "{Mason}" : "{Citizen}";
    const nexusAuthorOrClauses = ownerIds
      .map((id) => escapePostgrestFilterValue(id))
      .filter(Boolean)
      .map((safeId) => `author_id.eq.${safeId}`);
    const safeMasonName = escapePostgrestFilterValue(masonName);
    if (safeMasonName) {
      nexusAuthorOrClauses.push(`author.ilike."${safeMasonName}"`);
    }

    const [
      broadcastsRes,
      urgentRes,
      ticketsRes,
      blueprintsRes,
      nexusAssetsRes,
      modsRes,
      collectionsRes,
      postsRes,
      followersRes,
      masonDmcaNotices,
      masonComplianceFlags,
    ] = await Promise.all([
      supabase
        .from("system_broadcasts")
        .select("*")
        .eq("is_active", true)
        .in("category", ["Update", "Info", "Event", "System"])
        .order("created_at", { ascending: false })
        .limit(12),
      supabase
        .from("system_broadcasts")
        .select("*")
        .eq("is_active", true)
        .in("is_pinned", ["true", "True", true] as any)
        .order("created_at", { ascending: false })
        .limit(8),
      supabase
        .from("sanctuary_tickets")
        .select("*")
        .order("created_at", { ascending: false }),
      ownerIds.length > 0
        ? supabase
            .from("blueprints")
            .select("id, name, game_version, created_at, downloads, is_public", { count: "exact" })
            .in("mason_id", ownerIds)
            .eq("compliance_tier", 0)
            .eq("has_pending_flag", false)
            .order("created_at", { ascending: false })
            .limit(4)
        : Promise.resolve({ data: [], count: 0 } as any),
      nexusAuthorOrClauses.length > 0
        ? supabase
            .from("nexus_assets")
            .select("id, name, description, asset_type, version, downloads, is_public, json_data, author, author_id, created_at")
            .or(nexusAuthorOrClauses.join(","))
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] } as any),
      isVerifiedMason && masonId
        ? supabase
            .from("mods")
            .select("id, name, description, latest_version, status, sub_type, category_override, updated_at, created_at", { count: "exact" })
            .eq("mason_id", masonId)
            .eq("compliance_tier", 0)
            .eq("has_pending_flag", false)
            .in("status", [...NEXUS_ELIGIBLE_MOD_STATUSES])
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], count: 0 } as any),
      isVerifiedMason && masonId
        ? supabase
            .from("collections")
            .select("id, name, set_type, status, created_at", { count: "exact" })
            .eq("mason_id", masonId)
            .eq("compliance_tier", 0)
            .eq("has_pending_flag", false)
            .order("created_at", { ascending: false })
            .limit(3)
        : Promise.resolve({ data: [], count: 0 } as any),
      isVerifiedMason && masonId
        ? supabase
            .from("mason_posts")
            .select("id, title, created_at", { count: "exact" })
            .eq("mason_id", masonId)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [], count: 0 } as any),
      isVerifiedMason && masonId
        ? supabase
            .from("mason_followers")
            .select("*", { count: "exact", head: true })
            .eq("mason_id", masonId)
        : Promise.resolve({ count: 0 } as any),
      userId
        ? fetchMasonDmcaNotices().catch(() => [] as MasonDmcaNoticeRecord[])
        : Promise.resolve([] as MasonDmcaNoticeRecord[]),
      userId
        ? fetchMasonComplianceFlags().catch(() => [] as MasonComplianceFlagRecord[])
        : Promise.resolve([] as MasonComplianceFlagRecord[]),
    ]);

    const matchesMasonAudience = (post: any) => {
      const aud = post?.target_audience;
      if (!aud || (Array.isArray(aud) && aud.length === 0)) return true;
      const arr = Array.isArray(aud) ? aud.map(String) : [String(aud)];
      return (
        arr.includes("All") ||
        arr.includes("Mason") ||
        arr.includes("{Mason}") ||
        arr.includes(targetRoleTag)
      );
    };

    const broadcasts = (broadcastsRes?.data || []).filter(matchesMasonAudience).slice(0, 3);
    const activeUrgentBroadcast = (urgentRes?.data || []).find(matchesMasonAudience) || null;
    let urgentBroadcast = activeUrgentBroadcast;
    const dismissedAlertId = sessionStorage.getItem("dismissedAlertId");
    if (urgentBroadcast && String(urgentBroadcast.id) === dismissedAlertId) {
      urgentBroadcast = null;
    }

    const allOpenTickets = (ticketsRes?.data || []).filter((tk: any) =>
      isTicketOpenStatus(tk.status)
    );
    const citizenSupportCount = userId
      ? allOpenTickets.filter((tk: any) => tk.author_id === userId).length
      : 0;

    const creatorMods = modsRes?.data || [];
    const modNamesById: Record<string, string> = {};
    const masonModIds: string[] = [];
    creatorMods.forEach((m: any) => {
      if (m.id) {
        masonModIds.push(m.id);
        if (m.name) modNamesById[m.id] = m.name;
      }
    });

    const openCreatorBugs = isVerifiedMason
      ? filterMasonBugTickets(allOpenTickets, {
          userId,
          masonId,
          masonModIds,
          modNamesById,
        })
      : [];

    const creatorPosts = postsRes?.data || [];
    const recentPosts = creatorPosts.slice(0, 3);

    const nexusAssets = nexusAssetsRes?.data || [];
    const chameleons = nexusAssets.filter(
      (a: any) => String(a.asset_type || "").toLowerCase() === "chameleon" || String(a.asset_type || "").toLowerCase() === "theme"
    );
    const lexicons = nexusAssets.filter(
      (a: any) => String(a.asset_type || "").toLowerCase() === "lexicon"
    );
    const templates = nexusAssets.filter(
      (a: any) => String(a.asset_type || "").toLowerCase() === "workbench_template"
    );

    const brokenOrFlaggedMods = creatorMods.filter((m: any) =>
      ["broken", "corrupted", "blacklisted", "quarantined"].includes(
        String(m.status || "").toLowerCase()
      )
    ).length;
    const outdatedNexus = nexusAssets.filter((a: any) => Boolean(a.json_data?.is_outdated)).length;

    const studioCards: any[] = [
      ...(blueprintsRes?.data || []).slice(0, 2).map((bp: any) => ({
        id: bp.id,
        title: bp.name || t("term_blueprint", "{Blueprint}"),
        subtitle: t("term_blueprint", "{Blueprint}"),
        description: bp.game_version
          ? `${t("version", "Version")} ${bp.game_version} • ${bp.downloads || 0} ${t("downloads", "Downloads")}`
          : t("published_blueprint_desc", "Published {Blueprint} loadout in {Nexus}."),
        created_at: bp.created_at,
        kind: "blueprint",
        targetTab: "nexus",
        icon: t("icon_map", "map"),
      })),
      ...nexusAssets.slice(0, 3).map((asset: any) => {
        const typeLower = String(asset.asset_type || "lexicon").toLowerCase();
        const isChameleon = typeLower === "chameleon" || typeLower === "theme";
        const isTemplate = typeLower === "workbench_template";
        return {
          id: asset.id,
          title: asset.name || t("unknown_asset", "Unknown Asset"),
          subtitle: isChameleon
            ? t("term_chameleon", "{Chameleon}")
            : isTemplate
              ? t("ql_templates", "Template")
              : t("term_lexicon", "{Lexicon}"),
          description: asset.version
            ? `${t("version", "Version")} ${asset.version} • ${asset.downloads || 0} ${t("downloads", "Downloads")}`
            : `${asset.downloads || 0} ${t("downloads", "Downloads")}`,
          created_at: asset.created_at,
          kind: typeLower,
          targetTab: isChameleon && isDesktop() ? "chameleons" : "nexus",
          icon: isChameleon
            ? t("icon_palette", "palette")
            : isTemplate
              ? t("icon_data_object", "data_object")
              : t("icon_translate", "translate"),
          is_outdated: Boolean(asset.json_data?.is_outdated),
        };
      }),
    ].slice(0, 3);

    const activeDmcaCount = (masonDmcaNotices || []).filter(
      isMasonDmcaNoticeActive
    ).length;
    const activeComplianceFlagCount = (masonComplianceFlags || []).filter(
      isMasonComplianceFlagActive
    ).length;

    const nextSnapshot: MasonCommandSnapshot = {
      stats: {
        artifacts: modsRes?.count ?? creatorMods.length,
        collections: collectionsRes?.count ?? (collectionsRes?.data?.length || 0),
        posts: postsRes?.count ?? creatorPosts.length,
        replies: 0,
        bugs: openCreatorBugs.length,
        support: citizenSupportCount,
        followers: followersRes?.count || 0,
        blueprints: blueprintsRes?.count ?? (blueprintsRes?.data?.length || 0),
        chameleons: chameleons.length,
        lexicons: lexicons.length,
        templates: templates.length,
        flaggedAssets:
          brokenOrFlaggedMods +
          outdatedNexus +
          activeDmcaCount +
          activeComplianceFlagCount,
      },
      broadcasts,
      urgentBroadcast,
      hasActiveUrgentAlert: Boolean(activeUrgentBroadcast),
      recentBugs: openCreatorBugs.slice(0, 3),
      recentArtifacts: creatorMods.slice(0, 3),
      recentPosts,
      recentStudioAssets: studioCards,
      dmcaNotices: masonDmcaNotices || [],
      complianceFlags: masonComplianceFlags || [],
    };

    setSnapshot(nextSnapshot);
    setHubCommandCache("mason", cacheScope, nextSnapshot);
  }, [cacheScope, isVerifiedMason, masonId, masonName, t, userId]);

  useEffect(() => {
    const cached = getHubCommandCache<MasonCommandSnapshot>("mason", cacheScope);
    if (cached) setSnapshot(normalizeMasonSnapshot(cached));
    refreshMasonDashboard();
  }, [cacheScope, refreshMasonDashboard]);

  useEffect(() => {
    const handleCatalogRefresh = () => {
      refreshMasonDashboard();
    };
    window.addEventListener("sanctuary-compliance-updated", handleCatalogRefresh);
    window.addEventListener("sanctuary-content-flagged", handleCatalogRefresh);
    return () => {
      window.removeEventListener("sanctuary-compliance-updated", handleCatalogRefresh);
      window.removeEventListener("sanctuary-content-flagged", handleCatalogRefresh);
    };
  }, [refreshMasonDashboard]);

  const {
    stats = DEFAULT_MASON_SNAPSHOT.stats,
    broadcasts = [],
    urgentBroadcast = null,
    recentBugs = [],
    recentArtifacts = [],
    recentPosts = [],
    recentStudioAssets = [],
  } = snapshot || DEFAULT_MASON_SNAPSHOT;
  const dmcaNotices = snapshot.dmcaNotices || [];
  const activeDmcaNotices = dmcaNotices.filter(isMasonDmcaNoticeActive);
  const visibleDmcaNotices = (
    activeDmcaNotices.length > 0 ? activeDmcaNotices : dmcaNotices
  ).slice(0, 3);
  const complianceFlags = snapshot.complianceFlags || [];
  const activeComplianceFlags = complianceFlags.filter(isMasonComplianceFlagActive);
  const visibleComplianceFlags = (
    activeComplianceFlags.length > 0 ? activeComplianceFlags : complianceFlags
  ).slice(0, 3);
  const totalNexusAndAesthetics =
    stats.blueprints + stats.chameleons + stats.lexicons + stats.templates;

  return (
    <CommandScreenLayout>
      {/* 1. TOP STAT TILES */}
      <CommandScreenStats>
        {urgentBroadcast ? (
          <AlertStatTile
            key="urgent-alert"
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
        ) : isVerifiedMason ? (
          <DashboardStatTile
            key="mason-mods"
            icon={t("icon_deployed_code", "deployed_code")}
            value={stats.artifacts}
            label={t("term_mods", "{Mods}")}
            colorClass={stats.flaggedAssets > 0 ? "text-[var(--warning)]" : "theme-text-accent"}
            onClick={() => onNavigate("sandbox")}
            tooltipTitle={t("term_mods", "{Mods}")}
            tooltipSubtitle={t(
              "cmd_tile_mason_mods_hover",
              "Open {Mod} Creation Studio, metadata records, and signed release pipelines."
            )}
          />
        ) : (
          <DashboardStatTile
            key="citizen-sandbox"
            icon={t("icon_handyman", "handyman")}
            value={localSandboxCount}
            label={t("filter_dev", "Sandbox")}
            colorClass="theme-text-accent"
            onClick={() => onNavigate("sandbox")}
            tooltipTitle={t("filter_dev", "Sandbox")}
            tooltipSubtitle={t(
              "cmd_tile_sandbox_hover",
              "Build and test local {mods} inside your personal Sandbox workspace."
            )}
          />
        )}

        {isVerifiedMason ? (
          <>
            <DashboardStatTile
              key="mason-bugs"
              icon={t("icon_bug_report", "bug_report")}
              value={stats.bugs}
              label={t("open_bug_reports", "Bug Reports")}
              colorClass={stats.bugs > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
              onClick={() => {
                if (recentBugs[0]) {
                  setSelectedBugTicket(recentBugs[0]);
                } else {
                  onNavigate("bug_reports");
                }
              }}
              tooltipTitle={t("open_bug_reports", "Bug Reports")}
              tooltipSubtitle={
                recentBugs[0]?.subject ||
                t(
                  "cmd_tile_mason_bugs_hover",
                  "Inspect Tier 0 {Lab} telemetry capsules and reproducible bug reports."
                )
              }
            />
            <DashboardStatTile
              key="mason-posts"
              icon={t("icon_edit_document", "edit_document")}
              value={stats.posts}
              label={t("tab_posts", "{Dispatches}")}
              colorClass="theme-text-accent"
              onClick={() => onNavigate("posts")}
              tooltipTitle={t("tab_posts", "{Dispatches}")}
              tooltipSubtitle={t(
                "cmd_tile_mason_posts_hover",
                "Publish structured release notes, changelogs, and patch advisories."
              )}
            />
            <DashboardStatTile
              key="mason-nexus"
              icon={t("icon_hub", "hub")}
              value={totalNexusAndAesthetics}
              label={t("nexus_and_aesthetics", "{Nexus} & Aesthetics")}
              colorClass="theme-text-accent"
              onClick={() => onNavigate("nexus")}
              tooltipTitle={t("nexus_and_aesthetics", "{Nexus} & Aesthetics")}
              tooltipSubtitle={t(
                "cmd_tile_mason_nexus_hover",
                "Manage published {Blueprints}, Creation Kits, Config Templates, {Chameleons}, and {Lexicons}."
              )}
            />
            <DashboardStatTile
              key="mason-support"
              icon={t("icon_confirmation_number", "confirmation_number")}
              value={stats.support}
              label={t("support_tickets", "Support Tickets")}
              colorClass="theme-text-accent"
              onClick={() => onOpenSupportDesk && onOpenSupportDesk()}
              tooltipTitle={t("support_tickets", "Support Tickets")}
              tooltipSubtitle={t(
                "cmd_tile_support_hover",
                "View active support threads, diagnostics, and creator help tickets."
              )}
            />
          </>
        ) : (
          <>
            <DashboardStatTile
              key="citizen-blueprints"
              icon={t("icon_map", "map")}
              value={stats.blueprints}
              label={t("term_blueprints", "{Blueprints}")}
              colorClass="theme-text-accent"
              onClick={() => onNavigate("nexus")}
              tooltipTitle={t("term_blueprints", "{Blueprints}")}
              tooltipSubtitle={t(
                "cmd_tile_citizen_bp_hover",
                "Share and manage community {Blueprints} published to {Nexus}."
              )}
            />
            <DashboardStatTile
              key="citizen-chameleons"
              icon={t("icon_palette", "palette")}
              value={stats.chameleons}
              label={t("term_chameleons", "{Chameleons}")}
              colorClass="theme-text-accent"
              onClick={() => (isDesktop() ? onNavigate("chameleons") : onNavigate("nexus"))}
              tooltipTitle={t("term_chameleons", "{Chameleons}")}
              tooltipSubtitle={t(
                "cmd_tile_chameleons_hover",
                "Design and publish custom Liquid Glass {Chameleons} in Theme Forge."
              )}
            />
            <DashboardStatTile
              key="citizen-lexicons"
              icon={t("icon_translate", "translate")}
              value={stats.lexicons}
              label={t("term_lexicons", "{Lexicons}")}
              colorClass="theme-text-accent"
              onClick={() => onNavigate("nexus")}
              tooltipTitle={t("term_lexicons", "{Lexicons}")}
              tooltipSubtitle={t(
                "cmd_tile_lexicons_hover",
                "Author and share community translations and thematic {Lexicon} packs."
              )}
            />
            <DashboardStatTile
              key="citizen-support"
              icon={t("icon_confirmation_number", "confirmation_number")}
              value={stats.support}
              label={t("support_tickets", "Support Tickets")}
              colorClass="theme-text-accent"
              onClick={() => onOpenSupportDesk && onOpenSupportDesk()}
              tooltipTitle={t("support_tickets", "Support Tickets")}
              tooltipSubtitle={t(
                "cmd_tile_support_hover",
                "View active support threads, diagnostics, and creator help tickets."
              )}
            />
          </>
        )}
      </CommandScreenStats>

      {/* 2. BODY */}
      <CommandScreenBody>
        <CommandScreenMain>
          {/* Citizen -> Verified {Mason} Zero-PII Verification Banner & Live Tracker */}
          {!isLocalSandbox && !isVerifiedMason && Boolean(userId) && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_verified_user", "verified_user")}
                iconColorClass={
                  myMasonApp?.status === "pending"
                    ? "text-[var(--accent)]"
                    : "text-[var(--warning)]"
                }
                title={t(
                  "mason_verification_section_heading",
                  "Verified {Mason} Clearance"
                )}
                subtitle={t(
                  "mason_verification_section_sub",
                  "Prove creator ownership with Zero PII to unlock {Nexus} publishing, Comm-Link {Dispatches}, and public {Mason} profiles"
                )}
              />
              <div className="sa-card-grid w-full">
                {(() => {
                  const isPendingApp = myMasonApp?.status === "pending";
                  const isRejectedApp = myMasonApp?.status === "rejected";
                  const proofMeta = getMasonProofStatusMeta(
                    myMasonApp?.proof_check_status,
                    t
                  );
                  return (
                    <UniversalCard
                      layout="vertical"
                      statusColor={isPendingApp ? "var(--accent)" : "var(--warning)"}
                      icon={
                        isPendingApp
                          ? t("icon_hourglass_top", "hourglass_top")
                          : isRejectedApp
                            ? t("icon_rate_review", "rate_review")
                            : t("icon_verified_user", "verified_user")
                      }
                      bannerTopLabel={
                        isPendingApp
                          ? t("mason_app_status_pending", "Pending Oversight Review")
                          : isRejectedApp
                            ? t("mason_app_status_feedback", "Action Needed")
                            : t("mason_apply_hero_overline", "Zero-PII Creator Clearance")
                      }
                      bannerTopRightLabel={
                        myMasonApp?.updated_at
                          ? formatSanctuaryDate(myMasonApp.updated_at, dateFormat)
                          : t("zero_pii_badge", "Zero PII")
                      }
                      title={
                        isPendingApp
                          ? `${myMasonApp?.requested_mason_name} — ${t("pending", "Pending")}`
                          : isRejectedApp
                            ? `${myMasonApp?.requested_mason_name} — ${t("mason_app_revise_title", "Revise Proof")}`
                            : t("mason_apply_cta_card_title", "Apply for Verified {Mason}")
                      }
                      subtitle={
                        isPendingApp
                          ? myMasonApp?.application_mode === "claim_unlinked"
                            ? t("mason_apply_mode_claim", "Claim Unlinked {Mason}")
                            : t("mason_apply_mode_new", "New {Mason} Handle")
                          : t(
                              "mason_apply_cta_card_sub",
                              "FIDO2 Passkey + Cryptographic Challenge Token"
                            )
                      }
                      onClick={() => setIsApplyMasonOpen(true)}
                      badges={
                        myMasonApp ? (
                          <span className={VAULT_CHIP_CLASS}>
                            <span
                              className={`material-symbols-outlined !text-[12px] ${proofMeta.textColorClass}`}
                            >
                              {proofMeta.icon}
                            </span>
                            <span className={proofMeta.textColorClass}>
                              {proofMeta.label}
                            </span>
                          </span>
                        ) : (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                              {t("icon_shield_lock", "shield_lock")}
                            </span>
                            <span className="text-[var(--warning)]">
                              {t("zero_pii_badge", "Zero PII")}
                            </span>
                          </span>
                        )
                      }
                      footer={
                        <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1 ml-auto">
                          {isPendingApp
                            ? t("mason_apply_btn_inspect_status", "Inspect / Update Proof")
                            : isRejectedApp
                              ? t("mason_apply_btn_resubmit", "Review Feedback & Resubmit")
                              : t("mason_apply_btn_start", "Start Verification")}
                          <span className="material-symbols-outlined !text-[12px]">
                            {t("icon_arrow_forward", "arrow_forward")}
                          </span>
                        </span>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-3 leading-relaxed">
                        {isRejectedApp && myMasonApp?.review_notes
                          ? myMasonApp.review_notes
                          : isPendingApp
                            ? myMasonApp?.proof_check_detail ||
                              t(
                                "mason_app_pending_card_desc",
                                "Your Zero-PII ownership proof is queued for Spoke Oversight 1-click verification."
                              )
                            : t(
                                "mason_apply_cta_card_desc",
                                "Register a brand-new {Mason} handle or claim your existing unlinked catalog {Mods} using a cryptographic manifest/repo token, public creator bio code, or Sandbox SHA-256 DNA."
                              )}
                      </p>
                    </UniversalCard>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Active / Recent Compliance Flags & Appeals on Linked Mason Assets */}
          {visibleComplianceFlags.length > 0 && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_policy", "policy")}
                iconColorClass={
                  activeComplianceFlags.length > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
                title={t(
                  "mason_compliance_flags_heading",
                  "Compliance Flags & Appeals"
                )}
                subtitle={t(
                  "mason_compliance_flags_sub",
                  "Inspect compliance flags on your linked {Mods} or submit an appeal directly to Oversight"
                )}
              />
              <div className="sa-card-grid w-full">
                {visibleComplianceFlags.map((flagItem) => (
                  <MasonComplianceFlagCard
                    key={flagItem.mod_id}
                    item={flagItem}
                    onSelect={setSelectedComplianceFlag}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Active / Recent DMCA & Copyright Claims on Linked Mason Assets */}
          {visibleDmcaNotices.length > 0 && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_gavel", "gavel")}
                iconColorClass={
                  activeDmcaNotices.length > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
                title={t(
                  "mason_dmca_section_heading",
                  "DMCA & Copyright Claims"
                )}
                subtitle={t(
                  "mason_dmca_section_sub",
                  "Inspect statutory copyright claims on your {Mods} or file an in-app 17 U.S.C. § 512(g)(3) counter-notice"
                )}
              />
              <div className="sa-card-grid w-full">
                {visibleDmcaNotices.map((dmcaItem) => (
                  <MasonDmcaClaimCard
                    key={dmcaItem.id}
                    notice={dmcaItem}
                    onSelect={setSelectedDmcaNotice}
                  />
                ))}
              </div>
            </div>
          )}

          {/* System Broadcasts */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_satellite_alt", "satellite_alt")}
              title={t("wf_tab_dispatch", "{Dispatches}")}
              subtitle={t("mason_broadcasts_sub", "Platform Advisories & Creator Updates")}
              onJump={() => setIsAlertsOpen(true)}
              jumpTooltip={t("sanctuary_alerts", "Sanctuary Alerts")}
            />
            <SystemBroadcastsGrid broadcasts={broadcasts} setViewingPost={setViewingPost} />
          </div>

          {/* Verified Mason: Open Bug Reports -> Opens TicketDossierSidePanel Directly */}
          {isVerifiedMason && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_bug_report", "bug_report")}
                iconColorClass={stats.bugs > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"}
                title={t("open_bug_reports", "Bug Reports")}
                subtitle={t("mason_bugs_sub", "Click any report to inspect diagnostics and reply in-drawer")}
                onJump={() => onNavigate("bug_reports")}
                jumpTooltip={`${t("open_bug_reports", "Bug Reports")} (${stats.bugs})`}
              />
              {recentBugs.length > 0 ? (
                <div className="sa-card-grid w-full">
                  {recentBugs.map((bug: any) => (
                    <UniversalCard
                      key={bug.id}
                      layout="vertical"
                      icon={t("icon_bug_report", "bug_report")}
                      title={bug.title || t("untitled", "Untitled")}
                      subtitle={bug.target_mod_name || t("artifact", "{Mod}")}
                      bannerTopLabel={String(bug.status || "OPEN").toUpperCase()}
                      bannerTopRightLabel={formatSanctuaryDate(bug.created_at, dateFormat)}
                      onClick={() => setSelectedBugTicket(bug)}
                      onContextMenu={(e) => {
                        const menuItems: SanctuaryContextMenuItem[] = [
                          {
                            label: t("view_ticket", "Inspect Ticket"),
                            icon: t("icon_receipt_long", "receipt_long"),
                            onClick: () => setSelectedBugTicket(bug),
                          },
                          ...(bug.target_mod_id || bug.metadata?.target_mod_id
                            ? [
                                {
                                  label: t("edit_metadata", "Edit {Mod} Metadata"),
                                  icon: t("icon_edit_note", "edit_note"),
                                  onClick: () =>
                                    onOpenMetadataEditor &&
                                    onOpenMetadataEditor(
                                      bug.target_mod_id || bug.metadata?.target_mod_id
                                    ),
                                },
                              ]
                            : []),
                          {
                            label: t("open_reports_section", "Open All Bug Reports"),
                            icon: t("icon_open_in_new", "open_in_new"),
                            onClick: () => onNavigate("bug_reports"),
                          },
                        ];
                        openSanctuaryContextMenu(e, menuItems);
                      }}
                      badges={
                        <>
                          <span className={`${VAULT_CHIP_CLASS} !text-[var(--danger)] !border-[color-mix(in_srgb,var(--danger)_35%,transparent)]`}>
                            <span className="material-symbols-outlined !text-[12px]">
                              {t("icon_bug_report", "bug_report")}
                            </span>
                            <span>{String(bug.status || "OPEN").toUpperCase()}</span>
                          </span>
                          {bug.target_mod_name && (
                            <span className={VAULT_CHIP_CLASS}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                {t("icon_extension", "extension")}
                              </span>
                              <span className="truncate max-w-[140px]">{bug.target_mod_name}</span>
                            </span>
                          )}
                        </>
                      }
                      footer={
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[10px] font-black text-[var(--subtext)] opacity-60">
                            {formatSanctuaryDate(bug.created_at, dateFormat)}
                          </span>
                          <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            {t("view_ticket", "Inspect")}
                            <span className="material-symbols-outlined !text-[12px]">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </span>
                        </div>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                        {bug.description || t("no_description", "No description provided.")}
                      </p>
                    </UniversalCard>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={t("icon_check_circle", "check_circle")}
                  title={t("no_open_bug_reports", "Zero Open {Mod} Bug Reports")}
                />
              )}
            </div>
          )}

          {/* Verified Mason: Recent {Mods} -> Opens SharedMetadataEditorSidePanel Directly */}
          {isVerifiedMason && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_deployed_code", "deployed_code")}
                title={t("recent_mods_heading", "Recent {Mods}")}
                subtitle={t("mason_recent_mods_sub", "Click any {mod} to edit cloud metadata directly")}
                onJump={() => onNavigate("sandbox")}
                jumpTooltip={`${t("term_mods", "{Mods}")} (${stats.artifacts})`}
              />
              {recentArtifacts.length > 0 ? (
                <div className="sa-card-grid w-full">
                  {recentArtifacts.map((art: any) => {
                    const stLower = String(art.status || "verified").toLowerCase();
                    const isWarn = ["under_review", "pending", "unverified"].includes(stLower);
                    const isBroken = ["broken", "corrupted", "blacklisted"].includes(stLower);
                    return (
                      <UniversalCard
                        key={art.id}
                        layout="vertical"
                        icon={t("icon_deployed_code", "deployed_code")}
                        title={art.name || t("untitled", "Untitled")}
                        subtitle={art.sub_type || art.category_override || t("artifact", "{Mod}")}
                        bannerTopLabel={art.latest_version || "1.0.0"}
                        bannerTopRightLabel={formatSanctuaryDate(
                          art.updated_at || art.created_at,
                          dateFormat
                        )}
                        onClick={() => onOpenMetadataEditor && onOpenMetadataEditor(art.id)}
                        onContextMenu={(e) =>
                          openSanctuaryContextMenu(e, [
                            {
                              label: t("edit_metadata", "Edit Metadata"),
                              icon: t("icon_edit_note", "edit_note"),
                              onClick: () => onOpenMetadataEditor && onOpenMetadataEditor(art.id),
                            },
                            {
                              label: t("open_dossier", "Open {Mod} Dossier"),
                              icon: t("icon_info", "info"),
                              onClick: () => openModDossier({ ...art, isNexusView: true }),
                            },
                            {
                              label: t("open_in_workshop", "Open {Mods} Workspace"),
                              icon: t("icon_open_in_new", "open_in_new"),
                              onClick: () => onNavigate("sandbox"),
                            },
                          ])
                        }
                        badges={
                          <>
                            <span
                              className={`${VAULT_CHIP_CLASS} ${
                                isBroken
                                  ? "!text-[var(--danger)] !border-[color-mix(in_srgb,var(--danger)_35%,transparent)]"
                                  : isWarn
                                    ? "!text-[var(--warning)] !border-[color-mix(in_srgb,var(--warning)_35%,transparent)]"
                                    : "!text-[var(--success)] !border-[color-mix(in_srgb,var(--success)_35%,transparent)]"
                              }`}
                            >
                              <span className="material-symbols-outlined !text-[12px]">
                                {isBroken
                                  ? t("icon_error", "error")
                                  : isWarn
                                    ? t("icon_schedule", "schedule")
                                    : t("icon_verified", "verified")}
                              </span>
                              <span>{stLower.replace(/_/g, " ")}</span>
                            </span>
                            {art.latest_version && (
                              <span className={VAULT_CHIP_CLASS}>{art.latest_version}</span>
                            )}
                          </>
                        }
                        footer={
                          <div className="flex items-center justify-between w-full">
                            <span className="text-[10px] font-black text-[var(--subtext)] opacity-60">
                              {formatSanctuaryDate(art.updated_at || art.created_at, dateFormat)}
                            </span>
                            <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              {t("edit_metadata", "Edit Metadata")}
                              <span className="material-symbols-outlined !text-[12px]">
                                {t("icon_edit_note", "edit_note")}
                              </span>
                            </span>
                          </div>
                        }
                      >
                        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                          {art.description
                            ? stripMarkdown(art.description)
                            : t("no_description", "No description provided.")}
                        </p>
                      </UniversalCard>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  icon={t("icon_deployed_code", "deployed_code")}
                  title={t("no_published_mods_yet", "No Published {Mods} Yet")}
                />
              )}
            </div>
          )}

          {/* Verified Mason: Recent {Dispatches} -> Opens MasonPostViewer Directly */}
          {isVerifiedMason && (
            <div className="flex flex-col gap-4">
              <CommandScreenSectionHeading
                icon={t("icon_edit_document", "edit_document")}
                title={t("mason_recent_dispatches_heading", "Recent {Dispatches}")}
                subtitle={t(
                  "mason_recent_dispatches_sub",
                  "One-way creator updates & release broadcasts — {Citizen} issues route through Support Tickets"
                )}
                onJump={() => onNavigate("posts")}
                jumpTooltip={`${t("tab_posts", "{Dispatches}")} (${stats.posts})`}
              />
              {recentPosts.length > 0 ? (
                <div className="sa-card-grid w-full">
                  {recentPosts.map((postItem: any) => (
                    <UniversalCard
                      key={postItem.id}
                      layout="vertical"
                      icon={t("icon_cell_tower", "cell_tower")}
                      title={postItem.title || t("tab_posts", "{Dispatch}")}
                      subtitle={postItem.category || t("comm_link", "Comm-Link")}
                      bannerTopLabel={postItem.category || t("comm_link", "Comm-Link")}
                      bannerTopRightLabel={formatSanctuaryDate(postItem.created_at, dateFormat)}
                      onClick={() => setViewingPost && setViewingPost(postItem)}
                      footer={
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[10px] font-black text-[var(--subtext)] opacity-60">
                            {formatSanctuaryDate(postItem.created_at, dateFormat)}
                          </span>
                          <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            {t("btn_view", "View")}
                            <span className="material-symbols-outlined !text-[12px]">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </span>
                        </div>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                        {stripMarkdown(postItem.description || postItem.content || "")}
                      </p>
                    </UniversalCard>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={t("icon_edit_document", "edit_document")}
                  title={t("no_posts", "No Community Posts Found")}
                />
              )}
            </div>
          )}

          {/* Creator Studio, {Nexus} & Aesthetics (Mirrors Nexus, Aesthetics, Collections, Templates!) */}
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_palette", "palette")}
              title={t("creator_studio_sections", "Creator Studio, {Nexus} & Aesthetics")}
              subtitle={t(
                "creator_studio_sections_sub",
                "Direct overview of your {Blueprints}, {Chameleons}, {Lexicons}, Templates, and Collections"
              )}
              onJump={() => onNavigate("nexus")}
              jumpTooltip={t("open_nexus_studio", "Open {Nexus} Studio")}
            />
            <div className="sa-card-grid w-full">
              <UniversalCard
                layout="vertical"
                icon={t("icon_hub", "hub")}
                title={t("nexus_publishing_card", "{Nexus} Assets & {Blueprints}")}
                subtitle={`${stats.blueprints} ${t("term_blueprints", "{Blueprints}")} • ${stats.templates} ${t("ql_templates", "Templates")}`}
                onClick={() => onNavigate("nexus")}
                badges={
                  <>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_map", "map")}
                      </span>
                      <span>{stats.blueprints} {t("term_blueprints", "{Blueprints}")}</span>
                    </span>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                        {t("icon_data_object", "data_object")}
                      </span>
                      <span>{stats.templates} {t("ql_templates", "Templates")}</span>
                    </span>
                  </>
                }
                footer={
                  <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                    {t("open_nexus_studio", "Open {Nexus} Studio")}
                    <span className="material-symbols-outlined !text-[12px]">
                      {t("icon_arrow_forward", "arrow_forward")}
                    </span>
                  </span>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                  {t(
                    "nexus_publishing_card_desc",
                    "Publish and update community {Blueprints}, {Lexicon} packs, and Workbench Templates."
                  )}
                </p>
              </UniversalCard>

              <UniversalCard
                layout="vertical"
                icon={t("icon_palette", "palette")}
                title={t("aesthetics_studio_card", "Aesthetics & {Lexicon} Studio")}
                subtitle={`${stats.chameleons} ${t("term_chameleons", "{Chameleons}")} • ${stats.lexicons} ${t("term_lexicons", "{Lexicons}")}`}
                onClick={() => (isDesktop() ? onNavigate("chameleons") : onNavigate("nexus"))}
                badges={
                  <>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_palette", "palette")}
                      </span>
                      <span>{stats.chameleons} {t("term_chameleons", "{Chameleons}")}</span>
                    </span>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                        {t("icon_translate", "translate")}
                      </span>
                      <span>{stats.lexicons} {t("term_lexicons", "{Lexicons}")}</span>
                    </span>
                  </>
                }
                footer={
                  <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                    {t("open_aesthetics_studio", "Open Aesthetics Studio")}
                    <span className="material-symbols-outlined !text-[12px]">
                      {t("icon_arrow_forward", "arrow_forward")}
                    </span>
                  </span>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                  {t(
                    "aesthetics_studio_card_desc",
                    "Craft custom glass {Chameleon} themes and sparse-delta {Lexicon} dialect overrides."
                  )}
                </p>
              </UniversalCard>

              {isVerifiedMason ? (
                <UniversalCard
                  layout="vertical"
                  icon={t("icon_collections_bookmark", "collections_bookmark")}
                  title={t("collections_dispatches_card", "Collections & {Dispatches}")}
                  subtitle={`${stats.collections} ${t("tab_collections", "Collections")} • ${stats.posts} ${t("tab_posts", "{Dispatches}")}`}
                  onClick={() => onNavigate("collections")}
                  badges={
                    <>
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_collections_bookmark", "collections_bookmark")}
                        </span>
                        <span>{stats.collections} {t("tab_collections", "Collections")}</span>
                      </span>
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                          {t("icon_edit_document", "edit_document")}
                        </span>
                        <span>{stats.posts} {t("tab_posts", "{Dispatches}")}</span>
                      </span>
                    </>
                  }
                  footer={
                    <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                      {t("manage_collections", "Manage Collections")}
                      <span className="material-symbols-outlined !text-[12px]">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                    {t(
                      "collections_dispatches_card_desc",
                      "Bundle curated {Mod} sets and broadcast release {dispatches} to your followers."
                    )}
                  </p>
                </UniversalCard>
              ) : (
                <UniversalCard
                  layout="vertical"
                  icon={t("icon_handyman", "handyman")}
                  title={t("local_sandbox_card", "Creator Sandbox")}
                  subtitle={`${localSandboxCount} ${t("term_mods", "{Mods}")}`}
                  onClick={() => onNavigate("sandbox")}
                  badges={
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_handyman", "handyman")}
                      </span>
                      <span>{localSandboxCount} {t("term_mods", "{Mods}")}</span>
                    </span>
                  }
                  footer={
                    <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
                      {t("open_sandbox", "Open Sandbox")}
                      <span className="material-symbols-outlined !text-[12px]">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed">
                    {t(
                      "local_sandbox_card_desc",
                      "Test local {mods}, inspect binary headers, and stage creator packages."
                    )}
                  </p>
                </UniversalCard>
              )}
            </div>

            {recentStudioAssets.length > 0 && (
              <div className="sa-card-grid w-full pt-2">
                {recentStudioAssets.map((item: any) => (
                  <UniversalCard
                    key={`${item.kind}-${item.id}`}
                    layout="vertical"
                    icon={item.icon}
                    title={item.title}
                    subtitle={item.subtitle}
                    bannerTopLabel={item.subtitle}
                    bannerTopRightLabel={formatSanctuaryDate(item.created_at, dateFormat)}
                    onClick={() => onNavigate(item.targetTab)}
                    badges={
                      item.is_outdated ? (
                        <span className={`${VAULT_CHIP_CLASS} !text-[var(--warning)] !border-[color-mix(in_srgb,var(--warning)_40%,transparent)]`}>
                          <span className="material-symbols-outlined !text-[12px]">
                            {t("icon_update", "update")}
                          </span>
                          <span>{t("outdated", "Outdated")}</span>
                        </span>
                      ) : undefined
                    }
                  >
                    <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                      {item.description}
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
          metricsSubtitle={t("mason_metrics_sub", "Live Creator Footprint Across This Workspace")}
          metrics={
            <>
              <CommandScreenMetricTile
                icon={isVerifiedMason ? t("icon_deployed_code", "deployed_code") : t("icon_handyman", "handyman")}
                value={isVerifiedMason ? stats.artifacts : localSandboxCount}
                label={isVerifiedMason ? t("term_mods", "{Mods}") : t("filter_dev", "Sandbox")}
                onClick={() => onNavigate("sandbox")}
              />
              <CommandScreenMetricTile
                icon={
                  isVerifiedMason
                    ? t("icon_collections_bookmark", "collections_bookmark")
                    : t("icon_data_object", "data_object")
                }
                value={isVerifiedMason ? stats.collections : stats.templates}
                label={
                  isVerifiedMason
                    ? t("tab_collections", "Collections")
                    : t("ql_templates", "Templates")
                }
                onClick={() => onNavigate(isVerifiedMason ? "collections" : "nexus")}
              />
              <CommandScreenMetricTile
                icon={t("icon_map", "map")}
                value={stats.blueprints}
                label={t("term_blueprints", "{Blueprints}")}
                onClick={() => onNavigate("nexus")}
              />
              <CommandScreenMetricTile
                icon={t("icon_palette", "palette")}
                value={isVerifiedMason ? stats.chameleons + stats.lexicons : stats.chameleons}
                label={isVerifiedMason ? t("tab_aesthetics", "Aesthetics") : t("term_chameleons", "{Chameleons}")}
                onClick={() => (isDesktop() ? onNavigate("chameleons") : onNavigate("nexus"))}
              />
              <CommandScreenMetricTile
                icon={
                  isVerifiedMason
                    ? t("icon_edit_document", "edit_document")
                    : t("icon_translate", "translate")
                }
                value={isVerifiedMason ? stats.posts : stats.lexicons}
                label={isVerifiedMason ? t("tab_posts", "{Dispatches}") : t("term_lexicons", "{Lexicons}")}
                onClick={() => onNavigate(isVerifiedMason ? "posts" : "nexus")}
              />
              <CommandScreenMetricTile
                icon={
                  isVerifiedMason
                    ? t("icon_groups", "groups")
                    : t("icon_confirmation_number", "confirmation_number")
                }
                value={isVerifiedMason ? stats.followers : stats.support}
                label={isVerifiedMason ? t("followers", "Followers") : t("support_tickets", "Support Tickets")}
                onClick={
                  isVerifiedMason
                    ? onViewProfile || (() => onNavigate("posts"))
                    : () => onOpenSupportDesk && onOpenSupportDesk()
                }
              />
            </>
          }
        >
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
          {onOpenNotepad && (
            <CommandScreenQuickLink
              icon={t("icon_description", "description")}
              title={t("ui_btn_notepad", "Creator Notepad")}
              subtitle={t("mason_notepad_sub", "Scratchpad & Release Checklists")}
              onClick={onOpenNotepad}
            />
          )}
          {visibleComplianceFlags.length > 0 && (
            <CommandScreenQuickLink
              icon={t("icon_policy", "policy")}
              title={t("mason_compliance_flags_heading", "Compliance Flags & Appeals")}
              subtitle={
                activeComplianceFlags.length > 0
                  ? `${activeComplianceFlags.length} ${t("comp_appeal_review_cta", "Review & Appeal")}`
                  : t("resolved", "Resolved")
              }
              isAlert={activeComplianceFlags.length > 0}
              onClick={() => setSelectedComplianceFlag(visibleComplianceFlags[0])}
            />
          )}
          {visibleDmcaNotices.length > 0 && (
            <CommandScreenQuickLink
              icon={t("icon_gavel", "gavel")}
              title={t("mason_dmca_section_heading", "DMCA & Copyright Claims")}
              subtitle={
                activeDmcaNotices.length > 0
                  ? `${activeDmcaNotices.length} ${t("mason_dmca_eligible_to_dispute", "Eligible to Contest")}`
                  : t("resolved", "Resolved")
              }
              isAlert={activeDmcaNotices.length > 0}
              onClick={() => setSelectedDmcaNotice(visibleDmcaNotices[0])}
            />
          )}
          {!isLocalSandbox && !isVerifiedMason && Boolean(userId) && (
            <CommandScreenQuickLink
              icon={t("icon_verified_user", "verified_user")}
              title={
                myMasonApp?.status === "pending"
                  ? t("mason_app_status_pending", "Pending Oversight Review")
                  : t("mason_apply_cta_card_title", "Apply for Verified {Mason}")
              }
              subtitle={
                myMasonApp?.status === "pending"
                  ? myMasonApp.requested_mason_name
                  : t("mason_apply_quicklink_sub", "Zero-PII Creator Verification")
              }
              isAlert={myMasonApp?.status === "rejected"}
              onClick={() => setIsApplyMasonOpen(true)}
            />
          )}
          {onOpenSupportDesk && (
            <CommandScreenQuickLink
              icon={t("icon_confirmation_number", "confirmation_number")}
              title={t("support_desk", "Support Desk")}
              subtitle={t("open_support_drawer_sub", "Manage Your Support Tickets")}
              onClick={onOpenSupportDesk}
            />
          )}
          {isVerifiedMason && onOpenCreatorSettings && (
            <CommandScreenQuickLink
              icon={t("icon_settings", "settings")}
              title={t("masonhub_settings_title", "{Mason} {Settings}")}
              subtitle={t("creator_profile_links_sub", "Bio, Links & Creator Preferences")}
              onClick={onOpenCreatorSettings}
            />
          )}
          {isVerifiedMason && onViewProfile && (
            <CommandScreenQuickLink
              icon={t("icon_visibility", "visibility")}
              title={t("btn_view_profile", "Public {Mason} Profile")}
              subtitle={`${stats.followers} ${t("followers", "Followers")}`}
              onClick={onViewProfile}
            />
          )}
        </CommandScreenSidebar>
      </CommandScreenBody>

      {/* DIRECT SIDE PANELS */}
      <SanctuaryAlertsSidePanel
        isOpen={isAlertsOpen}
        onClose={() => setIsAlertsOpen(false)}
      />

      <MasonDmcaDisputeSidePanel
        notice={selectedDmcaNotice}
        isOpen={Boolean(selectedDmcaNotice)}
        onClose={() => setSelectedDmcaNotice(null)}
        onCounterSubmitted={() => refreshMasonDashboard()}
      />

      <MasonComplianceAppealSidePanel
        item={selectedComplianceFlag}
        isOpen={Boolean(selectedComplianceFlag)}
        onClose={() => setSelectedComplianceFlag(null)}
        onAppealSubmitted={() => refreshMasonDashboard()}
      />

      <MasonVerificationApplicationSidePanel
        isOpen={isApplyMasonOpen}
        onClose={() => setIsApplyMasonOpen(false)}
        onSubmitted={() => {
          loadMyMasonApp();
          refreshMasonDashboard();
        }}
      />

      <TicketDossierSidePanel
        isOpen={Boolean(selectedBugTicket)}
        onClose={() => setSelectedBugTicket(null)}
        ticket={selectedBugTicket}
        tableName="sanctuary_tickets"
        canReply={true}
        currentUserId={userId}
        availableActions={["RESOLVED", "REJECTED", "ESCALATED", "PENDING"]}
        onEditMetadata={(hashOrId) => {
          setSelectedBugTicket(null);
          if (onOpenMetadataEditor) onOpenMetadataEditor(hashOrId);
        }}
        onClaim={async () => {
          const updated = await claimOrReleaseHubTicket({
            ticket: selectedBugTicket,
            currentUserId: userId,
            claim: true,
            t,
          });
          if (updated) {
            setSelectedBugTicket(updated);
            refreshMasonDashboard();
          }
        }}
        onRelease={async () => {
          const updated = await claimOrReleaseHubTicket({
            ticket: selectedBugTicket,
            currentUserId: userId,
            claim: false,
            t,
          });
          if (updated) {
            setSelectedBugTicket(updated);
            refreshMasonDashboard();
          }
        }}
        onReplyAdded={() => refreshMasonDashboard()}
        onTakeAction={async (actionType, reason) => {
          const ok = await executeHubTicketAction({
            ticket: selectedBugTicket,
            actionType,
            reason,
            actorRole: "mason",
            t,
          });
          if (ok) {
            setSelectedBugTicket(null);
            refreshMasonDashboard();
          }
        }}
      />
    </CommandScreenLayout>
  );
}
