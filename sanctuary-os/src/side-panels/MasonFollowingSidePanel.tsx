import { useState, useEffect, useMemo, useCallback } from "react";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  EmptyState,
  ActionPill,
  VAULT_CHIP_CLASS,
} from "../shared";
import { DashboardStatTile } from "../shared-components/layout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { useLexicon } from "../LexiconContext";
import { supabase } from "../supabase";
import {
  getSupporterState,
  toggleLocalFollow,
} from "../utils/supporter/vaultSync";

const DRAWER_MAX_VISIBLE = 120;

type DrawerTab = "FOLLOWING" | "DIRECTORY";

export default function MasonFollowingSidePanel({
  isOpen,
  onClose,
  userId,
  followedMasonIds = [],
  onFollowedChanged,
  onOpenMasonProfile,
}: {
  isOpen: boolean;
  onClose: () => void;
  userId: string | null;
  followedMasonIds?: string[];
  onFollowedChanged?: () => void;
  onOpenMasonProfile: (masonId: string) => void;
}) {
  const { t } = useLexicon();
  const [loading, setLoading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [directoryMasons, setDirectoryMasons] = useState<any[]>([]);
  const [followedFallbackMap, setFollowedFallbackMap] = useState<
    Record<string, any>
  >({});
  const [followedSet, setFollowedSet] = useState<Set<string>>(
    () => new Set(followedMasonIds.map(String))
  );
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(() =>
    followedMasonIds.length > 0 ? "FOLLOWING" : "DIRECTORY"
  );
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    setFollowedSet(new Set(followedMasonIds.map(String)));
  }, [followedMasonIds]);

  const loadChannels = useCallback(async () => {
    setLoading(true);
    try {
      const nextFollowedIds = new Set<string>(followedMasonIds.map(String));
      const fallbackEntries: Record<string, any> = {};

      // 1. Zero-PII local Vault SQLite / localStorage follows
      try {
        const localState = await getSupporterState(
          undefined,
          userId || undefined
        );
        for (const f of localState?.follows || []) {
          if (f?.mason_id) {
            const idStr = String(f.mason_id);
            nextFollowedIds.add(idStr);
            fallbackEntries[idStr] = {
              id: idStr,
              name: f.mason_name || idStr,
              avatar_url: f.avatar_url || "",
              is_verified: true,
            };
          }
        }
      } catch {
        // Non-fatal offline fallback
      }

      // 2. Cloud mason_followers (when authenticated) + Verified Masons directory
      const localOnly =
        typeof localStorage !== "undefined" &&
        localStorage.getItem("sanctuary_local_only") === "true";

      if (!localOnly && (typeof navigator === "undefined" || navigator.onLine)) {
        const directoryPromise = supabase
          .from("masons")
          .select("*")
          .order("name", { ascending: true })
          .limit(80);

        const cloudFollowsPromise = userId
          ? supabase
              .from("mason_followers")
              .select("mason_id, masons(*)")
              .eq("user_id", userId)
          : Promise.resolve({ data: null, error: null });

        const [dirRes, followRes] = await Promise.all([
          directoryPromise,
          cloudFollowsPromise,
        ]);

        if (!dirRes.error && Array.isArray(dirRes.data)) {
          setDirectoryMasons(dirRes.data);
        }

        if (!followRes.error && Array.isArray(followRes.data)) {
          for (const row of followRes.data as any[]) {
            if (row?.mason_id) {
              const idStr = String(row.mason_id);
              nextFollowedIds.add(idStr);
              if (row.masons) {
                fallbackEntries[idStr] = row.masons;
              }
            }
          }
        }
      }

      setFollowedFallbackMap(fallbackEntries);
      setFollowedSet(nextFollowedIds);
      setDrawerTab((prev) =>
        prev === "FOLLOWING" && nextFollowedIds.size === 0 ? "DIRECTORY" : prev
      );
    } catch (err) {
      console.error("Failed to load Mason channels:", err);
    } finally {
      setLoading(false);
    }
  }, [followedMasonIds, userId]);

  useEffect(() => {
    if (isOpen) {
      setSearchQuery("");
      setDrawerTab(followedMasonIds.length > 0 ? "FOLLOWING" : "DIRECTORY");
      void loadChannels();
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const allKnownMasonsById = useMemo(() => {
    const map = new Map<string, any>();
    for (const [id, entry] of Object.entries(followedFallbackMap)) {
      map.set(String(id), entry);
    }
    for (const m of directoryMasons) {
      if (m?.id) {
        map.set(String(m.id), m);
      }
    }
    return map;
  }, [directoryMasons, followedFallbackMap]);

  const followedList = useMemo(() => {
    const items: any[] = [];
    for (const id of followedSet) {
      const found = allKnownMasonsById.get(String(id));
      if (found) {
        items.push(found);
      }
    }
    return items.sort((a, b) =>
      String(a.name || a.username || "").localeCompare(
        String(b.name || b.username || "")
      )
    );
  }, [allKnownMasonsById, followedSet]);

  const activeSourceList =
    drawerTab === "FOLLOWING" ? followedList : directoryMasons;

  const filteredMasons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeSourceList;
    return activeSourceList.filter((m) => {
      const name = String(m.name || m.username || "").toLowerCase();
      const tagline = String(m.tagline || m.bio || "").toLowerCase();
      return name.includes(q) || tagline.includes(q);
    });
  }, [activeSourceList, searchQuery]);

  const visibleMasons = useMemo(
    () => filteredMasons.slice(0, DRAWER_MAX_VISIBLE),
    [filteredMasons]
  );

  const handleToggleChannelFollow = async (
    e: React.MouseEvent,
    mason: any
  ) => {
    e.stopPropagation();
    const idStr = String(mason.id || "");
    if (!idStr || togglingId === idStr) return;

    setTogglingId(idStr);
    const wasFollowed = followedSet.has(idStr);
    const targetFollow = !wasFollowed;

    // Optimistic update
    setFollowedSet((prev) => {
      const next = new Set(prev);
      if (targetFollow) next.add(idStr);
      else next.delete(idStr);
      return next;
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
      // Reconcile if local SQLite state was inverted vs cloud state
      if (localNow !== targetFollow) {
        await toggleLocalFollow({
          masonId: idStr,
          masonName: mason.name || mason.username || "",
          avatarUrl: mason.avatar_url || "",
        });
      }

      const localOnly =
        typeof localStorage !== "undefined" &&
        localStorage.getItem("sanctuary_local_only") === "true";
      if (
        userId &&
        !localOnly &&
        (typeof navigator === "undefined" || navigator.onLine)
      ) {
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

      onFollowedChanged?.();
    } catch (err) {
      console.error("Failed to toggle Mason channel subscription:", err);
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("feed_manage_channels_btn", "{Mason} Channels")}
      subtitle={t(
        "network_subtitle",
        "Manage followed Verified {Mason} release channels"
      )}
      icon={t("icon_groups", "groups")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] md:w-[760px]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_groups", "groups")}
          overline={t("feed_chronological_badge", "Chronological Bulletin")}
          title={t("feed_manage_channels_btn", "{Mason} Channels")}
          description={t(
            "mason_channels_drawer_desc",
            "Subscribe to Verified {Mason} release channels locally or across devices with zero algorithmic ranking."
          )}
          badge={`${followedSet.size}`}
          badgeIcon={t("icon_diversity_1", "diversity_1")}
          variant="accent"
        />

        <div className="grid grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            icon={t("icon_diversity_1", "diversity_1")}
            label={t("tab_following", "Following")}
            number={followedList.length}
            isActive={drawerTab === "FOLLOWING"}
            onClick={() => {
              setDrawerTab("FOLLOWING");
            }}
          />
          <DashboardStatTile
            variant="filter"
            icon={t("icon_verified", "verified")}
            label={t("auth_tour_stage_4_badge", "Verified {Masons}")}
            number={directoryMasons.length}
            isActive={drawerTab === "DIRECTORY"}
            onClick={() => {
              setDrawerTab("DIRECTORY");
            }}
          />
        </div>

        <ActionPill
          searchQuery={searchQuery}
          setSearchQuery={(val: string) => {
            setSearchQuery(val);
          }}
          searchPlaceholder={t("search", "Search")}
        />

        <UniversalGroup
          title={
            drawerTab === "FOLLOWING"
              ? t("tab_following", "Following")
              : t("auth_tour_stage_4_badge", "Verified {Masons}")
          }
          icon={
            drawerTab === "FOLLOWING"
              ? t("icon_diversity_1", "diversity_1")
              : t("icon_verified", "verified")
          }
        >
          {loading && visibleMasons.length === 0 ? (
            <EmptyState
              icon={t("icon_sync", "sync")}
              title={t("loading", "Loading...")}
              minHeightClass="min-h-[200px]"
            />
          ) : visibleMasons.length === 0 ? (
            <EmptyState
              icon={t("icon_groups", "groups")}
              title={
                drawerTab === "FOLLOWING"
                  ? t("no_masons_followed", "You aren't following anyone yet.")
                  : t("feed_empty_filtered_title", "No Matching {Dispatches}")
              }
              subtitle={
                drawerTab === "FOLLOWING"
                  ? t(
                      "feed_following_empty_desc",
                      "Switch to Verified {Masons} above to subscribe to release channels."
                    )
                  : t("comm_link_quiet", "Your feed is quiet.")
              }
              minHeightClass="min-h-[200px]"
            />
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visibleMasons.map((mason) => {
                  const idStr = String(mason.id);
                  const isFollowed = followedSet.has(idStr);
                  const isBusy = togglingId === idStr;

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
                      onClick={() => onOpenMasonProfile(idStr)}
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
                                : t(
                                    "verified_mason_badge",
                                    "Verified {Mason}"
                                  )}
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
                })}
              </div>
            </div>
          )}
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
