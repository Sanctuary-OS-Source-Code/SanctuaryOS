import React from "react";
import { useLexicon } from "../../LexiconContext";
import { resolveSanctuaryImageSrc } from "../../utils/localThumbnailSrc";

export interface UniversalCardProps {
  layout?: "vertical" | "horizontal" | "compact" | "vertical-compact" | "stat";
  headerStyle?: "banner" | "inline";
  isActive?: boolean;
  isGhosted?: boolean;
  isDisabled?: boolean;
  status?: string;
  statusColor?: string; // Tailwind class, e.g., 'border-emerald-500' or hex color if needed. We'll stick to classes mostly, or explicit hex.

  // Media
  image?: string;
  icon?: string;
  customIcon?: React.ReactNode;
  renderFallbackIcon?: () => React.ReactNode;

  // Content
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  description?: React.ReactNode;
  bannerTopLabel?: string;
  bannerTopRightLabel?: string;
  bannerBottomLabel?: string;

  // Slots
  badges?: React.ReactNode;
  imageOverlay?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;

  // Events
  onClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;

  className?: string;
  style?: React.CSSProperties;
}

export type UniversalCardComponentProps = UniversalCardProps & Omit<React.HTMLAttributes<HTMLDivElement>, keyof UniversalCardProps>;

