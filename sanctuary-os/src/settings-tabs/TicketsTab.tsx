import { useState } from 'react';
import { useLexicon } from '../LexiconContext';
import {
  TabContainer,
  SettingsBannerOverlay,
  SettingsTelemetryBanner,
} from './shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import { PanelHeaderButton, PanelHeaderGroup } from '../shared';
import CitizenTickets from '../views/CitizenTickets';
import CitizenTicketsSidePanel from '../side-panels/CitizenTicketsSidePanel';
import TicketDossierSidePanel from '../side-panels/TicketDossierSidePanel';
import { useStore } from '../store';
import { isDesktop } from '../utils/envUtils';
import { isRootDomain } from '../utils/routingUtils';
import { isStandaloneOrExternalActive } from '../supabase';

interface TicketsTabProps {
  searchQuery?: string;
  ticketStatusFilter?: 'all' | 'open' | 'pending' | 'closed';
  scopeFilter?: 'all' | 'core' | 'spoke';
}

export default function TicketsTab({
  searchQuery = '',
  ticketStatusFilter = 'all',
  scopeFilter = 'all',
}: TicketsTabProps) {
  const { t } = useLexicon();
  const userId = useStore((state) => state.session?.user?.id || '');
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const availableWorkspaces = useStore((state) => state.workspaces);
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const [hasDossierMounted, setHasDossierMounted] = useState(false);
  const [spokeTicketCount, setSpokeTicketCount] = useState<number>(0);
  const [coreTicketCount, setCoreTicketCount] = useState<number>(0);
  const [allTicketsDrawerScope, setAllTicketsDrawerScope] = useState<'spoke' | 'core' | null>(
    null
  );
  const [hasAllTicketsMounted, setHasAllTicketsMounted] = useState(false);

  const isWebHub = !isDesktop() && isRootDomain();
  const hasLoadedSpoke = Boolean(
    activeWorkspaceId &&
      activeWorkspaceId !== 'default_workspace' &&
      activeWorkspaceId !== 'web' &&
      !isWebHub
  );

  const activeWorkspaceObj = Array.isArray(availableWorkspaces)
    ? availableWorkspaces.find(
        (w: any) =>
          String(w?.id || '').toLowerCase() === String(activeWorkspaceId || '').toLowerCase() ||
          String(w?.schema_id || '').toLowerCase() === String(activeWorkspaceId || '').toLowerCase()
      )
    : null;
  const activeSpokeName =
    activeGameSchema?.display_name ||
    activeGameSchema?.name ||
    activeWorkspaceObj?.name ||
    activeWorkspaceId ||
    t('tab_workspace', 'Workspace');

  const handleOpenSpokeTicket = () => {
    document.dispatchEvent(
      new CustomEvent('open-support-modal', { detail: { stream: 'community' } })
    );
  };

  const handleOpenCoreTicket = () => {
    document.dispatchEvent(
      new CustomEvent('open-support-modal', { detail: { stream: 'os_bug' } })
    );
  };

  const openAllTicketsDrawer = (scope: 'spoke' | 'core') => {
    setHasAllTicketsMounted(true);
    setAllTicketsDrawerScope(scope);
  };

  const isExternalAirgap = isStandaloneOrExternalActive();
  const showSpokeSection =
    hasLoadedSpoke && (scopeFilter === 'all' || scopeFilter === 'spoke');
  const showCoreSection =
    !isExternalAirgap && (!hasLoadedSpoke || scopeFilter === 'all' || scopeFilter === 'core');

  const spokeLeadCard = (
    <UniversalCard
      title={t('spoke_support_lead_title', 'Community Support Desk')}
      subtitle={t(
        'spoke_support_lead_desc',
        'Submit a community ticket for {mod} troubleshooting, catalog mismatches, or reports, or inspect your full ticket history.'
      )}
      onClick={handleOpenSpokeTicket}
      customIcon={
        <SettingsTelemetryBanner
          icon={t('icon_local_activity', 'local_activity')}
          tone="accent"
          tileValue={`${spokeTicketCount}`}
          rows={[
            {
              label: t('scope_workspace', 'Workspace'),
              value: activeSpokeName,
              tone: 'accent',
            },
            {
              label: t('support_tickets', 'Support Tickets'),
              value: `${spokeTicketCount}`,
              mono: true,
            },
          ]}
        />
      }
      imageOverlay={
        <SettingsBannerOverlay
          tone="accent"
          statusIcon={t('icon_add', 'add')}
          statusLabel={t('auto_create', 'Create')}
          actionIcon={t('icon_inbox', 'inbox')}
          actionTooltip={t('view_all', 'View All')}
          secondaryAction={true}
          onActionClick={() => openAllTicketsDrawer('spoke')}
        />
      }
    />
  );

  const coreLeadCard = (
    <UniversalCard
      title={t('core_support_lead_title', 'Platform Support & Bug Reports')}
      subtitle={t(
        'core_support_lead_desc',
        'Report a Sanctuary OS platform bug directly to Keepers Core, or open the ticket archive to view all past submissions.'
      )}
      onClick={handleOpenCoreTicket}
      customIcon={
        <SettingsTelemetryBanner
          icon={t('icon_support_agent', 'support_agent')}
          tone="accent"
          tileValue={`${coreTicketCount}`}
          rows={[
            {
              label: t('scope', 'Desk'),
              value: t('os_label', 'Core OS'),
              tone: 'accent',
            },
            {
              label: t('support_tickets', 'Support Tickets'),
              value: `${coreTicketCount}`,
              mono: true,
            },
          ]}
        />
      }
      imageOverlay={
        <SettingsBannerOverlay
          tone="accent"
          statusIcon={t('icon_add', 'add')}
          statusLabel={t('auto_create', 'Create')}
          actionIcon={t('icon_inbox', 'inbox')}
          actionTooltip={t('view_all', 'View All')}
          secondaryAction={true}
          onActionClick={() => openAllTicketsDrawer('core')}
        />
      }
    />
  );

  return (
    <div className="flex flex-col gap-12 w-full pb-32">
      {showSpokeSection && activeWorkspaceId && (
        <TabContainer
          title={`${activeSpokeName} • ${t('support_tickets', 'Support Tickets')}`}
          icon={t('icon_local_activity', 'local_activity')}
          actions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t('icon_add', 'add')}
                tooltip={t('auto_create', 'Create')}
                onClick={handleOpenSpokeTicket}
              />
              <PanelHeaderButton
                icon={t('icon_inbox', 'inbox')}
                tooltip={t('view_all', 'View All')}
                onClick={() => openAllTicketsDrawer('spoke')}
              />
            </PanelHeaderGroup>
          }
        >
          <CitizenTickets
            key={`spoke_tickets_${activeWorkspaceId}`}
            userId={userId}
            tableName="sanctuary_tickets"
            spokeId={String(activeWorkspaceId)}
            embedded={true}
            limit={5}
            sortBy="latest_updated"
            leadingCard={spokeLeadCard}
            onCountChange={setSpokeTicketCount}
            externalSearch={searchQuery}
            externalFilter={ticketStatusFilter}
            onSelectTicket={(tk) => {
              setHasDossierMounted(true);
              setSelectedTicket({ ...tk, table_name: 'sanctuary_tickets' });
            }}
            onOpenNewTicket={handleOpenSpokeTicket}
          />
        </TabContainer>
      )}

      {showCoreSection && (
        <TabContainer
          title={t('landing_feedback_my_tickets_btn', 'My Platform Tickets & Feedback')}
          icon={t('icon_receipt_long', 'receipt_long')}
          actions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t('icon_add', 'add')}
                tooltip={t('auto_create', 'Create')}
                onClick={handleOpenCoreTicket}
              />
              <PanelHeaderButton
                icon={t('icon_inbox', 'inbox')}
                tooltip={t('view_all', 'View All')}
                onClick={() => openAllTicketsDrawer('core')}
              />
            </PanelHeaderGroup>
          }
        >
          <CitizenTickets
            key="core_tickets"
            userId={userId}
            tableName="keeper_tickets"
            embedded={true}
            limit={5}
            sortBy="latest_updated"
            leadingCard={coreLeadCard}
            onCountChange={setCoreTicketCount}
            externalSearch={searchQuery}
            externalFilter={ticketStatusFilter}
            onSelectTicket={(tk) => {
              setHasDossierMounted(true);
              setSelectedTicket({ ...tk, table_name: 'keeper_tickets' });
            }}
            onOpenNewTicket={handleOpenCoreTicket}
          />
        </TabContainer>
      )}

      {(hasAllTicketsMounted || allTicketsDrawerScope !== null) && (
        <CitizenTicketsSidePanel
          isOpen={allTicketsDrawerScope !== null}
          onClose={() => setAllTicketsDrawerScope(null)}
          userId={userId}
          initialScope={allTicketsDrawerScope || 'spoke'}
          hideRegistryLink={true}
        />
      )}

      {(hasDossierMounted || !!selectedTicket) && (
        <TicketDossierSidePanel
          isOpen={!!selectedTicket}
          onClose={() => setSelectedTicket(null)}
          ticket={selectedTicket}
          tableName={selectedTicket?.table_name || 'keeper_tickets'}
          isReadOnly={false}
          canReply={true}
          availableActions={[]}
          onReplyAdded={(newMetadata) => {
            if (selectedTicket && newMetadata) {
              setSelectedTicket({ ...selectedTicket, metadata: newMetadata });
            }
            window.dispatchEvent(new CustomEvent('sanctuary-tickets-updated'));
          }}
        />
      )}
    </div>
  );
}
