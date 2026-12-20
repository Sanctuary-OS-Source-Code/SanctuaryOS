import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Webview, getAllWebviews } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { LogicalPosition, LogicalSize } from '@tauri-apps/api/dpi';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isDesktop } from '../utils/envUtils';
import {
  getSanctuaryPowerState,
  subscribeSanctuaryPowerState,
} from '../utils/powerSleepEngine';
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  EmptyState,
  ActionButton,
  HoverTooltip,
  VAULT_CHIP_CLASS,
  sanitizeExternalHttpsUrl,
} from '../shared';
import { useShallow } from 'zustand/react/shallow';
import { useModalStore } from '../store/modalStore';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import { useTheme } from '../ThemeContext';
import { INJECTED_BROWSER_SCRIPT } from './browserInjection';
import { SidePanelBrowserDownloads } from './SidePanelBrowserDownloads';
import { formatCleanModTitle } from './CommandIncompatiblePanel';

function parseHexRgb(
  hexStr: string | undefined,
  fallback: [number, number, number]
): [number, number, number] {
  if (!hexStr || hexStr === 'transparent') return fallback;
  const clean = hexStr.replace('#', '').trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r, g, b];
  } else if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r, g, b];
  }
  return fallback;
}

const SANCTUARY_BROWSER_NONCE = (() => {
  try {
    const buf = new Uint8Array(8);
    crypto.getRandomValues(buf);
    return Array.from(buf)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  }
})();

