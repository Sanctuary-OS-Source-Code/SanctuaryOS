import React, { useMemo, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  CustomDropdown,
  EmptyState,
  SidePanel,
} from "../shared";
import {
  SidePanelHeroCard,
  SidePanelPillToggle,
  UniversalGroup,
  UniversalInput,
} from "../components/universal/UniversalLayout";
import { HubOverviewSection } from "../components/layouts/ElevatedHubLayout";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { MasonApplicationCard } from "../side-panels/MasonApplicationReviewSidePanel";
import { SpokeStaffApplicationCard } from "../side-panels/SpokeStaffApplicationSidePanels";
import type { MasonVerificationApplication } from "../utils/masonVerificationClient";
import {
  updateSpokeStaffRecruitingFlags,
  type SpokeStaffApplication,
} from "../utils/spokeStaffApplicationsClient";

export type IdentityBucketId =
  | "citizens_active"
  | "citizens_banned"
  | "masons_apps"
  | "masons_verified"
  | "masons_unlinked"
  | "masons_banned"
  | "architects_apps"
  | "architects_current"
  | "oversight_apps"
  | "oversight_current"
  | "wayfinders_current";

export function normalizeSpokeIdentityTab(
  rawTab: string | null | undefined,
  isWayfinder: boolean
): string {
  const clean = String(rawTab || "overview").trim().toLowerCase();
  if (!clean || clean === "all" || clean === "overview") return "overview";
  if (clean === "citizen" || clean === "citizens") return "citizens";
  if (
    clean === "mason" ||
    clean === "masons" ||
    clean === "verified_masons" ||
    clean === "unlinked_masons" ||
    clean === "mason_apps" ||
    clean === "linker"
  ) {
    return "masons";
  }
  if (
    clean === "architect" ||
    clean === "architects" ||
    clean === "senior_architect" ||
    clean === "core_dev"
  ) {
    return "architects";
  }
  if (clean === "oversight") {
    return isWayfinder ? "oversight" : "overview";
  }
  if (clean === "wayfinder" || clean === "wayfinders" || clean === "admin") {
    return isWayfinder ? "wayfinders" : "overview";
  }
  return "overview";
}

function sortNewestFirst<T extends { created_at?: string; updated_at?: string }>(
  rows: T[]
): T[] {
  return [...rows].sort((a, b) => {
    const tA = Date.parse(String(a.updated_at || a.created_at || "")) || 0;
    const tB = Date.parse(String(b.updated_at || b.created_at || "")) || 0;
    return tB - tA;
  });
}

function sortAppsPendingThenNewest<
  T extends { status?: string; created_at?: string; updated_at?: string }
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const aPend = a.status === "pending" ? 1 : 0;
    const bPend = b.status === "pending" ? 1 : 0;
    if (aPend !== bPend) return bPend - aPend;
    const tA = Date.parse(String(a.updated_at || a.created_at || "")) || 0;
    const tB = Date.parse(String(b.updated_at || b.created_at || "")) || 0;
    return tB - tA;
  });
}

