import React, { useState, useEffect } from "react";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  ActionButton,
  ActionPill,
  InlineFilterGroup,
  PanelHeaderGroup,
  PanelHeaderButton,
  DashboardStatTile,
  SidePanelFilterBar,
} from "../shared";
import CitizenTickets from "../views/CitizenTickets";
import TicketDossierSidePanel from "./TicketDossierSidePanel";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  getActiveGameClient,
  supabase,
  supabaseAuth,
  findWorkspaceByIdentifier,
  isStandaloneOrExternalActive,
} from "../supabase";
import { isDesktop } from "../utils/envUtils";
import { isRootDomain } from "../utils/routingUtils";

interface CitizenTicketsSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
  initialTicketId?: string;
  initialScope?: "spoke" | "core";
  hideRegistryLink?: boolean;
}

export default function CitizenTicketsSidePanel({
  isOpen,
  onClose,
  userId,
  initialTicketId,
  initialScope,
  hideRegistryLink = false,
}: CitizenTicketsSidePanelProps) {
  const { t } = useLexicon();
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const availableWorkspaces = useStore((state) => state.workspaces);

  const isWebHub = !isDesktop() && isRootDomain();
  const hasLoadedSpoke = Boolean(
    activeWorkspaceId &&
      activeWorkspaceId !== "default_workspace" &&
      activeWorkspaceId !== "web" &&
      !isWebHub &&
      getActiveGameClient()
  );
  const [activeScope, setActiveScope] = useState<"spoke" | "core">(() =>
    hasLoadedSpoke ? "spoke" : "core"
  );
  const [spokeTicketCount, setSpokeTicketCount] = useState<number>(0);
  const [coreTicketCount, setCoreTicketCount] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "pending" | "closed">("all");

  useEffect(() => {
    if (!isOpen || !initialScope) return;
    if (initialScope === "core" && !isStandaloneOrExternalActive()) {
      setActiveScope("core");
    } else if (initialScope === "spoke" && hasLoadedSpoke) {
      setActiveScope("spoke");
    }
  }, [isOpen, initialScope, hasLoadedSpoke]);

  useEffect(() => {
    if (!hasLoadedSpoke && activeScope === "spoke") {
      setActiveScope("core");
    }
  }, [hasLoadedSpoke, activeScope]);

  useEffect(() => {
    if (!isOpen || !userId) {
      setSpokeTicketCount(0);
      setCoreTicketCount(0);
      return;
    }

    let isMounted = true;
    const syncScopeCounts = async () => {
      if (!isExternalAirgap) {
        try {
          const coreRes = await supabaseAuth
            .from("keeper_tickets")
            .select("id", { count: "exact", head: true })
            .eq("author_id", userId);
          if (isMounted && typeof coreRes.count === "number") {
            setCoreTicketCount(coreRes.count);
          }
        } catch {
          // Ignore transient network errors
        }
      } else if (isMounted) {
        setCoreTicketCount(0);
      }

      if (hasLoadedSpoke) {
        try {
          const spokeRes = await supabase
            .from("sanctuary_tickets")
            .select("id", { count: "exact", head: true })
            .eq("author_id", userId);
          if (isMounted && typeof spokeRes.count === "number") {
            setSpokeTicketCount(spokeRes.count);
          }
        } catch {
          // Ignore transient network errors
        }
      } else if (isMounted) {
        setSpokeTicketCount(0);
      }
    };

    syncScopeCounts();
    window.addEventListener("sanctuary-tickets-updated", syncScopeCounts);
    return () => {
      isMounted = false;
      window.removeEventListener("sanctuary-tickets-updated", syncScopeCounts);
    };
  }, [isOpen, userId, hasLoadedSpoke, activeWorkspaceId]);

  const isExternalAirgap = isStandaloneOrExternalActive();
  const resolvedScope: "spoke" | "core" = hasLoadedSpoke ? (isExternalAirgap ? "spoke" : activeScope) : "core";
  const activeScopeCount =
    resolvedScope === "spoke" && hasLoadedSpoke ? spokeTicketCount : coreTicketCount;
  const activeWorkspaceObj = Array.isArray(availableWorkspaces)
    ? findWorkspaceByIdentifier(availableWorkspaces, activeWorkspaceId) || null
    : null;
  const activeSpokeName =
    activeGameSchema?.display_name ||
    activeGameSchema?.name ||
    activeWorkspaceObj?.name ||
    activeWorkspaceId ||
    t("tab_workspace", "Workspace");

  React.useEffect(() => {
    if (isOpen && initialTicketId) {
      setSelectedTicket({ id: initialTicketId });
    }
  }, [isOpen, initialTicketId]);

  const handleOpenNewTicket = () => {
    document.dispatchEvent(
      new CustomEvent("open-support-modal", {
        detail: { stream: resolvedScope === "core" ? "os_bug" : "community" },
      })
    );
  };

  const handleOpenFullTicketRegistry = () => {
    onClose();
    localStorage.setItem("sanctuary_settings_tab", "TICKETS");
    useStore.getState().setView("settings");
    setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("navigateSettings", {
          detail: { tab: "TICKETS" },
        })
      );
    }, 50);
  };

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        title={t("sidebar_support", "Support Desk")}
        subtitle={t("support_desk_sub", "Manage your support tickets and requests")}
        icon={t("icon_support_agent", "support_agent")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[92vw] md:w-[840px]"
        headerActions={
          <PanelHeaderGroup>
            {!hideRegistryLink && (
              <PanelHeaderButton
                icon={t("icon_open_in_new", "open_in_new")}
                tooltip={t("support_tickets", "Support Tickets")}
                onClick={handleOpenFullTicketRegistry}
              />
            )}
            <PanelHeaderButton
              icon={t("icon_add_circle", "add_circle")}
              tooltip={t("ticket_new", "New Support Ticket")}
              variant="accent"
              onClick={handleOpenNewTicket}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_support_agent", "support_agent")}
            overline={hasLoadedSpoke ? activeSpokeName : t("keepers_title", "Keepers Core")}
            title={t("support_tickets", "Support Tickets")}
            description={t(
              "support_desk_desc",
              "Review active support threads, inspect attached telemetry logs, or open a new support request."
            )}
            badge={`${activeScopeCount} ${t("support_tickets", "Support Tickets")}`}
            badgeIcon={t("icon_confirmation_number", "confirmation_number")}
            variant="accent"
          >
            <div className="flex flex-wrap items-center justify-end gap-2 w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_add_circle", "add_circle")}
                label={t("support_title", "Submit A Ticket")}
                onClick={handleOpenNewTicket}
              />
            </div>
          </SidePanelHeroCard>

          {hasLoadedSpoke && !isExternalAirgap && (
            <SidePanelFilterBar className="sm:grid-cols-2 gap-3">
              <DashboardStatTile
                variant="filter"
                icon={t("icon_confirmation_number", "confirmation_number")}
                label={activeSpokeName}
                value={spokeTicketCount}
                isActive={resolvedScope === "spoke"}
                onClick={() => setActiveScope("spoke")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_receipt_long", "receipt_long")}
                label={t("keepers_title", "Keepers Core")}
                value={coreTicketCount}
                isActive={resolvedScope === "core"}
                onClick={() => setActiveScope("core")}
              />
            </SidePanelFilterBar>
          )}

          <ActionPill
            className="w-full !max-w-none shrink-0"
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={t("ph_search_tickets", "Search Tickets...")}
            primaryPopover={{
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters"),
              content: (
                <div className="flex flex-col gap-4 w-[280px] p-2">
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-2">
                      {t("ticket_status", "Ticket Status")}
                    </span>
                    <InlineFilterGroup
                      value={statusFilter}
                      onChange={(v) => setStatusFilter(v as "all" | "open" | "pending" | "closed")}
                      options={[
                        { id: "all", label: t("filter_all", "All") },
                        { id: "open", label: t("ticket_status_open", "Open") },
                        { id: "pending", label: t("ticket_status_in_progress", "In Progress") },
                        { id: "closed", label: t("filter_closed", "Closed") },
                      ]}
                    />
                  </div>
                </div>
              ),
            }}
          />

          {resolvedScope === "spoke" && hasLoadedSpoke ? (
            <UniversalGroup
              title={activeSpokeName}
              count={spokeTicketCount}
              icon={t("icon_confirmation_number", "confirmation_number")}
            >
              <CitizenTickets
                key={`spoke-${activeWorkspaceId}`}
                userId={userId}
                tableName="sanctuary_tickets"
                onCountChange={setSpokeTicketCount}
                onSelectTicket={(tk) =>
                  setSelectedTicket({ ...tk, table_name: "sanctuary_tickets" })
                }
                onOpenNewTicket={handleOpenNewTicket}
                embedded={true}
                isSidePanel={true}
                hideActionPill={true}
                externalSearch={searchQuery}
                externalFilter={statusFilter}
              />
            </UniversalGroup>
          ) : (
            <UniversalGroup
              title={t(
                "landing_feedback_my_tickets_btn",
                "My Platform Tickets & Feedback"
              )}
              count={coreTicketCount}
              icon={t("icon_receipt_long", "receipt_long")}
            >
              <CitizenTickets
                key="core-keeper-tickets"
                userId={userId}
                tableName="keeper_tickets"
                onCountChange={setCoreTicketCount}
                onSelectTicket={(tk) =>
                  setSelectedTicket({ ...tk, table_name: "keeper_tickets" })
                }
                onOpenNewTicket={handleOpenNewTicket}
                embedded={true}
                isSidePanel={true}
                hideActionPill={true}
                externalSearch={searchQuery}
                externalFilter={statusFilter}
              />
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      <TicketDossierSidePanel
        isOpen={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
        ticket={selectedTicket}
        tableName={selectedTicket?.table_name || "sanctuary_tickets"}
        isReadOnly={false}
        canReply={true}
        availableActions={[]}
        onReplyAdded={(newMetadata) => {
          setSelectedTicket({ ...selectedTicket, metadata: newMetadata });
          window.dispatchEvent(new CustomEvent("sanctuary-tickets-updated"));
        }}
      />
    </>
  );
}
