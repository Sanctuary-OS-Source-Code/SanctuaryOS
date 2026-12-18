import { useCallback, useEffect, useMemo, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  SidePanelPillToggle,
  StatBox,
} from "../shared";
import {
  UniversalGroup,
  UniversalInput,
  UniversalSearch,
  UniversalTextArea,
} from "../components/universal/UniversalLayout";
import {
  fetchSpokeComplianceInfractions,
  recordKeeperSpokeInfraction,
  updateKeeperSpokeInfraction,
  type SpokeComplianceInfraction,
  type SpokeInfractionSeverity,
  type SpokeInfractionType,
} from "../utils/spokeInfractionsClient";
import {
  ComplianceQuickTemplatePicker,
  getKeeperInfractionTemplates,
} from "../hub-components/compliance/complianceTemplates";
import {
  SpokeInfractionCard,
  SpokeInfractionDossierSidePanel,
} from "./SpokeInfractionDossierSidePanel";
import { invalidateHubCommandCache } from "../utils/hubCommandCache";

export interface KeeperSpokeInfractionsSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  /** When provided, scopes the drawer to a single Partner Spoke; otherwise operates network-wide. */
  lockedSpoke?: { id: string; name: string } | null;
  availableSpokes?: Array<{ id: string; name: string }>;
  overdueNoticeCount?: number;
  initialView?: "active" | "resolved" | "record";
  initialSeverity?: SpokeInfractionSeverity;
  initialSeverityFilter?: "all" | SpokeInfractionSeverity;
  prefillRecord?: {
    severity?: SpokeInfractionSeverity;
    title?: string;
    reason?: string;
  } | null;
  onChanged?: () => Promise<void> | void;
  backdropZ?: string;
  panelZ?: string;
}

