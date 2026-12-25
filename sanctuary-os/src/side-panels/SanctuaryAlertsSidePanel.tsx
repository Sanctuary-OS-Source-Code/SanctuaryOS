import { useState, useEffect, useMemo } from "react";
import { supabase, supabaseAuth } from "../supabase";
import { useLexicon } from "../LexiconContext";
import {
  SidePanel,
  SidePanelHeroCard,
  SidePanelFilterBar,
  UniversalGroup,
  DashboardStatTile,
  extractPostImage,
  stripMarkdown,
  ActionPill,
  InlineFilterGroup,
  EmptyState,
  VAULT_CHIP_CLASS,
} from "../shared";
import MasonPostViewer from "./MasonPostViewer";
import { useStore } from "../store";
import {
  formatDispatchCategory,
  extractDispatchMetadata,
  useKnownHubSpokeNames,
} from "../components/universal/DispatchPollAndMeta";
import { UniversalCard } from "../components/universal/UniversalCard";
import { formatSanctuaryDate } from "../utils/dateUtils";
import { formatCleanInfractionCardTitle } from "./SpokeInfractionDossierSidePanel";
import {
  WAYFINDER_ALERT_CATEGORIES,
  copyKeeperTemplateToWayfinderPost,
  formatBroadcastAudienceSummary,
  isInternalHubBroadcastRow,
  matchesWayfinderBroadcastAudience,
  resolveActiveSpokeAudienceContext,
} from "../utils/wayfinderAlertPipeline";

