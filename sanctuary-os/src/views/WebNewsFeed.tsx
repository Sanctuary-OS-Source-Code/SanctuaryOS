import { useState, useEffect, useMemo } from "react";
import { useLexicon } from "../LexiconContext";
import { supabaseAuth } from "../supabase";
import { useStore } from "../store";
import {
  ActionPill,
  EmptyState,
  SidePanel,
  SidePanelHeroCard,
} from "../shared";
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSectionHeading,
} from "../hub-components/SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import MasonPostViewer from "../side-panels/MasonPostViewer";
import MasonPostCard from "../hub-components/mason/MasonPostCard";

type NewsLaneKey = "updates" | "blog" | "press";

interface NewsLaneConfig {
  key: NewsLaneKey;
  categories: string[];
  title: string;
  subtitle: string;
  icon: string;
  accentVar: string;
  iconColorClass: string;
  variant: "accent" | "success" | "warning";
  anchorTitle: string;
  anchorDesc: string;
}

export default function WebNewsFeed({
  limit = 3,
  onCountChange,
  searchQuery = "",
  categoryFilter = "ALL",
  gridClassName = "sa-card-grid w-full",
  disableFeaturedSpan = true,
  sectioned = false,
}: {
  limit?: number;
  onCountChange?: (count: number) => void;
  searchQuery?: string;
  categoryFilter?: string;
  gridClassName?: string;
  disableFeaturedSpan?: boolean;
  sectioned?: boolean;
} = {}) {
  const { t } = useLexicon();
  const session = useStore((state: any) => state.session);
  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedPost, setSelectedPost] = useState<any>(null);
  const [drawerLaneKey, setDrawerLaneKey] = useState<NewsLaneKey | null>(null);
  const [drawerSearch, setDrawerSearch] = useState("");

  useEffect(() => {
    const fetchBroadcasts = async () => {
      setLoading(true);
      const effectiveLimit = sectioned ? Math.max(limit, 100) : limit;
      const { data, count } = await supabaseAuth
        .from("system_broadcasts")
        .select("*", { count: "exact" })
        .in("category", [
          "Announcement",
          "Blog",
          "Press",
          "Update",
          "Maintenance",
          "Info",
          "Event",
        ])
        .ilike("target_audience", "%Public%")
        .order("created_at", { ascending: false })
        .limit(effectiveLimit);

      if (typeof count === "number") {
        onCountChange?.(count);
      } else if (data) {
        onCountChange?.(data.length);
      }

      if (data) {
        const mappedData = data.map((b) => ({
          ...b,
          content: b.message || b.content || "",
          masons: { name: "Sanctuary Foundry" },
          likes: [],
          views: [],
          comments: [],
        }));
        setPosts(mappedData);
      }
      setLoading(false);
    };
    fetchBroadcasts();
  }, [limit, sectioned, onCountChange]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredPosts = useMemo(
    () =>
      posts.filter((p) => {
        if (categoryFilter && categoryFilter !== "ALL") {
          if (
            String(p.category || "").toLowerCase() !==
            categoryFilter.toLowerCase()
          ) {
            return false;
          }
        }
        if (!normalizedQuery) return true;
        const haystack =
          `${p.title || ""} ${p.content || ""} ${p.category || ""} ${p.masons?.name || ""}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      }),
    [posts, categoryFilter, normalizedQuery]
  );

  const lanes: NewsLaneConfig[] = useMemo(
    () => [
      {
        key: "updates",
        categories: ["update", "announcement", "maintenance"],
        title: t("news_lane_updates_title", "Updates & Announcements"),
        subtitle: t(
          "news_lane_updates_sub",
          "Security advisories, platform updates, and scheduled maintenance notices"
        ),
        icon: t("icon_campaign", "campaign"),
        accentVar: "var(--accent)",
        iconColorClass: "text-[var(--accent)]",
        variant: "accent",
        anchorTitle: t("news_lane_updates_anchor", "Foundry Advisories"),
        anchorDesc: t(
          "news_lane_updates_anchor_desc",
          "Browse all release announcements, security hotfixes, and infrastructure updates from Sanctuary Foundry."
        ),
      },
      {
        key: "blog",
        categories: ["blog", "info"],
        title: t("news_lane_blog_title", "Blog & Field Guides"),
        subtitle: t(
          "news_lane_blog_sub",
          "Deep dives, operational security guides, and architecture essays"
        ),
        icon: t("icon_article", "article"),
        accentVar: "var(--success)",
        iconColorClass: "text-[var(--success)]",
        variant: "success",
        anchorTitle: t("news_lane_blog_anchor", "Field Guides & Deep Dives"),
        anchorDesc: t(
          "news_lane_blog_anchor_desc",
          "Read practical modding security guides, zero-custody architecture write-ups, and community engineering posts."
        ),
      },
      {
        key: "press",
        categories: ["press", "event"],
        title: t("news_lane_press_title", "Press & Public Statements"),
        subtitle: t(
          "news_lane_press_sub",
          "Official press statements, ecosystem responses, and community events"
        ),
        icon: t("icon_newspaper", "newspaper"),
        accentVar: "var(--warning)",
        iconColorClass: "text-[var(--warning)]",
        variant: "warning",
        anchorTitle: t("news_lane_press_anchor", "Press & Statements"),
        anchorDesc: t(
          "news_lane_press_anchor_desc",
          "Inspect official Sanctuary Foundry press releases, public stances, and scheduled community events."
        ),
      },
    ],
    [t]
  );

  const isFilteredView =
    normalizedQuery.length > 0 || (categoryFilter && categoryFilter !== "ALL");

  const activeDrawerLane = drawerLaneKey
    ? lanes.find((l) => l.key === drawerLaneKey) || null
    : null;

  const activeDrawerPosts = useMemo(() => {
    if (!activeDrawerLane) return [];
    const lanePosts = posts.filter((p) =>
      activeDrawerLane.categories.includes(String(p.category || "").toLowerCase())
    );
    const dq = drawerSearch.trim().toLowerCase();
    if (!dq) return lanePosts;
    return lanePosts.filter((p) =>
      `${p.title || ""} ${p.content || ""} ${p.category || ""}`
        .toLowerCase()
        .includes(dq)
    );
  }, [activeDrawerLane, posts, drawerSearch]);

  if (!sectioned || isFilteredView) {
    return (
      <div className={gridClassName}>
        {loading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("loading", "Loading")}
            className="col-span-full animate-pulse"
          />
        ) : filteredPosts.length === 0 ? (
          <EmptyState
            icon={t("icon_satellite_alt", "satellite_alt")}
            title={t("system_no_broadcasts", "No Recent Posts")}
            className="col-span-full"
          />
        ) : (
          filteredPosts.map((p, index) => (
            <MasonPostCard
              key={p.id}
              post={p}
              index={index}
              onPostClick={() => setSelectedPost(p)}
              isFeatured={disableFeaturedSpan ? false : undefined}
              isCompact={false}
            />
          ))
        )}

        {selectedPost && (
          <MasonPostViewer
            post={selectedPost}
            onClose={() => setSelectedPost(null)}
            userId={session?.user?.id || null}
            hideActions={true}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full">
      {loading ? (
        <EmptyState
          icon={t("icon_sync", "sync")}
          title={t("loading", "Loading")}
          className="py-16 animate-pulse"
        />
      ) : posts.length === 0 ? (
        <EmptyState
          icon={t("icon_satellite_alt", "satellite_alt")}
          title={t("system_no_broadcasts", "No Recent Posts")}
          className="py-16"
        />
      ) : (
        <CommandScreenLayout>
          <CommandScreenBody>
            <CommandScreenMain>
              <div className="flex flex-col gap-10 w-full">
                {/* Top Row: Most Recent -> Oldest */}
                <section className="flex flex-col gap-5 w-full">
                  <CommandScreenSectionHeading
                    title={t("news_latest_title", "Latest Dispatches")}
                    subtitle={t(
                      "news_latest_sub",
                      "Most recent broadcasts across all Sanctuary Foundry channels"
                    )}
                    icon={t("icon_new_releases", "new_releases")}
                    iconColorClass="text-[var(--accent)]"
                    breadcrumb={`${posts.length}`}
                    className="!mb-0"
                  />
                  <div className="sa-card-grid w-full">
                    {posts.slice(0, 4).map((p, index) => (
                      <MasonPostCard
                        key={`latest_${p.id}`}
                        post={p}
                        index={index}
                        onPostClick={() => setSelectedPost(p)}
                        isFeatured={false}
                        isCompact={false}
                      />
                    ))}
                  </div>
                </section>

                {/* Sectioned Editorial Lanes with Lead Anchor -> View All Panel + Most Recent 7 */}
                {lanes.map((lane) => {
                  const lanePosts = posts.filter((p) =>
                    lane.categories.includes(
                      String(p.category || "").toLowerCase()
                    )
                  );
                  if (lanePosts.length === 0) return null;

                  return (
                    <section
                      key={lane.key}
                      className="flex flex-col gap-5 w-full"
                    >
                      <CommandScreenSectionHeading
                        title={lane.title}
                        subtitle={lane.subtitle}
                        icon={lane.icon}
                        iconColorClass={lane.iconColorClass}
                        breadcrumb={`${lanePosts.length}`}
                        className="!mb-0"
                      />
                      <div className="sa-card-grid w-full">
                        <LiquidGlassAlertCard
                          isAlertCard={true}
                          tintedBorder={true}
                          accentVar={lane.accentVar}
                          iconColorClass={lane.iconColorClass}
                          icon={lane.icon}
                          badgeIcon={lane.icon}
                          badgeLabel={`${lanePosts.length} • ${lane.title}`}
                          overline={lane.title}
                          title={lane.anchorTitle}
                          description={lane.anchorDesc}
                          actionIcon={t("icon_open_in_new", "open_in_new")}
                          actionLabel={t("view_all", "View All")}
                          onAction={() => {
                            setDrawerSearch("");
                            setDrawerLaneKey(lane.key);
                          }}
                        />
                        {lanePosts.slice(0, 7).map((p, index) => (
                          <MasonPostCard
                            key={`${lane.key}_${p.id}`}
                            post={p}
                            index={index}
                            onPostClick={() => setSelectedPost(p)}
                            isFeatured={false}
                            isCompact={false}
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            </CommandScreenMain>
          </CommandScreenBody>
        </CommandScreenLayout>
      )}

      <SidePanel
        isOpen={activeDrawerLane !== null}
        onClose={() => {
          setDrawerLaneKey(null);
          setDrawerSearch("");
        }}
        title={activeDrawerLane?.title || t("landing_news", "Sanctuary Foundry News")}
        subtitle={`${activeDrawerPosts.length} ${t("landing_news_short", "News")}`}
        icon={activeDrawerLane?.icon || t("icon_newspaper", "newspaper")}
        iconColorClass={activeDrawerLane?.iconColorClass || "text-[var(--accent)]"}
        widthClass="w-[92vw] md:w-[780px]"
      >
        {activeDrawerLane && (
          <div className="flex flex-col gap-4 mt-2 pb-10 w-full">
            <SidePanelHeroCard
              icon={activeDrawerLane.icon}
              overline={t("landing_news", "Sanctuary Foundry News")}
              title={activeDrawerLane.anchorTitle}
              description={activeDrawerLane.anchorDesc}
              badge={`${activeDrawerPosts.length}`}
              variant={activeDrawerLane.variant}
            />

            <ActionPill
              searchQuery={drawerSearch}
              setSearchQuery={setDrawerSearch}
              searchPlaceholder={t("nav_search", "Search...") as string}
              className="shrink-0 w-full"
            />

            {activeDrawerPosts.length === 0 ? (
              <EmptyState
                icon={t("icon_satellite_alt", "satellite_alt")}
                title={t("system_no_broadcasts", "No Recent Posts")}
                className="py-12"
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                {activeDrawerPosts.map((p, index) => (
                  <MasonPostCard
                    key={`drawer_${p.id}`}
                    post={p}
                    index={index}
                    onPostClick={() => setSelectedPost(p)}
                    isFeatured={false}
                    isCompact={false}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </SidePanel>

      {selectedPost && (
        <MasonPostViewer
          post={selectedPost}
          onClose={() => setSelectedPost(null)}
          userId={session?.user?.id || null}
          hideActions={true}
        />
      )}
    </div>
  );
}