export function partitionSpokeIdentities(params: {
  rawProfiles: any[];
  masons: any[];
  masonApps: MasonVerificationApplication[];
  staffApps: SpokeStaffApplication[];
}) {
  const { rawProfiles, masons, masonApps, staffApps } = params;

  const profileById = new Map<string, any>();
  for (const p of rawProfiles) {
    if (p?.id) profileById.set(String(p.id), p);
  }

  const masonByProfileId = new Map<string, any>();
  for (const m of masons) {
    if (m?.profile_id) masonByProfileId.set(String(m.profile_id), m);
  }

  const pureActiveCitizens = sortNewestFirst(
    rawProfiles.filter((p) => {
      const r = String(p?.role || "citizen").toLowerCase();
      const isRestricted = Boolean(p?.is_banned || p?.is_comm_banned);
      const linkedMason = masonByProfileId.get(String(p?.id));
      return !isRestricted && (!r || r === "citizen") && !linkedMason?.is_verified;
    })
  );

  const bannedProfiles = sortNewestFirst(
    rawProfiles.filter((p) => {
      const isRestricted = Boolean(p?.is_banned || p?.is_comm_banned);
      const linkedMason = masonByProfileId.get(String(p?.id));
      return isRestricted && !linkedMason;
    })
  );

  const bannedMasons = sortNewestFirst(
    masons.filter((m) => {
      const prof = m?.profile_id ? profileById.get(String(m.profile_id)) : null;
      return Boolean(prof?.is_banned || prof?.is_comm_banned);
    })
  );

  const activeVerifiedMasons = sortNewestFirst(
    masons.filter((m) => {
      const prof = m?.profile_id ? profileById.get(String(m.profile_id)) : null;
      const isRestricted = Boolean(prof?.is_banned || prof?.is_comm_banned);
      return Boolean(m?.is_verified && m?.profile_id) && !isRestricted;
    })
  );

  const activeUnlinkedMasons = sortNewestFirst(
    masons.filter((m) => {
      const prof = m?.profile_id ? profileById.get(String(m.profile_id)) : null;
      const isRestricted = Boolean(prof?.is_banned || prof?.is_comm_banned);
      return (!m?.is_verified || !m?.profile_id) && !isRestricted;
    })
  );

  const currentArchitects = sortNewestFirst(
    rawProfiles.filter((p) => {
      const r = String(p?.role || "").toLowerCase();
      return (
        !p?.is_banned &&
        !p?.is_comm_banned &&
        ["architect", "senior_architect", "core_dev"].includes(r)
      );
    })
  );

  const currentOversight = sortNewestFirst(
    rawProfiles.filter((p) => {
      const r = String(p?.role || "").toLowerCase();
      return !p?.is_banned && !p?.is_comm_banned && r === "oversight";
    })
  );

  const currentWayfinders = sortNewestFirst(
    rawProfiles.filter((p) => {
      const r = String(p?.role || "").toLowerCase();
      return !p?.is_banned && !p?.is_comm_banned && (r === "wayfinder" || r === "admin");
    })
  );

  const sortedMasonApps = sortAppsPendingThenNewest(
    masonApps.filter((a) => a.status !== "withdrawn")
  );
  const pendingMasonApps = sortedMasonApps.filter((a) => a.status === "pending");

  const architectApps = sortAppsPendingThenNewest(
    staffApps.filter((a) => a.target_role === "architect" && a.status !== "withdrawn")
  );
  const pendingArchitectApps = architectApps.filter((a) => a.status === "pending");

  const oversightApps = sortAppsPendingThenNewest(
    staffApps.filter((a) => a.target_role === "oversight" && a.status !== "withdrawn")
  );
  const pendingOversightApps = oversightApps.filter((a) => a.status === "pending");

  return {
    pureActiveCitizens,
    bannedProfiles,
    sortedMasonApps,
    pendingMasonApps,
    activeVerifiedMasons,
    activeUnlinkedMasons,
    bannedMasons,
    architectApps,
    pendingArchitectApps,
    currentArchitects,
    oversightApps,
    pendingOversightApps,
    currentOversight,
    currentWayfinders,
  };
}

interface SpokeIdentityTierBodyProps {
  activeTab: string;
  search: string;
  isWayfinder: boolean;
  rawProfiles: any[];
  masons: any[];
  masonApps: MasonVerificationApplication[];
  staffApps: SpokeStaffApplication[];
  acceptingArchitectApps: boolean;
  acceptingOversightApps: boolean;
  onRecruitingUpdated: (flags: {
    accepting_architect_applications: boolean;
    accepting_oversight_applications: boolean;
  }) => void;
  renderIdentityCard: (profile: any) => React.ReactNode;
  renderMasonCard: (mason: any) => React.ReactNode;
  onOpenProfile: (profile: any) => void;
  onOpenCreateMason: () => void;
  onSelectMasonApp: (app: MasonVerificationApplication) => void;
  onSelectStaffApp: (app: SpokeStaffApplication) => void;
}

