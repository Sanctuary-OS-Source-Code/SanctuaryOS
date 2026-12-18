import { HoverTooltip, VAULT_CHIP_CLASS } from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { openSanctuaryContextMenu } from "../../shared-components/ContextMenu";
import { CANONICAL_DIRECTIVES } from "../../utils/directivesSync";
import {
  normalizeSchemaSlot,
  normalizeTestMinRole,
  type SchemaSlot,
} from "../../utils/schemaChannel";
import type { SpokeComplianceInfraction } from "../../utils/spokeInfractionsClient";
import { computePartnerOnboardingModel } from "../../utils/partnerOnboardingChecklist";

export function useWayfinderOverviewCards({
  t,
  td,
  activeWorkspaceId,
  activeWs,
  setActiveSpokePanel,
  uplinkUrl,
  processor,
  donationUrl,
  setForkTab,
  setIsCovenantPanelOpen,
  setCovenantDocTab,
  stableVersion,
  setSelectedTicket,
  syncedForkingSchema,
  renamingFile,
  setRenamingFile,
  renameInput,
  setRenameInput,
  renameExt,
  setRenameExt,
  deleteConfirmPath,
  setDeleteConfirmPath,
  openFiles,
  openFile,
  handleDeleteFile,
  handleRenameSubmit,
  handleCopyUplinkBundle,
  handleCopySpokeSql,
  handleQuickSetSchemaSlot,
  onOpenSchemaChannelsPanel,
  spokeInfractions = [],
  spokeOnboardingTicket = null,
  spokeOnboardingGame = null,
}: any) {
  const renderSpokeSetupCard = () => {
    const rawEndpoint = String(activeWs?.supabase_url || uplinkUrl || "").trim();
    const isConnected = Boolean(rawEndpoint);
    const compactHost = rawEndpoint
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "")
      .toLowerCase();
    const schemaTag = activeWs?.schema_id || activeWorkspaceId || null;
    return (
      <UniversalCard
        key="spoke_op_setup"
        layout="vertical"
        onClick={() => setActiveSpokePanel("setup")}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("configure", "Configure"),
              icon: t("icon_router", "router"),
              onClick: () => setActiveSpokePanel("setup"),
            },
            {
              label: t("spoke_copy_uplink_bundle", "Copy Uplink Bundle"),
              icon: t("icon_content_copy", "content_copy"),
              onClick: handleCopyUplinkBundle,
            },
          ]);
        }}
        icon={t("icon_router", "router")}
        title={t("wf_card_spoke_setup_title", "Spoke Setup & Maintenance")}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {schemaTag && <span>{schemaTag}</span>}
            {schemaTag && <span>•</span>}
            {compactHost ? (
              <span className="no-text-case font-mono">{compactHost}</span>
            ) : (
              <span>{t("wf_uplink_node_telemetry", "Spoke Node Telemetry")}</span>
            )}
          </span>
        }
        imageOverlay={
          <div className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                isConnected ? "text-[var(--success)]" : "text-[var(--warning)]"
              }`}
            >
              {isConnected
                ? t("icon_check_circle", "check_circle")
                : t("icon_warning", "warning")}
            </span>
            <span>
              {isConnected
                ? t("auto_synchronized", "SYNCHRONIZED")
                : t("status_pending", "Pending")}
            </span>
          </div>
        }
        actions={
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleCopyUplinkBundle();
            }}
            className="w-8 h-8 rounded-xl flex items-center justify-center transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:scale-110"
          >
            <span className="material-symbols-outlined !text-[14px]">
              {t("icon_content_copy", "content_copy")}
            </span>
            <HoverTooltip title={t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")} />
          </button>
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
              <span className="material-symbols-outlined !text-[12px] opacity-70">
                {t("icon_vpn_key", "vpn_key")}
              </span>
              {t("wf_uplink_key_rotation_short", "Key Rotation")}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("configure", "Configure")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
          {t(
            "wf_card_spoke_setup_desc",
            "Inspect Spoke node telemetry, rotate Spoke Gateway Tokens and Anon keys, verify Hub handshake status, and copy a secret-free SANCTUARY-UPLINK:// bundle."
          )}
        </p>
      </UniversalCard>
    );
  };

  const renderSpokeOnboardingCard = () => {
    const model = computePartnerOnboardingModel({
      ticket: spokeOnboardingTicket,
      linkedGame: spokeOnboardingGame || activeWs,
    });
    const isComplete = model.onboardingStatus === "live";
    const chipColor = isComplete
      ? "text-[var(--success)]"
      : model.waitingOn === "applicant"
        ? "text-[var(--warning)]"
        : "text-[var(--accent)]";
    const chipIcon = isComplete
      ? t("icon_verified", "verified")
      : model.waitingOn === "applicant"
        ? t("icon_checklist", "checklist")
        : t("icon_schedule", "schedule");
    const chipLabel = isComplete
      ? t("launch_stage_live_short", "Live Public Spoke")
      : `${t("spoke_onboard_stage_short", "Stage")} ${model.currentStageNumber}/5`;

    return (
      <UniversalCard
        key="spoke_op_onboarding_checklist"
        layout="vertical"
        onClick={() => setActiveSpokePanel("checklist")}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("spoke_app_tab_checklist", "Onboarding Checklist"),
              icon: t("icon_checklist", "checklist"),
              onClick: () => setActiveSpokePanel("checklist"),
            },
          ]);
        }}
        icon={t("icon_checklist", "checklist")}
        title={t("spoke_app_tab_checklist", "Onboarding Checklist")}
        subtitle={`${model.completedCount}/${model.totalCount} ${t(
          "spoke_onboard_milestones_short",
          "Milestones Verified"
        )}`}
        imageOverlay={
          <div className={VAULT_CHIP_CLASS}>
            <span className={`material-symbols-outlined !text-[12px] ${chipColor}`}>
              {chipIcon}
            </span>
            <span className={chipColor}>{chipLabel}</span>
          </div>
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
              <span className="material-symbols-outlined !text-[12px] opacity-70">
                {t("icon_handshake", "handshake")}
              </span>
              {t("spoke_onboard_owner_both", "Both Sides")}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("open", "Open")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
          {t(
            "wf_card_spoke_onboarding_desc",
            "Track your shared 5-stage bilateral onboarding checklist with Keepers Core, sign off Pre-Launch workspace readiness, and request Go-Live review."
          )}
        </p>
      </UniversalCard>
    );
  };

  const renderSpokeSeverCard = () => (
    <UniversalCard
      key="spoke_op_sever"
      layout="vertical"
      onClick={() => setActiveSpokePanel("sever")}
      onContextMenu={(e) => {
        openSanctuaryContextMenu(e, [
          {
            label: t("open", "Open"),
            icon: t("icon_link_off", "link_off"),
            danger: true,
            onClick: () => setActiveSpokePanel("sever"),
          },
        ]);
      }}
      icon={t("icon_link_off", "link_off")}
      title={t("wf_card_spoke_sever_title", "Spoke Sever (Cut the Cord)")}
      subtitle={`${t("wf_badge_sovereign", "Bilateral Sovereignty")} • ${t("wf_badge_100_data", "100% Data Retained")}`}
      statusColor="border-[color-mix(in_srgb,var(--text)_14%,transparent)]"
      imageOverlay={
        <div className={VAULT_CHIP_CLASS}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
            {t("icon_shield", "shield")}
          </span>
          <span>{t("wf_footer_double_click_guard", "Double-Click Safeguard")}</span>
        </div>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
            <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
              {t("icon_link_off", "link_off")}
            </span>
            {t("wf_sever_tokens_purged_short", "Tokens Purged")}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--danger)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
            {t("open", "Open")} <span className="text-base leading-none">&rarr;</span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
        {t(
          "wf_cut_cord_desc",
          "Unilaterally sever this community's Spoke database from the Sanctuary OS Hub. This immediately deactivates the workspace on the global network, revokes all active Spoke Gateway Tokens, and purges its sealed Vault credential from Keepers Core while leaving 100% of the Spoke database intact."
        )}
      </p>
    </UniversalCard>
  );

  const renderSpokeInfractionsCard = () => {
    const list = (Array.isArray(spokeInfractions)
      ? spokeInfractions
      : []) as SpokeComplianceInfraction[];
    const openItems = list.filter((i) => i.status === "open");
    const activeItems = list.filter((i) => i.status !== "resolved");
    const strikeItems = activeItems.filter(
      (i) => i.severity === "strike" || i.severity === "critical"
    );
    const hasCriticalOrStrike = strikeItems.length > 0;
    const hasOpenOrAck = activeItems.length > 0;

    const topChipColor = hasCriticalOrStrike
      ? "text-[var(--danger)]"
      : hasOpenOrAck
        ? "text-[var(--warning)]"
        : "text-[var(--success)]";
    const topChipIcon = hasCriticalOrStrike
      ? t("icon_gpp_bad", "gpp_bad")
      : hasOpenOrAck
        ? t("icon_warning", "warning")
        : t("icon_verified_user", "verified_user");
    const topChipLabel = hasOpenOrAck
      ? openItems.length > 0
        ? t("spoke_infractions_open_chip", "{0} Open").replace(
            "{0}",
            String(openItems.length)
          )
        : t("spoke_infractions_active_chip", "{0} Active").replace(
            "{0}",
            String(activeItems.length)
          )
      : t("spoke_standing_good", "Good Standing");

    const loggedCountLabel = t("spoke_infractions_total_logged", "{0} Logged").replace(
      "{0}",
      String(list.length)
    );
    const subtitleText = hasOpenOrAck
      ? `${activeItems.length} ${t("spoke_status_unresolved", "Unresolved")} • ${strikeItems.length} ${t(
          "spoke_strikes_short",
          "Strikes"
        )} • ${loggedCountLabel}`
      : `${t("spoke_zero_active_violations", "0 Active Violations")} • ${loggedCountLabel}`;

    return (
      <UniversalCard
        key="spoke_op_infractions"
        layout="vertical"
        onClick={() => setActiveSpokePanel("infractions")}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("open", "Open"),
              icon: t("icon_gavel", "gavel"),
              onClick: () => setActiveSpokePanel("infractions"),
            },
          ]);
        }}
        icon={t("icon_gavel", "gavel")}
        statusColor={
          hasCriticalOrStrike
            ? "danger"
            : hasOpenOrAck
              ? "warning"
              : undefined
        }
        title={t("wf_card_spoke_infractions_title", "Compliance & Infractions")}
        subtitle={subtitleText}
        imageOverlay={
          <div className={VAULT_CHIP_CLASS}>
            <span className={`material-symbols-outlined !text-[12px] ${topChipColor}`}>
              {topChipIcon}
            </span>
            <span className={topChipColor}>{topChipLabel}</span>
          </div>
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
              <span className="material-symbols-outlined !text-[12px] opacity-70">
                {t("icon_schedule", "schedule")}
              </span>
              {t("spoke_48h_sla_ledger_short", "48h SLA Ledger")}
            </span>
            <span
              className={`text-[10px] font-black text-[var(--text)] ${
                hasCriticalOrStrike
                  ? "group-hover:text-[var(--danger)]"
                  : hasOpenOrAck
                    ? "group-hover:text-[var(--warning)]"
                    : "group-hover:text-[var(--accent)]"
              } uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0`}
            >
              {t("open", "Open")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
          {t(
            "wf_card_spoke_infractions_desc",
            "Review statutory 48h DMCA SLA warnings, Covenant strikes, and Keepers Core compliance notices, and submit official Wayfinder acknowledgments."
          )}
        </p>
      </UniversalCard>
    );
  };

  const renderForkingHelpCard = () => (
    <UniversalCard
      key="spoke_op_forking"
      layout="vertical"
      onClick={() => setActiveSpokePanel("forking")}
      onContextMenu={(e) => {
        openSanctuaryContextMenu(e, [
          {
            label: t("open", "Open"),
            icon: t("icon_menu_book", "menu_book"),
            onClick: () => setActiveSpokePanel("forking"),
          },
          {
            label: t("wf_btn_copy_spoke_sql", "Copy schema.sql"),
            icon: t("icon_database", "database"),
            onClick: handleCopySpokeSql,
          },
        ]);
      }}
      icon={t("icon_menu_book", "menu_book")}
      title={t("wf_tab_forking_help", "Forking Help & Walkthrough")}
      subtitle={`${td(syncedForkingSchema.title)} • ${t("dir_fk_t2_val", "Standalone & Hub")}`}
      imageOverlay={
        <div className={VAULT_CHIP_CLASS}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
            {t("icon_call_split", "call_split")}
          </span>
          <span>{CANONICAL_DIRECTIVES.forking_guide.category}</span>
        </div>
      }
      actions={
        <button
          onClick={(e) => {
            e.stopPropagation();
            handleCopySpokeSql();
          }}
          className="w-8 h-8 rounded-xl flex items-center justify-center transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:scale-110"
        >
          <span className="material-symbols-outlined !text-[14px]">
            {t("icon_database", "database")}
          </span>
          <HoverTooltip title={t("wf_btn_copy_spoke_sql", "Copy schema.sql")} />
        </button>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
            <span className="material-symbols-outlined !text-[12px] opacity-70">
              {t("icon_terminal", "terminal")}
            </span>
            {t("wf_btn_copy_spoke_sql", "Copy schema.sql")}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
            {t("open", "Open")} <span className="text-base leading-none">&rarr;</span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
        {td(syncedForkingSchema.summary)}
      </p>
    </UniversalCard>
  );

  const renderDonationsCard = () => {
    const hasLink = Boolean(donationUrl.trim());
    return (
      <UniversalCard
        key="spoke_op_donations"
        layout="vertical"
        onClick={() => setActiveSpokePanel("donations")}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("configure", "Configure"),
              icon: t("icon_volunteer_activism", "volunteer_activism"),
              onClick: () => setActiveSpokePanel("donations"),
            },
          ]);
        }}
        icon={t("icon_volunteer_activism", "volunteer_activism")}
        title={t("wf_donation_panel_title", "Non-Custodial Community Donations")}
        subtitle={`${t("wf_badge_zero_cut", "0% Sanctuary Cut")} • ${
          hasLink ? donationUrl : t("wf_donation_no_link", "No Checkout Link Set")
        }`}
        imageOverlay={
          <div className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                hasLink ? "text-[var(--success)]" : "text-[var(--warning)]"
              }`}
            >
              {hasLink
                ? t("icon_check_circle", "check_circle")
                : t("icon_info", "info")}
            </span>
            <span>{hasLink ? t("status_live", "Live") : t("status_not_live", "Not Live")}</span>
          </div>
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
              <span className="material-symbols-outlined !text-[12px] opacity-70">
                {t("icon_volunteer_activism", "volunteer_activism")}
              </span>
              {processor}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("configure", "Configure")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
          {t(
            "wf_donation_notice_desc",
            "Your community receives 100% of all citizen donations directly via your own payment processor. Sanctuary OS takes a 0% cut, never touches your funds, and does not cover chargebacks."
          )}
        </p>
      </UniversalCard>
    );
  };

  const renderSqlSchemasCard = () => (
    <UniversalCard
      key="spoke_op_sql_schemas"
      layout="vertical"
      onClick={() => {
        setForkTab("sql");
        setActiveSpokePanel("forking");
      }}
      icon={t("icon_database", "database")}
      title={t(
        "wf_card_sql_schemas_title",
        "Spoke & Hub SQL Schemas (schema.sql)"
      )}
      subtitle={`${t("dir_fork_sql_spoke_val", "schema.sql (52 Tables)")} • ${t("dir_fork_sql_hub_val", "schema_os.sql (22 Tables)")}`}
      imageOverlay={
        <div className={VAULT_CHIP_CLASS}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
            {t("icon_storage", "storage")}
          </span>
          <span>{t("sql_schema_badge_short", "PostgreSQL")}</span>
        </div>
      }
      actions={
        <button
          onClick={(e) => {
            e.stopPropagation();
            handleCopySpokeSql();
          }}
          className="w-8 h-8 rounded-xl flex items-center justify-center transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:scale-110"
        >
          <span className="material-symbols-outlined !text-[14px]">
            {t("icon_content_copy", "content_copy")}
          </span>
          <HoverTooltip title={t("wf_btn_copy_spoke_sql", "Copy schema.sql")} />
        </button>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
            <span className="material-symbols-outlined !text-[12px] opacity-70">
              {t("icon_database", "database")}
            </span>
            {t("wf_btn_copy_spoke_sql", "Copy schema.sql")}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
            {t("btn_inspect", "Inspect")}{" "}
            <span className="text-base leading-none">&rarr;</span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
        {t(
          "wf_card_sql_schemas_desc",
          "Inspect and copy the complete PostgreSQL database schemas for Community Spokes (schema.sql) and Central Federation Hubs (schema_os.sql)."
        )}
      </p>
    </UniversalCard>
  );

  const renderPartnersAgreementCard = () => (
    <UniversalCard
      key="spoke_op_partners_agreement"
      layout="vertical"
      onClick={() => {
        setCovenantDocTab("partners_agreement");
        setIsCovenantPanelOpen(true);
      }}
      icon={t("icon_handshake", "handshake")}
      title={t("partner_agreement_title", "Partners Agreement")}
      subtitle={`${t("partner_agreement_badge", "Spoke Charter")} • ${t("wf_badge_zero_cut", "0% Sanctuary Cut")}`}
      imageOverlay={
        <div className={VAULT_CHIP_CLASS}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
            {t("icon_handshake", "handshake")}
          </span>
          <span>{`v${stableVersion}`}</span>
        </div>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
            <span className="material-symbols-outlined !text-[12px] opacity-70">
              {t("icon_link_off", "link_off")}
            </span>
            {t("wf_badge_sovereign", "Bilateral Sovereignty")}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
            {t("btn_inspect", "Inspect")}{" "}
            <span className="text-base leading-none">&rarr;</span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
        {t(
          "partner_agreement_desc",
          "Bilateral Sovereignty (Cut the Cord), 0% non-custodial donations, Spoke maintenance duties, and brand boundaries."
        )}
      </p>
    </UniversalCard>
  );

  const renderComplianceProtocolCard = () => (
    <UniversalCard
      key="spoke_op_compliance_protocol"
      layout="vertical"
      onClick={() => {
        setCovenantDocTab("compliance_protocol");
        setIsCovenantPanelOpen(true);
      }}
      icon={t("icon_shield", "shield")}
      title={t("compliance_protocol_title", "Compliance Protocol")}
      subtitle={`${t("compliance_protocol_badge", "Safety & Privacy")} • ${t("spoke_48h_sla_ledger_short", "48h SLA Ledger")}`}
      imageOverlay={
        <div className={VAULT_CHIP_CLASS}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
            {t("icon_shield", "shield")}
          </span>
          <span>{`v${stableVersion}`}</span>
        </div>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 flex items-center gap-1.5 truncate pr-2">
            <span className="material-symbols-outlined !text-[12px] opacity-70">
              {t("icon_shield", "shield")}
            </span>
            {t("compliance_protocol_badge", "Safety & Privacy")}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
            {t("btn_inspect", "Inspect")}{" "}
            <span className="text-base leading-none">&rarr;</span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
        {t(
          "compliance_protocol_desc",
          "Zero-malware enforcement, SHA-256 {mod} verification, DMCA takedown compliance, and GDPR/CCPA privacy standards."
        )}
      </p>
    </UniversalCard>
  );

  const renderSchemaFileCard = (file: any) => {
    const isOpen = openFiles.some((f: any) => f.path === file.path);
    const hasUnsaved =
      Boolean(file.hasUnsavedDraft) ||
      openFiles.some((f: any) => f.path === file.path && f.content !== f.originalContent);
    const displayTitle = file.displayTitle || file.name.replace(/\.json$/i, "");
    const fileIdNorm = String(file.name || "").replace(/\.json$/i, "").trim().toLowerCase();
    const liveKeyNorm = String(activeWs?.schema_id || activeWorkspaceId || "").trim().toLowerCase();
    const slot: SchemaSlot = normalizeSchemaSlot(
      file.schema_slot,
      liveKeyNorm && fileIdNorm === liveKeyNorm ? "live" : "draft"
    );
    const minRole = normalizeTestMinRole(file.test_min_role);
    const minRoleBadgeLabel =
      minRole === "wayfinder"
        ? t("schema_role_wayfinder_short", "Wayfinders Only")
        : minRole === "oversight"
          ? t("schema_role_oversight_short", "Oversight+")
          : minRole === "architect"
            ? t("schema_role_architect_short", "Architect+")
            : minRole === "mason"
              ? t("schema_role_mason_short", "{Mason}+")
              : t("schema_role_citizen_short", "Public Beta");
    const updatedDateStr = file.updated_at
      ? new Date(file.updated_at).toLocaleDateString()
      : undefined;

    return (
      <UniversalCard
        key={file.path}
        layout="vertical"
        statusColor={
          hasUnsaved
            ? "border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
            : isOpen
              ? "border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
              : undefined
        }
        onClick={() => {
          if (renamingFile !== file.path) openFile(file);
        }}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("open_editor", "Open in Editor"),
              icon: t("icon_code", "code"),
              onClick: () => openFile(file),
            },
            ...(handleQuickSetSchemaSlot
              ? [
                  ...(slot !== "test"
                    ? [
                        {
                          label: t("schema_ctx_flag_test", "Flag as Test (Beta) Schema"),
                          icon: t("icon_science", "science"),
                          onClick: () => handleQuickSetSchemaSlot(file, "test"),
                        },
                      ]
                    : [
                        {
                          label: t("schema_ctx_unflag_test", "Unflag Test (Move to Draft)"),
                          icon: t("icon_layers_clear", "layers_clear"),
                          onClick: () => handleQuickSetSchemaSlot(file, "draft"),
                        },
                      ]),
                  ...(slot !== "live"
                    ? [
                        {
                          label: t("schema_ctx_promote_live", "Promote to Live (Stable) Schema"),
                          icon: t("icon_verified", "verified"),
                          onClick: () => handleQuickSetSchemaSlot(file, "live"),
                        },
                      ]
                    : []),
                ]
              : []),
            ...(onOpenSchemaChannelsPanel
              ? [
                  {
                    label: t("schema_ctx_configure_channels", "Configure Channels & Access"),
                    icon: t("icon_tune", "tune"),
                    onClick: () => onOpenSchemaChannelsPanel(),
                  },
                ]
              : []),
            {
              divider: true,
              label: t("copy_title", "Copy Title"),
              icon: t("icon_content_copy", "content_copy"),
              onClick: () => navigator.clipboard?.writeText(displayTitle || file.name || ""),
            },
          ]);
        }}
        icon={t("icon_data_object", "data_object")}
        imageOverlay={
          hasUnsaved ? (
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                {t("icon_warning", "warning")}
              </span>
              <span className="text-[var(--warning)]">
                {t("unsaved_changes", "Unsaved")}
              </span>
            </div>
          ) : slot === "live" ? (
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_verified", "verified")}
              </span>
              <span className="text-[var(--success)]">
                {t("schema_slot_live_chip", "Live • Stable")}
              </span>
            </div>
          ) : slot === "test" ? (
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                {t("icon_science", "science")}
              </span>
              <span className="text-[var(--warning)]">
                {t("schema_slot_test_chip", "Test • Beta")}
              </span>
            </div>
          ) : (
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_draft", "draft")}
              </span>
              <span className="text-[var(--subtext)]">
                {t("draft", "Draft")}
              </span>
            </div>
          )
        }
        title={
          renamingFile === file.path ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex flex-col gap-2 w-full z-20"
            >
              <div className="flex items-center gap-1 w-full">
                <input
                  type="text"
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleRenameSubmit(file.path, file.name);
                    if (e.key === "Escape") setRenamingFile(null);
                  }}
                  className="glass-surface theme-border-accent rounded px-2 py-1 text-xs text-[var(--text)] focus:outline-none flex-1 min-w-0 font-mono"
                  autoFocus
                />
                <input
                  type="text"
                  value={renameExt}
                  onChange={(e) => setRenameExt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleRenameSubmit(file.path, file.name);
                    if (e.key === "Escape") setRenamingFile(null);
                  }}
                  className="glass-surface theme-border-accent rounded px-1.5 py-1 text-xs text-[var(--subtext)] focus:outline-none w-16 font-mono text-center"
                />
              </div>
              <div className="flex justify-end gap-1">
                <button
                  onClick={() => handleRenameSubmit(file.path, file.name)}
                  className="p-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--success)] bg-transparent hover:bg-[color-mix(in_srgb,var(--success)_10%,transparent)] flex items-center justify-center cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_check", "check")}
                  </span>
                </button>
                <button
                  onClick={() => setRenamingFile(null)}
                  className="p-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_15%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] bg-transparent flex items-center justify-center cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_close", "close")}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            displayTitle
          )
        }
        subtitle={
          renamingFile === file.path
            ? undefined
            : [
                file.version !== undefined ? `v${file.version}` : null,
                slot === "test" ? minRoleBadgeLabel : null,
                updatedDateStr
                  ? `${t("wf_recent_last_updated", "Last Updated")}: ${updatedDateStr}`
                  : `${t("author", "Author")}: ${file.author || activeWs?.name || displayTitle}`,
              ]
                .filter(Boolean)
                .join(" • ")
        }
        footer={
          renamingFile !== file.path ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-between w-full gap-2"
            >
              <span className="text-[10px] font-bold text-[var(--subtext)] opacity-60 truncate font-mono">
                {file.name}
              </span>
              {deleteConfirmPath === file.path ? (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteFile(file.path);
                      setDeleteConfirmPath(null);
                    }}
                    className="w-7 h-7 rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--danger)] bg-transparent hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] flex items-center justify-center transition-all cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_check", "check")}
                    </span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteConfirmPath(null);
                    }}
                    className="w-7 h-7 rounded-lg border border-[color-mix(in_srgb,var(--text)_15%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] bg-transparent flex items-center justify-center transition-all cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_close", "close")}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const dotIdx = file.name.lastIndexOf(".");
                      if (dotIdx > 0) {
                        setRenameInput(file.name.substring(0, dotIdx));
                        setRenameExt(file.name.substring(dotIdx));
                      } else {
                        setRenameInput(file.name);
                        setRenameExt("");
                      }
                      setRenamingFile(file.path);
                    }}
                    className="w-7 h-7 rounded-lg border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] bg-transparent flex items-center justify-center transition-all cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_edit", "edit")}
                    </span>
                    <HoverTooltip title={t("rename_file", "Rename")} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteConfirmPath(file.path);
                    }}
                    className="w-7 h-7 rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] bg-transparent flex items-center justify-center transition-all cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_delete", "delete")}
                    </span>
                    <HoverTooltip title={t("delete_file", "Delete")} variant="danger" />
                  </button>
                </div>
              )}
            </div>
          ) : undefined
        }
      />
    );
  };

  const renderOverviewTicketCard = (ticket: any) => {
    const statusLower = ticket.status?.toLowerCase() || "open";
    const isEscalated = statusLower === "escalated";
    return (
      <UniversalCard
        key={`overview_ticket_${ticket.id}`}
        layout="vertical"
        icon={t("icon_confirmation_number", "confirmation_number")}
        title={ticket.title}
        subtitle={`#${ticket.id.slice(0, 8)} • ${t("wf_tab_keepers_support", "Keepers Support")}`}
        onClick={() => setSelectedTicket(ticket)}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("view_ticket", "View Ticket"),
              icon: t("icon_confirmation_number", "confirmation_number"),
              onClick: () => setSelectedTicket(ticket),
            },
            {
              divider: true,
              label: t("copy_title", "Copy Title"),
              icon: t("icon_content_copy", "content_copy"),
              onClick: () => navigator.clipboard?.writeText(ticket.title || ""),
            },
          ]);
        }}
        imageOverlay={
          <div className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                isEscalated ? "text-[var(--danger)]" : "text-[var(--warning)]"
              }`}
            >
              {isEscalated
                ? t("icon_priority_high", "priority_high")
                : t("icon_confirmation_number", "confirmation_number")}
            </span>
            <span>
              {isEscalated
                ? t("ticket_status_escalated", "Escalated")
                : t("ticket_status_open", "Open")}
            </span>
          </div>
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest flex items-center gap-1.5 opacity-60">
              <span className="material-symbols-outlined !text-[12px]">
                {t("icon_calendar_today", "calendar_today")}
              </span>
              {new Date(ticket.created_at).toLocaleDateString()}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0">
              {t("view_ticket", "View Ticket")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
          {ticket.description}
        </p>
      </UniversalCard>
    );
  };

  return {
    renderSpokeSetupCard,
    renderSpokeOnboardingCard,
    renderSpokeSeverCard,
    renderSpokeInfractionsCard,
    renderForkingHelpCard,
    renderDonationsCard,
    renderSqlSchemasCard,
    renderPartnersAgreementCard,
    renderComplianceProtocolCard,
    renderSchemaFileCard,
    renderOverviewTicketCard,
  };
}
