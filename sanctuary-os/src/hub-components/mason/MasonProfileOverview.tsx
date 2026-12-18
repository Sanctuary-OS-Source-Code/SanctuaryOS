import React from "react";
import {
  getModIcon,
  getExtensionRegex,
  stripMarkdown,
  EmptyState,
  formatDisplayName,
  handleOpenUrl,
  VAULT_CHIP_CLASS,
  PanelHeaderGroup,
  PanelHeaderButton,
} from "../../shared";
import MasonPostCard from "./MasonPostCard";
import { UniversalCard } from "../../components/universal/UniversalCard";
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSidebar,
  CommandScreenMetricTile,
  CommandScreenQuickLink,
  CommandScreenSectionHeading,
} from "../SharedCommandScreenLayout";
import {
  DynamicThemePreviewBanner,
  DynamicLexiconPreviewBanner,
  DynamicBlueprintPreviewBanner,
  DynamicTemplatePreviewBanner,
  DynamicCreationKitPreviewBanner,
  DynamicArtifactPreviewBanner,
} from "../../chameleon-components/ThemeCard";
import { useStore } from "../../store";
import {
  openSanctuaryContextMenu,
  SanctuaryContextMenuItem,
} from "../../shared-components/ContextMenu";

const formatModCardTitle = (mod: any) => {
  const raw =
    String(mod?.displayName || mod?.name || "")
      .split(/[\\/]/)
      .pop() || "";
  return (
    raw
      .replace(getExtensionRegex(useStore.getState().activeGameSchema), "")
      .replace(
        /\.(zip|rar|7z|tar|gz|json|toml|yaml|yml|xml|cfg|ini|dll|asi|so|dylib|lua)$/i,
        ""
      )
      .replace(/_/g, " ")
      .trim() ||
    mod?.name ||
    ""
  );
};