export function SpokeIdentityTierBody({
  activeTab,
  search,
  isWayfinder,
  rawProfiles,
  masons,
  masonApps,
  staffApps,
  acceptingArchitectApps,
  acceptingOversightApps,
  onRecruitingUpdated,
  renderIdentityCard,
  renderMasonCard,
  onOpenProfile,
  onOpenCreateMason,
  onSelectMasonApp,
  onSelectStaffApp,
}: SpokeIdentityTierBodyProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const [openBucket, setOpenBucket] = useState<IdentityBucketId | null>(null);
  const [drawerSearch, setDrawerSearch] = useState("");
  const [togglingRecruiting, setTogglingRecruiting] = useState(false);

  const buckets = useMemo(
    () =>
      partitionSpokeIdentities({
        rawProfiles,
        masons,
        masonApps,
        staffApps,
      }),
    [rawProfiles, masons, masonApps, staffApps]
  );

  const q = search.trim().toLowerCase();
  const filterProf = (rows: any[]) =>
    !q
      ? rows
      : rows.filter(
          (p) =>
            p?.username?.toLowerCase().includes(q) ||
            p?.id?.toLowerCase().includes(q)
        );
  const filterMason = (rows: any[]) =>
    !q ? rows : rows.filter((m) => m?.name?.toLowerCase().includes(q));
  const filterMasonApp = (rows: MasonVerificationApplication[]) =>
    !q
      ? rows
      : rows.filter(
          (a) =>
            a.requested_mason_name?.toLowerCase().includes(q) ||
            a.applicant_username?.toLowerCase().includes(q) ||
            a.challenge_token?.toLowerCase().includes(q)
        );
  const filterStaffApp = (rows: SpokeStaffApplication[]) =>
    !q
      ? rows
      : rows.filter(
          (a) =>
            a.applicant_username?.toLowerCase().includes(q) ||
            a.experience_summary?.toLowerCase().includes(q)
        );

  const handleToggleRecruiting = async (
    role: "architect" | "oversight",
    nextOpen: boolean
  ) => {
    setTogglingRecruiting(true);
    try {
      const updated = await updateSpokeStaffRecruitingFlags(
        role === "architect"
          ? { accepting_architect_applications: nextOpen }
          : { accepting_oversight_applications: nextOpen }
      );
      onRecruitingUpdated(updated);
      pushStatus(
        nextOpen
          ? t("staff_recruiting_opened_toast", "Community applications opened for this tier.")
          : t("staff_recruiting_closed_toast", "Tier set to Invite-Only."),
        "success"
      );
    } catch (err: any) {
      pushStatus(
        err?.message || t("staff_recruiting_toggle_err", "Failed to update recruiting status."),
        "error"
      );
    } finally {
      setTogglingRecruiting(false);
    }
  };

  const openBucketDrawer = (id: IdentityBucketId) => {
    setDrawerSearch("");
    setOpenBucket(id);
  };

  const renderLeadCard = (opts: {
    icon: string;
    accentVar?: string;
    iconColorClass?: string;
    badgeLabel: string;
    overline: string;
    title: string;
    description: string;
    actionLabel: string;
    actionIcon?: string;
    onClick: () => void;
  }) => (
    <LiquidGlassAlertCard
      isAlertCard={true}
      tintedBorder={true}
      icon={opts.icon}
      accentVar={opts.accentVar || "var(--warning)"}
      iconColorClass={opts.iconColorClass || "text-[var(--warning)]"}
      badgeIcon={opts.icon}
      badgeLabel={opts.badgeLabel}
      overline={opts.overline}
      title={opts.title}
      description={opts.description}
      actionLabel={opts.actionLabel}
      actionIcon={opts.actionIcon || t("icon_open_in_new", "open_in_new")}
      actionVariant="glass"
      onAction={opts.onClick}
      onClick={opts.onClick}
    />
  );

  // Appointable candidate profiles for quick promotion inside View-All Staff drawers
  const promotableProfiles = useMemo(
    () =>
      rawProfiles.filter(
        (p) =>
          !p?.is_banned &&
          !p?.is_comm_banned &&
          (isWayfinder ||
            !["oversight", "wayfinder", "admin"].includes(
              String(p?.role || "").toLowerCase()
            ))
      ),
    [rawProfiles, isWayfinder]
  );

  const renderBucketDrawer = () => {
    if (!openBucket) return null;

    const dq = drawerSearch.trim().toLowerCase();
    let title = "";
    let subtitle = "";
    let icon = t("icon_group", "group");
    let cards: React.ReactNode[] = [];
    let topControls: React.ReactNode = null;

    const matchProf = (p: any) =>
      !dq ||
      p?.username?.toLowerCase().includes(dq) ||
      p?.id?.toLowerCase().includes(dq);
    const matchMas = (m: any) => !dq || m?.name?.toLowerCase().includes(dq);
    const matchMApp = (a: MasonVerificationApplication) =>
      !dq ||
      a.requested_mason_name?.toLowerCase().includes(dq) ||
      a.applicant_username?.toLowerCase().includes(dq);
    const matchSApp = (a: SpokeStaffApplication) =>
      !dq ||
      a.applicant_username?.toLowerCase().includes(dq) ||
      a.experience_summary?.toLowerCase().includes(dq);

    if (openBucket === "citizens_active") {
      title = t("term_citizens", "{Citizens}");
      subtitle = `${buckets.pureActiveCitizens.length} ${t("status_active", "Active")}`;
      icon = t("icon_person", "person");
      cards = buckets.pureActiveCitizens.filter(matchProf).map(renderIdentityCard);
    } else if (openBucket === "citizens_banned") {
      title = t("identity_banned_profiles_title", "Banned Profiles");
      subtitle = `${buckets.bannedProfiles.length} ${t("status_restricted", "Restricted")}`;
      icon = t("icon_gavel", "gavel");
      cards = buckets.bannedProfiles.filter(matchProf).map(renderIdentityCard);
    } else if (openBucket === "masons_apps") {
      title = t("spoke_tab_mason_apps", "{Mason} Applications");
      subtitle = `${buckets.pendingMasonApps.length} ${t("pending", "Pending")} • ${buckets.sortedMasonApps.length} ${t("all", "All")}`;
      icon = t("icon_verified_user", "verified_user");
      cards = buckets.sortedMasonApps.filter(matchMApp).map((app) => (
        <MasonApplicationCard
          key={`drawer-mapp-${app.id}`}
          app={app}
          onSelect={onSelectMasonApp}
        />
      ));
    } else if (openBucket === "masons_verified") {
      title = t("verified_masons_tab", "Verified {Masons}");
      subtitle = `${buckets.activeVerifiedMasons.length} ${t("verified", "Verified")}`;
      icon = t("icon_verified", "verified");
      topControls = (
        <ActionButton
          variant="accent"
          className="w-full"
          icon={t("icon_person_add", "person_add")}
          label={t("identity_link_mason_title", "Link {Mason}")}
          onClick={() => {
            setOpenBucket(null);
            onOpenCreateMason();
          }}
        />
      );
      cards = buckets.activeVerifiedMasons.filter(matchMas).map(renderMasonCard);
    } else if (openBucket === "masons_unlinked") {
      title = t("unlinked_masons_tab", "Unlinked {Masons}");
      subtitle = `${buckets.activeUnlinkedMasons.length} ${t("unlinked", "Unlinked")}`;
      icon = t("icon_link_off", "link_off");
      cards = buckets.activeUnlinkedMasons.filter(matchMas).map(renderMasonCard);
    } else if (openBucket === "masons_banned") {
      title = t("identity_banned_masons_title", "Banned {Masons}");
      subtitle = `${buckets.bannedMasons.length} ${t("status_restricted", "Restricted")}`;
      icon = t("icon_block", "block");
      cards = buckets.bannedMasons.filter(matchMas).map(renderMasonCard);
    } else if (openBucket === "architects_apps") {
      title = t("identity_architect_apps_title", "Architect Applications");
      subtitle = `${buckets.pendingArchitectApps.length} ${t("pending", "Pending")} • ${buckets.architectApps.length} ${t("all", "All")}`;
      icon = t("icon_engineering", "engineering");
      if (isWayfinder) {
        topControls = (
          <SidePanelPillToggle
            label={
              acceptingArchitectApps
                ? t("staff_recruiting_arch_open_toggle", "Accepting Architect Applications (Open)")
                : t("staff_recruiting_arch_closed_toggle", "Architect Recruiting Closed (Invite-Only)")
            }
            checked={acceptingArchitectApps}
            onChange={(v) => {
              if (!togglingRecruiting) void handleToggleRecruiting("architect", v);
            }}
            icon={
              acceptingArchitectApps
                ? t("icon_lock_open", "lock_open")
                : t("icon_lock", "lock")
            }
            variant="accent"
          />
        );
      }
      cards = buckets.architectApps.filter(matchSApp).map((app) => (
        <SpokeStaffApplicationCard
          key={`drawer-arch-app-${app.id}`}
          app={app}
          onSelect={onSelectStaffApp}
        />
      ));
    } else if (openBucket === "architects_current") {
      title = t("identity_current_architects_title", "Current Architects");
      subtitle = `${buckets.currentArchitects.length} ${t("status_active", "Active")}`;
      icon = t("icon_engineering", "engineering");
      topControls = (
        <CustomDropdown
          disableTint={true}
          searchable={true}
          value=""
          placeholder={t("identity_appoint_architect_ph", "Select a profile to appoint or edit as Architect...")}
          options={promotableProfiles.map((p) => ({
            id: String(p.id),
            label: `@${p.username || p.id.slice(0, 8)} (${String(p.role || "citizen").toUpperCase()})`,
          }))}
          onChange={(vals: string[]) => {
            const picked = Array.isArray(vals) ? vals[0] : vals;
            const found = promotableProfiles.find((p) => String(p.id) === String(picked));
            if (found) {
              setOpenBucket(null);
              onOpenProfile(found);
            }
          }}
        />
      );
      cards = buckets.currentArchitects.filter(matchProf).map(renderIdentityCard);
    } else if (openBucket === "oversight_apps" && isWayfinder) {
      title = t("identity_oversight_apps_title", "Oversight Applications");
      subtitle = `${buckets.pendingOversightApps.length} ${t("pending", "Pending")} • ${buckets.oversightApps.length} ${t("all", "All")}`;
      icon = t("icon_admin_panel_settings", "admin_panel_settings");
      topControls = (
        <SidePanelPillToggle
          label={
            acceptingOversightApps
              ? t("staff_recruiting_ov_open_toggle", "Accepting Oversight Applications (Open)")
              : t("staff_recruiting_ov_closed_toggle", "Oversight Recruiting Closed (Invite-Only)")
          }
          checked={acceptingOversightApps}
          onChange={(v) => {
            if (!togglingRecruiting) void handleToggleRecruiting("oversight", v);
          }}
          icon={
            acceptingOversightApps
              ? t("icon_lock_open", "lock_open")
              : t("icon_lock", "lock")
          }
          variant="accent"
        />
      );
      cards = buckets.oversightApps.filter(matchSApp).map((app) => (
        <SpokeStaffApplicationCard
          key={`drawer-ov-app-${app.id}`}
          app={app}
          onSelect={onSelectStaffApp}
        />
      ));
    } else if (openBucket === "oversight_current" && isWayfinder) {
      title = t("identity_current_oversight_title", "Current Oversight");
      subtitle = `${buckets.currentOversight.length} ${t("status_active", "Active")}`;
      icon = t("icon_admin_panel_settings", "admin_panel_settings");
      topControls = (
        <CustomDropdown
          disableTint={true}
          searchable={true}
          value=""
          placeholder={t("identity_appoint_oversight_ph", "Select a profile to appoint or edit as Oversight...")}
          options={promotableProfiles.map((p) => ({
            id: String(p.id),
            label: `@${p.username || p.id.slice(0, 8)} (${String(p.role || "citizen").toUpperCase()})`,
          }))}
          onChange={(vals: string[]) => {
            const picked = Array.isArray(vals) ? vals[0] : vals;
            const found = promotableProfiles.find((p) => String(p.id) === String(picked));
            if (found) {
              setOpenBucket(null);
              onOpenProfile(found);
            }
          }}
        />
      );
      cards = buckets.currentOversight.filter(matchProf).map(renderIdentityCard);
    } else if (openBucket === "wayfinders_current" && isWayfinder) {
      title = t("identity_current_wayfinders_title", "Wayfinders");
      subtitle = `${buckets.currentWayfinders.length} ${t("status_active", "Active")}`;
      icon = t("icon_shield_person", "shield_person");
      topControls = (
        <CustomDropdown
          disableTint={true}
          searchable={true}
          value=""
          placeholder={t("identity_appoint_wayfinder_ph", "Select a profile to appoint as peer Wayfinder...")}
          options={promotableProfiles.map((p) => ({
            id: String(p.id),
            label: `@${p.username || p.id.slice(0, 8)} (${String(p.role || "citizen").toUpperCase()})`,
          }))}
          onChange={(vals: string[]) => {
            const picked = Array.isArray(vals) ? vals[0] : vals;
            const found = promotableProfiles.find((p) => String(p.id) === String(picked));
            if (found) {
              setOpenBucket(null);
              onOpenProfile(found);
            }
          }}
        />
      );
      cards = buckets.currentWayfinders.filter(matchProf).map(renderIdentityCard);
    }

    return (
      <SidePanel
        isOpen={Boolean(openBucket)}
        onClose={() => setOpenBucket(null)}
        title={title}
        subtitle={subtitle}
        icon={icon}
        widthClass="w-[95vw] md:w-[960px] lg:w-[1120px]"
        backdropZ="z-[121500]"
        panelZ="z-[121501]"
      >
        <div className="flex flex-col gap-4 w-full pb-10">
          <SidePanelHeroCard
            icon={icon}
            overline={t("identities_and_masons_title", "Identity & {Masons}")}
            title={title}
            subtitle={subtitle}
            variant="accent"
          />

          {topControls && (
            <UniversalGroup
              title={t("quick_actions", "Quick Actions")}
              icon={t("icon_bolt", "bolt")}
            >
              {topControls}
            </UniversalGroup>
          )}

          <UniversalInput
            label={t("search", "Search")}
            value={drawerSearch}
            onChange={setDrawerSearch}
            placeholder={t("identities_search", "Search identities...")}
          />

          {cards.length === 0 ? (
            <EmptyState
              icon={icon}
              title={t("no_profiles", "No records found")}
              className="py-12"
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {cards}
            </div>
          )}
        </div>
      </SidePanel>
    );
  };

  const SECTION_FOUR_COL_GRID =
    "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 w-full";
  const RECENT_SECTION_LIMIT = 7;

  return (
    <>
      {activeTab === "citizens" && (
        <div className="flex flex-col gap-10 pb-16">
          <HubOverviewSection
            icon={t("icon_person", "person")}
            iconColorClass="text-[var(--accent)]"
            title={t("term_citizens", "{Citizens}")}
            subtitle={t(
              "identity_pure_citizens_sub",
              "Active {citizen} profiles (separated from verified {Masons} and workspace staff)."
            )}
            onJump={() => openBucketDrawer("citizens_active")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.pureActiveCitizens.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_person", "person"),
              badgeLabel: `${buckets.pureActiveCitizens.length} ${t("status_active", "Active")}`,
              overline: t("term_citizens", "{Citizens}"),
              title: t("identity_view_all_citizens", "Browse {Citizen} Directory"),
              description: t(
                "identity_view_all_citizens_desc",
                "Open the full searchable {Citizen} directory to inspect profiles, manage upload or comms restrictions, or promote members."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.pureActiveCitizens.length})`,
              onClick: () => openBucketDrawer("citizens_active"),
            })}
            {filterProf(buckets.pureActiveCitizens)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((p) => renderIdentityCard(p))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_gavel", "gavel")}
            iconColorClass="text-[var(--danger)]"
            title={t("identity_banned_profiles_title", "Banned Profiles")}
            subtitle={t(
              "identity_banned_profiles_sub",
              "Profiles with active upload bans or communications restrictions."
            )}
            onJump={() => openBucketDrawer("citizens_banned")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.bannedProfiles.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_gavel", "gavel"),
              accentVar: buckets.bannedProfiles.length > 0 ? "var(--danger)" : "var(--warning)",
              iconColorClass:
                buckets.bannedProfiles.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--warning)]",
              badgeLabel: `${buckets.bannedProfiles.length} ${t("status_restricted", "Restricted")}`,
              overline: t("status_restricted", "Restricted"),
              title: t("identity_banned_profiles_title", "Banned Profiles"),
              description: t(
                "identity_banned_profiles_lead_desc",
                "Inspect enforcement reasons, review appeals, or lift upload and communications restrictions."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.bannedProfiles.length})`,
              onClick: () => openBucketDrawer("citizens_banned"),
            })}
            {filterProf(buckets.bannedProfiles)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((p) => renderIdentityCard(p))}
          </HubOverviewSection>
        </div>
      )}

      {activeTab === "masons" && (
        <div className="flex flex-col gap-10 pb-16">
          <HubOverviewSection
            icon={t("icon_verified_user", "verified_user")}
            iconColorClass={
              buckets.pendingMasonApps.length > 0
                ? "text-[var(--warning)]"
                : "text-[var(--accent)]"
            }
            title={t("identity_section_applications", "Applications")}
            subtitle={t(
              "spoke_mason_apps_section_sub",
              "Zero-PII creator verification requests and unlinked {Mason} profile claims."
            )}
            onJump={() => openBucketDrawer("masons_apps")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={
              buckets.pendingMasonApps.length > 0
                ? buckets.pendingMasonApps.length
                : buckets.sortedMasonApps.length
            }
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_verified_user", "verified_user"),
              badgeLabel: `${buckets.pendingMasonApps.length} ${t("pending", "Pending")}`,
              overline: t("spoke_tab_mason_apps", "{Mason} Applications"),
              title: t("identity_review_mason_apps_lead", "Review {Mason} Applications"),
              description: t(
                "identity_review_mason_apps_lead_desc",
                "Verify live cryptographic snc_vfy_ challenge tokens, Sandbox SHA-256 DNA proofs, and FIDO2 Passkey seals."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.sortedMasonApps.length})`,
              onClick: () => openBucketDrawer("masons_apps"),
            })}
            {filterMasonApp(buckets.sortedMasonApps)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((app) => (
                <MasonApplicationCard
                  key={`masons-tab-app-${app.id}`}
                  app={app}
                  onSelect={onSelectMasonApp}
                />
              ))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_verified", "verified")}
            iconColorClass="text-[var(--success)]"
            title={t("verified", "Verified")}
            subtitle={t(
              "identities_verified_masons_sub",
              "Authenticated creator profiles linked to verified {citizen} accounts."
            )}
            onJump={() => openBucketDrawer("masons_verified")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.activeVerifiedMasons.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_person_add", "person_add"),
              badgeLabel: `${buckets.activeVerifiedMasons.length} ${t("verified", "Verified")}`,
              overline: t("verified_masons_tab", "Verified {Masons}"),
              title: t("identity_verified_masons_lead_title", "Verified {Masons} & Manual Linker"),
              description: t(
                "identity_verified_masons_lead_desc",
                "Browse all verified creators or manually create and link a {Mason} entity to a {Citizen} profile."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.activeVerifiedMasons.length})`,
              onClick: () => openBucketDrawer("masons_verified"),
            })}
            {filterMason(buckets.activeVerifiedMasons)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((m) => renderMasonCard(m))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_link_off", "link_off")}
            iconColorClass="text-[var(--warning)]"
            title={t("unlinked", "Unlinked")}
            subtitle={t(
              "identity_unlinked_masons_sub",
              "Cataloged creator entries not yet claimed by or linked to a {Citizen} account."
            )}
            onJump={() => openBucketDrawer("masons_unlinked")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.activeUnlinkedMasons.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_link_off", "link_off"),
              badgeLabel: `${buckets.activeUnlinkedMasons.length} ${t("unlinked", "Unlinked")}`,
              overline: t("unlinked_masons_tab", "Unlinked {Masons}"),
              title: t("identity_unlinked_masons_lead_title", "Unlinked Catalog {Masons}"),
              description: t(
                "identity_unlinked_masons_lead_desc",
                "Inspect unclaimed catalog creator entries or link them directly to an authenticated profile."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.activeUnlinkedMasons.length})`,
              onClick: () => openBucketDrawer("masons_unlinked"),
            })}
            {filterMason(buckets.activeUnlinkedMasons)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((m) => renderMasonCard(m))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_block", "block")}
            iconColorClass="text-[var(--danger)]"
            title={t("identity_banned_masons_title", "Banned {Masons}")}
            subtitle={t(
              "identity_banned_masons_sub",
              "Creator profiles whose linked account holds an active upload or communications ban."
            )}
            onJump={() => openBucketDrawer("masons_banned")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.bannedMasons.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_block", "block"),
              accentVar: buckets.bannedMasons.length > 0 ? "var(--danger)" : "var(--warning)",
              iconColorClass:
                buckets.bannedMasons.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--warning)]",
              badgeLabel: `${buckets.bannedMasons.length} ${t("status_restricted", "Restricted")}`,
              overline: t("status_restricted", "Restricted"),
              title: t("identity_banned_masons_title", "Banned {Masons}"),
              description: t(
                "identity_banned_masons_lead_desc",
                "Audit restricted creator identities, review enforcement history, or restore publishing access."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.bannedMasons.length})`,
              onClick: () => openBucketDrawer("masons_banned"),
            })}
            {filterMason(buckets.bannedMasons)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((m) => renderMasonCard(m))}
          </HubOverviewSection>
        </div>
      )}

      {activeTab === "architects" && (
        <div className="flex flex-col gap-10 pb-16">
          <HubOverviewSection
            icon={t("icon_verified_user", "verified_user")}
            iconColorClass={
              buckets.pendingArchitectApps.length > 0
                ? "text-[var(--warning)]"
                : "text-[var(--accent)]"
            }
            title={t("identity_section_applications", "Applications")}
            subtitle={t(
              "identity_architect_apps_sub",
              "Zero-PII Architect applications with FIDO2 Passkey seals, Domain Role Scopes, and automated Spoke Standing."
            )}
            onJump={() => openBucketDrawer("architects_apps")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={
              buckets.pendingArchitectApps.length > 0
                ? buckets.pendingArchitectApps.length
                : buckets.architectApps.length
            }
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_engineering", "engineering"),
              badgeLabel: acceptingArchitectApps
                ? `${buckets.pendingArchitectApps.length} ${t("pending", "Pending")} • ${t("staff_recruiting_open_short", "Open")}`
                : t("staff_recruiting_closed", "Invite-Only"),
              overline: t("identity_architect_apps_title", "Architect Applications"),
              title: t("identity_review_arch_apps_lead", "Architect Vetting & Recruiting"),
              description: isWayfinder
                ? t(
                    "identity_review_arch_apps_wayfinder_desc",
                    "Review incoming Zero-PII Architect dossiers, assign Catalog / Support / Taxonomy scopes, or toggle open recruiting."
                  )
                : t(
                    "identity_review_arch_apps_oversight_desc",
                    "Review incoming Zero-PII Architect dossiers and grant scoped or full Tier-0 curation & support clearance."
                  ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.architectApps.length})`,
              onClick: () => openBucketDrawer("architects_apps"),
            })}
            {filterStaffApp(buckets.architectApps)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((app) => (
                <SpokeStaffApplicationCard
                  key={`arch-tab-app-${app.id}`}
                  app={app}
                  onSelect={onSelectStaffApp}
                />
              ))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_engineering", "engineering")}
            iconColorClass="text-[var(--accent)]"
            title={t("identity_section_current", "Current")}
            subtitle={t(
              "identity_current_architects_sub",
              "Active Tier-0 catalog curators, conflict matrix editors, and Citizen Support specialists."
            )}
            onJump={() => openBucketDrawer("architects_current")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.currentArchitects.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_engineering", "engineering"),
              badgeLabel: `${buckets.currentArchitects.length} ${t("status_active", "Active")}`,
              overline: t("role_architect", "ARCHITECT"),
              title: t("identity_current_architects_title", "Current Architects"),
              description: t(
                "identity_current_architects_lead_desc",
                "Manage active Architects, refine Catalog / Support / Taxonomy scopes, or appoint an existing community member."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.currentArchitects.length})`,
              onClick: () => openBucketDrawer("architects_current"),
            })}
            {filterProf(buckets.currentArchitects)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((p) => renderIdentityCard(p))}
          </HubOverviewSection>
        </div>
      )}

      {activeTab === "oversight" && isWayfinder && (
        <div className="flex flex-col gap-10 pb-16">
          <HubOverviewSection
            icon={t("icon_verified_user", "verified_user")}
            iconColorClass={
              buckets.pendingOversightApps.length > 0
                ? "text-[var(--warning)]"
                : "text-[var(--accent)]"
            }
            title={t("identity_section_applications", "Applications")}
            subtitle={t(
              "identity_oversight_apps_sub",
              "Wayfinder-exclusive Zero-PII Oversight applications with FIDO2 seals and security/compliance scope preferences."
            )}
            onJump={() => openBucketDrawer("oversight_apps")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={
              buckets.pendingOversightApps.length > 0
                ? buckets.pendingOversightApps.length
                : buckets.oversightApps.length
            }
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_admin_panel_settings", "admin_panel_settings"),
              badgeLabel: acceptingOversightApps
                ? `${buckets.pendingOversightApps.length} ${t("pending", "Pending")} • ${t("staff_recruiting_open_short", "Open")}`
                : t("staff_recruiting_closed", "Invite-Only"),
              overline: t("identity_oversight_apps_title", "Oversight Applications"),
              title: t("identity_review_ov_apps_lead", "Oversight Vetting & Recruiting"),
              description: t(
                "identity_review_ov_apps_lead_desc",
                "Toggle Oversight recruiting Open or Invite-Only, review Zero-PII standing dossiers, and grant granular domain scopes."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.oversightApps.length})`,
              onClick: () => openBucketDrawer("oversight_apps"),
            })}
            {filterStaffApp(buckets.oversightApps)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((app) => (
                <SpokeStaffApplicationCard
                  key={`ov-tab-app-${app.id}`}
                  app={app}
                  onSelect={onSelectStaffApp}
                />
              ))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_admin_panel_settings", "admin_panel_settings")}
            iconColorClass="text-[var(--warning)]"
            title={t("identity_section_current", "Current")}
            subtitle={t(
              "identity_current_oversight_sub",
              "Active Spoke security administrators governing FCL compliance, statutory DMCA/NCII queues, malware heuristics, and identities."
            )}
            onJump={() => openBucketDrawer("oversight_current")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.currentOversight.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_admin_panel_settings", "admin_panel_settings"),
              badgeLabel: `${buckets.currentOversight.length} ${t("status_active", "Active")}`,
              overline: t("role_oversight", "OVERSIGHT"),
              title: t("identity_current_oversight_title", "Current Oversight"),
              description: t(
                "identity_current_oversight_lead_desc",
                "Manage Oversight administrators, customize Support / Malware / Compliance / Identities / Comms / Audit scopes, or appoint staff."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.currentOversight.length})`,
              onClick: () => openBucketDrawer("oversight_current"),
            })}
            {filterProf(buckets.currentOversight)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((p) => renderIdentityCard(p))}
          </HubOverviewSection>
        </div>
      )}

      {activeTab === "wayfinders" && isWayfinder && (
        <div className="flex flex-col gap-10 pb-16">
          <HubOverviewSection
            icon={t("icon_shield_person", "shield_person")}
            iconColorClass="text-[var(--warning)]"
            title={t("identity_current_wayfinders_title", "Wayfinders")}
            subtitle={t(
              "identity_current_wayfinders_sub",
              "Sovereign community owners with full schema, gateway token, donation, and compliance authority on this workspace."
            )}
            onJump={() => openBucketDrawer("wayfinders_current")}
            jumpTooltip={t("btn_view_all", "View All")}
            badgeCount={buckets.currentWayfinders.length}
            gridClassName={SECTION_FOUR_COL_GRID}
            isEmpty={false}
          >
            {renderLeadCard({
              icon: t("icon_shield_person", "shield_person"),
              badgeLabel: `${buckets.currentWayfinders.length} ${t("status_active", "Active")}`,
              overline: t("role_wayfinder", "WAYFINDER"),
              title: t("identity_manage_wayfinders_lead", "Sovereign Wayfinders"),
              description: t(
                "identity_manage_wayfinders_lead_desc",
                "Inspect peer Wayfinders or appoint a trusted co-lead to share sovereign Spoke operations."
              ),
              actionLabel: `${t("btn_view_all", "View All")} (${buckets.currentWayfinders.length})`,
              onClick: () => openBucketDrawer("wayfinders_current"),
            })}
            {filterProf(buckets.currentWayfinders)
              .slice(0, RECENT_SECTION_LIMIT)
              .map((p) => renderIdentityCard(p))}
          </HubOverviewSection>
        </div>
      )}

      {renderBucketDrawer()}
    </>
  );
}
