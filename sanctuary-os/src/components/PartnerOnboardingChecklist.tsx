import { useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  GlassCheckbox,
  VAULT_CHIP_CLASS,
} from "../shared";
import {
  StatBox,
  UniversalGroup,
} from "./universal/UniversalLayout";
import {
  buildApplyingSpokeUpgradeSql,
  resolveSupabaseSqlEditorUrl,
  updateFounderPartnerOnboardingProgress,
  type SpokeApplicationValidationReport,
} from "../utils/spokeHealthClient";
import {
  computePartnerOnboardingModel,
  type OnboardingOwnerSide,
} from "../utils/partnerOnboardingChecklist";

export function SpokeApplicationValidationCard({
  validation,
  isValidating,
  validationError,
  supabaseUrl,
  canValidate,
  onValidate,
  onCopyBootstrapSql,
}: {
  validation: SpokeApplicationValidationReport | null;
  isValidating?: boolean;
  validationError?: string | null;
  supabaseUrl?: string;
  canValidate: boolean;
  onValidate: () => void;
  onCopyBootstrapSql?: () => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);
  const sqlEditorUrl = resolveSupabaseSqlEditorUrl(supabaseUrl);

  const handleCopyRepairOrBootstrap = () => {
    const patch = buildApplyingSpokeUpgradeSql(validation);
    navigator.clipboard.writeText(patch.sql);
    pushStatus(
      patch.mode === "full_bootstrap"
        ? t(
            "spoke_bootstrap_sql_copied_toast",
            "Full Spoke schema.sql bootstrap script copied to clipboard."
          )
        : t(
            "spoke_upgrade_sql_copied_toast",
            "Incremental Spoke Upgrade & Self-Repair SQL copied to clipboard."
          ),
      "success"
    );
  };

  const rlsOk =
    Boolean(validation?.validator_rpc_installed) &&
    (validation?.rls_disabled_tables?.length || 0) === 0 &&
    (validation?.tables_without_policies?.length || 0) === 0 &&
    (validation?.rls_boundary_issues?.length || 0) === 0;

  const tablesOk =
    Boolean(validation) &&
    (validation?.missing_tables?.length || 0) === 0 &&
    (validation?.missing_columns?.length || 0) === 0 &&
    (validation?.missing_table_grants?.length || 0) === 0;

  const userProbeOk =
    Boolean(validation?.external_public_reads_ok) &&
    Boolean(validation?.external_write_protection_ok);

  const isolationOk =
    Boolean(validation?.external_internal_isolation_ok) &&
    (validation?.exposed_internal_tables?.length || 0) === 0 &&
    Boolean(validation?.url_available);

  return (
    <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3 w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`material-symbols-outlined !text-[18px] shrink-0 ${
              validation?.is_ready
                ? "text-[var(--success)]"
                : validation
                  ? "text-[var(--warning)]"
                  : "text-[var(--accent)]"
            }`}
          >
            {validation?.is_ready
              ? t("icon_verified", "verified")
              : t("icon_health_and_safety", "health_and_safety")}
          </span>
          <span className="text-xs font-black uppercase tracking-wider text-[var(--text)] truncate">
            {t(
              "spoke_val_card_title",
              "OS Live Spoke Database, Tables & RLS Validator"
            )}
          </span>
        </div>

        {validation && (
          <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                validation.is_ready ? "text-[var(--success)]" : "text-[var(--warning)]"
              }`}
            >
              {validation.is_ready
                ? t("icon_check_circle", "check_circle")
                : t("icon_warning", "warning")}
            </span>
            <span
              className={
                validation.is_ready ? "text-[var(--success)]" : "text-[var(--warning)]"
              }
            >
              {validation.is_ready
                ? t("spoke_val_chip_passed", "DB & RLS Verified")
                : `${validation.issues.length} ${t(
                    "spoke_health_issues_short",
                    "Attention Needed"
                  )}`}
            </span>
          </span>
        )}
      </div>

      {validationError && (
        <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-start gap-2.5">
          <span className="material-symbols-outlined !text-[17px] text-[var(--danger)] shrink-0 mt-0.5">
            {t("icon_error", "error")}
          </span>
          <span className="text-xs font-bold text-[var(--danger)] leading-relaxed">
            {validationError}
          </span>
        </div>
      )}

      {validation ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
            <StatBox
              label={t("spoke_val_stat_tables", "Schema & Tables")}
              value={
                tablesOk
                  ? `v${validation.schema_version} • ${validation.present_public_tables}/${
                      Math.max(61, validation.required_tables_total - 3)
                    } ${t("verified", "Verified")}`
                  : `${
                      (validation.missing_tables?.length || 0) +
                      (validation.missing_columns?.length || 0)
                    } ${t("missing_short", "Missing")}`
              }
              icon={t("icon_table_chart", "table_chart")}
              iconColorClass={
                tablesOk ? "text-[var(--success)]" : "text-[var(--danger)]"
              }
            />
            <StatBox
              label={t("spoke_val_stat_rls", "Row-Level Security (RLS)")}
              value={
                !validation.validator_rpc_installed
                  ? t("spoke_val_run_schema_sql_short", "Run Latest schema.sql")
                  : rlsOk
                    ? `${validation.total_rls_policies} ${t(
                        "spoke_val_policies_enforced",
                        "Policies Enforced"
                      )}`
                    : `${
                        (validation.rls_disabled_tables?.length || 0) +
                        (validation.tables_without_policies?.length || 0) +
                        (validation.rls_boundary_issues?.length || 0)
                      } ${t("spoke_health_drift_short", "Drift Found")}`
              }
              icon={t("icon_shield_lock", "shield_lock")}
              iconColorClass={
                rlsOk ? "text-[var(--success)]" : "text-[var(--warning)]"
              }
            />
            <StatBox
              label={t("spoke_val_stat_user_probe", "External {Citizen} Probe")}
              value={
                userProbeOk
                  ? `${validation.latency_ms} ms • ${t(
                      "spoke_val_reads_writes_ok",
                      "Reads OK / Writes Blocked"
                    )}`
                  : t("spoke_val_user_probe_failed", "Failed External Probe")
              }
              icon={t("icon_person_check", "person_check")}
              iconColorClass={
                userProbeOk ? "text-[var(--success)]" : "text-[var(--danger)]"
              }
            />
            <StatBox
              label={t("spoke_val_stat_isolation", "Internal & URL Isolation")}
              value={
                !validation.url_available
                  ? t("spoke_val_url_in_use_short", "URL Already Registered")
                  : isolationOk
                    ? t("spoke_val_isolated_ok", "100% Isolated (Anon Only)")
                    : t("spoke_val_isolation_drift", "Exposed Internal Grants")
              }
              icon={t("icon_lock", "lock")}
              iconColorClass={
                isolationOk ? "text-[var(--success)]" : "text-[var(--danger)]"
              }
            />
          </div>

          {validation.checked_at && (
            <div
              className={`px-3 py-2 rounded-xl glass-surface border flex items-center justify-between gap-2 text-[11px] font-bold ${
                validation.is_ready
                  ? "border-[color-mix(in_srgb,var(--success)_28%,transparent)] text-[var(--success)]"
                  : "border-[color-mix(in_srgb,var(--warning)_28%,transparent)] text-[var(--warning)]"
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                <span className="material-symbols-outlined !text-[15px] shrink-0">
                  {validation.is_ready
                    ? t("icon_verified", "verified")
                    : t("icon_info", "info")}
                </span>
                <span className="truncate">
                  {validation.is_ready
                    ? `${t(
                        "spoke_val_verified_banner",
                        "Live Probe Passed — Ready for External {Citizen} Test & Submission"
                      )}`
                    : `${validation.issues.length} ${t(
                        "spoke_health_issues_short",
                        "Attention Needed"
                      )}`}
                </span>
              </span>
              <span className="text-[10px] font-mono text-[var(--subtext)] shrink-0">
                {new Date(validation.checked_at).toLocaleTimeString()}
              </span>
            </div>
          )}

          {!validation.is_ready && validation.issues.length > 0 && (
            <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] flex flex-col gap-1.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-[var(--warning)] flex items-center gap-1.5">
                <span className="material-symbols-outlined !text-[15px]">
                  {t("icon_troubleshoot", "troubleshoot")}
                </span>
                <span>
                  {t(
                    "spoke_val_issues_hdr",
                    "Required Database & RLS Fixes Before Applying"
                  )}
                </span>
              </span>
              <div className="flex flex-col gap-1 text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                {validation.issues.map((iss, idx) => (
                  <div key={idx}>• {iss}</div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
          {t(
            "spoke_val_idle_desc",
            "Sanctuary OS connects externally using ONLY your public Publishable/Anon Key (zero elevated permissions) to verify all 64 Spoke tables, 220+ Row-Level Security policies, Data API grants, and write-protection boundaries prior to application."
          )}
        </p>
      )}

      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full">
        <ActionButton
          variant={validation?.is_ready ? "glass" : "accent"}
          icon={
            isValidating
              ? t("icon_sync", "sync")
              : validation?.is_ready
                ? t("icon_verified", "verified")
                : t("icon_network_check", "network_check")
          }
          label={
            isValidating
              ? t("spoke_val_probing_btn", "Validating Tables & RLS...")
              : validation?.is_ready
                ? t("spoke_val_revalidate_btn", "Re-Validate Database & RLS")
                : t("spoke_val_run_btn", "Validate Spoke Database & RLS")
          }
          disabled={!canValidate || Boolean(isValidating)}
          onClick={onValidate}
          className="flex-1 justify-center !py-2.5"
        />
        <ActionButton
          variant="glass"
          icon={t("icon_content_copy", "content_copy")}
          label={
            validation && !validation.is_ready
              ? t("spoke_health_btn_copy_sql", "Copy Upgrade & Repair SQL")
              : t("spoke_btn_copy_bootstrap_sql", "Copy Full schema.sql Bootstrap")
          }
          onClick={
            validation && !validation.is_ready
              ? handleCopyRepairOrBootstrap
              : onCopyBootstrapSql || handleCopyRepairOrBootstrap
          }
          className="flex-1 justify-center !py-2.5"
        />
        {sqlEditorUrl && (
          <ActionButton
            variant="glass"
            iconOnly
            icon={t("icon_open_in_new", "open_in_new")}
            tooltip={t("spoke_health_btn_open_sql_editor", "Open Supabase SQL Editor")}
            tooltipAlign="right"
            onClick={() => window.open(sqlEditorUrl, "_blank", "noopener,noreferrer")}
          />
        )}
      </div>
    </div>
  );
}

