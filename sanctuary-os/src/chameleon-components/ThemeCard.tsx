import React from 'react';
import { useLexicon } from '../LexiconContext';
import { getLuminance, resolveThemeThumbnailUrl } from './ChameleonShared';
import { DEFAULT_CORE_THEMES, computeGlassOpticalVars } from '../ThemeContext';
import { UniversalCard } from '../components/universal/UniversalCard';
import {
  isScriptExtension,
  getExtensionRegex,
  VAULT_CHIP_CLASS,
  filterBlueprintModArtifacts,
} from '../shared';
import { useStore } from '../store';
import { useTooltipStore } from '../store/tooltipStore';
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from '../shared-components/ContextMenu';

export function resolveThemePreviewData(raw: any): any {
  if (!raw) return DEFAULT_CORE_THEMES.architect;
  let inner: any = { ...raw };
  if (typeof raw.json_data === 'string') {
    try {
      inner = { ...raw, ...JSON.parse(raw.json_data) };
    } catch {
      inner = { ...raw };
    }
  } else if (raw.json_data && typeof raw.json_data === 'object') {
    inner = { ...raw, ...raw.json_data };
  } else if (raw.theme_data && typeof raw.theme_data === 'object') {
    inner = { ...raw, ...raw.theme_data };
  }
  if (raw.name) {
    inner.name = raw.name;
  }

  const isLightMode =
    String(inner.theme_mode || '').toLowerCase() === 'light' ||
    (inner.bg && inner.bg !== 'transparent' && getLuminance(inner.bg) >= 0.5);
  const baseDefaults = isLightMode ? DEFAULT_CORE_THEMES.radiant : DEFAULT_CORE_THEMES.architect;

  if (!inner.bg && !inner.accent) {
    const rawName = String(inner.name || inner.id || '').toLowerCase().trim();
    const matchedBuiltin = Object.entries(DEFAULT_CORE_THEMES).find(
      ([k, v]: [string, any]) =>
        k.toLowerCase() === rawName ||
        String(v?.name || '').toLowerCase() === rawName ||
        (rawName.length > 2 && rawName.includes(k.toLowerCase()))
    );
    if (matchedBuiltin) {
      inner = { ...(matchedBuiltin[1] as any), ...inner };
    } else {
      inner = { ...baseDefaults, ...inner };
    }
  } else {
    const { bgImage: _defaultBgImg, name: _defaultName, ...opticalDefaults } = baseDefaults;
    inner = { ...opticalDefaults, ...inner };
  }
  return inner;
}

const BANNER_THUMB_CACHE = new Map<string, string>();
const BANNER_THUMB_PENDING = new Map<string, Set<(thumbUrl: string) => void>>();
const BANNER_THUMB_QUEUE: string[] = [];
let bannerThumbQueueTimer = 0;
let bannerThumbWorkerBusy = false;

function pumpBannerThumbQueue() {
  if (bannerThumbWorkerBusy || BANNER_THUMB_QUEUE.length === 0) return;
  const nextUrl = BANNER_THUMB_QUEUE.shift();
  if (!nextUrl) return;
  const listeners = BANNER_THUMB_PENDING.get(nextUrl);
  if (!listeners || listeners.size === 0) {
    if (BANNER_THUMB_QUEUE.length > 0) {
      bannerThumbQueueTimer = window.setTimeout(pumpBannerThumbQueue, 32);
    }
    return;
  }

  bannerThumbWorkerBusy = true;
  const finish = (finalUrl: string) => {
    BANNER_THUMB_CACHE.set(nextUrl, finalUrl);
    const activeListeners = BANNER_THUMB_PENDING.get(nextUrl);
    if (activeListeners) {
      activeListeners.forEach((cb) => cb(finalUrl));
      BANNER_THUMB_PENDING.delete(nextUrl);
    }
    bannerThumbWorkerBusy = false;
    if (BANNER_THUMB_QUEUE.length > 0) {
      bannerThumbQueueTimer = window.setTimeout(pumpBannerThumbQueue, 24);
    }
  };

  const encodeSourceToThumb = (source: CanvasImageSource, nw: number, nh: number) => {
    try {
      if (nw > 420 || nh > 220) {
        const tw = 384;
        const th = 216;
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const srcAspect = nw / Math.max(1, nh);
          const dstAspect = tw / th;
          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          if (srcAspect > dstAspect) {
            sw = nh * dstAspect;
            sx = (nw - sw) * 0.5;
          } else {
            sh = nw / dstAspect;
            sy = (nh - sh) * 0.5;
          }
          ctx.drawImage(source, sx, sy, sw, sh, 0, 0, tw, th);
          if ('close' in source && typeof (source as ImageBitmap).close === 'function') {
            (source as ImageBitmap).close();
          }
          if (typeof canvas.toBlob === 'function') {
            canvas.toBlob(
              (blob) => {
                if (blob) {
                  finish(URL.createObjectURL(blob));
                } else {
                  finish(nextUrl);
                }
              },
              'image/jpeg',
              0.84
            );
            return;
          }
        }
      }
    } catch {
      // Cross-origin or unsupported canvas readback: keep raw URL cached
    }
    if ('close' in source && typeof (source as ImageBitmap).close === 'function') {
      (source as ImageBitmap).close();
    }
    finish(nextUrl);
  };

  // Prefer worker-thread createImageBitmap decoding for blob:/data:/https: custom wallpapers so 4K custom PNGs never decode on the main thread
  if (
    typeof createImageBitmap === 'function' &&
    (nextUrl.startsWith('blob:') || nextUrl.startsWith('data:') || nextUrl.startsWith('https://'))
  ) {
    fetch(nextUrl)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b))
      .then((bmp) => encodeSourceToThumb(bmp, bmp.width || 0, bmp.height || 0))
      .catch(() => {
        finish(nextUrl);
      });
    return;
  }

  const img = new Image();
  if (/^https?:\/\//i.test(nextUrl)) {
    img.crossOrigin = 'anonymous';
  }
  img.decoding = 'async';
  img.onload = () => encodeSourceToThumb(img, img.naturalWidth || 0, img.naturalHeight || 0);
  img.onerror = () => {
    BANNER_THUMB_PENDING.delete(nextUrl);
    bannerThumbWorkerBusy = false;
    if (BANNER_THUMB_QUEUE.length > 0) {
      bannerThumbQueueTimer = window.setTimeout(pumpBannerThumbQueue, 16);
    }
  };
  img.src = nextUrl;
}

function scheduleBannerThumbWork() {
  if (bannerThumbQueueTimer) return;
  bannerThumbQueueTimer = window.setTimeout(() => {
    bannerThumbQueueTimer = 0;
    pumpBannerThumbQueue();
  }, 16);
}

function useCachedBannerThumb(rawUrl: string | null | undefined, expanded: boolean): string | null {
  const mappedUrl = React.useMemo(() => {
    if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    const trimmed = rawUrl.trim();
    return expanded ? trimmed : resolveThemeThumbnailUrl(trimmed);
  }, [rawUrl, expanded]);

  const isPrebuiltThumb = Boolean(mappedUrl && mappedUrl.startsWith('/themes/thumbs/'));
  const needsDownscale = Boolean(mappedUrl && !expanded && !isPrebuiltThumb);

  const [resolvedUrl, setResolvedUrl] = React.useState<string | null>(() => {
    if (!mappedUrl) return null;
    if (!needsDownscale) return mappedUrl;
    // Never mount raw multi-MB 4K custom wallpapers inside a 320x128 card while awaiting the worker thumbnail
    return BANNER_THUMB_CACHE.get(mappedUrl) || null;
  });

  React.useEffect(() => {
    if (!mappedUrl) {
      setResolvedUrl(null);
      return;
    }
    if (!needsDownscale) {
      setResolvedUrl(mappedUrl);
      return;
    }
    const cached = BANNER_THUMB_CACHE.get(mappedUrl);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }
    setResolvedUrl(null);

    let cancelled = false;
    const onReady = (thumb: string) => {
      if (!cancelled) setResolvedUrl(thumb);
    };

    const existingListeners = BANNER_THUMB_PENDING.get(mappedUrl);
    if (existingListeners) {
      existingListeners.add(onReady);
      return () => {
        cancelled = true;
        existingListeners.delete(onReady);
      };
    }

    const listeners = new Set<(thumbUrl: string) => void>([onReady]);
    BANNER_THUMB_PENDING.set(mappedUrl, listeners);
    BANNER_THUMB_QUEUE.push(mappedUrl);
    scheduleBannerThumbWork();

    return () => {
      cancelled = true;
      listeners.delete(onReady);
    };
  }, [mappedUrl, needsDownscale]);

  return needsDownscale ? resolvedUrl : mappedUrl;
}

