import React from "react";
import { useLexicon } from "../../LexiconContext";
import { HoverTooltip, VAULT_CHIP_CLASS } from "../../shared";
import { UniversalCard } from "../universal/UniversalCard";

export function LiquidGlassReadinessBar({
  readyCount,
  updateCount,
  blockingCount,
  totalCount,
  heightClass = "h-2.5",
}: {
  readyCount: number;
  updateCount: number;
  blockingCount: number;
  totalCount: number;
  heightClass?: string;
}) {
  return (
    <div
      className={`w-full ${heightClass} rounded-full p-[1.5px] sa-liquid-progress-track overflow-hidden flex items-center gap-[2px]`}
    >
      {totalCount > 0 ? (
        <>
          {readyCount > 0 && (
            <div
              className="h-full min-w-[6px] sa-liquid-progress-segment"
              style={
                {
                  width: `${(readyCount / totalCount) * 100}%`,
                  "--seg-color": "var(--success)",
                } as React.CSSProperties
              }
            />
          )}
          {updateCount > 0 && (
            <div
              className="h-full min-w-[6px] sa-liquid-progress-segment"
              style={
                {
                  width: `${(updateCount / totalCount) * 100}%`,
                  "--seg-color": "var(--warning)",
                } as React.CSSProperties
              }
            />
          )}
          {blockingCount > 0 && (
            <div
              className="h-full min-w-[6px] sa-liquid-progress-segment"
              style={
                {
                  width: `${(blockingCount / totalCount) * 100}%`,
                  "--seg-color": "var(--danger)",
                } as React.CSSProperties
              }
            />
          )}
        </>
      ) : (
        <div
          className="h-full w-full sa-liquid-progress-segment opacity-40"
          style={{ "--seg-color": "var(--success)" } as React.CSSProperties}
        />
      )}
    </div>
  );
}

export interface LiquidGlassAlertCardProps {
  icon: string;
  accentVar?: string;
  iconColorClass?: string;
  badgeIcon?: string;
  badgeLabel: string;
  overline: string;
  title: string;
  description: string;
  isAlertCard?: boolean;
  spinIcon?: boolean;
  actionLabel?: string;
  actionIcon?: string;
  actionVariant?: "glass" | "accent" | "warning" | "danger" | "success";
  onAction?: () => void;
  ignoreLabel?: string;
  ignoreIcon?: string;
  onIgnore?: () => void;
  secondaryActionIcon?: string;
  secondaryActionLabel?: string;
  secondaryActionTooltip?: string;
  onSecondaryAction?: () => void;
  tintedBorder?: boolean;
  stackActions?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
  footer?: React.ReactNode;
}

