import React from 'react';
import { EmptyState, PanelHeaderGroup, SidePanelContext, SidePanelTitleContext } from '../../shared-components/layout';
import { PanelHeaderButton } from '../../shared-components/buttons';
import { HoverTooltip } from '../../shared-components/alerts';
import { VAULT_CHIP_CLASS } from '../../shared-components/constants';
import { normalizeAllCapsForThemeCase, useLexicon } from '../../LexiconContext';

// ==========================================
// HUB OVERVIEW LANDING & SECTION (MINI COMMAND SCREEN GOLD STANDARD)
// ==========================================
export interface HubOverviewQuickAction {
  id?: string;
  icon: string;
  title: React.ReactNode;
  subtitle: React.ReactNode;
  onClick: () => void;
  isAlert?: boolean;
  isActive?: boolean;
  iconColorClass?: string;
}

export function formatOverviewTabMeta(params: {
  issueCount: number;
  fallbackNumber?: string | number;
  hasDanger?: boolean;
  t: (k: string, f?: string) => string;
}): {
  icon: string;
  number: string;
  colorClass?: string;
} {
  const { issueCount, fallbackNumber, hasDanger = false, t } = params;
  if (issueCount > 0) {
    return {
      icon: t("icon_notifications_active", "notifications_active"),
      number: `${issueCount} ${
        issueCount === 1
          ? t("issue_singular", "Issue")
          : t("issues_plural", "Issues")
      }`,
      colorClass: hasDanger ? "text-[var(--danger)]" : "text-[var(--warning)]",
    };
  }
  return {
    icon: t("icon_dashboard", "dashboard"),
    number:
      fallbackNumber !== undefined
        ? String(fallbackNumber)
        : t("status_healthy", "Healthy"),
    colorClass:
      fallbackNumber !== undefined ? undefined : "text-[var(--success)]",
  };
}

function flattenRenderableNodes(node: React.ReactNode): React.ReactNode[] {
  return React.Children.toArray(node).flatMap((child: any) => {
    if (child === null || child === undefined || typeof child === 'boolean') {
      return [];
    }
    if (React.isValidElement(child) && child.type === React.Fragment) {
      return flattenRenderableNodes((child.props as any).children);
    }
    return [child];
  });
}