export default function MasonProfileOverview({
  posts,
  mods,
  marketAssets,
  mason,
  masonId,
  followerCount = 0,
  isFollowing = false,
  isVerifiedSupporter = false,
  onOpenSupportModal,
  onClaimMasonProfile,
  masonAlerts,
  toggleFollow,
  toggleMasonAlert,
  setActiveView,
  setActiveAsset,
  setSelectedBlueprint,
  onModClick,
  activeGameSchema,
  handlePostClick,
  handleToggleLike,
  isOwner,
  onEditShowcase,
  isSidePanel,
  t,
}: any) {
  const showImages = useStore((state: any) => state.showImages);
  const blueprintAssets = (marketAssets || []).filter(
    (a: any) => a.asset_type === "blueprint"
  );
  const nonBlueprintAssets = (marketAssets || []).filter(
    (a: any) => a.asset_type !== "blueprint"
  );

  const sortedPosts = [...(posts || [])].sort((a: any, b: any) => {
    const aPin = a?.is_pinned === true || a?.is_pinned === "true" ? 1 : 0;
    const bPin = b?.is_pinned === true || b?.is_pinned === "true" ? 1 : 0;
    if (bPin !== aPin) return bPin - aPin;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const renderModStatusBadge = (mod: any) => {
    const rawStatus = String(mod?.status || "stable")
      .toLowerCase()
      .replace(/[\[\]"]/g, "");
    const s =
      rawStatus === "unverified" && mason?.is_verified ? "stable" : rawStatus;
    const isSandbox = s.toUpperCase().includes("SANDBOX");
    const icon = isSandbox
      ? t("icon_science", "science")
      : s === "stable" || s === "verified"
        ? t("icon_verified", "verified")
        : s === "unstable"
          ? t("icon_warning", "warning")
          : s === "broken" || s === "corrupted"
            ? t("icon_error", "error")
            : s === "under review" || s === "pending"
              ? t("icon_schedule", "schedule")
              : t("icon_verified", "verified");
    const iconColor =
      s === "stable" || s === "verified"
        ? "text-[var(--success)]"
        : s === "unstable"
          ? "text-[var(--warning)]"
          : s === "broken" || s === "corrupted"
            ? "text-[var(--danger)]"
            : "text-[var(--accent)]";
    const label = isSandbox
      ? t("studio_badge_sandbox", "Sandbox")
      : s === "verified"
        ? t("verified", "Verified")
        : s === "stable"
          ? t("status_stable", "Stable")
          : s;
    return (
      <div className={VAULT_CHIP_CLASS}>
        <span className={`material-symbols-outlined !text-[12px] ${iconColor}`}>
          {icon}
        </span>
        <span>{label}</span>
      </div>
    );
  };

  const editShowcaseAction =
    isOwner && onEditShowcase ? (
      <PanelHeaderGroup>
        <PanelHeaderButton
          icon={t("icon_edit", "edit")}
          tooltip={t("panel_pin_details", "Feature Assignment")}
          tooltipSubtitle={t(
            "panel_pin_subtitle",
            "Select items to pin to your profile showcase"
          )}
          onClick={onEditShowcase}
        />
      </PanelHeaderGroup>
    ) : undefined;

  const renderUniformFooter = (dateValue?: string | null) => (
    <div className="flex items-center justify-between w-full gap-2">
      <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
        {dateValue ? new Date(dateValue).toLocaleDateString() : ""}
      </span>
      <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0 ml-auto">
        {t("view_details", "View Details")}
        <span className="material-symbols-outlined !text-[14px]">
          {t("icon_arrow_forward", "arrow_forward")}
        </span>
      </span>
    </div>
  );

  const renderModShowcaseCard = (mod: any, compactCard = false) => {
    const isPinned =
      mason?.pinned_mod_id === mod.id || mason?.pinned_collection_id === mod.id;
    const isFolder = Boolean(
      mod.isVirtual || mod.isParent || mod.familyCount > 1
    );
    const cleanedTitle = formatModCardTitle(mod);
    const enrichedMod = {
      ...mod,
      author:
        mod.author && !String(mod.author).toLowerCase().includes("unknown")
          ? mod.author
          : mason?.name || mod.author,
      status:
        !mod.status || String(mod.status).toLowerCase() === "unverified"
          ? "verified"
          : mod.status,
    };

    return (
      <UniversalCard
        key={`mod-${mod.id}`}
        layout={compactCard ? "vertical-compact" : "vertical"}
        className="w-full h-full"
        image={showImages !== false && mod.image_url ? mod.image_url : undefined}
        icon={!mod.image_url ? getModIcon(mod, activeGameSchema, t) : undefined}
        customIcon={
          <DynamicArtifactPreviewBanner
            data={enrichedMod}
            icon={getModIcon(mod, activeGameSchema, t)}
            compact={compactCard}
            heightClass="h-full"
          />
        }
        title={cleanedTitle}
        subtitle={`${mason.name || t("unknown_mason", "Unknown {Mason}")}${
          mod.latest_version ? ` • ${mod.latest_version}` : ""
        }`}
        onClick={() =>
          onModClick({ ...mod, author: mason.name, isNexusView: true })
        }
        onContextMenu={(e) => {
          const items: SanctuaryContextMenuItem[] = [
            {
              id: "inspect",
              label: t("inspect", "Inspect"),
              icon: t("icon_open_in_new", "open_in_new"),
              variant: "accent",
              onClick: () =>
                onModClick({ ...mod, author: mason.name, isNexusView: true }),
            },
          ];
          if (isOwner && onEditShowcase) {
            items.push({
              id: "pin",
              label: t("panel_pin_details", "Feature Assignment"),
              icon: t("icon_push_pin", "push_pin"),
              onClick: () => onEditShowcase(),
            });
          }
          openSanctuaryContextMenu(e, {
            title: cleanedTitle,
            subtitle: mason.name || t("unknown_mason", "Unknown {Mason}"),
            statusLabel: isPinned
              ? t("pinned", "Pinned")
              : mod.latest_version || undefined,
            icon: getModIcon(mod, activeGameSchema, t),
            items,
          });
        }}
        imageOverlay={
          <div className="absolute top-3 left-3 z-30 flex flex-wrap items-center gap-1.5 pointer-events-none">
            {isPinned && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_push_pin", "push_pin")}
                </span>
                <span>{t("pinned", "Pinned")}</span>
              </div>
            )}
            {renderModStatusBadge(mod)}
          </div>
        }
        badges={
          <>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {String(mod.category_override || mod.name || "")
                  .toLowerCase()
                  .includes("script")
                  ? t("icon_terminal", "terminal")
                  : t("icon_deployed_code", "deployed_code")}
              </span>
              <span className="text-[var(--subtext)]">
                {mod.category_override || t("label_artifact", "{Mod}")}
              </span>
            </div>
            {isFolder && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_account_tree", "account_tree")}
                </span>
                <span>
                  +{mod.familyCount || mod.flavors?.length || 1}{" "}
                  {t("badge_modules_count", "Modules")}
                </span>
              </div>
            )}
            {mod.is_early_access && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-purple-400">
                  {t("icon_science", "science")}
                </span>
                <span>{t("badge_early_access", "Early Access")}</span>
              </div>
            )}
            {mod.is_paid && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-amber-400">
                  {t("icon_monetization_on", "monetization_on")}
                </span>
                <span>{t("badge_paid", "Paid")}</span>
              </div>
            )}
          </>
        }
        footer={renderUniformFooter(mod.updated_at || mod.created_at)}
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
          {mod.description ? stripMarkdown(mod.description) : ""}
        </p>
      </UniversalCard>
    );
  };

  const renderBlueprintShowcaseCard = (bp: any, compactCard = false) => {
    const isPinned = mason?.pinned_blueprint_id === bp.id;
    const bpIcon = t("icon_map", "map");
    return (
      <UniversalCard
        key={`bp-${bp.id}`}
        layout={compactCard ? "vertical-compact" : "vertical"}
        className="w-full h-full"
        image={showImages !== false && bp.image_url ? bp.image_url : undefined}
        icon={!bp.image_url ? bpIcon : undefined}
        customIcon={
          <DynamicBlueprintPreviewBanner
            data={bp}
            heightClass="h-full"
          />
        }
        title={formatDisplayName(bp.name) || bp.name}
        subtitle={mason.name || t("unknown_mason", "Unknown {Mason}")}
        onClick={() => setSelectedBlueprint(bp)}
        onContextMenu={(e) => {
          const items: SanctuaryContextMenuItem[] = [
            {
              id: "inspect",
              label: t("view_details", "View Details"),
              icon: t("icon_open_in_new", "open_in_new"),
              variant: "accent",
              onClick: () => setSelectedBlueprint(bp),
            },
          ];
          if (isOwner && onEditShowcase) {
            items.push({
              id: "pin",
              label: t("panel_pin_details", "Feature Assignment"),
              icon: t("icon_push_pin", "push_pin"),
              onClick: () => onEditShowcase(),
            });
          }
          openSanctuaryContextMenu(e, {
            title: formatDisplayName(bp.name) || bp.name,
            subtitle: mason.name || t("unknown_mason", "Unknown {Mason}"),
            statusLabel: isPinned
              ? t("pinned", "Pinned")
              : t("blueprint", "{Blueprint}"),
            icon: bpIcon,
            items,
          });
        }}
        imageOverlay={
          <div className="absolute top-3 left-3 z-30 flex items-center gap-1.5 pointer-events-none">
            {isPinned ? (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_push_pin", "push_pin")}
                </span>
                <span>{t("pinned", "Pinned")}</span>
              </div>
            ) : (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_verified", "verified")}
                </span>
                <span>{t("verified", "Verified")}</span>
              </div>
            )}
          </div>
        }
        badges={
          <>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {bpIcon}
              </span>
              <span>{t("blueprint", "{Blueprint}")}</span>
            </div>
            {(bp.json_data?.artifacts?.length || 0) > 0 && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_account_tree", "account_tree")}
                </span>
                <span>
                  +{bp.json_data.artifacts.length}{" "}
                  {t("badge_modules_count", "Modules")}
                </span>
              </div>
            )}
            {bp.is_early_access && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-purple-400">
                  {t("icon_science", "science")}
                </span>
                <span>{t("badge_early_access", "Early Access")}</span>
              </div>
            )}
            {bp.is_paid && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-amber-400">
                  {t("icon_monetization_on", "monetization_on")}
                </span>
                <span>{t("badge_paid", "Paid")}</span>
              </div>
            )}
          </>
        }
        footer={renderUniformFooter(bp.created_at)}
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
          {bp.description ? stripMarkdown(bp.description) : ""}
        </p>
      </UniversalCard>
    );
  };

  const renderAssetShowcaseCard = (asset: any, compactCard = false) => {
    const isPinned = mason?.pinned_asset_id === asset.id;
    const smIcon =
      asset.asset_type === "lexicon"
        ? t("icon_translate", "translate")
        : asset.asset_type === "chameleon"
          ? t("icon_palette", "palette")
          : asset.asset_type === "creation_kit"
            ? t("icon_construction", "construction")
            : t("icon_draw", "draw");
    const typeLabel =
      asset.asset_type === "workbench_template"
        ? t("ql_templates", "Templates")
        : asset.asset_type === "creation_kit"
          ? t("creation_kits_tab", "Creation Kits")
          : asset.asset_type === "chameleon"
            ? t("chameleon", "{Chameleon}")
            : t("tab_lexicons", "{Lexicons}");

    const previewNode =
      asset.asset_type === "chameleon" ? (
        <DynamicThemePreviewBanner
          data={{
            ...asset,
            ...(typeof asset.json_data === "object" ? asset.json_data : {}),
            name: asset.name,
            previewImage:
              showImages !== false
                ? asset.image_url || asset.json_data?.previewImage
                : undefined,
          }}
          heightClass="h-full"
        />
      ) : asset.asset_type === "lexicon" ? (
        <DynamicLexiconPreviewBanner
          data={asset}
          heightClass="h-full"
        />
      ) : asset.asset_type === "creation_kit" ? (
        <DynamicCreationKitPreviewBanner
          data={asset}
          heightClass="h-full"
        />
      ) : (
        <DynamicTemplatePreviewBanner
          data={asset}
          heightClass="h-full"
        />
      );

    return (
      <UniversalCard
        key={`asset-${asset.id}`}
        layout={compactCard ? "vertical-compact" : "vertical"}
        className="w-full h-full"
        image={
          showImages !== false && asset.image_url ? asset.image_url : undefined
        }
        icon={!asset.image_url ? smIcon : undefined}
        customIcon={previewNode}
        title={formatDisplayName(asset.name) || asset.name}
        subtitle={mason.name || t("unknown_mason", "Unknown {Mason}")}
        onClick={() =>
          setActiveAsset({ type: asset.asset_type, id: asset.id })
        }
        onContextMenu={(e) => {
          const items: SanctuaryContextMenuItem[] = [
            {
              id: "inspect",
              label: t("view_details", "View Details"),
              icon: t("icon_open_in_new", "open_in_new"),
              variant: "accent",
              onClick: () =>
                setActiveAsset({ type: asset.asset_type, id: asset.id }),
            },
          ];
          if (isOwner && onEditShowcase) {
            items.push({
              id: "pin",
              label: t("panel_pin_details", "Feature Assignment"),
              icon: t("icon_push_pin", "push_pin"),
              onClick: () => onEditShowcase(),
            });
          }
          openSanctuaryContextMenu(e, {
            title: formatDisplayName(asset.name) || asset.name,
            subtitle: mason.name || t("unknown_mason", "Unknown {Mason}"),
            statusLabel: isPinned ? t("pinned", "Pinned") : typeLabel,
            icon: smIcon,
            items,
          });
        }}
        imageOverlay={
          <div className="absolute top-3 left-3 z-30 flex items-center gap-1.5 pointer-events-none">
            {isPinned ? (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_push_pin", "push_pin")}
                </span>
                <span>{t("pinned", "Pinned")}</span>
              </div>
            ) : (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_verified", "verified")}
                </span>
                <span>{t("verified", "Verified")}</span>
              </div>
            )}
          </div>
        }
        badges={
          <div className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {smIcon}
            </span>
            <span>{typeLabel}</span>
          </div>
        }
        footer={renderUniformFooter(asset.created_at)}
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
          {asset.description ? stripMarkdown(asset.description) : ""}
        </p>
      </UniversalCard>
    );
  };

  const featuredMod =
    mods.find(
      (m: any) =>
        m.id === mason?.pinned_mod_id || m.id === mason?.pinned_collection_id
    ) || mods[0];
  const featuredBlueprint =
    blueprintAssets.find((b: any) => b.id === mason?.pinned_blueprint_id) ||
    blueprintAssets[0];
  const featuredAsset =
    nonBlueprintAssets.find((a: any) => a.id === mason?.pinned_asset_id) ||
    nonBlueprintAssets[0];

  // ==========================================================================
  // SIDE PANEL DRAWER MODE (SLEEK 3-COLUMN COMPACT CARDS)
  // ==========================================================================
  if (isSidePanel) {
    const showcaseCards: React.ReactNode[] = [];
    if (featuredMod) {
      showcaseCards.push(renderModShowcaseCard(featuredMod, true));
    }
    if (featuredBlueprint) {
      showcaseCards.push(renderBlueprintShowcaseCard(featuredBlueprint, true));
    }
    if (featuredAsset) {
      showcaseCards.push(renderAssetShowcaseCard(featuredAsset, true));
    }
    // Fill out a clean 3-card showcase row with extra mods/assets when available
    if (showcaseCards.length < 3 && mods.length > 1) {
      for (const extraMod of mods) {
        if (showcaseCards.length >= 3) break;
        if (extraMod.id !== featuredMod?.id) {
          showcaseCards.push(renderModShowcaseCard(extraMod, true));
        }
      }
    }

    return (
      <div className="flex flex-col gap-6 w-full pb-12">
        {showcaseCards.length > 0 && (
          <div className="flex flex-col gap-3.5 w-full">
            <CommandScreenSectionHeading
              title={t("showcase", "Showcase")}
              icon={t("icon_workspace_premium", "workspace_premium")}
              iconColorClass="text-[var(--warning)]"
              hideLine={true}
              actions={editShowcaseAction}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 w-full">
              {showcaseCards}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3.5 w-full">
          <CommandScreenSectionHeading
            title={t("comm_link_feed", "Comm-Link Feed")}
            icon={t("icon_satellite_alt", "satellite_alt")}
            iconColorClass="text-[var(--accent)]"
            hideLine={true}
          />
          {sortedPosts.length === 0 ? (
            <EmptyState
              icon={t("icon_satellite_alt", "satellite_alt")}
              title={t("profile_no_posts", "No {dispatches} found.")}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 w-full">
              {sortedPosts.map((p: any, index: number) => (
                <MasonPostCard
                  key={p.id}
                  post={p}
                  index={index}
                  isFeatured={false}
                  isCompact={true}
                  onPostClick={handlePostClick}
                  onToggleLike={handleToggleLike}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==========================================================================
  // FULL-PAGE MASON PROFILE (OS COMMAND SCREEN ARCHITECTURE)
  // ==========================================================================
  const alertsEnabled = Boolean(masonAlerts?.[masonId]);
  const firstAvailableAssetTab =
    blueprintAssets.length > 0
      ? "BLUEPRINTS"
      : nonBlueprintAssets.some((a: any) => a.asset_type === "chameleon")
        ? "CHAMELEONS"
        : nonBlueprintAssets.some((a: any) => a.asset_type === "lexicon")
          ? "LEXICONS"
          : nonBlueprintAssets.some((a: any) => a.asset_type === "creation_kit")
            ? "CREATION_KITS"
            : "TEMPLATES";

  let hasRenderedEditButton = false;
  const takeEditActionOnce = () => {
    if (hasRenderedEditButton) return undefined;
    hasRenderedEditButton = true;
    return editShowcaseAction;
  };

  // Use 4-item slices so 2-col (beside sidebar) and 4-col grids always form balanced rows with zero orphan cards
  const orderedMods = featuredMod
    ? [featuredMod, ...mods.filter((m: any) => m.id !== featuredMod.id)].slice(
        0,
        4
      )
    : [];

  const combinedFeaturedAssets: React.ReactNode[] = [];
  if (featuredBlueprint) {
    combinedFeaturedAssets.push(
      renderBlueprintShowcaseCard(featuredBlueprint, false)
    );
  }
  if (featuredAsset) {
    combinedFeaturedAssets.push(renderAssetShowcaseCard(featuredAsset, false));
  }
  for (const bp of blueprintAssets) {
    if (combinedFeaturedAssets.length >= 4) break;
    if (bp.id !== featuredBlueprint?.id) {
      combinedFeaturedAssets.push(renderBlueprintShowcaseCard(bp, false));
    }
  }
  for (const ast of nonBlueprintAssets) {
    if (combinedFeaturedAssets.length >= 4) break;
    if (ast.id !== featuredAsset?.id) {
      combinedFeaturedAssets.push(renderAssetShowcaseCard(ast, false));
    }
  }

  return (
    <CommandScreenLayout className="pb-20">
      <CommandScreenBody>
        <CommandScreenMain>
          {/* 1. ARTIFACTS SHOWCASE (BALANCED 4-CARD GRID) */}
          {orderedMods.length > 0 && (
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("latest_artifact", "{Mod} Showcase")}
                subtitle={t(
                  "mason_mod_showcase_sub",
                  "Published Tier 0 {mods} and collections authored by this {Mason}"
                )}
                icon={t("icon_deployed_code", "deployed_code")}
                iconColorClass="text-[var(--accent)]"
                actions={takeEditActionOnce()}
                onJump={
                  setActiveView ? () => setActiveView("MODS") : undefined
                }
              />
              <div className="sa-card-grid">
                {orderedMods.map((m: any) => renderModShowcaseCard(m, false))}
              </div>
            </div>
          )}

          {/* 2. COMBINED BLUEPRINT & ASSET SHOWCASE (BALANCED 4-CARD GRID) */}
          {combinedFeaturedAssets.length > 0 && (
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("latest_asset", "Asset Showcase")}
                subtitle={t(
                  "mason_asset_showcase_sub",
                  "Shared {Blueprints}, {Chameleons}, {Lexicons}, Templates, and Creation Kits"
                )}
                icon={t("icon_widgets", "widgets")}
                iconColorClass="text-[var(--accent)]"
                actions={takeEditActionOnce()}
                onJump={
                  setActiveView
                    ? () => setActiveView(firstAvailableAssetTab)
                    : undefined
                }
              />
              <div className="sa-card-grid">{combinedFeaturedAssets}</div>
            </div>
          )}

          {/* 3. COMM-LINK DISPATCHES (BALANCED 4-CARD GRID) */}
          <div className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              title={t("tab_commlink", "Comm-Link")}
              subtitle={t(
                "mason_commlink_showcase_sub",
                "Recent patch notes, announcements, and creator {dispatches}"
              )}
              icon={t("icon_satellite_alt", "satellite_alt")}
              iconColorClass="text-[var(--accent)]"
              onJump={
                setActiveView ? () => setActiveView("COMM-LINK") : undefined
              }
            />
            {sortedPosts.length === 0 ? (
              <EmptyState
                icon={t("icon_satellite_alt", "satellite_alt")}
                title={t("profile_no_posts", "No {dispatches} found.")}
              />
            ) : (
              <div className="sa-card-grid">
                {sortedPosts.slice(0, 4).map((p: any, index: number) => (
                  <MasonPostCard
                    key={p.id}
                    post={p}
                    index={index}
                    isFeatured={false}
                    onPostClick={handlePostClick}
                    onToggleLike={handleToggleLike}
                  />
                ))}
              </div>
            )}
          </div>

          {orderedMods.length === 0 &&
            combinedFeaturedAssets.length === 0 &&
            sortedPosts.length === 0 && (
              <EmptyState
                icon={t("icon_inventory_2", "inventory_2")}
                title={t("no_artifacts", "Creator No {Mods}")}
              />
            )}
        </CommandScreenMain>

        {/* RIGHT RAIL: CREATOR DOSSIER, BIO, METRICS & QUICK ACTIONS */}
        <CommandScreenSidebar
          title={t("creator_identity", "Creator Identity")}
          icon={t("icon_verified_user", "verified_user")}
          metrics={
            <>
              <CommandScreenMetricTile
                icon={t("icon_group", "group")}
                value={followerCount}
                label={t("followers", "Followers")}
                valueColorClass="theme-text-accent"
                onClick={toggleFollow}
              />
              <CommandScreenMetricTile
                icon={t("icon_deployed_code", "deployed_code")}
                value={mods.length}
                label={t("term_mods", "{Mods}")}
                valueColorClass="text-[var(--success)]"
                onClick={() => setActiveView?.("MODS")}
              />
              <CommandScreenMetricTile
                icon={t("icon_widgets", "widgets")}
                value={marketAssets.length}
                label={t("term_nexus", "{Nexus}")}
                valueColorClass="theme-text-accent"
                onClick={() => {
                  if (marketAssets.length > 0) {
                    setActiveView?.(firstAvailableAssetTab);
                  }
                }}
              />
              <CommandScreenMetricTile
                icon={t("icon_satellite_alt", "satellite_alt")}
                value={posts.length}
                label={t("tab_commlink", "Comm-Link")}
                valueColorClass="theme-text-accent"
                onClick={() => setActiveView?.("COMM-LINK")}
              />
            </>
          }
        >
          <div className="flex flex-col gap-3.5 w-full">
            {mason?.bio && (
              <div className="glass-panel rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                      {t("icon_verified_user", "verified_user")}
                    </span>
                    <span>{t("verified_mason", "Verified {Mason}")}</span>
                  </span>
                  {isVerifiedSupporter && (
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                        {t("icon_verified", "verified")}
                      </span>
                      <span>
                        {t(
                          "supporter_badge_verified_patron",
                          "VERIFIED SUPPORTER"
                        )}
                      </span>
                    </span>
                  )}
                </div>
                <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0 no-text-case">
                  {mason.bio}
                </p>
              </div>
            )}

            {toggleFollow && (
              <CommandScreenQuickLink
                icon={
                  isFollowing
                    ? t("icon_check_circle", "check_circle")
                    : t("icon_person_add", "person_add")
                }
                iconColorClass={
                  isFollowing ? "text-[var(--success)]" : "text-[var(--accent)]"
                }
                isActive={Boolean(isFollowing)}
                title={
                  isFollowing
                    ? t("following", "Following")
                    : t("btn_follow", "Follow")
                }
                subtitle={`${followerCount} ${t("followers", "Followers")}`}
                onClick={toggleFollow}
              />
            )}

            {onOpenSupportModal && (
              <CommandScreenQuickLink
                icon={
                  isVerifiedSupporter
                    ? t("icon_verified", "verified")
                    : t("icon_volunteer_activism", "volunteer_activism")
                }
                iconColorClass={
                  isVerifiedSupporter
                    ? "text-[var(--success)]"
                    : "text-[var(--warning)]"
                }
                isActive={Boolean(isVerifiedSupporter)}
                title={
                  isVerifiedSupporter
                    ? t("supporter_badge_verified_patron", "VERIFIED SUPPORTER")
                    : t("supporter_btn_support_creator", "Support")
                }
                subtitle={t(
                  "mason_support_quicklink_sub",
                  "Tip, link a Supporter Pass, or back this {Mason}"
                )}
                onClick={onOpenSupportModal}
              />
            )}

            {toggleMasonAlert && (
              <CommandScreenQuickLink
                icon={
                  alertsEnabled
                    ? t("icon_notifications_active", "notifications_active")
                    : t("icon_notifications_off", "notifications_off")
                }
                iconColorClass={
                  alertsEnabled
                    ? "text-[var(--accent)]"
                    : "text-[var(--subtext)]"
                }
                isActive={alertsEnabled}
                title={t("profile_notify", "Notifications")}
                subtitle={
                  alertsEnabled
                    ? t("enabled", "Enabled")
                    : t("disabled", "Disabled")
                }
                onClick={toggleMasonAlert}
              />
            )}

            {mason?.website_url && (
              <CommandScreenQuickLink
                icon={t("icon_public", "public")}
                title={t("link_website", "Website")}
                subtitle={String(mason.website_url).replace(
                  /^https?:\/\/(www\.)?/i,
                  ""
                )}
                onClick={() => handleOpenUrl(mason.website_url)}
              />
            )}

            {mason?.discord_url && (
              <CommandScreenQuickLink
                icon={t("icon_chat", "chat")}
                title={t("link_discord", "Discord")}
                subtitle={t(
                  "mason_discord_quicklink_sub",
                  "Community server & creator updates"
                )}
                onClick={() => handleOpenUrl(mason.discord_url)}
              />
            )}

            {mason?.patreon_url && (
              <CommandScreenQuickLink
                icon={t("icon_favorite", "favorite")}
                iconColorClass="text-[var(--warning)]"
                title={t("link_patreon", "Patreon")}
                subtitle={String(mason.patreon_url).replace(
                  /^https?:\/\/(www\.)?/i,
                  ""
                )}
                onClick={() => handleOpenUrl(mason.patreon_url)}
              />
            )}

            {mason?.donation_url &&
              mason.donation_url !== mason.patreon_url && (
                <CommandScreenQuickLink
                  icon={t("icon_payments", "payments")}
                  iconColorClass="text-[var(--success)]"
                  title={t("donate", "Donate")}
                  subtitle={String(mason.donation_url).replace(
                    /^https?:\/\/(www\.)?/i,
                    ""
                  )}
                  onClick={() => handleOpenUrl(mason.donation_url)}
                />
              )}

            {isOwner && onEditShowcase && (
              <CommandScreenQuickLink
                icon={t("icon_push_pin", "push_pin")}
                title={t("panel_pin_details", "Feature Assignment")}
                subtitle={t(
                  "panel_pin_subtitle",
                  "Select items to pin to your profile showcase"
                )}
                onClick={onEditShowcase}
              />
            )}

            {onClaimMasonProfile && (
              <CommandScreenQuickLink
                icon={t("icon_verified_user", "verified_user")}
                iconColorClass="text-[var(--warning)]"
                isAlert={true}
                title={t("mason_claim_profile_btn", "Claim {Mason} Profile")}
                subtitle={t(
                  "mason_apply_quicklink_sub",
                  "Zero-PII Creator Verification"
                )}
                onClick={onClaimMasonProfile}
              />
            )}
          </div>
        </CommandScreenSidebar>
      </CommandScreenBody>
    </CommandScreenLayout>
  );
}