export function KeeperSpokeInfractionsSidePanel({
  isOpen,
  onClose,
  lockedSpoke = null,
  availableSpokes = [],
  overdueNoticeCount = 0,
  initialView = "active",
  initialSeverity = "warning",
  initialSeverityFilter = "all",
  prefillRecord = null,
  onChanged,
  backdropZ = "z-[100050]",
  panelZ = "z-[100051]",
}: KeeperSpokeInfractionsSidePanelProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const [activeSubView, setActiveSubView] = useState<"active" | "resolved" | "record">(
    initialView
  );
  const [infractions, setInfractions] = useState<SpokeComplianceInfraction[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [drawerSeverityFilter, setDrawerSeverityFilter] = useState<
    "all" | SpokeInfractionSeverity
  >(initialSeverityFilter);
  const [selectedInfraction, setSelectedInfraction] =
    useState<SpokeComplianceInfraction | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  // Record New Infraction form state
  const [targetSpokeId, setTargetSpokeId] = useState<string>(
    lockedSpoke?.id || availableSpokes[0]?.id || ""
  );
  const [infractionType, setInfractionType] =
    useState<SpokeInfractionType>("compliance_covenant");
  const [severity, setSeverity] =
    useState<SpokeInfractionSeverity>(initialSeverity);
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [pushAlert, setPushAlert] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadInfractions = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    try {
      const res = await fetchSpokeComplianceInfractions({
        isKeepersHub: true,
        spokeId: lockedSpoke?.id ? String(lockedSpoke.id) : undefined,
      });
      setInfractions(res.infractions);
      setSelectedInfraction((prev) =>
        prev ? res.infractions.find((x) => x.id === prev.id) || null : null
      );
    } catch {
      setInfractions([]);
    } finally {
      setLoading(false);
    }
  }, [isOpen, lockedSpoke?.id]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveSubView(initialView);
    setSeverity(prefillRecord?.severity || initialSeverity);
    if (prefillRecord?.title !== undefined) {
      setTitle(prefillRecord.title);
    }
    if (prefillRecord?.reason !== undefined) {
      setReason(prefillRecord.reason);
    }
    setDrawerSeverityFilter(initialSeverityFilter);
    setTargetSpokeId(lockedSpoke?.id || availableSpokes[0]?.id || "");
    loadInfractions();
  }, [
    isOpen,
    initialView,
    initialSeverity,
    initialSeverityFilter,
    prefillRecord,
    lockedSpoke?.id,
    loadInfractions,
  ]);

  const activeList = useMemo(
    () => infractions.filter((inf) => inf.status !== "resolved"),
    [infractions]
  );
  const resolvedList = useMemo(
    () => infractions.filter((inf) => inf.status === "resolved"),
    [infractions]
  );
  const recordedStrikesCount = useMemo(
    () =>
      infractions.filter(
        (inf) => inf.severity === "strike" || inf.severity === "critical"
      ).length,
    [infractions]
  );

  const visibleList = useMemo(() => {
    const src = activeSubView === "resolved" ? resolvedList : activeList;
    const q = searchQuery.trim().toLowerCase();
    return src.filter((inf) => {
      if (drawerSeverityFilter !== "all" && inf.severity !== drawerSeverityFilter) {
        return false;
      }
      if (!q) return true;
      return [inf.title, inf.reason, inf.spoke_name, inf.infraction_type, inf.severity]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [activeList, activeSubView, drawerSeverityFilter, resolvedList, searchQuery]);

  const combinedTemplates = useMemo(
    () => [
      ...getKeeperInfractionTemplates(t, true),
      ...getKeeperInfractionTemplates(t, false),
    ],
    [t]
  );

  const handleCreateInfraction = async () => {
    const resolvedSpokeId = lockedSpoke?.id || targetSpokeId;
    if (!resolvedSpokeId || submitting) return;
    if (title.trim().length < 3 || reason.trim().length < 5) return;

    setSubmitting(true);
    try {
      await recordKeeperSpokeInfraction({
        spoke_id: String(resolvedSpokeId),
        infraction_type: infractionType,
        severity,
        title: title.trim(),
        reason: reason.trim(),
        push_wayfinder_alert: pushAlert,
      });
      invalidateHubCommandCache("keeper");
      invalidateHubCommandCache("wayfinder");
      pushStatus(
        pushAlert
          ? t(
              "spoke_infraction_and_alert_recorded_toast",
              "Compliance infraction recorded and Wayfinder alert dispatched."
            )
          : t(
              "spoke_infraction_recorded_toast",
              "Partner Spoke compliance infraction recorded."
            ),
        "success"
      );
      setTitle("");
      setReason("");
      setActiveSubView("active");
      await loadInfractions();
      await onChanged?.();
    } catch (err: any) {
      pushStatus(err?.message || String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeeperResolve = async (
    inf: SpokeComplianceInfraction,
    notes: string,
    nextStatus: "resolved" | "open"
  ) => {
    setResolvingId(inf.id);
    try {
      await updateKeeperSpokeInfraction({
        infraction_id: inf.id,
        status: nextStatus,
        resolution_notes:
          notes ||
          (nextStatus === "resolved"
            ? t(
                "infraction_resolved_from_spoke_gov",
                "Resolved by Keepers Core Compliance Oversight."
              )
            : undefined),
      });
      invalidateHubCommandCache("keeper");
      invalidateHubCommandCache("wayfinder");
      pushStatus(
        nextStatus === "resolved"
          ? t("spoke_infraction_resolved_toast", "Compliance infraction marked resolved.")
          : t("spoke_infraction_reopened_toast", "Compliance infraction reopened."),
        "success"
      );
      await loadInfractions();
      await onChanged?.();
    } catch (err: any) {
      pushStatus(err?.message || String(err), "error");
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        title={t(
          "spoke_infractions_panel_title",
          "Spoke Infractions & Warnings"
        )}
        subtitle={
          lockedSpoke?.name ||
          t("keepers_all_partner_spokes_sub", "All Partner Spokes • Keepers Core")
        }
        icon={t("icon_gpp_bad", "gpp_bad")}
        iconColorClass={
          activeList.length > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"
        }
        widthClass="w-[92vw] md:w-[820px]"
        backdropZ={backdropZ}
        panelZ={panelZ}
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_refresh", "refresh")}
              tooltip={t("refresh", "Refresh")}
              onClick={loadInfractions}
            />
            <PanelHeaderButton
              icon={t("icon_add", "add")}
              variant="accent"
              tooltip={t("record_infraction_btn", "Record Infraction")}
              onClick={() => setActiveSubView("record")}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 pb-8">
          <SidePanelHeroCard
            icon={
              activeList.length > 0
                ? t("icon_gpp_bad", "gpp_bad")
                : t("icon_verified_user", "verified_user")
            }
            overline={
              lockedSpoke?.name ||
              t("keepers_tab_partner_spokes", "Partner Spokes")
            }
            title={t(
              "spoke_infractions_panel_title",
              "Spoke Infractions & Warnings"
            )}
            description={t(
              "spoke_infractions_panel_desc",
              "Track 48-hour statutory SLA warnings, Hour-36 TAKE IT DOWN auto-purge events, and Partner Covenant strikes."
            )}
            badge={
              activeList.length > 0
                ? `${activeList.length} ${t("ticket_status_open", "Open")}`
                : t("dmca_chip_sla_clear", "SLA Clear")
            }
            badgeIcon={
              activeList.length > 0
                ? t("icon_warning", "warning")
                : t("icon_check_circle", "check_circle")
            }
            variant={activeList.length > 0 ? "danger" : "success"}
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
              <StatBox
                label={t("spoke_open_infractions_chip", "Open Infractions")}
                value={String(activeList.length)}
                icon={t("icon_error", "error")}
                iconColorClass={
                  activeList.length > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--success)]"
                }
              />
              <StatBox
                label={t("spoke_total_strikes_stat", "Recorded Strikes")}
                value={String(recordedStrikesCount)}
                icon={t("icon_gpp_bad", "gpp_bad")}
                iconColorClass="text-[var(--warning)]"
              />
              <StatBox
                label={t("dmca_sla_overdue_short", "Overdue Notices")}
                value={String(overdueNoticeCount)}
                icon={t("icon_schedule", "schedule")}
                iconColorClass={
                  overdueNoticeCount > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--accent)]"
                }
              />
            </div>
          </SidePanelHeroCard>

          <SidePanelFilterBar className="grid-cols-1 sm:grid-cols-3 gap-2.5">
            <DashboardStatTile
              variant="filter"
              icon={t("icon_warning", "warning")}
              label={t("status_active", "Active")}
              value={activeList.length}
              colorClass={
                activeList.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--success)]"
              }
              isActive={activeSubView === "active"}
              onClick={() => setActiveSubView("active")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_task_alt", "task_alt")}
              label={t("status_resolved", "Resolved")}
              value={resolvedList.length}
              colorClass="text-[var(--success)]"
              isActive={activeSubView === "resolved"}
              onClick={() => setActiveSubView("resolved")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_add_circle", "add_circle")}
              label={t("record_infraction_btn", "Record Infraction")}
              value="+"
              colorClass="text-[var(--accent)]"
              isActive={activeSubView === "record"}
              onClick={() => setActiveSubView("record")}
            />
          </SidePanelFilterBar>

          {activeSubView === "record" ? (
            <UniversalGroup
              title={t("record_infraction_btn", "Record Infraction")}
              icon={t("icon_gavel", "gavel")}
            >
              {!lockedSpoke && (
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                    {`${t("keepers_tab_partner_spokes", "Partner Spoke")} *`}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={targetSpokeId}
                    onChange={(vals: string[]) => setTargetSpokeId(vals[0] || "")}
                    options={availableSpokes.map((sp) => ({
                      id: sp.id,
                      label: sp.name,
                    }))}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                    {t("infraction_type_label", "Violation Category")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    searchable={false}
                    value={infractionType}
                    onChange={(vals: string[]) =>
                      setInfractionType(
                        (vals[0] || "compliance_covenant") as SpokeInfractionType
                      )
                    }
                    options={[
                      {
                        id: "dmca_sla_overdue",
                        label: t("infraction_type_dmca_sla", "48h DMCA SLA Overdue"),
                      },
                      {
                        id: "take_it_down_36h_auto_purge",
                        label: t(
                          "infraction_type_tid_36h",
                          "Hour-36 TAKE IT DOWN Auto-Purge"
                        ),
                      },
                      {
                        id: "dmca_counter_overdue",
                        label: t(
                          "infraction_type_dmca_counter",
                          "Counter-Notice Window Overdue"
                        ),
                      },
                      {
                        id: "malware_sla",
                        label: t(
                          "infraction_type_malware_sla",
                          "Malware Triage SLA Violation"
                        ),
                      },
                      {
                        id: "compliance_covenant",
                        label: t(
                          "infraction_type_covenant",
                          "Partner Covenant Violation"
                        ),
                      },
                      {
                        id: "other",
                        label: t("infraction_type_other", "Compliance Infraction"),
                      },
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                    {t("infraction_severity_label", "Infraction Severity")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    searchable={false}
                    value={severity}
                    onChange={(vals: string[]) =>
                      setSeverity((vals[0] || "warning") as SpokeInfractionSeverity)
                    }
                    options={[
                      {
                        id: "warning",
                        label: t("infraction_sev_warning", "Warning"),
                      },
                      {
                        id: "strike",
                        label: t("infraction_sev_strike", "Strike"),
                      },
                      {
                        id: "critical",
                        label: t("infraction_sev_critical", "Critical Strike"),
                      },
                    ]}
                  />
                </div>
              </div>

              <UniversalInput
                label={`${t("infraction_title_label", "Infraction Title")} *`}
                value={title}
                onChange={setTitle}
                placeholder={t(
                  "infraction_title_ph",
                  "e.g. Overdue 48h Statutory DMCA Triage SLA"
                )}
              />

              <ComplianceQuickTemplatePicker
                templates={combinedTemplates}
                currentValue={reason}
                onSelect={(body) => {
                  setReason(body);
                  if (!title.trim()) {
                    const matched = combinedTemplates.find((tp) => tp.body === body);
                    if (matched) setTitle(matched.label);
                  }
                }}
                label={t(
                  "keeper_infraction_templates_label",
                  "Escalation & Infraction Templates"
                )}
              />

              <UniversalTextArea
                label={`${t("reason", "Reason")} *`}
                value={reason}
                onChange={setReason}
                rows={4}
                placeholder={t(
                  "infraction_reason_ph",
                  "Document the specific SLA or Partner Covenant violation and required remediation..."
                )}
              />

              <SidePanelPillToggle
                checked={pushAlert}
                onChange={setPushAlert}
                label={t(
                  "infraction_push_wayfinder_alert_toggle",
                  "Push Urgent Alert to Spoke Wayfinders"
                )}
                icon={t("icon_campaign", "campaign")}
                variant="warning"
              />

              <ActionButton
                variant="danger"
                icon={submitting ? t("icon_sync", "sync") : t("icon_gavel", "gavel")}
                disabled={
                  submitting ||
                  !(lockedSpoke?.id || targetSpokeId) ||
                  title.trim().length < 3 ||
                  reason.trim().length < 5
                }
                className="w-full justify-center !py-2.5"
                onClick={handleCreateInfraction}
                label={
                  submitting
                    ? t("loading", "Loading...")
                    : pushAlert
                      ? t(
                          "submit_infraction_and_alert_btn",
                          "Record Infraction & Push Wayfinder Alert"
                        )
                      : t("record_infraction_btn", "Record Infraction")
                }
              />
            </UniversalGroup>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-2.5 items-center">
                <UniversalSearch
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder={t("nav_search", "Search...")}
                />
                <CustomDropdown
                  disableTint={true}
                  value={drawerSeverityFilter}
                  onChange={(vals: string[]) =>
                    setDrawerSeverityFilter(
                      (vals[0] as "all" | SpokeInfractionSeverity) || "all"
                    )
                  }
                  options={[
                    { id: "all", label: t("all", "All") },
                    {
                      id: "warning",
                      label: t("infraction_severity_warning", "Warning"),
                    },
                    {
                      id: "strike",
                      label: t("infraction_severity_strike", "Strike"),
                    },
                    {
                      id: "critical",
                      label: t("infraction_severity_critical", "Critical"),
                    },
                  ]}
                />
              </div>

              {loading ? (
                <EmptyState
                  icon={t("icon_sync", "sync")}
                  title={t("loading", "Loading...")}
                />
              ) : visibleList.length === 0 ? (
                <EmptyState
                  icon={t("icon_verified_user", "verified_user")}
                  title={t(
                    "spoke_zero_infractions_desc",
                    "Zero compliance infractions or SLA violations in this view."
                  )}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {visibleList.map((inf) => (
                    <SpokeInfractionCard
                      key={inf.id}
                      infraction={inf}
                      compact={true}
                      showSpokeBadge={!lockedSpoke}
                      onSelect={setSelectedInfraction}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </SidePanel>

      <SpokeInfractionDossierSidePanel
        infraction={selectedInfraction}
        isOpen={Boolean(selectedInfraction)}
        onClose={() => setSelectedInfraction(null)}
        isKeepersView={true}
        onKeeperResolve={handleKeeperResolve}
        resolvingId={resolvingId}
        backdropZ="z-[100070]"
        panelZ="z-[100071]"
      />
    </>
  );
}