function OverviewQuickActionButton({
  icon,
  title,
  subtitle,
  onClick,
  iconColorClass = '',
  isActive = false,
  isAlert = false,
}: HubOverviewQuickAction) {
  const resolvedIconColor = isAlert
    ? 'text-[var(--danger)]'
    : iconColorClass
      ? iconColorClass
      : isActive
        ? 'text-[var(--success)]'
        : 'text-[var(--text)] group-hover:text-[var(--accent)]';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full p-5 glass-panel rounded-2xl transition duration-500 text-left group relative min-h-24 h-auto cursor-pointer ${
        isActive ? 'sa-card-selected' : ''
      }`}
    >
      <div className="absolute inset-0 rounded-[inherit] opacity-0 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none overflow-hidden bg-radial-[at_0%_0%] from-white/15 to-transparent" />
      <div className="flex items-center gap-4 h-full relative z-10">
        <div
          className={`w-11 h-11 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-all duration-500 group-hover:scale-105 ${resolvedIconColor}`}
        >
          <span
            className={`material-symbols-outlined !text-[25px] opacity-85 group-hover:opacity-100 transition-all duration-300 ${
              isAlert ? 'animate-pulse' : ''
            }`}
          >
            {icon}
          </span>
        </div>
        <div className="flex flex-col gap-1 flex-1 min-w-0 justify-center">
          <h3
            className={`text-[11px] font-[900] uppercase tracking-widest leading-snug break-words m-0 transition-colors duration-500 ${
              isAlert
                ? 'text-[var(--danger)] group-hover:brightness-125'
                : 'text-[var(--text)] group-hover:brightness-125'
            }`}
          >
            {title}
          </h3>
          <span
            className={`text-[9px] capitalize font-bold opacity-75 group-hover:opacity-100 transition-opacity duration-500 tracking-widest leading-snug break-words flex items-center gap-2 ${
              isAlert ? 'text-[var(--danger)]' : 'text-[var(--subtext)]'
            }`}
          >
            {subtitle}
          </span>
        </div>
      </div>
    </button>
  );
}

export interface HubOverviewLandingProps {
  children: React.ReactNode;
  className?: string;
  needsAttention?: React.ReactNode;
  needsAttentionTitle?: React.ReactNode;
  needsAttentionSubtitle?: React.ReactNode;
  needsAttentionSeverity?: 'warning' | 'danger';
  needsAttentionGridClassName?: string;
  quickActions?: HubOverviewQuickAction[];
  sidebar?: React.ReactNode;
}

export function HubOverviewLanding({
  children,
  className = '',
  needsAttention,
  needsAttentionTitle,
  needsAttentionSubtitle,
  needsAttentionSeverity = 'warning',
  needsAttentionGridClassName,
  quickActions,
  sidebar,
}: HubOverviewLandingProps) {
  const { t } = useLexicon();
  const isInsideSidePanel = React.useContext(SidePanelContext);
  const attentionItems = flattenRenderableNodes(needsAttention);
  const hasQuickRail =
    !isInsideSidePanel &&
    (Boolean(sidebar) || Boolean(quickActions && quickActions.length > 0));

  const mainColumn = (
    <div className="flex-1 flex flex-col gap-10 min-w-0 min-h-0">
      {attentionItems.length > 0 && (
        <HubOverviewSection
          icon={t('icon_notification_important', 'notification_important')}
          iconColorClass={
            needsAttentionSeverity === 'danger'
              ? 'text-[var(--danger)]'
              : 'text-[var(--warning)]'
          }
          title={
            needsAttentionTitle ||
            t('spoke_overview_needs_attention', 'Needs Attention')
          }
          subtitle={needsAttentionSubtitle}
          gridClassName={
            needsAttentionGridClassName ||
            (isInsideSidePanel
              ? 'grid grid-cols-1 md:grid-cols-2 gap-4 w-full'
              : 'sa-card-grid w-full')
          }
        >
          {attentionItems}
        </HubOverviewSection>
      )}
      {children}
    </div>
  );

  if (!hasQuickRail) {
    return (
      <div
        className={`flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500 w-full ${className}`}
      >
        {mainColumn}
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col lg:flex-row gap-8 xl:gap-10 w-full min-h-0 flex-1 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500 sa-has-right-rail ${className}`}
    >
      {mainColumn}
      <div className="w-full lg:w-[380px] xl:w-[400px] shrink-0 flex flex-col gap-8">
        {sidebar ? (
          sidebar
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-start w-full relative z-10 min-w-0 gap-4">
              <div className="glass-panel rounded-xl flex items-stretch w-fit min-w-0 max-w-full overflow-hidden">
                <div className="p-2 pr-3.5 md:p-2.5 md:pr-4 flex items-center gap-3 md:gap-3.5 min-w-0">
                  <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg flex items-center justify-center shrink-0 glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))]">
                    <span className="material-symbols-outlined !text-[17px] md:!text-[19px] text-[var(--accent)]">
                      {t('icon_bolt', 'bolt')}
                    </span>
                  </div>
                  <h2 className="text-sm sm:text-base font-black text-[var(--text)] capitalize tracking-tight leading-snug m-0 whitespace-normal break-words">
                    {t('command_operations', 'Command Operations')}
                  </h2>
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-4">
              {(quickActions || []).map((qa, idx) => (
                <OverviewQuickActionButton
                  key={qa.id || `qa-${idx}`}
                  {...qa}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export interface HubOverviewSectionProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: string;
  iconColorClass?: string;
  badgeCount?: number;
  headerAction?: React.ReactNode;
  onJump?: () => void;
  jumpTooltip?: string;
  isEmpty?: boolean;
  emptyIcon?: string;
  emptyTitle?: string;
  emptySubtitle?: string;
  emptyState?: React.ReactNode;
  gridClassName?: string;
  className?: string;
  children?: React.ReactNode;
}

export function HubOverviewSection({
  title,
  subtitle,
  icon,
  iconColorClass = 'text-[var(--accent)]',
  headerAction,
  onJump,
  jumpTooltip,
  isEmpty = false,
  emptyIcon,
  emptyTitle,
  emptySubtitle,
  emptyState,
  gridClassName,
  className = '',
  children,
}: HubOverviewSectionProps) {
  const { t } = useLexicon();
  const isInsideSidePanel = React.useContext(SidePanelContext);
  const resolvedIcon = icon === undefined ? t('icon_schedule', 'schedule') : icon;
  const resolvedEmptyIcon = emptyIcon ?? t('icon_inventory_2', 'inventory_2');
  const resolvedGridClass =
    gridClassName ||
    (isInsideSidePanel
      ? 'grid grid-cols-1 md:grid-cols-2 gap-4 w-full'
      : 'sa-card-grid w-full');

  const resolvedHeaderAction =
    headerAction ||
    (onJump ? (
      <PanelHeaderGroup>
        <PanelHeaderButton
          icon={t('icon_arrow_forward', 'arrow_forward')}
          tooltip={
            jumpTooltip || (typeof title === 'string' ? title : t('open', 'Open'))
          }
          onClick={onJump}
        />
      </PanelHeaderGroup>
    ) : undefined);

  return (
    <div className={`flex flex-col gap-4 w-full ${className}`}>
      <div className="flex items-center justify-start gap-4 w-full min-w-0">
        <div className="glass-panel rounded-xl flex items-stretch w-fit min-w-0 max-w-full overflow-hidden">
          <div className="p-2 pr-3.5 md:p-2.5 md:pr-4 flex items-center gap-3 md:gap-3.5 min-w-0">
            {resolvedIcon && (
              <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] flex items-center justify-center shrink-0">
                <span
                  className={`material-symbols-outlined !text-[17px] md:!text-[19px] opacity-90 ${iconColorClass}`}
                >
                  {resolvedIcon}
                </span>
              </div>
            )}
            <div className="flex flex-col gap-0.5 items-start justify-center text-left min-w-0 max-w-full">
              <h2
                onClick={onJump}
                className={`text-sm sm:text-base font-black text-[var(--text)] capitalize tracking-tight leading-snug min-w-0 max-w-full m-0 whitespace-normal break-words ${
                  onJump
                    ? 'cursor-pointer hover:text-[var(--accent)] transition-colors'
                    : ''
                }`}
              >
                {title}
              </h2>
              {subtitle && (
                <p className="font-medium tracking-wide text-[10px] opacity-80 m-0 text-[var(--subtext)] leading-snug break-words max-w-full">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          {resolvedHeaderAction && (
            <div className="flex items-stretch self-stretch shrink-0 border-l border-[color-mix(in_srgb,var(--text)_8%,transparent)] divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              {resolvedHeaderAction}
            </div>
          )}
        </div>
      </div>
      {isEmpty ? (
        emptyState ? (
          <>{emptyState}</>
        ) : (
          <EmptyState
            icon={resolvedEmptyIcon}
            title={emptyTitle}
            subtitle={emptySubtitle}
            className="py-8"
          />
        )
      ) : (
        <div className={resolvedGridClass}>{children}</div>
      )}
    </div>
  );
}

export interface HubListGridProps {
  isEmpty?: boolean;
  emptyIcon?: string;
  emptyTitle?: string;
  emptySubtitle?: string;
  gridClassName?: string;
  className?: string;
  children?: React.ReactNode;
}

export function HubListGrid({
  isEmpty = false,
  emptyIcon,
  emptyTitle,
  emptySubtitle,
  gridClassName = "sa-card-grid",
  className = "",
  children
}: HubListGridProps) {
  const { t } = useLexicon();
  const resolvedEmptyIcon = emptyIcon ?? t("icon_inventory_2", "inventory_2");
  return (
    <div className={`flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500 ${className}`}>
      {isEmpty ? (
        <EmptyState icon={resolvedEmptyIcon} title={emptyTitle} subtitle={emptySubtitle} className="py-8" />
      ) : (
        <div className={gridClassName}>
          {children}
        </div>
      )}
    </div>
  );
}

// ==========================================
// SIDEPANEL GOLD STANDARD PRIMITIVES
// (Modeled after Login, Malware, Metadata & Defcon)
// ==========================================
export interface SidePanelHeroCardBadge {
  icon?: string;
  label: React.ReactNode;
  colorClass?: string;
}

export interface SidePanelHeroCardProps {
  icon: string;
  overline?: React.ReactNode;
  label?: React.ReactNode;
  title?: React.ReactNode;
  description?: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  badgeIcon?: string;
  badges?: SidePanelHeroCardBadge[];
  variant?: "accent" | "danger" | "warning" | "success" | "default";
  children?: React.ReactNode;
  className?: string;
}

export function SidePanelHeroCard({
  icon,
  overline,
  label,
  title,
  description,
  subtitle,
  badge,
  badgeIcon,
  badges,
  variant = "accent",
  children,
  className = "",
}: SidePanelHeroCardProps) {
  const parentPanelTitle = React.useContext(SidePanelTitleContext);
  const rawOverline = overline ?? label;
  const resolvedOverline = typeof rawOverline === "string" ? normalizeAllCapsForThemeCase(rawOverline) : rawOverline;
  const rawDescription = description ?? subtitle;
  const resolvedDescription = typeof rawDescription === "string" ? normalizeAllCapsForThemeCase(rawDescription) : rawDescription;
  const resolvedTitle = typeof title === "string" ? normalizeAllCapsForThemeCase(title) : title;
  const normalizedOwnTitle =
    typeof title === "string"
      ? title.trim().toLowerCase().replace(/\s+/g, " ")
      : "";
  const isDuplicatePanelTitle = Boolean(
    parentPanelTitle &&
      normalizedOwnTitle &&
      (normalizedOwnTitle === parentPanelTitle ||
        normalizedOwnTitle.replace(/[—–-]/g, " ").replace(/\s+/g, " ") ===
          parentPanelTitle.replace(/[—–-]/g, " ").replace(/\s+/g, " "))
  );
  const resolvedBadge = typeof badge === "string" ? normalizeAllCapsForThemeCase(badge) : badge;
  const colorVar =
    variant === "danger"
      ? "--danger"
      : variant === "warning"
        ? "--warning"
        : variant === "success"
          ? "--success"
          : "--accent";

  const hasBadges = Boolean(resolvedBadge || (badges && badges.length > 0));

  const renderBadgeItems = () => (
    <>
      {resolvedBadge && (
        <span className={`${VAULT_CHIP_CLASS} max-w-[220px]`}>
          <span
            className="material-symbols-outlined !text-[12px] shrink-0"
            style={{ color: `var(${colorVar})` }}
          >
            {badgeIcon || icon}
          </span>
          <span className="truncate">{resolvedBadge}</span>
        </span>
      )}
      {badges?.map((b, idx) => {
        const badgeIconColorVar =
          b.colorClass?.includes("--danger") || b.colorClass?.includes("red")
            ? "--danger"
            : b.colorClass?.includes("--warning") ||
                b.colorClass?.includes("amber") ||
                b.colorClass?.includes("yellow") ||
                b.colorClass?.includes("orange")
              ? "--warning"
              : b.colorClass?.includes("--success") ||
                  b.colorClass?.includes("emerald") ||
                  b.colorClass?.includes("green")
                ? "--success"
                : colorVar;
        const resolvedBadgeLabel =
          typeof b.label === "string"
            ? normalizeAllCapsForThemeCase(b.label)
            : b.label;
        return (
          <span
            key={idx}
            className="px-2.5 py-1 rounded-lg bg-transparent glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] inline-flex items-center gap-1.5 shrink-0 max-md:shrink min-w-0 max-w-full"
          >
            <span
              className="material-symbols-outlined !text-[12px] shrink-0"
              style={{ color: `var(${badgeIconColorVar})` }}
            >
              {b.icon || icon}
            </span>
            <span className="truncate">{resolvedBadgeLabel}</span>
          </span>
        );
      })}
    </>
  );

  const badgeCount = (resolvedBadge ? 1 : 0) + (badges?.length || 0);
  const inlineSingleBadge = badgeCount === 1;

  return (
    <div
      className={`glass-panel rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col shrink-0 min-w-0 ${className}`}
    >
      {(!isDuplicatePanelTitle || resolvedDescription || resolvedOverline || hasBadges) && (
        <div
          className={`px-3.5 sm:px-4 py-3 sm:py-3.5 flex flex-col gap-2.5 min-w-0 ${
            children
              ? "border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
              : ""
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
            <div className="flex items-start gap-2.5 sm:gap-3 min-w-[180px] flex-1">
              <div
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 mt-0.5"
                style={{
                  color: `var(${colorVar})`,
                }}
              >
                <span className="material-symbols-outlined !text-[17px] sm:!text-[18px]">
                  {icon}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                {resolvedOverline && !isDuplicatePanelTitle && (
                  <span
                    className="text-[10px] font-black uppercase tracking-wider leading-snug break-words"
                    style={{ color: `var(${colorVar})` }}
                  >
                    {resolvedOverline}
                  </span>
                )}
                {isDuplicatePanelTitle ? (
                  resolvedOverline ? (
                    <h3 className="text-xs sm:text-sm font-black tracking-tight text-[var(--text)] m-0 leading-snug break-words">
                      {resolvedOverline}
                    </h3>
                  ) : null
                ) : (
                  resolvedTitle && (
                    <h3 className="text-xs sm:text-sm font-black tracking-tight text-[var(--text)] m-0 leading-snug break-words">
                      {resolvedTitle}
                    </h3>
                  )
                )}
                {resolvedDescription && (
                  <p className="text-[11px] sm:text-xs font-medium text-[var(--subtext)] leading-relaxed m-0 break-words">
                    {resolvedDescription}
                  </p>
                )}
              </div>
            </div>
            {inlineSingleBadge && (
              <div className="shrink-0 ml-auto pt-0.5">{renderBadgeItems()}</div>
            )}
          </div>

          {hasBadges && !inlineSingleBadge && (
            <div className="flex items-center gap-1.5 flex-wrap min-w-0 max-w-full">
              {renderBadgeItems()}
            </div>
          )}
        </div>
      )}

      {children && (
        <div className="p-3 sm:p-3.5 flex flex-col gap-2.5 min-w-0">
          {children}
        </div>
      )}
    </div>
  );
}

export interface PillarInfoCardProps {
  icon?: string;
  iconColorClass?: string;
  title?: React.ReactNode;
  headerAction?: React.ReactNode;
  subtitle?: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footerLeft?: React.ReactNode;
  badgeLabel?: React.ReactNode;
  badgeIcon?: string;
  badgeColorClass?: string;
  className?: string;
}

/**
 * Canonical Sanctuary Pillar-style info card:
 * - Header: `[Icon Box] + Title` (never collides with status chips)
 * - Body: optional muted subtitle, crisp prose description, and/or custom children
 * - Footer: muted left meta label + right-pinned neutral-glass `VAULT_CHIP_CLASS` badge
 */
export function PillarInfoCard({
  icon,
  iconColorClass = "text-[var(--accent)]",
  title,
  headerAction,
  subtitle,
  description,
  children,
  footerLeft,
  badgeLabel,
  badgeIcon,
  badgeColorClass,
  className = "",
}: PillarInfoCardProps) {
  const hasFooter = Boolean(footerLeft || badgeLabel);
  const resolvedBadgeIconColor = badgeColorClass || iconColorClass;

  return (
    <div
      className={`glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 h-full min-w-0 overflow-hidden ${className}`}
    >
      {(icon || title || headerAction) && (
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {icon && (
              <div className="w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0">
                <span
                  className={`material-symbols-outlined !text-[16px] ${iconColorClass}`}
                >
                  {icon}
                </span>
              </div>
            )}
            {title && (
              <h4 className="text-sm font-black text-[var(--text)] m-0 leading-snug min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                {title}
              </h4>
            )}
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}

      {subtitle && (
        <p className="text-[11.5px] font-medium text-[var(--subtext)] opacity-80 m-0 leading-relaxed break-words [overflow-wrap:anywhere]">
          {subtitle}
        </p>
      )}

      {description && (
        <p className="text-xs font-normal text-[var(--text)] opacity-90 m-0 leading-relaxed break-words [overflow-wrap:anywhere]">
          {description}
        </p>
      )}

      {children}

      {hasFooter && (
        <div className="flex items-center justify-between gap-2 pt-2.5 mt-auto border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] min-w-0">
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate min-w-0">
            {footerLeft || ""}
          </span>
          {badgeLabel && (
            <span className={`${VAULT_CHIP_CLASS} shrink-0 max-w-[65%]`}>
              {badgeIcon && (
                <span
                  className={`material-symbols-outlined !text-[12px] shrink-0 ${resolvedBadgeIconColor}`}
                >
                  {badgeIcon}
                </span>
              )}
              <span className="text-[var(--text)] truncate">{badgeLabel}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export interface SidePanelTitleInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onChange?: (value: string) => void;
  label?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: string;
  wrapperClassName?: string;
}

export function SidePanelTitleInput({
  value,
  onChange,
  label,
  subtitle,
  icon,
  placeholder,
  readOnly = false,
  wrapperClassName = "",
  className = "",
  ...rest
}: SidePanelTitleInputProps) {
  const headerLabel = label || subtitle || placeholder;
  const secondaryMeta = label && subtitle ? subtitle : undefined;

  return (
    <div
      className={`glass-panel rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col shrink-0 ${wrapperClassName}`}
    >
      {headerLabel && (
        <div className="px-4 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined !text-[15px]">
                {icon || (readOnly || !onChange ? "label" : "edit_note")}
              </span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] truncate">
              {headerLabel}
            </span>
          </div>
          {secondaryMeta && (
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate shrink-0">
              {secondaryMeta}
            </span>
          )}
        </div>
      )}
      <div className="p-3.5 flex flex-col gap-1.5">
        <input
          {...rest}
          value={value}
          readOnly={readOnly || !onChange}
          onChange={(e) => onChange?.(e.target.value)}
          placeholder={placeholder}
          className={`w-full glass-surface rounded-xl px-4 py-3 text-sm md:text-base font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)] transition-all placeholder:opacity-40 ${className}`}
        />
      </div>
    </div>
  );
}

export interface SidePanelPillToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  icon?: string;
  variant?: "accent" | "warning" | "success" | "danger";
  activeColor?: string;
  disabled?: boolean;
  className?: string;
}

export function SidePanelPillToggle({
  checked,
  onChange,
  label,
  description,
  icon,
  variant = "accent",
  activeColor,
  disabled = false,
  className = ""
}: SidePanelPillToggleProps) {
  const colorVar =
    activeColor?.includes("--warning") || variant === "warning" ? "--warning" :
    activeColor?.includes("--success") || variant === "success" ? "--success" :
    activeColor?.includes("--danger") || variant === "danger" ? "--danger" :
    "--accent";

  return (
    <label
      className={`w-full glass-surface sa-glass-pill-hover rounded-xl px-3 sm:px-4 ${description ? "py-3 flex-col gap-2" : "h-12 items-center justify-between"} flex cursor-pointer transition-all border group ${
        checked
          ? colorVar === "--accent"
            ? "sa-glass-pill-active"
            : `!border-[color-mix(in_srgb,var(${colorVar})_45%,transparent)]`
          : "border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
      } ${disabled ? "opacity-50 pointer-events-none" : ""} ${className}`}
    >
      <div className="flex items-center justify-between gap-2.5 w-full min-w-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          {icon && (
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 transition-colors ${
                checked
                  ? `text-[var(${colorVar})]`
                  : "text-[var(--subtext)] group-hover:text-[var(--text)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[15px] sm:!text-[16px]">{icon}</span>
            </div>
          )}
          <span
            className={`text-xs font-bold tracking-wide transition-colors ${description ? "leading-snug whitespace-normal break-words" : "truncate"} ${
              checked
                ? "text-[var(--text)]"
                : "text-[var(--subtext)] group-hover:text-[var(--text)]"
            }`}
          >
            {label}
          </span>
        </div>
        <div
          className={`sa-glass-toggle shrink-0 ${checked ? "is-on" : ""}`}
          style={{ "--toggle-accent": `var(${colorVar})` } as React.CSSProperties}
        >
          <div className="sa-glass-toggle-thumb" />
        </div>
      </div>
      {description && (
        <span className="text-[11px] font-medium text-[var(--subtext)] opacity-85 leading-relaxed whitespace-normal break-words w-full">
          {description}
        </span>
      )}
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => !disabled && onChange(e.target.checked)}
        className="hidden"
      />
    </label>
  );
}

// ==========================================
// SIDEPANEL ACCORDION (CANONICAL COLLAPSIBLE SECTION OS-WIDE)
// ==========================================
export interface SidePanelAccordionProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  indexLabel?: React.ReactNode;
  icon?: string;
  iconColorClass?: string;
  statusMeta?: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  containerRef?: React.Ref<HTMLDivElement>;
}

export function SidePanelAccordion({
  title,
  subtitle,
  indexLabel,
  icon,
  iconColorClass,
  statusMeta,
  isOpen,
  onToggle,
  children,
  className = "",
  bodyClassName = "flex flex-col gap-3.5",
  containerRef,
}: SidePanelAccordionProps) {
  const { t } = useLexicon();
  return (
    <div
      ref={containerRef}
      className={`glass-panel ![background-image:none] rounded-2xl overflow-hidden border transition-all flex flex-col shrink-0 min-w-0 ${
        isOpen
          ? "border-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
      } ${className}`}
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-3.5 sm:px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_3%,transparent)] transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {icon && (
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 transition-colors ${
                iconColorClass
                  ? iconColorClass
                  : isOpen
                    ? "text-[var(--accent)]"
                    : "text-[var(--subtext)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[15px] sm:!text-[16px]">
                {icon}
              </span>
            </div>
          )}
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            <span className="text-[11px] sm:text-xs font-black tracking-wide text-[var(--text)] leading-snug break-words">
              {indexLabel && (
                <span className="font-mono text-[var(--accent)] mr-1.5 opacity-90">
                  {indexLabel}
                </span>
              )}
              {title}
            </span>
            {subtitle && (
              <span className="text-[11px] font-medium text-[var(--subtext)] opacity-85 leading-snug break-words">
                {subtitle}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {statusMeta}
          <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] shrink-0">
            {isOpen
              ? t("icon_expand_less", "expand_less")
              : t("icon_expand_more", "expand_more")}
          </span>
        </div>
      </button>
      {isOpen && children && (
        <div
          className={`p-3.5 sm:p-4 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] ${bodyClassName}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

// ==========================================
// UNIVERSAL GROUP (STRUCTURED SIDEPANEL CARD)
// ==========================================
export interface UniversalGroupProps {
  title?: string | React.ReactNode;
  label?: string | React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: string;
  count?: React.ReactNode;
  headerColorClass?: string;
  headerAction?: React.ReactNode;
  headerActions?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  innerClassName?: string;
  variant?: string;
  collapsible?: boolean;
  delayClass?: string;
}

export function UniversalGroup({
  title,
  label,
  subtitle,
  icon,
  count,
  headerColorClass = "text-[var(--text)]",
  headerAction,
  headerActions,
  actions,
  children,
  className = "",
  innerClassName = "flex flex-col gap-3.5",
  delayClass = ""
}: UniversalGroupProps) {
  const heading = title || label;
  const resolvedHeaderAction = headerAction || headerActions || actions;
  return (
    <div
      className={`glass-panel ![background-image:none] rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col shrink-0 relative ${delayClass} ${className}`}
    >
      {heading && (
        <div className="px-3 sm:px-4 min-h-[48px] sm:min-h-[52px] border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-wrap items-center justify-between gap-x-2.5 sm:gap-x-3 gap-y-2 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {icon && (
              <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined !text-[15px]">
                  {icon}
                </span>
              </div>
            )}
            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h4
                  className={`text-[11px] font-black uppercase tracking-wide sm:tracking-wider leading-snug m-0 min-w-0 ${
                    typeof heading === "string"
                      ? "break-words"
                      : "flex flex-wrap items-center gap-1.5"
                  } ${headerColorClass}`}
                >
                  {heading}
                </h4>
                {count !== undefined && count !== null && (
                  <span className="px-2 py-0.5 rounded-lg bg-transparent glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black tabular-nums text-[var(--subtext)] shrink-0">
                    {count}
                  </span>
                )}
              </div>
              {subtitle && (
                <span className="text-[11px] font-medium text-[var(--subtext)] opacity-85 leading-snug break-words">
                  {subtitle}
                </span>
              )}
            </div>
          </div>
          {resolvedHeaderAction && (
            <div className="max-sm:w-full flex flex-wrap items-center justify-start sm:justify-end self-stretch shrink-0 max-w-full [&:has(.sa-panel-header-group)]:!w-auto [&:has(.sa-panel-header-group)]:ml-auto [&:has(.sa-panel-header-group)]:-mr-3.5 sm:[&:has(.sa-panel-header-group)]:-mr-4 [&:has(.sa-panel-header-group)>*]:self-stretch [&_.sa-panel-header-group]:self-stretch [&_.sa-panel-header-group]:min-h-[51px] [&_.sa-panel-header-group]:border-l [&_.sa-panel-header-group]:border-[color-mix(in_srgb,var(--text)_8%,transparent)] [&_.sa-panel-header-group:last-child>*:last-child>button]:rounded-tr-[max(0px,calc(var(--radius,1.25rem)-1px))]">
              {resolvedHeaderAction}
            </div>
          )}
        </div>
      )}
      <div className={`p-3 sm:p-4 ${innerClassName}`}>{children}</div>
    </div>
  );
}

// ==========================================
// UNIVERSAL SEARCH
// ==========================================
export interface UniversalSearchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  wrapperClassName?: string;
  inputClassName?: string;
}

export function UniversalSearch({
  value,
  onChange,
  placeholder = "SEARCH...",
  wrapperClassName = "",
  inputClassName = "",
  ...rest
}: UniversalSearchProps) {
  const { t } = useLexicon();
  return (
    <div className={`relative shrink-0 ${wrapperClassName}`}>
      <input
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full h-11 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] rounded-xl px-4 pl-10 text-xs font-bold text-[var(--text)] focus:border-[var(--accent)] transition-all placeholder:text-[var(--subtext)] placeholder:opacity-50 focus:outline-none ${inputClassName}`}
      />
      <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--subtext)] opacity-60 !text-[18px] pointer-events-none">
        {t("icon_search", "search")}
      </span>
      {value.trim() !== "" && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--subtext)] opacity-60 hover:opacity-100 hover:text-[var(--danger)] transition-all"
        >
          <span className="material-symbols-outlined !text-[16px]">{t("icon_close", "close")}</span>
        </button>
      )}
    </div>
  );
}

// ==========================================
// UNIVERSAL INPUT
// ==========================================
export interface UniversalInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  wrapperClassName?: string;
}

export function UniversalInput({
  value,
  onChange,
  label,
  wrapperClassName = "",
  className = "",
  ...rest
}: UniversalInputProps) {
  return (
    <div className={`flex flex-col justify-end gap-1.5 ${wrapperClassName}`}>
      {label && (
        <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1 leading-tight">
          {label}
        </label>
      )}
      <input
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs sm:text-sm font-bold border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)] transition-all ${className}`}
      />
    </div>
  );
}

