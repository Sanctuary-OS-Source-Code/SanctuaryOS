import React, { useState } from "react";
import { isDesktop } from "../utils/envUtils";
import { useStore } from "../store";
import {
  getFileLabel,
  getModIcon,
  HoverTooltip,
  getModFallbackUrl,
  handleOpenUrl,
  VAULT_CHIP_CLASS,
  isScriptExtension,
  isModBinaryExtension,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import { formatCleanModTitle } from "../side-panels/CommandIncompatiblePanel";
import { pickFirstValidAuthor } from "./dossierHelpersAndFetch";

export const DossierModuleCard = React.memo(
  function DossierModuleCard({
    item,
    activeMods,
    isModNameEquipped,
    isNexusView,
    activeGameSchema,
    showImages,
    t,
    onInspect,
    onToggleGroup,
    onToggleSingle,
    isSingleItemStaged,
    handleStageTargetToPc,
  }: any) {
    const [isExpanded, setIsExpanded] = useState(false);

    const groupedMods: any[] =
      Array.isArray(item._groupedMods) && item._groupedMods.length > 0
        ? item._groupedMods
        : [item];
    const isInstalled = item.isInstalled !== false;
    const relationType: "manifest" | "requirement" | "twin" =
      item.relationType || "manifest";

    const checkEquipped = (n: string): boolean =>
      typeof isModNameEquipped === "function"
        ? isModNameEquipped(n)
        : Array.isArray(activeMods) && activeMods.includes(n);

    const equippableNames = groupedMods
      .map((gm: any) => gm?.name)
      .filter(
        (n: any) =>
          n &&
          typeof n === "string" &&
          !/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i.test(n)
      );
    const isEquipped =
      isInstalled &&
      equippableNames.length > 0 &&
      equippableNames.some((n: string) => checkEquipped(n));

    const rawTitle =
      item._groupedTitle ||
      (item.displayName &&
      !/^(FOLDER_|SET_|LOCAL_SET_)/i.test(String(item.displayName))
        ? item.displayName
        : (item.name || "")
            .replace(/^(FOLDER_|SET_|LOCAL_SET_)/i, "")
            .split(/[/\\]/)
            .pop() || "");
    const title =
      formatCleanModTitle(
        String(rawTitle).replace(/_/g, " ").replace(/\.[^/.]+$/, "")
      ) || String(rawTitle);

    const validCreator = pickFirstValidAuthor(t, item, ...groupedMods);

    const activeSchemaRef = useStore.getState().activeGameSchema;
    const hasScriptFile = groupedMods.some((gm: any) =>
      isScriptExtension(
        String(gm?.name || gm?.file_extension || gm?._originalSetName || ""),
        activeSchemaRef
      )
    );
    const hasPackageFile = groupedMods.some((gm: any) => {
      const rawTarget = String(
        gm?.name || gm?.file_extension || gm?._originalSetName || ""
      );
      return (
        !isScriptExtension(rawTarget, activeSchemaRef) &&
        isModBinaryExtension(rawTarget, activeSchemaRef)
      );
    });

    const typeLabel = hasScriptFile
      ? t("type_script", "Script")
      : hasPackageFile
        ? t("type_package", "Module")
        : item.category_override || item.type || t("type_package", "Module");

    const rawVer =
      item.mod_versions?.[0]?.version_label ||
      item.version ||
      groupedMods.find(
        (gm: any) =>
          gm?.mod_versions?.[0]?.version_label ||
          (gm?.version &&
            !/^(v\.?local|local|unknown)$/i.test(String(gm.version)))
      )?.version ||
      "";
    const hasRealVersion = Boolean(
      rawVer && !/^(v\.?local|local|unknown)$/i.test(String(rawVer).trim())
    );
    const cleanVer = hasRealVersion
      ? String(rawVer).replace(/^v\.?/i, "").trim()
      : null;

    const image =
      showImages &&
      (item.image_url || item.imageUrl) &&
      String(item.image_url || item.imageUrl) !== "null" &&
      String(item.image_url || item.imageUrl).trim() !== ""
        ? item.image_url || item.imageUrl
        : undefined;

    const modIcon = !isInstalled
      ? t("icon_error", "error")
      : getModIcon(item, activeGameSchema, t);

    const statusRaw = String(item.status || "")
      .toLowerCase()
      .replace(/[\[\]]/g, "");
    const isBroken = statusRaw === "broken" || statusRaw === "corrupted";
    const isWarn = statusRaw === "unstable" || statusRaw === "paid";

    const searchOrDownloadUrl =
      item.url ||
      getModFallbackUrl(title || item.name || "", item.hash, activeGameSchema, {
        url: item.url,
      });

    const subtitleParts: string[] = [];
    if (validCreator) subtitleParts.push(formatCleanModTitle(validCreator));
    subtitleParts.push(typeLabel);
    if (groupedMods.length > 1) {
      subtitleParts.push(`${groupedMods.length} ${t("badge_modules_count", "Modules")}`);
    }
    if (cleanVer) subtitleParts.push(`v${cleanVer}`);

    const kidStaged = Boolean(
      isInstalled && isNexusView && !isDesktop() && isSingleItemStaged?.(item)
    );

    const chipInfo = (() => {
      if (!isInstalled) {
        return {
          icon: t("icon_error", "error"),
          label: t("status_missing", "Missing"),
          colorClass: "text-[var(--danger)]",
          statusColor: "danger",
          tooltip: t(
            "dep_open_card_download_hint",
            "Not in your {Vault} yet — click to download or inspect"
          ),
        };
      }
      if (relationType === "requirement") {
        return isEquipped
          ? {
              icon: t("icon_check_circle", "check_circle"),
              label: t("btn_equipped", "Equipped"),
              colorClass: "text-[var(--success)]",
              statusColor: "success",
              tooltip: t(
                "dep_equipped_ready_tooltip",
                "Required dependency is active in this {Blueprint}"
              ),
            }
          : {
              icon: t("icon_extension", "extension"),
              label: t("status_in_vault", "In {Vault}"),
              colorClass: "text-[var(--warning)]",
              statusColor: "warning",
              tooltip: t(
                "dep_in_vault_equip_ready_tooltip",
                "Already in your {Vault} — click Equip to enable in this {Blueprint}"
              ),
            };
      }
      if (relationType === "twin") {
        return {
          icon: t("icon_account_tree", "account_tree"),
          label: t("identity_twin", "Twin"),
          colorClass: "text-[var(--accent)]",
          statusColor: "accent",
          tooltip: title,
        };
      }
      if (isBroken) {
        return {
          icon: t("icon_pest_control", "pest_control"),
          label: t("status_corrupted", "Broken"),
          colorClass: "text-[var(--danger)]",
          statusColor: "danger",
          tooltip: title,
        };
      }
      if (isWarn) {
        return {
          icon: t("icon_warning", "warning"),
          label: t("label_unstable", "Unstable"),
          colorClass: "text-[var(--warning)]",
          statusColor: "warning",
          tooltip: title,
        };
      }
      return {
        icon: isEquipped
          ? t("icon_check_circle", "check_circle")
          : t("icon_verified_user", "verified_user"),
        label: isEquipped
          ? t("btn_equipped", "Equipped")
          : t("status_in_vault", "In {Vault}"),
        colorClass: isEquipped ? "text-[var(--success)]" : "text-[var(--accent)]",
        statusColor: isEquipped ? "success" : "accent",
        tooltip: title,
      };
    })();

    const handleCardClick = () => {
      if (isInstalled && !isNexusView && relationType === "requirement" && !isEquipped && equippableNames.length > 0) {
        onToggleGroup(item);
        return;
      }
      if (isInstalled || item.dbId || (item._groupedIds && item._groupedIds.length > 0)) {
        onInspect(item);
      } else {
        handleOpenUrl(searchOrDownloadUrl);
      }
    };

    return (
      <UniversalCard
        layout="vertical-compact"
        isActive={isEquipped}
        className={isExpanded && groupedMods.length > 1 ? "sm:col-span-2" : ""}
        title={title}
        subtitle={subtitleParts.join(" • ")}
        image={image}
        icon={modIcon}
        statusColor={chipInfo.statusColor}
        onClick={handleCardClick}
        onContextMenu={(e) => {
          const menu: SanctuaryContextMenuItem[] = [];
          if (isInstalled || item.dbId) {
            menu.push({
              label: `${t("btn_inspect", "Inspect {Mod}")}: ${title}`,
              icon: t("icon_open_in_new", "open_in_new"),
              onClick: () => onInspect(item),
            });
          }
          if (isInstalled && !isNexusView && equippableNames.length > 0) {
            menu.push({
              label: isEquipped
                ? t("btn_unequip", "Unequip {Mod}")
                : t("btn_equip", "Equip {Mod}"),
              icon: isEquipped ? t("icon_close", "close") : t("icon_add", "add"),
              variant: isEquipped ? "danger" : "success",
              dividerBefore: menu.length > 0,
              onClick: () => onToggleGroup(item),
            });
          }
          menu.push({
            label: item.url
              ? t("btn_download", "Download")
              : t("btn_search_web", "Search Web"),
            icon: item.url
              ? t("icon_download", "download")
              : t("icon_open_in_new", "open_in_new"),
            dividerBefore: menu.length > 0,
            onClick: () => handleOpenUrl(searchOrDownloadUrl),
          });
          openSanctuaryContextMenu(e, menu);
        }}
        imageOverlay={
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 max-w-[80%] pointer-events-auto">
            <span className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
              <span className={`material-symbols-outlined !text-[12px] shrink-0 ${chipInfo.colorClass}`}>
                {chipInfo.icon}
              </span>
              <span className={`truncate ${chipInfo.colorClass}`}>{chipInfo.label}</span>
              <HoverTooltip title={chipInfo.label} subtitle={chipInfo.tooltip} />
            </span>
          </div>
        }
        actions={
          <div className="flex items-center gap-1.5">
            {groupedMods.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsExpanded((prev) => !prev);
                }}
                className="relative w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--accent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_account_tree", "account_tree")}
                </span>
                <HoverTooltip
                  className="z-[100] !right-0 !translate-x-0 !left-auto"
                  title={`${groupedMods.length} ${t("badge_modules_count", "Modules")}`}
                />
              </button>
            )}
            {(isInstalled || item.dbId) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onInspect(item);
                }}
                className="relative w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--accent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_open_in_new", "open_in_new")}
                </span>
                <HoverTooltip
                  className="z-[100] !right-0 !translate-x-0 !left-auto"
                  title={t("btn_inspect", "Inspect {Mod}")}
                />
              </button>
            )}
          </div>
        }
        footer={
          <div
            className="flex items-center justify-between gap-2 w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-[11px] font-semibold text-[var(--subtext)] truncate">
              {!isInstalled
                ? t("status_missing", "Missing")
                : isEquipped
                  ? t("btn_equipped", "Equipped")
                  : t("status_in_vault", "In {Vault}")}
            </span>

            {isInstalled && !isNexusView && equippableNames.length > 0 ? (
              <button
                type="button"
                onClick={() => onToggleGroup(item)}
                className={`relative text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 ml-auto ${
                  isEquipped
                    ? "text-[var(--subtext)] hover:text-[var(--danger)]"
                    : "text-[var(--success)] hover:text-[var(--accent)]"
                }`}
              >
                <span>
                  {isEquipped
                    ? t("btn_unequip_short", "Unequip")
                    : t("equip", "Equip")}
                </span>
                <span className="material-symbols-outlined !text-[14px]">
                  {isEquipped
                    ? t("icon_remove_circle_outline", "remove_circle_outline")
                    : t("icon_arrow_forward", "arrow_forward")}
                </span>
                <HoverTooltip
                  title={
                    isEquipped
                      ? t("btn_unequip", "Unequip {Mod}")
                      : t("btn_equip", "Equip {Mod}")
                  }
                />
              </button>
            ) : !isInstalled ? (
              <button
                type="button"
                onClick={() => handleOpenUrl(searchOrDownloadUrl)}
                className="relative text-[11px] font-bold text-[var(--accent)] hover:opacity-85 flex items-center gap-1 transition-opacity cursor-pointer shrink-0 ml-auto"
              >
                <span>
                  {item.url
                    ? t("btn_download", "Download")
                    : t("btn_search_web", "Search Web")}
                </span>
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_arrow_forward", "arrow_forward")}
                </span>
                <HoverTooltip
                  title={
                    item.url
                      ? t("btn_download", "Download")
                      : t("btn_search_web", "Search Web")
                  }
                />
              </button>
            ) : isInstalled && isNexusView && !isDesktop() ? (
              <button
                type="button"
                onClick={() =>
                  handleStageTargetToPc({ ...item, _stageSingle: true }, kidStaged)
                }
                className="relative text-[11px] font-bold text-[var(--accent)] flex items-center gap-1 cursor-pointer shrink-0 ml-auto"
              >
                <span>
                  {kidStaged
                    ? t("staging_btn_staged", "Staged")
                    : t("staging_btn_stage_mod", "Stage to PC")}
                </span>
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_arrow_forward", "arrow_forward")}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onInspect(item)}
                className="relative text-[11px] font-bold text-[var(--subtext)] hover:text-[var(--accent)] flex items-center gap-1 transition-colors cursor-pointer shrink-0 ml-auto"
              >
                <span>{t("inspect", "Inspect")}</span>
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_arrow_forward", "arrow_forward")}
                </span>
              </button>
            )}
          </div>
        }
      >
        {isExpanded && groupedMods.length > 1 && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col gap-1.5"
          >
            {groupedMods.map((gm: any, idx: number) => {
              const rawChildFile =
                (gm?.name || "").split(/[/\\]/).pop() ||
                gm?.displayName ||
                title;
              const childExt = rawChildFile.includes(".")
                ? `.${rawChildFile.split(".").pop()?.toUpperCase()}`
                : getFileLabel(gm?.name || "", activeGameSchema);
              const childClean =
                formatCleanModTitle(
                  rawChildFile.replace(/_/g, " ").replace(/\.[^/.]+$/, "")
                ) || rawChildFile;
              const childEquipped = Boolean(gm?.name && checkEquipped(gm.name));
              const isChildScript = isScriptExtension(rawChildFile, activeGameSchema);

              return (
                <div
                  key={gm?.hash || gm?.name || idx}
                  onClick={() => onInspect(gm)}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                      {isChildScript
                        ? t("icon_terminal", "terminal")
                        : t("icon_deployed_code", "deployed_code")}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)] truncate">
                      {childClean}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={VAULT_CHIP_CLASS}>{childExt}</span>
                    {!isNexusView &&
                      gm?.name &&
                      !/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i.test(String(gm.name)) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSingle(gm.name);
                          }}
                          className={`text-[11px] font-bold cursor-pointer ${
                            childEquipped
                              ? "text-[var(--danger)]"
                              : "text-[var(--success)]"
                          }`}
                        >
                          {childEquipped
                            ? t("btn_unequip_short", "Unequip")
                            : t("equip", "Equip")}
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </UniversalCard>
    );
  },
  function areDossierModuleCardsEqual(prevProps: any, nextProps: any) {
    if (prevProps.item !== nextProps.item) return false;
    if (prevProps.isNexusView !== nextProps.isNexusView) return false;
    if (prevProps.showImages !== nextProps.showImages) return false;
    if (prevProps.activeGameSchema !== nextProps.activeGameSchema) return false;

    const getEquippedMask = (props: any) => {
      const it = props.item;
      if (!it || it.isInstalled === false) return "0";
      const gMods =
        Array.isArray(it._groupedMods) && it._groupedMods.length > 0
          ? it._groupedMods
          : [it];
      const check =
        typeof props.isModNameEquipped === "function"
          ? props.isModNameEquipped
          : (n: string) =>
              Array.isArray(props.activeMods) && props.activeMods.includes(n);
      let mask = "";
      for (let i = 0; i < gMods.length; i++) {
        const n = gMods[i]?.name;
        if (
          n &&
          typeof n === "string" &&
          !/^(FOLDER_|SET_|LOCAL_SET_|virtual_)/i.test(n)
        ) {
          mask += check(n) ? "1" : "0";
        }
      }
      return mask;
    };

    if (getEquippedMask(prevProps) !== getEquippedMask(nextProps)) return false;

    if (nextProps.isNexusView) {
      const prevStaged = Boolean(prevProps.isSingleItemStaged?.(prevProps.item));
      const nextStaged = Boolean(nextProps.isSingleItemStaged?.(nextProps.item));
      if (prevStaged !== nextStaged) return false;
    }

    return true;
  }
);

