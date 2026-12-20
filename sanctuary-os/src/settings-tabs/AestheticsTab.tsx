import { useState, useEffect } from 'react';
import { useLexicon } from '../LexiconContext';
import { useTheme } from '../ThemeContext';
import { useStore } from '../store';
import {
  TabContainer,
  SettingsGrid,
  SettingsBannerOverlay,
  SettingsTelemetryBanner,
} from './shared';
import ChameleonSidePanel, { ChameleonPanelView } from '../side-panels/ChameleonSidePanel';
import { ChameleonEditorPanel } from '../side-panels/ChameleonEditorPanel';
import LexiconSidePanel, { LexiconPanelView } from '../side-panels/LexiconSidePanel';
import DateFormatSidePanel, { formatSampleDatePreview } from '../side-panels/DateFormatSidePanel';
import CardSizeSidePanel, { getCardSizeSummaryMeta } from '../side-panels/CardSizeSidePanel';
import { UniversalCard } from '../components/universal/UniversalCard';
import {
  DynamicThemePreviewBanner,
  DynamicLexiconPreviewBanner,
} from '../chameleon-components/ThemeCard';
import {
  useAppearanceSpaces,
  AppearanceSpaceRow,
} from '../hooks/useAppearanceSpaces';

function WorkspaceChameleonPreviewBanner({
  spaceRows,
  useGlobalTheme,
  globalThemeObj,
  getAssignedThemeForSpace,
}: {
  spaceRows: AppearanceSpaceRow[];
  useGlobalTheme: boolean;
  globalThemeObj: any;
  getAssignedThemeForSpace: (wsKey: string) => any;
}) {
  const { t } = useLexicon();
  const previewSpaces = spaceRows.slice(0, 2);
  const extraCount = Math.max(0, spaceRows.length - previewSpaces.length);

  const renderMiniSwatches = (th: any) => {
    const dots = [
      th?.bg && th.bg !== 'transparent' ? th.bg : '#060b14',
      th?.sidebar || '#050914',
      th?.accent || '#38bdf8',
      th?.success || '#10b981',
    ];
    return (
      <div className="flex items-center gap-0.5 shrink-0">
        {dots.map((hex, idx) => (
          <span
            key={idx}
            className="w-2 h-2 rounded-full border border-white/30"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
    );
  };

  return (
    <div
      className="w-full h-full relative overflow-hidden select-none"
      style={{
        background:
          'radial-gradient(circle at 82% 20%, color-mix(in srgb, var(--accent) 22%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)',
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-2.5 flex gap-2 pointer-events-none z-10">
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0">
          <span className="material-symbols-outlined !text-[17px] text-[var(--accent)]">
            {useGlobalTheme
              ? t('icon_public', 'public')
              : t('icon_workspaces', 'workspaces')}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] leading-none tabular-nums">
            {useGlobalTheme ? t('global', 'Global') : spaceRows.length}
          </span>
          <span className="text-[7px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
            {useGlobalTheme
              ? t('appearance_locked_short', 'Locked')
              : t('appearance_spaces_count_label', 'Spaces')}
          </span>
        </div>

        <div className="flex-1 h-full flex flex-col justify-center gap-1.5 min-w-0">
          {previewSpaces.map((sp, idx) => {
            const assigned = getAssignedThemeForSpace(sp.wsKey);
            const effectiveTheme = useGlobalTheme
              ? globalThemeObj
              : assigned.storedData;
            const showPlus = idx === previewSpaces.length - 1 && extraCount > 0;
            return (
              <div
                key={sp.wsKey}
                className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined !text-[11px] text-[var(--accent)] shrink-0">
                    {sp.isHub
                      ? t('icon_shield', 'shield')
                      : t('icon_sports_esports', 'sports_esports')}
                  </span>
                  <span className="text-[9.5px] font-bold text-[var(--text)] truncate">
                    {sp.name}
                  </span>
                  {showPlus && (
                    <span className="text-[8px] font-mono font-black text-[var(--subtext)] opacity-75 shrink-0">
                      +{extraCount}
                    </span>
                  )}
                </div>
                {renderMiniSwatches(effectiveTheme)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ThemeForgePreviewBanner({
  currentTheme,
}: {
  currentTheme: any;
}) {
  const { t } = useLexicon();
  const blurNum = Math.round(parseFloat(String(currentTheme?.glassBlur ?? '32')) || 32);
  const rawOp = String(currentTheme?.glassOpacity ?? '20%');
  const opNum = rawOp.endsWith('%')
    ? Math.round(parseFloat(rawOp) || 20)
    : Math.round((parseFloat(rawOp) || 0.2) * (parseFloat(rawOp) <= 1 ? 100 : 1));
  const swatches = [
    currentTheme?.bg && currentTheme.bg !== 'transparent' ? currentTheme.bg : '#060b14',
    currentTheme?.sidebar || '#050914',
    currentTheme?.accent || '#38bdf8',
    currentTheme?.success || '#10b981',
    currentTheme?.warning || '#f59e0b',
  ];

  return (
    <div
      className="w-full h-full relative overflow-hidden select-none"
      style={{
        background:
          'radial-gradient(circle at 82% 20%, color-mix(in srgb, var(--warning) 20%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)',
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-2.5 flex gap-2 pointer-events-none z-10">
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0">
          <span className="material-symbols-outlined !text-[17px] text-[var(--accent)]">
            {t('icon_tune', 'tune')}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] leading-none tabular-nums">
            {blurNum}px
          </span>
          <span className="text-[7px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
            {t('appearance_optics_short', 'Optics')}
          </span>
        </div>

        <div className="flex-1 h-full flex flex-col justify-center gap-1.5 min-w-0">
          <div className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0">
            <span className="text-[8.5px] font-black uppercase tracking-wider text-[var(--subtext)] truncate">
              {t('forge_colors_surfaces', 'Core Surfaces & Accent')}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {swatches.map((hex, i) => (
                <span
                  key={i}
                  className="w-2.5 h-2.5 rounded-full border border-white/30"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>

          <div className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center gap-2 min-w-0">
            <span className="text-[8px] font-black uppercase tracking-wider text-[var(--subtext)] shrink-0">
              {t('forge_glass_opacity', 'Glass Opacity')}
            </span>
            <div className="flex-1 h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text)_15%,transparent)] relative flex items-center">
              <div
                className="h-full rounded-full bg-[var(--accent)]"
                style={{ width: `${Math.max(18, Math.min(92, opNum * 1.8))}%` }}
              />
            </div>
            <span className="text-[8px] font-mono font-black text-[var(--accent)] shrink-0 tabular-nums">
              {opNum}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function WorkspaceLexiconPreviewBanner({
  spaceRows,
  useGlobalLexicon,
  globalLexName,
  getAssignedLexiconForSpace,
}: {
  spaceRows: AppearanceSpaceRow[];
  useGlobalLexicon: boolean;
  globalLexName: string;
  getAssignedLexiconForSpace: (wsKey: string, isHub: boolean) => any;
}) {
  const { t } = useLexicon();
  const previewSpaces = spaceRows.slice(0, 2);
  const extraCount = Math.max(0, spaceRows.length - previewSpaces.length);

  return (
    <div
      className="w-full h-full relative overflow-hidden select-none"
      style={{
        background:
          'radial-gradient(circle at 82% 20%, color-mix(in srgb, var(--accent) 22%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)',
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-2.5 flex gap-2 pointer-events-none z-10">
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0">
          <span className="material-symbols-outlined !text-[17px] text-[var(--accent)]">
            {useGlobalLexicon
              ? t('icon_public', 'public')
              : t('icon_workspaces', 'workspaces')}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] leading-none tabular-nums">
            {useGlobalLexicon ? t('global', 'Global') : spaceRows.length}
          </span>
          <span className="text-[7px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
            {useGlobalLexicon
              ? t('appearance_locked_short', 'Locked')
              : t('appearance_spaces_count_label', 'Spaces')}
          </span>
        </div>

        <div className="flex-1 h-full flex flex-col justify-center gap-1.5 min-w-0">
          {previewSpaces.map((sp, idx) => {
            const assigned = getAssignedLexiconForSpace(sp.wsKey, sp.isHub);
            const packName = useGlobalLexicon
              ? globalLexName
              : assigned.storedMeta?.name || assigned.resolvedWorkspaceCode;
            const showPlus = idx === previewSpaces.length - 1 && extraCount > 0;
            return (
              <div
                key={sp.wsKey}
                className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined !text-[11px] text-[var(--accent)] shrink-0">
                    {sp.isHub
                      ? t('icon_shield', 'shield')
                      : t('icon_sports_esports', 'sports_esports')}
                  </span>
                  <span className="text-[9.5px] font-bold text-[var(--text)] truncate">
                    {sp.name}
                  </span>
                  {showPlus && (
                    <span className="text-[8px] font-mono font-black text-[var(--subtext)] opacity-75 shrink-0">
                      +{extraCount}
                    </span>
                  )}
                </div>
                <span className="text-[8px] font-mono font-black uppercase tracking-wider text-[var(--accent)] truncate max-w-[95px] shrink-0">
                  {packName}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function AutoTranslatePreviewBanner({
  enabled,
  targetLexiconName,
  targetLanguage,
}: {
  enabled: boolean;
  targetLexiconName: string;
  targetLanguage: string;
}) {
  const { t } = useLexicon();
  const langCode = String(targetLanguage || 'English')
    .slice(0, 3)
    .toUpperCase();

  return (
    <div
      className="w-full h-full relative overflow-hidden select-none"
      style={{
        background: enabled
          ? 'radial-gradient(circle at 82% 20%, color-mix(in srgb, var(--success) 22%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)'
          : 'radial-gradient(circle at 82% 20%, color-mix(in srgb, var(--subtext) 14%, transparent) 0%, transparent 62%), var(--glass-card-banner-bg)',
      }}
    >
      <div className="absolute inset-x-3 top-[54px] bottom-2.5 flex gap-2 pointer-events-none z-10">
        <div className="w-16 h-full rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex flex-col items-center justify-center p-1.5 gap-0.5 shrink-0">
          <span
            className={`material-symbols-outlined !text-[17px] ${
              enabled ? 'text-[var(--success)]' : 'text-[var(--subtext)]'
            }`}
          >
            {t('icon_g_translate', 'g_translate')}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] leading-none">
            {langCode}
          </span>
          <span className="text-[7px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-75 truncate max-w-full">
            {enabled ? t('active', 'Active') : t('disabled', 'Disabled')}
          </span>
        </div>

        <div className="flex-1 h-full flex flex-col justify-center gap-1.5 min-w-0">
          <div className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0">
            <span className="text-[9px] font-bold text-[var(--text)] truncate">
              {t('term_dispatches', 'Posts')}
            </span>
            <span className="text-[8px] font-mono font-black uppercase tracking-wider text-[var(--subtext)] shrink-0">
              {t('appearance_source_lang_short', 'Source')}
            </span>
          </div>
          <div className="flex-1 min-h-0 px-2.5 py-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 min-w-0">
            <span className="text-[9px] font-bold text-[var(--text)] truncate">
              {targetLexiconName}
            </span>
            <span
              className={`text-[8px] font-mono font-black uppercase tracking-wider shrink-0 ${
                enabled ? 'text-[var(--success)]' : 'text-[var(--subtext)] opacity-75'
              }`}
            >
              {enabled ? t('enabled', 'Enabled') : t('disabled', 'Disabled')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AestheticsTab({ config }: any) {
  const {
    t,
    activeLang,
    registry,
    useGlobalLexicon,
    globalLexiconId,
    autoTranslateDynamic,
    setAutoTranslateDynamic,
  } = useLexicon();

  const {
    currentTheme,
    activeThemeId,
    allThemes,
    CORE_THEMES,
    useGlobalTheme,
    globalThemeId,
  } = useTheme();

  const showImages = useStore((state) => state.showImages);
  const setShowImages = useStore((state) => state.setShowImages);
  const showCommLinkImages = useStore((state) => state.showCommLinkImages);
  const setShowCommLinkImages = useStore((state) => state.setShowCommLinkImages);
  const dateFormat = useStore((state) => state.dateFormat);
  const cardSize = useStore((state) => state.cardSize);

  const [chameleonPanelState, setChameleonPanelState] = useState<{
    open: boolean;
    mounted: boolean;
    view: ChameleonPanelView;
  }>({ open: false, mounted: false, view: 'vault' });
  const [forgeState, setForgeState] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [lexiconPanelState, setLexiconPanelState] = useState<{
    open: boolean;
    mounted: boolean;
    view: LexiconPanelView;
  }>({ open: false, mounted: false, view: 'vault' });
  const [dateFormatState, setDateFormatState] = useState<{
    open: boolean;
    mounted: boolean;
  }>({ open: false, mounted: false });
  const [cardSizeState, setCardSizeState] = useState<{
    open: boolean;
    mounted: boolean;
  }>({ open: false, mounted: false });

  const {
    spaceRows,
    getAssignedThemeForSpace,
    getLexiconMetadata,
    getAssignedLexiconForSpace,
  } = useAppearanceSpaces(true);

  const openChameleonPanel = (view: ChameleonPanelView) => {
    setChameleonPanelState({ open: true, mounted: true, view });
  };

  const openForgePanel = () => {
    setForgeState({ open: true, mounted: true });
  };

  const openLexiconPanel = (view: LexiconPanelView) => {
    setLexiconPanelState({ open: true, mounted: true, view });
  };

  const openDateFormatPanel = () => {
    setDateFormatState({ open: true, mounted: true });
  };

  const openCardSizePanel = () => {
    setCardSizeState({ open: true, mounted: true });
  };

  useEffect(() => {
    const triggerAestheticsPanel = (panel?: string | null) => {
      if (!panel) return;
      if (panel === 'chameleon_vault') openChameleonPanel('vault');
      else if (panel === 'chameleon_workspaces') openChameleonPanel('workspaces');
      else if (panel === 'theme_forge') openForgePanel();
      else if (panel === 'lexicon_vault') openLexiconPanel('vault');
      else if (panel === 'lexicon_workspaces') openLexiconPanel('workspaces');
      else if (panel === 'date_format') openDateFormatPanel();
      else if (panel === 'card_size') openCardSizePanel();
    };
    try {
      const pending = sessionStorage.getItem('sanctuary_pending_aesthetics_panel');
      if (pending) {
        sessionStorage.removeItem('sanctuary_pending_aesthetics_panel');
        triggerAestheticsPanel(pending);
      }
    } catch {}
    const onOpenPanel = (e: Event) => {
      triggerAestheticsPanel((e as CustomEvent)?.detail?.panel);
    };
    window.addEventListener('sanctuary-open-aesthetics-panel', onOpenPanel);
    return () => window.removeEventListener('sanctuary-open-aesthetics-panel', onOpenPanel);
  }, []);

  const cardSizeMeta = getCardSizeSummaryMeta(cardSize, t);

  const themeScopeLabel = useGlobalTheme
    ? t('scope_global', 'Global Scope')
    : t('scope_workspace', 'Workspace Scope');

  const activeLexiconMeta = getLexiconMetadata(activeLang || 'en-sanctuary');
  const lexiconScopeLabel = useGlobalLexicon
    ? t('scope_global', 'Global Scope')
    : t('scope_workspace', 'Workspace Scope');

  const resolvedGlobalThemeId = globalThemeId || activeThemeId || 'architect';
  const globalThemeObj =
    allThemes?.[resolvedGlobalThemeId] || CORE_THEMES?.architect || currentTheme;

  const resolvedGlobalLexMeta = getLexiconMetadata(
    globalLexiconId || activeLang || 'en-sanctuary'
  );

  const sampleDateStr = formatSampleDatePreview(dateFormat);

  return (
    <>
      <div className="flex flex-col gap-12 w-full pb-32">
        {/* SECTION 1: Chameleons */}
        <TabContainer
          title={t('term_chameleons', 'Themes')}
          icon={t('icon_palette', 'palette')}
        >
          <SettingsGrid>
            {/* Card 1: Chameleon Vault */}
            <UniversalCard
              layout="vertical"
              title={t('chameleon_title', '{Chameleon} {Vault}')}
              subtitle={t(
                'settings_chameleon_vault_card_desc',
                'Browse installed and community {Chameleons}, preview color palettes, or import custom theme packs.'
              )}
              onClick={() => openChameleonPanel('vault')}
              customIcon={<DynamicThemePreviewBanner data={currentTheme} heightClass="h-full" />}
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_palette', 'palette')}
                  statusLabel={currentTheme?.name || activeThemeId}
                />
              }
            />

            {/* Card 2: Workspace Chameleon Assignment (Opens Card-Based Workspace Assignment Panel) */}
            <UniversalCard
              layout="vertical"
              title={t('settings_chameleon_assignment_title', 'Workspace {Chameleon} Assignment')}
              subtitle={t(
                'settings_chameleon_assignment_desc',
                'Give Keepers Core and each game workspace their own {Chameleon}, or lock one {Chameleon} across the entire OS.'
              )}
              onClick={() => openChameleonPanel('workspaces')}
              customIcon={
                <WorkspaceChameleonPreviewBanner
                  spaceRows={spaceRows}
                  useGlobalTheme={Boolean(useGlobalTheme)}
                  globalThemeObj={globalThemeObj}
                  getAssignedThemeForSpace={getAssignedThemeForSpace}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={
                    useGlobalTheme
                      ? t('icon_lock', 'lock')
                      : t('icon_workspaces', 'workspaces')
                  }
                  statusLabel={themeScopeLabel}
                />
              }
            />

            {/* Card 3: Theme Forge */}
            <UniversalCard
              layout="vertical"
              title={t('appearance_theme_forge_card_title', 'Theme Forge')}
              subtitle={t(
                'appearance_theme_forge_card_desc',
                'Craft custom {Chameleons} and fine-tune Liquid Glass refraction, blur, wallpapers, and accent palettes.'
              )}
              onClick={openForgePanel}
              customIcon={<ThemeForgePreviewBanner currentTheme={currentTheme} />}
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_tune', 'tune')}
                  statusLabel={t('ui_system_theme', 'Live Liquid Glass Theme Forge')}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 2: Lexicons */}
        <TabContainer
          title={t('term_lexicons', 'Languages')}
          icon={t('icon_translate', 'translate')}
        >
          <SettingsGrid>
            {/* Card 1: Lexicon Vault */}
            <UniversalCard
              layout="vertical"
              title={t('lexicon_title', '{Lexicon} {Vault}')}
              subtitle={t(
                'settings_lexicon_vault_card_desc',
                'Select your interface language and thematic terminology, or import custom {Lexicon} JSON packs.'
              )}
              onClick={() => openLexiconPanel('vault')}
              customIcon={
                <DynamicLexiconPreviewBanner
                  data={{
                    id: activeLang,
                    name: activeLexiconMeta.name,
                    language: activeLexiconMeta.language,
                    badge: activeLexiconMeta.community,
                    json_data: activeLexiconMeta.jsonData || registry?.[activeLang],
                  }}
                  heightClass="h-full"
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_language', 'language')}
                  statusLabel={activeLexiconMeta.name}
                />
              }
            />

            {/* Card 2: Workspace Lexicon Assignment (Opens Card-Based Workspace Assignment Panel) */}
            <UniversalCard
              layout="vertical"
              title={t('settings_lexicon_assignment_title', 'Workspace {Lexicon} Assignment')}
              subtitle={t(
                'settings_lexicon_assignment_desc',
                'Let each game workspace load its own {Lexicon} pack automatically, or lock one {Lexicon} across every space.'
              )}
              onClick={() => openLexiconPanel('workspaces')}
              customIcon={
                <WorkspaceLexiconPreviewBanner
                  spaceRows={spaceRows}
                  useGlobalLexicon={Boolean(useGlobalLexicon)}
                  globalLexName={resolvedGlobalLexMeta.name}
                  getAssignedLexiconForSpace={getAssignedLexiconForSpace}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={
                    useGlobalLexicon
                      ? t('icon_lock', 'lock')
                      : t('icon_workspaces', 'workspaces')
                  }
                  statusLabel={lexiconScopeLabel}
                />
              }
            />

            {/* Card 3: Auto-Translate Community Dispatches */}
            <UniversalCard
              layout="vertical"
              isActive={Boolean(autoTranslateDynamic)}
              title={t(
                'settings_auto_translate_posts_title',
                'Auto-Translate Community {Dispatches}'
              )}
              subtitle={t(
                'appearance_auto_translate_card_desc',
                'Automatically translate community {Dispatches}, comments, and {Mod} descriptions to match your active {Lexicon}.'
              )}
              onClick={() => setAutoTranslateDynamic(!autoTranslateDynamic)}
              customIcon={
                <AutoTranslatePreviewBanner
                  enabled={Boolean(autoTranslateDynamic)}
                  targetLexiconName={activeLexiconMeta.name}
                  targetLanguage={activeLexiconMeta.language}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={autoTranslateDynamic ? 'success' : 'neutral'}
                  statusIcon={t('icon_g_translate', 'g_translate')}
                  statusLabel={
                    autoTranslateDynamic
                      ? t('enabled', 'Enabled')
                      : t('disabled', 'Disabled')
                  }
                  toggleChecked={Boolean(autoTranslateDynamic)}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 3: Cards & Date Format */}
        <TabContainer
          title={t('settings_cards_dates_section', 'Cards & Date Format')}
          icon={t('icon_display_settings', 'display_settings')}
        >
          <SettingsGrid>
            <UniversalCard
              layout="vertical"
              title={t('settings_card_size_title', 'Card Size')}
              subtitle={t(
                'settings_card_size_desc',
                'Set uniform card grid sizing across {Vault}, {Nexus}, {Blueprints}, Command Centers, and Hub views.'
              )}
              onClick={openCardSizePanel}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_grid_view', 'grid_view')}
                  tone="accent"
                  tileValue={cardSizeMeta.label.toUpperCase()}
                  rows={[
                    {
                      label: t('card_size_stat_desktop', 'Desktop Layout'),
                      value: cardSizeMeta.desktopCols,
                      tone: 'accent',
                    },
                    {
                      label: t('card_size_stat_handheld', 'Steam Deck & Mobile'),
                      value: cardSizeMeta.deckMobileCols,
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_grid_view', 'grid_view')}
                  statusLabel={`${cardSizeMeta.label} • ${cardSizeMeta.shortBadge}`}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('settings_card_size_title', 'Card Size')}
                  onActionClick={openCardSizePanel}
                />
              }
            />

            <UniversalCard
              layout="vertical"
              title={t('show_images', 'Show {Mod} Images')}
              subtitle={t(
                'appearance_show_mod_images_card_desc',
                'Display cover artwork on {Mod} cards and Dossiers across your {Vault} and {Nexus}, or switch to compact glass headers.'
              )}
              isActive={Boolean(showImages)}
              onClick={() => setShowImages(!showImages)}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_image', 'image')}
                  tone={showImages ? 'success' : 'neutral'}
                  tileValue={showImages ? t('on', 'ON') : t('off', 'OFF')}
                  rows={[
                    {
                      label: t('term_vault', 'Library'),
                      value: showImages
                        ? t('appearance_cover_art_enabled', 'Cover Artwork')
                        : t('appearance_compact_headers', 'Compact Headers'),
                      tone: showImages ? 'success' : 'neutral',
                    },
                    {
                      label: t('term_nexus', 'Marketplace'),
                      value: showImages ? t('enabled', 'Enabled') : t('disabled', 'Disabled'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={showImages ? 'success' : 'neutral'}
                  statusIcon={
                    showImages
                      ? t('icon_image', 'image')
                      : t('icon_view_compact', 'view_compact')
                  }
                  statusLabel={
                    showImages
                      ? t('appearance_cover_art_enabled', 'Cover Artwork')
                      : t('appearance_compact_headers', 'Compact Headers')
                  }
                  toggleChecked={Boolean(showImages)}
                />
              }
            />

            <UniversalCard
              layout="vertical"
              title={t('show_commlink_images', 'Show Comm-Link & Dispatch Images')}
              subtitle={t(
                'appearance_show_commlink_images_card_desc',
                'Display media banners on Comm-Link {Dispatches} and broadcast cards, or use compact text-first headers.'
              )}
              isActive={Boolean(showCommLinkImages)}
              onClick={() => setShowCommLinkImages(!showCommLinkImages)}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_satellite_alt', 'satellite_alt')}
                  tone={showCommLinkImages ? 'success' : 'neutral'}
                  tileValue={showCommLinkImages ? t('on', 'ON') : t('off', 'OFF')}
                  rows={[
                    {
                      label: t('term_dispatches', 'Posts'),
                      value: showCommLinkImages
                        ? t('appearance_media_banners_on', 'Media Banners')
                        : t('appearance_text_first_headers', 'Text-First'),
                      tone: showCommLinkImages ? 'success' : 'neutral',
                    },
                    {
                      label: t('status', 'Status'),
                      value: showCommLinkImages
                        ? t('enabled', 'Enabled')
                        : t('disabled', 'Disabled'),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={showCommLinkImages ? 'success' : 'neutral'}
                  statusIcon={
                    showCommLinkImages
                      ? t('icon_satellite_alt', 'satellite_alt')
                      : t('icon_short_text', 'short_text')
                  }
                  statusLabel={
                    showCommLinkImages
                      ? t('appearance_media_banners_on', 'Media Banners')
                      : t('appearance_text_first_headers', 'Text-First')
                  }
                  toggleChecked={Boolean(showCommLinkImages)}
                />
              }
            />

            <UniversalCard
              layout="vertical"
              title={t('settings_date_format_title', 'Date Format')}
              subtitle={t(
                'settings_date_format_desc',
                'Choose how dates are displayed on Comm-Link posts, dispatches, release notes, and records across the OS.'
              )}
              onClick={openDateFormatPanel}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t('icon_calendar_month', 'calendar_month')}
                  tone="accent"
                  rows={[
                    {
                      label: t('format', 'Format'),
                      value: dateFormat,
                      mono: true,
                      tone: 'accent',
                    },
                    {
                      label: t('preview', 'Preview'),
                      value: sampleDateStr,
                      mono: true,
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t('icon_calendar_month', 'calendar_month')}
                  statusLabel={sampleDateStr}
                  actionIcon={t('icon_open_in_new', 'open_in_new')}
                  actionTooltip={t('settings_date_format_title', 'Date Format')}
                  onActionClick={openDateFormatPanel}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>
      </div>

      {chameleonPanelState.mounted && (
        <ChameleonSidePanel
          config={config}
          isOpen={chameleonPanelState.open}
          initialView={chameleonPanelState.view}
          onClose={() => setChameleonPanelState((prev) => ({ ...prev, open: false }))}
        />
      )}
      {forgeState.mounted && (
        <ChameleonEditorPanel
          isOpen={forgeState.open}
          onClose={() => setForgeState((prev) => ({ ...prev, open: false }))}
        />
      )}
      {lexiconPanelState.mounted && (
        <LexiconSidePanel
          isOpen={lexiconPanelState.open}
          initialView={lexiconPanelState.view}
          onClose={() => setLexiconPanelState((prev) => ({ ...prev, open: false }))}
        />
      )}
      {dateFormatState.mounted && (
        <DateFormatSidePanel
          isOpen={dateFormatState.open}
          onClose={() => setDateFormatState((prev) => ({ ...prev, open: false }))}
        />
      )}
      {cardSizeState.mounted && (
        <CardSizeSidePanel
          isOpen={cardSizeState.open}
          onClose={() => setCardSizeState((prev) => ({ ...prev, open: false }))}
        />
      )}
    </>
  );
}
