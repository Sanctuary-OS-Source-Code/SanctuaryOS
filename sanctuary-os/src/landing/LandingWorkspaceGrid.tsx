import React from 'react';
import { useLexicon } from '../LexiconContext';
import { isDesktop } from '../utils/envUtils';
import { EmptyState, HoverTooltip, VAULT_CHIP_CLASS } from '../shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import {
  isWorkspacePinned,
  isWorkspaceSetupConfigured,
} from '../utils/workspacePrefs';
import {
  getExternalHostname,
  isLocalSandboxWorkspace,
} from '../utils/externalWorkspaces';

interface LandingWorkspaceGridProps {
  list: any[];
  loading: boolean;
  activeWorkspaceId?: string;
  workspaces?: any[];
  pinnedIds?: string[];
  onTogglePin?: (game: any, e: React.MouseEvent) => void;
  onNavigateToGame: (gameId: string, item?: any) => void;
  leadCard?: React.ReactNode;
  trailingCard?: React.ReactNode;
  compact?: boolean;
  emptyIcon?: string;
  emptyTitle?: string;
  emptySubtitle?: string;
  gridClassName?: string;
}

export function LandingWorkspaceGrid({
  list,
  loading,
  activeWorkspaceId,
  workspaces,
  pinnedIds = [],
  onTogglePin,
  onNavigateToGame,
  leadCard,
  trailingCard,
  compact = false,
  emptyIcon,
  emptyTitle,
  emptySubtitle,
  gridClassName = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 w-full',
}: LandingWorkspaceGridProps) {
  const { t } = useLexicon();

  const renderCards = () => (
    <>
      {leadCard}
      {list.map((game) => {
        const isExtWs =
          game?.is_external_spoke === true ||
          String(game?.id || '').trim().toLowerCase().startsWith('ext_');
        const isSandboxWs = isLocalSandboxWorkspace(game);
        const isStandaloneWs = isExtWs || isSandboxWs;
        const isActive =
          String(game.id || '').toLowerCase() ===
            String(activeWorkspaceId || '').toLowerCase() ||
          (!isStandaloneWs &&
            isDesktop() &&
            String(game.schema_id || '').toLowerCase() ===
              String(activeWorkspaceId || '').toLowerCase());
        const isWorkspaceConfigured = isExtWs
          ? true
          : isWorkspaceSetupConfigured(game, workspaces, activeWorkspaceId);
        const isPinned = isWorkspacePinned(game, pinnedIds);
        const statusText = isActive
          ? t('active', 'Active')
          : isSandboxWs
            ? isWorkspaceConfigured
              ? t('sandbox_badge_offline_ready', 'Offline Sandbox')
              : t('workspace_badge_not_setup', 'Not Setup')
            : isExtWs
              ? t('ext_badge_external', 'External')
              : isWorkspaceConfigured
                ? t('workspace_badge_configured', 'Configured')
                : t('workspace_badge_not_setup', 'Not Setup');
        const statusIcon = isSandboxWs
          ? t('icon_science', 'science')
          : isExtWs
            ? t('icon_public_off', 'public_off')
            : isActive || isWorkspaceConfigured
              ? t('icon_check_circle', 'check_circle')
              : t('icon_pending', 'pending');
        const statusIconColor = isSandboxWs
          ? 'text-[var(--success)]'
          : isExtWs
            ? 'text-[var(--warning)]'
            : isActive
              ? 'text-[var(--accent)]'
              : isWorkspaceConfigured
                ? 'text-[var(--success)]'
                : 'text-[var(--subtext)]';
        const schemaCode = String(game.schema_id || game.id || '').toUpperCase();
        const extHost = isExtWs ? getExternalHostname(game.supabase_url) : '';

        return (
          <UniversalCard
            key={game.id || game.schema_id}
            layout={compact ? 'vertical-compact' : 'vertical'}
            isActive={isActive}
            statusColor={isActive ? 'success' : undefined}
            icon={
              isSandboxWs
                ? t('icon_science', 'science')
                : isExtWs
                  ? t('icon_hub', 'hub')
                  : t('icon_sports_esports', 'sports_esports')
            }
            bannerTopLabel={
              isSandboxWs
                ? t('sandbox_ws_overline', 'Offline Sandbox')
                : isExtWs
                  ? t('ext_badge_external', 'External Spoke')
                  : t('workspace_card_overline', 'Game Workspace')
            }
            bannerTopRightLabel={schemaCode || undefined}
            bannerBottomLabel={`${game.name} • ${statusText}`}
            title={game.name}
            subtitle={
              <span className="text-[10px] font-mono tracking-widest uppercase truncate block">
                {isSandboxWs
                  ? t('sandbox_ws_local_only_sub', '100% Local • No Spoke Required')
                  : extHost || schemaCode}
              </span>
            }
            onClick={() =>
              onNavigateToGame(isStandaloneWs ? game.id : game.schema_id || game.id, game)
            }
            className="w-full h-full"
            imageOverlay={
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-30 min-w-0">
                <span className={`${VAULT_CHIP_CLASS} pointer-events-none min-w-0 max-w-[calc(100%-2.25rem)]`}>
                  <span className={`material-symbols-outlined !text-[12px] shrink-0 ${statusIconColor}`}>
                    {statusIcon}
                  </span>
                  <span className={`truncate ${isExtWs ? 'text-[var(--warning)]' : ''}`}>{statusText}</span>
                </span>

                {onTogglePin && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(game, e);
                    }}
                    className="h-6 w-6 shrink-0 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] flex items-center justify-center transition-all relative group/pin cursor-pointer pointer-events-auto"
                  >
                    <span
                      className={`material-symbols-outlined !text-[13px] transition-colors ${
                        isPinned
                          ? 'text-[var(--accent)] opacity-90 group-hover/pin:opacity-100'
                          : 'text-[var(--subtext)] opacity-55 group-hover/pin:opacity-100 group-hover/pin:text-[var(--text)]'
                      }`}
                      style={{
                        fontVariationSettings: isPinned ? '"FILL" 1' : '"FILL" 0',
                      }}
                    >
                      {t('icon_keep', 'keep')}
                    </span>
                    <HoverTooltip
                      title={
                        isPinned
                          ? t('workspace_btn_unpin', 'Unpin Workspace')
                          : t('workspace_btn_pin', 'Pin Workspace')
                      }
                    />
                  </button>
                )}
              </div>
            }
            footer={
              <div className="flex items-center justify-between w-full gap-2">
                <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5 truncate">
                  <span className="material-symbols-outlined !text-[12px]">
                    {isExtWs ? t('icon_hub', 'hub') : t('icon_sports_esports', 'sports_esports')}
                  </span>
                  <span className="truncate font-mono">{schemaCode}</span>
                </span>
                <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                  <span>
                    {isActive
                      ? t('workspace_btn_enter', 'Enter Workspace')
                      : t('launch', 'Launch')}
                  </span>
                  <span className="material-symbols-outlined !text-sm">
                    {t('icon_arrow_forward', 'arrow_forward')}
                  </span>
                </span>
              </div>
            }
          >
            <p className="text-[11px] text-[var(--subtext)] leading-relaxed font-medium opacity-85 line-clamp-2 mt-0.5">
              {isSandboxWs
                ? t(
                    'sandbox_workspace_card_desc',
                    'Isolated local game workspace driven by an offline Master Schema preset or custom JSON.'
                  )
                : isExtWs
                  ? extHost ||
                    t(
                      'ext_workspace_card_desc',
                      'Standalone airgapped community server outside Keepers Core hub moderation.'
                    )
                : isActive
                  ? t(
                      'workspace_card_desc_active',
                      'Currently active environment for {mod} deployment, diagnostics, and backups.'
                    )
                  : t(
                      'workspace_card_desc_available',
                      'Select to mount this game workspace and load its {vault}, {blueprints}, and tools.'
                    )}
            </p>
          </UniversalCard>
        );
      })}
      {trailingCard}
    </>
  );

  return (
    <div className={gridClassName}>
      {loading && list.length === 0 && !leadCard && !trailingCard ? (
        <EmptyState
          icon={t('icon_sync', 'sync')}
          title={t('workspace_loading', 'Loading Workspaces...')}
          className="col-span-full py-12 animate-pulse"
        />
      ) : list.length === 0 && !leadCard && !trailingCard ? (
        <EmptyState
          icon={emptyIcon || t('icon_search', 'search')}
          title={emptyTitle || t('no_matches', 'No Matches Found')}
          subtitle={emptySubtitle}
          className="col-span-full py-10"
        />
      ) : (
        renderCards()
      )}
    </div>
  );
}
