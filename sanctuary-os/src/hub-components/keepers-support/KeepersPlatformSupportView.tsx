import { useMemo, useRef, useState } from "react";
import { CustomDropdown, EmptyState } from "../../shared";
import {
  ElevatedHubLayout,
  HubListGrid,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
} from "../../components/layouts/ElevatedHubLayout";
import { getTicketSupporterFlags } from "../../components/universal/SupportTicketCard";
import KeeperSupportSettings from "../KeeperSupportSettings";
import {
  classifyPlatformStream,
  extractTicketPlatform,
  type FiveTabId,
  type PlatformSupportStream,
  useKeepersTicketsDomain,
} from "./useKeepersTicketsDomain";

export default function KeepersPlatformSupportView({
  userRole = "keeper",
  masonProfileId,
  onEditMetadata,
  initialTab,
}: {
  userRole?: string;
  masonProfileId?: string;
  onEditMetadata?: (hash: string) => void;
  initialTab?: FiveTabId;
} = {}) {
  const [activeTab, setActiveTab] = useState<FiveTabId>(initialTab || "overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [streamFilter, setStreamFilter] = useState<"all" | PlatformSupportStream>("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [settingsStatusFilter, setSettingsStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const openCatRef = useRef<(() => void) | null>(null);

  const {
    t,
    newTickets,
    claimedTickets,
    resolvedTickets,
    activeTickets,
    isLoading,
    categoryOptions,
    settingsCount,
    setSettingsCount,
    fetchTickets,
    renderTicketCard,
    renderDossierDrawer,
  } = useKeepersTicketsDomain({
    domain: "platform",
    userRole,
    masonProfileId,
    onEditMetadata,
  });

  const activeBugTickets = useMemo(
    () => activeTickets.filter((tk) => classifyPlatformStream(tk) === "bugs"),
    [activeTickets]
  );
  const activeFeedbackTickets = useMemo(
    () => activeTickets.filter((tk) => classifyPlatformStream(tk) === "feedback"),
    [activeTickets]
  );
  const activeContactAndSecurityTickets = useMemo(
    () =>
      activeTickets.filter((tk) => {
        const s = classifyPlatformStream(tk);
        return s === "general" || s === "security";
      }),
    [activeTickets]
  );

  const unclaimedPriorityOrBugTickets = useMemo(
    () =>
      newTickets.filter((tk) => {
        const s = classifyPlatformStream(tk);
        return (
          s === "bugs" ||
          s === "security" ||
          getTicketSupporterFlags(tk).isPriority
        );
      }),
    [newTickets]
  );

  const overviewAttentionTickets = useMemo(() => {
    const seen = new Set<string>();
    const ordered: typeof newTickets = [];
    for (const tk of [...unclaimedPriorityOrBugTickets, ...newTickets]) {
      if (!seen.has(tk.id)) {
        seen.add(tk.id);
        ordered.push(tk);
      }
    }
    return ordered.slice(0, 3);
  }, [unclaimedPriorityOrBugTickets, newTickets]);

  const hasPlatformDanger = unclaimedPriorityOrBugTickets.length > 0;
  const overviewMeta = formatOverviewTabMeta({
    issueCount: newTickets.length,
    fallbackNumber: activeTickets.length,
    hasDanger: hasPlatformDanger,
    t,
  });

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...overviewMeta,
    },
    {
      id: "new",
      label: t("new", "New"),
      icon: t("icon_new_releases", "new_releases"),
      number: newTickets.length.toString(),
      colorClass: "text-[var(--danger)]",
    },
    {
      id: "pending",
      label: t("ticket_tab_claimed", "Claimed"),
      icon: t("icon_assignment_ind", "assignment_ind"),
      number: claimedTickets.length.toString(),
      colorClass: "text-[var(--warning)]",
    },
    {
      id: "closed",
      label: t("resolved", "Resolved"),
      icon: t("icon_check_circle", "check_circle"),
      number: resolvedTickets.length.toString(),
      colorClass: "text-[var(--success)]",
    },
    {
      id: "settings",
      label: t("settings", "Settings"),
      icon: t("icon_settings", "settings"),
      number: settingsCount.toString(),
    },
  ];

  const listTickets = useMemo(() => {
    const source =
      activeTab === "new"
        ? newTickets
        : activeTab === "pending"
          ? claimedTickets
          : activeTab === "closed"
            ? resolvedTickets
            : [];

    return source.filter((tk) => {
      if (streamFilter !== "all" && classifyPlatformStream(tk) !== streamFilter) {
        return false;
      }
      if (platformFilter !== "all") {
        const plat = extractTicketPlatform(tk);
        if (
          plat !== platformFilter &&
          !String(tk.title || "").includes(platformFilter)
        ) {
          return false;
        }
      }
      if (categoryFilter !== "all") {
        const cat = String(tk.ticket_type || tk.category || "GENERAL");
        if (cat !== categoryFilter) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (
          !(
            tk.title?.toLowerCase().includes(q) ||
            tk.description?.toLowerCase().includes(q) ||
            tk.author_username?.toLowerCase().includes(q)
          )
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    activeTab,
    categoryFilter,
    claimedTickets,
    newTickets,
    platformFilter,
    resolvedTickets,
    searchQuery,
    streamFilter,
  ]);

  const primaryPopover =
    activeTab === "settings"
      ? {
          icon: t("icon_tune", "tune"),
          label: t("filters", "Filters"),
          content: (
            <div className="flex flex-col w-[300px] p-4 max-w-[calc(100vw-40px)] gap-4">
              <div className="flex flex-col gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("status", "Status")}
                </span>
                <CustomDropdown
                  flat={true}
                  variant="pill"
                  value={settingsStatusFilter}
                  onChange={(v: string[]) =>
                    setSettingsStatusFilter((v[0] as any) || "all")
                  }
                  options={[
                    { id: "all", label: t("all_classes", "All Categories") },
                    { id: "active", label: t("support_active_only", "Active Only") },
                    { id: "inactive", label: t("support_inactive_only", "Inactive Only") },
                  ]}
                  disableTint={true}
                />
              </div>
            </div>
          ),
        }
      : activeTab !== "overview"
        ? {
            icon: t("icon_tune", "tune"),
            label: t("filters", "Filters"),
            content: (
              <div className="flex flex-col w-[320px] p-4 max-w-[calc(100vw-40px)] gap-4">
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("landing_feedback_form_stream", "Feedback / Support Stream")}
                  </span>
                  <CustomDropdown
                    flat={true}
                    variant="pill"
                    value={streamFilter}
                    onChange={(v: string[]) =>
                      setStreamFilter((v[0] as any) || "all")
                    }
                    options={[
                      { id: "all", label: t("all", "All") },
                      { id: "bugs", label: t("keepers_tab_core_bugs", "Core Bugs") },
                      {
                        id: "feedback",
                        label: t("keepers_tab_feedback_short", "Platform Feedback"),
                      },
                      {
                        id: "general",
                        label: t("landing_contact_type_general", "General & Platform Inquiry"),
                      },
                      {
                        id: "security",
                        label: t("landing_contact_type_security", "Security & Vulnerability Disclosure"),
                      },
                    ]}
                    disableTint={true}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("landing_feedback_form_platform", "Target Platform")}
                  </span>
                  <CustomDropdown
                    flat={true}
                    variant="pill"
                    value={platformFilter}
                    onChange={(v: string[]) => setPlatformFilter(v[0] || "all")}
                    options={[
                      { id: "all", label: t("all", "All") },
                      { id: "Desktop App", label: t("landing_fb_desktop_title", "Desktop App") },
                      { id: "Website", label: t("landing_fb_web_title", "Website") },
                      { id: "Mobile PWA", label: t("landing_fb_pwa_title", "Mobile PWA") },
                    ]}
                    disableTint={true}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("category", "Category")}
                  </span>
                  <CustomDropdown
                    flat={true}
                    variant="pill"
                    value={categoryFilter}
                    onChange={(v: string[]) => setCategoryFilter(v[0] || "all")}
                    options={categoryOptions}
                    disableTint={true}
                  />
                </div>
              </div>
            ),
          }
        : undefined;

  return (
    <ElevatedHubLayout
      headerTitle={t("keepers_tab_platform_support", "Platform Support")}
      headerSubtitle={t(
        "keepers_platform_support_v2_subtitle",
        "Manage bug reports, feature requests, general inquiries, and security disclosures across Sanctuary OS."
      )}
      headerIcon={t("icon_bug_report", "bug_report")}
      headerIconColorClass="text-[var(--accent)]"
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("nav_search", "Search...")}
      hideSearch={activeTab === "overview"}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => {
        setActiveTab(id as FiveTabId);
        setStreamFilter("all");
        setPlatformFilter("all");
        setCategoryFilter("all");
      }}
      primaryPopover={primaryPopover}
      actions={
        activeTab === "settings"
          ? [
              {
                id: "add_cat",
                icon: t("icon_add", "add"),
                label: t("support_add_cat", "Add Category"),
                onClick: () => openCatRef.current?.(),
              },
            ]
          : undefined
      }
    >
      {activeTab === "settings" ? (
        <KeeperSupportSettings
          embedded={true}
          supportDomain="platform"
          externalSearch={searchQuery}
          statusFilter={settingsStatusFilter}
          openCatRef={openCatRef}
          onCountsChange={setSettingsCount}
          onSavedCategories={fetchTickets}
        />
      ) : activeTab === "overview" ? (
        <HubOverviewLanding
          needsAttention={overviewAttentionTickets.map(renderTicketCard)}
          needsAttentionSeverity={hasPlatformDanger ? "danger" : "warning"}
          needsAttentionSubtitle={t(
            "keepers_platform_support_attention_sub",
            "Priority supporter tickets and unclaimed core platform bug reports."
          )}
          quickActions={[
            {
              id: "qa_new_bugs_feedback",
              icon: t("icon_bug_report", "bug_report"),
              iconColorClass: "text-[var(--danger)]",
              isAlert: hasPlatformDanger,
              title: t(
                "keepers_qa_new_bugs_feedback",
                "New Bug Reports & Feedback"
              ),
              subtitle: `${newTickets.length} ${t("new", "New")}`,
              onClick: () => {
                setStreamFilter("all");
                setActiveTab("new");
              },
            },
            {
              id: "qa_claimed_queue",
              icon: t("icon_assignment_ind", "assignment_ind"),
              iconColorClass: "text-[var(--warning)]",
              title: t("keepers_qa_claimed_queue", "Claimed Queue"),
              subtitle: `${claimedTickets.length} ${t(
                "ticket_tab_claimed",
                "Claimed"
              )}`,
              onClick: () => setActiveTab("pending"),
            },
            {
              id: "qa_closed_archive",
              icon: t("icon_check_circle", "check_circle"),
              iconColorClass: "text-[var(--success)]",
              title: t("keepers_qa_closed_archive", "Closed Archive"),
              subtitle: `${resolvedTickets.length} ${t("resolved", "Resolved")}`,
              onClick: () => setActiveTab("closed"),
            },
            {
              id: "qa_support_settings",
              icon: t("icon_settings", "settings"),
              iconColorClass: "text-[var(--subtext)]",
              title: t(
                "keepers_qa_support_categories",
                "Support Categories {Settings}"
              ),
              subtitle: `${settingsCount} ${t("all_classes", "All Categories")}`,
              onClick: () => setActiveTab("settings"),
            },
          ]}
        >
          <HubOverviewSection
            title={t("ticket_tab_claimed", "Claimed")}
            subtitle={t(
              "keepers_claimed_platform_sub",
              "Platform bug and feedback dossiers currently under investigation."
            )}
            icon={t("icon_assignment_ind", "assignment_ind")}
            iconColorClass="text-[var(--warning)]"
            onJump={() => setActiveTab("pending")}
            jumpTooltip={t("ticket_tab_claimed", "Claimed")}
            isEmpty={claimedTickets.length === 0}
            emptyIcon={t("icon_done_all", "done_all")}
            emptyTitle={t("no_claimed_tickets", "No Claimed Tickets")}
          >
            {claimedTickets.slice(0, 3).map(renderTicketCard)}
          </HubOverviewSection>

          <HubOverviewSection
            title={t("landing_fb_bug_title", "Core Platform Bug Reports")}
            subtitle={t(
              "keepers_core_bugs_overview_sub",
              "Active defect reports across Desktop, Website, and Mobile builds."
            )}
            icon={t("icon_bug_report", "bug_report")}
            iconColorClass="text-[var(--danger)]"
            onJump={() => {
              setStreamFilter("bugs");
              setActiveTab("new");
            }}
            jumpTooltip={t("keepers_tab_core_bugs", "Core Bugs")}
            isEmpty={activeBugTickets.length === 0}
            emptyIcon={t("icon_support_agent", "support_agent")}
            emptyTitle={t("no_tickets", "No Support Tickets")}
          >
            {activeBugTickets.slice(0, 3).map(renderTicketCard)}
          </HubOverviewSection>

          <HubOverviewSection
            title={t(
              "keepers_tab_platform_feedback",
              "Platform Feedback (Desktop • Website • Mobile PWA)"
            )}
            subtitle={t(
              "keepers_platform_feedback_sub",
              "Feature proposals and UX telemetry submitted by {citizens}."
            )}
            icon={t("icon_rate_review", "rate_review")}
            iconColorClass="text-[var(--accent)]"
            onJump={() => {
              setStreamFilter("feedback");
              setActiveTab("new");
            }}
            jumpTooltip={t("keepers_tab_feedback_short", "Platform Feedback")}
            isEmpty={activeFeedbackTickets.length === 0}
            emptyIcon={t("icon_rate_review", "rate_review")}
            emptyTitle={t("no_tickets", "No Support Tickets")}
          >
            {activeFeedbackTickets.slice(0, 3).map(renderTicketCard)}
          </HubOverviewSection>
          <HubOverviewSection
            title={t(
              "keepers_direct_inquiries_and_security_title",
              "General Inquiries & Security Disclosures"
            )}
            subtitle={t(
              "keepers_direct_inquiries_and_security_sub",
              "Human-reviewed general platform inquiries and responsible security disclosures."
            )}
            icon={t("icon_security", "security")}
            iconColorClass="text-[var(--warning)]"
            onJump={() => {
              setStreamFilter("all");
              setActiveTab("new");
            }}
            jumpTooltip={t(
              "keepers_direct_inquiries_and_security_title",
              "General Inquiries & Security Disclosures"
            )}
            isEmpty={activeContactAndSecurityTickets.length === 0}
            emptyIcon={t("icon_support_agent", "support_agent")}
            emptyTitle={t("no_tickets", "No Support Tickets")}
          >
            {activeContactAndSecurityTickets.slice(0, 3).map(renderTicketCard)}
          </HubOverviewSection>
        </HubOverviewLanding>
      ) : isLoading ? (
        <EmptyState
          icon={t("icon_sync", "sync")}
          title={t("ui_btn_processing", "Processing...")}
        />
      ) : (
        <HubListGrid
          isEmpty={listTickets.length === 0}
          emptyIcon={
            searchQuery
              ? t("icon_search_off", "search_off")
              : t("icon_support_agent", "support_agent")
          }
          emptyTitle={
            searchQuery
              ? t("no_matches", "No matches found")
              : t("no_tickets", "No Support Tickets")
          }
        >
          {listTickets.map(renderTicketCard)}
        </HubListGrid>
      )}

      {renderDossierDrawer()}
    </ElevatedHubLayout>
  );
}