function normalizeUrlForCompare(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  return rawUrl
    .trim()
    .replace(/#sanctuary-(?:new-tab(?:-[0-9a-f]+)?|action)=.*$/, '')
    .replace(/([?&])sanc_fs(?:_[0-9a-f]+)?=(true|false)&?/, '$1')
    .replace(/[?&]$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function cleanDisplayUrl(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  return rawUrl
    .trim()
    .replace(/#sanctuary-(?:new-tab(?:-[0-9a-f]+)?|action)=.*$/, '')
    .replace(/([?&])sanc_fs(?:_[0-9a-f]+)?=(true|false)&?/, '$1')
    .replace(/[?&]$/, '');
}

function extractUrlOriginHost(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
    return parsed.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function parseOmniboxSegments(rawUrl?: string | null): { host: string; path: string } {
  const cleaned = cleanDisplayUrl(rawUrl);
  if (!cleaned || cleaned === 'about:blank') return { host: '', path: '' };
  try {
    const parsed = new URL(cleaned.startsWith('http') ? cleaned : `https://${cleaned}`);
    const host = parsed.hostname.replace(/^www\./i, '');
    const searchQ = parsed.searchParams.get('q') || parsed.searchParams.get('query');
    if (searchQ) {
      return { host, path: ` — ${searchQ}` };
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '') {
      return { host, path: '' };
    }
    let decodedPath = cleanPath;
    try {
      decodedPath = decodeURIComponent(cleanPath);
    } catch {
      // keep raw
    }
    return { host, path: decodedPath };
  } catch {
    return { host: cleaned, path: '' };
  }
}

function ensureValidNavUrl(rawInput: string): string {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return 'https://www.google.com';
  if (trimmed === 'about:blank' || /^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.includes('.') && !trimmed.includes(' ')) {
    return 'https://' + trimmed.replace(/^\/+/, '');
  }
  return 'https://www.google.com/search?q=' + encodeURIComponent(trimmed);
}

function formatReadableUrlTitle(urlStr?: string | null, customTitle?: string | null): string {
  const safeUrl = (urlStr || '').trim();
  const safeCustom = (customTitle || '').trim();
  if (
    safeCustom &&
    safeCustom !== safeUrl &&
    !/^https?:\/\//i.test(safeCustom) &&
    !/^\[object\s+object\]$/i.test(safeCustom)
  ) {
    return safeCustom;
  }
  if (!safeUrl) return '';
  try {
    const parsed = new URL(safeUrl.startsWith('http') ? safeUrl : `https://${safeUrl}`);
    const host = parsed.hostname.replace(/^www\./i, '');
    const searchQ = parsed.searchParams.get('q') || parsed.searchParams.get('query');
    if (searchQ) {
      return `${host} — ${searchQ}`;
    }
    const segments = parsed.pathname
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      });
    if (segments.length > 0) {
      const tail = segments.slice(-2).join(' / ');
      return `${host} · ${tail}`;
    }
    return host || safeUrl;
  } catch {
    return safeUrl.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');
  }
}

function copyTextToClipboard(val: string) {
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
  } catch {
    // ignore
  }
}

export default function SidePanelBrowser() {
  const { t } = useLexicon();
  const { currentTheme } = useTheme();
  const {
    isSideBrowserOpen,
    setIsSideBrowserOpen,
    sideBrowserUrl,
    sideBrowserTrigger,
    browserTabs,
    setBrowserTabs,
    activeBrowserTabId,
    setActiveBrowserTabId,
    browserBookmarks,
    setBrowserBookmarks,
    browserHistory,
    setBrowserHistory,
    maxActiveWebviews,
    downloadsQueue,
    setDownloadsQueue,
    guidedBrowserQueue,
    guidedBrowserIndex,
    advanceGuidedBrowserQueue,
    setGuidedBrowserIndex,
    clearGuidedBrowserQueue,
    dnaMatchQueue,
    edgeOverrideQueue,
    installerWizardQueue,
    confirmDialog,
    bulkModal,
    localFolderModal,
    yeetConfirmPending,
    isBackingUp,
    isRestoring,
  } = useModalStore(
    useShallow((s) => ({
      isSideBrowserOpen: s.isSideBrowserOpen,
      setIsSideBrowserOpen: s.setIsSideBrowserOpen,
      sideBrowserUrl: s.sideBrowserUrl,
      sideBrowserTrigger: s.sideBrowserTrigger,
      browserTabs: s.browserTabs,
      setBrowserTabs: s.setBrowserTabs,
      activeBrowserTabId: s.activeBrowserTabId,
      setActiveBrowserTabId: s.setActiveBrowserTabId,
      browserBookmarks: s.browserBookmarks,
      setBrowserBookmarks: s.setBrowserBookmarks,
      browserHistory: s.browserHistory,
      setBrowserHistory: s.setBrowserHistory,
      maxActiveWebviews: s.maxActiveWebviews,
      downloadsQueue: s.downloadsQueue,
      setDownloadsQueue: s.setDownloadsQueue,
      guidedBrowserQueue: s.guidedBrowserQueue,
      guidedBrowserIndex: s.guidedBrowserIndex,
      advanceGuidedBrowserQueue: s.advanceGuidedBrowserQueue,
      setGuidedBrowserIndex: s.setGuidedBrowserIndex,
      clearGuidedBrowserQueue: s.clearGuidedBrowserQueue,
      dnaMatchQueue: s.dnaMatchQueue,
      edgeOverrideQueue: s.edgeOverrideQueue,
      installerWizardQueue: s.installerWizardQueue,
      confirmDialog: s.confirmDialog,
      bulkModal: s.bulkModal,
      localFolderModal: s.localFolderModal,
      yeetConfirmPending: s.yeetConfirmPending,
      isBackingUp: s.isBackingUp,
      isRestoring: s.isRestoring,
    }))
  );

  // Compute custom-Chameleon-safe colors for the razor-slim corner mask & empty canvas
  const browserThemeColors = useMemo(() => {
    const rawBg =
      currentTheme.bg && currentTheme.bg !== 'transparent'
        ? currentTheme.bg
        : currentTheme.sidebar || '#0a0d14';
    const baseRgb = parseHexRgb(currentTheme.sidebar || rawBg, [10, 13, 20]);
    const tintRgb = parseHexRgb(currentTheme.panelTint || rawBg, baseRgb);
    const accentRgb = parseHexRgb(currentTheme.accent, [56, 189, 248]);
    const lum = (baseRgb[0] * 299 + baseRgb[1] * 587 + baseRgb[2] * 114) / 1000;
    const isLight = lum >= 128;
    const textRgb = parseHexRgb(
      currentTheme.text,
      isLight ? [15, 23, 42] : [248, 250, 252]
    );

    const rawGlassOp = parseFloat(String(currentTheme.glassOpacity ?? '0.16'));
    const effectiveTintWeight = Math.max(
      0.06,
      Math.min(0.32, isNaN(rawGlassOp) ? 0.16 : rawGlassOp > 1 ? rawGlassOp / 100 : rawGlassOp)
    );

    const frameR = Math.round(baseRgb[0] * (1 - effectiveTintWeight) + tintRgb[0] * effectiveTintWeight);
    const frameG = Math.round(baseRgb[1] * (1 - effectiveTintWeight) + tintRgb[1] * effectiveTintWeight);
    const frameB = Math.round(baseRgb[2] * (1 - effectiveTintWeight) + tintRgb[2] * effectiveTintWeight);

    const bgR = frameR;
    const bgG = frameG;
    const bgB = frameB;

    return {
      isLight,
      frameR,
      frameG,
      frameB,
      bgR,
      bgG,
      bgB,
      accentR: accentRgb[0],
      accentG: accentRgb[1],
      accentB: accentRgb[2],
      textR: textRgb[0],
      textG: textRgb[1],
      textB: textRgb[2],
      frameCss: `rgb(${frameR}, ${frameG}, ${frameB})`,
      bgCss: `rgb(${bgR}, ${bgG}, ${bgB})`,
      wvBgTuple: [bgR, bgG, bgB, 255] as [number, number, number, number],
    };
  }, [
    currentTheme.sidebar,
    currentTheme.bg,
    currentTheme.panelTint,
    currentTheme.accent,
    currentTheme.text,
    currentTheme.glassOpacity,
  ]);

  const wvBgTupleRef = useRef(browserThemeColors.wvBgTuple);
  wvBgTupleRef.current = browserThemeColors.wvBgTuple;

  // Park native child HWND off-screen whenever a React modal (DNA match, FOMOD wizard, confirm) opens,
  // WITHOUT closing or destroying the user's Side Browser session.
  // During an active Guided Update Queue, intercept reviews batch silently in dnaMatchQueue until the queue finishes.
  const isGuidedBatchActive = guidedBrowserQueue.length > 0;
  const isBlockingModalOpen =
    (!isGuidedBatchActive && dnaMatchQueue.length > 0) ||
    (!isGuidedBatchActive && edgeOverrideQueue.length > 0) ||
    installerWizardQueue.length > 0 ||
    !!confirmDialog ||
    bulkModal ||
    localFolderModal ||
    !!yeetConfirmPending ||
    isBackingUp ||
    isRestoring;

  const blockingModalRef = useRef(isBlockingModalOpen);
  blockingModalRef.current = isBlockingModalOpen;

  const browserTabsRef = useRef(browserTabs);
  browserTabsRef.current = browserTabs;

  const tabsStructureKey = useMemo(
    () =>
      browserTabs
        .map((tab) => `${tab.id}:${tab.sleeping ? 1 : 0}:${tab.navSeq || 1}`)
        .join('|'),
    [browserTabs]
  );

  const updateBoundsFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    updateBoundsFnRef.current?.();
    if (isSideBrowserOpen && !isBlockingModalOpen && activeBrowserTabId) {
      setBrowserTabs((prev: any[]) => {
        if (prev.some((tab) => tab.id === activeBrowserTabId && tab.sleeping)) {
          return prev.map((tab) =>
            tab.id === activeBrowserTabId ? { ...tab, sleeping: false } : tab
          );
        }
        return prev;
      });
    }
  }, [isBlockingModalOpen, isSideBrowserOpen, activeBrowserTabId, setBrowserTabs]);

  const [localUrlInput, setLocalUrlInput] = useState('');
  const [isUrlInputFocused, setIsUrlInputFocused] = useState(false);
  const isUrlInputFocusedRef = useRef(false);
  const urlInputElRef = useRef<HTMLInputElement>(null);

  const [dimBrightPages, setDimBrightPages] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sanctuary_browser_dim_bright') === 'true';
    } catch {
      return false;
    }
  });

  const [isPageTransitioning, setIsPageTransitioning] = useState(false);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const webviewsRef = useRef<Map<string, Webview>>(new Map());
  const lastAppliedBoundsRef = useRef<
    Map<string, { x: number; y: number; w: number; h: number; visible: boolean }>
  >(new Map());
  const appliedNavSeqRef = useRef<Map<string, number>>(new Map());
  const lastInjectedSignatureRef = useRef<Map<string, string>>(new Map());
  const pendingNavTargetRef = useRef<{
    tabId: string;
    targetUrl: string;
    previousHost: string;
    until: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const activeGameSchema = useStore((state) => state.activeGameSchema);

  const [hasInitialized, setHasInitialized] = useState(false);

  const actualUrlRef = useRef(localUrlInput);
  const [actualCurrentUrl, setActualCurrentUrl] = useState(localUrlInput);
  const [isBookmarksDropdownOpen, setIsBookmarksDropdownOpen] = useState(false);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'bookmarks' | 'history'>('bookmarks');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingBookmarkUrl, setEditingBookmarkUrl] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [expandedHistoryDays, setExpandedHistoryDays] = useState<Record<string, boolean>>({});

  const startTransitionFeedback = useCallback(() => {
    setIsPageTransitioning(true);
    if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = setTimeout(() => {
      setIsPageTransitioning(false);
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
    };
  }, []);

  const recordHistoryVisit = useCallback((rawUrl: string, customTitle?: string) => {
    const cleanUrl = cleanDisplayUrl(rawUrl);
    if (!cleanUrl || cleanUrl === 'about:blank' || !/^https?:\/\//i.test(cleanUrl)) return;

    useModalStore.getState().setBrowserHistory((prev: any[]) => {
      const safePrev = Array.isArray(prev)
        ? prev.filter(
            (item) =>
              item &&
              typeof item.url === 'string' &&
              item.url !== 'about:blank' &&
              /^https?:\/\//i.test(item.url)
          )
        : [];
      const targetNorm = normalizeUrlForCompare(cleanUrl);
      if (safePrev.length > 0 && normalizeUrlForCompare(safePrev[0].url) === targetNorm) {
        return safePrev;
      }
      const readableTitle = formatReadableUrlTitle(cleanUrl, customTitle);
      const dedupedRecent = safePrev.filter(
        (item, idx) => !(idx < 8 && normalizeUrlForCompare(item.url) === targetNorm)
      );
      return [
        { url: cleanUrl, title: readableTitle, timestamp: Date.now() },
        ...dedupedRecent,
      ].slice(0, 100);
    });
  }, []);

  const openUrlInNewTab = useCallback(
    (targetUrl: string, customTitle?: string) => {
      const validUrl = ensureValidNavUrl(targetUrl);
      const newId = crypto.randomUUID();
      startTransitionFeedback();
      setBrowserTabs((prev: any[]) => [
        ...prev,
        {
          id: newId,
          url: validUrl,
          title: customTitle || formatReadableUrlTitle(validUrl),
          sleeping: false,
          navSeq: 1,
        },
      ]);
      setActiveBrowserTabId(newId);
      actualUrlRef.current = validUrl;
      setActualCurrentUrl(validUrl);
      setLocalUrlInput(validUrl);
      recordHistoryVisit(validUrl, customTitle);
    },
    [setBrowserTabs, setActiveBrowserTabId, recordHistoryVisit, startTransitionFeedback]
  );

  // Keep native Webview bounds in sync locally (without broadcasting fake global window resize events)
  useEffect(() => {
    updateBoundsFnRef.current?.();
    const t1 = setTimeout(() => updateBoundsFnRef.current?.(), 50);
    const t2 = setTimeout(() => updateBoundsFnRef.current?.(), 180);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [
    isBookmarksDropdownOpen,
    isBrowserFullscreen,
    downloadsQueue.length,
    guidedBrowserQueue.length,
    guidedBrowserIndex,
    isSideBrowserOpen,
    isBlockingModalOpen,
  ]);

  const schemaDownloadExts = useMemo(() => {
    const containers = Array.isArray(activeGameSchema?.extensions?.archive_containers)
      ? activeGameSchema.extensions.archive_containers
      : Array.isArray(activeGameSchema?.archive_containers)
        ? activeGameSchema.archive_containers
        : [];
    const supported = Array.isArray(activeGameSchema?.extensions?.supported)
      ? activeGameSchema.extensions.supported
      : [];
    return Array.from(
      new Set(
        [...containers, ...supported]
          .map((ext: any) => String(ext || '').trim().toLowerCase().replace(/^\./, ''))
          .filter(Boolean)
      )
    );
  }, [activeGameSchema]);

  // Guarantee the OS Downloads folder watcher is active whenever SidePanelBrowser or a Guided Queue is open
  useEffect(() => {
    if (!isDesktop()) return;
    if (!isSideBrowserOpen && guidedBrowserQueue.length === 0) return;
    invoke('start_downloads_watch', {
      extensions: schemaDownloadExts,
    }).catch(() => {});
  }, [isSideBrowserOpen, guidedBrowserQueue.length, schemaDownloadExts]);

  const contextMenuLabels = useMemo(
    () => ({
      openLinkNewTab: t('browser_ctx_open_new_tab', 'Open Link in New Tab'),
      copyLinkAddress: t('browser_ctx_copy_link', 'Copy Link Address'),
      copyVideoUrl: t('browser_ctx_copy_video', 'Copy Video URL'),
      cut: t('browser_ctx_cut', 'Cut'),
      copy: t('copy', 'Copy'),
      selectAll: t('btn_select_all', 'Select All'),
      reloadPage: t('refresh', 'Reload Page'),
      goBack: t('back', 'Back'),
      download: t('btn_download', 'Download'),
    }),
    [t]
  );

  const finderLabels = useMemo(
    () => ({
      download: t('btn_download', 'Download'),
      prev: t('nav_prev', 'Prev'),
      next: t('nav_next', 'Next'),
      close: t('close', 'Close'),
      noneFound: t(
        'browser_find_downloads_none',
        'No direct downloads detected on this page'
      ),
    }),
    [t]
  );

  const chameleonEngineTokens = useMemo(() => {
    const cs =
      typeof window !== 'undefined' && document?.documentElement
        ? window.getComputedStyle(document.documentElement)
        : null;
    const readVar = (name: string, fallback: string) => {
      const val = cs?.getPropertyValue(name)?.trim();
      return val || fallback;
    };
    const bodyFont =
      typeof window !== 'undefined' && document?.body
        ? window.getComputedStyle(document.body).fontFamily
        : '';

    return {
      dropdownBg: readVar(
        '--glass-dropdown-bg',
        browserThemeColors.isLight ? 'rgba(244, 247, 252, 0.86)' : 'rgba(12, 22, 38, 0.78)'
      ),
      dropdownGradient: readVar('--glass-dropdown-gradient', 'none'),
      borderTop: readVar(
        '--glass-dropdown-border-top',
        browserThemeColors.isLight ? 'rgba(255, 255, 255, 0.68)' : 'rgba(255, 255, 255, 0.24)'
      ),
      borderLeft: readVar(
        '--glass-dropdown-border-left',
        browserThemeColors.isLight ? 'rgba(255, 255, 255, 0.46)' : 'rgba(255, 255, 255, 0.16)'
      ),
      borderRight: readVar(
        '--glass-dropdown-border-right',
        browserThemeColors.isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.09)'
      ),
      borderBottom: readVar(
        '--glass-dropdown-border-bottom',
        browserThemeColors.isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.12)'
      ),
      dropdownShadow: readVar(
        '--glass-dropdown-shadow',
        '0 22px 48px -10px rgba(0, 0, 0, 0.56), 0 8px 20px -4px rgba(0, 0, 0, 0.36)'
      ),
      liveBlur: readVar('--glass-live-blur', '20px'),
      iconBg: readVar(
        '--glass-card-icon-bg',
        browserThemeColors.isLight ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.08)'
      ),
      iconBorder: readVar(
        '--glass-card-icon-border',
        browserThemeColors.isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.20)'
      ),
      iconShadow: readVar(
        '--glass-card-icon-shadow',
        'inset 0 1px 0 0 rgba(255, 255, 255, 0.22)'
      ),
      itemHover: readVar(
        '--glass-dropdown-item-hover',
        browserThemeColors.isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.08)'
      ),
      inputBg: readVar(
        '--glass-dropdown-input-bg',
        browserThemeColors.isLight ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.06)'
      ),
      accent: readVar('--accent', currentTheme.accent || '#38bdf8'),
      text: readVar('--text', currentTheme.text || (browserThemeColors.isLight ? '#0f172a' : '#f8fafc')),
      subtext: readVar('--subtext', currentTheme.subtext || (browserThemeColors.isLight ? '#475569' : '#94a3b8')),
      fontFamily: bodyFont || 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      radius: readVar('--radius', '14px'),
    };
  }, [currentTheme, browserThemeColors.isLight]);

  const themeSignature = useMemo(
    () =>
      [
        browserThemeColors.bgR,
        browserThemeColors.bgG,
        browserThemeColors.bgB,
        browserThemeColors.frameR,
        browserThemeColors.frameG,
        browserThemeColors.frameB,
        browserThemeColors.accentR,
        browserThemeColors.accentG,
        browserThemeColors.accentB,
        browserThemeColors.textR,
        browserThemeColors.textG,
        browserThemeColors.textB,
        browserThemeColors.isLight ? 1 : 0,
        dimBrightPages ? 1 : 0,
        chameleonEngineTokens.dropdownBg,
        chameleonEngineTokens.accent,
      ].join(','),
    [browserThemeColors, dimBrightPages, chameleonEngineTokens.dropdownBg, chameleonEngineTokens.accent]
  );

  const buildInjectedScript = useCallback(() => {
    return INJECTED_BROWSER_SCRIPT.replace(/__OS_BG_R__/g, String(browserThemeColors.bgR))
      .replace(/__OS_BG_G__/g, String(browserThemeColors.bgG))
      .replace(/__OS_BG_B__/g, String(browserThemeColors.bgB))
      .replace(/__OS_FRAME_R__/g, String(browserThemeColors.frameR))
      .replace(/__OS_FRAME_G__/g, String(browserThemeColors.frameG))
      .replace(/__OS_FRAME_B__/g, String(browserThemeColors.frameB))
      .replace(/__OS_ACCENT_R__/g, String(browserThemeColors.accentR))
      .replace(/__OS_ACCENT_G__/g, String(browserThemeColors.accentG))
      .replace(/__OS_ACCENT_B__/g, String(browserThemeColors.accentB))
      .replace(/__OS_TEXT_R__/g, String(browserThemeColors.textR))
      .replace(/__OS_TEXT_G__/g, String(browserThemeColors.textG))
      .replace(/__OS_TEXT_B__/g, String(browserThemeColors.textB))
      .replace(/__OS_IS_LIGHT__/g, String(browserThemeColors.isLight))
      .replace(/__OS_DIM_BRIGHT__/g, String(dimBrightPages))
      .replace(/__SANCTUARY_CHAMELEON_TOKENS__/g, JSON.stringify(chameleonEngineTokens))
      .replace(/__SANCTUARY_CTX_LABELS__/g, JSON.stringify(contextMenuLabels))
      .replace(/__SANCTUARY_FINDER_LABELS__/g, JSON.stringify(finderLabels))
      .replace(/__SANCTUARY_DOWNLOAD_EXTS__/g, JSON.stringify(schemaDownloadExts))
      .replace(/__SANCTUARY_BROWSER_NONCE__/g, SANCTUARY_BROWSER_NONCE);
  }, [browserThemeColors, dimBrightPages, chameleonEngineTokens, contextMenuLabels, finderLabels, schemaDownloadExts]);

  const navigateChildWebview = useCallback(
    (label: string, targetUrl: string, tabId?: string) => {
      const validUrl = ensureValidNavUrl(targetUrl);
      const previousHost = extractUrlOriginHost(actualUrlRef.current);
      pendingNavTargetRef.current = {
        tabId: tabId || activeBrowserTabId || '',
        targetUrl: validUrl,
        previousHost,
        until: Date.now() + 2800,
      };
      lastInjectedSignatureRef.current.delete(label);
      startTransitionFeedback();

      const recreateWebviewAtUrl = async () => {
        try {
          const appWin = getCurrentWindow();
          const existing =
            webviewsRef.current.get(label) || (await Webview.getByLabel(label).catch(() => null));
          if (existing) {
            await existing.close().catch(() => {});
            webviewsRef.current.delete(label);
          }
          const container = document.getElementById('side-panel-browser-container');
          const rect = container
            ? container.getBoundingClientRect()
            : { x: window.innerWidth, y: window.innerHeight, width: 1, height: 1 };
          const shouldShow =
            isSideBrowserOpen &&
            !blockingModalRef.current &&
            (tabId || activeBrowserTabId) === activeBrowserTabId;
          const freshWv = new Webview(appWin, label, {
            url: validUrl,
            x: shouldShow ? rect.x : 0,
            y: shouldShow ? rect.y : window.innerHeight,
            width: Math.max(1, rect.width),
            height: Math.max(1, rect.height),
            transparent: false,
            backgroundColor: wvBgTupleRef.current,
          });
          webviewsRef.current.set(label, freshWv);
          freshWv.once('tauri://created', () => {
            const script = buildInjectedScript();
            setTimeout(() => {
              invoke('webview_eval', { label, script }).catch(() => {});
            }, 90);
          });
        } catch {
          // ignore
        }
      };

      const attemptNav = (retriesLeft: number) => {
        invoke('webview_navigate', { label, url: validUrl })
          .then(() => {
            const script = buildInjectedScript();
            setTimeout(() => {
              invoke('webview_eval', { label, script }).catch(() => {});
            }, 260);
          })
          .catch(() => {
            if (retriesLeft > 0) {
              setTimeout(() => attemptNav(retriesLeft - 1), 120);
            } else {
              invoke('webview_eval', {
                label,
                script: `window.location.href = ${JSON.stringify(validUrl)};`,
              }).catch(() => {
                void recreateWebviewAtUrl();
              });
            }
          });
      };

      attemptNav(2);
    },
    [activeBrowserTabId, buildInjectedScript, isSideBrowserOpen, startTransitionFeedback]
  );

  // Re-apply script immediately when Comfort Dimmer or theme changes
  useEffect(() => {
    if (!isSideBrowserOpen || !activeBrowserTabId) return;
    const activeLabel = `side-browser-tab-${activeBrowserTabId}`;
    lastInjectedSignatureRef.current.delete(activeLabel);
    invoke('webview_eval', {
      label: activeLabel,
      script: buildInjectedScript(),
    }).catch(() => {});
  }, [dimBrightPages, themeSignature, isSideBrowserOpen, activeBrowserTabId, buildInjectedScript]);

  useEffect(() => {
    if (!isSideBrowserOpen || !activeBrowserTabId) return;

    const pollAndInject = () => {
      try {
        const activeLabel = `side-browser-tab-${activeBrowserTabId}`;

        invoke('webview_url', { label: activeLabel })
          .then((url: any) => {
            if (!url || typeof url !== 'string') return;

            const hasFsFlag = url.includes(`sanc_fs_${SANCTUARY_BROWSER_NONCE}=true`);
            if (hasFsFlag !== (window as any).__last_sanc_fs_flag) {
              (window as any).__last_sanc_fs_flag = hasFsFlag;
              setIsBrowserFullscreen(hasFsFlag);
            }

            const newTabMarker = `#sanctuary-new-tab-${SANCTUARY_BROWSER_NONCE}=`;
            if (url.includes(newTabMarker)) {
              const parts = url.split(newTabMarker);
              if (parts.length > 1) {
                const safeTargetUrl = sanitizeExternalHttpsUrl(decodeURIComponent(parts[1]));
                if (safeTargetUrl) {
                  openUrlInNewTab(safeTargetUrl);
                }
                invoke('webview_eval', {
                  label: activeLabel,
                  script:
                    "window.history.replaceState(null, '', window.location.pathname + window.location.search);",
                }).catch(() => {});
                return;
              }
            }

            if (url.includes('#sanctuary-action=')) {
              invoke('webview_eval', {
                label: activeLabel,
                script:
                  "window.history.replaceState(null, '', window.location.pathname + window.location.search);",
              }).catch(() => {});
              return;
            }

            const displayUrl = cleanDisplayUrl(url);
            if (!displayUrl || displayUrl === 'about:blank') return;

            // Shield pending programmatic navigation so stale previous-page URLs never overwrite the new step's URL
            const pending = pendingNavTargetRef.current;
            if (pending && pending.tabId === activeBrowserTabId && Date.now() < pending.until) {
              const reportedHost = extractUrlOriginHost(displayUrl);
              const targetHost = extractUrlOriginHost(pending.targetUrl);
              if (
                pending.previousHost &&
                targetHost &&
                pending.previousHost !== targetHost &&
                reportedHost === pending.previousHost
              ) {
                return;
              }
              if (
                normalizeUrlForCompare(displayUrl) === normalizeUrlForCompare(pending.targetUrl) ||
                (targetHost && reportedHost === targetHost)
              ) {
                pendingNavTargetRef.current = null;
                setIsPageTransitioning(false);
              }
            }

            if (displayUrl !== actualUrlRef.current) {
              actualUrlRef.current = displayUrl;
              setActualCurrentUrl(displayUrl);
              if (!isUrlInputFocusedRef.current) {
                setLocalUrlInput(displayUrl);
              }

              setBrowserTabs((prevTabs: any[]) => {
                const idx = prevTabs.findIndex((tab) => tab.id === activeBrowserTabId);
                if (idx !== -1 && prevTabs[idx].url !== displayUrl) {
                  const newTabs = [...prevTabs];
                  const isGuidedTab = String(newTabs[idx].id).startsWith('guided_');
                  newTabs[idx] = {
                    ...newTabs[idx],
                    url: displayUrl,
                    title: isGuidedTab
                      ? newTabs[idx].title || formatReadableUrlTitle(displayUrl)
                      : formatReadableUrlTitle(displayUrl),
                  };
                  return newTabs;
                }
                return prevTabs;
              });

              recordHistoryVisit(displayUrl);
            }

            const docSig = `${displayUrl}::${themeSignature}`;
            if (lastInjectedSignatureRef.current.get(activeLabel) !== docSig) {
              lastInjectedSignatureRef.current.set(activeLabel, docSig);
              const script = buildInjectedScript();
              invoke('webview_eval', {
                label: activeLabel,
                script,
              }).catch(() => {});
              setTimeout(() => {
                invoke('webview_eval', { label: activeLabel, script }).catch(() => {});
              }, 380);
            }
          })
          .catch(() => {});
      } catch {
        // ignore
      }
    };

    pollAndInject();
    const interval = setInterval(() => {
      if (getSanctuaryPowerState().mode === 'minimized') return;
      pollAndInject();
    }, 450);

    return () => clearInterval(interval);
  }, [
    isSideBrowserOpen,
    activeBrowserTabId,
    themeSignature,
    buildInjectedScript,
    openUrlInNewTab,
    recordHistoryVisit,
    setBrowserTabs,
  ]);

  useEffect(() => {
    if (isSideBrowserOpen) {
      if (!hasInitialized) {
        setHasInitialized(true);
      }
      if (browserTabs.length === 0) {
        const initialUrl = ensureValidNavUrl(sideBrowserUrl || 'https://www.google.com');
        const id = Date.now().toString();
        setBrowserTabs([
          {
            id,
            url: initialUrl,
            title: formatReadableUrlTitle(initialUrl),
            sleeping: false,
            navSeq: 1,
          },
        ]);
        setActiveBrowserTabId(id);
        actualUrlRef.current = initialUrl;
        setActualCurrentUrl(initialUrl);
        setLocalUrlInput(initialUrl);
        recordHistoryVisit(initialUrl);
      } else if (activeBrowserTabId) {
        // Wake the active tab automatically if it was hibernated while the browser drawer was closed
        const activeTab = browserTabs.find((tab) => tab.id === activeBrowserTabId);
        if (activeTab?.sleeping) {
          setBrowserTabs((prevTabs: any[]) =>
            prevTabs.map((tab) =>
              tab.id === activeBrowserTabId ? { ...tab, sleeping: false } : tab
            )
          );
        }
      }
    }
  }, [
    isSideBrowserOpen,
    hasInitialized,
    browserTabs,
    activeBrowserTabId,
    sideBrowserUrl,
    setBrowserTabs,
    setActiveBrowserTabId,
    recordHistoryVisit,
  ]);

  // Auto-hibernate hidden child WebView2 processes 15s after SidePanelBrowser closes (when no queue/download is active)
  // so third-party websites never keep 200-600 MB of Chromium renderers + ad/video network alive in the background.
  useEffect(() => {
    if (
      !hasInitialized ||
      isSideBrowserOpen ||
      isBlockingModalOpen ||
      guidedBrowserQueue.length > 0 ||
      downloadsQueue.length > 0
    ) {
      return;
    }
    const hasLiveTab = browserTabs.some((tab) => !tab.sleeping);
    if (!hasLiveTab && webviewsRef.current.size === 0) return;

    const sleepTimer = window.setTimeout(() => {
      const st = useModalStore.getState();
      if (
        st.isSideBrowserOpen ||
        st.guidedBrowserQueue.length > 0 ||
        st.downloadsQueue.length > 0
      ) {
        return;
      }
      setBrowserTabs((prevTabs: any[]) =>
        prevTabs.some((t) => !t.sleeping)
          ? prevTabs.map((t) => (t.sleeping ? t : { ...t, sleeping: true }))
          : prevTabs
      );
    }, 15000);

    return () => window.clearTimeout(sleepTimer);
  }, [
    hasInitialized,
    isSideBrowserOpen,
    isBlockingModalOpen,
    guidedBrowserQueue.length,
    downloadsQueue.length,
    browserTabs,
    setBrowserTabs,
  ]);

  // Sync Omnibox URL state when switching between tabs or stepping Guided Queue
  useEffect(() => {
    if (activeBrowserTabId) {
      const activeTab = browserTabs.find((tab) => tab.id === activeBrowserTabId);
      if (activeTab && activeTab.url) {
        actualUrlRef.current = activeTab.url;
        setActualCurrentUrl(activeTab.url);
        if (!isUrlInputFocusedRef.current) {
          setLocalUrlInput(activeTab.url);
        }
      }
    }
  }, [activeBrowserTabId, browserTabs]);

  useEffect(() => {
    if (!isDesktop()) return;
    const unlistenPromise = listen('webview-video-fullscreen', (event: any) => {
      setIsBrowserFullscreen(event.payload === 'true' || event.payload === true);
    });

    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  useEffect(() => {
    if (!hasInitialized) return;

    const appWindow = getCurrentWindow();
    let isUnmounted = false;
    let pendingUpdate = false;
    let isUpdating = false;

    const applyWebviewGeometry = async (
      label: string,
      wv: Webview,
      rect: { x: number; y: number; width: number; height: number },
      shouldShow: boolean
    ) => {
      const prev = lastAppliedBoundsRef.current.get(label);
      if (!shouldShow) {
        if (!prev || prev.visible) {
          let hidOk = true;
          await wv.hide().catch(() => {
            hidOk = false;
          });
          if (hidOk) {
            lastAppliedBoundsRef.current.set(label, {
              x: prev?.x ?? 0,
              y: prev?.y ?? 0,
              w: prev?.w ?? 0,
              h: prev?.h ?? 0,
              visible: false,
            });
          }
        }
        return;
      }

      const x = Math.round(rect.x);
      const y = Math.round(rect.y);
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));

      if (
        prev &&
        prev.visible &&
        prev.x === x &&
        prev.y === y &&
        prev.w === w &&
        prev.h === h
      ) {
        return;
      }

      const ops: Promise<any>[] = [];
      if (!prev || prev.x !== x || prev.y !== y) {
        ops.push(wv.setPosition(new LogicalPosition(x, y)).catch(() => {}));
      }
      if (!prev || prev.w !== w || prev.h !== h) {
        ops.push(wv.setSize(new LogicalSize(w, h)).catch(() => {}));
      }
      if (ops.length > 0) {
        await Promise.all(ops);
      }
      if (!prev || !prev.visible) {
        await wv.show().catch(() => {});
      }
      lastAppliedBoundsRef.current.set(label, { x, y, w, h, visible: true });
    };

    const updateBounds = async () => {
      if (isUnmounted || !containerRef.current || !activeBrowserTabId) return;

      if (isUpdating) {
        pendingUpdate = true;
        return;
      }
      isUpdating = true;
      try {
        const activeLabel = `side-browser-tab-${activeBrowserTabId}`;
        let activeWv = webviewsRef.current.get(activeLabel);
        if (!activeWv) {
          const existing = await Webview.getByLabel(activeLabel).catch(() => null);
          if (existing) {
            webviewsRef.current.set(activeLabel, existing);
            activeWv = existing;
          }
        }
        if (activeWv) {
          const shouldShow = isSideBrowserOpen && !blockingModalRef.current;
          const rect = containerRef.current.getBoundingClientRect();
          if (!shouldShow || (rect.width > 0 && rect.height > 0)) {
            await applyWebviewGeometry(activeLabel, activeWv, rect, shouldShow);
          }
        }
      } catch (e) {
        if (!String(e).includes('webview not found')) {
          console.error('Failed to update webview bounds:', e);
        }
      } finally {
        isUpdating = false;
        if (pendingUpdate && !isUnmounted) {
          pendingUpdate = false;
          requestAnimationFrame(updateBounds);
        }
      }
    };

    updateBoundsFnRef.current = () => {
      void updateBounds();
    };

    const syncWebviews = async () => {
      if (isUnmounted) return;
      const currentTabs = browserTabsRef.current;

      const activeWebviewsCount = currentTabs.filter((tab) => !tab.sleeping).length;
      if (activeWebviewsCount > maxActiveWebviews) {
        const oldestNonActive = currentTabs.find(
          (tab) => !tab.sleeping && tab.id !== activeBrowserTabId
        );
        if (oldestNonActive) {
          const newTabs = currentTabs.map((tab) =>
            tab.id === oldestNonActive.id ? { ...tab, sleeping: true } : tab
          );
          setBrowserTabs(newTabs);
          return;
        }
      }

      const validOpenLabels = new Set(
        currentTabs.filter((tab) => !tab.sleeping).map((tab) => `side-browser-tab-${tab.id}`)
      );
      const existingWebviews = await getAllWebviews().catch(() => []);
      for (const w of existingWebviews) {
        if (w.label.startsWith('side-browser-tab-')) {
          if (validOpenLabels.has(w.label)) {
            if (!webviewsRef.current.has(w.label)) {
              webviewsRef.current.set(w.label, w);
            }
          } else {
            await w.close().catch(() => {});
            webviewsRef.current.delete(w.label);
            lastAppliedBoundsRef.current.delete(w.label);
            lastInjectedSignatureRef.current.delete(w.label);
          }
        }
      }

      if (isUnmounted) return;

      const container = document.getElementById('side-panel-browser-container');
      const containerRect = container
        ? container.getBoundingClientRect()
        : { x: 0, y: 0, width: 800, height: 600 };

      for (const tab of currentTabs) {
        const label = `side-browser-tab-${tab.id}`;

        if (tab.sleeping) {
          if (webviewsRef.current.has(label)) {
            webviewsRef.current.get(label)?.close().catch(() => {});
            webviewsRef.current.delete(label);
            lastAppliedBoundsRef.current.delete(label);
            appliedNavSeqRef.current.delete(tab.id);
            lastInjectedSignatureRef.current.delete(label);
          }
          continue;
        }

        let wv = webviewsRef.current.get(label);
        const tabNavSeq = tab.navSeq || 1;

        const isTabActive =
          isSideBrowserOpen && !blockingModalRef.current && tab.id === activeBrowserTabId;
        const initX = Math.round(containerRect.x);
        const initY = Math.round(containerRect.y);
        const initW = Math.max(120, Math.round(containerRect.width));
        const initH = Math.max(120, Math.round(containerRect.height));

        if (!wv) {
          appliedNavSeqRef.current.set(tab.id, tabNavSeq);
          startTransitionFeedback();
          wv = new Webview(appWindow, label, {
            url: ensureValidNavUrl(tab.url),
            x: initX,
            y: initY,
            width: initW,
            height: initH,
            transparent: false,
            backgroundColor: wvBgTupleRef.current,
          });
          webviewsRef.current.set(label, wv);
          lastAppliedBoundsRef.current.set(label, {
            x: initX,
            y: initY,
            w: initW,
            h: initH,
            visible: true,
          });
          if (!isTabActive) {
            wv.hide()
              .then(() => {
                lastAppliedBoundsRef.current.set(label, {
                  x: initX,
                  y: initY,
                  w: initW,
                  h: initH,
                  visible: false,
                });
              })
              .catch(() => {});
          }
          wv.once('tauri://created', () => {
            const modalNow = useModalStore.getState();
            const stillVisible =
              modalNow.isSideBrowserOpen &&
              !blockingModalRef.current &&
              modalNow.activeBrowserTabId === tab.id;
            if (!stillVisible) {
              wv?.hide()
                .then(() => {
                  const cur = lastAppliedBoundsRef.current.get(label);
                  lastAppliedBoundsRef.current.set(label, {
                    x: cur?.x ?? initX,
                    y: cur?.y ?? initY,
                    w: cur?.w ?? initW,
                    h: cur?.h ?? initH,
                    visible: false,
                  });
                })
                .catch(() => {});
              return;
            }
            const script = buildInjectedScript();
            setTimeout(() => {
              if (!useModalStore.getState().isSideBrowserOpen) return;
              invoke('webview_eval', { label, script }).catch(() => {});
            }, 90);
          });
        } else {
          // Deterministically navigate existing child Webview whenever navSeq increments
          const lastSeq = appliedNavSeqRef.current.get(tab.id);
          if (lastSeq === undefined || lastSeq !== tabNavSeq) {
            appliedNavSeqRef.current.set(tab.id, tabNavSeq);
            navigateChildWebview(label, tab.url, tab.id);
          }

          await applyWebviewGeometry(label, wv, containerRect, isTabActive);
        }
      }

      const tabLabels = new Set(currentTabs.map((tab) => `side-browser-tab-${tab.id}`));
      for (const [label, wv] of Array.from(webviewsRef.current.entries())) {
        if (!tabLabels.has(label)) {
          wv.close().catch(() => {});
          webviewsRef.current.delete(label);
          lastAppliedBoundsRef.current.delete(label);
          lastInjectedSignatureRef.current.delete(label);
        }
      }
    };

    void syncWebviews();

    const observer = new ResizeObserver(() => {
      void updateBounds();
    });

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    const handleWindowResize = () => {
      void updateBounds();
    };
    window.addEventListener('resize', handleWindowResize);

    let wasMinimized = getSanctuaryPowerState().mode === 'minimized';
    const unsubscribePower = subscribeSanctuaryPowerState((power) => {
      if (power.mode === 'minimized') {
        wasMinimized = true;
      } else if (wasMinimized) {
        wasMinimized = false;
        lastAppliedBoundsRef.current.clear();
        void updateBounds();
      }
    });

    return () => {
      isUnmounted = true;
      unsubscribePower();
      observer.disconnect();
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [
    hasInitialized,
    tabsStructureKey,
    maxActiveWebviews,
    setBrowserTabs,
    activeBrowserTabId,
    isSideBrowserOpen,
    isBlockingModalOpen,
    buildInjectedScript,
    navigateChildWebview,
    startTransitionFeedback,
  ]);

  useEffect(() => {
    return () => {
      for (const wv of Array.from(webviewsRef.current.values())) {
        wv.close().catch(() => {});
      }
      webviewsRef.current.clear();
    };
  }, []);

  const lastProcessedTriggerRef = useRef(sideBrowserTrigger);

  const handleNavigate = useCallback(
    async (urlToNavigate: string, customTitle?: string) => {
      const trimmed = (urlToNavigate || '').trim();
      if (!trimmed) return;

      const finalUrl = ensureValidNavUrl(trimmed);

      actualUrlRef.current = finalUrl;
      setActualCurrentUrl(finalUrl);
      setLocalUrlInput(finalUrl);
      recordHistoryVisit(finalUrl, customTitle);

      if (!activeBrowserTabId || browserTabs.length === 0) {
        const newId = crypto.randomUUID();
        setBrowserTabs([
          {
            id: newId,
            url: finalUrl,
            title: customTitle || formatReadableUrlTitle(finalUrl),
            sleeping: false,
            navSeq: 1,
          },
        ]);
        setActiveBrowserTabId(newId);
        return;
      }

      const label = `side-browser-tab-${activeBrowserTabId}`;
      setBrowserTabs((prevTabs: any[]) =>
        prevTabs.map((tab) => {
          if (tab.id !== activeBrowserTabId) return tab;
          const nextSeq = (tab.navSeq || 1) + 1;
          appliedNavSeqRef.current.set(tab.id, nextSeq);
          return {
            ...tab,
            url: finalUrl,
            title: customTitle || formatReadableUrlTitle(finalUrl),
            sleeping: false,
            navSeq: nextSeq,
          };
        })
      );
      navigateChildWebview(label, finalUrl, activeBrowserTabId);

      setTimeout(() => updateBoundsFnRef.current?.(), 80);
    },
    [
      activeBrowserTabId,
      browserTabs.length,
      navigateChildWebview,
      recordHistoryVisit,
      setActiveBrowserTabId,
      setBrowserTabs,
    ]
  );

  // External URL open trigger (e.g. handleOpenUrl from anywhere in Sanctuary OS)
  useEffect(() => {
    if (sideBrowserTrigger !== lastProcessedTriggerRef.current) {
      if (!isSideBrowserOpen || !hasInitialized || !sideBrowserUrl) return;
      lastProcessedTriggerRef.current = sideBrowserTrigger;
      const finalUrl = ensureValidNavUrl(sideBrowserUrl);
      const activeTab = browserTabs.find((tab) => tab.id === activeBrowserTabId);

      if (!activeBrowserTabId || browserTabs.length === 0) {
        openUrlInNewTab(finalUrl);
      } else if (
        activeTab &&
        (activeTab.url === 'about:blank' ||
          normalizeUrlForCompare(activeTab.url) === normalizeUrlForCompare(finalUrl))
      ) {
        void handleNavigate(finalUrl);
      } else {
        openUrlInNewTab(finalUrl);
      }
    }
  }, [
    sideBrowserTrigger,
    sideBrowserUrl,
    hasInitialized,
    isSideBrowserOpen,
    activeBrowserTabId,
    browserTabs,
    openUrlInNewTab,
    handleNavigate,
  ]);

  const handleFindDownloadsOnPage = useCallback(() => {
    if (!activeBrowserTabId) return;
    const label = `side-browser-tab-${activeBrowserTabId}`;
    const guidedHints: string[] = [];
    if (guidedBrowserQueue.length > 0) {
      const currentItem =
        guidedBrowserQueue[guidedBrowserIndex] || guidedBrowserQueue[0];
      if (currentItem?.name) {
        const cleaned = formatCleanModTitle(currentItem.name) || String(currentItem.name);
        if (cleaned.trim().length >= 3) {
          guidedHints.push(cleaned.trim().toLowerCase());
        }
      }
      if (Array.isArray(currentItem?.installedFiles)) {
        for (const f of currentItem.installedFiles) {
          const base = String(f || '')
            .split(/[\\/]/)
            .pop()
            ?.replace(/\.[^.]+$/, '')
            .replace(/[-_.\s]*v?\d+(?:\.\d+)*$/i, '')
            .trim()
            .toLowerCase();
          if (base && base.length >= 3) {
            guidedHints.push(base);
          }
        }
      }
    }
    const hintsJson = JSON.stringify(Array.from(new Set(guidedHints)).slice(0, 8));
    invoke('webview_eval', {
      label,
      script: `${buildInjectedScript()}; if (typeof window.__sanc_find_downloads === 'function') { window.__sanc_find_downloads(false, ${hintsJson}, 1); }`,
    }).catch(() => {});
  }, [activeBrowserTabId, buildInjectedScript, guidedBrowserIndex, guidedBrowserQueue]);

  const handleOpenInSystemBrowser = useCallback(
    (explicitUrl?: string) => {
      if (explicitUrl) {
        const safe = sanitizeExternalHttpsUrl(explicitUrl);
        if (safe) {
          import('@tauri-apps/plugin-opener').then((m) => m.openUrl(safe)).catch(() => {});
          if (guidedBrowserQueue.length > 0) {
            useStore
              .getState()
              .pushStatus(
                t(
                  'guided_queue_external_watcher_toast',
                  'Opened in system browser — Auto-Import Watcher is active for your Downloads folder.'
                ),
                'info'
              );
          }
        }
        return;
      }
      invoke('webview_url', { label: `side-browser-tab-${activeBrowserTabId}` })
        .then((url) => {
          const safe = sanitizeExternalHttpsUrl((url as string) || actualUrlRef.current);
          if (safe) {
            import('@tauri-apps/plugin-opener').then((m) => m.openUrl(safe)).catch(() => {});
          }
        })
        .catch(() => {
          const safe = sanitizeExternalHttpsUrl(actualUrlRef.current || localUrlInput);
          if (safe) {
            import('@tauri-apps/plugin-opener').then((m) => m.openUrl(safe)).catch(() => {});
          }
        });
    },
    [activeBrowserTabId, guidedBrowserQueue.length, localUrlInput, t]
  );

  const createNewTab = () => {
    openUrlInNewTab('https://www.google.com');
  };

  const closeTab = (e: React.MouseEvent, idToClose: string) => {
    e.stopPropagation();
    const newTabs = browserTabs.filter((tab) => tab.id !== idToClose);
    if (newTabs.length === 0) {
      setIsSideBrowserOpen(false);
      setBrowserTabs([]);
      setActiveBrowserTabId(null);
    } else if (activeBrowserTabId === idToClose) {
      const idx = browserTabs.findIndex((tab) => tab.id === idToClose);
      const prevTab = newTabs[Math.max(0, idx - 1)];
      setActiveBrowserTabId(prevTab.id);
      const wokenTabs = newTabs.map((tab) =>
        tab.id === prevTab.id ? { ...tab, sleeping: false } : tab
      );
      setBrowserTabs(wokenTabs);
    } else {
      setBrowserTabs(newTabs);
    }
  };

  const activeTabObj = useMemo(
    () => browserTabs.find((tab) => tab.id === activeBrowserTabId) || null,
    [browserTabs, activeBrowserTabId]
  );

  const currentActiveUrl = useMemo(() => {
    const candidate = actualCurrentUrl || activeTabObj?.url || localUrlInput || '';
    return cleanDisplayUrl(candidate);
  }, [actualCurrentUrl, activeTabObj, localUrlInput]);

  const omniboxParts = useMemo(
    () => parseOmniboxSegments(currentActiveUrl || localUrlInput),
    [currentActiveUrl, localUrlInput]
  );

  const safeBookmarks = useMemo(() => {
    if (!Array.isArray(browserBookmarks)) return [];
    return browserBookmarks.filter(
      (b) => b && typeof b.url === 'string' && b.url.trim().length > 0
    );
  }, [browserBookmarks]);

  const safeHistory = useMemo(() => {
    if (!Array.isArray(browserHistory)) return [];
    return browserHistory.filter(
      (h) =>
        h &&
        typeof h.url === 'string' &&
        h.url.trim().length > 0 &&
        h.url !== 'about:blank'
    );
  }, [browserHistory]);

  const isCurrentUrlBookmarked = useMemo(() => {
    if (!currentActiveUrl || currentActiveUrl === 'about:blank') return false;
    const normCurrent = normalizeUrlForCompare(currentActiveUrl);
    return safeBookmarks.some((b) => normalizeUrlForCompare(b.url) === normCurrent);
  }, [currentActiveUrl, safeBookmarks]);

  const toggleBookmark = useCallback(() => {
    const urlToBookmark = cleanDisplayUrl(
      actualCurrentUrl || activeTabObj?.url || localUrlInput
    );
    if (!urlToBookmark || urlToBookmark === 'about:blank') return;

    const normTarget = normalizeUrlForCompare(urlToBookmark);
    const existsAlready = safeBookmarks.some(
      (b) => normalizeUrlForCompare(b.url) === normTarget
    );

    if (existsAlready) {
      setBrowserBookmarks(
        safeBookmarks.filter((b) => normalizeUrlForCompare(b.url) !== normTarget)
      );
    } else {
      const readableTitle = formatReadableUrlTitle(urlToBookmark, activeTabObj?.title);
      setBrowserBookmarks([{ url: urlToBookmark, title: readableTitle }, ...safeBookmarks]);
    }
  }, [actualCurrentUrl, activeTabObj, localUrlInput, safeBookmarks, setBrowserBookmarks]);

  const filteredBookmarks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return safeBookmarks;
    return safeBookmarks.filter((b) => {
      const titleStr = String(b.title || '').toLowerCase();
      const urlStr = String(b.url || '').toLowerCase();
      return titleStr.includes(q) || urlStr.includes(q);
    });
  }, [safeBookmarks, searchQuery]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return safeHistory;
    return safeHistory.filter((h) => {
      const titleStr = String(h.title || '').toLowerCase();
      const urlStr = String(h.url || '').toLowerCase();
      return titleStr.includes(q) || urlStr.includes(q);
    });
  }, [safeHistory, searchQuery]);

  const groupedHistory = useMemo(() => {
    const groups: Record<string, typeof safeHistory> = {};
    filteredHistory.forEach((h) => {
      const ts = typeof h.timestamp === 'number' && !isNaN(h.timestamp) ? h.timestamp : Date.now();
      const dateLabel = new Date(ts).toLocaleDateString(undefined, {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
      if (!groups[dateLabel]) groups[dateLabel] = [];
      groups[dateLabel].push(h);
    });
    return groups;
  }, [filteredHistory]);

  if (!hasInitialized) return null;

  const isSecureUrl = /^https:\/\//i.test(currentActiveUrl || localUrlInput);

  return (
    <div
      style={{ display: isSideBrowserOpen ? 'block' : 'none' }}
      className={
        isBlockingModalOpen
          ? 'opacity-0 pointer-events-none transition-opacity duration-200'
          : 'opacity-100 transition-opacity duration-200'
      }
    >
      <SidePanel
        isOpen={isSideBrowserOpen}
        keepMounted={true}
        onClose={() => {
          if (guidedBrowserQueue.length > 0) {
            clearGuidedBrowserQueue();
          }
          setIsSideBrowserOpen(false);
        }}
        backdropZ="z-[999999]"
        panelZ="z-[1000000]"
        hideHeader={true}
        noPadding={true}
        noScroll={true}
        isResizable={!isBrowserFullscreen}
        defaultWidth={Math.max(700, Math.round(window.innerWidth * 0.54))}
        panelClass={
          isBrowserFullscreen
            ? '!top-[0px] !inset-x-0 !bottom-0 !border-0 !rounded-none'
            : '!top-[0px] !bottom-0 !border-y-0 !border-r-0'
        }
        panelStyle={isBrowserFullscreen ? { width: '100vw', right: 0 } : { right: 0 }}
      >
        {/* Liquid Glass Browser Chrome Header */}
        <div className="px-4 pt-3.5 pb-3 sm:px-5 sm:pt-4 sm:pb-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] shrink-0 relative z-30 flex flex-col gap-2.5">
          {/* Row 1: Navigation Controls, Dual-Mode Smart Omnibox & Window Actions */}
          <div className="flex items-center gap-2 w-full">
            {/* Back / Forward / Refresh Cluster */}
            <div className="glass-surface rounded-2xl h-10 divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center shrink-0 overflow-hidden">
              <PanelHeaderButton
                icon={t('icon_arrow_back', 'arrow_back')}
                tooltip={t('nav_prev', 'Back')}
                onClick={() => {
                  const label = `side-browser-tab-${activeBrowserTabId}`;
                  startTransitionFeedback();
                  invoke('webview_eval', { label, script: 'window.history.back()' }).catch(
                    () => {}
                  );
                }}
              />
              <PanelHeaderButton
                icon={t('icon_arrow_forward', 'arrow_forward')}
                tooltip={t('nav_next', 'Forward')}
                onClick={() => {
                  const label = `side-browser-tab-${activeBrowserTabId}`;
                  startTransitionFeedback();
                  invoke('webview_eval', { label, script: 'window.history.forward()' }).catch(
                    () => {}
                  );
                }}
              />
              <PanelHeaderButton
                icon={t('icon_refresh', 'refresh')}
                tooltip={t('btn_refresh', 'Refresh')}
                onClick={() => {
                  const label = `side-browser-tab-${activeBrowserTabId}`;
                  startTransitionFeedback();
                  invoke('webview_eval', { label, script: 'window.location.reload()' }).catch(
                    () => {}
                  );
                }}
              />
            </div>

            {/* Dual-Mode Smart Omnibox (Clean Domain + Path when idle, Full Editable URL on click) */}
            <div
              onClick={() => {
                if (!isUrlInputFocused) {
                  setLocalUrlInput(currentActiveUrl || localUrlInput);
                  isUrlInputFocusedRef.current = true;
                  setIsUrlInputFocused(true);
                  setTimeout(() => {
                    urlInputElRef.current?.focus();
                    urlInputElRef.current?.select();
                  }, 0);
                }
              }}
              className="glass-surface rounded-2xl px-3 h-10 flex-1 min-w-0 flex items-center gap-2 focus-within:!border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all relative cursor-text"
            >
              <span
                className={`material-symbols-outlined !text-[16px] shrink-0 ${
                  isPageTransitioning
                    ? 'text-[var(--accent)] animate-spin'
                    : isSecureUrl
                      ? 'text-[var(--accent)] opacity-90'
                      : 'text-[var(--subtext)]'
                }`}
              >
                {isPageTransitioning
                  ? t('icon_progress_activity', 'progress_activity')
                  : isSecureUrl
                    ? t('icon_lock', 'lock')
                    : t('icon_public', 'public')}
              </span>

              {isUrlInputFocused ? (
                <>
                  <input
                    ref={urlInputElRef}
                    type="text"
                    value={localUrlInput}
                    onFocus={() => {
                      isUrlInputFocusedRef.current = true;
                      setIsUrlInputFocused(true);
                    }}
                    onBlur={() => {
                      isUrlInputFocusedRef.current = false;
                      setIsUrlInputFocused(false);
                      setLocalUrlInput(currentActiveUrl || actualUrlRef.current);
                    }}
                    onChange={(e) => setLocalUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                        void handleNavigate(localUrlInput);
                      } else if (e.key === 'Escape') {
                        setLocalUrlInput(currentActiveUrl || actualUrlRef.current);
                        e.currentTarget.blur();
                      }
                    }}
                    className="no-text-case flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-[var(--text)] font-mono placeholder-[var(--subtext)]/70"
                    placeholder={t('browser_url', 'URL')}
                  />
                  {localUrlInput && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setLocalUrlInput('');
                        urlInputElRef.current?.focus();
                      }}
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-[var(--subtext)] opacity-60 hover:opacity-100 hover:text-[var(--text)] transition-opacity shrink-0 cursor-pointer"
                    >
                      <span className="material-symbols-outlined !text-[14px]">
                        {t('icon_close', 'close')}
                      </span>
                    </button>
                  )}
                </>
              ) : (
                <div className="no-text-case flex-1 min-w-0 flex items-baseline gap-0.5 truncate select-none">
                  {omniboxParts.host ? (
                    <>
                      <span className="text-xs font-black text-[var(--text)] tracking-tight shrink-0">
                        {omniboxParts.host}
                      </span>
                      {omniboxParts.path && (
                        <span className="text-xs font-medium text-[var(--subtext)] opacity-65 truncate">
                          {omniboxParts.path}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-[var(--subtext)] opacity-65 truncate">
                      {t('browser_url', 'URL')}
                    </span>
                  )}
                </div>
              )}

              <div
                onClick={(e) => e.stopPropagation()}
                className="flex items-center gap-0.5 shrink-0 pl-1 border-l border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
              >
                <div className="relative group/copyurlbtn shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (currentActiveUrl) {
                        copyTextToClipboard(currentActiveUrl);
                        useStore
                          .getState()
                          .pushStatus(
                            t('browser_url_copied_toast', 'Copied page URL to clipboard.'),
                            'info'
                          );
                      }
                    }}
                    className="w-7 h-7 rounded-xl flex items-center justify-center text-[var(--subtext)] hover:text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] transition-all active:scale-95 cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[15px]">
                      {t('icon_content_copy', 'content_copy')}
                    </span>
                  </button>
                  <HoverTooltip
                    title={t('browser_ctx_copy_link', 'Copy Link Address')}
                    vAlign="bottom"
                  />
                </div>

                <div className="relative group/starbtn shrink-0">
                  <button
                    type="button"
                    onClick={toggleBookmark}
                    className={`w-7 h-7 rounded-xl flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                      isCurrentUrlBookmarked
                        ? 'text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)]'
                        : 'text-[var(--subtext)] hover:text-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]'
                    }`}
                  >
                    <span
                      className="material-symbols-outlined !text-[17px]"
                      style={{
                        fontVariationSettings: isCurrentUrlBookmarked ? "'FILL' 1" : "'FILL' 0",
                      }}
                    >
                      {t('icon_star', 'star')}
                    </span>
                  </button>
                  <HoverTooltip
                    title={
                      isCurrentUrlBookmarked
                        ? t('browser_bookmarked', 'Bookmarked')
                        : t('browser_bookmark_current', 'Bookmark Current Page')
                    }
                    vAlign="bottom"
                  />
                </div>
              </div>
            </div>

            {/* Right Action & Window Control Cluster */}
            <div className="glass-surface rounded-2xl h-10 divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center shrink-0 overflow-hidden">
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t('icon_open_in_new', 'open_in_new')}
                  tooltip={t('browser_open_external', 'Open External')}
                  onClick={() => handleOpenInSystemBrowser()}
                />
                <PanelHeaderButton
                  icon={
                    isBookmarksDropdownOpen
                      ? t('icon_menu_open', 'menu_open')
                      : t('icon_bookmarks', 'bookmarks')
                  }
                  isActive={isBookmarksDropdownOpen}
                  tooltip={`${t('browser_bookmarks', 'Bookmarks')} & ${t(
                    'browser_history',
                    'History'
                  )}`}
                  onClick={() => setIsBookmarksDropdownOpen((prev) => !prev)}
                />
                <PanelHeaderButton
                  icon={
                    isBrowserFullscreen
                      ? t('icon_fullscreen_exit', 'fullscreen_exit')
                      : t('icon_fullscreen', 'fullscreen')
                  }
                  isActive={isBrowserFullscreen}
                  tooltip={
                    isBrowserFullscreen
                      ? t('btn_exit_fullscreen', 'Exit Fullscreen')
                      : t('btn_fullscreen', 'Fullscreen')
                  }
                  onClick={() => setIsBrowserFullscreen((prev) => !prev)}
                />
              </PanelHeaderGroup>

              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t('icon_close', 'close')}
                  tooltip={t('btn_close', 'Close')}
                  variant="danger"
                  onClick={() => setIsSideBrowserOpen(false)}
                />
              </PanelHeaderGroup>
            </div>
          </div>

          {/* Row 2: Smoked Frosted Tab Strip + Live Page Helpers (Find Downloads & Comfort Dimmer) */}
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-0.5 min-w-0 flex-1">
              {browserTabs.map((tab) => {
                const isActive = tab.id === activeBrowserTabId;
                const tabTitle = formatReadableUrlTitle(tab.url, tab.title);
                return (
                  <div
                    key={tab.id}
                    onClick={() => {
                      setActiveBrowserTabId(tab.id);
                      if (tab.sleeping) {
                        setBrowserTabs((prev) =>
                          prev.map((item) =>
                            item.id === tab.id ? { ...item, sleeping: false } : item
                          )
                        );
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) closeTab(e as any, tab.id);
                    }}
                    className={`group h-8 pl-2.5 pr-1.5 rounded-xl flex items-center gap-1.5 shrink-0 cursor-pointer transition-all select-none ${
                      isActive
                        ? 'sa-glass-active text-[var(--text)]'
                        : 'bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] opacity-75 hover:opacity-100'
                    } ${tab.sleeping ? 'opacity-50' : ''}`}
                  >
                    <span
                      className={`material-symbols-outlined !text-[14px] shrink-0 transition-colors ${
                        isActive
                          ? 'text-[var(--accent)]'
                          : 'text-[var(--subtext)] opacity-70 group-hover:text-[var(--text)]'
                      }`}
                    >
                      {tab.sleeping
                        ? t('icon_bedtime', 'bedtime')
                        : String(tab.id).startsWith('guided_')
                          ? t('icon_playlist_play', 'playlist_play')
                          : t('icon_language', 'language')}
                    </span>

                    <span className="max-w-[200px] truncate text-[11px] font-bold tracking-tight">
                      {tabTitle}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => closeTab(e, tab.id)}
                      className={`w-5 h-5 rounded-lg flex items-center justify-center shrink-0 transition-all hover:bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] hover:text-[var(--danger)] cursor-pointer ${
                        isActive ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      <span className="material-symbols-outlined !text-[12px]">
                        {t('icon_close', 'close')}
                      </span>
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={createNewTab}
                className="relative group/newtabbtn w-8 h-8 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_9%,transparent)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-center shrink-0 text-[var(--subtext)] hover:text-[var(--text)] active:scale-95 transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined !text-[16px]">
                  {t('icon_add', 'add')}
                </span>
                <HoverTooltip title={t('browser_new_tab', 'New Tab')} vAlign="top" />
              </button>
            </div>

            {/* Creator-Safe Live Page Assist Pills (Find Downloads + Dim Bright Sites) */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleFindDownloadsOnPage}
                className="relative group/finddl h-8 px-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider transition-all active:scale-95 cursor-pointer"
              >
                <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                  {t('icon_travel_explore', 'travel_explore')}
                </span>
                <span className="hidden sm:inline">
                  {t('browser_find_downloads_btn', 'Find Downloads')}
                </span>
                <HoverTooltip
                  title={t('browser_find_downloads_btn', 'Find Downloads')}
                  description={t(
                    'browser_find_downloads_desc',
                    'Highlights and scrolls to download buttons or archive links visible on the current page.'
                  )}
                  icon={t('icon_travel_explore', 'travel_explore')}
                  variant="accent"
                  align="right"
                  vAlign="top"
                />
              </button>

              {!browserThemeColors.isLight && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !dimBrightPages;
                    setDimBrightPages(next);
                    try {
                      localStorage.setItem('sanctuary_browser_dim_bright', String(next));
                    } catch {
                      // ignore
                    }
                  }}
                  className={`relative group/dimbtn w-8 h-8 rounded-xl glass-surface border flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                    dimBrightPages
                      ? 'border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[var(--accent)]'
                      : 'border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]'
                  }`}
                >
                  <span className="material-symbols-outlined !text-[15px]">
                    {t('icon_contrast', 'contrast')}
                  </span>
                  <HoverTooltip
                    title={t('browser_comfort_dimmer_title', 'Dim Bright Sites')}
                    description={t(
                      'browser_comfort_dimmer_desc',
                      'Softens pure-white page glare to blend comfortably with dark {Chameleons} without altering site layout.'
                    )}
                    icon={t('icon_contrast', 'contrast')}
                    align="right"
                    vAlign="top"
                  />
                </button>
              )}
            </div>
          </div>

          {/* Row 3: Guided Update Queue (1 of N) Sculpted 2-Tier Stepper & Continuous Glass Progress Rail */}
          {guidedBrowserQueue.length > 0 &&
            (() => {
              const currentItem =
                guidedBrowserQueue[guidedBrowserIndex] || guidedBrowserQueue[0];
              const totalCount = guidedBrowserQueue.length;
              const stepNum = Math.min(totalCount, guidedBrowserIndex + 1);
              const completedCount = guidedBrowserQueue.filter(
                (q) => q.status === 'completed'
              ).length;
              const progressPct =
                totalCount > 0
                  ? Math.max(
                      6,
                      Math.min(
                        100,
                        Math.round(((guidedBrowserIndex + 1) / totalCount) * 100)
                      )
                    )
                  : 100;

              const cleanItemName =
                formatCleanModTitle(currentItem?.name) ||
                (currentItem?.name && !/^\[object\s+object\]$/i.test(String(currentItem.name))
                  ? String(currentItem.name)
                  : formatReadableUrlTitle(currentItem?.url));
              const cleanAuthor = currentItem?.author
                ? formatCleanModTitle(currentItem.author) || currentItem.author
                : undefined;
              const cleanInstVer = currentItem?.installedVersion
                ? String(currentItem.installedVersion).replace(/^v\.?/i, '').trim()
                : undefined;
              const cleanNewVer = currentItem?.version
                ? String(currentItem.version).replace(/^v\.?/i, '').trim()
                : undefined;
              const itemIcon = currentItem?.icon || t('icon_playlist_play', 'playlist_play');
              const installedFiles = Array.isArray(currentItem?.installedFiles)
                ? currentItem.installedFiles.filter(Boolean)
                : [];

              return (
                <div className="mt-0.5 p-3 rounded-2xl glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 relative z-30">
                  {/* Top Row: Mod Identity + Unified Stepper Capsule */}
                  <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined !text-[20px]">{itemIcon}</span>
                      </div>

                      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                        {/* Line 1: Mod Title + Copy Button + Version Chip */}
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-black text-[var(--text)] tracking-tight truncate">
                            {cleanItemName}
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              copyTextToClipboard(cleanItemName);
                              useStore
                                .getState()
                                .pushStatus(
                                  t(
                                    'guided_queue_copied_name_toast',
                                    'Copied "{0}" for creator page search.'
                                  ).replace('{0}', cleanItemName),
                                  'info'
                                );
                            }}
                            className="relative group/copymod w-5 h-5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center shrink-0 transition-all cursor-pointer"
                          >
                            <span className="material-symbols-outlined !text-[12px]">
                              {t('icon_content_copy', 'content_copy')}
                            </span>
                            <HoverTooltip
                              title={t('guided_queue_copy_name_tip', 'Copy {Mod} Name')}
                              vAlign="top"
                            />
                          </button>

                          {(cleanInstVer || cleanNewVer) && (
                            <span
                              className={`no-text-case hidden md:inline-flex ${VAULT_CHIP_CLASS} font-mono !py-0.5 !px-2 !text-[10px] shrink-0`}
                            >
                              <span className="material-symbols-outlined !text-[11px] text-[var(--accent)]">
                                {t('icon_new_releases', 'new_releases')}
                              </span>
                              {cleanInstVer && cleanNewVer && cleanInstVer !== cleanNewVer ? (
                                <>
                                  <span className="text-[var(--subtext)]">v{cleanInstVer} &rarr; </span>
                                  <span>v{cleanNewVer}</span>
                                </>
                              ) : (
                                <span>v{cleanNewVer || cleanInstVer}</span>
                              )}
                            </span>
                          )}
                        </div>

                        {/* Line 2: Creator + Inline Installed File Reminder (Compact single line with full HoverTooltip) */}
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--subtext)] min-w-0">
                          {cleanAuthor && (
                            <span className="font-semibold opacity-90 shrink-0 max-w-[140px] truncate">
                              {cleanAuthor}
                            </span>
                          )}

                          {installedFiles.length > 0 && (
                            <>
                              {cleanAuthor && <span className="opacity-35 shrink-0">•</span>}
                              <div className="no-text-case relative group/instinline flex items-center gap-1 min-w-0 truncate font-mono text-[10.5px] opacity-85 hover:opacity-100">
                                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)] shrink-0">
                                  {t('icon_deployed_code', 'deployed_code')}
                                </span>
                                <span className="truncate">{installedFiles[0]}</span>
                                {installedFiles.length > 1 && (
                                  <span className="text-[var(--accent)] font-bold shrink-0">
                                    +{installedFiles.length - 1}
                                  </span>
                                )}
                                <HoverTooltip
                                  title={`${t('installed', 'Installed')} (${installedFiles.length})`}
                                  description={installedFiles.join('\n')}
                                  icon={t('icon_deployed_code', 'deployed_code')}
                                  vAlign="top"
                                />
                              </div>
                            </>
                          )}

                          {installedFiles.length === 0 && (
                            <>
                              {cleanAuthor && <span className="opacity-35 shrink-0">•</span>}
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold opacity-80 truncate">
                                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                                  {t('icon_bolt', 'bolt')}
                                </span>
                                <span className="truncate">
                                  {t(
                                    'guided_queue_auto_advance_badge',
                                    'Auto-Advances on Download'
                                  )}
                                </span>
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right Unified Stepper & Utility Capsule */}
                    <div className="glass-surface rounded-xl h-9 divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center shrink-0 overflow-hidden ml-auto">
                      {totalCount > 1 && (
                        <button
                          type="button"
                          disabled={guidedBrowserIndex <= 0}
                          onClick={() => setGuidedBrowserIndex(guidedBrowserIndex - 1)}
                          className="relative group/gprev h-9 w-8 text-[var(--text)] hover:text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] disabled:opacity-30 flex items-center justify-center transition-all cursor-pointer disabled:cursor-default"
                        >
                          <span className="material-symbols-outlined !text-[17px]">
                            {t('icon_chevron_left', 'chevron_left')}
                          </span>
                          <HoverTooltip title={t('nav_prev', 'Back')} vAlign="top" />
                        </button>
                      )}

                      <div className="h-9 px-2.5 flex items-center gap-1.5 text-[11px] font-mono font-bold text-[var(--text)] select-none shrink-0">
                        <span className="text-[var(--accent)]">{stepNum}</span>
                        <span className="text-[var(--subtext)] opacity-45">/</span>
                        <span className="text-[var(--subtext)]">{totalCount}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const res = advanceGuidedBrowserQueue('skipped');
                          if (res.done) {
                            clearGuidedBrowserQueue();
                            if (useModalStore.getState().dnaMatchQueue.length > 0) {
                              setIsSideBrowserOpen(false);
                            }
                          }
                        }}
                        className="h-9 px-2.5 text-[10px] font-black uppercase tracking-wider text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap"
                      >
                        <span>
                          {stepNum >= totalCount
                            ? dnaMatchQueue.length > 0
                              ? `${t('guided_queue_finish_review_btn', 'Finish & Review')} (${dnaMatchQueue.length})`
                              : t('guided_queue_finish_btn', 'Finish Queue')
                            : t('guided_queue_skip_btn', 'Skip')}
                        </span>
                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                          {stepNum >= totalCount
                            ? t('icon_check', 'check')
                            : t('icon_chevron_right', 'chevron_right')}
                        </span>
                      </button>

                      {dnaMatchQueue.length > 0 && stepNum < totalCount && (
                        <button
                          type="button"
                          onClick={() => {
                            clearGuidedBrowserQueue();
                            setIsSideBrowserOpen(false);
                          }}
                          className="h-9 px-2.5 text-[10px] font-black uppercase tracking-wider text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap"
                        >
                          <span className="material-symbols-outlined !text-[14px] text-[var(--success)]">
                            {t('icon_fact_check', 'fact_check')}
                          </span>
                          <span>
                            {`${t('guided_queue_review_now_btn', 'Review')} (${dnaMatchQueue.length})`}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (currentItem?.url) {
                            void handleNavigate(currentItem.url, cleanItemName);
                          }
                        }}
                        className="relative group/greload h-9 w-8 text-[var(--subtext)] hover:text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] flex items-center justify-center transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px]">
                          {t('icon_my_location', 'my_location')}
                        </span>
                        <HoverTooltip
                          title={cleanItemName}
                          subtitle={currentItem?.url}
                          vAlign="top"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenInSystemBrowser(currentItem?.url)}
                        className="relative group/gsysbrowser h-9 w-8 text-[var(--subtext)] hover:text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] flex items-center justify-center transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px]">
                          {t('icon_open_in_new', 'open_in_new')}
                        </span>
                        <HoverTooltip
                          title={t(
                            'guided_queue_system_browser_tip',
                            'Open in System Browser (Keep Auto-Import)'
                          )}
                          description={t(
                            'guided_queue_system_browser_desc',
                            'Use your logged-in default browser while Sanctuary continues watching Downloads to auto-install and advance.'
                          )}
                          icon={t('icon_open_in_new', 'open_in_new')}
                          variant="accent"
                          align="right"
                          vAlign="top"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          clearGuidedBrowserQueue();
                          if (useModalStore.getState().dnaMatchQueue.length > 0) {
                            setIsSideBrowserOpen(false);
                          }
                        }}
                        className="relative group/gclose h-9 w-8 text-[var(--subtext)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] flex items-center justify-center transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px]">
                          {t('icon_close', 'close')}
                        </span>
                        <HoverTooltip
                          title={t('btn_close', 'Close')}
                          variant="danger"
                          align="right"
                          vAlign="top"
                        />
                      </button>
                    </div>
                  </div>

                  {/* Bottom Row: Sculpted Recessed Liquid Glass Continuous Progress Track + Interactive Step Jump Zones */}
                  <div className="flex items-center gap-2.5 w-full">
                    <div className="relative flex-1 h-2 rounded-full p-[1.5px] bg-[color-mix(in_srgb,var(--text)_7%,transparent)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.25)]">
                      <div className="w-full h-full rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[color-mix(in_srgb,var(--accent)_62%,transparent)] to-[var(--accent)] transition-all duration-300 ease-out"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>

                      {/* Invisible Click-to-Jump Step Hit Zones Along the Progress Rail */}
                      {totalCount > 1 && (
                        <div className="absolute inset-0 flex items-stretch">
                          {guidedBrowserQueue.map((qItem, qIdx) => {
                            const qLabel =
                              formatCleanModTitle(qItem.name) ||
                              (qItem.name && !/^\[object\s+object\]$/i.test(String(qItem.name))
                                ? String(qItem.name)
                                : `${qIdx + 1}`);
                            return (
                              <button
                                key={qItem.id || qIdx}
                                type="button"
                                onClick={() => setGuidedBrowserIndex(qIdx)}
                                className="relative group/gstep flex-1 h-full cursor-pointer bg-transparent border-0 p-0"
                              >
                                <HoverTooltip
                                  title={`${qIdx + 1} / ${totalCount} • ${qLabel}`}
                                  subtitle={qItem.author ? `${qItem.author}` : undefined}
                                  vAlign="top"
                                />
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-bold text-[var(--subtext)] opacity-80 shrink-0">
                      <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                        {t('icon_bolt', 'bolt')}
                      </span>
                      <span>
                        {dnaMatchQueue.length > 0
                          ? `${dnaMatchQueue.length} ${t('guided_staged_for_intercept_badge', 'Staged for Review')}`
                          : completedCount > 0
                            ? `${completedCount} ${t('installed', 'Installed')}`
                            : t('guided_queue_auto_advance_badge', 'Auto-Advances on Download')}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })()}
        </div>

        {/* Main Workspace: Webview Viewport & Bookmarks / History Drawer */}
        <div className="flex-1 w-full min-h-0 flex flex-row gap-3 px-4 py-3 sm:px-5 sm:py-3.5 relative overflow-hidden">
          {/* Slim 2px Chameleon-Weighted Webview Rim (Clips 90° HWND corners without a thick opaque collar) */}
          <div
            className="flex-1 h-full min-w-0 rounded-[15px] p-[2px] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] shadow-[0_8px_24px_rgba(0,0,0,0.22)] flex flex-col relative overflow-hidden"
            style={{ backgroundColor: browserThemeColors.frameCss }}
          >
            <div
              id="side-panel-browser-container"
              ref={containerRef}
              className="flex-1 w-full h-full rounded-[13px] overflow-hidden relative"
              style={{ backgroundColor: browserThemeColors.bgCss }}
            >
              {browserTabs.length === 0 && (
                <div className="absolute inset-0 rounded-[inherit] flex flex-col items-center justify-center z-50 pointer-events-auto p-6">
                  <EmptyState
                    icon={t('icon_public', 'public')}
                    title={t('browser_ready_to_browse', 'Ready to Browse')}
                    subtitle={t(
                      'browser_ready_to_browse_desc',
                      'Open a new tab or enter a URL above to start browsing.'
                    )}
                    action={
                      <ActionButton
                        variant="accent"
                        icon={t('icon_add', 'add')}
                        label={t('browser_new_tab', 'New Tab')}
                        onClick={createNewTab}
                      />
                    }
                  />
                </div>
              )}
            </div>
          </div>

          {/* Bookmarks & Recent (Trace Logs) Side Drawer */}
          {isBookmarksDropdownOpen && (
            <div className="w-80 sm:w-[360px] shrink-0 h-full glass-panel rounded-2xl flex flex-col overflow-hidden relative z-40 pointer-events-auto">
              {/* Drawer Header: Smoked Mode Switcher & Search Bar */}
              <div className="p-3.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col gap-3 shrink-0">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('bookmarks')}
                    className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 transition-all cursor-pointer ${
                      drawerTab === 'bookmarks'
                        ? 'sa-glass-active text-[var(--text)]'
                        : 'bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`material-symbols-outlined !text-[17px] shrink-0 ${
                          drawerTab === 'bookmarks' ? 'text-[var(--accent)]' : 'text-[var(--subtext)]'
                        }`}
                      >
                        {t('icon_bookmarks', 'bookmarks')}
                      </span>
                      <span className="text-[11px] font-bold tracking-tight truncate">
                        {t('browser_bookmarks', 'Bookmarks')}
                      </span>
                    </div>
                    <span className="bg-transparent border border-[color-mix(in_srgb,var(--text)_18%,transparent)] text-[var(--subtext)] px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0">
                      {safeBookmarks.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDrawerTab('history')}
                    className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 transition-all cursor-pointer ${
                      drawerTab === 'history'
                        ? 'sa-glass-active text-[var(--text)]'
                        : 'bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`material-symbols-outlined !text-[17px] shrink-0 ${
                          drawerTab === 'history' ? 'text-[var(--accent)]' : 'text-[var(--subtext)]'
                        }`}
                      >
                        {t('icon_history', 'history')}
                      </span>
                      <span className="text-[11px] font-bold tracking-tight truncate">
                        {t('browser_history', 'History')}
                      </span>
                    </div>
                    <span className="bg-transparent border border-[color-mix(in_srgb,var(--text)_18%,transparent)] text-[var(--subtext)] px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0">
                      {safeHistory.length}
                    </span>
                  </button>
                </div>

                {/* Search + Quick Context Action */}
                <div className="flex items-center gap-2">
                  <div className="glass-surface rounded-xl px-3 h-10 flex-1 min-w-0 flex items-center gap-2 focus-within:!border-[color-mix(in_srgb,var(--text)_28%,transparent)] transition-all">
                    <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] shrink-0">
                      {t('icon_search', 'search')}
                    </span>
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        drawerTab === 'bookmarks'
                          ? t('browser_search_bookmarks', 'Search bookmarks...')
                          : t('browser_search_history', 'Search history...')
                      }
                      className="flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-[var(--text)] placeholder-[var(--subtext)]/70"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center"
                      >
                        <span className="material-symbols-outlined !text-[14px]">
                          {t('icon_close', 'close')}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="glass-surface rounded-xl h-10 overflow-hidden shrink-0">
                    {drawerTab === 'bookmarks' ? (
                      <PanelHeaderButton
                        icon={
                          isCurrentUrlBookmarked
                            ? t('icon_bookmark_remove', 'bookmark_remove')
                            : t('icon_bookmark_add', 'bookmark_add')
                        }
                        variant={isCurrentUrlBookmarked ? 'warning' : 'default'}
                        isActive={isCurrentUrlBookmarked}
                        tooltip={
                          isCurrentUrlBookmarked
                            ? t('btn_remove', 'Remove')
                            : t('browser_bookmark_current', 'Bookmark Current Page')
                        }
                        tooltipAlign="right"
                        onClick={toggleBookmark}
                      />
                    ) : (
                      <PanelHeaderButton
                        icon={t('icon_delete_sweep', 'delete_sweep')}
                        variant="danger"
                        disabled={safeHistory.length === 0}
                        tooltip={t('nav_clear_all', 'Clear All')}
                        tooltipAlign="right"
                        onClick={() => setBrowserHistory([])}
                      />
                    )}
                  </div>
                </div>

                {/* Quick Bookmark Current Page Action Pill in Bookmarks Tab */}
                {drawerTab === 'bookmarks' &&
                  currentActiveUrl &&
                  currentActiveUrl !== 'about:blank' && (
                    <button
                      type="button"
                      onClick={toggleBookmark}
                      className={`w-full rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-left transition-all cursor-pointer ${
                        isCurrentUrlBookmarked
                          ? 'sa-glass-active text-[var(--text)]'
                          : 'bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--text)]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className={`material-symbols-outlined !text-[16px] shrink-0 ${
                            isCurrentUrlBookmarked
                              ? 'text-[var(--warning)]'
                              : 'text-[var(--accent)]'
                          }`}
                          style={{
                            fontVariationSettings: isCurrentUrlBookmarked ? "'FILL' 1" : "'FILL' 0",
                          }}
                        >
                          {isCurrentUrlBookmarked
                            ? t('icon_bookmark_added', 'bookmark_added')
                            : t('icon_bookmark_add', 'bookmark_add')}
                        </span>
                        <span className="text-[10px] font-black uppercase tracking-wider truncate">
                          {isCurrentUrlBookmarked
                            ? t('browser_bookmarked', 'Bookmarked')
                            : t('browser_bookmark_current', 'Bookmark Current Page')}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-[var(--subtext)] truncate max-w-[110px] opacity-75">
                        {formatReadableUrlTitle(currentActiveUrl)}
                      </span>
                    </button>
                  )}
              </div>

              {/* Drawer Scrollable List */}
              <div className="overflow-y-auto custom-scrollbar flex-1 min-h-0 p-3 flex flex-col gap-2.5">
                {drawerTab === 'bookmarks' ? (
                  filteredBookmarks.length === 0 ? (
                    <EmptyState
                      icon={t('icon_bookmark', 'bookmark')}
                      title={t('browser_no_bookmarks', 'No bookmarks yet')}
                      minHeightClass="min-h-[220px]"
                    />
                  ) : (
                    filteredBookmarks.map((b, index) => {
                      const isEditing = editingBookmarkUrl === b.url;
                      const isActiveBookmark =
                        normalizeUrlForCompare(b.url) ===
                        normalizeUrlForCompare(currentActiveUrl);
                      return (
                        <div
                          key={`${b.url}-${index}`}
                          onClick={() => {
                            if (!isEditing) {
                              void handleNavigate(b.url);
                            }
                          }}
                          onAuxClick={(e) => {
                            if (e.button === 1 && !isEditing) {
                              openUrlInNewTab(b.url);
                            }
                          }}
                          className={`p-3 text-left rounded-2xl transition-all flex flex-col gap-2 group cursor-pointer ${
                            isActiveBookmark
                              ? 'sa-glass-active text-[var(--text)]'
                              : 'glass-surface hover:!border-[color-mix(in_srgb,var(--text)_24%,transparent)]'
                          }`}
                        >
                          {isEditing ? (
                            <div
                              className="flex flex-col gap-2.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                className="glass-surface rounded-xl px-3 py-2 text-xs font-bold text-[var(--text)] outline-none focus:!border-[color-mix(in_srgb,var(--text)_35%,transparent)]"
                                placeholder={t('browser_bookmark_title', 'Bookmark Title')}
                              />
                              <input
                                type="text"
                                value={editUrl}
                                onChange={(e) => setEditUrl(e.target.value)}
                                className="glass-surface rounded-xl px-3 py-2 text-[11px] font-mono text-[var(--subtext)] outline-none focus:!border-[color-mix(in_srgb,var(--text)_35%,transparent)]"
                                placeholder={t('browser_url', 'URL')}
                              />
                              <div className="flex justify-end gap-2 mt-0.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingBookmarkUrl(null)}
                                  className="glass-surface px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] transition-colors"
                                >
                                  {t('cancel', 'Cancel')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const updatedUrl = ensureValidNavUrl(editUrl || b.url);
                                    const updatedTitle =
                                      editTitle.trim() || formatReadableUrlTitle(updatedUrl);
                                    setBrowserBookmarks(
                                      safeBookmarks.map((bm) =>
                                        bm.url === b.url
                                          ? { ...bm, title: updatedTitle, url: updatedUrl }
                                          : bm
                                      )
                                    );
                                    setEditingBookmarkUrl(null);
                                  }}
                                  className="sa-glass-active px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider text-[var(--text)] transition-all"
                                >
                                  {t('hub_save', 'Save')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2.5 w-full min-w-0">
                              <div className="w-8 h-8 rounded-xl border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 text-[var(--accent)]">
                                <span
                                  className="material-symbols-outlined !text-[16px]"
                                  style={{
                                    fontVariationSettings: isActiveBookmark
                                      ? "'FILL' 1"
                                      : "'FILL' 0",
                                  }}
                                >
                                  {t('icon_bookmark', 'bookmark')}
                                </span>
                              </div>

                              <div className="flex flex-col min-w-0 flex-1">
                                <span className="text-xs font-bold truncate text-[var(--text)] transition-colors">
                                  {formatReadableUrlTitle(b.url, b.title)}
                                </span>
                                <span className="text-[10px] font-mono truncate text-[var(--subtext)] opacity-75">
                                  {b.url}
                                </span>
                              </div>

                              <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openUrlInNewTab(b.url);
                                  }}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] transition-colors"
                                >
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t('icon_open_in_new', 'open_in_new')}
                                  </span>
                                  <HoverTooltip title={t('browser_new_tab', 'New Tab')} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingBookmarkUrl(b.url);
                                    setEditTitle(formatReadableUrlTitle(b.url, b.title));
                                    setEditUrl(b.url);
                                  }}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] transition-colors"
                                >
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t('icon_edit', 'edit')}
                                  </span>
                                  <HoverTooltip title={t('edit', 'Edit')} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setBrowserBookmarks(
                                      safeBookmarks.filter((bm) => bm.url !== b.url)
                                    );
                                  }}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] transition-colors"
                                >
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t('icon_delete', 'delete')}
                                  </span>
                                  <HoverTooltip title={t('btn_delete', '{Delete}')} />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )
                ) : filteredHistory.length === 0 ? (
                  <EmptyState
                    icon={t('icon_history', 'history')}
                    title={t('browser_no_history', 'No history yet')}
                    minHeightClass="min-h-[220px]"
                  />
                ) : (
                  Object.entries(groupedHistory).map(([date, items]) => {
                    const isExpanded = expandedHistoryDays[date] !== false;
                    return (
                      <div key={date} className="flex flex-col gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHistoryDays((prev) => ({
                              ...prev,
                              [date]: !isExpanded,
                            }))
                          }
                          className="glass-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2 cursor-pointer group w-full text-left"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="material-symbols-outlined !text-[14px] text-[var(--accent)] shrink-0">
                              {t('icon_calendar_today', 'calendar_today')}
                            </span>
                            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] truncate">
                              {date}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="bg-transparent border border-[color-mix(in_srgb,var(--text)_20%,transparent)] text-[var(--subtext)] px-2 py-0.5 rounded-lg text-[9px] font-black">
                              {items.length}
                            </span>
                            <span
                              className="material-symbols-outlined !text-[15px] text-[var(--subtext)] group-hover:text-[var(--text)] transition-transform duration-200"
                              style={{ transform: !isExpanded ? 'rotate(-90deg)' : 'none' }}
                            >
                              {t('icon_expand_more', 'expand_more')}
                            </span>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="flex flex-col gap-2">
                            {items.map((h, index) => {
                              const readableTitle = formatReadableUrlTitle(h.url, h.title);
                              const timeStr =
                                typeof h.timestamp === 'number' && !isNaN(h.timestamp)
                                  ? new Date(h.timestamp).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : '';
                              return (
                                <div
                                  key={`${h.timestamp}-${index}`}
                                  onClick={() => void handleNavigate(h.url)}
                                  onAuxClick={(e) => {
                                    if (e.button === 1) {
                                      openUrlInNewTab(h.url);
                                    }
                                  }}
                                  className="p-3 text-left rounded-2xl glass-surface hover:!border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-all flex items-center justify-between gap-2.5 group cursor-pointer"
                                >
                                  <div className="w-8 h-8 rounded-xl border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors">
                                    <span className="material-symbols-outlined !text-[16px]">
                                      {t('icon_public', 'public')}
                                    </span>
                                  </div>

                                  <div className="flex flex-col min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-bold truncate text-[var(--text)] transition-colors">
                                        {readableTitle}
                                      </span>
                                      {timeStr && (
                                        <span className="text-[9px] font-mono text-[var(--subtext)] opacity-60 shrink-0">
                                          {timeStr}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[10px] font-mono truncate text-[var(--subtext)] opacity-75">
                                      {h.url}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openUrlInNewTab(h.url);
                                      }}
                                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] transition-colors"
                                    >
                                      <span className="material-symbols-outlined !text-[15px]">
                                        {t('icon_open_in_new', 'open_in_new')}
                                      </span>
                                      <HoverTooltip title={t('browser_new_tab', 'New Tab')} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setBrowserHistory(
                                          safeHistory.filter(
                                            (bm) => bm.timestamp !== h.timestamp
                                          )
                                        );
                                      }}
                                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] transition-colors"
                                    >
                                      <span className="material-symbols-outlined !text-[15px]">
                                        {t('icon_delete', 'delete')}
                                      </span>
                                      <HoverTooltip title={t('btn_delete', '{Delete}')} />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <SidePanelBrowserDownloads
          downloadsQueue={downloadsQueue}
          setDownloadsQueue={setDownloadsQueue}
        />
      </SidePanel>
    </div>
  );
}
