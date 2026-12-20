import { useState, useEffect, useMemo, useCallback } from "react";
import { useLexicon } from "../LexiconContext";
import { supabase } from "../supabase";
import {
  ViewHeader,
  CustomDropdown,
  CustomDatePicker,
  ActionButton,
  ActionPill,
  EmptyState,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import AssetPreviewSidebar from "../side-panels/AssetPreviewSidebar";
import MasonPostCard from "../hub-components/mason/MasonPostCard";
import MasonPostViewer from "../side-panels/MasonPostViewer";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSidebar,
  DashboardStatTile,
  CommandScreenQuickLink,
  CommandScreenMetricTile,
  CommandScreenSectionHeading,
  StatTileCarousel,
} from "../hub-components/SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import MasonFollowingSidePanel from "../side-panels/MasonFollowingSidePanel";
import {
  getSupporterState,
  toggleLocalFollow,
} from "../utils/supporter/vaultSync";
import { useVirtualWindow } from "../hooks/useVirtualWindow";

if (!(window as any).__sanctuaryCache) {
  (window as any).__sanctuaryCache = {} as any;
}
if (!(window as any).__sanctuaryCache.globalFeed) {
  (window as any).__sanctuaryCache.globalFeed = {
    posts: null,
    masons: null,
    followedIds: null,
    overviewStats: null,
    lastFetch: 0,
  };
}

type CommLinkTab = "OVERVIEW" | "DISCOVER" | "ADVISORIES" | "FOLLOWING" | "CHANNELS";
type ChronologicalOrder = "NEWEST" | "OLDEST";
type DispatchCategoryFilter = "ALL" | "ADVISORY" | "RELEASE" | "POLL";

function isOfficialOrPinnedAdvisory(post: any): boolean {
  if (!post) return false;
  if (post.mason_id === "system") return true;
  if (post.is_pinned === true || post.is_pinned === "true") return true;
  const cat = String(post.category || "").toLowerCase();
  return (
    cat.includes("alert") ||
    cat.includes("advisory") ||
    cat.includes("urgent") ||
    cat.includes("official") ||
    cat.includes("defcon") ||
    cat.includes("patch")
  );
}

