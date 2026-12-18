import {
  stripMarkdown,
  EmptyState,
  formatDisplayName,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import {
  DynamicThemePreviewBanner,
  DynamicLexiconPreviewBanner,
  DynamicBlueprintPreviewBanner,
  DynamicTemplatePreviewBanner,
  DynamicCreationKitPreviewBanner,
} from "../../chameleon-components/ThemeCard";
import { openSanctuaryContextMenu } from "../../shared-components/ContextMenu";
import {
  loadInstalledTemplatesVersionMap,
  writeLocalTemplateFile,
} from "../../utils/localTemplateInspector";
import { saveCreationKitLocally } from "../../utils/communityCreationKitsClient";

export default function MasonProfileAssets({
  activeView,
  marketAssets,
  modSearch,
  modCategory,
  mason,
  setSelectedBlueprint,
  setActiveAsset,
  isInstalled,
  isOutdated,
  importLexicon,
  importTheme,
  vaultPath,
  setInstalledTemplates,
  useStore,
  t,
  hidePaid,
  hideEarlyAccess,
  isSidePanel,
}: any) {
  const showImages = useStore((state: any) => state.showImages);
  const cardLayout = isSidePanel ? "vertical-compact" : "vertical";
  const gridColsClass = isSidePanel
    ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 w-full"
    : "sa-card-grid";

  const renderUniformFooter = (leftLabel: string, rightLabel: string) => (
    <div className="flex items-center justify-between w-full gap-2">
      <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
        {leftLabel}
      </span>
      <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0 ml-auto">
        {rightLabel}
        <span className="material-symbols-outlined !text-[14px]">
          {t("icon_arrow_forward", "arrow_forward")}
        </span>
      </span>
    </div>
  );

  if (activeView === "BLUEPRINTS") {
    const filteredBlueprints = marketAssets
      .filter((a: any) => {
        if (a.asset_type !== "blueprint") return false;
        if (hidePaid && a.is_paid) return false;
        if (hideEarlyAccess && a.is_early_access) return false;
        if (
          modSearch &&
          !a.name.toLowerCase().includes(modSearch.toLowerCase())
        ) {
          return false;
        }
        if (modCategory && modCategory !== "ALL" && modCategory !== "all") {
          if (a.json_data?.game_version !== modCategory) return false;
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const aPin = mason?.pinned_blueprint_id === a?.id ? 1 : 0;
        const bPin = mason?.pinned_blueprint_id === b?.id ? 1 : 0;
        return bPin - aPin;
      });

    return (
      <>
        {filteredBlueprints.length === 0 && (
          <EmptyState
            icon={t("icon_map", "map")}
            title={t("no_blueprints", "No {blueprints} found.")}
            minHeightClass="min-h-[320px]"
          />
        )}
        <div className={gridColsClass}>
          {filteredBlueprints.map((asset: any) => {
            const isPinned = mason?.pinned_blueprint_id === asset.id;
            const modCount = asset.json_data?.artifacts?.length || 0;
            return (
              <UniversalCard
                key={asset.id}
                layout={cardLayout}
                className="w-full h-full"
                image={
                  showImages !== false && asset.image_url
                    ? asset.image_url
                    : undefined
                }
                icon={!asset.image_url ? t("icon_map", "map") : undefined}
                customIcon={
                  <DynamicBlueprintPreviewBanner
                    data={asset}
                    heightClass="h-full"
                  />
                }
                title={formatDisplayName(asset.name) || asset.name}
                subtitle={`${mason.name || t("unknown_mason", "Unknown {Mason}")}`}
                onClick={() => setSelectedBlueprint(asset)}
                onContextMenu={(e) => {
                  openSanctuaryContextMenu(e, {
                    title: formatDisplayName(asset.name) || asset.name,
                    subtitle:
                      mason.name || t("unknown_mason", "Unknown {Mason}"),
                    statusLabel: isPinned
                      ? t("pinned", "Pinned")
                      : t("blueprint", "{Blueprint}"),
                    icon: t("icon_map", "map"),
                    items: [
                      {
                        id: "inspect",
                        label: t("view_details", "View Details"),
                        icon: t("icon_open_in_new", "open_in_new"),
                        variant: "accent",
                        onClick: () => setSelectedBlueprint(asset),
                      },
                    ],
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
                        {t("icon_map", "map")}
                      </span>
                      <span>{t("blueprint", "{Blueprint}")}</span>
                    </div>
                    {modCount > 0 && (
                      <div className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_account_tree", "account_tree")}
                        </span>
                        <span>{`+${modCount} ${t("badge_modules_count", "Modules")}`}</span>
                      </div>
                    )}
                    {asset.is_early_access && (
                      <div className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-purple-400">
                          {t("icon_science", "science")}
                        </span>
                        <span>{t("badge_early_access", "Early Access")}</span>
                      </div>
                    )}
                    {asset.is_paid && (
                      <div className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-amber-400">
                          {t("icon_monetization_on", "monetization_on")}
                        </span>
                        <span>{t("badge_paid", "Paid")}</span>
                      </div>
                    )}
                  </>
                }
                footer={renderUniformFooter(
                  `${asset.downloads || 0} ${t("sort_downloads", "DL")}`,
                  t("view_details", "View Details")
                )}
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
                  {asset.description ? stripMarkdown(asset.description) : ""}
                </p>
              </UniversalCard>
            );
          })}
        </div>
      </>
    );
  }

  if (activeView === "LEXICONS") {
    const filteredLexicons = marketAssets
      .filter((a: any) => {
        if (a.asset_type !== "lexicon") return false;
        let lang = a.language;
        if (!lang && a.json_data) {
          try {
            const parsed =
              typeof a.json_data === "string"
                ? JSON.parse(a.json_data)
                : a.json_data;
            lang = parsed.language;
          } catch {}
        }
        lang = lang || "Custom";
        if (modCategory !== "ALL" && lang !== modCategory) return false;
        if (
          modSearch &&
          !a.name.toLowerCase().includes(modSearch.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const aPin = mason?.pinned_asset_id === a?.id ? 1 : 0;
        const bPin = mason?.pinned_asset_id === b?.id ? 1 : 0;
        if (bPin !== aPin) return bPin - aPin;
        return (isOutdated(b) ? 1 : 0) - (isOutdated(a) ? 1 : 0);
      });

    return (
      <>
        {filteredLexicons.length === 0 && (
          <EmptyState
            icon={t("icon_translate", "translate")}
            title={t("no_lexicons", "No {lexicons} deployed.")}
            minHeightClass="min-h-[320px]"
          />
        )}
        <div className={gridColsClass}>
          {filteredLexicons.map((asset: any) => {
            const isPinned = mason?.pinned_asset_id === asset.id;
            return (
              <UniversalCard
                key={asset.id}
                layout={cardLayout}
                className="w-full h-full"
                image={
                  showImages !== false && asset.image_url
                    ? asset.image_url
                    : undefined
                }
                icon={
                  !asset.image_url ? t("icon_translate", "translate") : undefined
                }
                customIcon={
                  <DynamicLexiconPreviewBanner
                    data={asset}
                    heightClass="h-full"
                  />
                }
                title={formatDisplayName(asset.name) || asset.name}
                subtitle={mason.name || t("unknown_mason", "Unknown {Mason}")}
                onClick={() =>
                  setActiveAsset({ type: "lexicon", id: asset.id })
                }
                onContextMenu={(e) => {
                  openSanctuaryContextMenu(e, {
                    title: formatDisplayName(asset.name) || asset.name,
                    subtitle:
                      mason.name || t("unknown_mason", "Unknown {Mason}"),
                    statusLabel: asset.language || "Custom",
                    icon: t("icon_translate", "translate"),
                    items: [
                      {
                        id: "inspect",
                        label: t("view_details", "View Details"),
                        icon: t("icon_open_in_new", "open_in_new"),
                        variant: "accent",
                        onClick: () =>
                          setActiveAsset({ type: "lexicon", id: asset.id }),
                      },
                      {
                        id: "install",
                        label: isInstalled(asset)
                          ? isOutdated(asset)
                            ? t("btn_update", "Update")
                            : t("btn_reinstall", "Reinstall")
                          : t("update_panel_install", "Install"),
                        icon: t("icon_download", "download"),
                        variant: "success",
                        onClick: () => {
                          const parsed =
                            typeof asset.json_data === "string"
                              ? JSON.parse(asset.json_data)
                              : asset.json_data;
                          importLexicon(asset.name, parsed);
                        },
                      },
                    ],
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
                      {t("icon_translate", "translate")}
                    </span>
                    <span>
                      {t("auto_lexicon", "{Lexicon} -")}{" "}
                      {asset.language || "Custom"}
                    </span>
                  </div>
                }
                footer={renderUniformFooter(
                  `${asset.downloads || 0} ${t("sort_downloads", "DL")}`,
                  t("view_details", "View Details")
                )}
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
                  {asset.description ? stripMarkdown(asset.description) : ""}
                </p>
              </UniversalCard>
            );
          })}
        </div>
      </>
    );
  }

  if (activeView === "CHAMELEONS") {
    const filteredChameleons = marketAssets
      .filter((a: any) => {
        if (a.asset_type !== "chameleon") return false;
        if (modCategory !== "ALL" && a.theme_mode !== modCategory) return false;
        if (
          modSearch &&
          !a.name.toLowerCase().includes(modSearch.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const aPin = mason?.pinned_asset_id === a?.id ? 1 : 0;
        const bPin = mason?.pinned_asset_id === b?.id ? 1 : 0;
        if (bPin !== aPin) return bPin - aPin;
        return (isOutdated(b) ? 1 : 0) - (isOutdated(a) ? 1 : 0);
      });

    return (
      <>
        {filteredChameleons.length === 0 && (
          <EmptyState
            icon={t("icon_palette", "palette")}
            title={t("no_themes", "No Themes Found")}
            minHeightClass="min-h-[320px]"
          />
        )}
        <div className={gridColsClass}>
          {filteredChameleons.map((asset: any) => {
            const isPinned = mason?.pinned_asset_id === asset.id;
            return (
              <UniversalCard
                key={asset.id}
                layout={cardLayout}
                className="w-full h-full"
                image={
                  showImages !== false && asset.image_url
                    ? asset.image_url
                    : undefined
                }
                icon={
                  !asset.image_url ? t("icon_palette", "palette") : undefined
                }
                customIcon={
                  <DynamicThemePreviewBanner
                    data={{
                      ...asset,
                      ...(typeof asset.json_data === "object"
                        ? asset.json_data
                        : {}),
                      name: asset.name,
                      previewImage:
                        showImages !== false
                          ? asset.image_url || asset.json_data?.previewImage
                          : undefined,
                    }}
                    heightClass="h-full"
                  />
                }
                title={formatDisplayName(asset.name) || asset.name}
                subtitle={mason.name || t("unknown_mason", "Unknown {Mason}")}
                onClick={() =>
                  setActiveAsset({ type: "chameleon", id: asset.id })
                }
                onContextMenu={(e) => {
                  openSanctuaryContextMenu(e, {
                    title: formatDisplayName(asset.name) || asset.name,
                    subtitle:
                      mason.name || t("unknown_mason", "Unknown {Mason}"),
                    statusLabel: t("chameleon", "{Chameleon}"),
                    icon: t("icon_palette", "palette"),
                    items: [
                      {
                        id: "inspect",
                        label: t("view_details", "View Details"),
                        icon: t("icon_open_in_new", "open_in_new"),
                        variant: "accent",
                        onClick: () =>
                          setActiveAsset({ type: "chameleon", id: asset.id }),
                      },
                      {
                        id: "install",
                        label: isInstalled(asset)
                          ? isOutdated(asset)
                            ? t("btn_update", "Update")
                            : t("btn_reinstall", "Reinstall")
                          : t("update_panel_install", "Install"),
                        icon: t("icon_download", "download"),
                        variant: "success",
                        onClick: () => {
                          const parsed =
                            typeof asset.json_data === "string"
                              ? JSON.parse(asset.json_data)
                              : asset.json_data;
                          importTheme(parsed.name || asset.name, parsed);
                        },
                      },
                    ],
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
                      {t("icon_palette", "palette")}
                    </span>
                    <span>{t("chameleon", "{Chameleon}")}</span>
                  </div>
                }
                footer={renderUniformFooter(
                  `${asset.downloads || 0} ${t("sort_downloads", "DL")}`,
                  t("view_details", "View Details")
                )}
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
                  {asset.description ? stripMarkdown(asset.description) : ""}
                </p>
              </UniversalCard>
            );
          })}
        </div>
      </>
    );
  }

  if (activeView === "TEMPLATES" || activeView === "CREATION_KITS") {
    const targetType =
      activeView === "CREATION_KITS" ? "creation_kit" : "workbench_template";
    const isKit = targetType === "creation_kit";
    const filteredList = marketAssets
      .filter((a: any) => {
        if (a.asset_type !== targetType) return false;
        if (
          modSearch &&
          !a.name.toLowerCase().includes(modSearch.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const aPin = mason?.pinned_asset_id === a?.id ? 1 : 0;
        const bPin = mason?.pinned_asset_id === b?.id ? 1 : 0;
        if (bPin !== aPin) return bPin - aPin;
        return (isOutdated(b) ? 1 : 0) - (isOutdated(a) ? 1 : 0);
      });

    const itemIcon = isKit
      ? t("icon_construction", "construction")
      : t("icon_draw", "draw");
    const itemTypeLabel = isKit
      ? t("creation_kits_tab", "Creation Kits")
      : t("workbench_template", "Config Template");

    return (
      <>
        {filteredList.length === 0 && (
          <EmptyState
            icon={itemIcon}
            title={
              isKit
                ? t("empty_title_creation_kits", "No Creation Kits Found")
                : t("empty_title_templates", "No Templates Found")
            }
            minHeightClass="min-h-[320px]"
          />
        )}
        <div className={gridColsClass}>
          {filteredList.map((asset: any) => {
            const isPinned = mason?.pinned_asset_id === asset.id;
            return (
              <UniversalCard
                key={asset.id}
                layout={cardLayout}
                className="w-full h-full"
                image={
                  showImages !== false && asset.image_url
                    ? asset.image_url
                    : undefined
                }
                icon={!asset.image_url ? itemIcon : undefined}
                customIcon={
                  isKit ? (
                    <DynamicCreationKitPreviewBanner
                      data={asset}
                      heightClass="h-full"
                    />
                  ) : (
                    <DynamicTemplatePreviewBanner
                      data={asset}
                      heightClass="h-full"
                    />
                  )
                }
                title={formatDisplayName(asset.name) || asset.name}
                subtitle={mason.name || t("unknown_mason", "Unknown {Mason}")}
                onClick={() =>
                  setActiveAsset({ type: targetType, id: asset.id })
                }
                onContextMenu={(e) => {
                  openSanctuaryContextMenu(e, {
                    title: formatDisplayName(asset.name) || asset.name,
                    subtitle:
                      mason.name || t("unknown_mason", "Unknown {Mason}"),
                    statusLabel: itemTypeLabel,
                    icon: itemIcon,
                    items: [
                      {
                        id: "inspect",
                        label: t("view_details", "View Details"),
                        icon: t("icon_open_in_new", "open_in_new"),
                        variant: "accent",
                        onClick: () =>
                          setActiveAsset({ type: targetType, id: asset.id }),
                      },
                      {
                        id: "install",
                        label: t("update_panel_install", "Install"),
                        icon: t("icon_download", "download"),
                        variant: "success",
                        onClick: async () => {
                          const parsed =
                            typeof asset.json_data === "string"
                              ? JSON.parse(asset.json_data)
                              : asset.json_data;
                          if (!vaultPath) return;
                          if (isKit) {
                            await saveCreationKitLocally(vaultPath, parsed);
                            useStore
                              .getState()
                              .pushStatus(
                                t("alert_saved", "Saved successfully"),
                                "success"
                              );
                          } else {
                            await writeLocalTemplateFile(
                              vaultPath,
                              `${asset.name}_template.json`,
                              parsed
                            );
                            if (setInstalledTemplates) {
                              const nextMap =
                                await loadInstalledTemplatesVersionMap(
                                  vaultPath
                                );
                              setInstalledTemplates(nextMap);
                            }
                          }
                        },
                      },
                    ],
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
                      {itemIcon}
                    </span>
                    <span>{itemTypeLabel}</span>
                  </div>
                }
                footer={renderUniformFooter(
                  `${asset.downloads || 0} ${t("sort_downloads", "DL")}`,
                  t("view_details", "View Details")
                )}
              >
                <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed min-h-[2.5rem] m-0">
                  {asset.description ? stripMarkdown(asset.description) : ""}
                </p>
              </UniversalCard>
            );
          })}
        </div>
      </>
    );
  }

  return null;
}