export function LiquidGlassAlertCard({
  icon,
  accentVar = "var(--warning)",
  iconColorClass = "text-[var(--warning)]",
  badgeIcon,
  badgeLabel,
  overline,
  title,
  description,
  spinIcon = false,
  actionLabel,
  actionIcon,
  actionVariant = "glass",
  onAction,
  ignoreLabel,
  ignoreIcon,
  onIgnore,
  secondaryActionIcon,
  secondaryActionLabel,
  secondaryActionTooltip,
  onSecondaryAction,
  tintedBorder = true,
  onClick,
  children,
  footer,
}: LiquidGlassAlertCardProps) {
  const { t } = useLexicon();

  const resolvedTone: "danger" | "warning" | "success" | "accent" =
    actionVariant !== "glass"
      ? actionVariant
      : accentVar.includes("--danger")
        ? "danger"
        : accentVar.includes("--warning")
          ? "warning"
          : accentVar.includes("--success")
            ? "success"
            : "accent";

  const hoverTextToneClass =
    resolvedTone === "danger"
      ? "group-hover/card:text-[var(--danger)]"
      : resolvedTone === "warning"
        ? "group-hover/card:text-[var(--warning)]"
        : resolvedTone === "success"
          ? "group-hover/card:text-[var(--success)]"
          : "group-hover/card:text-[var(--accent)]";

  const primaryHandler = onClick || onAction;
  const hasTopRightActions = Boolean(
    onIgnore || (secondaryActionIcon && onSecondaryAction && !secondaryActionLabel)
  );

  const topRightActions = hasTopRightActions ? (
    <div className="flex items-center gap-1.5">
      {secondaryActionIcon && onSecondaryAction && !secondaryActionLabel && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSecondaryAction();
          }}
          className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all relative cursor-pointer"
        >
          <span className="material-symbols-outlined !text-[15px]">
            {secondaryActionIcon}
          </span>
          {secondaryActionTooltip && (
            <HoverTooltip title={secondaryActionTooltip} />
          )}
        </button>
      )}
      {onIgnore && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onIgnore();
          }}
          className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center transition-all relative cursor-pointer"
        >
          <span className="material-symbols-outlined !text-[15px]">
            {ignoreIcon || t("icon_visibility_off", "visibility_off")}
          </span>
          <HoverTooltip title={ignoreLabel || t("btn_ignore", "Ignore")} />
        </button>
      )}
    </div>
  ) : undefined;

  const resolvedFooter = footer ? (
    footer
  ) : (
    <div className="flex items-center justify-between gap-2 w-full">
      {secondaryActionLabel && onSecondaryAction ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSecondaryAction();
          }}
          className="text-[10px] font-black capitalize tracking-widest text-[var(--subtext)] hover:text-[var(--text)] transition-colors flex items-center gap-1.5 truncate bg-transparent border-0 p-0 cursor-pointer"
        >
          {secondaryActionIcon && (
            <span className="material-symbols-outlined !text-[13px] opacity-80">
              {secondaryActionIcon}
            </span>
          )}
          <span className="truncate">{secondaryActionLabel}</span>
        </button>
      ) : (
        <span className="text-[10px] font-black capitalize tracking-widest opacity-65 text-[var(--subtext)] truncate">
          {overline}
        </span>
      )}

      {actionLabel && (onAction || onClick) ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            (onAction || onClick)?.();
          }}
          className={`text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-85 group-hover/card:opacity-100 ${hoverTextToneClass} transition-colors flex items-center gap-1 shrink-0 bg-transparent border-0 p-0 cursor-pointer`}
        >
          <span>{actionLabel}</span>
          <span className="material-symbols-outlined !text-[14px]">
            {actionIcon || t("icon_arrow_forward", "arrow_forward")}
          </span>
        </button>
      ) : (
        <span
          className={`text-[10px] font-black capitalize tracking-widest ${iconColorClass} flex items-center gap-1 shrink-0`}
        >
          <span className="material-symbols-outlined !text-[13px]">
            {badgeIcon || icon}
          </span>
          <span>{badgeLabel}</span>
        </span>
      )}
    </div>
  );

  return (
    <UniversalCard
      layout="vertical"
      icon={icon}
      statusColor={resolvedTone}
      bannerTopLabel={overline}
      bannerBottomLabel={badgeLabel}
      title={title}
      subtitle={overline}
      onClick={primaryHandler}
      actions={topRightActions}
      className={`h-full ${spinIcon ? "[&_.sa-card-banner_.material-symbols-outlined]:animate-spin" : ""}`}
      style={
        tintedBorder
          ? {
              borderColor: `color-mix(in srgb, ${accentVar} 24%, rgba(255,255,255,0.14))`,
            }
          : undefined
      }
      imageOverlay={
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[calc(100%-5.5rem)] z-30 pointer-events-none">
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] shrink-0 ${iconColorClass}`}
            >
              {badgeIcon || icon}
            </span>
            <span className="truncate">{badgeLabel}</span>
          </span>
        </div>
      }
      footer={resolvedFooter}
    >
      <div className="flex flex-col gap-3 w-full">
        <p className="text-xs font-medium text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-3 m-0">
          {description}
        </p>
        {children}
      </div>
    </UniversalCard>
  );
}