export function PartnerOnboardingChecklistCard({
  ticket,
  linkedGame,
  viewerRole,
  draftState,
  onTicketUpdated,
  onOpenDirectConnect,
  onConnectExternalUserPreview,
}: {
  ticket?: any | null;
  linkedGame?: any | null;
  viewerRole: "applicant" | "wayfinder" | "keeper";
  draftState?: {
    hasValidatedDb: boolean;
    hasAcceptedCovenants: boolean;
    hasCompletedDossier: boolean;
    validationReport?: SpokeApplicationValidationReport | null;
  };
  onTicketUpdated?: (updatedTicket: any) => void;
  onOpenDirectConnect?: () => void;
  onConnectExternalUserPreview?: () => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);
  const [updatingChecklist, setUpdatingChecklist] = useState(false);

  const model = computePartnerOnboardingModel({
    ticket,
    linkedGame,
    draftState,
  });

  const pApp = ticket?.metadata?.partner_application || {};
  const checklist = pApp.onboarding_checklist || {};
  const isFounderSide = viewerRole === "applicant" || viewerRole === "wayfinder";
  const canFounderEditStage4 =
    Boolean(ticket?.id) &&
    (model.onboardingStatus === "connected" ||
      model.onboardingStatus === "ready_for_live_review") &&
    isFounderSide;

  const getOwnerBadge = (owner: OnboardingOwnerSide) => {
    if (owner === "keepers") {
      return {
        icon: t("icon_admin_panel_settings", "admin_panel_settings"),
        label: t("keepers_title", "Keepers Core"),
        color: "text-[var(--warning)]",
      };
    }
    if (owner === "both") {
      return {
        icon: t("icon_handshake", "handshake"),
        label: t("spoke_onboard_owner_both", "Both Sides"),
        color: "text-[var(--success)]",
      };
    }
    return {
      icon: t("icon_explore", "explore"),
      label: t("spoke_onboard_owner_applicant", "Founding Wayfinder"),
      color: "text-[var(--accent)]",
    };
  };

  const handleToggleStage4Item = async (
    field:
      | "master_schema_configured"
      | "categories_and_branding_configured"
      | "moderation_team_ready",
    nextVal: boolean
  ) => {
    if (!ticket?.id || updatingChecklist) return;
    setUpdatingChecklist(true);
    try {
      const nextSchema =
        field === "master_schema_configured"
          ? nextVal
          : Boolean(checklist.master_schema_configured);
      const nextCats =
        field === "categories_and_branding_configured"
          ? nextVal
          : Boolean(checklist.categories_and_branding_configured);
      const nextMod =
        field === "moderation_team_ready"
          ? nextVal
          : Boolean(checklist.moderation_team_ready);

      const res = await updateFounderPartnerOnboardingProgress({
        ticketId: String(ticket.id),
        mode: "update_prelaunch_checklist",
        masterSchemaConfigured: nextSchema,
        categoriesAndBrandingConfigured: nextCats,
        moderationTeamReady: nextMod,
        readyForLiveReview:
          nextSchema && nextCats && nextMod
            ? Boolean(checklist.ready_for_live_review)
            : false,
      });
      if (res?.ticket) {
        onTicketUpdated?.(res.ticket);
      }
    } catch (err: any) {
      pushStatus(
        err?.message ||
          t("spoke_onboard_update_err", "Failed to update onboarding checklist."),
        "error"
      );
    } finally {
      setUpdatingChecklist(false);
    }
  };

  const handleRequestGoLiveReview = async (requestLive: boolean) => {
    if (!ticket?.id || updatingChecklist) return;
    setUpdatingChecklist(true);
    try {
      const res = await updateFounderPartnerOnboardingProgress({
        ticketId: String(ticket.id),
        mode: "update_prelaunch_checklist",
        masterSchemaConfigured: true,
        categoriesAndBrandingConfigured: true,
        moderationTeamReady: true,
        readyForLiveReview: requestLive,
      });
      if (res?.ticket) {
        onTicketUpdated?.(res.ticket);
      }
      pushStatus(
        requestLive
          ? t(
              "spoke_onboard_golive_requested_toast",
              "Pre-Launch setup marked complete! Keepers Core has been notified for final Go-Live review."
            )
          : t(
              "spoke_onboard_golive_withdrawn_toast",
              "Returned checklist to Pre-Launch Workspace Setup."
            ),
        "success"
      );
    } catch (err: any) {
      pushStatus(
        err?.message ||
          t("spoke_onboard_update_err", "Failed to update onboarding checklist."),
        "error"
      );
    } finally {
      setUpdatingChecklist(false);
    }
  };

  const waitingChip =
    model.waitingOn === "complete"
      ? {
          icon: t("icon_verified", "verified"),
          color: "text-[var(--success)]",
          label: t("spoke_onboard_chip_live", "Live Public Spoke"),
        }
      : model.waitingOn === "closed"
        ? {
            icon: t("icon_cancel", "cancel"),
            color: "text-[var(--danger)]",
            label: t("spoke_onboard_chip_closed", "Application Closed"),
          }
        : model.waitingOn === "keepers"
          ? {
              icon: t("icon_admin_panel_settings", "admin_panel_settings"),
              color: "text-[var(--warning)]",
              label: `${t("spoke_onboard_next_prefix", "Active:")} ${t(
                "keepers_title",
                "Keepers Core"
              )}`,
            }
          : {
              icon: t("icon_explore", "explore"),
              color: "text-[var(--accent)]",
              label: `${t("spoke_onboard_next_prefix", "Active:")} ${t(
                "spoke_onboard_owner_applicant",
                "Founding Wayfinder"
              )}`,
            };

  const renderCalloutMessage = () => {
    if (model.onboardingStatus === "draft") {
      return t(
        "spoke_onboard_callout_draft",
        "Complete Stage 1 below (run schema.sql, pass live DB & RLS validation, and submit your dossier). Both your team and Keepers Core share this live 5-stage checklist from application through public launch."
      );
    }
    if (model.onboardingStatus === "rejected") {
      return t(
        "spoke_onboard_callout_rejected",
        "This Partner Spoke application was closed. Review the Dossier Replies below for details from Keepers Core."
      );
    }
    if (model.onboardingStatus === "live") {
      return t(
        "spoke_onboard_callout_live",
        "Onboarding 100% Complete — This Partner Spoke is live on the global Sanctuary OS Hub directory for Desktop, Web, and Mobile PWA {Citizens}."
      );
    }
    if (model.onboardingStatus === "pending_review") {
      return viewerRole === "keeper"
        ? t(
            "spoke_onboard_callout_s2_keeper",
            "Keepers Core Action: Connect externally as a regular {Citizen} (user-only mode) to test live external operation, confirm DB/RLS validation, then approve to unlock Founder Direct Connect."
          )
        : t(
            "spoke_onboard_callout_s2_applicant",
            "Keepers Core is reviewing your dossier and testing your Spoke externally as a regular {Citizen} (zero special permissions). You will be notified here as soon as Direct Connect unlocks."
          );
    }
    if (model.onboardingStatus === "approved_awaiting_connect") {
      return viewerRole === "keeper"
        ? t(
            "spoke_onboard_callout_s3_keeper",
            "Waiting on Founding Wayfinder: Onboarding slot is provisioned. The Founder is minting and sealing their one-time spk_gw_... Gateway Token via Partner Direct Connect."
          )
        : t(
            "spoke_onboard_callout_s3_applicant",
            "Your Action: Application approved! Open Partner Direct Connect to seal your one-time spk_gw_... Gateway Token and mount your workspace in Pre-Launch Testing."
          );
    }
    if (model.onboardingStatus === "connected") {
      return viewerRole === "keeper"
        ? t(
            "spoke_onboard_callout_s4_keeper",
            "Pre-Launch Testing Active: Gateway Token is sealed. The Founding Wayfinder is configuring their Master Schema, categories, branding, and moderation team before requesting Go-Live review."
          )
        : t(
            "spoke_onboard_callout_s4_applicant",
            "Your Action (Pre-Launch Testing): Publish your Game Master Schema, categories, {Chameleon} aesthetics, and moderation team in Wayfinder Operations, then check off Stage 4 below to request Go-Live."
          );
    }
    return viewerRole === "keeper"
      ? t(
          "spoke_onboard_callout_s5_keeper",
          "Keepers Core Action: The Founding Wayfinder completed Pre-Launch Setup and requested Go-Live! Verify database health & Master Schema, then promote Launch Stage to Live Public Spoke."
        )
      : t(
          "spoke_onboard_callout_s5_applicant",
          "Waiting on Keepers Core: Your Pre-Launch Setup is marked complete! Keepers Core is running the final Go-Live check to switch your Spoke to Live Public Spoke."
        );
  };

  return (
    <UniversalGroup
      title={t(
        "spoke_onboard_checklist_group_title",
        "Shared Partner Onboarding Guide & Live Checklist"
      )}
      icon={t("icon_checklist", "checklist")}
      headerAction={
        <div className="flex items-center gap-1.5 ml-auto">
          <span className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_task_alt", "task_alt")}
            </span>
            <span>
              {model.completedCount}/{model.totalCount}
            </span>
          </span>
          <span className={VAULT_CHIP_CLASS}>
            <span className={`material-symbols-outlined !text-[12px] ${waitingChip.color}`}>
              {waitingChip.icon}
            </span>
            <span className={waitingChip.color}>{waitingChip.label}</span>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-3 w-full">
        {/* Shared Status Callout Banner */}
        <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--accent)_22%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
              {t("icon_sync_alt", "sync_alt")}
            </span>
            <p className="text-xs font-medium text-[var(--text)] leading-relaxed m-0">
              {renderCalloutMessage()}
            </p>
          </div>
          {isFounderSide &&
            model.onboardingStatus === "approved_awaiting_connect" &&
            onOpenDirectConnect && (
              <ActionButton
                variant="accent"
                icon={t("icon_link", "link")}
                label={t("spoke_direct_connect_open_btn", "Direct Connect Spoke")}
                onClick={onOpenDirectConnect}
                className="shrink-0 justify-center"
              />
            )}
          {viewerRole === "keeper" &&
            !model.externalUserTestVerified &&
            onConnectExternalUserPreview && (
              <ActionButton
                variant="accent"
                icon={t("icon_person_check", "person_check")}
                label={t(
                  "spoke_preview_connect_user_btn",
                  "Connect as {Citizen} (User Mode)"
                )}
                onClick={onConnectExternalUserPreview}
                className="shrink-0 justify-center"
              />
            )}
        </div>

        {/* 5 Synchronized Bilateral Stages */}
        <div className="flex flex-col gap-2.5 w-full">
          {model.stages.map((stage) => {
            const ownerMeta = getOwnerBadge(stage.owner);
            const isCurrent = stage.stageNumber === model.currentStageNumber && stage.status !== "done";
            const isDone = stage.status === "done";

            return (
              <div
                key={stage.id}
                className={`rounded-2xl p-3.5 glass-panel border transition-all flex flex-col gap-2.5 ${
                  isCurrent
                    ? "border-[color-mix(in_srgb,var(--accent)_42%,transparent)]"
                    : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0 ${
                        isDone
                          ? "text-[var(--success)]"
                          : isCurrent
                            ? "text-[var(--accent)]"
                            : "text-[var(--subtext)] opacity-70"
                      }`}
                    >
                      <span className="material-symbols-outlined !text-[17px]">
                        {isDone
                          ? t("icon_check_circle", "check_circle")
                          : t(`icon_${stage.icon}`, stage.icon)}
                      </span>
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-black text-[var(--text)] leading-snug truncate">
                        {t(stage.titleKey, stage.titleFallback)}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 truncate">
                        {t(stage.subtitleKey, stage.subtitleFallback)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto shrink-0">
                    <span className={VAULT_CHIP_CLASS}>
                      <span
                        className={`material-symbols-outlined !text-[12px] ${ownerMeta.color}`}
                      >
                        {ownerMeta.icon}
                      </span>
                      <span className={ownerMeta.color}>{ownerMeta.label}</span>
                    </span>
                    <span className={VAULT_CHIP_CLASS}>
                      <span
                        className={`material-symbols-outlined !text-[12px] ${
                          isDone
                            ? "text-[var(--success)]"
                            : isCurrent
                              ? "text-[var(--accent)]"
                              : "text-[var(--subtext)]"
                        }`}
                      >
                        {isDone
                          ? t("icon_verified", "verified")
                          : isCurrent
                            ? t("icon_pending_actions", "pending_actions")
                            : t("icon_schedule", "schedule")}
                      </span>
                      <span
                        className={
                          isDone
                            ? "text-[var(--success)]"
                            : isCurrent
                              ? "text-[var(--accent)]"
                              : "text-[var(--subtext)]"
                        }
                      >
                        {isDone
                          ? t("spoke_onboard_status_done", "Complete")
                          : isCurrent
                            ? t("spoke_onboard_status_active", "In Progress")
                            : t("pending", "Pending")}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Stage Checklist Items */}
                <div className="flex flex-col gap-1.5 pt-1 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                  {stage.items.map((item) => {
                    const itemOwner = getOwnerBadge(item.owner);
                    const isInteractive =
                      canFounderEditStage4 && Boolean(item.interactiveToggleKey);
                    const toggleChecked =
                      item.interactiveToggleKey === "moderation_team_ready"
                        ? Boolean(checklist.moderation_team_ready)
                        : item.done;

                    return (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-start justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          {isInteractive && item.interactiveToggleKey ? (
                            <GlassCheckbox
                              checked={toggleChecked}
                              onChange={(val) =>
                                void handleToggleStage4Item(
                                  item.interactiveToggleKey!,
                                  val
                                )
                              }
                              variant="accent"
                              size="sm"
                              className="mt-0.5 shrink-0"
                              ariaLabel={t(item.labelKey, item.labelFallback)}
                            />
                          ) : (
                            <span
                              className={`material-symbols-outlined !text-[16px] shrink-0 mt-0.5 ${
                                item.done
                                  ? "text-[var(--success)]"
                                  : isCurrent
                                    ? "text-[var(--accent)]"
                                    : "text-[var(--subtext)] opacity-50"
                              }`}
                            >
                              {item.done
                                ? t("icon_check_circle", "check_circle")
                                : t(
                                    "icon_radio_button_unchecked",
                                    "radio_button_unchecked"
                                  )}
                            </span>
                          )}
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span
                              className={`text-xs font-bold leading-snug ${
                                item.done
                                  ? "text-[var(--text)]"
                                  : "text-[var(--text)] opacity-90"
                              }`}
                            >
                              {t(item.labelKey, item.labelFallback)}
                            </span>
                            <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 leading-relaxed">
                              {t(item.descKey, item.descFallback)}
                            </span>
                          </div>
                        </div>

                        <span className={`${VAULT_CHIP_CLASS} shrink-0 ml-auto`}>
                          <span
                            className={`material-symbols-outlined !text-[11px] ${itemOwner.color}`}
                          >
                            {itemOwner.icon}
                          </span>
                          <span className={itemOwner.color}>{itemOwner.label}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Stage 4 Founder Go-Live Sign-Off Action */}
                {stage.stageNumber === 4 && canFounderEditStage4 && (
                  <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--subtext)]">
                      {model.onboardingStatus === "ready_for_live_review"
                        ? t(
                            "spoke_onboard_s4_sent_hint",
                            "Go-Live Review requested! Keepers Core has been alerted."
                          )
                        : t(
                            "spoke_onboard_s4_ready_hint",
                            "Check all 3 Pre-Launch items above to notify Keepers Core that your workspace is ready to go live."
                          )}
                    </span>
                    {model.onboardingStatus === "ready_for_live_review" ? (
                      <ActionButton
                        variant="glass"
                        icon={t("icon_undo", "undo")}
                        label={t(
                          "spoke_onboard_withdraw_golive_btn",
                          "Return to Pre-Launch Setup"
                        )}
                        disabled={updatingChecklist}
                        onClick={() => void handleRequestGoLiveReview(false)}
                        className="shrink-0 justify-center"
                      />
                    ) : (
                      <ActionButton
                        variant="accent"
                        icon={
                          updatingChecklist
                            ? t("icon_sync", "sync")
                            : t("icon_rocket_launch", "rocket_launch")
                        }
                        label={t(
                          "spoke_onboard_request_golive_btn",
                          "Mark Pre-Launch Ready & Request Go-Live"
                        )}
                        disabled={
                          updatingChecklist ||
                          !checklist.master_schema_configured ||
                          !checklist.categories_and_branding_configured ||
                          !checklist.moderation_team_ready
                        }
                        onClick={() => void handleRequestGoLiveReview(true)}
                        className="shrink-0 justify-center"
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </UniversalGroup>
  );
}
