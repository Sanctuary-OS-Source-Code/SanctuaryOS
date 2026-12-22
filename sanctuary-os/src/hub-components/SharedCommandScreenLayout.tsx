import React from 'react';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import { extractPostImage, stripMarkdown } from '../shared-components/stringUtils';
import { DashboardStatTile, SidePanelContext, EmptyState, PanelHeaderGroup } from '../shared-components/layout';
import { PanelHeaderButton } from '../shared-components/buttons';
import { UniversalCard } from '../components/universal/UniversalCard';
import { extractDispatchMetadata, formatDispatchCategory } from '../components/universal/DispatchPollAndMeta';
import { formatSanctuaryDate } from '../utils/dateUtils';
import { formatCleanInfractionCardTitle } from '../side-panels/SpokeInfractionDossierSidePanel';

export { DashboardStatTile };

export function StatTileCarousel({ children, innerClassName = "px-1" }: any) {
    const { t } = useLexicon();
    const isInsideSidePanel = React.useContext(SidePanelContext);
    const scrollRef = React.useRef<HTMLDivElement>(null);
    const [canScrollRight, setCanScrollRight] = React.useState(false);
    const [canScrollLeft, setCanScrollLeft] = React.useState(false);

    const activeIndex = React.useMemo(() => {
        const arr = React.Children.toArray(children);
        return arr.findIndex((child: any) => Boolean(child?.props?.isActive));
    }, [children]);

    const checkScroll = React.useCallback(() => {
        if (scrollRef.current) {
            const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
            setCanScrollLeft(scrollLeft > 2);
            setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth - 5);
        }
    }, []);

    React.useEffect(() => {
        const timer = setTimeout(checkScroll, 80);
        window.addEventListener('resize', checkScroll);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('resize', checkScroll);
        };
    }, [children, checkScroll]);

    React.useEffect(() => {
        if (activeIndex < 0 || !scrollRef.current) return;
        const container = scrollRef.current;
        const activeEl = container.children[activeIndex] as HTMLElement | undefined;
        if (!activeEl) return;

        const targetLeft =
            activeEl.offsetLeft -
            container.clientWidth / 2 +
            activeEl.offsetWidth / 2;

        container.scrollTo({
            left: Math.max(0, targetLeft),
            behavior: 'smooth',
        });

        const timer = setTimeout(checkScroll, 320);
        return () => clearTimeout(timer);
    }, [activeIndex, checkScroll]);

    React.useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            if (el.scrollWidth <= el.clientWidth + 2) return;
            const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
            if (delta === 0) return;
            e.preventDefault();
            e.stopPropagation();
            el.scrollLeft += delta;
            checkScroll();
        };
        el.addEventListener('scroll', checkScroll, { passive: true });
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            el.removeEventListener('scroll', checkScroll);
            el.removeEventListener('wheel', onWheel);
        };
    }, [checkScroll]);

    const scrollBy = (amount: number) => {
        if (scrollRef.current) {
            scrollRef.current.scrollBy({ left: amount, behavior: 'smooth' });
        }
    };

    return (
      <div className="relative group flex items-center w-full">
        {canScrollLeft && (
          <div className="absolute -left-2.5 inset-y-0 z-20 flex items-center pointer-events-none">
            <button
              type="button"
              onClick={() => scrollBy(-300)}
              className="pointer-events-auto w-7 h-11 p-0 flex items-center justify-center glass-panel sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_18%,transparent)] rounded-xl shadow-xl text-[var(--text)] opacity-85 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 hover:!opacity-100 transition-all duration-200 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[17px] leading-none flex items-center justify-center">
                {t("icon_chevron_left", "chevron_left")}
              </span>
            </button>
          </div>
        )}
        <div
          ref={scrollRef}
          className={`flex w-full overflow-x-auto sa-stat-tile-carousel ${isInsideSidePanel ? "gap-3 md:gap-4 sa-sidepanel-tile-carousel" : "gap-3 md:gap-6"} py-1 items-stretch hide-scrollbar ${innerClassName}`}
        >
          {children}
        </div>
        {canScrollRight && (
          <div className="absolute -right-2.5 inset-y-0 z-20 flex items-center pointer-events-none">
            <button
              type="button"
              onClick={() => scrollBy(300)}
              className="pointer-events-auto w-7 h-11 p-0 flex items-center justify-center glass-panel sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_18%,transparent)] rounded-xl shadow-xl text-[var(--text)] opacity-85 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 hover:!opacity-100 transition-all duration-200 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[17px] leading-none flex items-center justify-center">
                {t("icon_chevron_right", "chevron_right")}
              </span>
            </button>
          </div>
        )}
      </div>
    );
}

