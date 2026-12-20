import React from "react";
import {
  ActionButton,
  isScriptExtension,
  formatDisplayName,
  getModIcon,
  AccordionDrawer,
  DeferredRender,
  HoverTooltip,
  EmptyState,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { useStore } from "../../store";
import { isDesktop } from "../../utils/envUtils";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import {
  CommandScreenLayout,
  CommandScreenSectionHeading,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSidebar,
  CommandScreenQuickLink,
  CommandScreenMetricTile,
} from "../../hub-components/SharedCommandScreenLayout";
import {
  DynamicThemePreviewBanner,
  DynamicLexiconPreviewBanner,
  DynamicBlueprintPreviewBanner,
  DynamicTemplatePreviewBanner,
  DynamicCreationKitPreviewBanner,
  DynamicArtifactPreviewBanner,
} from "../../chameleon-components/ThemeCard";
import { useVirtualWindow } from "../../hooks/useVirtualWindow";

export function NexusHomeAndModsTabs({
  cleanModName,
  onOpenDossier,
  onSetStatus,
  t,
  activeGameSchema,
  marketTab,
  setMarketTab,
  selectedVersion,
  showImages,
  setSelectedBlueprint,
  setPreviewAsset,
  toggleModInStagingDraft,
  stagedModKeys,
  results,
  loadingMods,
  searchQuery,
  setCurrentPage,
  currentPage,
  categoryFilter,
  selectedGameVersion,
  dlcFilter,
  hidePaid,
  hideEarlyAccess,
  hideMissingDLC,
  hideInstalled,
  setHideInstalled,
  expandedFolder,
  setExpandedFolder,
  drawerSearchQuery,
  setDrawerSearchQuery,
  stats,
  recentFeed,
  homeSections,
  loadingHome,
  paginatedResults,
  allModResults,
  handleNexusModContextMenu,
  handleNexusAssetContextMenu,
}: any) {
  const modResults: any[] = Array.isArray(allModResults)
    ? allModResults
    : Array.isArray(paginatedResults)
      ? paginatedResults
      : [];
  const deferredDrawerQuery = React.useDeferredValue(drawerSearchQuery);

  const expandedModIndex = React.useMemo(() => {
    if (!expandedFolder || marketTab !== "MODS") return null;
    for (let i = 0; i < modResults.length; i++) {
      const m = modResults[i];
      const key = String(m?.id || m?.name || i);
      const legacyKey = m?.id || `${m?.name}_${i}`;
      if (key === expandedFolder || legacyKey === expandedFolder) return i;
    }
    return null;
  }, [expandedFolder, marketTab, modResults]);

  const modsVirtual = useVirtualWindow({
    count: marketTab === "MODS" ? modResults.length : 0,
    estimateSize: 324,
    gap: 24,
    overscan: 2,
    threshold: 24,
    pinnedIndex: expandedModIndex,
  });

  const visibleModSlice = React.useMemo(
    () =>
      modsVirtual.isVirtualized
        ? modResults.slice(modsVirtual.startIndex, modsVirtual.endIndex)
        : modResults,
    [modResults, modsVirtual.isVirtualized, modsVirtual.startIndex, modsVirtual.endIndex]
  );

  if (marketTab !== "HOME" && marketTab !== "MODS") {
    return null;
  }

  const safeRecentFeed: any[] = Array.isArray(recentFeed) ? recentFeed : [];
  const fallbackArtifacts = safeRecentFeed.filter((item: any) => item?.feed_type === "artifact");
  const fallbackBlueprints = safeRecentFeed.filter((item: any) => item?.feed_type === "blueprint");
  const fallbackAesthetics = safeRecentFeed.filter(
    (item: any) => item?.feed_type === "chameleon" || item?.feed_type === "lexicon"
  );
  const fallbackTemplates = safeRecentFeed.filter(
    (item: any) => item?.feed_type === "template" || item?.feed_type === "workbench_template"
  );
  const fallbackKits = safeRecentFeed.filter((item: any) => item?.feed_type === "creation_kit");

  const recentArtifactCards = (homeSections?.artifacts || fallbackArtifacts).slice(0, 3);
  const recentBlueprintCards = (homeSections?.blueprints || fallbackBlueprints).slice(0, 3);
  const recentAestheticCards = (homeSections?.aesthetics || fallbackAesthetics).slice(0, 3);
  const recentTemplateCards = (homeSections?.templates || fallbackTemplates).slice(0, 3);
  const recentKitCards = (homeSections?.creationKits || fallbackKits).slice(0, 3);

  const renderRecentNexusCard = (item: any, index: number, laneKey: string) => {
    const normalizedType =
      item?.feed_type === "workbench_template"
        ? "template"
        : item?.feed_type || item?.asset_type || laneKey;
    const mainKey =
      normalizedType === "artifact"
        ? String(item.id || `artifact_${index}`)
        : `${normalizedType}_${item.id ?? index}`;
    const isFolder =
      normalizedType === "artifact" &&
      Boolean(item.isVirtual || item.isParent || item.familyCount > 1);

    const rawStatus = String(item?.status || "stable")
      .toLowerCase()
      .replace(/_/g, " ")
      .replace(/[^\w\s-]/gi, "")
      .trim();
    const statusMeta = (() => {
      if (rawStatus === "corrupted" || rawStatus === "broken") {
        return {
          label: t("status_corrupted", "Corrupted"),
          icon: t("icon_error", "error"),
          iconColor: "text-[var(--danger)]",
        };
      }
      if (rawStatus === "unstable") {
        return {
          label: t("label_unstable", "Unstable"),
          icon: t("icon_warning", "warning"),
          iconColor: "text-[var(--warning)]",
        };
      }
      if (rawStatus === "under review" || rawStatus === "pending") {
        return {
          label: t("status_dd_review", "Under Review"),
          icon: t("icon_schedule", "schedule"),
          iconColor: "text-[var(--accent)]",
        };
      }
      if (normalizedType !== "artifact" || rawStatus === "synced") {
        return {
          label: t("synced_badge", "Synced"),
          icon: t("icon_cloud_done", "cloud_done"),
          iconColor: "text-[var(--success)]",
        };
      }
      return {
        label: t("status_stable", "Stable"),
        icon: t("icon_verified", "verified"),
        iconColor: "text-[var(--success)]",
      };
    })();

    const typeBadgeIcon =
      normalizedType === "artifact"
        ? String(item.category_override || item.name || "").toLowerCase().includes("script")
          ? t("icon_terminal", "terminal")
          : t("icon_deployed_code", "deployed_code")
        : normalizedType === "blueprint"
          ? t("icon_map", "map")
          : normalizedType === "lexicon"
            ? t("icon_translate", "translate")
            : normalizedType === "template"
              ? t("icon_tune", "tune")
              : normalizedType === "creation_kit"
                ? t("icon_architecture", "architecture")
                : t("icon_palette", "palette");

    const typeBadgeColor =
      normalizedType === "artifact"
        ? "text-[var(--subtext)]"
        : normalizedType === "blueprint"
          ? "text-[var(--success)]"
          : normalizedType === "template" || normalizedType === "creation_kit"
            ? "text-[var(--warning)]"
            : "text-[var(--accent)]";

    const typeBadgeLabel =
      item.category_override ||
      (normalizedType === "artifact"
        ? t("term_mod", "{Mod}")
        : normalizedType === "blueprint"
          ? t("term_blueprint", "{Blueprint}")
          : normalizedType === "lexicon"
            ? t("term_lexicon", "{Lexicon}")
            : normalizedType === "template"
              ? t("tab_config_templates", "Config Templates")
              : normalizedType === "creation_kit"
                ? t("tab_creation_kits", "Creation Kits")
                : t("term_chameleon", "{Chameleon}"));

    const bannerIcon =
      normalizedType === "artifact"
        ? item.isCollection
          ? t("icon_folder_special", "folder_special")
          : item.isParent
            ? t("icon_account_tree", "account_tree")
            : t("icon_deployed_code", "deployed_code")
        : normalizedType === "blueprint"
          ? t("icon_map", "map")
          : normalizedType === "lexicon"
            ? t("icon_translate", "translate")
            : normalizedType === "template"
              ? t("icon_tune", "tune")
              : normalizedType === "creation_kit"
                ? t("icon_architecture", "architecture")
                : t("icon_palette", "palette");

    const activityDateStr = item.updated_at || item.created_at;

    const renderedCard = (
      <div
        key={mainKey}
        className={`sa-universal-card relative flex flex-col h-full glass-panel rounded-[var(--radius)] transition-colors duration-300 shadow-xl hover:shadow-2xl cursor-pointer hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] group ${
          expandedFolder === mainKey ? "sa-glass-active" : ""
        }`}
        onClick={() => {
          if (normalizedType === "artifact") {
            if (onOpenDossier) onOpenDossier({ ...item, isNexusView: true });
          } else if (normalizedType === "blueprint") {
            setSelectedBlueprint(item);
          } else if (normalizedType === "lexicon") {
            setPreviewAsset({ id: item.id, type: "lexicon" });
          } else if (normalizedType === "chameleon") {
            setPreviewAsset({ id: item.id, type: "chameleon" });
          } else if (normalizedType === "template") {
            setPreviewAsset({ id: item.id, type: "workbench_template" });
          } else if (normalizedType === "creation_kit") {
            setPreviewAsset({ id: item.id, type: "creation_kit" });
          }
        }}
        onContextMenu={(e) => {
          if (normalizedType === "artifact") {
            handleNexusModContextMenu(e, item, mainKey, isFolder);
          } else {
            handleNexusAssetContextMenu(e, item, normalizedType || "asset");
          }
        }}
      >
        <div
          className="sa-card-banner relative z-20 h-32 border-b border-[color-mix(in_srgb,var(--text)_5%,rgba(255,255,255,0.14))] shrink-0 flex items-center justify-center transition-colors duration-500 overflow-hidden"
          style={{
            borderTopLeftRadius: "inherit",
            borderTopRightRadius: "inherit",
            background: "var(--glass-card-banner-bg)",
          }}
        >
          <div className="absolute top-3 left-3 z-30">
            <span className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${statusMeta.iconColor}`}>
                {statusMeta.icon}
              </span>
              <span>{statusMeta.label}</span>
            </span>
          </div>
          {showImages !== false && item.image_url ? (
            <img
              src={item.image_url}
              alt={item.name || item.title}
              loading="lazy"
              className="w-full h-full object-cover opacity-80 group-hover:opacity-100 group-hover:scale-105 transition-transform duration-700"
              style={{ borderTopLeftRadius: "inherit", borderTopRightRadius: "inherit" }}
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          ) : normalizedType === "chameleon" ? (
            <div className="w-full h-full">
              <DynamicThemePreviewBanner
                data={{
                  ...item,
                  ...(typeof item.json_data === "object" ? item.json_data : {}),
                  name: item.name || item.title,
                  previewImage:
                    showImages !== false
                      ? item.image_url || item.json_data?.previewImage
                      : undefined,
                }}
                heightClass="h-full"
              />
            </div>
          ) : normalizedType === "lexicon" ? (
            <div className="w-full h-full">
              <DynamicLexiconPreviewBanner data={item} heightClass="h-full" />
            </div>
          ) : normalizedType === "blueprint" ? (
            <div className="w-full h-full">
              <DynamicBlueprintPreviewBanner data={item} heightClass="h-full" />
            </div>
          ) : normalizedType === "template" ? (
            <div className="w-full h-full">
              <DynamicTemplatePreviewBanner data={item} heightClass="h-full" />
            </div>
          ) : normalizedType === "creation_kit" ? (
            <div className="w-full h-full">
              <DynamicCreationKitPreviewBanner data={item} heightClass="h-full" />
            </div>
          ) : (
            <div className="w-full h-full">
              <DynamicArtifactPreviewBanner data={item} icon={bannerIcon} heightClass="h-full" />
            </div>
          )}
        </div>

        <div className="sa-card-body p-5 flex flex-col flex-1">
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="min-w-0 flex-1">
              <h3 className="text-[15px] font-bold truncate capitalize tracking-tight group-hover:theme-text-accent transition-colors mb-1">
                {cleanModName(item.name || item.title || item.id).name}
              </h3>
              <p className="text-[9px] font-bold text-[var(--subtext)] opacity-60 capitalize tracking-widest truncate">
                {t("by_author", "By")}{" "}
                {item.master_author || item.author || t("term_citizen", "{Citizen}")}
              </p>
            </div>
            <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
              <span className={`material-symbols-outlined !text-[12px] ${typeBadgeColor}`}>
                {typeBadgeIcon}
              </span>
              <span className={normalizedType === "artifact" ? "text-[var(--subtext)]" : ""}>
                {typeBadgeLabel}
              </span>
            </span>
          </div>

          {item.description && (
            <p className="text-xs font-medium text-[var(--subtext)] opacity-80 leading-relaxed line-clamp-2 mt-1 mb-3">
              {item.description}
            </p>
          )}

          <div className="mt-auto pt-3 flex items-center justify-between border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] relative gap-2">
            <span className="text-[8px] font-mono text-[var(--subtext)] opacity-50 capitalize tracking-widest pointer-events-auto z-10">
              {activityDateStr ? new Date(activityDateStr).toLocaleDateString() : ""}
            </span>

            {isFolder ? (
              <button
                type="button"
                className="group/hitbox relative z-20 flex items-center gap-1.5 font-black text-[9px] uppercase tracking-wider text-[var(--text)] hover:text-[var(--accent)] transition-colors pointer-events-auto cursor-pointer ml-auto"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedFolder((prev: string | null) => (prev === mainKey ? null : mainKey));
                }}
              >
                <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                  {t("icon_account_tree", "account_tree")}
                </span>
                <span>
                  +{item.familyCount || (item.flavors?.length || 0)}{" "}
                  {t("badge_modules_count", "Modules")}
                </span>
                <span
                  className={`material-symbols-outlined !text-[14px] transition-transform duration-300 ${
                    expandedFolder === mainKey ? "rotate-180 text-[var(--accent)]" : ""
                  }`}
                >
                  {t("icon_expand_more", "expand_more")}
                </span>
              </button>
            ) : (item.latest_version || item.version || item.game_version) ? (
              <span className="text-[9px] font-mono font-bold text-[var(--subtext)] opacity-65 truncate ml-auto">
                v{String(item.latest_version || item.version || item.game_version).replace(/^v/i, "")}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    );

    return (
      <React.Fragment key={mainKey}>
        <div className="contents">{renderedCard}</div>

        <AccordionDrawer isOpen={expandedFolder === mainKey}>
          <div
            className="w-full glass-panel rounded-3xl p-4 sm:p-6 md:p-8 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] shadow-[0_24px_60px_rgba(0,0,0,0.45)] flex flex-col gap-5 md:gap-6 relative isolate"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex flex-wrap gap-3 sm:gap-4 items-center justify-between pb-4 sm:pb-5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] relative z-20 w-full">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined !text-[22px] sm:!text-[24px] text-[var(--accent)]">
                    {t("icon_folder_open", "folder_open")}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                  <h3 className="text-base sm:text-xl md:text-2xl font-black text-[var(--text)] tracking-tight leading-tight truncate">
                    {formatDisplayName(item.displayName || item.name || item.title)}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_account_tree", "account_tree")}
                      </span>
                      <span>
                        {t("nav_exploring", "Exploring")} {(item.flavors || []).length}{" "}
                        {t("term_mods", "{Mods}")}
                      </span>
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2.5 sm:gap-3 w-full md:w-auto relative z-30">
                <div
                  className="relative flex-1 md:w-72 h-10 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] flex items-center px-3.5 gap-2.5 transition-colors"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] opacity-70 shrink-0">
                    {t("icon_search", "search")}
                  </span>
                  <input
                    type="text"
                    value={drawerSearchQuery}
                    onChange={(e) => setDrawerSearchQuery(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") setDrawerSearchQuery("");
                    }}
                    placeholder={t("search_ph", "Search {mods}...")}
                    className="w-full bg-transparent border-none outline-none text-xs font-bold text-[var(--text)] placeholder:text-[var(--subtext)] placeholder:opacity-50"
                  />
                  {drawerSearchQuery && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDrawerSearchQuery("");
                      }}
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] transition-colors shrink-0"
                    >
                      <span className="material-symbols-outlined !text-[14px]">
                        {t("icon_close", "close")}
                      </span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrawerSearchQuery("");
                    setExpandedFolder(null);
                  }}
                  className="w-10 h-10 rounded-xl glass-surface hover:text-[var(--danger)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--text)] transition-colors shrink-0 cursor-pointer pointer-events-auto"
                >
                  <span className="material-symbols-outlined !text-[20px]">
                    {t("icon_close", "close")}
                  </span>
                </button>
              </div>
            </div>

            {/* Content Area */}
            <div className="w-full relative z-10">
              <DeferredRender>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 max-h-[520px] xl:max-h-[600px] overflow-y-auto custom-scrollbar pr-1 pt-1 pb-2">
                  {(item.flavors || [])
                    .filter((flavor: any) => {
                      if (!drawerSearchQuery) return true;
                      const query = drawerSearchQuery
                        .toLowerCase()
                        .replace(/[_\-\.\/]+/g, " ")
                        .replace(/\s+/g, " ")
                        .trim();
                      const target = `${flavor.displayName || ""} ${flavor.name || ""} ${
                        flavor.master_author || flavor.author || ""
                      }`
                        .toLowerCase()
                        .replace(/[_\-\.\/]+/g, " ")
                        .replace(/\s+/g, " ");
                      return target.includes(query);
                    })
                    .map((flavor: any, subIdx: number) => {
                      const flavorIsScript =
                        String(flavor.file_extension || "").toLowerCase().includes("script") ||
                        String(flavor.category_override || "").toLowerCase() === "script" ||
                        String(flavor.sub_type || "").toLowerCase() === "script" ||
                        isScriptExtension(
                          String(flavor.name || flavor.file_extension || ""),
                          activeGameSchema
                        );
                      return (
                        <div
                          key={`sub-${flavor.id || flavor.hash || flavor.name}-${subIdx}`}
                          onClick={() =>
                            onOpenDossier && onOpenDossier({ ...flavor, isNexusView: true })
                          }
                          className="relative flex flex-col h-full glass-panel rounded-2xl transition-all duration-300 shadow-xl hover:shadow-2xl cursor-pointer hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] group"
                        >
                          <div
                            className="relative z-20 h-28 border-b border-[color-mix(in_srgb,var(--text)_5%,rgba(255,255,255,0.14))] shrink-0 flex items-center justify-center transition-colors duration-500 overflow-hidden"
                            style={{
                              borderTopLeftRadius: "inherit",
                              borderTopRightRadius: "inherit",
                              background: "var(--glass-card-banner-bg)",
                            }}
                          >
                            {showImages !== false && flavor.image_url ? (
                              <img
                                src={flavor.image_url}
                                alt={flavor.name}
                                loading="lazy"
                                className="w-full h-full object-cover opacity-80 group-hover:opacity-100 group-hover:scale-105 transition-transform duration-700"
                                onError={(e) => {
                                  e.currentTarget.style.display = "none";
                                }}
                              />
                            ) : (
                              <DynamicArtifactPreviewBanner
                                data={flavor}
                                icon={getModIcon(flavor, useStore.getState().activeGameSchema, t)}
                                compact={true}
                                heightClass="h-full"
                              />
                            )}
                          </div>
                          <div className="p-4 flex flex-col flex-1">
                            <div className="flex items-start justify-between gap-2 mb-2">
                              <div className="min-w-0 flex-1">
                                <h3 className="text-xs font-bold truncate capitalize tracking-tight group-hover:theme-text-accent transition-colors mb-1">
                                  {cleanModName(flavor.name || flavor.id).name}
                                </h3>
                                <p className="text-[8px] font-black text-[color-mix(in_srgb,var(--text)_30%,transparent)] capitalize tracking-widest truncate">
                                  {flavor.master_author ||
                                    item.master_author ||
                                    t("unknown_mason", "Unknown {Mason}")}
                                  {flavor.latest_version || flavor.version
                                    ? ` • ${flavor.latest_version || flavor.version}`
                                    : ""}
                                </p>
                              </div>
                              <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                                  {flavorIsScript
                                    ? t("icon_terminal", "terminal")
                                    : t("icon_deployed_code", "deployed_code")}
                                </span>
                                <span className="text-[var(--subtext)]">
                                  {flavorIsScript
                                    ? t("type_script", "Script")
                                    : t("module", "Module")}
                                </span>
                              </span>
                            </div>
                            {!isDesktop() && (
                              <div className="mt-auto pt-2 flex justify-end">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const wasStaged =
                                      stagedModKeys.has(String(flavor.id)) ||
                                      (flavor.hash && stagedModKeys.has(String(flavor.hash)));
                                    toggleModInStagingDraft(flavor);
                                    onSetStatus(
                                      wasStaged
                                        ? t(
                                            "status_staging_item_removed",
                                            "Removed from Remote Staging Queue."
                                          )
                                        : t(
                                            "status_staging_item_added",
                                            "Added to Remote Staging Queue."
                                          )
                                    );
                                  }}
                                  className={`px-2.5 py-1 rounded-lg border text-[8px] font-black uppercase tracking-widest flex items-center gap-1 transition-all ${
                                    stagedModKeys.has(String(flavor.id)) ||
                                    (flavor.hash && stagedModKeys.has(String(flavor.hash)))
                                      ? "sa-glass-active text-[var(--accent)]"
                                      : "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)]"
                                  }`}
                                >
                                  <span className="material-symbols-outlined !text-[12px]">
                                    {stagedModKeys.has(String(flavor.id)) ||
                                    (flavor.hash && stagedModKeys.has(String(flavor.hash)))
                                      ? t("icon_playlist_add_check", "playlist_add_check")
                                      : t("icon_playlist_add", "playlist_add")}
                                  </span>
                                  <span>
                                    {stagedModKeys.has(String(flavor.id)) ||
                                    (flavor.hash && stagedModKeys.has(String(flavor.hash)))
                                      ? t("staging_btn_staged", "Staged")
                                      : t("staging_btn_stage_mod", "Stage to PC")}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </DeferredRender>
            </div>
          </div>
        </AccordionDrawer>
      </React.Fragment>
    );
  };

  return (
    <>
      {marketTab === "HOME" && (
        <div className="flex-1 flex flex-col relative">
          <CommandScreenLayout>
            <CommandScreenBody>
              <CommandScreenMain>
                <div className="flex flex-col gap-10 w-full">
                  {/* Row 1 — Recent {Mods} (Updates & New) */}
                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={t("nexus_row_recent_mods", "Recent {Mods}")}
                      subtitle={t(
                        "nexus_row_recent_mods_sub",
                        "Latest {mod} updates and newly verified releases across {Nexus}."
                      )}
                      icon={t("icon_extension", "extension")}
                      iconColorClass="text-[var(--accent)]"
                      onJump={() => setMarketTab("MODS")}
                      jumpTooltip={t("nexus_anchor_mods_title", "Explore {Mods}")}
                    />
                    <div className="sa-card-grid grid-flow-row-dense w-full">
                      <LiquidGlassAlertCard
                        isAlertCard={true}
                        tintedBorder={true}
                        icon={
                          loadingHome && recentArtifactCards.length === 0
                            ? t("icon_sync", "sync")
                            : t("icon_extension", "extension")
                        }
                        spinIcon={loadingHome && recentArtifactCards.length === 0}
                        accentVar="var(--accent)"
                        iconColorClass="text-[var(--accent)]"
                        badgeIcon={t("icon_verified", "verified")}
                        badgeLabel={`${stats.artifacts || 0} ${t("term_mods", "{Mods}")}`}
                        overline={t("market_title", "The {Nexus}")}
                        title={t("nexus_anchor_mods_title", "Explore {Mods}")}
                        description={t(
                          "nexus_anchor_mods_desc",
                          "Browse verified {mods}, suite collections, and latest patch updates indexed in {Nexus}."
                        )}
                        actionLabel={t("nexus_anchor_mods_title", "Explore {Mods}")}
                        actionIcon={t("icon_arrow_forward", "arrow_forward")}
                        actionVariant="glass"
                        onAction={() => setMarketTab("MODS")}
                        onClick={() => setMarketTab("MODS")}
                      />
                      {recentArtifactCards.map((item: any, index: number) =>
                        renderRecentNexusCard(item, index, "artifact")
                      )}
                    </div>
                  </div>

                  {/* Row 2 — Recent {Blueprints} */}
                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={t("nexus_row_recent_blueprints", "Recent {Blueprints}")}
                      subtitle={t(
                        "nexus_row_recent_blueprints_sub",
                        "Curated community loadouts and verified {blueprints}."
                      )}
                      icon={t("icon_map", "map")}
                      iconColorClass="text-[var(--success)]"
                      onJump={() => setMarketTab("BLUEPRINTS")}
                      jumpTooltip={t("nexus_anchor_blueprints_title", "Browse {Blueprints}")}
                    />
                    <div className="sa-card-grid grid-flow-row-dense w-full">
                      <LiquidGlassAlertCard
                        isAlertCard={true}
                        tintedBorder={true}
                        icon={
                          loadingHome && recentBlueprintCards.length === 0
                            ? t("icon_sync", "sync")
                            : t("icon_map", "map")
                        }
                        spinIcon={loadingHome && recentBlueprintCards.length === 0}
                        accentVar="var(--success)"
                        iconColorClass="text-[var(--success)]"
                        badgeIcon={t("icon_verified", "verified")}
                        badgeLabel={`${stats.blueprints || 0} ${t("term_blueprints", "{Blueprints}")}`}
                        overline={t("tab_blueprints", "{Blueprints}")}
                        title={t("nexus_anchor_blueprints_title", "Browse {Blueprints}")}
                        description={t(
                          "nexus_anchor_blueprints_desc",
                          "Discover shareable, conflict-audited community {blueprints} ready to stage or sync."
                        )}
                        actionLabel={t("nexus_anchor_blueprints_title", "Browse {Blueprints}")}
                        actionIcon={t("icon_arrow_forward", "arrow_forward")}
                        actionVariant="glass"
                        onAction={() => setMarketTab("BLUEPRINTS")}
                        onClick={() => setMarketTab("BLUEPRINTS")}
                      />
                      {recentBlueprintCards.map((item: any, index: number) =>
                        renderRecentNexusCard(item, index, "blueprint")
                      )}
                    </div>
                  </div>

                  {/* Row 3 — Recent Aesthetics ({Lexicons} & {Chameleons}) */}
                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={t("nexus_row_recent_aesthetics", "Recent Aesthetics")}
                      subtitle={t(
                        "nexus_row_recent_aesthetics_sub",
                        "Community {chameleons} and {lexicons} crafted to customize Sanctuary OS."
                      )}
                      icon={t("icon_palette", "palette")}
                      iconColorClass="text-[var(--accent)]"
                      onJump={() => setMarketTab("CHAMELEONS")}
                      jumpTooltip={t("nexus_anchor_aesthetics_title", "{Chameleons} & {Lexicons}")}
                    />
                    <div className="sa-card-grid grid-flow-row-dense w-full">
                      <LiquidGlassAlertCard
                        isAlertCard={true}
                        tintedBorder={true}
                        icon={
                          loadingHome && recentAestheticCards.length === 0
                            ? t("icon_sync", "sync")
                            : t("icon_palette", "palette")
                        }
                        spinIcon={loadingHome && recentAestheticCards.length === 0}
                        accentVar="var(--accent)"
                        iconColorClass="text-[var(--accent)]"
                        badgeIcon={t("icon_auto_awesome", "auto_awesome")}
                        badgeLabel={`${(stats.chameleons || 0) + (stats.lexicons || 0)} ${t(
                          "mason_tab_aesthetics",
                          "Aesthetics"
                        )}`}
                        overline={t("mason_tab_aesthetics", "Aesthetics")}
                        title={t("nexus_anchor_aesthetics_title", "{Chameleons} & {Lexicons}")}
                        description={t(
                          "nexus_anchor_aesthetics_desc",
                          "Transform your Sanctuary OS interface with live-previewable {chameleons} and thematic {lexicons}."
                        )}
                        onClick={() => setMarketTab("CHAMELEONS")}
                        footer={
                          <div className="grid grid-cols-2 gap-2 w-full">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMarketTab("CHAMELEONS");
                              }}
                              className="h-8 px-2.5 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] hover:text-[var(--accent)] flex items-center justify-center gap-1.5 min-w-0 whitespace-nowrap transition-all cursor-pointer"
                            >
                              <span className="material-symbols-outlined !text-[13px] text-[var(--accent)] shrink-0">
                                {t("icon_palette", "palette")}
                              </span>
                              <span className="truncate">
                                {t("term_chameleons", "{Chameleons}")}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMarketTab("LEXICONS");
                              }}
                              className="h-8 px-2.5 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] hover:text-[var(--accent)] flex items-center justify-center gap-1.5 min-w-0 whitespace-nowrap transition-all cursor-pointer"
                            >
                              <span className="material-symbols-outlined !text-[13px] text-[var(--accent)] shrink-0">
                                {t("icon_translate", "translate")}
                              </span>
                              <span className="truncate">{t("term_lexicons", "{Lexicons}")}</span>
                            </button>
                          </div>
                        }
                      />
                      {recentAestheticCards.map((item: any, index: number) =>
                        renderRecentNexusCard(item, index, "chameleon")
                      )}
                    </div>
                  </div>

                  {/* Row 4 — Recent Templates */}
                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={t("nexus_row_recent_templates", "Recent Templates")}
                      subtitle={t(
                        "nexus_row_recent_templates_sub",
                        "Workbench config templates and structured rule presets."
                      )}
                      icon={t("icon_tune", "tune")}
                      iconColorClass="text-[var(--warning)]"
                      onJump={() => setMarketTab("TEMPLATES")}
                      jumpTooltip={t("nexus_anchor_templates_title", "Config Templates")}
                    />
                    <div className="sa-card-grid grid-flow-row-dense w-full">
                      <LiquidGlassAlertCard
                        isAlertCard={true}
                        tintedBorder={true}
                        icon={
                          loadingHome && recentTemplateCards.length === 0
                            ? t("icon_sync", "sync")
                            : t("icon_tune", "tune")
                        }
                        spinIcon={loadingHome && recentTemplateCards.length === 0}
                        accentVar="var(--warning)"
                        iconColorClass="text-[var(--warning)]"
                        badgeIcon={t("icon_description", "description")}
                        badgeLabel={`${stats.templates || 0} ${t(
                          "tab_config_templates",
                          "Config Templates"
                        )}`}
                        overline={t("tab_config_templates", "Config Templates")}
                        title={t("nexus_anchor_templates_title", "Config Templates")}
                        description={t(
                          "nexus_anchor_templates_desc",
                          "Install structured visual settings controls in {Citizen}'s Workbench for supported {mod} config files."
                        )}
                        actionLabel={t("open_templates", "Open Templates")}
                        actionIcon={t("icon_arrow_forward", "arrow_forward")}
                        actionVariant="glass"
                        onAction={() => setMarketTab("TEMPLATES")}
                        onClick={() => setMarketTab("TEMPLATES")}
                      />
                      {recentTemplateCards.map((item: any, index: number) =>
                        renderRecentNexusCard(item, index, "template")
                      )}
                    </div>
                  </div>

                  {/* Row 5 — Recent {Mason} Kits */}
                  <div className="flex flex-col gap-4 w-full">
                    <CommandScreenSectionHeading
                      title={t("nexus_row_recent_kits", "Recent {Mason} Kits")}
                      subtitle={t(
                        "nexus_row_recent_kits_sub",
                        "Visual creation kits and starter assets for building new {mods}."
                      )}
                      icon={t("icon_architecture", "architecture")}
                      iconColorClass="text-[var(--warning)]"
                      onJump={() => setMarketTab("CREATION_KITS")}
                      jumpTooltip={t("nexus_anchor_kits_title", "{Mason} Creation Kits")}
                    />
                    <div className="sa-card-grid grid-flow-row-dense w-full">
                      <LiquidGlassAlertCard
                        isAlertCard={true}
                        tintedBorder={true}
                        icon={
                          loadingHome && recentKitCards.length === 0
                            ? t("icon_sync", "sync")
                            : t("icon_architecture", "architecture")
                        }
                        spinIcon={loadingHome && recentKitCards.length === 0}
                        accentVar="var(--warning)"
                        iconColorClass="text-[var(--warning)]"
                        badgeIcon={t("icon_construction", "construction")}
                        badgeLabel={`${stats.creationKits || 0} ${t(
                          "tab_creation_kits",
                          "Creation Kits"
                        )}`}
                        overline={t("tab_creation_kits", "Creation Kits")}
                        title={t("nexus_anchor_kits_title", "{Mason} Creation Kits")}
                        description={t(
                          "nexus_anchor_kits_desc",
                          "Download guided visual blueprints, starter schemas, and validation guardrails for authoring {mods}."
                        )}
                        actionLabel={t("btn_browse", "Browse")}
                        actionIcon={t("icon_arrow_forward", "arrow_forward")}
                        actionVariant="glass"
                        onAction={() => setMarketTab("CREATION_KITS")}
                        onClick={() => setMarketTab("CREATION_KITS")}
                      />
                      {recentKitCards.map((item: any, index: number) =>
                        renderRecentNexusCard(item, index, "creation_kit")
                      )}
                    </div>
                  </div>
                </div>
              </CommandScreenMain>

              <CommandScreenSidebar
                title={t("quick_actions", "Quick Actions")}
                icon={t("icon_bolt", "bolt")}
                metrics={
                  <>
                    <CommandScreenMetricTile
                      icon={t("icon_extension", "extension")}
                      value={stats.artifacts || 0}
                      label={t("tab_mods", "{Mods}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setMarketTab("MODS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_map", "map")}
                      value={stats.blueprints || 0}
                      label={t("tab_blueprints", "{Blueprints}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setMarketTab("BLUEPRINTS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_palette", "palette")}
                      value={stats.chameleons || 0}
                      label={t("term_chameleons", "{Chameleons}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setMarketTab("CHAMELEONS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_translate", "translate")}
                      value={stats.lexicons || 0}
                      label={t("term_lexicons", "{Lexicons}")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setMarketTab("LEXICONS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_tune", "tune")}
                      value={stats.templates || 0}
                      label={t("tab_config_templates", "Config Templates")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setMarketTab("TEMPLATES")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_architecture", "architecture")}
                      value={stats.creationKits || 0}
                      label={t("tab_creation_kits", "Creation Kits")}
                      valueColorClass="theme-text-accent"
                      onClick={() => setMarketTab("CREATION_KITS")}
                    />
                    <CommandScreenMetricTile
                      icon={t("icon_auto_awesome", "auto_awesome")}
                      value={
                        (stats.artifacts || 0) +
                        (stats.blueprints || 0) +
                        (stats.chameleons || 0) +
                        (stats.lexicons || 0) +
                        (stats.templates || 0) +
                        (stats.creationKits || 0)
                      }
                      label={t("nexus_total_catalog", "Catalog Total")}
                      valueColorClass="text-[var(--success)]"
                      onClick={() => setMarketTab("MODS")}
                    />
                  </>
                }
              >
                <div className="flex flex-col gap-4">
                  <CommandScreenQuickLink
                    icon={t("icon_extension", "extension")}
                    title={t("tab_mods", "{Mods}")}
                    subtitle={`${t("btn_browse", "Browse")} ${t("filter_all", "All")} ${stats.artifacts} ${t("tab_mods", "{Mods}")}`}
                    onClick={() => setMarketTab('MODS')}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_map", "map")}
                    title={t("tab_blueprints", "{Blueprints}")}
                    subtitle={`${t("btn_browse", "Browse")} ${t("filter_all", "All")} ${stats.blueprints} ${t("tab_blueprints", "{Blueprints}")}`}
                    onClick={() => setMarketTab('BLUEPRINTS')}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_translate", "translate")}
                    title={t("term_lexicons", "{Lexicons}")}
                    subtitle={`${t("btn_browse", "Browse")} ${t("filter_all", "All")} ${stats.lexicons} ${t("term_lexicons", "{Lexicons}")}`}
                    onClick={() => setMarketTab('LEXICONS')}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_palette", "palette")}
                    title={t("term_chameleons", "{Chameleons}")}
                    subtitle={`${t("btn_browse", "Browse")} ${t("filter_all", "All")} ${stats.chameleons} ${t("term_chameleons", "{Chameleons}")}`}
                    onClick={() => setMarketTab('CHAMELEONS')}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_tune", "tune")}
                    title={t("tab_config_templates", "Config Templates")}
                    subtitle={t("nexus_ql_config_templates_sub", "Workbench settings UI for installed {mods}")}
                    onClick={() => setMarketTab('TEMPLATES')}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <CommandScreenQuickLink
                    icon={t("icon_architecture", "architecture")}
                    title={t("tab_creation_kits", "Creation Kits")}
                    subtitle={t("nexus_ql_creation_kits_sub", "Guided visual kits & guardrails for building {mods}")}
                    onClick={() => setMarketTab('CREATION_KITS')}
                    iconColorClass="text-[var(--accent)]"
                  />
                </div>
              </CommandScreenSidebar>
            </CommandScreenBody>
          </CommandScreenLayout>
        </div>
      )}

      {marketTab === "MODS" && (
        <div className="flex-1 flex flex-col relative">
          <div ref={modsVirtual.containerRef} className="w-full pb-20">
            {modsVirtual.topPadding > 0 && (
              <div style={{ height: modsVirtual.topPadding }} aria-hidden="true" />
            )}
            <div
              ref={modsVirtual.gridRef}
              className="sa-card-grid grid-flow-row-dense mt-6"
            >
              {loadingMods ? (
                <EmptyState
                  icon={t("icon_sync", "sync")}
                  title={t("searching", "Searching The {Nexus}...")}
                  className="col-span-full"
                />
              ) : visibleModSlice.length > 0 ? (
                <>
                  {visibleModSlice.map((mod: any, sliceIdx: number) => {
                    const absIdx = modsVirtual.isVirtualized
                      ? modsVirtual.startIndex + sliceIdx
                      : sliceIdx;
                    const mainKey = String(mod.id || mod.name || absIdx);
                    const isFolder = mod.isVirtual || mod.isParent || mod.familyCount > 1;
                    const chipClass =
                      "px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0";

                    const rawStatus = (mod.status || 'UNVERIFIED').toLowerCase().replace(/[\[\]]/g, "").replace(/_/g, " ").trim();
                    const statusMeta = (() => {
                      if (rawStatus === 'broken' || rawStatus === 'corrupted') {
                        return { label: t("status_corrupted", "Corrupted"), icon: t("icon_error", "error"), iconColor: "text-[var(--danger)]" };
                      }
                      if (rawStatus === 'unstable') {
                        return { label: t("label_unstable", "Unstable"), icon: t("icon_warning", "warning"), iconColor: "text-[var(--warning)]" };
                      }
                      if (rawStatus === 'under review' || rawStatus === 'pending') {
                        return { label: t("status_dd_review", "Under Review"), icon: t("icon_schedule", "schedule"), iconColor: "text-[var(--accent)]" };
                      }
                      if (rawStatus === 'synced') {
                        return { label: t("synced_badge", "Synced"), icon: t("icon_cloud_done", "cloud_done"), iconColor: "text-[var(--success)]" };
                      }
                      if (rawStatus === 'stable' || rawStatus === 'verified') {
                        return { label: t("status_stable", "Stable"), icon: t("icon_verified", "verified"), iconColor: "text-[var(--success)]" };
                      }
                      if (rawStatus === 'early access') {
                        return { label: t("badge_early_access", "Early Access"), icon: t("icon_science", "science"), iconColor: "text-purple-400" };
                      }
                      if (rawStatus === 'paid') {
                        return { label: t("badge_paid", "Paid"), icon: t("icon_monetization_on", "monetization_on"), iconColor: "text-amber-400" };
                      }
                      return { label: rawStatus.toUpperCase() || t("unverified", "Unverified"), icon: t("icon_science", "science"), iconColor: "text-[var(--accent)]" };
                    })();

                    const isScriptMod = String(mod.category_override || mod.name || "").toLowerCase().includes("script");

                    const renderedCard = (
                      <div
                        key={mainKey}
                        onClick={() => onOpenDossier && onOpenDossier({ ...mod, isNexusView: true })}
                        onContextMenu={(e) => handleNexusModContextMenu(e, mod, mainKey, isFolder)}
                        className={`relative flex flex-col h-full glass-panel rounded-2xl transition-colors duration-300 shadow-xl hover:shadow-2xl cursor-pointer hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] group ${expandedFolder === mainKey ? 'sa-glass-active' : ''}`}
                      >
                        <div
                          className="relative z-20 h-32 border-b border-[color-mix(in_srgb,var(--text)_5%,rgba(255,255,255,0.14))] shrink-0 flex items-center justify-center transition-colors duration-500 overflow-hidden"
                          style={{ borderTopLeftRadius: 'inherit', borderTopRightRadius: 'inherit', background: 'var(--glass-card-banner-bg)' }}
                        >
                          <div className="absolute top-3 left-3 z-30">
                            <div className={chipClass}>
                              <span className={`material-symbols-outlined !text-[12px] ${statusMeta.iconColor}`}>
                                {statusMeta.icon}
                              </span>
                              <span>{statusMeta.label}</span>
                            </div>
                          </div>
                          {(showImages !== false && mod.image_url) ? (
                            <img
                              src={mod.image_url}
                              alt={mod.name}
                              loading="lazy"
                              className="w-full h-full object-cover opacity-80 group-hover:opacity-100 group-hover:scale-105 transition-transform duration-700"
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            />
                          ) : (
                            <DynamicArtifactPreviewBanner
                              data={mod}
                              icon={getModIcon(mod, activeGameSchema, t)}
                              heightClass="h-full"
                            />
                          )}
                        </div>

                        <div className="p-5 flex flex-col flex-1">
                          <h3 className="text-[15px] font-bold truncate capitalize tracking-tight group-hover:theme-text-accent transition-colors mb-1">
                            {cleanModName(mod.name || mod.id).name}
                          </h3>
                          <p className="text-[9px] font-black text-[color-mix(in_srgb,var(--text)_30%,transparent)] capitalize tracking-widest truncate mb-2">
                            {mod.master_author || t("unknown_mason", "Unknown {Mason}")}{(mod.latest_version) ? ` • ${mod.latest_version}` : ""}
                          </p>

                          <div className="flex flex-wrap items-center gap-2 mt-1 mb-3">
                            <div className={chipClass}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                                {isScriptMod ? t("icon_terminal", "terminal") : t("icon_deployed_code", "deployed_code")}
                              </span>
                              <span className="text-[var(--subtext)]">
                                {mod.category_override || t("label_artifact", "{Mod}")}
                              </span>
                            </div>

                            {mod.is_early_access && (
                              <div className={chipClass}>
                                <span className="material-symbols-outlined !text-[12px] text-purple-400">
                                  {t("icon_science", "science")}
                                </span>
                                <span>{t("badge_early_access", "Early Access")}</span>
                              </div>
                            )}
                            {mod.is_paid && (
                              <div className={chipClass}>
                                <span className="material-symbols-outlined !text-[12px] text-amber-400">
                                  {t("icon_monetization_on", "monetization_on")}
                                </span>
                                <span>{t("badge_paid", "Paid")}</span>
                              </div>
                            )}
                          </div>

                          {mod.description && (
                            <p className="text-[10px] text-[var(--subtext)] opacity-70 line-clamp-2 leading-relaxed mb-4">
                              {mod.description}
                            </p>
                          )}

                          <div className="mt-auto pt-3.5 flex items-center justify-between border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] relative gap-2">
                            {isFolder ? (
                              <button
                                type="button"
                                className="group/hitbox relative z-20 flex items-center gap-1.5 font-black text-[9px] uppercase tracking-wider text-[var(--text)] hover:text-[var(--accent)] transition-colors pointer-events-auto cursor-pointer whitespace-nowrap"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedFolder((prev: string | null) => prev === mainKey ? null : mainKey);
                                }}
                              >
                                <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                                  {t("icon_account_tree", "account_tree")}
                                </span>
                                <span>+{mod.familyCount || (mod.flavors?.length || 0)} {t("badge_modules_count", "Modules")}</span>
                                <span className={`material-symbols-outlined !text-[14px] transition-transform duration-300 ${expandedFolder === mainKey ? 'rotate-180 text-[var(--accent)]' : ''}`}>
                                  {t("icon_expand_more", "expand_more")}
                                </span>
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[var(--subtext)] opacity-65 tracking-wider pointer-events-auto z-10 whitespace-nowrap">
                                <span className="material-symbols-outlined !text-[12px] opacity-75">{t("icon_calendar", "event")}</span>
                                {mod.created_at ? new Date(mod.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : t("date_unknown", "Unknown Date")}
                              </span>
                            )}

                            {!isDesktop() && (() => {
                              const isModOrSuiteStaged = isFolder && Array.isArray(mod.flavors) && mod.flavors.length > 0
                                ? mod.flavors.every((f: any) => stagedModKeys.has(String(f.id)) || (f.hash && stagedModKeys.has(String(f.hash))))
                                : (stagedModKeys.has(String(mod.id)) || (mod.hash && stagedModKeys.has(String(mod.hash))));
                              return (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleModInStagingDraft(mod);
                                    onSetStatus(
                                      isModOrSuiteStaged
                                        ? t("status_staging_item_removed", "Removed from Remote Staging Queue.")
                                        : t("status_staging_item_added", "Added to Remote Staging Queue.")
                                    );
                                  }}
                                  className={`h-8 px-3 rounded-xl border text-[9.5px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap transition-all pointer-events-auto z-20 cursor-pointer ${
                                    isModOrSuiteStaged
                                      ? 'sa-glass-active text-[var(--accent)]'
                                      : 'glass-surface border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--text)] hover:text-[var(--accent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]'
                                  }`}
                                >
                                  <span className="material-symbols-outlined !text-[14px]">
                                    {isModOrSuiteStaged
                                      ? t("icon_playlist_add_check", "playlist_add_check")
                                      : t("icon_playlist_add", "playlist_add")}
                                  </span>
                                  <span>
                                    {isModOrSuiteStaged
                                      ? t("staging_btn_staged", "Staged")
                                      : isFolder
                                        ? t("staging_btn_stage_suite", "Stage Suite")
                                        : t("nexus_btn_stage_compact", "Stage to Desktop")}
                                  </span>
                                  <HoverTooltip
                                    title={
                                      isModOrSuiteStaged
                                        ? t("staging_btn_unstage_mod", "Remove from Staging")
                                        : isFolder
                                          ? t("staging_btn_stage_suite", "Stage Suite")
                                          : t("nexus_btn_stage_compact", "Stage to Desktop")
                                    }
                                  />
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    );

                    return (
                      <React.Fragment key={mainKey}>
                        <div className="contents">
                          {renderedCard}
                        </div>

                        <AccordionDrawer isOpen={expandedFolder === mainKey}>
                          <div
                            className="w-full glass-panel rounded-3xl p-4 sm:p-6 md:p-8 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] shadow-[0_24px_60px_rgba(0,0,0,0.45)] flex flex-col gap-5 md:gap-6 relative isolate"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {/* Header */}
                            <div className="flex flex-wrap gap-3 sm:gap-4 items-center justify-between pb-4 sm:pb-5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] relative z-20 w-full">
                              <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0">
                                  <span className="material-symbols-outlined !text-[22px] sm:!text-[24px] text-[var(--accent)]">{t("icon_folder_open", "folder_open")}</span>
                                </div>
                                <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                                  <h3 className="text-base sm:text-xl md:text-2xl font-black text-[var(--text)] tracking-tight leading-tight truncate">
                                    {formatDisplayName(mod.displayName || mod.name)}
                                  </h3>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <div className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0">
                                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">{t("icon_account_tree", "account_tree")}</span>
                                      <span>
                                        {t("nav_exploring", "Exploring")} {(mod.flavors || []).length} {t("term_mods", "Mods")}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2.5 sm:gap-3 w-full md:w-auto relative z-30">
                                <div
                                  className="relative flex-1 md:w-72 h-10 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] flex items-center px-3.5 gap-2.5 transition-colors"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] opacity-70 shrink-0">
                                    {t("icon_search", "search")}
                                  </span>
                                  <input
                                    type="text"
                                    value={drawerSearchQuery}
                                    onChange={(e) => setDrawerSearchQuery(e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => {
                                      e.stopPropagation();
                                      if (e.key === "Escape") setDrawerSearchQuery("");
                                    }}
                                    placeholder={t("search_ph", "Search {mods}...")}
                                    className="w-full bg-transparent border-none outline-none text-xs font-bold text-[var(--text)] placeholder:text-[var(--subtext)] placeholder:opacity-50"
                                  />
                                  {drawerSearchQuery && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setDrawerSearchQuery("");
                                      }}
                                      className="w-5 h-5 rounded-full flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] transition-colors shrink-0"
                                    >
                                      <span className="material-symbols-outlined !text-[14px]">
                                        {t("icon_close", "close")}
                                      </span>
                                    </button>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDrawerSearchQuery("");
                                    setExpandedFolder(null);
                                  }}
                                  className="w-10 h-10 rounded-xl glass-surface hover:text-[var(--danger)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--text)] transition-colors shrink-0 cursor-pointer pointer-events-auto"
                                >
                                  <span className="material-symbols-outlined !text-[20px]">
                                    {t("icon_close", "close")}
                                  </span>
                                </button>
                              </div>
                            </div>

                            {/* Content Area */}
                            <div className="w-full relative z-10">
                              <DeferredRender>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 max-h-[520px] xl:max-h-[600px] overflow-y-auto custom-scrollbar pr-1 pt-1 pb-2">
                                  {(mod.flavors || [])
                                    .filter((flavor: any) => {
                                      if (!deferredDrawerQuery) return true;
                                      const query = deferredDrawerQuery.toLowerCase().replace(/[_\-\.\/]+/g, ' ').replace(/\s+/g, ' ').trim();
                                      const target = `${flavor.displayName || ""} ${flavor.name || ""} ${flavor.master_author || flavor.author || ""}`.toLowerCase().replace(/[_\-\.\/]+/g, ' ').replace(/\s+/g, ' ');
                                      return target.includes(query);
                                    })
                                    .map((flavor: any, subIdx: number) => {
                                      const flavorIsScript =
                                        String(flavor.file_extension || "").toLowerCase().includes("script") ||
                                        String(flavor.category_override || "").toLowerCase() === "script" ||
                                        String(flavor.sub_type || "").toLowerCase() === "script" ||
                                        isScriptExtension(String(flavor.name || flavor.file_extension || ""), activeGameSchema);
                                      return (
                                        <div
                                          key={`sub-${flavor.id || flavor.hash || flavor.name}-${subIdx}`}
                                          onClick={() => onOpenDossier && onOpenDossier({ ...flavor, isNexusView: true })}
                                          className="relative flex flex-col h-full glass-panel rounded-2xl transition-all duration-300 shadow-xl hover:shadow-2xl cursor-pointer hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] group"
                                        >
                                          <div
                                            className="relative z-20 h-28 border-b border-[color-mix(in_srgb,var(--text)_5%,rgba(255,255,255,0.14))] shrink-0 flex items-center justify-center transition-colors duration-500 overflow-hidden"
                                            style={{ borderTopLeftRadius: 'inherit', borderTopRightRadius: 'inherit', background: 'var(--glass-card-banner-bg)' }}
                                          >
                                            {(showImages !== false && flavor.image_url) ? (
                                              <img
                                                src={flavor.image_url}
                                                alt={flavor.name}
                                                loading="lazy"
                                                className="w-full h-full object-cover opacity-80 group-hover:opacity-100 group-hover:scale-105 transition-transform duration-700"
                                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                              />
                                            ) : (
                                              <DynamicArtifactPreviewBanner
                                                data={flavor}
                                                icon={getModIcon(flavor, activeGameSchema, t)}
                                                compact={true}
                                                heightClass="h-full"
                                              />
                                            )}
                                          </div>
                                          <div className="p-4 flex flex-col flex-1">
                                            <h3 className="text-xs font-bold truncate capitalize tracking-tight group-hover:theme-text-accent transition-colors mb-1">
                                              {cleanModName(flavor.name || flavor.id).name}
                                            </h3>
                                            <p className="text-[8px] font-black text-[color-mix(in_srgb,var(--text)_30%,transparent)] capitalize tracking-widest truncate mb-2">
                                              {flavor.master_author || mod.master_author || "Unknown Creator"}{(flavor.latest_version || flavor.version) ? ` • ${flavor.latest_version || flavor.version}` : ""}
                                            </p>
                                            <div className="flex flex-wrap items-center gap-1.5 mt-1 mb-2">
                                              <div className={chipClass}>
                                                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                                                  {flavorIsScript ? t("icon_terminal", "terminal") : t("icon_deployed_code", "deployed_code")}
                                                </span>
                                                <span className="text-[var(--subtext)]">
                                                  {flavorIsScript ? t("type_script", "Script") : t("type_package", "Module")}
                                                </span>
                                              </div>
                                            </div>
                                            {!isDesktop() && (
                                              <div className="mt-auto pt-2 flex justify-end">
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    const wasStaged = stagedModKeys.has(String(flavor.id)) || (flavor.hash && stagedModKeys.has(String(flavor.hash)));
                                                    toggleModInStagingDraft(flavor);
                                                    onSetStatus(wasStaged ? t("status_staging_item_removed", "Removed from Remote Staging Queue.") : t("status_staging_item_added", "Added to Remote Staging Queue."));
                                                  }}
                                                  className={`px-2.5 py-1 rounded-lg border text-[8px] font-black uppercase tracking-widest flex items-center gap-1 transition-all ${
                                                    (stagedModKeys.has(String(flavor.id)) || (flavor.hash && stagedModKeys.has(String(flavor.hash))))
                                                      ? 'sa-glass-active text-[var(--accent)]'
                                                      : 'glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)]'
                                                  }`}
                                                >
                                                  <span className="material-symbols-outlined !text-[12px]">
                                                    {(stagedModKeys.has(String(flavor.id)) || (flavor.hash && stagedModKeys.has(String(flavor.hash))))
                                                      ? t("icon_playlist_add_check", "playlist_add_check")
                                                      : t("icon_playlist_add", "playlist_add")}
                                                  </span>
                                                  <span>
                                                    {(stagedModKeys.has(String(flavor.id)) || (flavor.hash && stagedModKeys.has(String(flavor.hash))))
                                                      ? t("staging_btn_staged", "Staged")
                                                      : t("staging_btn_stage_mod", "Stage to PC")}
                                                  </span>
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                </div>
                              </DeferredRender>
                            </div>
                          </div>
                        </AccordionDrawer>
                      </React.Fragment>
                    );
                  })}
                </>
              ) : (() => {
                const isHiddenOnlyByInstalled =
                  hideInstalled &&
                  results.length > 0 &&
                  !searchQuery.trim() &&
                  (categoryFilter === "ALL" || categoryFilter === t("filter_all", "All")) &&
                  (selectedGameVersion === "all" || selectedGameVersion === (selectedVersion || "all")) &&
                  dlcFilter === "all" &&
                  !hidePaid &&
                  !hideEarlyAccess &&
                  !hideMissingDLC;
                const showInstalledAction =
                  hideInstalled && results.length > 0 ? (
                    <ActionButton
                      variant={isHiddenOnlyByInstalled ? "accent" : "default"}
                      icon={t("icon_visibility", "visibility")}
                      label={t("nexus_show_installed", "Show Installed")}
                      onClick={() => {
                        setHideInstalled(false);
                        localStorage.setItem('sanctuary_hide_installed_assets', 'false');
                        setCurrentPage(1);
                      }}
                    />
                  ) : undefined;
                return (
                  <EmptyState
                    icon={
                      isHiddenOnlyByInstalled
                        ? t("icon_hub", "hub")
                        : t("icon_search_off", "search_off")
                    }
                    title={
                      isHiddenOnlyByInstalled
                        ? t("nexus_empty_installed_title", "No new {mods} detected.")
                        : t("no_matches_found", "No matching {mods} found.")
                    }
                    subtitle={
                      isHiddenOnlyByInstalled
                        ? t("empty_desc", "Everything in The {Nexus} is already in Your {Vault}.")
                        : t("nexus_no_matches_desc", "Try adjusting your search or filter options.")
                    }
                    action={showInstalledAction}
                    className="col-span-full py-16"
                  />
                );
              })()}
            </div>
            {modsVirtual.bottomPadding > 0 && (
              <div style={{ height: modsVirtual.bottomPadding }} aria-hidden="true" />
            )}
          </div>
        </div>
      )}
    </>
  );
}