// ==========================================
// UNIVERSAL TEXTAREA
// ==========================================
export interface UniversalTextAreaProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  wrapperClassName?: string;
}

export function UniversalTextArea({
  value,
  onChange,
  label,
  wrapperClassName = "",
  className = "",
  ...rest
}: UniversalTextAreaProps) {
  return (
    <div className={`flex flex-col gap-1.5 ${wrapperClassName}`}>
      {label && (
        <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1 leading-tight">
          {label}
        </label>
      )}
      <textarea
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full glass-surface rounded-xl px-4 py-3.5 text-[var(--text)] text-xs sm:text-sm font-bold leading-relaxed border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)] transition-all resize-y overflow-y-auto min-h-[150px] sm:min-h-[170px] custom-scrollbar ${className}`}
      />
    </div>
  );
}

// ==========================================
// UNIVERSAL TOGGLE
// ==========================================
export interface UniversalToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  icon?: string;
  variant?: "accent" | "warning" | "success" | "danger";
  layout?: "horizontal" | "vertical" | "horizontal-reverse" | "pill";
  className?: string;
}

export function UniversalToggle({
  checked,
  onChange,
  label,
  icon,
  variant = "accent",
  layout = "pill",
  className = ""
}: UniversalToggleProps) {
  if (label && layout === "pill") {
    return (
      <SidePanelPillToggle
        checked={checked}
        onChange={onChange}
        label={label}
        icon={icon}
        variant={variant}
        className={className}
      />
    );
  }

  const colorVar =
    variant === "warning"
      ? "--warning"
      : variant === "success"
        ? "--success"
        : variant === "danger"
          ? "--danger"
          : "--accent";

  const toggleNode = (
    <label className="relative inline-flex items-center cursor-pointer shrink-0">
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <div
        className={`sa-glass-toggle ${checked ? "is-on" : ""}`}
        style={{ "--toggle-accent": `var(${colorVar})` } as React.CSSProperties}
      >
        <div className="sa-glass-toggle-thumb" />
      </div>
    </label>
  );

  if (!label) return toggleNode;

  if (layout === "horizontal-reverse") {
    return (
      <div className={`flex items-center justify-between gap-4 w-full ${className}`}>
        <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80">{label}</span>
        {toggleNode}
      </div>
    );
  }

  if (layout === "horizontal") {
    return (
      <div className={`flex items-center gap-4 ${className}`}>
        {toggleNode}
        <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80">{label}</span>
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <span className="text-[9px] font-black capitalize tracking-widest text-[var(--subtext)] opacity-60 ml-2">{label}</span>
      {toggleNode}
    </div>
  );
}

// ==========================================
// STAT BOX (TELEMETRY / INFO CARD)
// ==========================================
export interface StatBoxProps {
  label: string;
  value: React.ReactNode;
  icon?: string;
  iconColorClass?: string;
  colorClass?: string;
  tooltipTitle?: string;
  tooltipSubtitle?: string;
  tooltipVariant?: string;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  className?: string;
}

export function StatBox({
  label,
  value,
  icon = "analytics",
  iconColorClass,
  colorClass,
  tooltipTitle,
  tooltipSubtitle,
  tooltipVariant = "default",
  onClick,
  className = "",
}: StatBoxProps) {
  const isInsideSidePanel = React.useContext(SidePanelContext);
  const resolvedIconColorClass = iconColorClass || colorClass || "text-[var(--accent)]";
  const extractNodeText = (node: React.ReactNode): string => {
    if (node === null || node === undefined || typeof node === "boolean") {
      return "";
    }
    if (typeof node === "string" || typeof node === "number") {
      return String(node);
    }
    if (Array.isArray(node)) {
      return node.map(extractNodeText).join("");
    }
    if (React.isValidElement(node)) {
      return extractNodeText((node.props as any)?.children);
    }
    return "";
  };
  const rawText = extractNodeText(value).trim();
  const hasSpaces = /\s/.test(rawText);
  const valueSizeClass =
    rawText.length > 22
      ? "text-xs sm:text-[13px]"
      : rawText.length > 14
        ? "text-xs sm:text-sm md:text-[14px]"
        : rawText.length > 9
          ? "text-xs sm:text-sm md:text-[15px]"
          : "text-sm sm:text-base md:text-lg";

  return (
    <div
      onClick={onClick}
      style={{
        "--glass-outer-shadow": "0 0 #0000",
        "--glass-nested-shadow": "0 0 #0000",
        boxShadow: "var(--glass-inset-highlight, inset 0 1px 0 0 rgba(255, 255, 255, 0.12))",
      } as React.CSSProperties}
      className={`glass-panel shadow-none rounded-xl sm:rounded-2xl ${isInsideSidePanel ? "py-2 px-2.5 sm:py-2.5 sm:px-3" : "py-2.5 px-3 sm:py-3 sm:px-3.5"} hover:border-[rgba(var(--text-rgb),0.28)] flex items-center gap-2.5 relative overflow-hidden transition-all duration-300 group ${
        onClick ? "cursor-pointer active:scale-[0.99]" : "cursor-default"
      } ${className}`}
    >
      <div className={`${isInsideSidePanel ? "w-7 h-7 sm:w-8 sm:h-8 rounded-lg" : "w-8 h-8 sm:w-9 sm:h-9 rounded-xl"} glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 relative z-10 ${resolvedIconColorClass}`}>
        <span className={`material-symbols-outlined ${isInsideSidePanel ? "!text-[16px]" : "!text-[17px] sm:!text-[18px]"}`}>{icon}</span>
      </div>

      <div className="flex flex-col min-w-0 flex-1 relative z-10">
        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-80 mb-0.5 leading-tight whitespace-normal break-words line-clamp-2">
          {normalizeAllCapsForThemeCase(label)}
        </span>
        <div className={`${valueSizeClass} font-black tracking-tight leading-snug text-[var(--text)] ${hasSpaces ? "break-words line-clamp-2" : "truncate"}`}>
          {typeof value === "string" ? normalizeAllCapsForThemeCase(value) : value}
        </div>
      </div>

      {tooltipSubtitle && (
        <HoverTooltip
          title={tooltipTitle || label}
          subtitle={tooltipSubtitle}
          icon={icon}
          variant={tooltipVariant}
        />
      )}
    </div>
  );
}

// ==========================================
// GLASS CHECKBOX (THEMED ACCESSIBLE CHECKBOX)
// ==========================================
export interface GlassCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  variant?: "accent" | "warning" | "success" | "danger";
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function GlassCheckbox({
  checked,
  onChange,
  variant = "accent",
  size = "md",
  disabled = false,
  className = "",
  ariaLabel,
}: GlassCheckboxProps) {
  const { t } = useLexicon();
  const colorVar =
    variant === "warning"
      ? "--warning"
      : variant === "success"
        ? "--success"
        : variant === "danger"
          ? "--danger"
          : "--accent";

  const sizeClass = size === "sm" ? "w-[18px] h-[18px] rounded-[6px]" : "w-5 h-5 rounded-md";
  const iconSizeClass = size === "sm" ? "!text-[13px]" : "!text-[14px]";

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 ${sizeClass} ${
        disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer"
      } ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => {
          if (!disabled) {
            onChange(e.target.checked);
          }
        }}
        className="peer absolute inset-0 w-full h-full opacity-0 m-0 cursor-pointer disabled:cursor-not-allowed z-10"
      />
      <span
        aria-hidden="true"
        style={
          checked
            ? ({
                borderColor: `color-mix(in srgb, var(--text) 28%, transparent)`,
                backgroundColor: `color-mix(in srgb, var(--text) 6%, transparent)`,
                color: `var(${colorVar})`,
              } as React.CSSProperties)
            : undefined
        }
        className={`w-full h-full ${sizeClass} glass-surface border transition-all duration-200 flex items-center justify-center pointer-events-none peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/60 ${
          checked
            ? ""
            : "border-[color-mix(in_srgb,var(--text)_20%,transparent)] bg-[color-mix(in_srgb,var(--text)_3%,transparent)] peer-hover:border-[color-mix(in_srgb,var(--text)_34%,transparent)]"
        }`}
      >
        {checked && (
          <span className={`material-symbols-outlined ${iconSizeClass} font-black leading-none`}>
            {t("icon_check", "check")}
          </span>
        )}
      </span>
    </span>
  );
}



