import React from 'react';
import { createPortal } from 'react-dom';
import { useLexicon } from '../LexiconContext';
import { useTooltipStore } from '../store/tooltipStore';
import { renderTextWithIcons } from './stringUtils';
export { useTooltipStore };

const MAX_TOOLTIP_LINES = 4;
const MAX_TOOLTIP_LINE_CHARS = 185;

function truncateTooltipLine(input: string, maxChars = MAX_TOOLTIP_LINE_CHARS): string {
  const clean = input.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  let cut = clean.slice(0, maxChars);
  // Never slice mid-way through an inline `[ICON:glyph_name]` token
  const openIconIdx = cut.lastIndexOf('[ICON:');
  const openIconLowerIdx = cut.lastIndexOf('[icon:');
  const lastTagStart = Math.max(openIconIdx, openIconLowerIdx);
  if (lastTagStart !== -1 && cut.indexOf(']', lastTagStart) === -1) {
    cut = cut.slice(0, lastTagStart).trimEnd();
  }
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxChars * 0.6)) {
    cut = cut.slice(0, lastSpace);
  }
  return `${cut.replace(/[,;:\s-]+$/, '')}…`;
}

export function GlobalTooltip() {
  const { t } = useLexicon();
  const tooltip = useTooltipStore((state) => state.tooltip);
  const tooltipRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ width: 0, height: 0 });

  const title = tooltip?.title;
  const subtitle = tooltip?.subtitle;
  const variant = tooltip?.variant || 'default';
  const noIcon = tooltip?.noIcon || false;
  const icon = tooltip?.icon;
  const normalFont = tooltip?.normalFont || false;
  const content = tooltip?.content;

  // Measure dimensions ONLY when tooltip content changes (never on x/y mousemove!)
  React.useLayoutEffect(() => {
    if (!tooltip) {
      if (size.width !== 0 || size.height !== 0) {
        setSize({ width: 0, height: 0 });
      }
      return;
    }
    if (tooltipRef.current) {
      const rect = tooltipRef.current.getBoundingClientRect();
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      if (nextW !== size.width || nextH !== size.height) {
        setSize({ width: nextW, height: nextH });
      }
    }
  }, [Boolean(tooltip), title, subtitle, variant, noIcon, icon, normalFont, content]);

  if (!tooltip) return null;
  if (window.innerWidth < 768) return null;

  const { x, y, align = 'center', vAlign = 'top' } = tooltip;

  const isDanger = variant === 'danger';
  const isInfo = variant === 'info';
  const isAccent = variant === 'accent';
  const isWarning = variant === 'warning';

  let variantStyle: React.CSSProperties = {};
  let textColorClass = 'text-[var(--text)]';
  let iconColorClass = 'text-[var(--accent)]';
  let defaultIconName = t('icon_info', 'info');

  if (isDanger) {
    variantStyle = {
      borderColor: 'color-mix(in srgb, var(--danger) 55%, var(--glass-dropdown-border-top, rgba(255,255,255,0.28)))',
    };
    textColorClass = 'theme-text-danger';
    iconColorClass = 'theme-text-danger';
    defaultIconName = t('icon_error', 'error');
  } else if (isInfo) {
    variantStyle = {
      borderColor: 'color-mix(in srgb, #3b82f6 55%, var(--glass-dropdown-border-top, rgba(255,255,255,0.28)))',
    };
    textColorClass = 'text-[#3b82f6]';
    iconColorClass = 'text-[#3b82f6]';
    defaultIconName = t('icon_info', 'info');
  } else if (isAccent) {
    variantStyle = {
      borderColor: 'color-mix(in srgb, var(--accent) 55%, var(--glass-dropdown-border-top, rgba(255,255,255,0.28)))',
    };
    textColorClass = 'theme-text-accent';
    iconColorClass = 'theme-text-accent';
    defaultIconName = t('icon_auto_awesome', 'auto_awesome');
  } else if (isWarning) {
    variantStyle = {
      borderColor: 'color-mix(in srgb, var(--warning) 55%, var(--glass-dropdown-border-top, rgba(255,255,255,0.28)))',
    };
    textColorClass = 'text-[var(--warning)]';
    iconColorClass = 'text-[var(--warning)]';
    defaultIconName = t('icon_warning', 'warning');
  }

  const iconName = icon || defaultIconName;

  let finalLeft = x;
  let finalTop = y;

  if (align === 'center') {
    finalLeft -= size.width / 2;
  } else if (align === 'right') {
    finalLeft -= size.width;
  }

  if (vAlign === 'top') {
    finalTop -= size.height;
  }

  // Prevent rendering off-screen (basic padding)
  const padding = 12;
  if (finalLeft < padding) finalLeft = padding;
  if (finalLeft + size.width > window.innerWidth - padding && size.width > 0) {
    finalLeft = window.innerWidth - size.width - padding;
  }
  if (finalTop < padding) finalTop = padding;
  if (finalTop + size.height > window.innerHeight - padding && size.height > 0) {
    finalTop = window.innerHeight - size.height - padding;
  }

  // Keep tooltips clear of the native child Webview HWND (#side-panel-browser-container), which composites above all DOM z-indices
  if (size.width > 0 && size.height > 0) {
    const browserEl = document.getElementById('side-panel-browser-container');
    if (browserEl && window.getComputedStyle(browserEl).visibility !== 'hidden') {
      const bRect = browserEl.getBoundingClientRect();
      if (bRect.width > 80 && bRect.height > 80) {
        const overlapsX = finalLeft + size.width > bRect.left - 4 && finalLeft < bRect.right + 4;
        const overlapsY = finalTop + size.height > bRect.top - 4 && finalTop < bRect.bottom + 4;
        if (overlapsX && overlapsY && y <= bRect.top + 24) {
          finalTop = Math.max(4, bRect.top - size.height - 6);
        }
      }
    }
  }

  const roundedLeft = Math.round(finalLeft);
  const roundedTop = Math.round(finalTop);

  const portalRoot = document.getElementById('sa-portals') || document.body;

  return createPortal(
    <div
      id="sa-tooltip-portal"
      className="fixed inset-0 pointer-events-none"
      style={{ zIndex: 2147483647 }}
    >
      <div
        className="absolute top-0 left-0 pointer-events-none will-change-transform"
        style={{
          transform: `translate3d(${roundedLeft}px, ${roundedTop}px, 0)`,
          opacity: size.width === 0 ? 0 : 1,
        } as React.CSSProperties}
      >
        {content ? (
          <div
            ref={tooltipRef}
            style={variantStyle}
            className="sa-tooltip-glass flex flex-col items-start justify-center px-3 py-1.5 max-w-[360px] w-max relative overflow-hidden"
          >
            <div className="relative z-10 w-full">{content}</div>
          </div>
        ) : (() => {
          const titleStr = typeof title === 'string' ? title.trim() : '';
          const rawSubStr = typeof subtitle === 'string' ? subtitle.trim() : '';
          const subtitleLines = rawSubStr
            ? rawSubStr
                .split(/\r?\n|\s+\|\s+/)
                .flatMap((line) => line.split(/\s+•\s+/))
                .map((l) => l.trim())
                .filter(Boolean)
                .map((line, idx) => {
                  if (idx === 0 && titleStr) {
                    const lowLine = line.toLowerCase();
                    const lowTitle = titleStr.toLowerCase();
                    if (lowLine.startsWith(`${lowTitle}:`)) {
                      return line.slice(titleStr.length + 1).trim();
                    }
                  }
                  return line;
                })
                .filter(Boolean)
            : [];

          return (
            <div
              ref={tooltipRef}
              style={variantStyle}
              className="sa-tooltip-glass flex flex-col items-start justify-center px-3.5 py-2.5 max-w-[340px] max-h-[220px] w-max relative overflow-hidden"
            >
              <div className="relative z-10 flex flex-col items-start gap-1.5 w-full overflow-hidden">
                {title && (
                  <div
                    className={`${
                      normalFont
                        ? 'text-xs font-semibold'
                        : 'text-[11.5px] font-bold tracking-wide'
                    } flex items-start text-left gap-2 whitespace-normal leading-snug w-full ${textColorClass}`}
                  >
                    {!noIcon && (
                      <span
                        className={`material-symbols-outlined !text-[15px] shrink-0 mt-[1px] ${iconColorClass}`}
                      >
                        {iconName}
                      </span>
                    )}
                    <span className="break-words min-w-0 line-clamp-2">
                      {typeof title === 'string' ? renderTextWithIcons(title) : title}
                    </span>
                  </div>
                )}
                {subtitleLines.length > 0 ? (
                  <div
                    className={`${
                      title
                        ? 'pt-1.5 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]'
                        : ''
                    } flex flex-col gap-1 w-full text-left no-text-case max-h-[160px] overflow-hidden`}
                  >
                    {subtitleLines.slice(0, MAX_TOOLTIP_LINES).map((rawLine, idx) => {
                      const line = truncateTooltipLine(rawLine);
                      const kvMatch = line.match(/^([^:]{2,26}):\s+(.+)$/);
                      return (
                        <div
                          key={idx}
                          className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed break-words line-clamp-3"
                        >
                          {kvMatch ? (
                            <>
                              <span className="font-bold text-[var(--text)] opacity-90">
                                {renderTextWithIcons(kvMatch[1])}:
                              </span>{' '}
                              <span>{renderTextWithIcons(kvMatch[2])}</span>
                            </>
                          ) : (
                            renderTextWithIcons(line)
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : subtitle && typeof subtitle !== 'string' ? (
                  <div className="pt-1.5 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[11px] font-medium text-[var(--subtext)] text-left w-full leading-relaxed break-words no-text-case max-h-[160px] overflow-hidden">
                    {subtitle}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })()}
      </div>
    </div>,
    portalRoot
  );
}
