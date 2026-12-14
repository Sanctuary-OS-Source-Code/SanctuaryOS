import { useMemo, useRef, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { CustomDropdown, EmptyState, VAULT_CHIP_CLASS } from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import {
  ElevatedHubLayout,
  HubListGrid,
  formatOverviewTabMeta,
} from "../../components/layouts/ElevatedHubLayout";
import {
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenQuickLink,
  CommandScreenSectionHeading,
  CommandScreenSidebar,
} from "../SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import EmailConversationSidePanel from "../keepers-email/EmailConversationSidePanel";
import {
  formatEmailProviderLabel,
  getEmailDispatchStatusMeta,
  maskEmailsInText,
} from "../../utils/sanctuaryEmailTemplates";
import { normalizeLegacySenderName } from "../../utils/supporterManager";
import {
  type EmailThreadSummary,
  KeepersEmailComposeDrawer,
  KeepersEmailRelaySettingsSection,
  useKeepersEmailRelay,
} from "./KeepersEmailSettingsAndCompose";
import {
  isKeeperTicketClosed,
  useKeepersTicketsDomain,
} from "./useKeepersTicketsDomain";

export type KeepersEmailTabId =
  | "overview"
  | "inbox"
  | "sent"
  | "resolved"
  | "settings";

export default function KeepersEmailRelayView({
  initialTab = "overview",
}: {
  initialTab?: KeepersEmailTabId;
} = {}) {
  const { t } = useLexicon();
  const setKeepersActiveTab = useStore((s) => s.setKeepersActiveTab);
  const [activeTab, setActiveTab] = useState<KeepersEmailTabId>(initialTab);
  const [searchQuery, setSearchQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const openCreateTemplateRef = useRef<(() => void) | null>(null);

  const relay = useKeepersEmailRelay();
  const { tickets: contactTickets } = useKeepersTicketsDomain({
    domain: "compliance",
  });

  const ticketByIdMap = useMemo(() => {
    const map: Record<string, any> = {};
    contactTickets.forEach((tk) => {
      map[tk.id] = tk;
    });
    return map;
  }, [contactTickets]);

  const filteredEmailThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return relay.emailThreads.filter((entry) => {
      if (providerFilter !== "all") {
        const prov = String(entry.latest?.provider || "").toLowerCase();
        if (providerFilter === "inbound" && !entry.hasInbound) return false;
        if (
          providerFilter !== "inbound" &&
          !prov.includes(providerFilter.toLowerCase())
        ) {
          return false;
        }
      }
      if (!q) return true;
      const subj = String(entry.latest?.subject || "").toLowerCase();
      const addr = maskEmailsInText(
        entry.latest?.to_email || entry.latest?.from_email || ""
      ).toLowerCase();
      const sender = String(entry.latest?.from_name || "").toLowerCase();
      return subj.includes(q) || addr.includes(q) || sender.includes(q);
    });
  }, [providerFilter, relay.emailThreads, searchQuery]);

  const partitionedEmails = useMemo(() => {
    const inboxList: EmailThreadSummary[] = [];
    const sentList: EmailThreadSummary[] = [];
    const resolvedList: EmailThreadSummary[] = [];

    for (const entry of filteredEmailThreads) {
      const linkedTicket = entry.resolvedTicketId
        ? ticketByIdMap[entry.resolvedTicketId]
        : null;
      if (linkedTicket && isKeeperTicketClosed(linkedTicket.status)) {
        resolvedList.push(entry);
      } else if (entry.latestIsInbound) {
        inboxList.push(entry);
      } else {
        sentList.push(entry);
      }
    }
    return {
      inboxList,
      sentList,
      resolvedList,
      activeList: [...inboxList, ...sentList],
    };
  }, [filteredEmailThreads, ticketByIdMap]);

  const relayReady =
    relay.hasSavedEmailSecret || relay.hasSavedWebhookRelay;
  const inboundWarning = relay.receivingApiStatus === "send_only_api_key";

  const overviewMeta = formatOverviewTabMeta({
    issueCount: partitionedEmails.inboxList.length + (inboundWarning ? 1 : 0),
    fallbackNumber: partitionedEmails.activeList.length,
    hasDanger: false,
    t,
  });

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...overviewMeta,
    },
    {
      id: "inbox",
      label: t("keepers_email_tab_inbox", "Inbox & Replies"),
      icon: t("icon_move_to_inbox", "move_to_inbox"),
      number: partitionedEmails.inboxList.length.toString(),
      colorClass:
        partitionedEmails.inboxList.length > 0
          ? "text-[var(--warning)]"
          : "text-[var(--subtext)]",
    },
    {
      id: "sent",
      label: t("keepers_email_tab_sent", "Sent & Active"),
      icon: t("icon_outgoing_mail", "outgoing_mail"),
      number: partitionedEmails.sentList.length.toString(),
      colorClass:
        partitionedEmails.sentList.length > 0
          ? "text-[var(--accent)]"
          : "text-[var(--subtext)]",
    },
    {
      id: "resolved",
      label: t("resolved", "Resolved"),
      icon: t("icon_check_circle", "check_circle"),
      number: partitionedEmails.resolvedList.length.toString(),
      colorClass: "text-[var(--success)]",
    },
    {
      id: "settings",
      label: t("keepers_email_tab_templates_relay", "Templates & Relay"),
      icon: t("icon_alternate_email", "alternate_email"),
      number: (3 + relay.responseTemplates.length).toString(),
    },
  ];

  const renderEmailThreadCard = (entry: EmailThreadSummary) => {
    const item = entry.latest;
    const statusMeta = getEmailDispatchStatusMeta(item.status, t);
    const providerLabel = formatEmailProviderLabel(item.provider);
    const dateLabel = item.created_at
      ? new Date(item.created_at).toLocaleDateString()
      : "";
    const senderLabel = normalizeLegacySenderName(
      item.from_name,
      relay.defaultSenderDisplayName
    );
    const recipientMasked = maskEmailsInText(
      item.to_email || item.from_email || ""
    );

    return (
      <UniversalCard
        key={entry.threadId}
        layout="vertical"
        statusColor={entry.hasInbound ? "warning" : statusMeta.cardStatusColor}
        icon={
          entry.hasInbound
            ? t("icon_forum", "forum")
            : t("icon_outgoing_mail", "outgoing_mail")
        }
        bannerTopLabel={statusMeta.label}
        bannerTopRightLabel={`${entry.count} ${t("keepers_email_thread_msgs_short", "msgs")}`}
        bannerBottomLabel={recipientMasked || senderLabel}
        title={
          item.subject ||
          t(
            "keepers_email_subject_placeholder",
            "Official Sanctuary OS Correspondence"
          )
        }
        subtitle={
          <span className="no-text-case font-mono text-[11px] break-all">
            {recipientMasked} &bull; {senderLabel}
          </span>
        }
        imageOverlay={
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                entry.hasInbound
                  ? "text-[var(--warning)]"
                  : statusMeta.iconColorClass
              }`}
            >
              {entry.hasInbound
                ? t("icon_move_to_inbox", "move_to_inbox")
                : statusMeta.iconName}
            </span>
            <span>
              {entry.hasInbound
                ? t("keepers_email_dir_inbound", "External Reply")
                : statusMeta.label}
            </span>
          </span>
        }
        onClick={() =>
          relay.setActiveEmailThread({
            threadId: entry.threadId,
            dispatchId: item.id,
            ticketId: entry.resolvedTicketId,
            subject: item.subject || undefined,
          })
        }
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
              {`${entry.count} ${t("keepers_email_thread_msgs_short", "msgs")} • ${providerLabel}`}
              {dateLabel ? ` • ${dateLabel}` : ""}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover/card:opacity-100 translate-x-2 group-hover/card:translate-x-0 shrink-0">
              <span>{t("keepers_email_open_thread", "Open Thread")}</span>
              <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const renderLeadComposeCard = () => (
    <LiquidGlassAlertCard
      isAlertCard={inboundWarning || !relayReady}
      tintedBorder={true}
      icon={t("icon_outgoing_mail", "outgoing_mail")}
      accentVar={
        inboundWarning
          ? "var(--warning)"
          : relayReady
            ? "var(--accent)"
            : "var(--warning)"
      }
      iconColorClass={
        inboundWarning || !relayReady
          ? "text-[var(--warning)]"
          : "text-[var(--accent)]"
      }
      badgeIcon={
        relayReady
          ? t("icon_verified", "verified")
          : t("icon_warning", "warning")
      }
      badgeLabel={
        inboundWarning
          ? t("keepers_email_status_send_only", "Send-Only Key")
          : relayReady
            ? t("keepers_email_relay_active_badge", "Relay Connected")
            : t("keepers_email_status_setup", "Setup")
      }
      overline={
        relay.supportEmailInput.trim() || relay.defaultSupportEmail
      }
      title={t("keepers_email_lead_title", "Sanctuary Foundry Mail Relay")}
      description={t(
        "keepers_email_lead_desc",
        "Dispatch official legal, privacy, or support correspondence with reusable templates and track two-way external replies in real time."
      )}
      actionLabel={t("keepers_email_compose_btn", "Compose Email")}
      actionIcon={t("icon_outgoing_mail", "outgoing_mail")}
      actionVariant="accent"
      onAction={() => relay.setIsComposeOpen(true)}
      onClick={() => relay.setIsComposeOpen(true)}
    />
  );

  const renderOverview = () => (
    <CommandScreenBody>
      <CommandScreenMain>
        {partitionedEmails.inboxList.length > 0 && (
          <section className="flex flex-col gap-4 w-full">
            <CommandScreenSectionHeading
              icon={t("icon_notification_important", "notification_important")}
              iconColorClass="text-[var(--warning)]"
              title={t("spoke_overview_needs_attention", "Needs Attention")}
              subtitle={t(
                "keepers_email_attention_sub",
                "External inbound replies awaiting Keeper follow-up"
              )}
              onJump={() => setActiveTab("inbox")}
              jumpTooltip={t("keepers_email_tab_inbox", "Inbox & Replies")}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              {partitionedEmails.inboxList
                .slice(0, 3)
                .map(renderEmailThreadCard)}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            icon={t("icon_move_to_inbox", "move_to_inbox")}
            iconColorClass={
              partitionedEmails.inboxList.length > 0
                ? "text-[var(--warning)]"
                : "text-[var(--accent)]"
            }
            title={t("keepers_email_tab_inbox", "Inbox & Replies")}
            subtitle={t(
              "keepers_email_inbox_section_sub",
              "Two-way inbound threads received via Resend Receiving & webhook relay"
            )}
            onJump={() => setActiveTab("inbox")}
            jumpTooltip={t("keepers_email_tab_inbox", "Inbox & Replies")}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
            {renderLeadComposeCard()}
            {partitionedEmails.inboxList
              .slice(0, 2)
              .map(renderEmailThreadCard)}
          </div>
        </section>

        <section className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            icon={t("icon_outgoing_mail", "outgoing_mail")}
            iconColorClass="text-[var(--accent)]"
            title={t("keepers_email_tab_sent", "Sent & Active")}
            subtitle={t(
              "keepers_email_sent_section_sub",
              "Active outbound correspondence threads awaiting recipient reply"
            )}
            onJump={() => setActiveTab("sent")}
            jumpTooltip={t("keepers_email_tab_sent", "Sent & Active")}
          />
          {partitionedEmails.sentList.length === 0 ? (
            <EmptyState
              icon={t("icon_outgoing_mail", "outgoing_mail")}
              title={t(
                "keepers_email_empty_sent",
                "No Active Outbound Threads"
              )}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
              {partitionedEmails.sentList
                .slice(0, 3)
                .map(renderEmailThreadCard)}
            </div>
          )}
        </section>
      </CommandScreenMain>

      <CommandScreenSidebar
        title={t("command_operations", "Command Operations")}
        icon={t("icon_bolt", "bolt")}
      >
        <CommandScreenQuickLink
          icon={t("icon_outgoing_mail", "outgoing_mail")}
          iconColorClass="text-[var(--accent)]"
          title={t("keepers_email_compose_btn", "Compose Email")}
          subtitle={`${relay.responseTemplates.length} ${t("templates", "Templates")}`}
          onClick={() => relay.setIsComposeOpen(true)}
        />
        <CommandScreenQuickLink
          icon={t("icon_sync", "sync")}
          isAlert={inboundWarning}
          iconColorClass={
            inboundWarning ? "text-[var(--warning)]" : "text-[var(--accent)]"
          }
          title={t("keepers_email_sync_replies_btn", "Sync Inbound Replies")}
          subtitle={`${partitionedEmails.inboxList.length} ${t("keepers_email_dir_inbound", "External Reply")}`}
          onClick={() => relay.syncInboundReplies({ silent: false })}
        />
        <CommandScreenQuickLink
          icon={t("icon_alternate_email", "alternate_email")}
          iconColorClass="text-[var(--subtext)]"
          title={t("keepers_email_tab_templates_relay", "Templates & Relay")}
          subtitle={
            relay.supportEmailInput.trim() || relay.defaultSupportEmail
          }
          onClick={() => setActiveTab("settings")}
        />
        <CommandScreenQuickLink
          icon={t("icon_bug_report", "bug_report")}
          iconColorClass="text-[var(--accent)]"
          title={t("keepers_tab_platform_support", "Platform Support")}
          subtitle={t(
            "keepers_direct_inquiries_and_security_sub",
            "Human-reviewed general platform inquiries and responsible security disclosures."
          )}
          onClick={() => setKeepersActiveTab("platform_support")}
        />
        <CommandScreenQuickLink
          icon={t("icon_gavel", "gavel")}
          iconColorClass="text-[var(--warning)]"
          title={t("keepers_tab_legal_compliance", "Legal & Compliance")}
          subtitle={t(
            "keepers_legal_jump_sub",
            "REPORT Act, TAKE IT DOWN, DMCA & Spoke Infractions"
          )}
          onClick={() => setKeepersActiveTab("legal_compliance")}
        />
      </CommandScreenSidebar>
    </CommandScreenBody>
  );

  const activeThreadList =
    activeTab === "inbox"
      ? partitionedEmails.inboxList
      : activeTab === "sent"
        ? partitionedEmails.sentList
        : activeTab === "resolved"
          ? partitionedEmails.resolvedList
          : [];

  const primaryPopover =
    activeTab === "overview" || activeTab === "settings"
      ? undefined
      : {
          icon: t("icon_tune", "tune"),
          label: t("filters", "Filters"),
          content: (
            <div className="flex flex-col w-[300px] p-4 max-w-[calc(100vw-40px)] gap-4">
              <div className="flex flex-col gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("keepers_email_provider_label", "Mail Relay Transport")}
                </span>
                <CustomDropdown
                  flat={true}
                  variant="pill"
                  value={providerFilter}
                  onChange={(v: string[]) => setProviderFilter(v[0] || "all")}
                  options={[
                    { id: "all", label: t("all", "All") },
                    {
                      id: "inbound",
                      label: t("keepers_email_dir_inbound", "External Reply"),
                    },
                    {
                      id: "resend",
                      label: t("keepers_email_provider_resend_short", "Resend"),
                    },
                    {
                      id: "webhook",
                      label: t("keepers_email_provider_webhook_short", "Webhook"),
                    },
                  ]}
                  disableTint={true}
                />
              </div>
            </div>
          ),
        };

  return (
    <ElevatedHubLayout
      headerTitle={t("keepers_tab_email_relay", "Email Relay")}
      headerSubtitle={t(
        "keepers_email_hub_subtitle",
        "Two-way Sanctuary Foundry email correspondence, inbound reply polling, response templates, and DNS relay configuration."
      )}
      headerIcon={t("icon_mail", "mail")}
      headerIconColorClass="text-[var(--accent)]"
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("nav_search", "Search...")}
      hideSearch={activeTab === "overview"}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => {
        setActiveTab(id as KeepersEmailTabId);
        setProviderFilter("all");
      }}
      primaryPopover={primaryPopover}
      actions={[
        {
          id: "sync_replies",
          icon: t("icon_sync", "sync"),
          label: relay.isSyncingReplies
            ? t("ui_btn_processing", "Processing...")
            : t("keepers_email_sync_replies_btn", "Sync Inbound Replies"),
          onClick: () => relay.syncInboundReplies({ silent: false }),
        },
        {
          id: "compose_email",
          icon: t("icon_outgoing_mail", "outgoing_mail"),
          label: t("keepers_email_compose_btn", "Compose Email"),
          onClick: () => relay.setIsComposeOpen(true),
        },
        ...(activeTab === "settings"
          ? [
              {
                id: "new_tpl",
                icon: t("icon_quickreply", "quickreply"),
                label: t("keepers_email_tpl_new_btn", "New Template"),
                onClick: () => openCreateTemplateRef.current?.(),
              },
            ]
          : []),
      ]}
    >
      {activeTab === "settings" ? (
        <KeepersEmailRelaySettingsSection
          relay={relay}
          externalSearch={searchQuery}
          openCreateTemplateRef={openCreateTemplateRef}
        />
      ) : activeTab === "overview" ? (
        renderOverview()
      ) : (
        <HubListGrid
          isEmpty={false}
          className="!pb-16"
        >
          {renderLeadComposeCard()}
          {activeThreadList.map(renderEmailThreadCard)}
        </HubListGrid>
      )}

      <KeepersEmailComposeDrawer relay={relay} />

      <EmailConversationSidePanel
        isOpen={Boolean(relay.activeEmailThread)}
        onClose={() => relay.setActiveEmailThread(null)}
        threadId={relay.activeEmailThread?.threadId}
        dispatchId={relay.activeEmailThread?.dispatchId}
        ticketId={relay.activeEmailThread?.ticketId}
        initialSubject={relay.activeEmailThread?.subject}
        templates={relay.responseTemplates}
        fromName={normalizeLegacySenderName(
          relay.supportSenderNameInput,
          relay.defaultSenderDisplayName
        )}
        fromEmail={relay.supportEmailInput.trim() || relay.defaultSupportEmail}
        replyTo={
          relay.supportReplyToInput.trim() ||
          relay.supportEmailInput.trim() ||
          relay.defaultSupportEmail
        }
        onThreadUpdated={relay.loadEmailCenterData}
      />
    </ElevatedHubLayout>
  );
}