export default function GlobalFeed({
  onOpenMasonProfile,
}: {
  onOpenMasonProfile?: (id: string, postId?: string) => void;
}) {
  const { t } = useLexicon();
  const vaultPath = useStore((s) => s.vaultPath);
  const sessionUserId = useStore((s) => s.session?.user?.id || null);

  const [activeTab, setActiveTab] = useState<CommLinkTab>(() => {
    try {
      const pending = sessionStorage.getItem("sanctuary_pending_feed_tab");
      if (pending) {
        sessionStorage.removeItem("sanctuary_pending_feed_tab");
        return pending as CommLinkTab;
      }
    } catch {}
    return "OVERVIEW";
  });

  useEffect(() => {
    const onNav = (e: Event) => {
      const tab = (e as CustomEvent)?.detail?.tab;
      if (tab) setActiveTab(tab as CommLinkTab);
    };
    window.addEventListener("sanctuary-navigate-feed", onNav);
    return () => window.removeEventListener("sanctuary-navigate-feed", onNav);
  }, []);
  const [chronoOrder, setChronoOrder] = useState<ChronologicalOrder>("NEWEST");
  const [categoryFilter, setCategoryFilter] = useState<DispatchCategoryFilter>("ALL");
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [allPosts, setAllPosts] = useState<any[]>(() => {
    const cached = (window as any).__sanctuaryCache?.globalFeed?.posts;
    return Array.isArray(cached) ? cached : [];
  });
  const [directoryMasons, setDirectoryMasons] = useState<any[]>(() => {
    const cached = (window as any).__sanctuaryCache?.globalFeed?.masons;
    return Array.isArray(cached) ? cached : [];
  });
  const [followedFallbackMap, setFollowedFallbackMap] = useState<
    Record<string, any>
  >({});
  const [followedMasonIds, setFollowedMasonIds] = useState<string[]>(() => {
    const cached = (window as any).__sanctuaryCache?.globalFeed?.followedIds;
    return Array.isArray(cached) ? cached : [];
  });
  const [verifiedMasonsCount, setVerifiedMasonsCount] = useState<number>(() => {
    return Number((window as any).__sanctuaryCache?.globalFeed?.overviewStats?.nodes || 0);
  });
  const [togglingMasonId, setTogglingMasonId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [userId, setUserId] = useState<string | null>(sessionUserId);
  const [selectedPost, setSelectedPost] = useState<any>(null);
  const [activeAsset, setActiveAsset] = useState<{ type: string; id: string } | null>(null);
  const [isFollowingPanelOpen, setFollowingPanelOpen] = useState(false);

  const [isOffline, setIsOffline] = useState(
    !navigator.onLine || localStorage.getItem("sanctuary_local_only") === "true"
  );

  useEffect(() => {
    const handleOnline = () =>
      setIsOffline(localStorage.getItem("sanctuary_local_only") === "true");
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const refreshFollowedChannels = useCallback(
    async (explicitUid?: string | null) => {
      const uid = explicitUid !== undefined ? explicitUid : userId;
      const merged = new Set<string>();
      const fallbacks: Record<string, any> = {};

      try {
        const localSupporter = await getSupporterState(vaultPath, uid || undefined);
        for (const f of localSupporter?.follows || []) {
          if (f?.mason_id) {
            const idStr = String(f.mason_id);
            merged.add(idStr);
            fallbacks[idStr] = {
              id: idStr,
              name: f.mason_name || idStr,
              avatar_url: f.avatar_url || "",
              is_verified: true,
            };
          }
        }
      } catch {
        // ignore local state error
      }

      if (!isOffline && uid) {
        try {
          const { data: followData } = await supabase
            .from("mason_followers")
            .select("mason_id, masons(*)")
            .eq("user_id", uid);
          for (const row of (followData || []) as any[]) {
            if (row?.mason_id) {
              const idStr = String(row.mason_id);
              merged.add(idStr);
              if (row.masons) {
                fallbacks[idStr] = row.masons;
              }
            }
          }
        } catch {
          // ignore network follow error
        }
      }

      const arr = Array.from(merged);
      setFollowedFallbackMap((prev) => ({ ...prev, ...fallbacks }));
      setFollowedMasonIds(arr);
      if ((window as any).__sanctuaryCache?.globalFeed) {
        (window as any).__sanctuaryCache.globalFeed.followedIds = arr;
      }
      return arr;
    },
    [isOffline, userId, vaultPath]
  );

  useEffect(() => {
    if (isOffline) return;
    let cancelled = false;

    const loadBulletin = async () => {
      const CACHE_TTL = 4 * 60 * 1000;
      const cache = (window as any).__sanctuaryCache?.globalFeed;
      const hasFreshCache =
        Array.isArray(cache?.posts) &&
        cache.posts.length > 0 &&
        Array.isArray(cache?.masons) &&
        performance.now() - (cache.lastFetch || 0) < CACHE_TTL;

      if (!cache?.posts || cache.posts.length === 0) {
        setLoading(true);
      }

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const resolvedUid = session?.user?.id || sessionUserId || null;
        if (!cancelled) setUserId(resolvedUid);

        await refreshFollowedChannels(resolvedUid);

        if (hasFreshCache) {
          if (!cancelled) {
            setAllPosts(cache.posts);
            setDirectoryMasons(cache.masons);
            if (cache.overviewStats?.nodes !== undefined) {
              setVerifiedMasonsCount(Number(cache.overviewStats.nodes || 0));
            }
            setLoading(false);
          }
          return;
        }

        const [masonsListRes, postsRes] = await Promise.all([
          supabase
            .from("masons")
            .select("*", { count: "exact" })
            .order("name", { ascending: true })
            .limit(120),
          supabase
            .from("mason_posts")
            .select("*, masons(*), likes:mason_post_likes(id), views:mason_post_views(count)")
            .order("created_at", { ascending: false })
            .limit(160),
        ]);

        if (cancelled) return;

        if (postsRes.error) {
          console.error("GlobalFeed Error:", postsRes.error);
        }

        const cleanPosts = (postsRes.data || []).filter(
          (p: any) => p && p.has_pending_flag !== true && p.is_active !== false
        );
        const cleanMasons = Array.isArray(masonsListRes.data)
          ? masonsListRes.data
          : [];
        const nodesCount = Number(masonsListRes.count || cleanMasons.length || 0);

        setAllPosts(cleanPosts);
        setDirectoryMasons(cleanMasons);
        setVerifiedMasonsCount(nodesCount);

        if ((window as any).__sanctuaryCache?.globalFeed) {
          (window as any).__sanctuaryCache.globalFeed.posts = cleanPosts;
          (window as any).__sanctuaryCache.globalFeed.masons = cleanMasons;
          (window as any).__sanctuaryCache.globalFeed.overviewStats = {
            nodes: nodesCount,
            posts: cleanPosts.length,
          };
          (window as any).__sanctuaryCache.globalFeed.lastFetch = performance.now();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadBulletin();
    return () => {
      cancelled = true;
    };
  }, [isOffline, sessionUserId, refreshFollowedChannels]);

  useEffect(() => {
    const onFlagged = (e: any) => {
      const targetType = String(e?.detail?.targetType || "").toLowerCase();
      const targetId = e?.detail?.targetId;
      if (!targetId || (targetType !== "post" && targetType !== "broadcast")) return;
      setAllPosts((prev) => prev.filter((p: any) => String(p?.id) !== String(targetId)));
      if ((window as any).__sanctuaryCache?.globalFeed?.posts) {
        (window as any).__sanctuaryCache.globalFeed.posts = (
          window as any
        ).__sanctuaryCache.globalFeed.posts.filter(
          (p: any) => String(p?.id) !== String(targetId)
        );
      }
    };
    window.addEventListener("sanctuary-content-flagged", onFlagged);
    return () => window.removeEventListener("sanctuary-content-flagged", onFlagged);
  }, []);

  const followedSet = useMemo(
    () => new Set(followedMasonIds.map((id) => String(id))),
    [followedMasonIds]
  );

  const advisoryPostsAll = useMemo(
    () => allPosts.filter((p) => isOfficialOrPinnedAdvisory(p)),
    [allPosts]
  );

  const followingPostsAll = useMemo(
    () => allPosts.filter((p) => p?.mason_id && followedSet.has(String(p.mason_id))),
    [allPosts, followedSet]
  );

  const allKnownMasonsById = useMemo(() => {
    const map = new Map<string, any>();
    for (const [id, entry] of Object.entries(followedFallbackMap)) {
      map.set(String(id), entry);
    }
    for (const p of allPosts) {
      if (p?.masons?.id) {
        map.set(String(p.masons.id), p.masons);
      }
    }
    for (const m of directoryMasons) {
      if (m?.id) {
        map.set(String(m.id), m);
      }
    }
    return map;
  }, [allPosts, directoryMasons, followedFallbackMap]);

  const followedMasonsList = useMemo(() => {
    const items: any[] = [];
    for (const id of followedSet) {
      const found = allKnownMasonsById.get(String(id));
      if (found) items.push(found);
    }
    return items.sort((a, b) =>
      String(a.name || a.username || "").localeCompare(
        String(b.name || b.username || "")
      )
    );
  }, [allKnownMasonsById, followedSet]);

  const filteredFollowedMasons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return followedMasonsList;
    return followedMasonsList.filter((m) => {
      const name = String(m.name || m.username || "").toLowerCase();
      const tagline = String(m.tagline || m.bio || "").toLowerCase();
      return name.includes(q) || tagline.includes(q);
    });
  }, [followedMasonsList, searchQuery]);

  const filteredDirectoryMasons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return directoryMasons;
    return directoryMasons.filter((m) => {
      const name = String(m.name || m.username || "").toLowerCase();
      const tagline = String(m.tagline || m.bio || "").toLowerCase();
      return name.includes(q) || tagline.includes(q);
    });
  }, [directoryMasons, searchQuery]);

  const applyChronologicalFilters = useCallback(
    (source: any[]) => {
      const q = searchQuery.trim().toLowerCase();
      return source
        .filter((p) => {
          if (!p || p.has_pending_flag === true) return false;
          if (categoryFilter === "ADVISORY" && !isOfficialOrPinnedAdvisory(p)) return false;
          if (categoryFilter === "POLL" && !Boolean(p.poll_data?.question)) {
            return false;
          }
          if (
            categoryFilter === "RELEASE" &&
            (isOfficialOrPinnedAdvisory(p) || Boolean(p.poll_data?.question))
          ) {
            return false;
          }
          if (q) {
            const matchTitle = String(p.title || "").toLowerCase().includes(q);
            const matchContent = String(p.content || p.description || "")
              .toLowerCase()
              .includes(q);
            const matchMason =
              String(p.masons?.name || "").toLowerCase().includes(q) ||
              String(p.masons?.username || "").toLowerCase().includes(q);
            if (!matchTitle && !matchContent && !matchMason) return false;
          }
          if (startDate || endDate) {
            const postDate = new Date(p.created_at);
            postDate.setHours(0, 0, 0, 0);
            if (startDate && postDate < new Date(startDate)) return false;
            if (endDate && postDate > new Date(endDate)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const tA = new Date(a.created_at).getTime();
          const tB = new Date(b.created_at).getTime();
          return chronoOrder === "OLDEST" ? tA - tB : tB - tA;
        });
    },
    [searchQuery, categoryFilter, startDate, endDate, chronoOrder]
  );

  const activeTabSourcePosts = useMemo(() => {
    if (activeTab === "ADVISORIES") return advisoryPostsAll;
    if (activeTab === "FOLLOWING") return followingPostsAll;
    return allPosts;
  }, [activeTab, advisoryPostsAll, followingPostsAll, allPosts]);

  const filteredTabPosts = useMemo(
    () => applyChronologicalFilters(activeTabSourcePosts),
    [activeTabSourcePosts, applyChronologicalFilters]
  );

  const postsVirtual = useVirtualWindow({
    count:
      activeTab === "DISCOVER" ||
      activeTab === "ADVISORIES" ||
      activeTab === "FOLLOWING"
        ? filteredTabPosts.length
        : 0,
    estimateSize: 310,
    gap: 24,
  });

  const visibleTabPosts = useMemo(
    () =>
      filteredTabPosts.slice(postsVirtual.startIndex, postsVirtual.endIndex),
    [filteredTabPosts, postsVirtual.startIndex, postsVirtual.endIndex]
  );

  const masonsVirtual = useVirtualWindow({
    count: activeTab === "CHANNELS" ? filteredDirectoryMasons.length : 0,
    estimateSize: 270,
    gap: 24,
  });

  const visibleDirectoryMasons = useMemo(
    () =>
      filteredDirectoryMasons.slice(
        masonsVirtual.startIndex,
        masonsVirtual.endIndex
      ),
    [filteredDirectoryMasons, masonsVirtual.startIndex, masonsVirtual.endIndex]
  );

  const handleToggleChannelFollow = async (
    e: React.MouseEvent,
    mason: any
  ) => {
    e.stopPropagation();
    const idStr = String(mason?.id || "");
    if (!idStr || togglingMasonId === idStr) return;

    setTogglingMasonId(idStr);
    const wasFollowed = followedSet.has(idStr);
    const targetFollow = !wasFollowed;

    setFollowedMasonIds((prev) => {
      const next = new Set(prev.map(String));
      if (targetFollow) next.add(idStr);
      else next.delete(idStr);
      const arr = Array.from(next);
      if ((window as any).__sanctuaryCache?.globalFeed) {
        (window as any).__sanctuaryCache.globalFeed.followedIds = arr;
      }
      return arr;
    });
    if (targetFollow) {
      setFollowedFallbackMap((prev) => ({ ...prev, [idStr]: mason }));
    }

    try {
      const localNow = await toggleLocalFollow({
        masonId: idStr,
        masonName: mason.name || mason.username || "",
        avatarUrl: mason.avatar_url || "",
      });
      if (localNow !== targetFollow) {
        await toggleLocalFollow({
          masonId: idStr,
          masonName: mason.name || mason.username || "",
          avatarUrl: mason.avatar_url || "",
        });
      }

      if (userId && !isOffline) {
        if (targetFollow) {
          await supabase
            .from("mason_followers")
            .upsert(
              { user_id: userId, mason_id: idStr },
              { onConflict: "user_id,mason_id" }
            );
        } else {
          await supabase
            .from("mason_followers")
            .delete()
            .eq("user_id", userId)
            .eq("mason_id", idStr);
        }
      }
    } catch (err) {
      console.error("Failed to toggle Mason channel subscription:", err);
      void refreshFollowedChannels();
    } finally {
      setTogglingMasonId(null);
    }
  };

  const handleToggleLike = async (e: React.MouseEvent, post: any) => {
    e.stopPropagation();
    if (!userId) {
      return useStore
        .getState()
        .pushStatus(t("auto_guest_mode_active_45", "Guest Mode Active"));
    }
    const session = useStore.getState().session;

    const { error } = await supabase.rpc("secure_upsert_cloud_file", {
      p_target: "mason_post_likes",
      p_payload: { post_id: post.id, user_id: userId },
      p_token: session?.access_token,
    });

    let increment = 1;
    if (
      error &&
      (JSON.stringify(error).includes("23505") ||
        JSON.stringify(error).includes("duplicate key"))
    ) {
      const { data: likeData } = await supabase
        .from("mason_post_likes")
        .select("id")
        .eq("post_id", post.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (likeData) {
        await supabase.rpc("secure_delete_cloud_file", {
          p_target: "mason_post_likes",
          p_id: likeData.id,
          p_token: session?.access_token,
        });
      }
      increment = -1;
    }
    setAllPosts((prev) =>
      prev.map((p) => {
        if (p.id !== post.id) return p;
        const currentCount =
          typeof p.likes?.[0]?.count === "number"
            ? p.likes[0].count
            : Array.isArray(p.likes)
              ? p.likes.length
              : 0;
        return {
          ...p,
          likes: [{ count: Math.max(0, currentCount + increment) }],
        };
      })
    );
  };

  const handlePostClick = async (post: any) => {
    setSelectedPost(post);
    if (localStorage.getItem("sanctuary_local_only") === "true") return;
    let shouldIncrement = true;
    try {
      const seenRaw = sessionStorage.getItem("sanctuary_viewed_posts");
      const seenArr: string[] = seenRaw ? JSON.parse(seenRaw) : [];
      if (seenArr.includes(String(post.id))) {
        shouldIncrement = false;
      } else {
        seenArr.push(String(post.id));
        sessionStorage.setItem(
          "sanctuary_viewed_posts",
          JSON.stringify(seenArr.slice(-200))
        );
      }
    } catch {}
    if (!shouldIncrement) return;
    supabase.rpc("increment_mason_post_view", { p_post_id: post.id }).then(
      () => {},
      () => {}
    );
    setAllPosts((prev) =>
      prev.map((p) =>
        p.id === post.id ? { ...p, view_count: (Number(p.view_count) || 0) + 1 } : p
      )
    );
  };

  const resetFilters = () => {
    setSearchQuery("");
    setStartDate(null);
    setEndDate(null);
    setChronoOrder("NEWEST");
    setCategoryFilter("ALL");
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    chronoOrder !== "NEWEST" ||
    categoryFilter !== "ALL";

  const activeTabBreadcrumb = useMemo(() => {
    if (activeTab === "DISCOVER") return t("tab_discover", "Network Feed");
    if (activeTab === "ADVISORIES") return t("feed_tab_advisories", "Advisories");
    if (activeTab === "FOLLOWING") return t("tab_following", "Following");
    if (activeTab === "CHANNELS") return t("feed_manage_channels_btn", "{Mason} Channels");
    return undefined;
  }, [activeTab, t]);

  const renderMasonChannelCard = (mason: any) => {
    const idStr = String(mason.id);
    const isFollowed = followedSet.has(idStr);
    const isBusy = togglingMasonId === idStr;

    return (
      <UniversalCard
        key={idStr}
        layout="vertical"
        title={
          mason.name ||
          mason.username ||
          t("class_dd_unknown", "Unknown")
        }
        subtitle={
          mason.tagline ||
          t("verified_mason_badge", "Verified {Mason}")
        }
        image={mason.avatar_url || undefined}
        icon={t("icon_construction", "construction")}
        onClick={() => {
          if (onOpenMasonProfile) onOpenMasonProfile(idStr);
        }}
        imageOverlay={
          <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-end pointer-events-none">
            <span
              className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-black uppercase tracking-wider flex items-center gap-1 ${
                isFollowed
                  ? "text-[var(--success)]"
                  : "text-[var(--accent)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[12px]">
                {isFollowed
                  ? t("icon_check_circle", "check_circle")
                  : t("icon_verified", "verified")}
              </span>
              <span>
                {isFollowed
                  ? t("tab_following", "Following")
                  : t("verified_mason_badge", "Verified {Mason}")}
              </span>
            </span>
          </div>
        }
        footer={
          <div className="flex items-center justify-between gap-2 w-full pt-1">
            <span className="text-[10px] font-bold text-[var(--subtext)] truncate">
              {t("feed_channel_label", "Release Channel")}
            </span>
            <button
              type="button"
              disabled={isBusy}
              onClick={(e) => handleToggleChannelFollow(e, mason)}
              className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[10px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer hover:opacity-90 transition-opacity ${
                isFollowed
                  ? "text-[var(--subtext)] hover:text-[var(--danger)]"
                  : "text-[var(--accent)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[13px]">
                {isFollowed
                  ? t("icon_person_remove", "person_remove")
                  : t("icon_person_add", "person_add")}
              </span>
              <span>
                {isFollowed
                  ? t("btn_unfollow", "Unfollow")
                  : t("btn_follow", "Follow")}
              </span>
            </button>
          </div>
        }
      />
    );
  };

  if (isOffline) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center animate-in fade-in duration-300 gap-6">
        <span className="material-symbols-outlined !text-[6rem] opacity-20 text-[var(--text)] drop-shadow-lg">
          {t("icon_wifi_off", "wifi_off")}
        </span>
        <h2 className="text-2xl font-black capitalize tracking-[0.2em] opacity-50">
          {t("offline_mode_title", "Offline Mode")}
        </h2>
        <p className="text-xs font-bold capitalize tracking-widest opacity-40 text-center max-w-md">
          {t(
            "offline_mode_desc",
            "This module requires a secure network connection. Please restore your connection or disable Local Network Only mode in preferences."
          )}
        </p>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 px-8 py-4 rounded-2xl glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] shadow-xl hover:border-[color-mix(in_srgb,var(--text)_30%,transparent)] hover:scale-[1.02] active:scale-95 transition-all flex items-center gap-3 text-[10px] font-black capitalize tracking-widest group cursor-pointer"
        >
          <span className="material-symbols-outlined !text-lg opacity-60 group-hover:opacity-100 group-hover:rotate-180 transition-all duration-500">
            {t("icon_refresh", "refresh")}
          </span>
          {t("offline_mode_refresh", "Refresh Connection")}
        </button>
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col animate-in fade-in duration-300">
      <ViewHeader
        title={t("feed_title", "Community Feed")}
        subtitle={t(
          "feed_chronological_clean_sub",
          "Chronological {Mason} release notes, patch advisories, and followed creator channels"
        )}
        icon={t("icon_satellite_alt", "satellite_alt")}
        iconColorClass="text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)]"
        shape="circle"
        breadcrumb={activeTabBreadcrumb}
        onTitleClick={() => {
          setActiveTab("OVERVIEW");
          resetFilters();
        }}
      >
        <div className="animate-in slide-in-from-top-4 duration-500 relative z-20 w-full xl:w-auto overflow-hidden">
          <ActionPill
            hideSearch={activeTab === "OVERVIEW"}
            searchQuery={searchQuery || ""}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={
              activeTab === "CHANNELS"
                ? t("search", "Search")
                : t("mason_search_placeholder", "Search {dispatches}...")
            }
            actions={[
              {
                id: "mason-channels",
                icon: t("icon_groups", "groups"),
                label: t("feed_manage_channels_btn", "{Mason} Channels"),
                onClick: () => setActiveTab("CHANNELS"),
              },
            ]}
            primaryPopover={
              activeTab !== "OVERVIEW" && activeTab !== "CHANNELS"
                ? {
                    icon: t("icon_tune", "tune"),
                    label: t("filters", "Filters"),
                    content: (
                      <div className="flex flex-col w-[300px] p-4 max-w-[calc(100vw-40px)] gap-4">
                        <div className="flex flex-col gap-2">
                          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("feed_filter_order_label", "Chronological Order")}
                          </span>
                          <CustomDropdown
                            flat={true}
                            variant="pill"
                            disableTint={true}
                            value={chronoOrder}
                            options={[
                              {
                                id: "NEWEST",
                                label: t("sort_newest", "Newest"),
                              },
                              {
                                id: "OLDEST",
                                label: t("sort_oldest", "Oldest"),
                              },
                            ]}
                            onChange={(val: any) =>
                              setChronoOrder(
                                (Array.isArray(val) ? val[0] : val) as ChronologicalOrder
                              )
                            }
                          />
                        </div>

                        {activeTab !== "ADVISORIES" && (
                          <>
                            <div className="w-full h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)]" />
                            <div className="flex flex-col gap-2">
                              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                {t("category", "Category")}
                              </span>
                              <CustomDropdown
                                flat={true}
                                variant="pill"
                                disableTint={true}
                                value={categoryFilter}
                                options={[
                                  {
                                    id: "ALL",
                                    label: t("all", "All"),
                                  },
                                  {
                                    id: "ADVISORY",
                                    label: t("feed_tab_advisories", "Advisories"),
                                  },
                                  {
                                    id: "RELEASE",
                                    label: t("feed_cat_releases", "{Mod} Releases & Notes"),
                                  },
                                  {
                                    id: "POLL",
                                    label: t("poll_badge_active", "Poll"),
                                  },
                                ]}
                                onChange={(val: any) =>
                                  setCategoryFilter(
                                    (Array.isArray(val)
                                      ? val[0]
                                      : val) as DispatchCategoryFilter
                                  )
                                }
                              />
                            </div>
                          </>
                        )}

                        <div className="w-full h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)]" />

                        <div className="flex flex-col gap-2">
                          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("date_range", "Date Range")}
                          </span>
                          <div className="flex flex-col gap-2">
                            <CustomDatePicker
                              flat={true}
                              value={startDate}
                              onChange={setStartDate}
                              placeholder={t("filter_start_date", "Start Date")}
                            />
                            <CustomDatePicker
                              flat={true}
                              value={endDate}
                              onChange={setEndDate}
                              placeholder={t("filter_end_date", "End Date")}
                            />
                          </div>
                        </div>

                        {hasActiveFilters && (
                          <ActionButton
                            icon={t("icon_close", "close")}
                            label={t("btn_clear", "Clear Filters")}
                            onClick={resetFilters}
                            className="w-full mt-1"
                            variant="danger"
                          />
                        )}
                      </div>
                    ),
                  }
                : undefined
            }
          />
        </div>
      </ViewHeader>

      <div className="flex flex-col w-full gap-3 mb-8 md:mb-10 relative z-10 animate-in slide-in-from-top-4 duration-500 shrink-0">
        <StatTileCarousel>
          <DashboardStatTile
            variant="tab"
            icon={t("icon_dashboard", "dashboard")}
            label={t("tab_overview", "Overview")}
            number=""
            onClick={() => {
              setActiveTab("OVERVIEW");
              resetFilters();
            }}
            isActive={activeTab === "OVERVIEW"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_explore", "explore")}
            label={t("tab_discover", "Network Feed")}
            number={allPosts.length}
            onClick={() => {
              setActiveTab("DISCOVER");
            }}
            isActive={activeTab === "DISCOVER"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_campaign", "campaign")}
            label={t("feed_tab_advisories", "Advisories")}
            number={advisoryPostsAll.length}
            onClick={() => {
              setActiveTab("ADVISORIES");
              setCategoryFilter("ALL");
            }}
            isActive={activeTab === "ADVISORIES"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_diversity_1", "diversity_1")}
            label={t("tab_following", "Following")}
            number={followingPostsAll.length}
            onClick={() => {
              setActiveTab("FOLLOWING");
            }}
            isActive={activeTab === "FOLLOWING"}
          />
          <DashboardStatTile
            variant="tab"
            icon={t("icon_groups", "groups")}
            label={t("feed_manage_channels_btn", "{Mason} Channels")}
            number={followedMasonIds.length}
            onClick={() => {
              setSearchQuery("");
              setActiveTab("CHANNELS");
            }}
            isActive={activeTab === "CHANNELS"}
          />
        </StatTileCarousel>
      </div>

      {activeTab === "OVERVIEW" ? (
        <div className="flex-1 w-full pb-12">
          <CommandScreenLayout>
            <CommandScreenBody>
              <CommandScreenMain>
                <div className="flex flex-col gap-8 w-full">
                  {/* Lane 1: Official Advisories & Pinned Bulletins */}
                  {advisoryPostsAll.length > 0 && (
                    <div className="flex flex-col gap-4 w-full">
                      <CommandScreenSectionHeading
                        title={t(
                          "feed_lane_advisories_title",
                          "Official Advisories & Pinned {Dispatches}"
                        )}
                        subtitle={t(
                          "feed_lane_advisories_sub",
                          "Patch readiness bulletins, urgent workspace alerts, and pinned announcements."
                        )}
                        icon={t("icon_campaign", "campaign")}
                        onJump={() => setActiveTab("ADVISORIES")}
                      />
                      <div className="sa-card-grid">
                        <LiquidGlassAlertCard
                          icon={t("icon_campaign", "campaign")}
                          accentVar="var(--warning)"
                          badgeIcon={t("icon_keep", "keep")}
                          badgeLabel={`${advisoryPostsAll.length} ${t(
                            "feed_tab_advisories",
                            "Advisories"
                          )}`}
                          overline={t("feed_tab_advisories", "Advisories")}
                          title={t(
                            "feed_advisories_lead_title",
                            "Workspace & Patch Bulletins"
                          )}
                          description={t(
                            "feed_advisories_lead_desc",
                            "Review pinned patch notes, DEFCON advisories, and official workspace notices in chronological order."
                          )}
                          actionLabel={t("view_all", "View All")}
                          actionIcon={t("icon_arrow_forward", "arrow_forward")}
                          onAction={() => setActiveTab("ADVISORIES")}
                        />
                        {advisoryPostsAll.slice(0, 3).map((p, idx) => (
                          <MasonPostCard
                            key={p.id}
                            post={p}
                            index={idx}
                            onPostClick={handlePostClick}
                            onToggleLike={handleToggleLike}
                            onOpenMasonProfile={onOpenMasonProfile}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Lane 2: Latest Chronological Dispatches */}
                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={t("feed_recent_digest_title", "Latest Release {Dispatches}")}
                      subtitle={t(
                        "feed_recent_clean_sub",
                        "Chronological Verified {Mason} changelogs and updates with zero algorithmic ranking."
                      )}
                      icon={t("icon_satellite_alt", "satellite_alt")}
                      onJump={() => setActiveTab("DISCOVER")}
                    />

                    {loading ? (
                      <EmptyState
                        icon={t("icon_sync", "sync")}
                        title={t("loading", "Loading")}
                        className="animate-pulse"
                      />
                    ) : allPosts.length === 0 ? (
                      <EmptyState
                        icon={t("icon_dynamic_feed", "dynamic_feed")}
                        title={t("no_posts", "No Community Posts Found")}
                      />
                    ) : (
                      <div className="sa-card-grid">
                        <LiquidGlassAlertCard
                          icon={t("icon_satellite_alt", "satellite_alt")}
                          accentVar="var(--accent)"
                          badgeIcon={t("icon_schedule", "schedule")}
                          badgeLabel={`${allPosts.length} ${t("tab_posts", "{Dispatches}")}`}
                          overline={t("feed_chronological_badge", "Chronological Bulletin")}
                          title={t("feed_lead_card_title", "Release & Changelog Digest")}
                          description={t(
                            "feed_lead_clean_desc",
                            "Browse Verified {Mason} release notes chronologically or subscribe to specific creator channels."
                          )}
                          actionLabel={t("view_all", "View All")}
                          actionIcon={t("icon_explore", "explore")}
                          actionVariant="accent"
                          onAction={() => setActiveTab("DISCOVER")}
                          secondaryActionIcon={t("icon_groups", "groups")}
                          secondaryActionTooltip={t(
                            "feed_manage_channels_btn",
                            "{Mason} Channels"
                          )}
                          onSecondaryAction={() => setActiveTab("CHANNELS")}
                        />
                        {(followingPostsAll.length > 0 ? followingPostsAll : allPosts)
                          .slice(0, 7)
                          .map((p, idx) => (
                            <MasonPostCard
                              key={p.id}
                              post={p}
                              index={idx}
                              onPostClick={handlePostClick}
                              onToggleLike={handleToggleLike}
                              onOpenMasonProfile={onOpenMasonProfile}
                            />
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              </CommandScreenMain>

              <CommandScreenSidebar
                title={t("quick_actions", "Quick Actions")}
                icon={t("icon_bolt", "bolt")}
                metrics={
                  <>
                    <CommandScreenMetricTile
                      icon={t("icon_dynamic_feed", "dynamic_feed")}
                      value={allPosts.length}
                      label={t("tab_posts", "{Dispatches}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setActiveTab("DISCOVER")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_campaign", "campaign")}
                      value={advisoryPostsAll.length}
                      label={t("feed_tab_advisories", "Advisories")}
                      valueColorClass={
                        advisoryPostsAll.length > 0
                          ? "text-[var(--warning)]"
                          : "theme-text-accent"
                      }
                      onClick={() => setActiveTab("ADVISORIES")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_construction", "construction")}
                      value={verifiedMasonsCount}
                      label={t("term_masons", "{Masons}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setActiveTab("CHANNELS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_groups", "groups")}
                      value={followedMasonIds.length}
                      label={t("feed_stat_network", "Your Network")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setActiveTab("CHANNELS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_diversity_1", "diversity_1")}
                      value={followingPostsAll.length}
                      label={t("tab_following", "Following")}
                      valueColorClass="text-[var(--success)]"
                      onClick={() => setActiveTab("FOLLOWING")}
                    />
                    <CommandScreenMetricTile
                      icon={
                        isOffline
                          ? t("icon_cloud_off", "cloud_off")
                          : t("icon_cloud_done", "cloud_done")
                      }
                      value={
                        isOffline
                          ? t("status_standby", "Offline")
                          : t("online", "Online")
                      }
                      label={t("status", "Status")}
                      valueColorClass={
                        isOffline ? "text-[var(--warning)]" : "text-[var(--success)]"
                      }
                    />
                  </>
                }
              >
                <CommandScreenQuickLink
                  icon={t("icon_explore", "explore")}
                  title={t("tab_discover", "Network Feed")}
                  subtitle={`${allPosts.length} ${t("tab_posts", "{Dispatches}")}`}
                  iconColorClass="text-[var(--accent)]"
                  onClick={() => setActiveTab("DISCOVER")}
                />
                <CommandScreenQuickLink
                  icon={t("icon_campaign", "campaign")}
                  title={t("feed_tab_advisories", "Advisories")}
                  subtitle={`${advisoryPostsAll.length} ${t(
                    "feed_tab_advisories",
                    "Advisories"
                  )}`}
                  iconColorClass="text-[var(--warning)]"
                  onClick={() => setActiveTab("ADVISORIES")}
                />
                <CommandScreenQuickLink
                  icon={t("icon_groups", "groups")}
                  title={t("feed_manage_channels_btn", "{Mason} Channels")}
                  subtitle={`${followedMasonIds.length} ${t("tab_following", "Following")}`}
                  iconColorClass="text-[var(--success)]"
                  onClick={() => setActiveTab("CHANNELS")}
                />
                <CommandScreenQuickLink
                  icon={t("icon_contact_support", "contact_support")}
                  title={t("open_support_ticket_btn", "Open Support Ticket")}
                  subtitle={t("feed_support_ticket_sub", "Tier 0 Guarded {Mason} Support")}
                  iconColorClass="text-[var(--accent)]"
                  onClick={() => {
                    const modalState = useModalStore.getState();
                    modalState.setSupportPanelStream("community");
                    modalState.setIsSupportPanelOpen(true);
                  }}
                />
              </CommandScreenSidebar>
            </CommandScreenBody>
          </CommandScreenLayout>
        </div>
      ) : activeTab === "CHANNELS" ? (
        /* Dedicated Hub to See & Manage Who You Follow + Browse Verified Masons */
        <div className="flex-1 flex flex-col gap-8 pr-2 pb-16">
          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              title={t("network_subtitle", "Followed {Mason} Channels")}
              subtitle={t(
                "mason_channels_followed_sub",
                "Creators you currently follow locally or across devices."
              )}
              icon={t("icon_diversity_1", "diversity_1")}
            />
            {filteredFollowedMasons.length === 0 ? (
              <EmptyState
                icon={t("icon_diversity_1", "diversity_1")}
                title={
                  searchQuery.trim()
                    ? t("feed_no_matching_masons", "No Matching {Masons}")
                    : t("no_masons_followed", "You aren't following anyone yet.")
                }
                subtitle={t(
                  "feed_follow_directory_hint",
                  "Select Follow on any Verified {Mason} card below to subscribe to their release notes."
                )}
                minHeightClass="min-h-[170px]"
              />
            ) : (
              <div className="sa-card-grid">
                {filteredFollowedMasons.map((mason) =>
                  renderMasonChannelCard(mason)
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              title={t("auth_tour_stage_4_badge", "Verified {Masons}")}
              subtitle={t(
                "mason_channels_directory_sub",
                "Browse all Verified {Mason} release channels in this workspace."
              )}
              icon={t("icon_verified", "verified")}
            />
            {loading && directoryMasons.length === 0 ? (
              <EmptyState
                icon={t("icon_sync", "sync")}
                title={t("loading", "Loading")}
                className="animate-pulse"
              />
            ) : filteredDirectoryMasons.length === 0 ? (
              <EmptyState
                icon={t("icon_groups", "groups")}
                title={t("feed_no_matching_masons", "No Matching {Masons}")}
                action={
                  searchQuery.trim() ? (
                    <ActionButton
                      variant="glass"
                      icon={t("icon_close", "close")}
                      label={t("clear", "Clear")}
                      onClick={() => setSearchQuery("")}
                    />
                  ) : undefined
                }
              />
            ) : (
              <div ref={masonsVirtual.containerRef} className="w-full">
                {masonsVirtual.topPadding > 0 && (
                  <div style={{ height: masonsVirtual.topPadding }} />
                )}
                <div ref={masonsVirtual.gridRef} className="sa-card-grid">
                  {visibleDirectoryMasons.map((mason) =>
                    renderMasonChannelCard(mason)
                  )}
                </div>
                {masonsVirtual.bottomPadding > 0 && (
                  <div style={{ height: masonsVirtual.bottomPadding }} />
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Lazy-Loaded Virtualized Chronological Feed Tabs (Zero Algorithmic Ranking & Zero Pagination Bars) */
        <div className="flex-1 flex flex-col gap-5 pr-2 pb-16">
          {loading ? (
            <EmptyState
              icon={t("icon_sync", "sync")}
              title={t("loading", "Loading")}
              className="animate-pulse"
            />
          ) : activeTab === "FOLLOWING" && followedMasonIds.length === 0 ? (
            <EmptyState
              icon={t("icon_diversity_1", "diversity_1")}
              title={t("no_masons_followed", "You aren't following anyone yet.")}
              subtitle={t(
                "feed_follow_channels_empty_sub",
                "Subscribe to Verified {Mason} release channels locally or in your account to filter updates to creators you use."
              )}
              action={
                <ActionButton
                  variant="accent"
                  icon={t("icon_groups", "groups")}
                  label={t("feed_browse_masons_btn", "Browse Verified {Masons}")}
                  onClick={() => setActiveTab("CHANNELS")}
                />
              }
            />
          ) : filteredTabPosts.length === 0 ? (
            <EmptyState
              icon={
                hasActiveFilters
                  ? t("icon_search_off", "search_off")
                  : t("icon_dynamic_feed", "dynamic_feed")
              }
              title={t("no_posts", "No Community Posts Found")}
              action={
                hasActiveFilters ? (
                  <ActionButton
                    variant="glass"
                    icon={t("icon_filter_alt_off", "filter_alt_off")}
                    label={t("btn_clear", "Clear Filters")}
                    onClick={resetFilters}
                  />
                ) : activeTab === "FOLLOWING" ? (
                  <ActionButton
                    variant="accent"
                    icon={t("icon_groups", "groups")}
                    label={t("feed_manage_channels_btn", "{Mason} Channels")}
                    onClick={() => setActiveTab("CHANNELS")}
                  />
                ) : undefined
              }
            />
          ) : (
            <div ref={postsVirtual.containerRef} className="w-full">
              {postsVirtual.topPadding > 0 && (
                <div style={{ height: postsVirtual.topPadding }} />
              )}
              <div ref={postsVirtual.gridRef} className="sa-card-grid">
                {activeTab === "FOLLOWING" && postsVirtual.startIndex === 0 && (
                  <LiquidGlassAlertCard
                    icon={t("icon_groups", "groups")}
                    accentVar="var(--success)"
                    badgeIcon={t("icon_diversity_1", "diversity_1")}
                    badgeLabel={`${followedMasonIds.length} ${t(
                      "tab_following",
                      "Following"
                    )}`}
                    overline={t("feed_stat_network", "Your Network")}
                    title={t("feed_manage_channels_btn", "{Mason} Channels")}
                    description={t(
                      "feed_following_lead_desc",
                      "View and manage the Verified {Masons} you follow in chronological order."
                    )}
                    actionLabel={t("feed_manage_channels_btn", "{Mason} Channels")}
                    actionIcon={t("icon_groups", "groups")}
                    actionVariant="accent"
                    onAction={() => setActiveTab("CHANNELS")}
                  />
                )}
                {visibleTabPosts.map((p, idx) => (
                  <MasonPostCard
                    key={p.id}
                    post={p}
                    index={postsVirtual.startIndex + idx}
                    onPostClick={handlePostClick}
                    onToggleLike={handleToggleLike}
                    onOpenMasonProfile={onOpenMasonProfile}
                  />
                ))}
              </div>
              {postsVirtual.bottomPadding > 0 && (
                <div style={{ height: postsVirtual.bottomPadding }} />
              )}
            </div>
          )}
        </div>
      )}

      {activeAsset && (
        <AssetPreviewSidebar
          assetType={activeAsset.type}
          assetId={activeAsset.id}
          onClose={() => setActiveAsset(null)}
        />
      )}

      {selectedPost && (
        <MasonPostViewer
          post={selectedPost}
          onClose={() => setSelectedPost(null)}
          onOpenMasonProfile={onOpenMasonProfile}
          onAssetClick={(type, id) => setActiveAsset({ type, id })}
          userId={userId}
        />
      )}

      {isFollowingPanelOpen && (
        <MasonFollowingSidePanel
          isOpen={isFollowingPanelOpen}
          onClose={() => setFollowingPanelOpen(false)}
          userId={userId}
          followedMasonIds={followedMasonIds}
          onFollowedChanged={() => {
            void refreshFollowedChannels();
          }}
          onOpenMasonProfile={(masonId) => {
            setFollowingPanelOpen(false);
            if (onOpenMasonProfile) onOpenMasonProfile(masonId);
          }}
        />
      )}
    </div>
  );
}
