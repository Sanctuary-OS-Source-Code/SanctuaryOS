import React from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { formatDisplayName, getExtensionRegex, HoverTooltip, isScriptExtension, openModDossier, VAULT_CHIP_CLASS } from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "./ContextMenu";
import {
  classifyAgnosticConflictKind,
  describeAgnosticConflictMechanism,
  extractConflictFolderDisambiguator,
} from "../utils/conflictEngine";

export interface ConflictLoadOrderInfo {
  elevatedTierA?: string;
  elevatedTierB?: string;
  tierLabelA?: string;
  tierLabelB?: string;
  winner?: "A" | "B" | null;
}

export interface RadarPairPreviewBannerProps {
  leftIcon: string;
  leftPrimary: string;
  leftSecondary?: string;
  accentColorVar?: string;
  topIcon?: string;
  topLabel: string;
  topRightLabel?: string;
  topRightIcon?: string;
  topRightColorVar?: string;
  bottomIcon?: string;
  bottomLabel: string;
  heightClass?: string;
}

export function RadarPairPreviewBanner({
  leftIcon,
  leftPrimary,
  leftSecondary,
  accentColorVar = "var(--accent)",
  topIcon,
  topLabel,
  topRightLabel,
  topRightIcon,
  topRightColorVar = "var(--success)",
  bottomIcon,
  bottomLabel,
  heightClass = "h-full",
}: RadarPairPreviewBannerProps) {
  const { t } = useLexicon();

  return (
    <div
      className={`w-full ${heightClass} relative overflow-hidden select-none transition-transform duration-500 group-hover/card:scale-[1.02] group-hover:scale-[1.02]`}
      style={{
        background: `radial-gradient(circle at 82% 20%, color-mix(in srgb, ${accentColorVar} 12%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)`,
      }}
    >
      {/* Subtle ambient watermark glyph */}
      <span
        className="material-symbols-outlined absolute -right-2 -bottom-3 !text-[72px] opacity-[0.04] pointer-events-none select-none rotate-[-10deg]"
        style={{ color: accentColorVar }}
      >
        {leftIcon}
      </span>

      <div className="absolute inset-x-3 top-12 bottom-2.5 flex gap-2 pointer-events-none z-10">
        {/* Box 1 (Left): Severity # or Tier / Rule Identity */}
        <div className="w-14 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1 gap-0.5 shrink-0">
          <span
            className="material-symbols-outlined !text-[16px]"
            style={{ color: accentColorVar }}
          >
            {leftIcon}
          </span>
          <span className="text-[9.5px] font-mono font-black uppercase tracking-wider text-[var(--text)] leading-none mt-0.5 truncate max-w-full">
            {leftPrimary}
          </span>
          {leftSecondary && (
            <span className="text-[6.5px] font-mono font-bold uppercase text-[var(--subtext)] opacity-75 truncate max-w-full">
              {leftSecondary}
            </span>
          )}
        </div>

        {/* Right Stack: Row 1 (First Mod / Winner + optional 4th Box) & Row 2 (2nd Mod / Overridden) */}
        <div className="flex-1 h-full flex flex-col justify-between gap-1 min-w-0">
          {/* Row 1: Top (First Mod / Winner) + Optional Top Right (4th Box: Recommended Winner / Winner Badge) */}
          <div className="flex items-stretch gap-1 flex-1 min-h-0">
            <div className="flex-1 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-1.5 min-w-0">
              <span
                className="material-symbols-outlined !text-[10px] opacity-90 shrink-0"
                style={{ color: accentColorVar }}
              >
                {topIcon || t("icon_deployed_code", "deployed_code")}
              </span>
              <span className="text-[7.5px] font-bold uppercase tracking-wider text-[var(--text)] opacity-90 truncate">
                {topLabel}
              </span>
            </div>

            {topRightLabel && (
              <div className="shrink-0 max-w-[44%] px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center gap-1 min-w-0">
                {topRightIcon && (
                  <span
                    className="material-symbols-outlined !text-[10px] shrink-0"
                    style={{ color: topRightColorVar }}
                  >
                    {topRightIcon}
                  </span>
                )}
                <span className="text-[7px] font-mono font-black uppercase tracking-wider text-[var(--text)] opacity-95 truncate">
                  {topRightLabel}
                </span>
              </div>
            )}
          </div>

          {/* Row 2: Bottom (2nd Peer Mod — identical visual weight so neither looks pre-favored) */}
          <div className="flex-1 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-1.5 min-w-0">
            <span
              className="material-symbols-outlined !text-[10px] opacity-90 shrink-0"
              style={{ color: accentColorVar }}
            >
              {bottomIcon || t("icon_deployed_code", "deployed_code")}
            </span>
            <span className="text-[7.5px] font-bold uppercase tracking-wider text-[var(--text)] opacity-90 truncate">
              {bottomLabel}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ConflictCardProps {
  conflict: any;
  tier: number;
  isSelected?: boolean;
  isSelectedA?: boolean;
  isSelectedB?: boolean;
  quickResolveMode?: boolean;
  loadOrderInfo?: ConflictLoadOrderInfo;
  onKeepA?: () => void;
  onKeepB?: () => void;
  onOverrideA?: () => void;
  onOverrideB?: () => void;
  onRemoveA?: () => void;
  onRemoveB?: () => void;
  onIgnore?: () => void;
  onClick?: () => void;
}

const cleanModName = (name: string) => {
  let cleaned = formatDisplayName(String(name).split("/").pop()?.split("\\").pop() || name);
  const activeGameSchema = useStore.getState().activeGameSchema;
  if (activeGameSchema?.extensions?.labels) {
    for (const [ext, label] of Object.entries(activeGameSchema.extensions.labels)) {
      cleaned = cleaned
        .replace(new RegExp(`\\[${label}\\]`, "i"), "")
        .replace(new RegExp(ext.replace(".", "\\."), "i"), "");
    }
  }
  cleaned = cleaned
    .replace(getExtensionRegex(activeGameSchema), "")
    .replace(/\.(zip|rar|7z|tar|gz)$/i, "")
    .trim();
  return cleaned;
};

function ConflictCardInner({
  conflict,
  tier,
  isSelected,
  isSelectedA,
  isSelectedB,
  loadOrderInfo,
  onKeepA,
  onKeepB,
  onOverrideA,
  onOverrideB,
  onRemoveA,
  onRemoveB,
  onClick,
  onIgnore,
}: ConflictCardProps) {
  const { t } = useLexicon();
  const modList = useStore((state: any) => state.modList);
  const showImages = useStore((state: any) => state.showImages);
  const activeGameSchema = useStore((state: any) => state.activeGameSchema);

  const classification = classifyAgnosticConflictKind(
    conflict,
    String(conflict?.modA || ""),
    String(conflict?.modB || ""),
    undefined,
    undefined,
    activeGameSchema
  );
  const mechanism = describeAgnosticConflictMechanism(
    {
      ...conflict,
      conflict_kind: conflict?.conflict_kind || classification.kind,
      severity_rank: tier || classification.severityRank,
    },
    t
  );

  const isDupTier = tier === 2 || classification.kind === "duplicate_variant";
  const isExactDup = String(conflict?.conflict_type || "")
    .toLowerCase()
    .includes("exact_content_duplicate");

  let statusChipLabel = "";
  if (tier >= 5) {
    statusChipLabel = t("conflict_kind_cycle", "Load Rule Loop");
  } else if (tier === 4) {
    statusChipLabel = t("radar_chip_incompatible", "Incompatible");
  } else if (isDupTier) {
    statusChipLabel = isExactDup
      ? t("conflict_kind_exact_dup", "Exact Duplicate")
      : t("radar_chip_extra_copy", "Duplicate / Variant");
  } else if (tier === 3) {
    statusChipLabel = t("radar_chip_pick_winner", "Pick Load Winner");
  } else {
    statusChipLabel = t("radar_chip_safe_overlap", "Safe Overlap");
  }

  const tColor =
    tier >= 4
      ? "text-[var(--danger)]"
      : tier === 3
        ? "text-[var(--warning)]"
        : isDupTier
          ? "text-[var(--accent)]"
          : "text-[var(--subtext)]";

  const bannerAccentVar =
    tier >= 4
      ? "var(--danger)"
      : tier === 3
        ? "var(--warning)"
        : "var(--accent)";

  const severityIcon =
    tier >= 5
      ? t("icon_sync_problem", "sync_problem")
      : tier === 4
        ? t("icon_crisis_alert", "crisis_alert")
        : isDupTier
          ? t("icon_file_copy", "file_copy")
          : tier === 3
            ? t("icon_tune", "tune")
            : t("icon_check_circle", "check_circle");

  const isLoadOrderGoverned =
    conflict?.is_load_order_soluble !== undefined
      ? Boolean(conflict.is_load_order_soluble)
      : classification.isLoadOrderSoluble;
  const winnerSide = loadOrderInfo?.winner || null;

  const cleanA = cleanModName(conflict.modA);
  const cleanB = cleanModName(conflict.modB);
  const folderHintA = extractConflictFolderDisambiguator(String(conflict.modA || ""), activeGameSchema);
  const folderHintB = extractConflictFolderDisambiguator(String(conflict.modB || ""), activeGameSchema);
  const showFolderDisambiguator =
    cleanA.toLowerCase() === cleanB.toLowerCase() &&
    (Boolean(folderHintA) || Boolean(folderHintB)) &&
    folderHintA.toLowerCase() !== folderHintB.toLowerCase();
  const isScriptA = isScriptExtension(String(conflict.modA || ""), activeGameSchema);
  const isScriptB = isScriptExtension(String(conflict.modB || ""), activeGameSchema);

  const leafA = String(conflict.modA || "").split(/[\\/]/).pop()?.toLowerCase() || "";
  const leafB = String(conflict.modB || "").split(/[\\/]/).pop()?.toLowerCase() || "";
  const vaultModA = React.useMemo(() => {
    if (!Array.isArray(modList)) return null;
    return (
      modList.find((m: any) => {
        const mName = String(m?.name || m?.path || "").split(/[\\/]/).pop()?.toLowerCase() || "";
        return mName === leafA || cleanModName(mName).toLowerCase() === cleanA.toLowerCase();
      }) || null
    );
  }, [modList, leafA, cleanA]);

  const vaultModB = React.useMemo(() => {
    if (!Array.isArray(modList)) return null;
    return (
      modList.find((m: any) => {
        const mName = String(m?.name || m?.path || "").split(/[\\/]/).pop()?.toLowerCase() || "";
        return mName === leafB || cleanModName(mName).toLowerCase() === cleanB.toLowerCase();
      }) || null
    );
  }, [modList, leafB, cleanB]);

  const bannerImg =
    showImages && (vaultModA?.image_url || vaultModA?.image)
      ? vaultModA.image_url || vaultModA.image
      : undefined;

  const displayTitleA = showFolderDisambiguator
    ? `${cleanA} (${folderHintA || t("lo_root_directory", "Root")})`
    : cleanA;
  const displayTitleB = showFolderDisambiguator
    ? `${cleanB} (${folderHintB || t("lo_root_directory", "Root")})`
    : cleanB;

  const sharedCount = Number(conflict.shared_assets || 0);
  const overlapPct =
    typeof conflict?.overlap_ratio === "number" &&
    conflict.overlap_ratio > 0 &&
    !isDupTier
      ? `${Math.round(conflict.overlap_ratio * 100)}%`
      : "";

  const summaryBadgeText = (() => {
    if (conflict?.highlander_slot) {
      return `${t("highlander_exclusive_slot", "Exclusive Slot")}: ${conflict.highlander_slot}`;
    }
    if (isDupTier) {
      return isExactDup
        ? t("radar_badge_identical_copy", "Identical File Copy")
        : t("radar_badge_multi_version", "Multiple Versions / Variants");
    }
    if (sharedCount > 0) {
      const base = `${sharedCount} ${t("radar_overlapping_records", "Overlapping Settings")}`;
      return overlapPct ? `${base} (${overlapPct})` : base;
    }
    return mechanism.badgeLabel;
  })();

  return (
    <UniversalCard
      layout="vertical-compact"
      isActive={isSelected}
      onClick={onClick}
      onContextMenu={(e) => {
        const menuItems: SanctuaryContextMenuItem[] = [];
        if (onClick) {
          menuItems.push({
            label: t("radar_inspect_btn", "Inspect & Resolve"),
            icon: t("icon_troubleshoot", "troubleshoot"),
            onClick: () => onClick(),
          });
        }
        menuItems.push({
          label: `${t("btn_inspect", "Inspect {Mod}")}: ${cleanA}`,
          icon: t("icon_open_in_new", "open_in_new"),
          dividerBefore: menuItems.length > 0,
          onClick: () => openModDossier(vaultModA || conflict.modA),
        });
        menuItems.push({
          label: `${t("btn_inspect", "Inspect {Mod}")}: ${cleanB}`,
          icon: t("icon_open_in_new", "open_in_new"),
          onClick: () => openModDossier(vaultModB || conflict.modB),
        });
        if (onOverrideA || onOverrideB) {
          if (onOverrideA) {
            menuItems.push({
              label: `${t("lo_badge_wins_override", "Wins Override")}: ${cleanA}`,
              icon: t("icon_verified", "verified"),
              variant: "success",
              dividerBefore: true,
              onClick: () => onOverrideA(),
            });
          }
          if (onOverrideB) {
            menuItems.push({
              label: `${t("lo_badge_wins_override", "Wins Override")}: ${cleanB}`,
              icon: t("icon_verified", "verified"),
              variant: "success",
              dividerBefore: !onOverrideA,
              onClick: () => onOverrideB(),
            });
          }
        }
        if (onKeepA || onKeepB) {
          if (onKeepA) {
            menuItems.push({
              label: `${t("enemy_a", "{Mod} A")}: ${cleanA}`,
              icon: isSelectedA
                ? t("icon_check_circle", "check_circle")
                : t("icon_radio_button_unchecked", "radio_button_unchecked"),
              dividerBefore: true,
              onClick: () => onKeepA(),
            });
          }
          if (onKeepB) {
            menuItems.push({
              label: `${t("enemy_b", "{Mod} B")}: ${cleanB}`,
              icon: isSelectedB
                ? t("icon_check_circle", "check_circle")
                : t("icon_radio_button_unchecked", "radio_button_unchecked"),
              dividerBefore: !onKeepA,
              onClick: () => onKeepB(),
            });
          }
        }
        if (onRemoveA || onRemoveB) {
          if (onRemoveA) {
            menuItems.push({
              label: `${t("remove", "Remove")}: ${cleanA}`,
              icon: t("icon_do_not_disturb_on", "do_not_disturb_on"),
              variant: "danger",
              dividerBefore: true,
              onClick: () => onRemoveA(),
            });
          }
          if (onRemoveB) {
            menuItems.push({
              label: `${t("remove", "Remove")}: ${cleanB}`,
              icon: t("icon_do_not_disturb_on", "do_not_disturb_on"),
              variant: "danger",
              dividerBefore: !onRemoveA,
              onClick: () => onRemoveB(),
            });
          }
        }
        if (onIgnore) {
          menuItems.push({
            label: t("ignore_tooltip", "Ignore this conflict"),
            icon: t("icon_visibility_off", "visibility_off"),
            dividerBefore: true,
            onClick: () => onIgnore(),
          });
        }
        openSanctuaryContextMenu(e, menuItems);
      }}
      title={
        <div className="flex flex-col gap-1.5 w-full min-w-0">
          <div className="text-[13.5px] font-bold text-[var(--text)] leading-snug line-clamp-1">
            {displayTitleA}
          </div>
          <div className="flex items-center gap-2 w-full">
            <span className="px-1.5 py-0.5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] shrink-0 leading-none">
              {t("vs", "VS")}
            </span>
            <div className="h-px flex-1 bg-[color-mix(in_srgb,var(--text)_10%,transparent)]" />
          </div>
          <div className="text-[13.5px] font-bold text-[var(--text)] leading-snug line-clamp-1">
            {displayTitleB}
          </div>
        </div>
      }
      image={bannerImg}
      icon={severityIcon}
      customIcon={
        <RadarPairPreviewBanner
          leftIcon={severityIcon}
          leftPrimary={t("vs", "VS")}
          accentColorVar={bannerAccentVar}
          topIcon={isScriptA ? t("icon_code", "code") : t("icon_deployed_code", "deployed_code")}
          topLabel={showFolderDisambiguator ? `${folderHintA || t("lo_root_directory", "Root")} / ${cleanA}` : cleanA}
          bottomIcon={isScriptB ? t("icon_code", "code") : t("icon_deployed_code", "deployed_code")}
          bottomLabel={showFolderDisambiguator ? `${folderHintB || t("lo_root_directory", "Root")} / ${cleanB}` : cleanB}
        />
      }
      imageOverlay={
        <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 max-w-[85%] z-30 pointer-events-auto">
          {isLoadOrderGoverned && winnerSide ? (
            <div className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_verified", "verified")}
              </span>
              <span className="text-[var(--success)] truncate max-w-[180px]">
                {`${t("radar_winner_prefix", "Winner")}: ${winnerSide === "A" ? cleanA : cleanB}`}
              </span>
              <HoverTooltip
                title={t("lo_status_loads_later_wins", "Loads Later • Wins Override")}
                subtitle={mechanism.explanation}
              />
            </div>
          ) : (
            <div className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
              <span className={`material-symbols-outlined !text-[12px] ${tColor}`}>
                {severityIcon}
              </span>
              <span className={tier >= 3 || isDupTier ? tColor : ""}>{statusChipLabel}</span>
              <HoverTooltip
                title={statusChipLabel}
                subtitle={mechanism.explanation}
                variant={tier >= 4 ? "danger" : tier === 3 ? "warning" : "default"}
              />
            </div>
          )}
        </div>
      }
      badges={
        summaryBadgeText ? (
          <div className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
            <span className={`material-symbols-outlined !text-[12px] ${tColor}`}>
              {isDupTier ? t("icon_content_copy", "content_copy") : t("icon_layers", "layers")}
            </span>
            <span className="truncate">{summaryBadgeText}</span>
            <HoverTooltip
              title={summaryBadgeText}
              subtitle={mechanism.explanation}
              variant={tier >= 4 ? "danger" : tier === 3 ? "warning" : "default"}
              onlyWhenTruncated={false}
            />
          </div>
        ) : undefined
      }
      footer={
        <div className="flex items-center justify-between w-full gap-2 text-xs text-[var(--subtext)] font-bold">
          <span className="text-[11px] font-semibold text-[var(--subtext)] truncate">
            {isLoadOrderGoverned
              ? t("radar_footer_choose_winner", "Choose Load Winner")
              : isDupTier
                ? t("radar_footer_remove_extra", "Keep One Copy")
                : t("radar_footer_keep_one", "Keep One Active")}
          </span>

          {onClick && (
            <span className="text-[11px] font-bold text-[var(--subtext)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0 ml-auto">
              <span>{t("radar_resolve_short", "Resolve")}</span>
              <span className="material-symbols-outlined !text-[14px] leading-none">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </span>
          )}
        </div>
      }
    />
  );
}

export const ConflictCard = React.memo(ConflictCardInner);
export default ConflictCard;
