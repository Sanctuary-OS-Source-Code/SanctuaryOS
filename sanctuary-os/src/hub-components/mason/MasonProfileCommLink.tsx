import MasonPostCard from "./MasonPostCard";
import { EmptyState } from "../../shared";

export default function MasonProfileCommLink({
  posts,
  modSearch,
  handlePostClick,
  handleToggleLike,
  isSidePanel,
  t,
}: any) {
  const filteredPosts = [...(posts || [])]
    .filter((p: any) => {
      if (!modSearch) return true;
      const q = modSearch.toLowerCase();
      return (
        (p.title || "").toLowerCase().includes(q) ||
        (p.content || "").toLowerCase().includes(q)
      );
    })
    .sort((a: any, b: any) => {
      const aPin = a?.is_pinned === true || a?.is_pinned === "true" ? 1 : 0;
      const bPin = b?.is_pinned === true || b?.is_pinned === "true" ? 1 : 0;
      if (bPin !== aPin) return bPin - aPin;
      return (
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
    });

  const gridClass = isSidePanel
    ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 w-full"
    : "sa-card-grid";

  return (
    <>
      {filteredPosts.length === 0 ? (
        <EmptyState
          icon={t("icon_satellite_alt", "satellite_alt")}
          title={t("no_posts", "No Transmissions Found")}
          minHeightClass="min-h-[300px]"
        />
      ) : (
        <div className={gridClass}>
          {filteredPosts.map((p: any, index: number) => (
            <MasonPostCard
              key={p.id}
              post={p}
              index={index}
              isFeatured={false}
              isCompact={Boolean(isSidePanel)}
              onPostClick={handlePostClick}
              onToggleLike={handleToggleLike}
            />
          ))}
        </div>
      )}
    </>
  );
}