export function AlertStatTile({ broadcast, alertType, onClick, active, className = "" }: any) {
    const { t } = useLexicon();
    const resolvedMeta = React.useMemo(
        () => (broadcast ? extractDispatchMetadata(broadcast) : null),
        [broadcast]
    );
    const resolvedAlertType = React.useMemo(() => {
        if (alertType) return alertType;
        if (resolvedMeta) {
            return formatDispatchCategory(resolvedMeta.alertOrDispatchType, t);
        }
        return t("comms_btn_alert", "Alert");
    }, [alertType, resolvedMeta, t]);

    const previewSubtitle = React.useMemo(() => {
        if (!broadcast) return undefined;
        const raw =
            resolvedMeta?.cleanContent ||
            broadcast.description ||
            broadcast.message ||
            broadcast.content ||
            "";
        return stripMarkdown(String(raw)) || resolvedAlertType;
    }, [broadcast, resolvedMeta, resolvedAlertType]);

    return (
        <DashboardStatTile
            className={className}
            icon={<span className="material-symbols-outlined ">{broadcast?.icon || t("icon_campaign", "campaign")}</span>}
            number={resolvedAlertType}
            label={t("tile_global_alert", "Global Alert")}
            disableBgStrip={true}
            colorClass={active ? "!bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] !border-[color-mix(in_srgb,var(--danger)_40%,transparent)] !text-[var(--danger)] shadow-[0_0_20px_color-mix(in_srgb,var(--danger)_15%,transparent)] animate-pulse w-full" : "border-[color-mix(in_srgb,var(--warning)_30%,transparent)] text-[var(--warning)] w-full"}
            onClick={onClick}
            tooltipTitle={broadcast?.title || t("tile_global_alert", "Global Alert")}
            tooltipSubtitle={previewSubtitle}
            tooltipVariant={active ? "danger" : "warning"}
            tooltipIcon={broadcast?.icon || t("icon_campaign", "campaign")}
        />
    );
}

export function CommandScreenLayout({ children }: any) {
    return (
        <div className="flex flex-col gap-10 md:gap-12 w-full pr-0 md:pr-4 pb-36 md:pb-32">
            {children}
        </div>
    );
}

