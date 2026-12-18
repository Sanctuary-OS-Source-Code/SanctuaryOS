export const INJECTED_BROWSER_SCRIPT = `
(function() {
const SANC_CTX_LABELS = __SANCTUARY_CTX_LABELS__;
const SANC_FINDER_LABELS = __SANCTUARY_FINDER_LABELS__;
const SANC_CHAMELEON = __SANCTUARY_CHAMELEON_TOKENS__;
const SANC_DOWNLOAD_EXTS = __SANCTUARY_DOWNLOAD_EXTS__;
const SANC_NONCE = "__SANCTUARY_BROWSER_NONCE__";
const SANC_BG_R = Number("__OS_BG_R__") || 10;
const SANC_BG_G = Number("__OS_BG_G__") || 13;
const SANC_BG_B = Number("__OS_BG_B__") || 20;
const SANC_FRAME_R = Number("__OS_FRAME_R__") || 8;
const SANC_FRAME_G = Number("__OS_FRAME_G__") || 12;
const SANC_FRAME_B = Number("__OS_FRAME_B__") || 20;
const SANC_ACCENT_R = Number("__OS_ACCENT_R__") || 56;
const SANC_ACCENT_G = Number("__OS_ACCENT_G__") || 189;
const SANC_ACCENT_B = Number("__OS_ACCENT_B__") || 248;
const SANC_TEXT_R = Number("__OS_TEXT_R__") || 241;
const SANC_TEXT_G = Number("__OS_TEXT_G__") || 245;
const SANC_TEXT_B = Number("__OS_TEXT_B__") || 249;
const SANC_IS_LIGHT = "__OS_IS_LIGHT__" === "true";
const SANC_DIM_BRIGHT = "__OS_DIM_BRIGHT__" === "true";

const themeSig = [
    SANC_BG_R, SANC_BG_G, SANC_BG_B,
    SANC_FRAME_R, SANC_FRAME_G, SANC_FRAME_B,
    SANC_ACCENT_R, SANC_ACCENT_G, SANC_ACCENT_B,
    SANC_TEXT_R, SANC_TEXT_G, SANC_TEXT_B,
    SANC_IS_LIGHT ? 1 : 0,
    SANC_DIM_BRIGHT ? 1 : 0,
    (SANC_CHAMELEON && SANC_CHAMELEON.dropdownBg) || '',
    (SANC_CHAMELEON && SANC_CHAMELEON.accent) || ''
].join(',');

// O(1) Fast-Exit Guard: Skip redundant DOM/style work if this exact document & theme signature is already active
if (
    window.__sanctuary_fs_injected &&
    window.__sanc_theme_sig === themeSig &&
    document.getElementById('sanc-viewport-mask')
) {
    return;
}

try {
    const frameRgbCss = 'rgb(' + SANC_FRAME_R + ', ' + SANC_FRAME_G + ', ' + SANC_FRAME_B + ')';
    const bgRgbCss = 'rgb(' + SANC_BG_R + ', ' + SANC_BG_G + ', ' + SANC_BG_B + ')';
    window.__sanc_theme_sig = themeSig;

    // Remove any legacy spotlight overlay elements if present from an earlier HMR session
    const legacySpot = document.getElementById('sanc-dl-spotlight');
    if (legacySpot) legacySpot.remove();

    // 1. Nonce-aware <style> to hide native outer scrollbar gutter (zero color tinting on site content)
    const nonceSource = document.querySelector('style[nonce], script[nonce], link[nonce]');
    const pageNonce = nonceSource ? (nonceSource.nonce || nonceSource.getAttribute('nonce') || '') : '';
    let rootStyle = document.getElementById('sanc-universal-theme-style');
    if (!rootStyle) {
        rootStyle = document.createElement('style');
        rootStyle.id = 'sanc-universal-theme-style';
        if (pageNonce) {
            rootStyle.nonce = pageNonce;
            rootStyle.setAttribute('nonce', pageNonce);
        }
        (document.head || document.documentElement).appendChild(rootStyle);
    } else if (pageNonce && rootStyle.getAttribute('nonce') !== pageNonce) {
        rootStyle.nonce = pageNonce;
        rootStyle.setAttribute('nonce', pageNonce);
    }
    const nextCss = [
        ':root, html { scrollbar-width: none !important; -ms-overflow-style: none !important; }',
        'body { scrollbar-width: none !important; -ms-overflow-style: none !important; }',
        'html::-webkit-scrollbar, body::-webkit-scrollbar { width: 0px !important; height: 0px !important; display: none !important; }',
        '*::-webkit-scrollbar { width: 5px; height: 5px; }',
        '*::-webkit-scrollbar-track { background: transparent; margin-block: 14px; }',
        '*::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.30); border-radius: 9999px; }'
    ].join('\\n');
    if (rootStyle.textContent !== nextCss) {
        rootStyle.textContent = nextCss;
    }

    // 2. Color-Neutral Viewport Corner Mask (#sanc-viewport-mask) — pure corner clipping, zero colored tint wash
    if (document.documentElement) {
        let mask = document.getElementById('sanc-viewport-mask');
        if (!mask) {
            mask = document.createElement('div');
            mask.id = 'sanc-viewport-mask';
            document.documentElement.appendChild(mask);
        }
        if (mask.getAttribute('data-sanc-sig') !== themeSig) {
            mask.setAttribute('data-sanc-sig', themeSig);
            const rimColor = SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.12)';
            const boxShadowVal = '0 0 0 24px ' + frameRgbCss + ', inset 0 0 0 1px ' + rimColor;

            mask.style.setProperty('position', 'fixed', 'important');
            mask.style.setProperty('inset', '0px', 'important');
            mask.style.setProperty('pointer-events', 'none', 'important');
            mask.style.setProperty('z-index', '2147483646', 'important');
            mask.style.setProperty('border-radius', '13px', 'important');
            mask.style.setProperty('box-shadow', boxShadowVal, 'important');
            mask.style.setProperty('background', 'transparent', 'important');
        }

        // 3. Optional 100% Neutral-Density Bright-Site Dimmer (#sanc-bright-glaze — never tints sites with theme colors)
        const syncBrightGlaze = () => {
            const existingGlaze = document.getElementById('sanc-bright-glaze');
            if (SANC_IS_LIGHT || !SANC_DIM_BRIGHT) {
                if (existingGlaze) existingGlaze.remove();
                return;
            }
            const parseRgb = (str) => {
                if (!str) return null;
                const m = str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
                if (!m) return null;
                return {
                    r: parseInt(m[1], 10),
                    g: parseInt(m[2], 10),
                    b: parseInt(m[3], 10),
                    a: m[4] !== undefined ? parseFloat(m[4]) : 1
                };
            };
            const bodyBg = document.body ? parseRgb(window.getComputedStyle(document.body).backgroundColor) : null;
            const htmlBg = parseRgb(window.getComputedStyle(document.documentElement).backgroundColor);
            const eff = (bodyBg && bodyBg.a > 0.2) ? bodyBg : ((htmlBg && htmlBg.a > 0.2) ? htmlBg : { r: 255, g: 255, b: 255, a: 1 });
            const lum = (eff.r * 299 + eff.g * 587 + eff.b * 114) / 1000;
            if (lum < 165) {
                if (existingGlaze) existingGlaze.remove();
                return;
            }
            let glaze = existingGlaze;
            if (!glaze) {
                glaze = document.createElement('div');
                glaze.id = 'sanc-bright-glaze';
                document.documentElement.appendChild(glaze);
            }
            glaze.style.setProperty('position', 'fixed', 'important');
            glaze.style.setProperty('inset', '0px', 'important');
            glaze.style.setProperty('pointer-events', 'none', 'important');
            glaze.style.setProperty('z-index', '2147483645', 'important');
            glaze.style.setProperty('border-radius', '13px', 'important');
            glaze.style.setProperty('background', 'rgba(12, 14, 18, 0.10)', 'important');
        };
        window.__sanc_sync_glaze = syncBrightGlaze;
        syncBrightGlaze();

        // 4. Neutral Inset Short Scrollbar (#sanc-scroll-track & #sanc-scroll-thumb)
        let scrollTrack = document.getElementById('sanc-scroll-track');
        let scrollThumb = document.getElementById('sanc-scroll-thumb');
        if (!scrollTrack) {
            scrollTrack = document.createElement('div');
            scrollTrack.id = 'sanc-scroll-track';
            scrollTrack.style.setProperty('position', 'fixed', 'important');
            scrollTrack.style.setProperty('top', '20px', 'important');
            scrollTrack.style.setProperty('bottom', '20px', 'important');
            scrollTrack.style.setProperty('right', '5px', 'important');
            scrollTrack.style.setProperty('width', '5px', 'important');
            scrollTrack.style.setProperty('border-radius', '9999px', 'important');
            scrollTrack.style.setProperty('z-index', '2147483647', 'important');
            scrollTrack.style.setProperty('pointer-events', 'none', 'important');
            scrollTrack.style.setProperty('transition', 'opacity 0.2s ease', 'important');

            scrollThumb = document.createElement('div');
            scrollThumb.id = 'sanc-scroll-thumb';
            scrollThumb.style.setProperty('position', 'absolute', 'important');
            scrollThumb.style.setProperty('left', '0px', 'important');
            scrollThumb.style.setProperty('right', '0px', 'important');
            scrollThumb.style.setProperty('border-radius', '9999px', 'important');
            scrollThumb.style.setProperty('background', 'rgba(128, 138, 152, 0.38)', 'important');

            scrollTrack.appendChild(scrollThumb);
            document.documentElement.appendChild(scrollTrack);
        }

        const updateInsetScrollbar = () => {
            if (!scrollTrack || !scrollThumb) return;
            const se = document.scrollingElement || document.documentElement;
            const scrollHeight = Math.max(
                se ? se.scrollHeight : 0,
                document.body ? document.body.scrollHeight : 0
            );
            const clientHeight = window.innerHeight || (se ? se.clientHeight : 0);
            if (scrollHeight <= clientHeight + 4) {
                scrollTrack.style.setProperty('opacity', '0', 'important');
                return;
            }
            scrollTrack.style.setProperty('opacity', '1', 'important');
            const trackHeight = Math.max(40, clientHeight - 40);
            const ratio = clientHeight / scrollHeight;
            const thumbHeight = Math.max(28, Math.min(trackHeight, Math.round(trackHeight * ratio)));
            const maxScroll = Math.max(1, scrollHeight - clientHeight);
            const scrollTop = window.scrollY || (se ? se.scrollTop : 0) || 0;
            const thumbTop = Math.min(
                trackHeight - thumbHeight,
                Math.max(0, Math.round((scrollTop / maxScroll) * (trackHeight - thumbHeight)))
            );
            scrollThumb.style.setProperty('height', thumbHeight + 'px', 'important');
            scrollThumb.style.setProperty('transform', 'translateY(' + thumbTop + 'px)', 'important');
        };
        window.__sanc_update_scrollbar = updateInsetScrollbar;
        updateInsetScrollbar();

        if (window.location.href === 'about:blank') {
            document.documentElement.style.setProperty('background-color', bgRgbCss, 'important');
        }
    }

    // 5. Cinema Spotlight Cutout + Chameleon Liquid Glass Beacon Pill (Shadow-DOM isolated, TrustedTypes/CSP-safe, 1-click passthrough)
    const computeContrastSafeAccent = function(r, g, b, onLightSurface) {
        let cr = Math.max(0, Math.min(255, Number(r) || 56));
        let cg = Math.max(0, Math.min(255, Number(g) || 189));
        let cb = Math.max(0, Math.min(255, Number(b) || 248));
        const lum = (cr * 299 + cg * 587 + cb * 114) / 1000;
        if (!onLightSurface && lum < 105) {
            const lift = Math.min(0.68, (130 - lum) / 255 + 0.24);
            cr = Math.round(cr + (255 - cr) * lift);
            cg = Math.round(cg + (255 - cg) * lift);
            cb = Math.round(cb + (255 - cb) * lift);
        } else if (onLightSurface && lum > 168) {
            const darken = Math.min(0.58, (lum - 128) / 255 + 0.22);
            cr = Math.round(cr * (1 - darken));
            cg = Math.round(cg * (1 - darken));
            cb = Math.round(cb * (1 - darken));
        }
        return {
            r: cr,
            g: cg,
            b: cb,
            css: 'rgb(' + cr + ', ' + cg + ', ' + cb + ')'
        };
    };

    const makeSvgIcon = function(kind, strokeColor, sizePx) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        const sz = String(sizePx || 14);
        svg.setAttribute('width', sz);
        svg.setAttribute('height', sz);
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', strokeColor);
        svg.setAttribute('stroke-width', '2.4');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.style.cssText = 'display:block;flex-shrink:0;pointer-events:none;';

        const addPath = function(d) {
            const p = document.createElementNS(ns, 'path');
            p.setAttribute('d', d);
            svg.appendChild(p);
        };

        if (kind === 'download') {
            addPath('M12 4v11');
            addPath('M7.5 11.5L12 16l4.5-4.5');
            addPath('M5 20h14');
        } else if (kind === 'prev') {
            addPath('M15 18l-6-6 6-6');
        } else if (kind === 'next') {
            addPath('M9 18l6-6-6-6');
        } else if (kind === 'close') {
            addPath('M18 6L6 18');
            addPath('M6 6l12 12');
        } else if (kind === 'info') {
            addPath('M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z');
            addPath('M21 21l-4.35-4.35');
        }
        return svg;
    };

    const dismissDownloadSpotlight = function(immediate) {
        if (window.__sanc_dl_raf) {
            cancelAnimationFrame(window.__sanc_dl_raf);
            window.__sanc_dl_raf = 0;
        }
        clearTimeout(window.__sanc_dl_realign_t1);
        clearTimeout(window.__sanc_dl_realign_t2);
        clearTimeout(window.__sanc_dl_realign_t3);
        clearTimeout(window.__sanc_dl_autohide_t);
        clearTimeout(window.__sanc_dl_remove_t);
        window.__sanc_dl_active_state = null;

        const host = document.getElementById('sanc-dl-spotlight-host');
        if (!host) return;
        if (immediate) {
            host.remove();
            return;
        }
        host.style.setProperty('opacity', '0', 'important');
        window.__sanc_dl_remove_t = setTimeout(function() {
            const stale = document.getElementById('sanc-dl-spotlight-host');
            if (stale && !window.__sanc_dl_active_state) stale.remove();
        }, 210);
    };
    window.__sanc_dismiss_dl_spotlight = dismissDownloadSpotlight;

    const ensureSpotlightDom = function() {
        let host = document.getElementById('sanc-dl-spotlight-host');
        if (host && host.__sanc_refs) {
            clearTimeout(window.__sanc_dl_remove_t);
            return host.__sanc_refs;
        }
        if (host) host.remove();

        host = document.createElement('div');
        host.id = 'sanc-dl-spotlight-host';
        host.style.setProperty('all', 'initial', 'important');
        host.style.setProperty('position', 'fixed', 'important');
        host.style.setProperty('inset', '0px', 'important');
        host.style.setProperty('width', '100vw', 'important');
        host.style.setProperty('height', '100vh', 'important');
        host.style.setProperty('z-index', '2147483645', 'important');
        host.style.setProperty('pointer-events', 'none', 'important');
        host.style.setProperty('overflow', 'visible', 'important');
        host.style.setProperty('opacity', '0', 'important');
        host.style.setProperty('transition', 'opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1)', 'important');

        let root = host;
        try {
            if (typeof host.attachShadow === 'function') {
                root = host.attachShadow({ mode: 'open' });
            }
        } catch (e) {}

        const stage = document.createElement('div');
        stage.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:visible;';

        const aperture = document.createElement('div');
        aperture.style.cssText = 'position:fixed;pointer-events:none;box-sizing:border-box;background:transparent;will-change:top,left,width,height;';

        const corners = ['tl', 'tr', 'bl', 'br'].map(function(pos) {
            const c = document.createElement('div');
            c.setAttribute('data-corner', pos);
            c.style.cssText = 'position:absolute;width:13px;height:13px;box-sizing:border-box;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.72));';
            aperture.appendChild(c);
            return c;
        });

        const ripple = document.createElement('div');
        ripple.style.cssText = 'position:fixed;pointer-events:none;box-sizing:border-box;opacity:0;';

        const hud = document.createElement('div');
        hud.style.cssText = 'position:fixed;pointer-events:auto;box-sizing:border-box;display:flex;align-items:center;gap:10px;height:40px;padding:0 8px 0 9px;border-radius:14px;font-family:"Inter","Segoe UI",system-ui,-apple-system,BlinkMacSystemFont,Roboto,sans-serif;-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;will-change:top,left;';

        const caret = document.createElement('div');
        caret.style.cssText = 'display:none;';

        const badge = document.createElement('div');
        badge.style.cssText = 'width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;flex-shrink:0;box-sizing:border-box;';

        const labelEl = document.createElement('span');
        labelEl.style.cssText = 'font-family:"Inter","Segoe UI",system-ui,-apple-system,sans-serif;font-size:12.5px;font-weight:600;letter-spacing:-0.005em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;line-height:1.25;';

        const stepperWrap = document.createElement('div');
        stepperWrap.style.cssText = 'display:none;align-items:center;gap:2px;height:26px;padding:0 3px;border-radius:9px;flex-shrink:0;box-sizing:border-box;margin-left:2px;';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.setAttribute('aria-label', (SANC_FINDER_LABELS && SANC_FINDER_LABELS.prev) || 'Prev');
        prevBtn.style.cssText = 'all:unset;box-sizing:border-box;width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;cursor:pointer;';

        const countEl = document.createElement('span');
        countEl.style.cssText = 'font-family:"Inter","Segoe UI",system-ui,sans-serif;font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums;padding:0 5px;white-space:nowrap;';

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.setAttribute('aria-label', (SANC_FINDER_LABELS && SANC_FINDER_LABELS.next) || 'Next');
        nextBtn.style.cssText = 'all:unset;box-sizing:border-box;width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;cursor:pointer;';

        stepperWrap.appendChild(prevBtn);
        stepperWrap.appendChild(countEl);
        stepperWrap.appendChild(nextBtn);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', (SANC_FINDER_LABELS && SANC_FINDER_LABELS.close) || 'Close');
        closeBtn.style.cssText = 'all:unset;box-sizing:border-box;width:24px;height:24px;border-radius:7px;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;opacity:0.78;';

        hud.appendChild(caret);
        hud.appendChild(badge);
        hud.appendChild(labelEl);
        hud.appendChild(stepperWrap);
        hud.appendChild(closeBtn);

        stage.appendChild(aperture);
        stage.appendChild(ripple);
        stage.appendChild(hud);
        root.appendChild(stage);
        (document.documentElement || document.body).appendChild(host);

        const refs = {
            host,
            aperture,
            corners,
            ripple,
            hud,
            caret,
            badge,
            labelEl,
            stepperWrap,
            prevBtn,
            countEl,
            nextBtn,
            closeBtn
        };
        host.__sanc_refs = refs;
        return refs;
    };

    const styleSpotlightForActiveTheme = function(refs, isEmptyNotice) {
        const ch = (SANC_CHAMELEON && typeof SANC_CHAMELEON === 'object') ? SANC_CHAMELEON : {};
        const pillAccent = computeContrastSafeAccent(SANC_ACCENT_R, SANC_ACCENT_G, SANC_ACCENT_B, SANC_IS_LIGHT);
        const curtainAccent = computeContrastSafeAccent(SANC_ACCENT_R, SANC_ACCENT_G, SANC_ACCENT_B, false);

        const safeTextCss = ch.text || (SANC_IS_LIGHT ? 'rgb(15, 23, 42)' : 'rgb(248, 250, 252)');
        const subTextCss = ch.subtext || (SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.65)' : 'rgba(248, 250, 252, 0.68)');
        const accentCss = ch.accent || pillAccent.css;
        const surfaceBg = ch.dropdownBg || ('rgba(' + SANC_FRAME_R + ', ' + SANC_FRAME_G + ', ' + SANC_FRAME_B + ', ' + (SANC_IS_LIGHT ? '0.86' : '0.74') + ')');
        const surfaceGrad = ch.dropdownGradient && ch.dropdownGradient !== 'none' ? ch.dropdownGradient : 'none';
        const borderTop = ch.borderTop || (SANC_IS_LIGHT ? 'rgba(255, 255, 255, 0.68)' : 'rgba(255, 255, 255, 0.24)');
        const borderLeft = ch.borderLeft || (SANC_IS_LIGHT ? 'rgba(255, 255, 255, 0.46)' : 'rgba(255, 255, 255, 0.16)');
        const borderRight = ch.borderRight || (SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.09)');
        const borderBottom = ch.borderBottom || (SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.12)');
        const dropShadow = ch.dropdownShadow || '0 22px 48px -10px rgba(0, 0, 0, 0.56), 0 8px 20px -4px rgba(0, 0, 0, 0.36)';
        const liveBlur = ch.liveBlur || '20px';
        const chipTrackBg = ch.inputBg || (SANC_IS_LIGHT ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.06)');
        const hoverBg = ch.itemHover || (SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.07)' : 'rgba(255, 255, 255, 0.10)');
        const activeFont = ch.fontFamily || 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

        refs.hud.style.fontFamily = activeFont;
        refs.hud.style.backgroundColor = surfaceBg;
        refs.hud.style.backgroundImage = surfaceGrad;
        refs.hud.style.backdropFilter = 'blur(' + liveBlur + ') saturate(160%)';
        refs.hud.style.webkitBackdropFilter = 'blur(' + liveBlur + ') saturate(160%)';
        refs.hud.style.borderTop = '1px solid ' + borderTop;
        refs.hud.style.borderLeft = '1px solid ' + borderLeft;
        refs.hud.style.borderRight = '1px solid ' + borderRight;
        refs.hud.style.borderBottom = '1px solid ' + borderBottom;
        refs.hud.style.boxShadow = dropShadow;
        refs.hud.style.color = safeTextCss;

        refs.labelEl.style.fontFamily = activeFont;
        refs.countEl.style.fontFamily = activeFont;

        refs.badge.style.background = ch.iconBg || ('rgba(' + pillAccent.r + ', ' + pillAccent.g + ', ' + pillAccent.b + ', 0.16)');
        refs.badge.style.border = '1px solid ' + (ch.iconBorder || ('rgba(' + pillAccent.r + ', ' + pillAccent.g + ', ' + pillAccent.b + ', 0.38)'));
        refs.badge.style.boxShadow = ch.iconShadow || 'inset 0 1px 0 0 rgba(255, 255, 255, 0.22)';
        while (refs.badge.firstChild) refs.badge.removeChild(refs.badge.firstChild);
        refs.badge.appendChild(makeSvgIcon(isEmptyNotice ? 'info' : 'download', accentCss, 14));

        refs.stepperWrap.style.background = chipTrackBg;
        refs.stepperWrap.style.border = '1px solid ' + borderRight;
        refs.countEl.style.color = safeTextCss;

        while (refs.prevBtn.firstChild) refs.prevBtn.removeChild(refs.prevBtn.firstChild);
        refs.prevBtn.appendChild(makeSvgIcon('prev', safeTextCss, 12));
        refs.prevBtn.onmouseenter = function() { refs.prevBtn.style.background = hoverBg; };
        refs.prevBtn.onmouseleave = function() { refs.prevBtn.style.background = 'transparent'; };

        while (refs.nextBtn.firstChild) refs.nextBtn.removeChild(refs.nextBtn.firstChild);
        refs.nextBtn.appendChild(makeSvgIcon('next', safeTextCss, 12));
        refs.nextBtn.onmouseenter = function() { refs.nextBtn.style.background = hoverBg; };
        refs.nextBtn.onmouseleave = function() { refs.nextBtn.style.background = 'transparent'; };

        while (refs.closeBtn.firstChild) refs.closeBtn.removeChild(refs.closeBtn.firstChild);
        refs.closeBtn.appendChild(makeSvgIcon('close', subTextCss, 12));
        refs.closeBtn.onmouseenter = function() {
            refs.closeBtn.style.background = hoverBg;
            refs.closeBtn.style.opacity = '1';
        };
        refs.closeBtn.onmouseleave = function() {
            refs.closeBtn.style.background = 'transparent';
            refs.closeBtn.style.opacity = '0.78';
        };

        // Tight Cinema Curtain (eliminates harsh white padding halos on white websites)
        refs.aperture.style.boxShadow =
            '0 0 0 9999px rgba(5, 8, 14, 0.56), ' +
            '0 10px 28px rgba(0, 0, 0, 0.42)';

        refs.ripple.style.border = '1.5px solid rgba(' + curtainAccent.r + ', ' + curtainAccent.g + ', ' + curtainAccent.b + ', 0.72)';
        refs.ripple.style.boxShadow = '0 0 22px rgba(' + curtainAccent.r + ', ' + curtainAccent.g + ', ' + curtainAccent.b + ', 0.28)';

        return { pillAccent, curtainAccent, borderCss: borderTop };
    };

    const applyCornerTicks = function(corners, radiusPx, colorCss) {
        const r = Math.max(8, Math.min(20, Math.round(radiusPx)));
        for (let i = 0; i < corners.length; i++) {
            const c = corners[i];
            const pos = c.getAttribute('data-corner');
            c.style.borderColor = colorCss;
            c.style.borderStyle = 'solid';
            c.style.top = (pos === 'tl' || pos === 'tr') ? '-1px' : 'auto';
            c.style.bottom = (pos === 'bl' || pos === 'br') ? '-1px' : 'auto';
            c.style.left = (pos === 'tl' || pos === 'bl') ? '-1px' : 'auto';
            c.style.right = (pos === 'tr' || pos === 'br') ? '-1px' : 'auto';
            c.style.borderTopWidth = (pos === 'tl' || pos === 'tr') ? '2.5px' : '0px';
            c.style.borderBottomWidth = (pos === 'bl' || pos === 'br') ? '2.5px' : '0px';
            c.style.borderLeftWidth = (pos === 'tl' || pos === 'bl') ? '2.5px' : '0px';
            c.style.borderRightWidth = (pos === 'tr' || pos === 'br') ? '2.5px' : '0px';
            c.style.borderTopLeftRadius = pos === 'tl' ? r + 'px' : '0px';
            c.style.borderTopRightRadius = pos === 'tr' ? r + 'px' : '0px';
            c.style.borderBottomLeftRadius = pos === 'bl' ? r + 'px' : '0px';
            c.style.borderBottomRightRadius = pos === 'br' ? r + 'px' : '0px';
        }
    };

    const resolveVisualBoxElement = function(el) {
        if (!el || !el.parentElement) return el;
        try {
            const r = el.getBoundingClientRect();
            const cs = window.getComputedStyle(el);
            const bg = cs.backgroundColor || '';
            const hasOwnSurface =
                (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') ||
                parseFloat(cs.borderTopWidth || '0') >= 1 ||
                parseFloat(cs.outlineWidth || '0') >= 1;
            if (hasOwnSurface && r.height >= 30) return el;

            let cur = el.parentElement;
            for (let depth = 0; depth < 3 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
                const pr = cur.getBoundingClientRect();
                if (pr.height >= 30 && pr.height <= 86 && pr.width >= r.width && pr.width <= Math.max(r.width + 580, window.innerWidth * 0.95)) {
                    const pcs = window.getComputedStyle(cur);
                    const pbg = pcs.backgroundColor || '';
                    const parentHasBox =
                        (pbg && pbg !== 'transparent' && pbg !== 'rgba(0, 0, 0, 0)') ||
                        parseFloat(pcs.borderTopWidth || '0') >= 1 ||
                        (pcs.boxShadow && pcs.boxShadow !== 'none');
                    if (parentHasBox) {
                        const actionPeers = cur.querySelectorAll('a[href], button, [role="button"]');
                        if (actionPeers.length <= 1) {
                            return cur;
                        }
                    }
                }
                cur = cur.parentElement;
            }
        } catch (e) {}
        return el;
    };

    const extractCleanTargetLabel = function(el, archiveExts) {
        try {
            const rawText = String(el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '')
                .replace(/\\s+/g, ' ')
                .trim();
            const dlAttr = el.getAttribute && el.getAttribute('download') ? String(el.getAttribute('download')).trim() : '';
            if (dlAttr && dlAttr.length <= 96) return { text: dlAttr, isFile: true };

            if (rawText) {
                const tokens = rawText.split(/[\\s"'<>()[\\]]+/);
                for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
                    const tok = tokens[tIdx].replace(/^[,:;]+|[,:;]+$/g, '');
                    const lowerTok = tok.toLowerCase();
                    for (let i = 0; i < archiveExts.length; i++) {
                        const suffix = '.' + archiveExts[i];
                        if (lowerTok.endsWith(suffix) && tok.length > suffix.length && tok.length <= 96) {
                            return { text: tok, isFile: true };
                        }
                    }
                }
            }

            const href = (el.getAttribute && el.getAttribute('href')) ? String(el.getAttribute('href')) : (el.href ? String(el.href) : '');
            if (href && !href.startsWith('javascript:') && !href.startsWith('#')) {
                try {
                    const u = new URL(href, window.location.href);
                    const seg = decodeURIComponent((u.pathname.split('/').pop() || '').trim());
                    const ext = (seg.split('.').pop() || '').toLowerCase();
                    if (seg && ext && archiveExts.includes(ext)) {
                        return { text: seg, isFile: true };
                    }
                } catch (e) {}
            }

            if (rawText && rawText.length <= 72) return { text: rawText, isFile: false };
            if (rawText) return { text: rawText.slice(0, 68) + '...', isFile: false };
        } catch (e) {}
        return { text: (SANC_FINDER_LABELS && SANC_FINDER_LABELS.download) || 'Download', isFile: false };
    };

    const showNoDownloadsToast = function() {
        const refs = ensureSpotlightDom();
        styleSpotlightForActiveTheme(refs, true);
        refs.aperture.style.display = 'none';
        refs.ripple.style.display = 'none';
        refs.caret.style.display = 'none';
        refs.stepperWrap.style.display = 'none';
        refs.labelEl.style.fontFamily = 'inherit';
        refs.labelEl.style.maxWidth = '340px';
        refs.labelEl.textContent =
            (SANC_FINDER_LABELS && SANC_FINDER_LABELS.noneFound) ||
            'No direct downloads detected on this page';
        refs.closeBtn.onclick = function(ev) {
            ev.preventDefault();
            ev.stopPropagation();
            dismissDownloadSpotlight(false);
        };

        refs.hud.style.top = '16px';
        refs.hud.style.left = '50%';
        refs.hud.style.transform = 'translateX(-50%)';
        window.__sanc_dl_active_state = { mode: 'empty', host: refs.host, hud: refs.hud };
        requestAnimationFrame(function() {
            refs.host.style.setProperty('opacity', '1', 'important');
        });
        clearTimeout(window.__sanc_dl_autohide_t);
        window.__sanc_dl_autohide_t = setTimeout(function() {
            dismissDownloadSpotlight(false);
        }, 3200);
    };

    window.__sanc_find_downloads = function(isRetryAfterLazyScroll, guidedHintsInput, stepDelta) {
        try {
            if (Array.isArray(guidedHintsInput) && guidedHintsInput.length > 0) {
                window.__sanc_dl_guided_hints = guidedHintsInput
                    .map(function(h) { return String(h || '').toLowerCase().trim(); })
                    .filter(function(h) { return h.length >= 3; });
            }
            const activeHints = Array.isArray(window.__sanc_dl_guided_hints) ? window.__sanc_dl_guided_hints : [];

            const exts = Array.isArray(SANC_DOWNLOAD_EXTS) ? SANC_DOWNLOAD_EXTS.map(function(e) { return String(e).toLowerCase(); }) : [];
            const archiveExts = Array.from(new Set(['zip', '7z', 'rar', ...exts]));

            // Auto-expand collapsed <details> asset drawers (e.g. GitHub Releases "Assets") before scanning
            try {
                const closedDetails = document.querySelectorAll('details:not([open]) > summary');
                for (let d = 0; d < closedDetails.length; d++) {
                    const sumText = String(closedDetails[d].textContent || '').trim();
                    if (/^(assets|downloads|files|attachments)\\b/i.test(sumText) && closedDetails[d].parentElement) {
                        closedDetails[d].parentElement.setAttribute('open', '');
                    }
                }
            } catch (e) {}

            const selector = [
                'a[href]',
                'button',
                '[role="button"]',
                '[role="link"]',
                'input[type="button"]',
                'input[type="submit"]',
                '[data-tag*="attachment"]',
                '[data-testid*="download"]'
            ].join(', ');
            const candidates = Array.from(document.querySelectorAll(selector));
            const matched = [];
            const seen = new Set();

            for (let i = 0; i < candidates.length; i++) {
                const el = candidates[i];
                if (!el || seen.has(el)) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width < 20 || rect.height < 13) continue;
                const cs = window.getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.08) continue;

                const href = (el.getAttribute && el.getAttribute('href')) ? String(el.getAttribute('href')) : (el.href ? String(el.href) : '');
                const hrefLower = href.toLowerCase();
                const rawLabel = String(
                    el.innerText ||
                    el.textContent ||
                    el.getAttribute('value') ||
                    el.getAttribute('aria-label') ||
                    el.getAttribute('title') ||
                    ''
                ).replace(/\\s+/g, ' ').trim();
                const textLower = rawLabel.toLowerCase();
                const dataTag = String((el.getAttribute && (el.getAttribute('data-tag') || el.getAttribute('data-testid'))) || '').toLowerCase();

                if (/download\\s+(the\\s+)?(app|patreon|chrome|firefox|edge|opera|client|launcher|vortex|curseforge\\s+app|desktop)/i.test(rawLabel)) continue;
                if (/^(join\\s+now|log\\s*in|sign\\s*in|sign\\s*up|subscribe|become\\s+a\\s+member|upgrade|share|collapse\\s+replies)$/i.test(rawLabel)) continue;
                if (hrefLower && /\\/(login|signin|signup|join|checkout|subscribe|membership)(\\/|\\?|$)/i.test(hrefLower)) continue;

                let score = 0;
                let isConcreteFile = false;
                let matchesGuidedHint = false;

                if (el.hasAttribute && el.hasAttribute('download')) {
                    score += 7;
                    isConcreteFile = true;
                }
                if (dataTag.includes('attachment') || dataTag.includes('download')) {
                    score += 5;
                }

                if (hrefLower && !hrefLower.startsWith('javascript:') && !hrefLower.startsWith('#')) {
                    try {
                        const parsed = new URL(href, window.location.href);
                        const pathLower = decodeURIComponent(parsed.pathname).toLowerCase();
                        const dotExt = (pathLower.split('.').pop() || '').trim();
                        if (dotExt && archiveExts.includes(dotExt)) {
                            score += 8;
                            isConcreteFile = true;
                        }
                        if (/\\/(download|downloads|attachment|attachments|file|files|release|releases)\\b/i.test(pathLower)) score += 3;
                        if (/[?&](download|file|attachment|asset|h)=/i.test(parsed.search)) score += 3;
                    } catch (e) {}
                }

                if (rawLabel.length > 0 && rawLabel.length <= 160) {
                    for (let j = 0; j < archiveExts.length; j++) {
                        if (textLower.includes('.' + archiveExts[j])) {
                            score += 8;
                            isConcreteFile = true;
                            break;
                        }
                    }
                    if (/\\b(download\\s+all|direct\\s+download|manual\\s+download|download\\s+now|download\\s+file|get\\s+file|free\\s+download)\\b/i.test(textLower)) {
                        score += 5;
                    } else if (/^download\\b|\\bdownload$/i.test(textLower)) {
                        score += 3;
                    }
                }

                if (score >= 3 && activeHints.length > 0) {
                    const haystack = (textLower + ' ' + hrefLower).replace(/[._-]+/g, ' ');
                    const compactHaystack = haystack.replace(/\\s+/g, '');
                    for (let h = 0; h < activeHints.length; h++) {
                        const normHint = activeHints[h].replace(/[._-]+/g, ' ').trim();
                        const compactHint = normHint.replace(/\\s+/g, '');
                        if ((normHint.length >= 3 && haystack.includes(normHint)) || (compactHint.length >= 4 && compactHaystack.includes(compactHint))) {
                            matchesGuidedHint = true;
                            score += 9;
                            break;
                        }
                    }
                }

                if (score >= 3) {
                    const pageY = rect.top + (window.scrollY || document.documentElement.scrollTop || 0);
                    const tier = matchesGuidedHint ? 3 : isConcreteFile ? 2 : score >= 5 ? 1 : 0;
                    seen.add(el);
                    matched.push({ el, score, tier, pageY });
                }
            }

            const strongMatches = matched.filter(function(m) { return m.score >= 5; });
            const pool = strongMatches.length > 0 ? strongMatches : matched;
            pool.sort(function(a, b) {
                if (b.tier !== a.tier) return b.tier - a.tier;
                return a.pageY - b.pageY;
            });

            const deduped = [];
            for (let k = 0; k < pool.length; k++) {
                const candidateEl = pool[k].el;
                const overlapsExisting = deduped.some(function(existingEl) {
                    return existingEl.contains(candidateEl) || candidateEl.contains(existingEl);
                });
                if (!overlapsExisting) {
                    deduped.push(candidateEl);
                }
            }

            const topMatches = deduped.slice(0, 16);

            if (topMatches.length === 0) {
                if (!isRetryAfterLazyScroll) {
                    const se = document.scrollingElement || document.documentElement;
                    const maxScroll = Math.max(0, (se ? se.scrollHeight : 0) - window.innerHeight);
                    const curScroll = window.scrollY || (se ? se.scrollTop : 0) || 0;
                    if (maxScroll > curScroll + 120) {
                        window.scrollTo({
                            top: Math.min(maxScroll, curScroll + Math.round(window.innerHeight * 0.85)),
                            behavior: 'smooth'
                        });
                        setTimeout(function() {
                            if (typeof window.__sanc_find_downloads === 'function') {
                                window.__sanc_find_downloads(true, null, 1);
                            }
                        }, 360);
                        return JSON.stringify({ count: 0, index: 0, pending: true });
                    }
                }
                showNoDownloadsToast();
                return JSON.stringify({ count: 0, index: 0 });
            }

            const urlKey = window.location.pathname + window.location.search;
            if (window.__sanc_dl_last_url !== urlKey) {
                window.__sanc_dl_last_url = urlKey;
                window.__sanc_dl_cycle_idx = -1;
            }

            const delta = typeof stepDelta === 'number' ? stepDelta : 1;
            let nextIdx = 0;
            if (typeof window.__sanc_dl_cycle_idx === 'number' && window.__sanc_dl_cycle_idx >= 0) {
                nextIdx = (window.__sanc_dl_cycle_idx + delta + topMatches.length) % topMatches.length;
            }
            window.__sanc_dl_cycle_idx = nextIdx;
            const focusTarget = topMatches[nextIdx];
            const visualTarget = resolveVisualBoxElement(focusTarget);

            const findScrollParent = function(node) {
                let cur = node ? node.parentElement : null;
                while (cur && cur !== document.body && cur !== document.documentElement) {
                    const style = window.getComputedStyle(cur);
                    const oy = style.overflowY;
                    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 12) {
                        return cur;
                    }
                    cur = cur.parentElement;
                }
                return document.scrollingElement || document.documentElement;
            };

            const scrollTargetIntoComfortZone = function(behaviorMode) {
                if (!visualTarget || !visualTarget.isConnected) return;
                const vh = window.innerHeight || 700;
                const desiredViewportY = Math.round(vh * 0.38);
                const scroller = findScrollParent(visualTarget);
                const rect = visualTarget.getBoundingClientRect();

                if (scroller && scroller !== document.documentElement && scroller !== document.body && scroller !== document.scrollingElement) {
                    const scrollerRect = scroller.getBoundingClientRect();
                    const relTop = rect.top - scrollerRect.top;
                    const desiredRelY = Math.round(scroller.clientHeight * 0.38);
                    const targetTop = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + relTop - desiredRelY));
                    scroller.scrollTo({ top: targetTop, behavior: behaviorMode });
                } else {
                    const se = document.scrollingElement || document.documentElement;
                    const curTop = window.scrollY || (se ? se.scrollTop : 0) || 0;
                    const maxTop = Math.max(0, Math.max(se ? se.scrollHeight : 0, document.body ? document.body.scrollHeight : 0) - vh);
                    const targetTop = Math.max(0, Math.min(maxTop, Math.round(curTop + rect.top - desiredViewportY)));
                    window.scrollTo({ top: targetTop, behavior: behaviorMode });
                }
            };

            scrollTargetIntoComfortZone('smooth');

            // Render Cinema Spotlight Cutout & Chameleon Glass Beacon Pill
            const refs = ensureSpotlightDom();
            const themeTokens = styleSpotlightForActiveTheme(refs, false);
            refs.aperture.style.display = 'block';
            refs.ripple.style.display = 'block';
            refs.caret.style.display = 'block';

            const labelInfo = extractCleanTargetLabel(focusTarget, archiveExts);
            refs.labelEl.style.maxWidth = topMatches.length > 1 ? '250px' : '310px';
            refs.labelEl.style.fontFamily = '"Inter", "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, Roboto, sans-serif';
            refs.labelEl.textContent = labelInfo.text;

            if (topMatches.length > 1) {
                refs.stepperWrap.style.display = 'flex';
                refs.countEl.textContent = (nextIdx + 1) + ' / ' + topMatches.length;
                refs.prevBtn.onclick = function(ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    window.__sanc_find_downloads(true, null, -1);
                };
                refs.nextBtn.onclick = function(ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    window.__sanc_find_downloads(true, null, 1);
                };
            } else {
                refs.stepperWrap.style.display = 'none';
            }

            refs.closeBtn.onclick = function(ev) {
                ev.preventDefault();
                ev.stopPropagation();
                dismissDownloadSpotlight(false);
            };

            let targetRadius = 8;
            try {
                const parsedR = parseFloat(window.getComputedStyle(visualTarget).borderRadius || '0');
                if (!isNaN(parsedR) && parsedR > 0) {
                    targetRadius = Math.min(22, Math.round(parsedR));
                }
            } catch (e) {}
            const stageRadius = Math.max(8, Math.min(24, targetRadius + 3));
            refs.aperture.style.borderRadius = stageRadius + 'px';
            refs.ripple.style.borderRadius = (stageRadius + 3) + 'px';
            applyCornerTicks(refs.corners, stageRadius, themeTokens.curtainAccent.css);

            const updateSpotlightGeometry = function() {
                const state = window.__sanc_dl_active_state;
                if (!state || state.mode !== 'spotlight' || !state.visualTarget || !state.visualTarget.isConnected) {
                    dismissDownloadSpotlight(true);
                    return null;
                }
                const vw = window.innerWidth || 800;
                const vh = window.innerHeight || 700;
                const r = state.visualTarget.getBoundingClientRect();
                const padX = 2;
                const padY = 2;
                const left = Math.max(6, Math.round(r.left - padX));
                const top = Math.max(6, Math.round(r.top - padY));
                const right = Math.min(vw - 6, Math.round(r.right + padX));
                const bottom = Math.min(vh - 6, Math.round(r.bottom + padY));
                const width = Math.max(32, right - left);
                const height = Math.max(24, bottom - top);

                refs.aperture.style.left = left + 'px';
                refs.aperture.style.top = top + 'px';
                refs.aperture.style.width = width + 'px';
                refs.aperture.style.height = height + 'px';

                refs.ripple.style.left = left + 'px';
                refs.ripple.style.top = top + 'px';
                refs.ripple.style.width = width + 'px';
                refs.ripple.style.height = height + 'px';

                refs.hud.style.transform = 'none';
                const hudW = Math.max(180, refs.hud.offsetWidth || 260);
                const hudH = refs.hud.offsetHeight || 40;
                const targetCenterX = left + width * 0.5;
                const hudLeft = Math.max(12, Math.min(vw - hudW - 14, Math.round(targetCenterX - hudW * 0.5)));
                const placeBelow = top < hudH + 20;
                const hudTop = placeBelow
                    ? Math.min(vh - hudH - 10, bottom + 10)
                    : Math.max(10, top - hudH - 10);

                refs.hud.style.left = hudLeft + 'px';
                refs.hud.style.top = hudTop + 'px';

                return { top: r.top, left: r.left };
            };

            const triggerArrivalSonar = function() {
                try {
                    if (typeof refs.ripple.animate === 'function') {
                        refs.ripple.animate(
                            [
                                { transform: 'scale(0.985)', opacity: 0.0 },
                                { transform: 'scale(1.0)', opacity: 0.78, offset: 0.18 },
                                { transform: 'scale(1.045)', opacity: 0.0 }
                            ],
                            { duration: 760, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
                        );
                    }
                    if (typeof refs.badge.animate === 'function') {
                        refs.badge.animate(
                            [
                                { transform: 'translateY(0px)' },
                                { transform: 'translateY(2.5px)', offset: 0.45 },
                                { transform: 'translateY(0px)' }
                            ],
                            { duration: 540, iterations: 2, easing: 'ease-in-out' }
                        );
                    }
                } catch (e) {}
            };

            window.__sanc_dl_active_state = {
                mode: 'spotlight',
                focusTarget,
                visualTarget,
                host: refs.host,
                hud: refs.hud,
                syncGeometry: updateSpotlightGeometry
            };

            updateSpotlightGeometry();
            requestAnimationFrame(function() {
                refs.host.style.setProperty('opacity', '1', 'important');
            });

            // Smooth rAF tracker while scrolling settles, then 0%-CPU passive scroll/resize sync
            if (window.__sanc_dl_raf) cancelAnimationFrame(window.__sanc_dl_raf);
            let lastTop = NaN;
            let lastLeft = NaN;
            let stableFrames = 0;
            let sonarFired = false;
            const startedAt = performance.now();

            const tickTrack = function() {
                const pos = updateSpotlightGeometry();
                if (!pos) return;
                if (Math.abs(pos.top - lastTop) < 0.4 && Math.abs(pos.left - lastLeft) < 0.4) {
                    stableFrames++;
                } else {
                    stableFrames = 0;
                }
                lastTop = pos.top;
                lastLeft = pos.left;

                if (!sonarFired && (stableFrames >= 6 || performance.now() - startedAt > 360)) {
                    sonarFired = true;
                    triggerArrivalSonar();
                }

                if (stableFrames < 14 && performance.now() - startedAt < 1450) {
                    window.__sanc_dl_raf = requestAnimationFrame(tickTrack);
                } else {
                    window.__sanc_dl_raf = 0;
                }
            };
            window.__sanc_dl_raf = requestAnimationFrame(tickTrack);

            clearTimeout(window.__sanc_dl_realign_t1);
            clearTimeout(window.__sanc_dl_realign_t2);
            clearTimeout(window.__sanc_dl_realign_t3);
            clearTimeout(window.__sanc_dl_autohide_t);
            const verifyAndNudge = function() {
                if (!visualTarget || !visualTarget.isConnected) return;
                const vh = window.innerHeight || 700;
                const r = visualTarget.getBoundingClientRect();
                if (r.top < 64 || r.bottom > vh - 32 || r.top > vh * 0.68) {
                    scrollTargetIntoComfortZone('smooth');
                }
                updateSpotlightGeometry();
            };
            window.__sanc_dl_realign_t1 = setTimeout(verifyAndNudge, 260);
            window.__sanc_dl_realign_t2 = setTimeout(verifyAndNudge, 560);
            window.__sanc_dl_realign_t3 = setTimeout(verifyAndNudge, 880);
            window.__sanc_dl_autohide_t = setTimeout(function() {
                dismissDownloadSpotlight(false);
            }, 8500);

            return JSON.stringify({ count: topMatches.length, index: nextIdx + 1 });
        } catch (err) {
            return JSON.stringify({ count: 0, index: 0 });
        }
    };

    // If a spotlight or toast is currently visible while the user switches Chameleons, hot-update its glass tokens live
    if (window.__sanc_dl_active_state && window.__sanc_dl_active_state.host && window.__sanc_dl_active_state.host.__sanc_refs) {
        const liveRefs = window.__sanc_dl_active_state.host.__sanc_refs;
        const liveTokens = styleSpotlightForActiveTheme(liveRefs, window.__sanc_dl_active_state.mode === 'empty');
        const curRadius = parseFloat(liveRefs.aperture.style.borderRadius || '16') || 16;
        applyCornerTicks(liveRefs.corners, curRadius, liveTokens.curtainAccent.css);
        if (typeof window.__sanc_dl_active_state.syncGeometry === 'function') {
            window.__sanc_dl_active_state.syncGeometry();
        }
    }

    if (!window.__sanctuary_dl_listeners_v1) {
        window.__sanctuary_dl_listeners_v1 = true;
        window.addEventListener('popstate', function() {
            if (window.__sanc_dl_active_state && typeof window.__sanc_dismiss_dl_spotlight === 'function') {
                window.__sanc_dismiss_dl_spotlight(true);
            }
        });
        window.addEventListener('scroll', function() {
            const st = window.__sanc_dl_active_state;
            if (st && typeof st.syncGeometry === 'function') st.syncGeometry();
        }, { capture: true, passive: true });
        window.addEventListener('resize', function() {
            const st = window.__sanc_dl_active_state;
            if (st && typeof st.syncGeometry === 'function') st.syncGeometry();
        }, { passive: true });
        window.addEventListener('pointerdown', function(ev) {
            const st = window.__sanc_dl_active_state;
            if (!st) return;
            const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
            if (st.hud && (path.indexOf(st.hud) !== -1 || ev.target === st.host)) {
                return;
            }
            // Let 1st click hit the download button directly, while dissolving the spotlight immediately
            if (typeof window.__sanc_dismiss_dl_spotlight === 'function') {
                window.__sanc_dismiss_dl_spotlight(false);
            }
        }, { capture: true, passive: true });
        window.addEventListener('keydown', function(ev) {
            if (ev.key === 'Escape' && window.__sanc_dl_active_state && typeof window.__sanc_dismiss_dl_spotlight === 'function') {
                window.__sanc_dismiss_dl_spotlight(false);
            }
        }, { capture: true });
    }

    if (!window.__sanctuary_dom_observer_v4 && document.documentElement) {
        window.__sanctuary_dom_observer_v4 = true;
        window.addEventListener('scroll', () => {
            if (typeof window.__sanc_update_scrollbar === 'function') window.__sanc_update_scrollbar();
        }, { passive: true });
        window.addEventListener('resize', () => {
            if (typeof window.__sanc_update_scrollbar === 'function') window.__sanc_update_scrollbar();
        }, { passive: true });
        document.addEventListener('DOMContentLoaded', () => {
            if (typeof window.__sanc_update_scrollbar === 'function') window.__sanc_update_scrollbar();
            if (typeof window.__sanc_sync_glaze === 'function') window.__sanc_sync_glaze();
        });
        window.addEventListener('load', () => {
            if (typeof window.__sanc_update_scrollbar === 'function') window.__sanc_update_scrollbar();
            if (typeof window.__sanc_sync_glaze === 'function') window.__sanc_sync_glaze();
        });
    }
} catch (e) {}

if (!window.__sanctuary_fs_injected) {
    window.__sanctuary_fs_injected = true;

    // Fullscreen Hook Override
    let currentFsElement = null;
    try {
        Object.defineProperty(document, 'fullscreenElement', { get: () => currentFsElement, configurable: true });
        Object.defineProperty(document, 'webkitFullscreenElement', { get: () => currentFsElement, configurable: true });
    } catch(e) {}

    function setFs(el) {
        currentFsElement = el;
        try {
            const url = new URL(window.location.href);
            if (el) url.searchParams.set("sanc_fs_" + SANC_NONCE, "true");
            else url.searchParams.delete("sanc_fs_" + SANC_NONCE);
            window.history.replaceState({}, "", url.toString());
            setTimeout(() => {
                document.dispatchEvent(new Event('fullscreenchange'));
                document.dispatchEvent(new Event('webkitfullscreenchange'));
            }, 10);
        } catch(e) {}
    }

    try {
        const origReq = Element.prototype.requestFullscreen || Element.prototype.webkitRequestFullscreen;
        if (origReq) {
           Element.prototype.requestFullscreen = function() { setFs(this); return Promise.resolve(); };
           Element.prototype.webkitRequestFullscreen = function() { setFs(this); return Promise.resolve(); };
        }
        const origExit = Document.prototype.exitFullscreen || Document.prototype.webkitExitFullscreen;
        if (origExit) {
           Document.prototype.exitFullscreen = function() { setFs(null); return Promise.resolve(); };
           Document.prototype.webkitExitFullscreen = function() { setFs(null); return Promise.resolve(); };
        }
    } catch(e) {}

    const origReplace = window.history.replaceState;
    window.history.replaceState = function(...args) {
        if (currentFsElement && args[2]) {
            try {
                const u = new URL(args[2], window.location.href);
                u.searchParams.set("sanc_fs_" + SANC_NONCE, "true");
                args[2] = u.toString();
            } catch(e) {}
        }
        return origReplace.apply(this, args);
    };

    const origPush = window.history.pushState;
    window.history.pushState = function(...args) {
        if (currentFsElement && args[2]) {
            try {
                const u = new URL(args[2], window.location.href);
                u.searchParams.set("sanc_fs_" + SANC_NONCE, "true");
                args[2] = u.toString();
            } catch(e) {}
        }
        return origPush.apply(this, args);
    };

    // Context Menu Handler (Adapts dynamically to active Light or Dark Chameleon — Zero hardcoded navy)
    const ctxHandler = e => {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        
        const isInput = e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable;
        const selection = window.getSelection();
        const hasSelection = selection ? selection.toString().length > 0 : false;
        const a = e.target.closest('a');
        const isLink = a && a.href;
        const isVideo = e.target.tagName === 'VIDEO';

        let menu = document.getElementById('sanc-ctx-menu');
        if (menu) menu.remove();
        
        const menuBg = 'rgba(' + SANC_FRAME_R + ', ' + SANC_FRAME_G + ', ' + SANC_FRAME_B + ', 0.90)';
        const menuBorder = SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.16)';
        const menuText = SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.92)';
        const menuHover = SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.10)';
        const menuDiv = SANC_IS_LIGHT ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.12)';

        menu = document.createElement('div');
        menu.id = 'sanc-ctx-menu';
        menu.style.cssText = "position:fixed; z-index:2147483647; box-sizing:border-box; background:" + menuBg + "; backdrop-filter:blur(28px); -webkit-backdrop-filter:blur(28px); border:1px solid " + menuBorder + "; border-radius:12px; padding:5px; display:flex; flex-direction:column; width:188px; min-width:188px; box-shadow:0 18px 40px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.20); overflow:hidden; font-family:system-ui, -apple-system, sans-serif;";

        const copyPlainTextLocal = (val) => {
            if (!val) return;
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                navigator.clipboard.writeText(val).catch(() => {});
                return;
            }
            try {
                const ta = document.createElement('textarea');
                ta.value = val;
                ta.setAttribute('readonly', '');
                ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                ta.remove();
            } catch (err) {}
        };

        const makeBtn = (text, action) => {
            const b = document.createElement('button');
            b.style.cssText = "box-sizing:border-box; background:transparent; border:none; border-radius:8px; color:" + menuText + "; padding:7px 12px; text-align:left; cursor:pointer; font-family:system-ui, -apple-system, sans-serif; font-size:12.5px; font-weight:600; margin:0; transition:background-color 0.15s; display:flex; align-items:center; gap:10px; width:100%; line-height:18px;";
            const labelSpan = document.createElement('span');
            labelSpan.textContent = text;
            b.appendChild(labelSpan);
            b.onmouseover = () => { b.style.background = menuHover; };
            b.onmouseout = () => { b.style.background = "transparent"; };
            b.onclick = (clickEv) => {
                if (!clickEv.isTrusted) return;
                if (action === 'reload') window.location.reload();
                else if (action === 'back') window.history.back();
                else if (action === 'newTab' && isLink) {
                    window.location.hash = "sanctuary-new-tab-" + SANC_NONCE + "=" + encodeURIComponent(a.href);
                    setTimeout(() => window.history.replaceState(null, '', window.location.pathname + window.location.search), 50);
                } else if (action === 'copyLink' && isLink) {
                    copyPlainTextLocal(a.href);
                } else if (action === 'copyVideo' && isVideo) {
                    let videoUrl = window.location.href;
                    if (isLink && a && a.href && (a.href.includes('/watch') || a.href.includes('/shorts'))) {
                        videoUrl = a.href;
                    }
                    copyPlainTextLocal(videoUrl);
                }
                else document.execCommand(action);
                menu.style.display = 'none';
            };
            return b;
        };
        
        if (isLink) {
            menu.appendChild(makeBtn(SANC_CTX_LABELS.openLinkNewTab, "newTab"));
            menu.appendChild(makeBtn(SANC_CTX_LABELS.copyLinkAddress, "copyLink"));
            const div = document.createElement('div');
            div.style.cssText = "height:1px; background:" + menuDiv + "; margin:4px 0; width:100%;";
            menu.appendChild(div);
        }
        
        if (isVideo) {
            menu.appendChild(makeBtn(SANC_CTX_LABELS.copyVideoUrl, "copyVideo"));
            const div = document.createElement('div');
            div.style.cssText = "height:1px; background:" + menuDiv + "; margin:4px 0; width:100%;";
            menu.appendChild(div);
        }
        
        if (isInput) menu.appendChild(makeBtn(SANC_CTX_LABELS.cut, "cut"));
        if (hasSelection) menu.appendChild(makeBtn(SANC_CTX_LABELS.copy, "copy"));
        if (isInput) menu.appendChild(makeBtn(SANC_CTX_LABELS.selectAll, "selectAll"));
        
        if (isInput || hasSelection) {
            const div = document.createElement('div');
            div.style.cssText = "height:1px; background:" + menuDiv + "; margin:4px 0; width:100%;";
            menu.appendChild(div);
        }
        
        menu.appendChild(makeBtn(SANC_CTX_LABELS.reloadPage, "reload"));
        menu.appendChild(makeBtn(SANC_CTX_LABELS.goBack, "back"));
        
        document.body.appendChild(menu);
        
        window.addEventListener('mousedown', (ev) => {
            if (menu && !menu.contains(ev.target)) menu.style.display = 'none';
        }, { capture: true, once: true });
        
        let mx = e.clientX;
        let my = e.clientY;
        if (mx + 200 > window.innerWidth) mx -= 200;
        if (my + 220 > window.innerHeight) my -= 220;
        menu.style.left = mx + 'px';
        menu.style.top = my + 'px';
        menu.style.display = 'flex';
    };
    window.addEventListener('contextmenu', ctxHandler, { capture: true, passive: false });
    
    // Middle click new tab
    window.addEventListener('auxclick', e => {
        if (e.button === 1) {
            const a = e.target.closest('a');
            if (a && a.href) {
                e.preventDefault();
                e.stopPropagation();
                window.location.hash = "sanctuary-new-tab-" + SANC_NONCE + "=" + encodeURIComponent(a.href);
                setTimeout(() => {
                    window.history.replaceState(null, '', window.location.pathname + window.location.search);
                }, 50);
            }
        }
    }, true);
    
    // Route target="_blank" anchors in-webview (preserving <a download>)
    window.addEventListener('click', e => {
        const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a || !a.href) return;
        if (a.getAttribute('target') === '_blank' && !a.hasAttribute('download')) {
            a.removeAttribute('target');
        }
    }, true);
    
    // Route window.open in-place so JS-driven download buttons & creator links never get dropped by popup blockers
    window.open = function(url) {
        if (url && typeof url === 'string' && url !== 'about:blank') {
            window.location.href = url;
        }
        return null;
    };
}
})();
`;
