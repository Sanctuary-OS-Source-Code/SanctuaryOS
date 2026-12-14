import { useState, useEffect, useRef } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from '../store';
import { supabase } from "../supabase";
import TicketDossierSidePanel from '../side-panels/TicketDossierSidePanel';
import { logArchitectAction } from "../lib/audit";
import { CustomDropdown, EmptyState, InlineFilterGroup } from "../shared";
import {
  SupportTicketCard,
  sortTicketsPriorityFirst,
  getTicketSupporterFlags,
} from "../components/universal/SupportTicketCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  HubListGrid,
  formatOverviewTabMeta,
  type HubOverviewQuickAction,
} from "../components/layouts/ElevatedHubLayout";
import SASupportSettings from "./SASupportSettings";
import {
  isTicketOpenStatus,
  isTicketClaimedBy,
  invalidateHubCommandCache,
} from "../utils/hubCommandCache";

interface Ticket {
  id: string;
  author_id: string;
  status: "open" | "resolved" | "rejected" | "escalated";
  category?: string;
  ticket_type?: string;
  title: string;
  description: string;
  created_at: string;
  target_mod_id?: string;
  logs?: string;
  metadata?: any;
  author_username?: string;
  onEditMetadata?: (hash: string) => void;
}

export default function ArchitectSupportTickets({
  userRole = "architect",
  masonProfileId,
  onEditMetadata,
  setStatus,
  initialTab
}: {
  userRole?: string;
  masonProfileId?: string;
  onEditMetadata?: (hash: string) => void;
  setStatus?: any;
  initialTab?: "overview" | "new" | "pending" | "closed" | "settings";
}) {
  const { t } = useLexicon();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<"overview" | "new" | "pending" | "closed" | "settings">(initialTab || "overview");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | "priority">("all");
  const [modNameMap, setModNameMap] = useState<Record<string, string>>({});
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryOptions, setCategoryOptions] = useState<any[]>([]);
  const [settingsCount, setSettingsCount] = useState<number>(0);
  const [settingsTypeFilter, setSettingsTypeFilter] = useState<"all" | "categories" | "log_sources">("all");
  const [settingsStatusFilter, setSettingsStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const openCatRef = useRef<(() => void) | null>(null);
  const openSourceRef = useRef<(() => void) | null>(null);
  const currentUserId = useStore(state => state.session?.user?.id);
  const userRoleScopes = useStore(state => state.userRoleScopes);
  const showSettings = userRole === "oversight" || userRole === "wayfinder";

  useEffect(() => {
    if (initialTab) {
      setActiveFilter(initialTab);
    }
  }, [initialTab]);

  const fetchTickets = async () => {
    setIsLoading(true);
    let query = supabase
      .from('sanctuary_tickets')
      .select('*')
      .order('created_at', { ascending: false });

    if (userRole === "mason" && masonProfileId) {
      query = query.eq('author_id', masonProfileId);
    }

    const { data, error } = await query;
    if (error) {
      console.error("Error fetching tickets:", error);
    }
    if (data && !error) {
      const fetchedTickets = data as Ticket[];
      const authorIds = [...new Set(fetchedTickets.map(t => t.author_id))];
      const { data: profiles } = await supabase.from('profiles').select('id, username').in('id', authorIds);
      const { data: masons } = await supabase.from('masons').select('id, name').in('id', authorIds);
      const profileMap: Record<string, string> = {};
      profiles?.forEach(p => profileMap[p.id] = p.username);
      masons?.forEach(m => { if (!profileMap[m.id]) profileMap[m.id] = m.name; });

      const mergedTickets = fetchedTickets.map(t => ({
        ...t,
        author_username: profileMap[t.author_id] || t.author_id?.substring(0, 8).toUpperCase() || 'SYSTEM'
      }));

      const [{ data: catData }, { count: sourcesCount }] = await Promise.all([
        supabase.from('sanctuary_support_categories').select('*'),
        supabase.from('sanctuary_telemetry_sources').select('*', { count: 'exact', head: true })
      ]);
      setSettingsCount((catData?.length || 0) + (sourcesCount || 0));

      const targetModIds = [...new Set(mergedTickets.map(t => t.target_mod_id || t.metadata?.target_mod_id).filter(Boolean))];
      const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
      const validModIds = targetModIds.filter(isValidUUID);
      const hashes = targetModIds.filter(id => !isValidUUID(id));
      const modAuthorMap: Record<string, string> = {};

      if (hashes.length > 0) {
        const { data: verData } = await supabase.from('mod_versions').select('mod_id, dna_hash').in('dna_hash', hashes);
        if (verData && verData.length > 0) {
          const mIds = [...new Set(verData.map((v: any) => v.mod_id))];
          mIds.forEach(id => {
            if (!validModIds.includes(id)) validModIds.push(id);
          });
          verData.forEach((v: any) => {
            modAuthorMap[`HASH_MAP_${v.dna_hash}`] = v.mod_id;
          });
        }
      }

      const nextModNames: Record<string, string> = {};
      if (validModIds.length > 0) {
        const { data: modsData } = await supabase.from('mods').select('id, name, mason_id, compliance_tier').in('id', validModIds);
        modsData?.forEach(m => {
          modAuthorMap[m.id] = m.mason_id;
          modAuthorMap[`TIER_${m.id}`] = String(Number(m.compliance_tier || 0));
          if (m.name) nextModNames[m.id] = String(m.name);
        });
        hashes.forEach(h => {
          const resolvedId = modAuthorMap[`HASH_MAP_${h}`];
          if (resolvedId && nextModNames[resolvedId]) {
            nextModNames[h] = nextModNames[resolvedId];
          }
        });
      }
      setModNameMap(nextModNames);

      let finalTickets = mergedTickets;
      if (userRole !== "mason") {
        const lookup: any = {
          masonByModId: modAuthorMap,
          tierByModId: Object.fromEntries(
            Object.entries(modAuthorMap)
              .filter(([k]) => k.startsWith("TIER_"))
              .map(([k, v]) => [k.replace(/^TIER_/, ""), Number(v || 0)])
          ),
          modIdByHash: Object.fromEntries(
            Object.entries(modAuthorMap)
              .filter(([k]) => k.startsWith("HASH_MAP_"))
              .map(([k, v]) => [k.replace(/^HASH_MAP_/, ""), v])
          ),
          modNameById: nextModNames,
        };
        const { routeSpokeTicketsForRole } = await import("../utils/hubCommandCache");
        const cleanRole = (userRole === "wayfinder" || userRole === "oversight" ? userRole : "architect") as "architect" | "oversight" | "wayfinder";
        finalTickets = routeSpokeTicketsForRole(
          mergedTickets,
          catData || [],
          lookup,
          cleanRole,
          currentUserId,
          userRoleScopes
        );
      }

      setTickets(sortTicketsPriorityFirst(finalTickets));

      const uniqueCats = [...new Set(finalTickets.map(t => t.ticket_type || t.category || "GENERAL"))];
      const dynamicOptions = [
        { id: "all", label: t("all_types", "All Types") },
        ...uniqueCats.map(c => ({ id: c, label: c.replace(/_/g, ' ') }))
      ];
      setCategoryOptions(dynamicOptions);
    }
    setIsLoading(false);
  };

  useEffect(() => {
    fetchTickets();
  }, [currentUserId, userRole]);

  const handleTakeAction = async (
    actionType: "RESOLVED" | "REJECTED" | "ESCALATED" | "PENDING",
    reason: string,
    escalatedScope?: string | null
  ) => {
    if (!selectedTicket) return;

    const newStatus = actionType.toUpperCase();
    const actorLabel =
      userRole === "oversight"
        ? "Oversight"
        : userRole === "wayfinder"
          ? "Wayfinder"
          : userRole === "architect"
            ? "Architect"
            : "Mason";
    const nextEscalatedTo =
      actionType === "ESCALATED"
        ? userRole === "mason"
          ? "architect"
          : userRole === "architect"
            ? "oversight"
            : "wayfinder"
        : selectedTicket.metadata?.escalated_to_role;

    const newMetadata: Record<string, any> = {
      ...(selectedTicket.metadata || {}),
      ...(actionType === "ESCALATED" && nextEscalatedTo ? { escalated_to_role: nextEscalatedTo } : {}),
      action_log: [
        ...(selectedTicket.metadata?.action_log || []),
        {
          action: actionType,
          reason,
          timestamp: new Date().toISOString(),
          architect: actorLabel,
          ...(actionType === "ESCALATED" && escalatedScope ? { escalated_scope: escalatedScope } : {}),
        }
      ]
    };

    let nextAssignedTo = (selectedTicket as any).assigned_to ?? null;
    if (actionType === "RESOLVED" || actionType === "REJECTED") {
      delete newMetadata.claimed_by;
      delete newMetadata.claimed_role;
      nextAssignedTo = null;
    } else if (actionType === "PENDING" && currentUserId && userRole !== "mason") {
      newMetadata.claimed_by = currentUserId;
      newMetadata.claimed_role = userRole;
      nextAssignedTo = currentUserId;
    } else if (actionType === "ESCALATED" && !newMetadata.claimed_by && currentUserId && userRole !== "mason") {
      newMetadata.claimed_by = currentUserId;
      newMetadata.claimed_role = userRole;
      nextAssignedTo = currentUserId;
    }

    const updatePayload: Record<string, any> = {
      status: newStatus,
      metadata: newMetadata,
      assigned_to: nextAssignedTo,
    };
    if (actionType === "ESCALATED" && escalatedScope !== undefined) {
      updatePayload.escalated_scope = escalatedScope || null;
    }

    const { error } = await supabase
      .from('sanctuary_tickets')
      .update(updatePayload)
      .eq('id', selectedTicket.id);

    if (error) {
      useStore.getState().pushStatus(t("err_save_failed", "Save failed:") + " " + error.message, "error");
      return;
    }

    useStore.getState().pushStatus(t("auto_ticket_status_updated_39", "Ticket status updated."), "success");

    if (userRole === "architect" || userRole === "oversight" || userRole === "wayfinder") {
      logArchitectAction(
        `Support Ticket ${actionType}: ${reason}`,
        'sanctuary_tickets',
        selectedTicket.id,
        reason,
        undefined,
        false,
        {
          status: { from: selectedTicket.status, to: newStatus },
          resolution_action: { to: actionType },
        }
      );
    }
    invalidateHubCommandCache();
    setSelectedTicket(null);
    fetchTickets();
  };

  const handleClaimTicket = async () => {
    if (!selectedTicket || !currentUserId) return;
    const newMetadata = {
      ...(selectedTicket.metadata || {}),
      claimed_by: currentUserId,
      ...(userRole !== "mason" ? { claimed_role: userRole } : {}),
    };
    const { error } = await supabase
      .from('sanctuary_tickets')
      .update({ metadata: newMetadata, assigned_to: currentUserId })
      .eq('id', selectedTicket.id);
    if (!error) {
      invalidateHubCommandCache();
      setSelectedTicket({ ...selectedTicket, assigned_to: currentUserId, metadata: newMetadata } as any);
      fetchTickets();
      useStore.getState().pushStatus(t("ticket_claim", "Claim Ticket") || "Ticket Claimed", "success");
    }
  };

  const handleReleaseTicket = async () => {
    if (!selectedTicket || !currentUserId) return;
    const newMetadata = { ...(selectedTicket.metadata || {}) };
    delete newMetadata.claimed_by;
    delete newMetadata.claimed_role;
    const { error } = await supabase
      .from('sanctuary_tickets')
      .update({ metadata: newMetadata, assigned_to: null })
      .eq('id', selectedTicket.id);
    if (!error) {
      invalidateHubCommandCache();
      setSelectedTicket({ ...selectedTicket, assigned_to: null, metadata: newMetadata } as any);
      fetchTickets();
      useStore.getState().pushStatus(t("ticket_release", "Release Ticket") || "Ticket Released", "success");
    }
  };

  const isClosedTicket = (tk: Ticket) => !isTicketOpenStatus(tk.status);
  const isClaimedTicket = (tk: Ticket) => {
    if (isClosedTicket(tk)) return false;
    if (userRole === "mason") {
      return ["PENDING", "INVESTIGATING"].includes(String(tk.status || "").toUpperCase());
    }
    return Boolean(currentUserId) && isTicketClaimedBy(tk) === String(currentUserId);
  };
  const isUnclaimedOpenTicket = (tk: Ticket) => !isClosedTicket(tk) && !isClaimedTicket(tk);

  const newTickets = tickets.filter(isUnclaimedOpenTicket);
  const claimedTickets = tickets.filter(isClaimedTicket);
  const priorityOpenTickets = tickets.filter(
    (tk) =>
      !isClosedTicket(tk) &&
      (getTicketSupporterFlags(tk).isPriority ||
        String(tk.status || "").toLowerCase() === "escalated")
  );
  const attentionTicketMap = new Map<string, Ticket>();
  priorityOpenTickets.forEach((tk) => attentionTicketMap.set(tk.id, tk));
  newTickets.forEach((tk) => {
    if (!attentionTicketMap.has(tk.id)) attentionTicketMap.set(tk.id, tk);
  });
  const attentionTickets = Array.from(attentionTicketMap.values());

  const newCount = newTickets.length;
  const pendingCount = claimedTickets.length;
  const closedCount = tickets.filter(isClosedTicket).length;
  const overviewMeta = formatOverviewTabMeta({
    issueCount: attentionTickets.length,
    fallbackNumber: tickets.length,
    hasDanger: priorityOpenTickets.length > 0 || newCount > 0,
    t,
  });

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview") || "Overview",
      ...overviewMeta,
    },
    {
      id: "new",
      label: t("new", "New"),
      icon: t("icon_new_releases", "new_releases"),
      number: newCount.toString(),
      colorClass: "text-[var(--danger)]",
    },
    {
      id: "pending",
      label: t("ticket_tab_claimed", "Claimed") || t("pending", "Pending") || "Pending",
      icon: t("icon_pending_actions", "pending_actions"),
      number: pendingCount.toString(),
      colorClass: "text-[var(--warning)]",
    },
    {
      id: "closed",
      label: t("filter_closed", "Closed") || "Closed",
      icon: t("icon_check_circle", "check_circle"),
      number: closedCount.toString(),
      colorClass: "text-[var(--success)]",
    },
    ...(showSettings
      ? [
          {
            id: "settings",
            label: t("settings", "Settings") || "Settings",
            icon: t("icon_settings", "settings"),
            number: settingsCount.toString(),
          },
        ]
      : [])
  ];

  const renderTicketCard = (ticket: Ticket) => {
    const rawModId = String(ticket.target_mod_id || ticket.metadata?.target_mod_id || "").trim();
    const resolvedModName = rawModId ? modNameMap[rawModId] || null : null;
    const replyCount = Array.isArray(ticket.metadata?.replies)
      ? ticket.metadata.replies.length
      : 0;

    return (
      <SupportTicketCard
        key={ticket.id}
        ticket={ticket}
        t={t}
        claimedBySelf={userRole !== "mason" && isClaimedTicket(ticket)}
        resolvedModName={resolvedModName}
        replyCount={replyCount}
        authorLabel={ticket.author_username || null}
        onClick={() => setSelectedTicket(ticket)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("view_ticket", "View Ticket"),
              icon: t("icon_support_agent", "support_agent"),
              onClick: () => setSelectedTicket(ticket),
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () => navigator.clipboard?.writeText(String(ticket.description || ticket.title || "")),
            },
          ];
          openSanctuaryContextMenu(e, menuItems);
        }}
      />
    );
  };

  const renderLanding = () => {
    const quickActions: HubOverviewQuickAction[] = [
      {
        id: "jump_new",
        icon: t("icon_new_releases", "new_releases"),
        title: t("new", "New"),
        subtitle: `${newCount} ${t("support_qa_unclaimed_sub", "Unclaimed open tickets")}`,
        isAlert: newCount > 0,
        iconColorClass: "text-[var(--danger)]",
        onClick: () => {
          setPriorityFilter("all");
          setActiveFilter("new");
        },
      },
      {
        id: "jump_claimed",
        icon:
          userRole === "mason"
            ? t("icon_pending_actions", "pending_actions")
            : t("icon_assignment_ind", "assignment_ind"),
        title:
          userRole === "mason"
            ? t("in_progress", "In Progress")
            : t("ticket_tab_claimed", "Claimed"),
        subtitle: `${pendingCount} ${t("support_qa_claimed_sub", "Active assigned dossiers")}`,
        iconColorClass: "text-[var(--warning)]",
        onClick: () => {
          setPriorityFilter("all");
          setActiveFilter("pending");
        },
      },
      {
        id: "filter_priority",
        icon: t("icon_priority_high", "priority_high"),
        title: t("ticket_filter_queue", "Priority Queue"),
        subtitle: `${priorityOpenTickets.length} ${t("support_qa_priority_sub", "Priority or escalated tickets")}`,
        isAlert: priorityOpenTickets.length > 0,
        iconColorClass: "text-[var(--warning)]",
        onClick: () => {
          setPriorityFilter("priority");
          setActiveFilter(
            newTickets.some((tk) => getTicketSupporterFlags(tk).isPriority)
              ? "new"
              : "pending"
          );
        },
      },
      {
        id: "jump_closed",
        icon: t("icon_check_circle", "check_circle"),
        title: t("filter_closed", "Closed"),
        subtitle: `${closedCount} ${t("support_qa_closed_sub", "Resolved & archived tickets")}`,
        iconColorClass: "text-[var(--success)]",
        onClick: () => {
          setPriorityFilter("all");
          setActiveFilter("closed");
        },
      },
      ...(showSettings
        ? [
            {
              id: "jump_settings",
              icon: t("icon_settings", "settings"),
              title: t("settings", "Settings"),
              subtitle: `${settingsCount} ${t("support_qa_settings_sub", "Categories & telemetry sources")}`,
              iconColorClass: "text-[var(--accent)]",
              onClick: () => setActiveFilter("settings"),
            },
          ]
        : []),
    ];

    return (
      <HubOverviewLanding
        needsAttention={attentionTickets.slice(0, 3).map(renderTicketCard)}
        needsAttentionSubtitle={t(
          "support_overview_attention_sub",
          "Escalated, priority, or unclaimed support tickets awaiting triage"
        )}
        needsAttentionSeverity={
          priorityOpenTickets.length > 0 || newCount > 0 ? "danger" : "warning"
        }
        quickActions={quickActions}
      >
        <HubOverviewSection
          title={
            userRole === "mason"
              ? t("in_progress", "In Progress")
              : t("ticket_tab_claimed", "Claimed")
          }
          subtitle={
            userRole === "mason"
              ? t(
                  "support_overview_in_progress_sub",
                  "Active {Mod} reports currently under investigation"
                )
              : t(
                  "support_overview_claimed_sub",
                  "Tickets assigned to your active triage queue"
                )
          }
          icon={
            userRole === "mason"
              ? t("icon_pending_actions", "pending_actions")
              : t("icon_assignment_ind", "assignment_ind")
          }
          iconColorClass="text-[var(--warning)]"
          onJump={() => {
            setPriorityFilter("all");
            setActiveFilter("pending");
          }}
          jumpTooltip={
            userRole === "mason"
              ? t("in_progress", "In Progress")
              : t("ticket_tab_claimed", "Claimed")
          }
          isEmpty={claimedTickets.length === 0}
          emptyIcon={t("icon_done_all", "done_all")}
          emptyTitle={t("no_claimed_tickets", "No Claimed Tickets")}
        >
          {claimedTickets.slice(0, 3).map(renderTicketCard)}
        </HubOverviewSection>

        <HubOverviewSection
          title={t("recent_new_reports", "Recent New Reports") || "Recent New"}
          subtitle={t(
            "support_overview_new_sub",
            "Incoming unclaimed reports ready for assignment"
          )}
          icon={t("icon_new_releases", "new_releases")}
          iconColorClass="text-[var(--danger)]"
          onJump={() => {
            setPriorityFilter("all");
            setActiveFilter("new");
          }}
          jumpTooltip={t("recent_new_reports", "Recent New Reports")}
          isEmpty={newTickets.length === 0}
          emptyIcon={t("icon_support_agent", "support_agent")}
          emptyTitle={
            userRole === "mason"
              ? t("no_bug_reports", "No bug reports found.")
              : t("no_tickets", "No Support Tickets")
          }
        >
          {newTickets.slice(0, 3).map(renderTicketCard)}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const filteredTickets = tickets.filter(tk => {
    if (priorityFilter === "priority" && !getTicketSupporterFlags(tk).isPriority) {
      return false;
    }
    if (activeCategory !== "all") {
      const tCat = tk.ticket_type || tk.category || "GENERAL";
      if (tCat !== activeCategory) return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!(tk.title?.toLowerCase().includes(q) || tk.description?.toLowerCase().includes(q))) return false;
    }

    if (activeFilter === "new") {
      return isUnclaimedOpenTicket(tk);
    } else if (activeFilter === "pending") {
      return isClaimedTicket(tk);
    } else if (activeFilter === "closed") {
      return isClosedTicket(tk);
    }

    return true;
  });

  return (
    <ElevatedHubLayout
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("nav_search", "Search...") as string}
      hideSearch={activeFilter === 'overview'}
      activeTab={activeFilter}
      onTabChange={(id) => setActiveFilter(id as any)}
      tabs={tabs}
      primaryPopover={
        activeFilter === 'settings'
          ? {
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters") || "Filters",
              content: (
                <div className="flex flex-col w-[300px] p-4 text-left gap-4">
                  <div className="flex flex-col w-full gap-2">
                    <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1 flex items-center gap-2">
                      {t("filter_type", "Type") || "Type"}
                    </div>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={settingsTypeFilter}
                      onChange={(v: string[]) => setSettingsTypeFilter((v[0] as any) || "all")}
                      options={[
                        { id: "all", label: t("all_types", "All Types") },
                        { id: "categories", label: t("active_categories", "Categories") },
                        { id: "log_sources", label: t("active_log_sources", "Log Sources") }
                      ]}
                      disableTint={true}
                    />
                  </div>
                  <div className="flex flex-col w-full gap-2">
                    <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1 flex items-center gap-2">
                      {t("status", "Status") || "Status"}
                    </div>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      value={settingsStatusFilter}
                      onChange={(v: string[]) => setSettingsStatusFilter((v[0] as any) || "all")}
                      options={[
                        { id: "all", label: t("all", "All") },
                        { id: "active", label: t("support_active_only", "Active Only") },
                        { id: "inactive", label: t("support_inactive_only", "Inactive Only") }
                      ]}
                      disableTint={true}
                    />
                  </div>
                </div>
              )
            }
          : activeFilter !== 'overview'
            ? {
                icon: t("icon_tune", "tune"),
                label: t("filters", "Filters") || "Filters",
                content: (
                  <div className="flex flex-col w-[300px] p-4 text-left gap-4">
                    <div className="flex flex-col w-full gap-2">
                      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1 flex items-center gap-2">
                        {t("category", "Category") || "Category"}
                      </div>
                      <CustomDropdown
                        flat={true}
                        variant="pill"
                        value={activeCategory}
                        onChange={(v: string[]) => setActiveCategory(v[0])}
                        options={categoryOptions.length > 0 ? categoryOptions : [{ id: "all", label: t("all_types", "All Types") }]}
                        disableTint={true}
                      />
                    </div>
                    <div className="flex flex-col w-full gap-2">
                      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1 flex items-center gap-2">
                        {t("ticket_filter_queue", "Priority Queue")}
                      </div>
                      <InlineFilterGroup
                        value={priorityFilter}
                        onChange={(v) => setPriorityFilter(v as "all" | "priority")}
                        options={[
                          { id: "all", label: t("filter_all", "All") },
                          { id: "priority", label: t("ticket_filter_priority_only", "Priority Only") },
                        ]}
                      />
                    </div>
                  </div>
                )
              }
            : undefined
      }
      actions={
        activeFilter === 'settings'
          ? [
              ...(settingsTypeFilter !== "log_sources"
                ? [
                    {
                      id: "add_cat",
                      icon: t("icon_add", "add"),
                      label: t("support_add_cat", "Add Category"),
                      onClick: () => openCatRef.current?.()
                    }
                  ]
                : []),
              ...(settingsTypeFilter !== "categories"
                ? [
                    {
                      id: "add_source",
                      icon: t("icon_post_add", "post_add"),
                      label: t("telemetry_add_source", "Add Source"),
                      onClick: () => openSourceRef.current?.()
                    }
                  ]
                : [])
            ]
          : undefined
      }
    >
      {activeFilter === 'settings' ? (
        <SASupportSettings
          embedded={true}
          externalSearch={searchQuery}
          typeFilter={settingsTypeFilter}
          statusFilter={settingsStatusFilter}
          openCatRef={openCatRef}
          openSourceRef={openSourceRef}
          onCountsChange={setSettingsCount}
        />
      ) : isLoading ? (
        <EmptyState
          icon={t("icon_sync", "sync")}
          title={t("loading_tickets", "Loading support tickets...")}
        />
      ) : activeFilter === 'overview' ? (
        renderLanding()
      ) : (
        <HubListGrid
          isEmpty={filteredTickets.length === 0}
          emptyIcon={
            searchQuery
              ? t("icon_search_off", "search_off")
              : userRole === "mason"
                ? t("icon_celebration", "celebration")
                : t("icon_support_agent", "support_agent")
          }
          emptyTitle={
            searchQuery
              ? t("no_matches", "No matches found")
              : userRole === "mason" && activeFilter === "new"
                ? t("no_bug_reports", "No bug reports found.")
                : t("no_tickets", "No Support Tickets")
          }
        >
          {filteredTickets.map(renderTicketCard)}
        </HubListGrid>
      )}

      <TicketDossierSidePanel
        isOpen={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
        ticket={selectedTicket}
        isReadOnly={false}
        canReply={true}
        availableActions={["RESOLVED", "REJECTED", "ESCALATED", "PENDING"]}
        onTakeAction={handleTakeAction}
        onEditMetadata={onEditMetadata}
        onClaim={handleClaimTicket}
        onRelease={handleReleaseTicket}
        currentUserId={currentUserId}
        onReplyAdded={() => {
          fetchTickets();
        }}
      />
    </ElevatedHubLayout>
  );
}