export function CommandScreenSectionHeading({ 
  title, subtitle, icon, actions, rightContent, rightSlot, onBack, onJump, jumpTooltip, breadcrumb,
  className = "", shape = "circle", hideLine = false,
  colorClass = "bg-[color-mix(in_srgb,var(--text)_5%,transparent)] border-[color-mix(in_srgb,var(--text)_10%,transparent)]", 
  iconColorClass = "text-[var(--accent)]" 
}: any) {
  const { t } = useLexicon();
  const shapeClass = "rounded-lg";
  const handleJump = onJump || onBack;
  const resolvedRight =
    actions ||
    rightContent ||
    rightSlot ||
    (onJump ? (
      <PanelHeaderGroup>
        <PanelHeaderButton
          icon={t("icon_arrow_forward", "arrow_forward")}
          tooltip={jumpTooltip || (typeof title === "string" ? title : t("open", "Open"))}
          onClick={onJump}
        />
      </PanelHeaderGroup>
    ) : undefined);
  
  return (
    <div className={`flex items-center justify-start w-full relative z-10 min-w-0 gap-4 ${className}`}>
      <div className="glass-panel rounded-xl flex items-stretch w-fit min-w-0 max-w-full overflow-hidden">
        <div className="p-2 pr-3.5 md:p-2.5 md:pr-4 flex items-center gap-3 md:gap-3.5 min-w-0">
          {icon && (
            <div className={`w-8 h-8 md:w-9 md:h-9 ${shapeClass} flex items-center justify-center shrink-0 glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] relative group`}>
              <span className={`material-symbols-outlined !text-[17px] md:!text-[19px] relative z-10 ${iconColorClass}`}>{icon}</span>
            </div>
          )}
          <div className="flex flex-col gap-1 items-start justify-center text-left min-w-0 max-w-full">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 max-w-full">
              <h2 
                  onClick={handleJump}
                  className={`text-sm sm:text-base font-black text-[var(--text)] capitalize tracking-tight leading-snug m-0 whitespace-normal break-words min-w-0 max-w-full ${handleJump ? 'cursor-pointer hover:text-[var(--accent)] transition-colors' : ''}`}
              >
                {title}
              </h2>
              {breadcrumb && (
                <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                  <span className="inline-flex items-center justify-center px-2.5 py-0.5 min-h-[22px] max-w-full rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)]">
                    <span className="truncate leading-snug">{breadcrumb}</span>
                  </span>
                </div>
              )}
            </div>
            {subtitle && (
              <p className={`font-medium tracking-wide text-[10px] opacity-80 m-0 text-[var(--subtext)] leading-snug break-words max-w-full ${breadcrumb ? "mt-1" : ""}`}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {resolvedRight && (
          <div className="flex items-stretch self-stretch shrink-0 border-l border-[color-mix(in_srgb,var(--text)_8%,transparent)] divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            {resolvedRight}
          </div>
        )}
      </div>
    </div>
  );
}

function flattenStatChildren(node: React.ReactNode, prefix = "stat"): React.ReactNode[] {
    return React.Children.toArray(node).flatMap((child: any, idx: number) => {
        if (!child) return [];
        const scopedKey = `${prefix}:${React.isValidElement(child) && child.key != null ? child.key : idx}`;
        if (React.isValidElement(child) && child.type === React.Fragment) {
            return flattenStatChildren((child.props as any).children, scopedKey);
        }
        if (React.isValidElement(child)) {
            return [React.cloneElement(child, { key: scopedKey })];
        }
        return [child];
    });
}

export function CommandScreenStats({ children, gridClassOverride }: any) {
    const flatChildren = flattenStatChildren(children);
    const validCount = flatChildren.length;
    const isOddMulti = !gridClassOverride && validCount > 1 && validCount % 2 === 1;

    let gridClass = "grid-cols-2 lg:grid-cols-5";
    let firstItemSpanClass = "";
    if (gridClassOverride) {
        gridClass = gridClassOverride;
    } else if (validCount === 4) {
        gridClass = "grid-cols-2 lg:grid-cols-4";
    } else if (validCount === 3) {
        gridClass = "grid-cols-2 md:grid-cols-3";
        firstItemSpanClass = "col-span-2 md:col-span-1";
    } else if (validCount === 2) {
        gridClass = "grid-cols-2";
    } else if (validCount === 1) {
        gridClass = "grid-cols-1";
    } else if (isOddMulti) {
        firstItemSpanClass = "col-span-2 lg:col-span-1";
    }

    return (
        <div className={`grid ${gridClass} gap-4 w-full`}>
            {flatChildren.map((child: any, idx: number) => {
                if (idx === 0 && firstItemSpanClass) {
                    return (
                        <div
                            key={React.isValidElement(child) && child.key != null ? child.key : `stat-lead-${idx}`}
                            className={`${firstItemSpanClass} flex min-w-0`}
                        >
                            {child}
                        </div>
                    );
                }
                return child;
            })}
        </div>
    );
}

export function CommandScreenBody({ children }: any) {
    return (
        <div className="flex flex-col lg:flex-row gap-8 xl:gap-10 w-full min-h-0 flex-1 sa-command-body">
            {children}
        </div>
    );
}

export function CommandScreenMain({ children }: any) {
    return (
        <div className="flex-1 flex flex-col gap-10 min-w-0 min-h-0">
            {children}
        </div>
    );
}

export function CommandScreenSidebar({ title, subtitle: _subtitle, icon, children, metrics, metricsTitle, metricsSubtitle, metricsIcon }: any) {
    const { t } = useLexicon();
    const rawChildren = React.Children.toArray(children).filter(Boolean);
    const getAlertRank = (child: any): number => {
        if (!React.isValidElement(child)) return 3;
        const props: any = child.props || {};
        if (!props.isAlert) return 3;
        const tone = props.alertTone || "danger";
        if (tone === "danger") return 0;
        if (tone === "warning") return 1;
        return 2;
    };
    const sortedChildren = rawChildren
        .map((child, idx) => ({ child, idx, rank: getAlertRank(child) }))
        .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
        .map((item) => item.child);
    return (
        <div className="w-full lg:w-[380px] xl:w-[400px] shrink-0 flex flex-col gap-8 sa-command-sidebar">
            <div className="flex flex-col gap-4">
                <CommandScreenSectionHeading
                    title={title || t("command_operations", "Command Operations")}
                    icon={icon || t("icon_bolt", "bolt")}
                />
                <div className="flex flex-col gap-4">
                    {sortedChildren}
                </div>
            </div>
            {metrics && (() => {
                const flatMetrics = flattenStatChildren(metrics);
                const isOddMetrics = flatMetrics.length > 1 && flatMetrics.length % 2 === 1;
                return (
                    <div className="flex flex-col gap-4">
                        <CommandScreenSectionHeading
                            title={metricsTitle || t("hub_metrics", "Hub Metrics")}
                            subtitle={metricsSubtitle}
                            icon={metricsIcon || t("icon_monitoring", "monitoring")}
                        />
                        <div className="grid grid-cols-2 gap-3.5 w-full">
                            {flatMetrics.map((metric: any, idx: number) =>
                                idx === 0 && isOddMetrics ? (
                                    <div
                                        key={React.isValidElement(metric) && metric.key != null ? metric.key : `metric-lead-${idx}`}
                                        className="col-span-2 flex min-w-0"
                                    >
                                        {metric}
                                    </div>
                                ) : (
                                    metric
                                )
                            )}
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}

export function SystemBroadcastsGrid({ broadcasts, setViewingPost }: any) {
    const { t } = useLexicon();
    const showCommLinkImages = useStore((state) => state.showCommLinkImages);
    const dateFormat = useStore((state) => state.dateFormat);
    return (
        <div className="sa-card-grid w-full">
            {broadcasts.length > 0 ? broadcasts.map((post: any) => {
                const postImg = showCommLinkImages !== false ? extractPostImage(post) : undefined;
                const authorName = post.masons?.name || t("author_sanctuary_team", "Sanctuary Foundry");
                const formattedDate = formatSanctuaryDate(post.created_at, dateFormat);
                const isPinned = post.is_pinned === true || String(post.is_pinned).toLowerCase() === "true";
                const { cleanTitle, windowHint } = formatCleanInfractionCardTitle(post.title);
                const subtitleParts = [
                    `${t("by_author", "By")} ${authorName}`,
                    formatDispatchCategory(post.category, t),
                    windowHint,
                ].filter(Boolean);
                return (
                    <UniversalCard
                        key={post.id}
                        layout="vertical"
                        image={postImg ? postImg : undefined}
                        icon={
                            !postImg
                                ? isPinned
                                    ? t("icon_priority_high", "priority_high")
                                    : t("icon_satellite_alt", "satellite_alt")
                                : undefined
                        }
                        statusColor={
                            isPinned
                                ? "border-[color-mix(in_srgb,var(--danger)_32%,transparent)]"
                                : undefined
                        }
                        title={cleanTitle || post.title}
                        subtitle={subtitleParts.join(" • ")}
                        bannerTopLabel={`${t("by_author", "By")} ${authorName}`}
                        bannerTopRightLabel={formattedDate}
                        onClick={() => setViewingPost({ ...post, content: post.message, mason_id: 'system', views: 0, likes: 0, replies: 0 })}
                        className="w-full"
                        imageOverlay={
                            <div className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0">
                                <span className={`material-symbols-outlined !text-[12px] ${isPinned ? "text-[var(--danger)]" : "text-[var(--accent)]"}`}>
                                    {isPinned ? t("icon_priority_high", "priority_high") : t("icon_satellite_alt", "satellite_alt")}
                                </span>
                                <span className={isPinned ? "text-[var(--danger)]" : ""}>
                                    {isPinned ? t("urgent_alert", "Urgent Alert") : formatDispatchCategory(post.category, t)}
                                </span>
                            </div>
                        }
                        footer={
                            <div className="flex items-center justify-between w-full mt-2">
                                <span className="text-[10px] font-black capitalize tracking-widest opacity-50 text-[var(--subtext)] flex items-center gap-2">
                                    <span className="material-symbols-outlined !text-[12px]">{t("icon_calendar_today", "calendar_today")}</span> {formattedDate}
                                </span>
                                <span className="text-[10px] font-black capitalize tracking-widest opacity-0 group-hover:opacity-100 transition-all flex items-center gap-1 text-[var(--accent)]">
                                    {t("wayfinder_read_more", "Read More")} <span className="material-symbols-outlined !text-sm">{t("icon_arrow_forward", "arrow_forward")}</span>
                                </span>
                            </div>
                        }
                    >
                        <p className="text-xs text-[var(--subtext)] leading-relaxed font-bold opacity-80 line-clamp-3 mt-1">
                            {post.description ? post.description : stripMarkdown(post.message)}
                        </p>
                    </UniversalCard>
                );
            }) : (
                <EmptyState
                    icon={t("icon_satellite_alt", "satellite_alt")}
                    title={t("system_no_broadcasts", "No Recent Posts")}
                    className="w-full lg:col-span-3"
                />
            )}
        </div>
    );
}


export function CommandScreenMetricTile({ icon, value, label, valueColorClass = "theme-text-accent", hoverBorderClass: _hoverBorderClass = "", onClick }: any) {
    return (
        <DashboardStatTile variant="metric" icon={icon} value={value} label={label} colorClass={valueColorClass} onClick={onClick} />
    );
}

export function CommandScreenQuickLink({ icon, title, subtitle, onClick, dotColorClass = "bg-[var(--accent)] shadow-[0_0_8px_rgba(var(--accent-rgb),0.8)]", textColorClass = "text-[var(--accent)]", hoverTextColorClass = "text-[var(--accent)]", iconShadowClass = "drop-shadow-[0_0_8px_rgba(var(--accent-rgb),0.5)]", iconBorderHoverClass = "", iconColorClass = "", isActive = false, isAlert = false, alertTone = "danger" }: any) {
    const alertColorClass =
        alertTone === "accent"
            ? "text-[var(--accent)]"
            : alertTone === "warning"
                ? "text-[var(--warning)]"
                : "text-[var(--danger)]";
    const resolvedIconColor = isAlert
        ? (iconColorClass || alertColorClass)
        : iconColorClass
            ? iconColorClass
            : isActive
                ? 'text-[var(--success)]'
                : 'text-[var(--text)] group-hover:text-[var(--accent)]';
    return (
        <button onClick={onClick} className={`w-full p-5 glass-panel rounded-2xl transition duration-500 text-left group relative min-h-24 h-auto cursor-pointer ${isActive ? 'sa-card-selected' : ''}`}>
            <div className="absolute inset-0 rounded-[inherit] opacity-0 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none overflow-hidden bg-radial-[at_0%_0%] from-white/15 to-transparent" />

            <div className="flex items-center gap-4 h-full relative z-10">
                <div className={`w-11 h-11 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-all duration-500 group-hover:scale-105 ${resolvedIconColor}`}>
                    <span className={`material-symbols-outlined !text-[25px] opacity-85 group-hover:opacity-100 transition-all duration-300 ${isAlert && alertTone === "danger" ? 'animate-pulse' : ''}`}>{icon}</span>
                </div>
                <div className="flex flex-col gap-1 flex-1 min-w-0 justify-center">
                    <h3 className={`text-[11px] font-[900] uppercase tracking-widest leading-snug break-words transition-colors duration-500 ${isAlert ? `${alertColorClass} group-hover:brightness-125` : 'text-[var(--text)] group-hover:brightness-125'}`}>{title}</h3>
                    <span className={`text-[9px] capitalize font-bold opacity-75 group-hover:opacity-100 transition-opacity duration-500 tracking-widest leading-snug break-words flex items-center gap-2 ${isAlert ? alertColorClass : 'text-[var(--subtext)]'}`}>{subtitle}</span>
                </div>
            </div>
        </button>
    );
}