export const DynamicThemePreviewBanner = React.memo(function DynamicThemePreviewBanner({
  data: rawData,
  heightClass = 'h-32',
  insetTopClass = 'top-11',
  expanded = false,
  children,
}: {
  data: any;
  heightClass?: string;
  insetTopClass?: string;
  expanded?: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useLexicon();
  const data = React.useMemo(() => resolveThemePreviewData(rawData), [rawData]);
  const opticalVars = React.useMemo(() => computeGlassOpticalVars(data), [data]);

  const bgHex = data?.bg && data.bg !== 'transparent' ? data.bg : '#060b14';
  const sidebartextHex = data?.sidebartext || data?.text || '#f8fafc';
  const headerTextHex = data?.headerText || data?.text || '#f8fafc';
  const accentHex = data?.accent || '#38bdf8';
  const textHex = data?.text || '#f8fafc';
  const subtextHex = data?.subtext || '#94a3b8';
  const successHex = data?.success || '#10b981';
  const isLight = getLuminance(bgHex) >= 0.5;
  const radiusVal = data?.radius || '1.25rem';

  const hasCustomPreview = Boolean(data?.previewImage && String(data.previewImage).trim() !== '');
  const hasCustomBgThumb = Boolean(
    data?.bgThumb && String(data.bgThumb).trim() !== '' && data.bgThumb !== 'none'
  );
  const hasCustomBgImage = Boolean(
    data?.bgImage && String(data.bgImage).trim() !== '' && data.bgImage !== 'none'
  );
  const isPassthrough =
    !hasCustomPreview &&
    !hasCustomBgImage &&
    !hasCustomBgThumb &&
    (data?.bg === 'transparent' || Boolean(data?.transparentWindow));
  const rawBgImageUrl = hasCustomPreview
    ? data.previewImage
    : !expanded && hasCustomBgThumb
      ? data.bgThumb
      : hasCustomBgImage
        ? data.bgImage
        : hasCustomBgThumb
          ? data.bgThumb
          : data?.image_url &&
              String(data.image_url).trim() !== '' &&
              !String(data.image_url).includes('placeholder')
            ? data.image_url
            : null;

  const [useRawFallback, setUseRawFallback] = React.useState(false);
  const [imgFailed, setImgFailed] = React.useState(false);
  React.useEffect(() => {
    setUseRawFallback(false);
    setImgFailed(false);
  }, [rawBgImageUrl]);
  const thumbBgImageUrl = useCachedBannerThumb(
    imgFailed ? null : rawBgImageUrl,
    expanded || useRawFallback
  );
  const bgImageUrl = imgFailed ? null : thumbBgImageUrl;

  const hasOrbs =
    Boolean(data?.ambientOrb) ||
    (Array.isArray(data?.volumetricOrbs) && data.volumetricOrbs.length > 0);

  const bgGradient = isPassthrough
    ? `radial-gradient(circle at 20% 20%, ${accentHex}38 0%, transparent 55%), radial-gradient(circle at 80% 80%, ${successHex}28 0%, transparent 55%), linear-gradient(45deg, rgba(255,255,255,0.04) 25%, transparent 25%, transparent 75%, rgba(255,255,255,0.04) 75%, rgba(255,255,255,0.04)), linear-gradient(45deg, rgba(255,255,255,0.04) 25%, transparent 25%, transparent 75%, rgba(255,255,255,0.04) 75%, rgba(255,255,255,0.04))`
    : !bgImageUrl &&
      data?.bgGradient &&
      data.bgGradient !== 'none' &&
      data.bgGradient !== 'transparent' &&
      data.bgGradient !== data.bg
      ? data.bgGradient
      : !bgImageUrl && hasOrbs
        ? `radial-gradient(circle at 82% 18%, ${accentHex}42 0%, transparent 58%), radial-gradient(circle at 18% 88%, ${successHex}28 0%, transparent 55%)`
        : 'none';

  // Use uniform 1px borders + flat glass fills when !expanded so Chromium/Skia uses its 10x faster hardware drawRRect primitive instead of 4-quadrant border clip tessellation & Gaussian blur shadows across hundreds of inner tiles
  const miniPanelStyle: React.CSSProperties = expanded
    ? {
        backgroundColor: opticalVars['--glass-base-fill'],
        backgroundImage: `${opticalVars['--glass-meniscus-top']}, ${opticalVars['--glass-sheen']}`,
        borderTop: `1px solid ${opticalVars['--glass-border-top']}`,
        borderLeft: `1px solid ${opticalVars['--glass-border-left']}`,
        borderRight: `1px solid ${opticalVars['--glass-border-right']}`,
        borderBottom: `1px solid ${opticalVars['--glass-border-bottom']}`,
        boxShadow: `${opticalVars['--glass-inset-highlight']}, 0 6px 16px rgba(0,0,0,0.22)`,
        borderRadius: `calc(${radiusVal} * 0.52)`,
      }
    : {
        backgroundColor: opticalVars['--glass-base-fill'],
        border: `1px solid ${opticalVars['--glass-border-top']}`,
        borderRadius: `calc(${radiusVal} * 0.52)`,
      };

  const miniSurfaceStyle: React.CSSProperties = expanded
    ? {
        backgroundColor: opticalVars['--glass-card-icon-bg'],
        borderTop: `1px solid ${opticalVars['--glass-border-top']}`,
        borderLeft: `1px solid ${opticalVars['--glass-border-left']}`,
        borderRight: `1px solid ${opticalVars['--glass-surface-border']}`,
        borderBottom: `1px solid ${opticalVars['--glass-surface-border']}`,
        boxShadow: opticalVars['--glass-surface-inset-highlight'],
        borderRadius: `calc(${radiusVal} * 0.36)`,
      }
    : {
        backgroundColor: opticalVars['--glass-card-icon-bg'],
        border: `1px solid ${opticalVars['--glass-surface-border']}`,
        borderRadius: `calc(${radiusVal} * 0.36)`,
      };

  return (
    <div
      className={`w-full ${heightClass} relative overflow-hidden select-none`}
      style={{
        contain: 'layout paint',
        backgroundColor: isPassthrough ? 'rgba(6, 11, 20, 0.32)' : bgHex,
        backgroundImage: bgGradient,
        ...(isPassthrough
          ? {
            backgroundPosition: '0 0, 0 0, 0 0, 8px 8px',
            backgroundSize: '100% 100%, 100% 100%, 16px 16px, 16px 16px',
          }
          : {}),
        fontFamily: data?.fontFamily || 'Inter, sans-serif',
      }}
    >
      {bgImageUrl && (
        <img
          src={bgImageUrl}
          alt=""
          draggable={false}
          onError={() => {
            if (!useRawFallback && bgImageUrl !== rawBgImageUrl && rawBgImageUrl) {
              setUseRawFallback(true);
            } else {
              setImgFailed(true);
            }
          }}
          className="absolute inset-0 w-full h-full object-cover object-center"
          decoding="async"
        />
      )}

      {/* Subtle ambient vignette so overlaid badges & mini-OS chrome pop */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: isLight
            ? 'linear-gradient(180deg, rgba(255,255,255,0.04) 0%, rgba(15,23,42,0.10) 100%)'
            : 'linear-gradient(180deg, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.28) 100%)',
        }}
      />

      {/* Miniature Public Sanctuary OS Workspace Preview */}
      {!hasCustomPreview && (
        <div
          className={`absolute inset-x-3 ${insetTopClass} bottom-2.5 flex gap-2 pointer-events-none z-10`}
        >
          {/* Mini Floating Public Sidebar */}
          <div
            className={`${expanded ? 'w-16' : 'w-14'} h-full flex flex-col justify-between p-1.5 shrink-0`}
            style={{
              ...miniPanelStyle,
              backgroundColor: opticalVars['--glass-sidebar-bg'],
            }}
          >
            <div className="flex flex-col gap-1">
              {/* Brand Pill (Sanctuary OS) */}
              <div
                className="w-full h-3.5 px-1 flex items-center gap-1"
                style={miniSurfaceStyle}
              >
                {expanded ? (
                  <span
                    className="material-symbols-outlined !text-[8px] leading-none shrink-0"
                    style={{ color: accentHex }}
                  >
                    {t('icon_shield', 'shield')}
                  </span>
                ) : (
                  <span
                    className="w-1.5 h-1.5 rounded-sm shrink-0"
                    style={{ backgroundColor: accentHex }}
                  />
                )}
                <div
                  className="w-6 h-1 rounded-full opacity-90"
                  style={{ backgroundColor: sidebartextHex }}
                />
              </div>
              {/* Active Public Nav Item: Command Center */}
              <div
                className="w-full h-3.5 px-1 flex items-center gap-1"
                style={
                  expanded
                    ? {
                        backgroundColor: opticalVars['--glass-nav-active-bg'],
                        backgroundImage: opticalVars['--glass-nav-active-sheen'],
                        borderTop: `1px solid ${opticalVars['--glass-nav-active-border-top']}`,
                        borderLeft: `1px solid ${opticalVars['--glass-nav-active-border-left']}`,
                        borderRight: `1px solid ${opticalVars['--glass-nav-active-border-right']}`,
                        borderBottom: `1px solid ${opticalVars['--glass-nav-active-border-bottom']}`,
                        boxShadow: opticalVars['--glass-nav-active-shadow'],
                        borderRadius: `calc(${radiusVal} * 0.34)`,
                      }
                    : {
                        backgroundColor: opticalVars['--glass-nav-active-bg'],
                        border: `1px solid ${opticalVars['--glass-nav-active-border-top']}`,
                        borderRadius: `calc(${radiusVal} * 0.34)`,
                      }
                }
              >
                {expanded ? (
                  <span
                    className="material-symbols-outlined !text-[8px] leading-none shrink-0"
                    style={{ color: accentHex }}
                  >
                    {t('icon_desktop_windows', 'desktop_windows')}
                  </span>
                ) : (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: accentHex }}
                  />
                )}
                <div
                  className="w-6 h-1 rounded-full opacity-95"
                  style={{ backgroundColor: sidebartextHex }}
                />
              </div>
              {/* Inactive Public Nav Items: Your Vault, The Nexus, Blueprints */}
              {(expanded
                ? [
                    { icon: t('icon_account_balance', 'account_balance'), w: 'w-5', op: 'opacity-70' },
                    { icon: t('icon_hub', 'hub'), w: 'w-4', op: 'opacity-60' },
                    { icon: t('icon_map', 'map'), w: 'w-5', op: 'opacity-50' },
                    { icon: t('icon_podcasts', 'podcasts'), w: 'w-4', op: 'opacity-45' },
                  ]
                : [
                    { icon: '', w: 'w-5', op: 'opacity-70' },
                    { icon: '', w: 'w-4', op: 'opacity-60' },
                    { icon: '', w: 'w-5', op: 'opacity-50' },
                  ]
              ).map((nav, nIdx) => (
                <div key={nIdx} className={`px-1 flex items-center gap-1 ${nav.op}`}>
                  {expanded ? (
                    <span
                      className="material-symbols-outlined !text-[7px] leading-none shrink-0"
                      style={{ color: sidebartextHex }}
                    >
                      {nav.icon}
                    </span>
                  ) : (
                    <span
                      className="w-1 h-1 rounded-full shrink-0 opacity-80"
                      style={{ backgroundColor: sidebartextHex }}
                    />
                  )}
                  <div
                    className={`${nav.w} h-1 rounded-full`}
                    style={{ backgroundColor: subtextHex }}
                  />
                </div>
              ))}
            </div>
            {/* Quick Launch Footer */}
            <div
              className="w-full h-3.5 flex items-center justify-center gap-1"
              style={{
                ...miniSurfaceStyle,
                borderColor: `${successHex}55`,
              }}
            >
              {expanded ? (
                <span
                  className="material-symbols-outlined !text-[7px] leading-none"
                  style={{ color: successHex }}
                >
                  {t('icon_rocket_launch', 'rocket_launch')}
                </span>
              ) : (
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: successHex }}
                />
              )}
              <div
                className="w-5 h-0.5 rounded-full opacity-90"
                style={{ backgroundColor: successHex }}
              />
            </div>
          </div>

          {/* Mini Public Workspace Area */}
          <div className="flex-1 h-full flex flex-col gap-1.5 min-w-0">
            {/* Optional Top Public Header Row (ViewHeader w-fit + ActionPill Search/Filter) */}
            {expanded && (
              <div className="flex items-center justify-between gap-2 shrink-0">
                <div
                  className="px-2 py-1 flex items-center gap-1.5"
                  style={miniPanelStyle}
                >
                  <div
                    className="w-3.5 h-3.5 flex items-center justify-center shrink-0"
                    style={miniSurfaceStyle}
                  >
                    <span
                      className="material-symbols-outlined !text-[8px] leading-none"
                      style={{ color: accentHex }}
                    >
                      {t('icon_desktop_windows', 'desktop_windows')}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <div
                      className="w-10 h-1 rounded-full"
                      style={{ backgroundColor: headerTextHex }}
                    />
                    <div
                      className="w-7 h-0.5 rounded-full opacity-65"
                      style={{ backgroundColor: subtextHex }}
                    />
                  </div>
                </div>

                <div
                  className="px-2 py-1 flex items-center gap-1.5"
                  style={miniPanelStyle}
                >
                  <span
                    className="material-symbols-outlined !text-[8px] leading-none"
                    style={{ color: accentHex }}
                  >
                    {t('icon_search', 'search')}
                  </span>
                  <div
                    className="w-7 h-0.5 rounded-full opacity-60"
                    style={{ backgroundColor: subtextHex }}
                  />
                  <span
                    className="material-symbols-outlined !text-[8px] leading-none opacity-80"
                    style={{ color: accentHex }}
                  >
                    {t('icon_tune', 'tune')}
                  </span>
                </div>
              </div>
            )}

            {/* Mini Public 3-Tile StatTileCarousel Row */}
            <div className="grid grid-cols-3 gap-1.5 shrink-0">
              {[
                { icon: expanded ? t('icon_verified', 'verified') : '', color: successHex, w: 'w-3.5' },
                { icon: expanded ? t('icon_account_balance', 'account_balance') : '', color: textHex, w: 'w-5' },
                { icon: expanded ? t('icon_hub', 'hub') : '', color: accentHex, w: 'w-4' },
              ].map((tile, tIdx) => (
                <div
                  key={tIdx}
                  className="px-1.5 py-1 flex items-center gap-1.5 min-w-0"
                  style={miniPanelStyle}
                >
                  <div
                    className="w-3.5 h-3.5 flex items-center justify-center shrink-0"
                    style={miniSurfaceStyle}
                  >
                    {expanded ? (
                      <span
                        className="material-symbols-outlined !text-[8px] leading-none"
                        style={{ color: tile.color }}
                      >
                        {tile.icon}
                      </span>
                    ) : (
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: tile.color }}
                      />
                    )}
                  </div>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <div
                      className="w-4 h-0.5 rounded-full opacity-60"
                      style={{ backgroundColor: subtextHex }}
                    />
                    <div
                      className={`${tile.w} h-1 rounded-full`}
                      style={{ backgroundColor: tIdx === 2 ? accentHex : textHex }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Mini Public 2-Column Sanctuary Cards Grid */}
            <div className="flex-1 grid grid-cols-2 gap-1.5 min-h-0">
              {[
                {
                  icon: expanded ? t('icon_extension', 'extension') : '',
                  statusColor: successHex,
                  titleW: 'w-10',
                  subW: 'w-6',
                },
                {
                  icon: expanded ? t('icon_map', 'map') : '',
                  statusColor: accentHex,
                  titleW: 'w-9',
                  subW: 'w-5',
                },
              ].map((card, cIdx) => (
                <div
                  key={cIdx}
                  className="p-1.5 flex flex-col justify-between gap-1 min-w-0 overflow-hidden"
                  style={miniPanelStyle}
                >
                  <div className="flex items-start justify-between gap-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div
                        className="w-4 h-4 flex items-center justify-center shrink-0"
                        style={miniSurfaceStyle}
                      >
                        {expanded ? (
                          <span
                            className="material-symbols-outlined !text-[9px] leading-none"
                            style={{ color: accentHex }}
                          >
                            {card.icon}
                          </span>
                        ) : (
                          <span
                            className="w-1.5 h-1.5 rounded-sm"
                            style={{ backgroundColor: accentHex }}
                          />
                        )}
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div
                          className={`${card.titleW} h-1 rounded-full opacity-95`}
                          style={{ backgroundColor: textHex }}
                        />
                        <div
                          className={`${card.subW} h-0.5 rounded-full opacity-65`}
                          style={{ backgroundColor: subtextHex }}
                        />
                      </div>
                    </div>
                    <div
                      className="px-1 py-0.5 flex items-center gap-0.5 shrink-0"
                      style={miniSurfaceStyle}
                    >
                      <span
                        className="w-1 h-1 rounded-full"
                        style={{ backgroundColor: card.statusColor }}
                      />
                      <div
                        className="w-2.5 h-0.5 rounded-full opacity-80"
                        style={{ backgroundColor: textHex }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    <div
                      className="px-1 py-0.5 flex items-center gap-0.5"
                      style={miniSurfaceStyle}
                    >
                      <div
                        className="w-3.5 h-0.5 rounded-full opacity-75"
                        style={{ backgroundColor: subtextHex }}
                      />
                    </div>
                    <div
                      className="px-1.5 py-0.5 flex items-center gap-0.5"
                      style={miniSurfaceStyle}
                    >
                      {expanded ? (
                        <span
                          className="material-symbols-outlined !text-[7px] leading-none"
                          style={{ color: accentHex }}
                        >
                          {t('icon_download', 'download')}
                        </span>
                      ) : (
                        <span
                          className="w-1 h-1 rounded-full"
                          style={{ backgroundColor: accentHex }}
                        />
                      )}
                      <div
                        className="w-3 h-0.5 rounded-full opacity-90"
                        style={{ backgroundColor: textHex }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {children}
    </div>
  );
});

export const DynamicLexiconPreviewBanner = React.memo(function DynamicLexiconPreviewBanner({
  data,
  heightClass = 'h-32',
  children,
}: {
  data: any;
  heightClass?: string;
  children?: React.ReactNode;
}) {
  const { t } = useLexicon();
  const parsed = (() => {
    if (!data) return {};
    if (typeof data.json_data === 'string') {
      try {
        return JSON.parse(data.json_data);
      } catch {
        return {};
      }
    }
    if (data.json_data && typeof data.json_data === 'object') return data.json_data;
    if (data.lexicon_data && typeof data.lexicon_data === 'object') return data.lexicon_data;
    if (typeof data.rawContent === 'string') {
      try {
        return JSON.parse(data.rawContent);
      } catch {
        return {};
      }
    }
    return data;
  })();

  const rawName = String(data?.displayName || data?.name || '').toLowerCase();
  const langLabel = String(parsed?._meta_language || data?.language || 'English');
  const langCode = langLabel.slice(0, 3).toUpperCase();
  const isSanctuary = rawName.includes('sanctuary') || String(data?.lexicon_type || '').toLowerCase().includes('sanctuary');

  const accentColor = isSanctuary ? '#38bdf8' : '#a855f7';

  const samplePairs = [
    {
      id: 'mod',
      icon: t('icon_extension', 'extension'),
      label: t('lex_preview_mod', 'Core Asset'),
      val: parsed?.term_mod || (isSanctuary ? 'Artifact' : 'Mod'),
    },
    {
      id: 'vault',
      icon: t('icon_inventory_2', 'inventory_2'),
      label: t('lex_preview_vault', 'Storage'),
      val: parsed?.term_vault || (isSanctuary ? 'Vault' : 'Library'),
    },
    {
      id: 'blueprint',
      icon: t('icon_map', 'map'),
      label: t('lex_preview_blueprint', 'Collection'),
      val: parsed?.term_blueprint || (isSanctuary ? 'Blueprint' : 'Play Set'),
    },
    {
      id: 'mason',
      icon: t('icon_construction', 'construction'),
      label: t('lex_preview_mason', 'Author'),
      val: parsed?.term_mason || (isSanctuary ? 'Mason' : 'Creator'),
    },
  ];

  return (
    <div
      className={`w-full ${heightClass} relative overflow-hidden select-none`}
      style={{
        background: `radial-gradient(circle at 82% 22%, ${accentColor}2e 0%, transparent 62%), var(--glass-card-banner-bg)`,
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-2.5 flex gap-2 pointer-events-none z-10">
        {/* Mini Language Identity Tile */}
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-1 shrink-0">
          <span
            className="material-symbols-outlined !text-[18px]"
            style={{ color: accentColor }}
          >
            {t('icon_translate', 'translate')}
          </span>
          <span className="text-[10px] font-black tracking-widest uppercase text-[var(--text)] leading-none">
            {langCode}
          </span>
          <span className="text-[7px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
            {langLabel}
          </span>
        </div>

        {/* Mini 2x2 Terminology Token Matrix */}
        <div className="flex-1 h-full grid grid-cols-2 grid-rows-2 gap-1.5 min-w-0">
          {samplePairs.map((pair) => (
            <div
              key={pair.id}
              className="px-3 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col justify-center min-w-0 overflow-hidden"
            >
              <span
                className="text-[7px] font-black uppercase tracking-wider truncate leading-tight flex items-center gap-1"
                style={{ color: accentColor }}
              >
                <span className="material-symbols-outlined !text-[9px] shrink-0">{pair.icon}</span>
                <span className="truncate">{pair.label}</span>
              </span>
              <span className="text-[9px] font-black text-[var(--text)] truncate leading-tight">
                {String(pair.val)}
              </span>
            </div>
          ))}
        </div>
      </div>
      {children}
    </div>
  );
});

export const DynamicBlueprintPreviewBanner = React.memo(function DynamicBlueprintPreviewBanner({
  data,
  heightClass = 'h-32',
  countOverride,
  children,
}: {
  data: any;
  heightClass?: string;
  countOverride?: number;
  children?: React.ReactNode;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const rawArtifactsList: any[] =
    data?.artifacts ||
    data?.originalBlueprint?.artifacts ||
    data?.json_data?.artifacts ||
    data?.mods ||
    [];
  const rawArtifacts = React.useMemo(() => {
    if (!Array.isArray(rawArtifactsList)) return [];
    return filterBlueprintModArtifacts(rawArtifactsList, activeGameSchema);
  }, [rawArtifactsList, activeGameSchema]);
  const modCount =
    typeof countOverride === 'number' ? countOverride : rawArtifacts.length;
  const gameVer =
    data?.game_version ||
    data?.originalBlueprint?.game_version ||
    data?.version ||
    '';

  const rowCount = modCount > 0 ? Math.min(modCount, 2) : 1;
  const previewRows = React.useMemo(
    () =>
      Array.from({ length: rowCount }, (_, idx) => {
        const item = rawArtifacts[idx];
        const rawLabel =
          typeof item === 'string'
            ? item
            : item?.displayName || item?.name || item?.filename || '';
        const cleanLabel = rawLabel
          ? String(rawLabel)
              .split(/[\\/]/)
              .pop()!
              .replace(/\.[^/.]+$/, '')
              .replace(/(?:[\s_-]+|^)v?\d+(?:\.\d+)+[a-zA-Z0-9_-]*$/i, '')
              .replace(/[_-]+/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
          : `${t('term_mod', 'Mod')} #0${idx + 1}`;
        const isScript = Boolean(
          (typeof item === 'object' && (item?.isScript || item?.is_script)) ||
            isScriptExtension(String(rawLabel), activeGameSchema)
        );
        return {
          seq: `0${idx + 1}`,
          label: cleanLabel,
          isScript,
          hasReal: Boolean(rawLabel),
        };
      }),
    [rowCount, rawArtifacts, activeGameSchema, t]
  );

  return (
    <div
      className={`w-full ${heightClass} relative overflow-hidden select-none`}
      style={{
        background:
          'radial-gradient(circle at 80% 20%, color-mix(in srgb, var(--accent) 22%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)',
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-3 flex gap-2 pointer-events-none z-10">
        {/* Mini Blueprint Node Summary */}
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0">
          <span className="material-symbols-outlined !text-[16px] text-[var(--accent)]">
            {t('icon_map', 'map')}
          </span>
          <span className="text-[11px] font-black text-[var(--text)] leading-none tabular-nums">
            {modCount}
          </span>
          <span className="text-[7px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
            {gameVer ? `v${String(gameVer).replace(/^v\.?/i, '')}` : t('term_mods', 'Mods')}
          </span>
        </div>

        {/* Crisp 2-Row Liquid Glass Load-Order Console */}
        <div className="flex-1 h-full flex flex-col justify-center gap-1.5 min-w-0">
          {previewRows.map((row) => (
            <div
              key={row.seq}
              className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[9px] font-mono font-black text-[var(--accent)] opacity-85 shrink-0">
                  #{row.seq}
                </span>
                <span
                  className={`text-[10px] font-bold text-[var(--text)] truncate ${row.hasReal ? 'opacity-90' : 'opacity-45'
                    }`}
                >
                  {row.label}
                </span>
              </div>
              <span
                className={`text-[8px] font-mono font-black uppercase tracking-wider shrink-0 ${row.isScript ? 'text-[var(--success)]' : 'text-[var(--subtext)] opacity-75'
                  }`}
              >
                {row.isScript ? t('type_script_short', 'SCRIPT') : t('type_module_short', 'MOD')}
              </span>
            </div>
          ))}
        </div>
      </div>
      {children}
    </div>
  );
});

export function DynamicTemplatePreviewBanner({
  data,
  heightClass = 'h-32',
  children,
}: {
  data: any;
  heightClass?: string;
  children?: React.ReactNode;
}) {
  const { t } = useLexicon();
  const parsed = (() => {
    if (!data) return {};
    try {
      const raw =
        typeof data.json_data === 'string'
          ? JSON.parse(data.json_data)
          : data.json_data || data;
      return Array.isArray(raw) ? raw[0] || {} : raw || {};
    } catch {
      return {};
    }
  })();

  const parserLabel = String(
    parsed?.parser_type ||
    (parsed?.target_file ? String(parsed.target_file).split('.').pop() : '') ||
    'JSON'
  ).toUpperCase();
  const targetFile = String(parsed?.target_file || data?.name || 'settings.cfg')
    .split(/[\\/]/)
    .pop();

  return (
    <div
      className={`w-full ${heightClass} relative overflow-hidden select-none transition-transform duration-500 group-hover/card:scale-[1.02] group-hover:scale-[1.02]`}
      style={{
        background:
          'radial-gradient(circle at 80% 20%, rgba(245, 158, 11, 0.20) 0%, transparent 62%), var(--glass-card-banner-bg)',
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-2.5 flex gap-2 pointer-events-none z-10">
        {/* Mini Workbench Parser Tile */}
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0">
          <span className="material-symbols-outlined !text-[16px] text-[var(--warning)]">
            {t('icon_tune', 'tune')}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] leading-none">
            {parserLabel}
          </span>
          <span className="text-[7px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate max-w-full">
            {targetFile}
          </span>
        </div>

        {/* Mini GUI Controls (Toggles + Slider) */}
        <div className="flex-1 h-full flex flex-col justify-between gap-1 min-w-0">
          <div className="grid grid-cols-2 gap-1 flex-1">
            <div className="px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1">
              <div className="w-8 h-1.5 rounded-full bg-[var(--text)] opacity-75" />
              <div className="w-4 h-2.5 rounded-full bg-[color-mix(in_srgb,var(--success)_35%,transparent)] border border-[var(--success)] flex items-center justify-end px-0.5">
                <div className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
              </div>
            </div>
            <div className="px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-1">
              <div className="w-7 h-1.5 rounded-full bg-[var(--subtext)] opacity-55" />
              <div className="w-4 h-2.5 rounded-full bg-[color-mix(in_srgb,var(--accent)_35%,transparent)] border border-[var(--accent)] flex items-center justify-end px-0.5">
                <div className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
              </div>
            </div>
          </div>

          <div className="flex-1 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-2">
            <div className="w-7 h-1.5 rounded-full bg-[var(--text)] opacity-75 shrink-0" />
            <div className="flex-1 h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text)_15%,transparent)] relative flex items-center">
              <div className="w-2/3 h-full rounded-full bg-[var(--warning)]" />
              <div className="w-2.5 h-2.5 rounded-full bg-[var(--text)] border border-[var(--warning)] shadow-sm -ml-1" />
            </div>
            <span className="text-[7px] font-mono font-black text-[var(--warning)] shrink-0">
              75%
            </span>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

export function DynamicArtifactPreviewBanner({
  data,
  icon,
  compact = false,
  heightClass = 'h-32',
  noTopOverlay = false,
  children,
}: {
  data: any;
  icon?: string;
  compact?: boolean;
  heightClass?: string;
  noTopOverlay?: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useLexicon();

  const rawName = String(
    data?.displayName || data?.name || data?.suggested_name || data?.artifact_name || 'Artifact'
  );
  const extRegex = getExtensionRegex(useStore.getState().activeGameSchema);
  const cleanBaseName = rawName
    .replace(extRegex, '')
    .replace(/_/g, ' ')
    .trim();
  const catStr = String(data?.category_override || data?.category || data?.file_type || data?.type || '').trim();
  const flavors: any[] = Array.isArray(data?.flavors) ? data.flavors : [];
  const moduleCount = Number(
    data?.familyCount || data?._familyChildrenCount || flavors.length || 0
  );
  const isCollection = Boolean(data?.isCollection);
  const isSuite = Boolean(
    data?.isVirtual || data?.isParent || isCollection || moduleCount > 1
  );
  const isScript =
    !isSuite &&
    (isScriptExtension(rawName, useStore.getState().activeGameSchema) ||
      rawName.toLowerCase().includes('script') ||
      catStr.toLowerCase().includes('script'));

  const resolvedIcon =
    icon ||
    (isSuite
      ? t('icon_account_tree', 'account_tree')
      : isScript
        ? t('icon_terminal', 'terminal')
        : t('icon_deployed_code', 'deployed_code'));

  const typeCode = isSuite
    ? t('badge_suite', 'SUITE')
    : isScript
      ? t('scr_short', 'SCR')
      : t('pkg_short', 'PKG');

  const rawVer = String(data?.latest_version || data?.version || data?.local_version || '').trim();
  const isLocalVer = /^(v?\.?local|vv\.?local|local node|unknown|v\.?unknown)$/i.test(rawVer);
  const formatVerBadge = (v: any): string => {
    const s = String(v || '').trim();
    if (!s || /^(v?\.?local|vv\.?local|local node|unknown|v\.?unknown)$/i.test(s)) return t('unknown', 'Unknown');
    const stripped = s.replace(/^v\.?/i, '');
    return /^\d/.test(stripped) ? `v${stripped.slice(0, 7)}` : stripped.slice(0, 8);
  };

  const cleanVer = rawVer
    ? formatVerBadge(rawVer)
    : isCollection
      ? `${moduleCount} ${moduleCount === 1 ? t('term_mod', '{Mod}').toUpperCase() : t('term_mods', '{Mods}').toUpperCase()}`
      : isSuite && moduleCount > 1
        ? `${moduleCount} ${t('pkg_short', 'MOD')}`
        : isScript
          ? t('scr_short_label', 'Script').toUpperCase()
          : (useStore.getState().activeGameSchema?.extensions?.supported?.[0] || t('module', 'Module')).toUpperCase();

  // Category / Role pill
  const categoryLabel = (() => {
    if (catStr && !['mod', 'artifact', 'unknown', 'script'].includes(catStr.toLowerCase())) {
      return catStr;
    }
    if (isSuite) return t('collection', 'Collection');
    if (isScript) return t('scr_short_label', 'Script');
    return t('package', 'Package');
  })();

  // Patch / Version pill
  const patchOrVerLabel = (() => {
    const compatArr = Array.isArray(data?.compatible_versions)
      ? data.compatible_versions
      : Array.isArray(data?.required_versions)
        ? data.required_versions
        : [];
    if (compatArr.length > 0 && compatArr[0]) {
      return formatVerBadge(compatArr[0]);
    }
    if (data?.game_version) {
      return formatVerBadge(data.game_version);
    }
    if (rawVer) {
      return formatVerBadge(rawVer);
    }
    return t('unknown', 'Unknown');
  })();

  // Requirements / Modules pill
  const parseArrLen = (v: any): number => {
    if (!v) return 0;
    if (Array.isArray(v)) return v.filter(Boolean).length;
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (!trimmed || trimmed === '[]' || trimmed === 'null') return 0;
      try {
        const p = JSON.parse(trimmed);
        return Array.isArray(p) ? p.filter(Boolean).length : 1;
      } catch {
        return trimmed.split(',').filter(Boolean).length;
      }
    }
    return 0;
  };
  const dlcCount = parseArrLen(data?.required_packs || data?.required_dlc);
  const depCount = parseArrLen(data?.required_mods || data?.dependencies);

  const scopePill = (() => {
    if (isCollection) {
      return {
        icon: t('icon_inventory_2', 'inventory_2'),
        label: `${moduleCount}`,
        color: moduleCount > 0 ? 'var(--accent)' : 'var(--subtext)',
      };
    }
    if (isSuite && moduleCount >= 1) {
      return {
        icon: t('icon_account_tree', 'account_tree'),
        label: `+${moduleCount}`,
        color: 'var(--accent)',
      };
    }
    if (dlcCount > 0) {
      return {
        icon: t('icon_extension', 'extension'),
        label: `${dlcCount} ${t('dlc_short', 'DLC')}`,
        color: 'var(--warning)',
      };
    }
    if (depCount > 0) {
      return {
        icon: t('icon_hub', 'hub'),
        label: `${depCount} ${t('req_short', 'REQ')}`,
        color: 'var(--accent)',
      };
    }
    const isLocalLabel =
      isLocalVer ||
      !rawVer ||
      patchOrVerLabel.toLowerCase() === t('source_local', 'Local').toLowerCase() ||
      patchOrVerLabel.toLowerCase() === 'local';
    return {
      icon: isLocalLabel ? '' : t('icon_check_circle', 'check_circle'),
      label: patchOrVerLabel,
      color: 'var(--success)',
    };
  })();

  // Bottom context bar: sub-modules for suites, folder/file/creator for single mods
  const bottomLeftText = (() => {
    if (isSuite && flavors.length > 0) {
      return flavors
        .slice(0, 2)
        .map((f: any) =>
          String(f.displayName || f.name || f.id || '')
            .replace(extRegex, '')
            .replace(/_/g, ' ')
            .trim()
        )
        .filter(Boolean)
        .join(' • ');
    }
    if (isCollection) {
      return t('cc_no_assets_in_set', 'No assets in collection');
    }
    const folderStr = String(data?.subfolder || data?.folder || '').trim();
    if (folderStr && folderStr !== '/' && folderStr !== '.') {
      return folderStr.replace(/^[\\/]+/, '');
    }
    return cleanBaseName;
  })();

  const bottomRightText = (() => {
    if (isSuite && moduleCount > 2) {
      return `+${moduleCount - 2}`;
    }
    const creator = String(data?.author || data?.master_author || data?.creator_name || '').trim();
    if (creator && !creator.toLowerCase().includes('unknown')) {
      return creator.slice(0, 14);
    }
    if (isCollection) {
      return t('collection', 'Collection').slice(0, 14);
    }
    return isScript ? t('scr_short', 'SCR') : t('pkg_short', 'PKG');
  })();

  const accentColorVar = isScript ? 'var(--success)' : 'var(--accent)';
  const radialGlow = isSuite
    ? 'radial-gradient(circle at 82% 20%, rgba(139, 92, 246, 0.22) 0%, transparent 62%)'
    : isScript
      ? 'radial-gradient(circle at 82% 20%, rgba(16, 185, 129, 0.20) 0%, transparent 62%)'
      : 'radial-gradient(circle at 82% 20%, rgba(56, 189, 248, 0.18) 0%, transparent 62%)';

  return (
    <div
      className={`w-full ${heightClass} relative overflow-hidden select-none transition-transform duration-500 group-hover/card:scale-[1.02] group-hover:scale-[1.02]`}
      style={{
        background: `${radialGlow}, var(--glass-card-banner-bg)`,
      }}
    >
      {/* Subtle ambient watermark glyph */}
      <span
        className="material-symbols-outlined absolute -right-2 -bottom-3 !text-[72px] opacity-[0.04] pointer-events-none select-none rotate-[-10deg]"
        style={{ color: accentColorVar }}
      >
        {resolvedIcon}
      </span>

      <div
        className={`absolute inset-x-3 ${
          noTopOverlay
            ? compact
              ? 'top-1/2 -translate-y-1/2 h-11'
              : 'top-1/2 -translate-y-1/2 h-14'
            : compact
              ? 'top-[52px] h-11'
              : 'top-[56px] h-[52px]'
        } flex items-stretch gap-2 pointer-events-none z-10`}
      >
        {/* Left Artifact Identity Tile (1:1 Square) */}
        <div
          className={`${compact ? 'w-11 h-11 rounded-lg' : 'w-14 h-14 rounded-xl'
            } glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1 gap-0.5 shrink-0`}
        >
          <span
            className={`material-symbols-outlined ${compact ? '!text-[14px]' : '!text-[16px]'}`}
            style={{ color: accentColorVar }}
          >
            {resolvedIcon}
          </span>
          <span className="text-[8.5px] font-black uppercase tracking-wider text-[var(--text)] leading-none mt-0.5">
            {typeCode}
          </span>
          {!compact && (
            <span className="text-[6.5px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate max-w-full">
              {cleanVer}
            </span>
          )}
        </div>

        {/* Right Mod Info Stack */}
        <div className="flex-1 h-full flex flex-col justify-between gap-1 min-w-0">
          {/* Row 1: Category (flex-1) + Scope/Version Badge (shrink-0) */}
          <div className="flex items-stretch gap-1 flex-1 min-h-0">
            <div className="flex-1 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-1.5 min-w-0">
              <span
                className="material-symbols-outlined !text-[10px] shrink-0"
                style={{ color: accentColorVar }}
              >
                {t('icon_category', 'category')}
              </span>
              <span className="text-[7.5px] font-black uppercase tracking-wider text-[var(--text)] opacity-90 truncate">
                {categoryLabel}
              </span>
            </div>

            <div className="shrink-0 max-w-[46%] px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center gap-1 min-w-0">
              {scopePill.icon && (
                <span
                  className="material-symbols-outlined !text-[10px] shrink-0"
                  style={{ color: scopePill.color }}
                >
                  {scopePill.icon}
                </span>
              )}
              <span className="text-[7px] font-mono font-black uppercase tracking-wider text-[var(--text)] opacity-90 truncate">
                {scopePill.label}
              </span>
            </div>
          </div>

          {/* Row 2: Sub-modules / Folder / Creator Readout */}
          <div className="flex-1 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="material-symbols-outlined !text-[10px] opacity-80 shrink-0"
                style={{ color: accentColorVar }}
              >
                {isSuite
                  ? t('icon_account_tree', 'account_tree')
                  : t('icon_folder', 'folder')}
              </span>
              <span className="text-[7.5px] font-bold text-[var(--text)] opacity-85 truncate">
                {bottomLeftText}
              </span>
            </div>
            <span className="text-[7px] font-mono font-black uppercase tracking-wider text-[var(--subtext)] opacity-80 shrink-0">
              {bottomRightText}
            </span>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

let cardBtnTooltipTimer: ReturnType<typeof setTimeout> | null = null;

function showCardActionTooltip(
  e: React.MouseEvent<HTMLElement>,
  title: string,
  variant: 'accent' | 'danger' = 'accent'
) {
  if (cardBtnTooltipTimer) clearTimeout(cardBtnTooltipTimer);
  const el = e.currentTarget;
  cardBtnTooltipTimer = setTimeout(() => {
    cardBtnTooltipTimer = null;
    if (!el.isConnected) return;
    const rect = el.getBoundingClientRect();
    useTooltipStore.getState().setTooltip({
      title,
      variant,
      x: rect.left + rect.width / 2,
      y: rect.bottom + 8,
      align: 'center',
      vAlign: 'bottom',
    });
  }, 260);
}

function hideCardActionTooltip() {
  if (cardBtnTooltipTimer) {
    clearTimeout(cardBtnTooltipTimer);
    cardBtnTooltipTimer = null;
  }
  useTooltipStore.getState().clearTooltip();
}

export const ThemeCard = React.memo(function ThemeCard({ id, data, theme, isDev = false, isFav = false, isCloud = false, isFlagged = false, flagReason = '', isSelected, activeThemeId, setActiveThemeId, onClick, CORE_THEMES, handleOpenThemeEditor, toggleFavoriteTheme, handleExportTheme, setNewThemeName, setEditingThemeId, editingThemeId, newThemeName, renameTheme, confirmDelete, setConfirmDelete, deleteTheme, onDelete }: any) {
  const { t } = useLexicon();
  const raw = data || theme;
  if (!raw) return null;
  const parsedInner = (() => {
    if (raw.bg || raw.accent) return raw;
    if (typeof raw.json_data === "string") {
      try {
        return JSON.parse(raw.json_data);
      } catch {
        return raw;
      }
    }
    if (raw.json_data && typeof raw.json_data === "object") return raw.json_data;
    if (raw.theme_data && typeof raw.theme_data === "object") return raw.theme_data;
    return raw;
  })();
  const resolvedData = {
    ...parsedInner,
    name: parsedInner?.name || raw?.name || id,
  };
  const resolvedDelete = deleteTheme || onDelete;
  const isActive = typeof isSelected === "boolean" ? isSelected : activeThemeId === id;

  const getThemeBadge = (themeId: string, themeData: any) => {
    if (themeData.badgeKey) return t(themeData.badgeKey, "Community");
    if (themeData.badge) return themeData.badge;
    if (isCloud) return t("synced", "Synced");
    if (CORE_THEMES && CORE_THEMES[themeId]) return t("badge_sanctuary", "Sanctuary");
    return isDev ? t("badge_sandbox", "Sandbox") : t("badge_custom", "Custom");
  };

  const isDarkMode = getLuminance(resolvedData.bg || "#060b14") < 0.5;
  const modeLabel = isDarkMode ? t("mode_dark", "Dark") : t("mode_light", "Light");
  const badgeLabel = getThemeBadge(id, resolvedData);
  const cardSwatches = [
    resolvedData.bg || "#000000",
    resolvedData.sidebar || resolvedData.bg || "#050914",
    resolvedData.accent || "#38bdf8",
    resolvedData.text || "#f8fafc",
    resolvedData.success || "#10b981",
  ];

  const commitCardRename = () => {
    if (
      newThemeName &&
      newThemeName.trim() !== "" &&
      newThemeName.trim() !== resolvedData.name &&
      renameTheme
    ) {
      renameTheme(id, newThemeName.trim());
    }
    setEditingThemeId?.(null);
  };

  const titleNode = editingThemeId === id && setNewThemeName ? (
    <div
      onClick={e => e.stopPropagation()}
      className="w-full glass-surface rounded-xl px-2.5 py-1 flex items-center gap-2 border border-[color-mix(in_srgb,var(--accent)_48%,rgba(255,255,255,0.34))] shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.32),0_4px_12px_rgba(0,0,0,0.22)] transition-all"
    >
      <span className="material-symbols-outlined !text-[13px] text-[var(--accent)] shrink-0">
        {t("icon_edit", "edit")}
      </span>
      <input
        autoFocus
        value={newThemeName}
        onChange={e => setNewThemeName(e.target.value)}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitCardRename();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setEditingThemeId(null);
          }
        }}
        onBlur={commitCardRename}
        className="flex-1 min-w-0 bg-transparent border-none p-0 text-xs font-black tracking-tight outline-none focus:ring-0 text-[var(--text)] selection:bg-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
      />
      <button
        type="button"
        onMouseDown={e => {
          e.preventDefault();
          e.stopPropagation();
          commitCardRename();
        }}
        className="w-5 h-5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--success)_45%,rgba(255,255,255,0.3))] flex items-center justify-center shrink-0 text-[var(--success)] hover:brightness-125 transition-all cursor-pointer"
      >
        <span className="material-symbols-outlined !text-[12px]">
          {t("icon_check", "check")}
        </span>
      </button>
    </div>
  ) : (
    <span className={isActive ? "text-[var(--accent)]" : ""}>{resolvedData.name}</span>
  );

  return (
    <UniversalCard
      layout="vertical"
      title={titleNode}
      subtitle={isFlagged ? `${t("flagged", "Flagged")} • ${modeLabel}` : `${badgeLabel} • ${modeLabel}`}
      isActive={isActive}
      onClick={() => {
        if (onClick) onClick();
        else if (setActiveThemeId) setActiveThemeId(id);
      }}
      onContextMenu={(e) => {
        const items: SanctuaryContextMenuItem[] = [
          {
            id: 'apply',
            label: isActive
              ? t('selected', 'Selected')
              : t('update_panel_install', 'Apply'),
            icon: isActive
              ? t('icon_check_circle', 'check_circle')
              : t('icon_palette', 'palette'),
            variant: isActive ? 'success' : 'accent',
            onClick: () => {
              if (onClick) onClick();
              else if (setActiveThemeId) setActiveThemeId(id);
            },
          },
        ];
        if (handleOpenThemeEditor) {
          items.push({
            id: 'forge',
            label: t('btn_open_theme_forge', 'Open Theme Forge'),
            icon: t('icon_tune', 'tune'),
            onClick: () => handleOpenThemeEditor(e, id, resolvedData),
          });
        }
        if (!isDev && toggleFavoriteTheme) {
          items.push({
            id: 'favorite',
            label: t('favorite', 'Favorite'),
            icon: t('icon_star', 'star'),
            variant: isFav ? 'warning' : 'default',
            onClick: () => toggleFavoriteTheme(id, e),
          });
        }
        if (setNewThemeName && setEditingThemeId) {
          items.push({
            id: 'rename',
            label: t('edit', 'Edit'),
            icon: t('icon_edit', 'edit'),
            dividerBefore: true,
            onClick: () => {
              setNewThemeName(resolvedData.name);
              setEditingThemeId(id);
            },
          });
        }
        if (handleExportTheme) {
          items.push({
            id: 'export',
            label: t('btn_export', 'Export'),
            icon: t('icon_save', 'save'),
            onClick: () => handleExportTheme(e, resolvedData, isDev),
          });
        }
        if ((!CORE_THEMES || !CORE_THEMES[id]) && !isCloud && resolvedDelete) {
          items.push({
            id: 'delete',
            label: t('delete', 'Delete'),
            icon: t('icon_delete_forever', 'delete_forever'),
            variant: 'danger',
            dividerBefore: true,
            onClick: () => resolvedDelete(id),
          });
        }
        openSanctuaryContextMenu(e, {
          title: String(resolvedData.name || id),
          subtitle: `${badgeLabel} • ${modeLabel}`,
          statusLabel: isActive ? t('active', 'Active') : undefined,
          statusColorClass: isActive ? 'text-[var(--success)]' : undefined,
          icon: t('icon_palette', 'palette'),
          iconColorClass: isActive ? 'text-[var(--success)]' : 'text-[var(--accent)]',
          items,
        });
      }}
      badges={
        <>
          <div className={VAULT_CHIP_CLASS}>
            <div className="flex items-center gap-1">
              {cardSwatches.map((hex, idx) => (
                <span
                  key={idx}
                  className="w-2.5 h-2.5 rounded-full border border-white/30 shadow-xs"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
          <div className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_palette", "palette")}
            </span>
            <span>{badgeLabel}</span>
          </div>
          <div className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
              {isDarkMode ? t("icon_dark_mode", "dark_mode") : t("icon_light_mode", "light_mode")}
            </span>
            <span>{modeLabel}</span>
          </div>
        </>
      }
      imageOverlay={
        <div className="absolute inset-0 z-20">
          <DynamicThemePreviewBanner data={resolvedData} heightClass="h-full">
            <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
              <div className="flex items-center gap-1.5 flex-wrap">
                {isFlagged && (
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                      {t("icon_flag", "flag")}
                    </span>
                    <span>{t("flagged", "Flagged")}</span>
                  </span>
                )}
                {isActive && (
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_check_circle", "check_circle")}
                    </span>
                    <span>{t("selected", "Selected")}</span>
                  </span>
                )}
                {resolvedData.previewImage && (
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_image", "image")}
                    </span>
                    <span>{t("theme_preview_custom_badge", "Custom Cover")}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 opacity-90 group-hover/card:opacity-100 transition-opacity pointer-events-auto" onClick={e => e.stopPropagation()}>
                {!isDev && toggleFavoriteTheme && (
                  <button
                    type="button"
                    onMouseEnter={e => showCardActionTooltip(e, t("favorite", "Favorite"), "accent")}
                    onMouseLeave={hideCardActionTooltip}
                    onClick={e => { hideCardActionTooltip(); e.stopPropagation(); toggleFavoriteTheme(id, e); }}
                    className={`relative w-7 h-7 rounded-lg transition-colors glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] cursor-pointer shadow-sm ${isFav ? 'text-[var(--accent)] border-[var(--accent)]' : 'text-[var(--subtext)] hover:text-[var(--text)]'}`}
                  >
                    <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ fontVariationSettings: isFav ? "'FILL' 1" : "'FILL' 0" }}>{t("icon_star", "star")}</span>
                  </button>
                )}
                {handleExportTheme && (
                  <button
                    type="button"
                    onMouseEnter={e => showCardActionTooltip(e, t("btn_export", "Export"), "accent")}
                    onMouseLeave={hideCardActionTooltip}
                    onClick={e => { hideCardActionTooltip(); e.stopPropagation(); handleExportTheme(e, resolvedData, isDev); }}
                    className="relative w-7 h-7 rounded-lg transition-colors glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] hover:text-[var(--text)] text-[var(--subtext)] cursor-pointer shadow-sm"
                  >
                    <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">{t("icon_save", "save")}</span>
                  </button>
                )}
                {(handleOpenThemeEditor || onClick) && (
                  <button
                    type="button"
                    onMouseEnter={e => showCardActionTooltip(e, t("btn_open_theme_forge", "Open Theme Forge"), "accent")}
                    onMouseLeave={hideCardActionTooltip}
                    onClick={e => {
                      hideCardActionTooltip();
                      e.stopPropagation();
                      if (handleOpenThemeEditor) handleOpenThemeEditor(e, id, resolvedData);
                      else if (onClick) onClick();
                    }}
                    className="relative w-7 h-7 rounded-lg transition-colors glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] theme-text-accent cursor-pointer shadow-sm"
                  >
                    <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">{t("icon_tune", "tune")}</span>
                  </button>
                )}
                {setNewThemeName && setEditingThemeId && (
                  <button
                    type="button"
                    onMouseEnter={e => showCardActionTooltip(e, t("edit", "Edit"), "accent")}
                    onMouseLeave={hideCardActionTooltip}
                    onClick={e => { hideCardActionTooltip(); e.stopPropagation(); setNewThemeName(resolvedData.name); setEditingThemeId(id); }}
                    className="relative w-7 h-7 rounded-lg transition-colors glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] hover:text-[var(--text)] text-[var(--subtext)] cursor-pointer shadow-sm"
                  >
                    <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">{t("icon_edit", "edit")}</span>
                  </button>
                )}
                {(!CORE_THEMES || !CORE_THEMES[id]) && !isCloud && resolvedDelete && setConfirmDelete && (
                  <button
                    type="button"
                    onMouseEnter={e => showCardActionTooltip(e, t("delete", "Delete"), "danger")}
                    onClick={e => { hideCardActionTooltip(); e.stopPropagation(); if (confirmDelete === id) { resolvedDelete(id); setConfirmDelete(false); } else setConfirmDelete(id); }}
                    onMouseLeave={() => { hideCardActionTooltip(); setConfirmDelete(false); }}
                    className={`relative w-7 h-7 rounded-lg transition-colors glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] cursor-pointer shadow-sm ${confirmDelete === id ? 'border-[var(--danger)] text-[var(--danger)] scale-105' : 'hover:border-[color-mix(in_srgb,var(--danger)_50%,transparent)] theme-text-danger'}`}
                  >
                    <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">{confirmDelete === id ? t("icon_warning", "warning") : t("icon_delete", "delete")}</span>
                  </button>
                )}
              </div>
            </div>
          </DynamicThemePreviewBanner>
        </div>
      }
      footer={
        isFlagged ? (
          <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
            <span className="flex items-center gap-1.5 text-[var(--danger)]">
              <span className="material-symbols-outlined !text-[13px]">{t("icon_flag", "flag")}</span>
              <span>{t("flag_res_action_needed", "Action Needed")}</span>
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
              {t("flag_res_resolve_btn_short", "Resolve & Resubmit")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        ) : undefined
      }
    >
      {isFlagged && flagReason ? (
        <div className="px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_26%,transparent)] flex items-center gap-2.5 mt-1">
          <div className="w-6 h-6 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined !text-[13px] text-[var(--danger)]">
              {t("icon_flag", "flag")}
            </span>
          </div>
          <p className="text-[11px] font-semibold text-[var(--text)] opacity-90 leading-snug line-clamp-2">
            {String(flagReason).replace(/\s+\?\s+/g, " — ")}
          </p>
        </div>
      ) : undefined}
    </UniversalCard>
  );
});