export function SanctuaryAlertsSidePanel({
  isOpen,
  onClose,
  audience = "All",
  tableName = "system_broadcasts",
  wayfinderHubMode = false,
  onCopyTemplateToPost,
}: {
  isOpen: boolean;
  onClose: () => void;
  audience?: string;
  tableName?: string;
  wayfinderHubMode?: boolean;
  onCopyTemplateToPost?: (post: any) => void;
}) {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const showCommLinkImages = useStore((state) => state.showCommLinkImages);
  const dateFormat = useStore((state) => state.dateFormat);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const effectiveTableName = wayfinderHubMode ? "keeper_system_broadcasts" : tableName;
  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState("Active");
  const [filterCategory, setFilterCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewingPost, setViewingPost] = useState<any>(null);

  const handleCopyTemplate = (post: any) => {
    if (onCopyTemplateToPost) {
      onCopyTemplateToPost(post);
      onClose();
      return;
    }
    copyKeeperTemplateToWayfinderPost(post, {
      statusToast: t(
        "wayfinder_template_copied_toast",
        "Alert template copied into a new Spoke {Dispatch} draft."
      ),
    });
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const fetchPosts = async () => {
      setLoading(true);
      const client =
        effectiveTableName === "keeper_system_broadcasts" ? supabaseAuth : supabase;
      let query = client
        .from(effectiveTableName)
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);

      if (!wayfinderHubMode && audience && audience !== "All") {
        query = query.or(
          `target_audience.ilike.%All%,target_audience.ilike.%${audience}%`
        );
      }

      if (filterCategory !== "All") {
        query = query.eq("category", filterCategory);
      } else if (effectiveTableName === "keeper_system_broadcasts") {
        query = query.or(
          `category.in.(${WAYFINDER_ALERT_CATEGORIES.map((c) => `"${c}"`).join(",")}),is_pinned.in.("true","True")`
        );
      } else {
        query = query.in("category", [...WAYFINDER_ALERT_CATEGORIES]);
      }

      const { data } = await query;

      if (data) {
        const activeSchema = useStore.getState().activeGameSchema;
        const spokeCtx = resolveActiveSpokeAudienceContext();
        const teamName =
          effectiveTableName === "keeper_system_broadcasts"
            ? t("author_sanctuary_team", "Sanctuary Foundry")
            : `${activeSchema?.display_name || activeSchema?.name || "Wayfinders"} Team`;

        const visibleRows = data.filter((p: any) => {
          if (effectiveTableName === "keeper_system_broadcasts" && isInternalHubBroadcastRow(p)) {
            return false;
          }
          if (wayfinderHubMode) {
            return matchesWayfinderBroadcastAudience(p, spokeCtx);
          }
          return true;
        });

        setPosts(
          visibleRows.map((p: any) => ({
            ...p,
            _sourceTable: effectiveTableName,
            masons: { name: teamName },
          }))
        );
      }
      setLoading(false);
    };
    fetchPosts();
  }, [isOpen, filterCategory, audience, effectiveTableName, wayfinderHubMode, activeWorkspaceId, t]);

  const activePostsCount = useMemo(
    () => posts.filter((p) => p.is_active === true || p.is_active === "true").length,
    [posts]
  );
  const inactivePostsCount = useMemo(
    () => posts.filter((p) => p.is_active === false || p.is_active === "false").length,
    [posts]
  );

  const filteredPosts = useMemo(() => {
    return [...posts]
      .filter((p) => {
        if (filterStatus === "Active") {
          return p.is_active === true || p.is_active === "true";
        }
        if (filterStatus === "Inactive") {
          return p.is_active === false || p.is_active === "false";
        }
        return true;
      })
      .filter(
        (p) =>
          !searchQuery ||
          p.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.message?.toLowerCase().includes(searchQuery.toLowerCase())
      )
      .sort((a, b) => {
        const aPinned = a.is_pinned === true || a.is_pinned === "true";
        const bPinned = b.is_pinned === true || b.is_pinned === "true";
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [posts, filterStatus, searchQuery]);

  const isPostPinned = (p: any) => p?.is_pinned === true || p?.is_pinned === "true";
  const hasActiveAlert = posts.some(isPostPinned);
  const knownSpokeNames = useKnownHubSpokeNames();

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        icon={
          hasActiveAlert
            ? t("icon_priority_high", "priority_high")
            : t("icon_notifications", "notifications")
        }
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[90vw] md:w-[760px]"
        title={t("title_sanctuary_alerts", "Sanctuary Alerts")}
        subtitle={
          wayfinderHubMode
            ? t("wayfinder_keeper_alerts_subtitle", "Keepers Core Global & Spoke Directives")
            : t("sanctuary_alerts_subtitle", "Official System & Security Advisories")
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={
              hasActiveAlert
                ? t("icon_priority_high", "priority_high")
                : t("icon_notifications", "notifications")
            }
            overline={t("title_sanctuary_alerts", "Sanctuary Alerts")}
            title={t(
              "sanctuary_alerts_subtitle",
              "Official System & Security Advisories"
            )}
            description={t(
              "sanctuary_alerts_hero_desc",
              "Real-time system {dispatches}, game version alerts, and security advisories."
            )}
            badge={`${filteredPosts.length}`}
            badgeIcon={t("icon_podcasts", "podcasts")}
            variant={hasActiveAlert ? "warning" : "accent"}
          />

          <SidePanelFilterBar className="sm:grid-cols-3 gap-3">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_check_circle", "check_circle")}
              label={t("status_active", "Active")}
              value={activePostsCount}
              isActive={filterStatus === "Active"}
              onClick={() => setFilterStatus("Active")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_history", "history")}
              label={t("tab_inactive", "Inactive")}
              value={inactivePostsCount}
              isActive={filterStatus === "Inactive"}
              onClick={() => setFilterStatus("Inactive")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_all_inclusive", "all_inclusive")}
              label={t("status_dd_all", "All Statuses")}
              value={posts.length}
              isActive={filterStatus === "All"}
              onClick={() => setFilterStatus("All")}
            />
          </SidePanelFilterBar>

          <ActionPill
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={t("nav_search", "Search...")}
            primaryPopover={{
              icon: t("icon_tune", "tune"),
              label: t("ui_btn_filter", "Filters"),
              content: (
                <div className="flex flex-col gap-4 p-3 w-[290px]">
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                      {t("category", "Category")}
                    </span>
                    <InlineFilterGroup
                      value={filterCategory}
                      onChange={(v: string) => setFilterCategory(v)}
                      options={[
                        { id: "All", label: t("all_classes", "All") },
                        { id: "Alert", label: t("category_alert", "General Alert") },
                        {
                          id: "Game Version Alert",
                          label: t("category_game_version_alert", "Game Version Alert"),
                        },
                        {
                          id: "Malware Alert",
                          label: t("category_malware_alert", "Malware Alert"),
                        },
                        {
                          id: "Artifact Alert",
                          label: t("category_artifact_alert", "{Mod} Alert"),
                        },
                      ]}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                      {t("status", "Status")}
                    </span>
                    <InlineFilterGroup
                      value={filterStatus}
                      onChange={(v: string) => setFilterStatus(v)}
                      options={[
                        { id: "All", label: t("status_dd_all", "All Statuses") },
                        { id: "Active", label: t("status_active", "Active") },
                        { id: "Inactive", label: t("tab_inactive", "Inactive") },
                      ]}
                    />
                  </div>
                </div>
              ),
            }}
          />

          <UniversalGroup
            title={t("title_sanctuary_alerts", "Active Advisories")}
            icon={t("icon_podcasts", "podcasts")}
          >
            {loading ? (
              <EmptyState
                icon={t("icon_sync", "sync")}
                title={t("ui_loading", "Loading...")}
              />
            ) : filteredPosts.length === 0 ? (
              <EmptyState
                icon={t("icon_satellite_alt", "satellite_alt")}
                title={t("system_no_broadcasts", "No Active Broadcasts")}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                {filteredPosts.map((post) => {
                  const isPinned = isPostPinned(post);
                  const isInactive = !post.is_active;
                  const postImg = showCommLinkImages !== false ? extractPostImage(post) : undefined;
                  const meta = extractDispatchMetadata(post);
                  const cleanSummary = post.description
                    ? post.description
                    : stripMarkdown(meta.cleanContent || post.message || "");
                  const categoryLabel = formatDispatchCategory(
                    meta.alertOrDispatchType || post.category,
                    t
                  );
                  const audienceLabel = formatBroadcastAudienceSummary(
                    meta.audience || post.target_audience || "All",
                    knownSpokeNames,
                    {
                      allLabel: t("all", "All"),
                      oversightLabel: t("role_oversight", "Oversight"),
                    }
                  ).display;
                  const actionLabel =
                    meta.actionRequired ||
                    (isPinned
                      ? t("urgent_alert", "Urgent Advisory")
                      : t("alert_card_read_more", "Open Full Advisory"));

                  const authorName =
                    post.masons?.name || t("author_sanctuary_team", "Sanctuary Foundry");
                  const formattedDate = formatSanctuaryDate(post.created_at, dateFormat);
                  const { cleanTitle, windowHint } = formatCleanInfractionCardTitle(post.title);

                  return (
                    <UniversalCard
                      key={post.id}
                      layout="vertical"
                      isGhosted={isInactive}
                      image={postImg ? postImg : undefined}
                      icon={
                        !postImg
                          ? isPinned
                            ? t("icon_warning", "warning")
                            : t("icon_podcasts", "podcasts")
                          : undefined
                      }
                      title={cleanTitle || post.title}
                      subtitle={
                        windowHint
                          ? `${t("by_author", "By")} ${authorName} • ${windowHint}`
                          : `${t("by_author", "By")} ${authorName}`
                      }
                      bannerTopLabel={`${t("by_author", "By")} ${authorName}`}
                      bannerTopRightLabel={formattedDate}
                      statusColor={
                        isPinned
                          ? "border-[color-mix(in_srgb,var(--danger)_30%,transparent)]"
                          : undefined
                      }
                      imageOverlay={
                        <div className="flex flex-wrap gap-1.5 pointer-events-none">
                          <span className={VAULT_CHIP_CLASS}>
                            <span
                              className={`material-symbols-outlined !text-[12px] shrink-0 ${
                                isPinned ? "text-[var(--danger)]" : "text-[var(--accent)]"
                              }`}
                            >
                              {isPinned
                                ? t("icon_warning", "warning")
                                : t("icon_podcasts", "podcasts")}
                            </span>
                            <span>{categoryLabel}</span>
                          </span>
                          {isPinned && (
                            <span className={VAULT_CHIP_CLASS}>
                              <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--warning)]">
                                {t("icon_priority_high", "priority_high")}
                              </span>
                              <span>{t("urgent_alert", "Urgent")}</span>
                            </span>
                          )}
                        </div>
                      }
                      badges={
                        <div className="flex flex-wrap gap-1.5">
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_groups", "groups")}
                            </span>
                            <span>{audienceLabel}</span>
                          </span>
                        </div>
                      }
                      footer={
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                            <span className="material-symbols-outlined !text-[12px]">
                              {t("icon_calendar_today", "calendar_today")}
                            </span>
                            {formattedDate}
                          </span>
                          <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 truncate">
                            {actionLabel}
                            <span className="material-symbols-outlined !text-sm">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </span>
                        </div>
                      }
                      onClick={() =>
                        setViewingPost({
                          ...post,
                          content: post.message,
                          mason_id: "system",
                          views: 0,
                          likes: 0,
                          replies: 0,
                        })
                      }
                      className="w-full"
                    >
                      {cleanSummary && (
                        <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0">
                          {cleanSummary}
                        </p>
                      )}
                    </UniversalCard>
                  );
                })}
              </div>
            )}
          </UniversalGroup>
        </div>
      </SidePanel>
      {viewingPost && (
        <MasonPostViewer
          post={viewingPost}
          onClose={() => setViewingPost(null)}
          userId={session?.user?.id || null}
          onCopyTemplateToPost={
            wayfinderHubMode
              ? (p) => {
                  setViewingPost(null);
                  handleCopyTemplate(p);
                }
              : undefined
          }
        />
      )}
    </>
  );
}