export function UniversalCard({
  layout = "vertical",
  headerStyle = "banner",
  isActive = false,
  isGhosted = false,
  isDisabled = false,
  status,
  statusColor,
  image,
  icon,
  customIcon,
  renderFallbackIcon,
  title,
  subtitle,
  description,
  bannerTopLabel,
  bannerTopRightLabel,
  bannerBottomLabel,
  badges,
  imageOverlay,
  actions,
  footer,
  children,
  onClick,
  onContextMenu,
  className = "",
  style,
  ...restProps
}: UniversalCardComponentProps) {
  const { t, td } = useLexicon();
  const [imageError, setImageError] = React.useState(false);
  const resolvedImageSrc = React.useMemo(() => resolveSanctuaryImageSrc(image), [image]);
  React.useEffect(() => {
    setImageError(false);
  }, [resolvedImageSrc]);
  const resolvedTitle = typeof title === "string" && td ? td(title) : title;
  const resolvedSubtitle = typeof subtitle === "string" && td ? td(subtitle) : subtitle;
  const resolvedDescription = typeof description === "string" && td ? td(description) : description;
  const hasCoverImage = Boolean(resolvedImageSrc && !imageError);
  const hasBannerImage =
    hasCoverImage && (layout === "vertical" || layout === "vertical-compact");
  const effectiveHeaderStyle: "banner" | "inline" = headerStyle;

  // Base classes for the container
  let layoutClasses = "";
  let imageContainerClasses = "";
  let contentClasses = "";

  switch (layout) {
    case "horizontal":
      layoutClasses = "flex-row items-center p-4 gap-4 min-h-[80px]";
      imageContainerClasses = "w-12 h-12 shrink-0 flex items-center justify-center rounded-xl border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] group-hover:border-[color-mix(in_srgb,var(--accent)_35%,rgba(255,255,255,0.5))] group-hover:bg-[color-mix(in_srgb,var(--accent)_12%,var(--glass-card-icon-bg))] transition-all duration-500 overflow-hidden relative";
      contentClasses = "flex-col justify-center grow min-w-0";
      break;
    case "compact":
      layoutClasses = "flex-row items-center p-3 gap-4 min-h-[64px] transition-colors rounded-xl";
      imageContainerClasses = "w-11 h-11 shrink-0 flex items-center justify-center rounded-xl border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] group-hover:border-[color-mix(in_srgb,var(--accent)_35%,rgba(255,255,255,0.5))] group-hover:bg-[color-mix(in_srgb,var(--accent)_12%,var(--glass-card-icon-bg))] transition-all duration-300 overflow-hidden relative";
      contentClasses = "flex-col justify-center grow min-w-0";
      break;
    case "vertical-compact":
      layoutClasses = "flex-col overflow-hidden";
      imageContainerClasses = effectiveHeaderStyle === "inline" ? "w-full" : "w-full h-[116px]";
      contentClasses = effectiveHeaderStyle === "inline" ? "flex-col px-4 pb-4 pt-3" : "flex-col p-4";
      break;
    case "stat":
      layoutClasses = "flex-col items-center justify-center p-4 text-center min-h-[100px] shadow-none";
      imageContainerClasses = "hidden";
      contentClasses = "flex-col items-center justify-center w-full gap-1";
      break;
    case "vertical":
    default:
      layoutClasses = effectiveHeaderStyle === "inline" ? "flex-col overflow-hidden" : "flex-col";
      imageContainerClasses = effectiveHeaderStyle === "inline" ? "w-full" : "w-full h-32 sa-card-banner";
      contentClasses = effectiveHeaderStyle === "inline" ? "flex-col px-5 pb-5 pt-3.5 sa-card-body-inline" : "flex-col p-5 sa-card-body";
      break;
  }

  const cleanStatusColor = statusColor ? statusColor.split(' ').filter((c: string) => !c.startsWith('border-') && !c.startsWith('theme-border-')).join(' ') : "";
  const activeClasses = isActive
    ? "!border-[color-mix(in_srgb,var(--accent)_55%,rgba(255,255,255,0.24))] z-10"
    : `${cleanStatusColor}`;

  // For ghosted or disabled states (pure opacity without Skia color-matrix `filter: grayscale()` RenderPass textures)
  const opacityClasses = isDisabled ? "opacity-50 cursor-not-allowed" : "";
  const innerGhostClasses =
    isGhosted || isDisabled
      ? "opacity-50 group-hover/card:opacity-100 transition-opacity duration-200"
      : "";
  const ghostBorderClasses = isGhosted
    ? "!border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
    : "";

  // The hover effect should only apply if the card is interactive
  const isInteractive = !!onClick || !!onContextMenu;
  const hoverClasses = !isDisabled && isInteractive
    ? "hover:border-[color-mix(in_srgb,var(--accent)_40%,rgba(255,255,255,0.35))] hover:-translate-y-0.5 transition-[transform,border-color,background-color,opacity] duration-200"
    : "transition-colors duration-200";

  const containerClasses = `glass-panel rounded-[var(--radius)] relative flex group group/card shrink-0 sa-universal-card ${activeClasses} ${ghostBorderClasses} ${opacityClasses} ${hoverClasses} ${layoutClasses} ${isInteractive ? 'cursor-pointer' : ''} ${className}`;

  const renderMedia = () => {
    if (!image && !icon && !customIcon && !renderFallbackIcon && !imageOverlay) return null;

    const getFallbackCustomNode = () =>
      customIcon ?? (renderFallbackIcon ? renderFallbackIcon() : null);

    // Render banner for vertical layouts, using the icon if image is missing

    // For compact, we don't have the big abstract background
    if (layout === "compact" || layout === "horizontal") {
      const fallbackNode = !(resolvedImageSrc && !imageError) ? getFallbackCustomNode() : null;
      return (
        <div className={`relative flex items-center justify-center glass-surface ${imageContainerClasses} ${innerGhostClasses}`}>
          {(resolvedImageSrc && !imageError) ? (
            <img src={resolvedImageSrc} loading="lazy" decoding="async" onError={() => setImageError(true)} className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity duration-300" />
          ) : fallbackNode ? (
            fallbackNode
          ) : (
            <span className={`material-symbols-outlined ${layout === "horizontal" ? "!text-[24px] text-[var(--text)] opacity-80" : "text-[20px] text-[var(--subtext)] opacity-70"} group-hover:opacity-100 group-hover:text-[var(--accent)] transition-colors`}>
              {icon || t("icon_folder", "folder")}
            </span>
          )}
          {imageOverlay}
        </div>
      );
    }

    if (layout === "stat") {
      const fallbackNode = getFallbackCustomNode();
      return (
        <div className={`flex items-center justify-center shrink-0 mb-1 relative z-10 ${innerGhostClasses}`}>
          {fallbackNode ? fallbackNode : (
            <span className={`material-symbols-outlined !text-[22px] transition-colors ${isActive ? 'theme-text-accent opacity-100' : 'opacity-50 group-hover:opacity-80'}`}>{icon}</span>
          )}
        </div>
      );
    }

    if (effectiveHeaderStyle === "inline" && !hasCoverImage) {
      const fallbackNode = getFallbackCustomNode();
      const statusStr = String(statusColor || "").toLowerCase();
      const headerAccentVar =
        statusStr.includes("danger") || statusStr.includes("red")
          ? "var(--danger)"
          : statusStr.includes("warning") || statusStr.includes("amber") || statusStr.includes("orange")
            ? "var(--warning)"
            : isActive || statusStr.includes("success") || statusStr.includes("emerald")
              ? "var(--success)"
              : "var(--accent)";
      const padCls = layout === "vertical-compact" ? "px-4 pt-4" : "px-5 pt-5";
      return (
        <>
          {icon && (
            <span
              className="material-symbols-outlined absolute -right-3 -bottom-4 !text-[80px] opacity-[0.035] pointer-events-none select-none rotate-[-10deg]"
              style={{ color: headerAccentVar }}
            >
              {icon}
            </span>
          )}
          <div className={`flex items-center justify-between gap-3 shrink-0 relative z-10 ${padCls} ${innerGhostClasses}`}>
            <div
              className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0"
            >
              {fallbackNode ? (
                fallbackNode
              ) : (
                <span
                  className="material-symbols-outlined !text-[20px] transition-transform duration-300"
                  style={{ color: headerAccentVar }}
                >
                  {icon || t("icon_tune", "tune")}
                </span>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 min-w-0 ml-auto">
              {imageOverlay && (
                <div className="[&_.absolute]:!static [&_.top-3]:!top-auto [&_.top-2\.5]:!top-auto [&_.left-3]:!left-auto [&_.right-3]:!right-auto [&_.inset-x-3]:!inset-x-auto [&_.max-w-\[75\%\]]:!max-w-none [&_.max-w-\[85\%\]]:!max-w-none flex items-center justify-end min-w-0">
                  {imageOverlay}
                </div>
              )}
              {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
            </div>
          </div>
        </>
      );
    }

    const fallbackBannerNode = !hasCoverImage ? getFallbackCustomNode() : null;

    return (
      <div
        className={`relative flex flex-col items-center justify-center shrink-0 ${imageContainerClasses} ${hasBannerImage ? "sa-card-has-banner-img" : ""} ${innerGhostClasses}`}
        style={{
          borderTopLeftRadius: 'inherit',
          borderTopRightRadius: 'inherit'
        }}
      >
        <div
          className="absolute inset-0 rounded-t-[inherit] overflow-hidden"
          style={{
            borderTopLeftRadius: 'inherit',
            borderTopRightRadius: 'inherit'
          }}
        >
          {hasCoverImage ? (
            <img
              src={resolvedImageSrc}
              loading="lazy"
              decoding="async"
              onError={() => setImageError(true)}
              className="w-full h-full object-cover opacity-80 group-hover:opacity-100 group-hover:scale-105 transition-[opacity,transform] duration-700"
              style={{
                borderTopLeftRadius: 'inherit',
                borderTopRightRadius: 'inherit'
              }}
            />
          ) : (
            <div
              className="absolute inset-0 rounded-t-[inherit] flex items-center justify-center transition-colors duration-500 overflow-hidden"
              style={{ background: 'var(--glass-card-banner-bg)' }}
            >
              {fallbackBannerNode ? fallbackBannerNode : icon ? (() => {
                const resolvedBannerIcon = icon;
                const statusStr = String(statusColor || "").toLowerCase();
                const isAlertDanger = statusStr.includes("danger") || statusStr.includes("red");
                const isAlertWarn =
                  statusStr.includes("warning") ||
                  statusStr.includes("amber") ||
                  statusStr.includes("orange");
                const isAlertSuccess =
                  isActive || statusStr.includes("success") || statusStr.includes("emerald");
                const headerAccentVar = isAlertDanger
                  ? "var(--danger)"
                  : isAlertWarn
                    ? "var(--warning)"
                    : isAlertSuccess
                      ? "var(--success)"
                      : "var(--accent)";
                const secondaryToneVar = isAlertDanger
                  ? "var(--warning)"
                  : isAlertWarn
                    ? "var(--accent)"
                    : "var(--success)";
                const isCompactBanner = layout === "vertical-compact";
                const hasTopOverlay = Boolean(imageOverlay || actions);

                const iconHint = String(resolvedBannerIcon || "").toLowerCase();
                const schematicVariant: "governance" | "pipeline" | "editorial" | "controls" =
                  /(gavel|shield|policy|power|warning|error|gpp|coronavirus|security|flag|link_off|admin_panel|verified)/.test(
                    iconHint
                  )
                    ? "governance"
                    : /(data_object|database|history|router|vpn_key|key|dns|terminal|code|schema|hub|settings_ethernet|account_tree|deployed_code)/.test(
                        iconHint
                      )
                      ? "pipeline"
                      : /(satellite|campaign|confirmation_number|local_activity|mail|forum|article|menu_book|description|handshake|rss|notifications)/.test(
                          iconHint
                        )
                        ? "editorial"
                        : "controls";

                const barFillWidth = isAlertDanger
                  ? "w-[88%]"
                  : isAlertWarn
                    ? "w-[68%]"
                    : isAlertSuccess
                      ? "w-[78%]"
                      : "w-[62%]";

                return (
                  <div
                    className={`w-full h-full relative overflow-hidden select-none border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] transition-transform duration-500 ${
                      !isDisabled && isInteractive
                        ? "group-hover/card:scale-[1.02] group-hover:scale-[1.02]"
                        : ""
                    }`}
                    style={{
                      background: `radial-gradient(circle at 82% 20%, color-mix(in srgb, ${headerAccentVar} 20%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg, transparent)`,
                    }}
                  >
                    {/* Subtle Architectural Watermark */}
                    <span
                      className="material-symbols-outlined absolute -right-2 -bottom-3 !text-[72px] opacity-[0.04] pointer-events-none select-none rotate-[-10deg]"
                      style={{ color: headerAccentVar }}
                    >
                      {resolvedBannerIcon}
                    </span>

                    {/* Structured Miniature Console Schematic (Matches ThemeCard / WorkbenchTemplateCard Family) */}
                    <div
                      className={`absolute inset-x-3 ${
                        hasTopOverlay
                          ? isCompactBanner
                            ? "top-[48px] bottom-2.5"
                            : "top-[54px] bottom-2.5"
                          : isCompactBanner
                            ? "top-1/2 -translate-y-1/2 h-12"
                            : "top-1/2 -translate-y-1/2 h-14"
                      } flex items-stretch gap-2 pointer-events-none z-10`}
                    >
                      {/* Left 1:1 Liquid Glass Identity Tile */}
                      <div
                        className={`${
                          isCompactBanner ? "w-12 rounded-xl" : "w-16 rounded-xl"
                        } h-full glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-1 shrink-0`}
                      >
                        <span
                          className={`material-symbols-outlined ${
                            isCompactBanner ? "!text-[18px]" : "!text-[21px]"
                          }`}
                          style={{ color: headerAccentVar }}
                        >
                          {resolvedBannerIcon}
                        </span>
                        <div
                          className="w-5 h-1 rounded-full opacity-75"
                          style={{
                            background: `color-mix(in srgb, ${headerAccentVar} 65%, transparent)`,
                          }}
                        />
                      </div>

                      {/* Right Pure-Visual Micro-UI Schematic Stack (Zero Duplicated Text Pills) */}
                      <div className="flex-1 h-full flex flex-col justify-between gap-1 min-w-0">
                        {schematicVariant === "pipeline" ? (
                          <>
                            <div className="grid grid-cols-2 gap-1 flex-1 min-h-0">
                              <div className="px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ background: headerAccentVar }}
                                  />
                                  <div className="w-8 h-1.5 rounded-full bg-[var(--text)] opacity-70" />
                                </div>
                                <div className="w-3.5 h-1.5 rounded-full bg-[var(--subtext)] opacity-35 shrink-0" />
                              </div>
                              <div className="px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1.5">
                                <div className="w-7 h-1.5 rounded-full bg-[var(--subtext)] opacity-55" />
                                <span
                                  className="w-2 h-2 rounded-md border shrink-0"
                                  style={{
                                    borderColor: secondaryToneVar,
                                    background: `color-mix(in srgb, ${secondaryToneVar} 30%, transparent)`,
                                  }}
                                />
                              </div>
                            </div>
                            <div className="flex-1 min-h-0 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full border shrink-0"
                                style={{
                                  borderColor: headerAccentVar,
                                  background: `color-mix(in srgb, ${headerAccentVar} 35%, transparent)`,
                                }}
                              />
                              <div className="flex-1 h-[2px] rounded-full bg-[color-mix(in_srgb,var(--text)_16%,transparent)] relative overflow-hidden">
                                <div
                                  className="w-2/3 h-full rounded-full"
                                  style={{ background: headerAccentVar }}
                                />
                              </div>
                              <span className="w-2 h-2 rounded-full bg-[color-mix(in_srgb,var(--text)_28%,transparent)] shrink-0" />
                              <div className="flex-1 h-[2px] rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)]" />
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ background: secondaryToneVar }}
                              />
                            </div>
                          </>
                        ) : schematicVariant === "editorial" ? (
                          <>
                            <div className="flex-1 min-h-0 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ background: headerAccentVar }}
                                />
                                <div className="w-14 h-1.5 rounded-full bg-[var(--text)] opacity-75" />
                              </div>
                              <div
                                className="w-5 h-2 rounded-full border flex items-center justify-end px-0.5 shrink-0"
                                style={{
                                  borderColor: headerAccentVar,
                                  background: `color-mix(in srgb, ${headerAccentVar} 28%, transparent)`,
                                }}
                              >
                                <div
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ background: headerAccentVar }}
                                />
                              </div>
                            </div>
                            <div className="flex-1 min-h-0 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col justify-center gap-1">
                              <div className="w-4/5 h-1 rounded-full bg-[var(--subtext)] opacity-55" />
                              <div className="w-3/5 h-1 rounded-full bg-[var(--subtext)] opacity-35" />
                            </div>
                          </>
                        ) : schematicVariant === "governance" ? (
                          <>
                            <div className="grid grid-cols-2 gap-1 flex-1 min-h-0">
                              <div className="px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1">
                                <div className="w-7 h-1.5 rounded-full bg-[var(--text)] opacity-75" />
                                <div
                                  className="w-4 h-2.5 rounded-full border flex items-center justify-end px-0.5"
                                  style={{
                                    borderColor: headerAccentVar,
                                    background: `color-mix(in srgb, ${headerAccentVar} 30%, transparent)`,
                                  }}
                                >
                                  <div
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{ background: headerAccentVar }}
                                  />
                                </div>
                              </div>
                              <div className="px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1">
                                <div className="w-6 h-1.5 rounded-full bg-[var(--subtext)] opacity-55" />
                                <div className="flex items-end gap-0.5 h-2.5">
                                  <span
                                    className="w-1 h-1.5 rounded-sm"
                                    style={{ background: headerAccentVar }}
                                  />
                                  <span
                                    className="w-1 h-2 rounded-sm"
                                    style={{ background: headerAccentVar }}
                                  />
                                  <span
                                    className="w-1 h-2.5 rounded-sm opacity-45"
                                    style={{ background: headerAccentVar }}
                                  />
                                </div>
                              </div>
                            </div>
                            <div className="flex-1 min-h-0 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-2">
                              <div className="w-6 h-1.5 rounded-full bg-[var(--subtext)] opacity-60 shrink-0" />
                              <div className="flex-1 h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)] overflow-hidden">
                                <div
                                  className={`${barFillWidth} h-full rounded-full`}
                                  style={{ background: headerAccentVar }}
                                />
                              </div>
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ background: headerAccentVar }}
                              />
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 gap-1 flex-1 min-h-0">
                              <div className="px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1">
                                <div className="w-8 h-1.5 rounded-full bg-[var(--text)] opacity-75" />
                                <div
                                  className="w-4 h-2.5 rounded-full border flex items-center justify-end px-0.5"
                                  style={{
                                    borderColor: secondaryToneVar,
                                    background: `color-mix(in srgb, ${secondaryToneVar} 32%, transparent)`,
                                  }}
                                >
                                  <div
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{ background: secondaryToneVar }}
                                  />
                                </div>
                              </div>
                              <div className="px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1">
                                <div className="w-7 h-1.5 rounded-full bg-[var(--subtext)] opacity-55" />
                                <div
                                  className="w-4 h-2.5 rounded-full border flex items-center justify-end px-0.5"
                                  style={{
                                    borderColor: headerAccentVar,
                                    background: `color-mix(in srgb, ${headerAccentVar} 32%, transparent)`,
                                  }}
                                >
                                  <div
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{ background: headerAccentVar }}
                                  />
                                </div>
                              </div>
                            </div>
                            <div className="flex-1 min-h-0 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-2">
                              <div className="w-7 h-1.5 rounded-full bg-[var(--text)] opacity-70 shrink-0" />
                              <div className="flex-1 h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text)_15%,transparent)] relative flex items-center">
                                <div
                                  className={`${barFillWidth} h-full rounded-full`}
                                  style={{ background: headerAccentVar }}
                                />
                                <div
                                  className="w-2.5 h-2.5 rounded-full bg-[var(--text)] border shadow-sm -ml-1"
                                  style={{ borderColor: headerAccentVar }}
                                />
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })() : null}
            </div>
          )}
        </div>
        {imageOverlay && (
          React.isValidElement(imageOverlay) &&
          (Boolean((imageOverlay.type as any)?.isFullOverlay) ||
            Boolean((imageOverlay.props as any)?.fullOverlay) ||
            String((imageOverlay.props as any)?.className || "").includes("absolute")) ? (
            <div className="absolute inset-0 pointer-events-none [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_a]:pointer-events-auto [&_select]:pointer-events-auto z-30">
              {imageOverlay}
            </div>
          ) : (
            <div className="absolute top-3 left-3 max-w-[calc(100%-3.5rem)] flex flex-wrap items-center gap-1.5 pointer-events-none [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_a]:pointer-events-auto [&_select]:pointer-events-auto z-30">
              {imageOverlay}
            </div>
          )
        )}
      </div>
    );
  };

  return (
    <div
      className={containerClasses}
      data-sa-clickable={!isDisabled && Boolean(onClick || onContextMenu) ? "true" : undefined}
      onClick={isDisabled ? undefined : onClick}
      onContextMenu={isDisabled ? undefined : onContextMenu}
      style={
        layout === "stat"
          ? ({
            "--glass-outer-shadow": "0 0 #0000",
            "--glass-nested-shadow": "0 0 #0000",
            boxShadow: "var(--glass-inset-highlight, inset 0 1px 0 0 rgba(255, 255, 255, 0.12), inset 1px 0 0 0 rgba(255, 255, 255, 0.06))",
            ...style,
          } as React.CSSProperties)
          : style
      }
      {...restProps}
    >
      {isGhosted && (
        <div className="pointer-events-none absolute inset-0 rounded-[inherit] bg-black/20 group-hover/card:bg-transparent transition-colors duration-300 z-[15]" />
      )}

      {/* Only render inner rim overlay when an opaque card banner <img> covers the top of the card */}
      {!isGhosted && hasBannerImage && (
        <div
          className="pointer-events-none absolute inset-0 rounded-[inherit] z-20"
          style={{
            boxShadow: "var(--glass-inset-highlight)",
          }}
        />
      )}

      {/* Floating or Inline Actions */}
      {actions &&
        layout !== 'horizontal' &&
        layout !== 'compact' &&
        !(effectiveHeaderStyle === 'inline' && !hasCoverImage) && (
          <div className={`absolute z-[70] top-3 right-3 flex items-center gap-2 ${hasBannerImage ? "sa-card-has-banner-img" : ""}`}>
            {actions}
          </div>
        )}

      {/* Main Content Layout */}
      {renderMedia()}

      {/* Body & Footer Column (Fixes flex squishing in horizontal layout) */}
      <div className={`flex flex-col min-w-0 self-stretch w-full grow ${innerGhostClasses}`}>
        {/* Dividers (Removed for a cleaner glass look) */}
        <div className={`flex flex-col min-w-0 self-stretch grow ${contentClasses}`}>
          {/* Title & Subtitle */}
          <div className={`flex flex-col gap-1.5 w-full min-w-0 ${layout === 'stat' ? 'items-center' : ''}`}>

            {resolvedSubtitle && layout === 'stat' && (
              <div className="sanctuary-subtitle text-xs font-medium text-[var(--subtext)] opacity-80 leading-relaxed">
                {resolvedSubtitle}
              </div>
            )}

            <div className={`flex min-w-0 w-full ${layout === 'stat' ? 'justify-center flex-col items-center gap-3 mb-2' : 'items-center gap-2'} relative group/title`}>
              {/* Removed large inline icon since it now renders in the banner */}

              <span className={`flex-none min-w-0 w-full break-words font-bold tracking-tight text-[var(--text)] ${effectiveHeaderStyle === 'inline' ? 'text-[15px] md:text-base leading-snug' : layout === 'compact' ? 'text-sm truncate' : layout === 'horizontal' ? 'text-sm line-clamp-2 leading-snug' : layout === 'vertical-compact' ? 'text-[15px] line-clamp-2 leading-snug' : layout === 'stat' ? 'text-base' : 'text-[15px] md:text-base line-clamp-2 leading-snug'} sanctuary-title ${!isDisabled && isInteractive ? 'group-hover/card:text-[var(--accent)] group-hover:text-[var(--accent)]' : ''} transition-colors duration-300`}>
                {resolvedTitle}
              </span>
              {/* layout !== 'stat' && typeof title === 'string' && (
                <HoverTooltip title={title} variant="default" noIcon={true} align="center" vAlign="top" className="!hidden group-hover/title:!flex z-[200]" />
              ) */}
            </div>

            {resolvedSubtitle && layout !== 'stat' && (
              effectiveHeaderStyle === 'inline' && typeof resolvedSubtitle === 'string' && resolvedSubtitle.includes('\n') ? (
                <div className="flex flex-col gap-1.5 text-xs font-medium text-[var(--subtext)] opacity-85 leading-relaxed break-words relative group/subtitle w-full">
                  {resolvedSubtitle.split('\n').filter((line) => line.trim().length > 0).map((line, idx) => {
                    const prefixMatch = line.match(/^(ON:|OFF:)\s*(.*)$/i);
                    return (
                      <div key={idx} className="leading-relaxed">
                        {prefixMatch ? (
                          <>
                            <span
                              className={`font-bold tracking-wide mr-1 ${
                                prefixMatch[1].toUpperCase() === 'ON:'
                                  ? 'text-[var(--text)] opacity-95'
                                  : 'text-[var(--subtext)] opacity-95'
                              }`}
                            >
                              {prefixMatch[1].toUpperCase()}
                            </span>
                            <span>{prefixMatch[2]}</span>
                          </>
                        ) : (
                          line
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className={`${
                    effectiveHeaderStyle === 'inline'
                      ? 'whitespace-pre-line break-words opacity-85'
                      : 'sanctuary-subtitle line-clamp-3 opacity-80'
                  } text-xs font-medium text-[var(--subtext)] leading-relaxed relative group/subtitle w-full`}
                >
                  {resolvedSubtitle}
                </div>
              )
            )}

            {resolvedDescription && layout !== 'stat' && (
              <div
                className={`text-xs font-medium text-[var(--subtext)] leading-relaxed w-full ${
                  effectiveHeaderStyle === 'inline'
                    ? 'whitespace-pre-line break-words opacity-85'
                    : 'line-clamp-3 opacity-80'
                }`}
              >
                {resolvedDescription}
              </div>
            )}
          </div>

          {/* Badges / Extras inline (anchored to bottom of body on vertical cards so rows align across 1-line vs 2-line titles) */}
          {badges && (
            <div className={`flex flex-wrap items-center gap-2 ${layout === 'vertical' || layout === 'vertical-compact' ? 'mt-auto pt-3' : 'mt-2'}`}>
              {badges}
            </div>
          )}

          {/* Children (Custom Body content) */}
          {children && (
            <div className={`${badges && (layout === 'vertical' || layout === 'vertical-compact') ? 'pt-2.5' : 'mt-auto pt-3'} w-full flex flex-col`}>
              {children}
            </div>
          )}
        </div>

        {/* Footer Area */}
        {footer && (
          <div className="w-full shrink-0 mt-auto">
            {(layout === 'vertical' || layout === 'vertical-compact') && <div className="relative h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent w-full flex items-center justify-center shrink-0" />}
            <div className={`sanctuary-card-footer w-full ${layout === 'vertical-compact' ? 'py-2 px-4' : layout === 'vertical' ? 'p-4' : 'p-3'}`}>
              {footer}
            </div>
          </div>
        )}
      </div>

      {/* Inline Actions for horizontal/compact */}
      {actions && (layout === 'horizontal' || layout === 'compact') && (
        <div className="relative z-50 flex items-center justify-end gap-2 shrink-0 pr-3 pl-2">
          {actions}
        </div>
      )}
    </div>
  );
}






