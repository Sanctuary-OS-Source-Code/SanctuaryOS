import { useCallback, useEffect, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  VAULT_CHIP_CLASS,
  handleOpenUrl,
} from "../shared";
import {
  SidePanelHeroCard,
  SidePanelPillToggle,
  StatBox,
  UniversalGroup,
  UniversalInput,
  UniversalTextArea,
} from "../components/universal/UniversalLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { formatSanctuaryDate } from "../utils/dateUtils";
import {
  fetchMfaSecurityState,
  getPasskeyDeviceLabel,
  isNativeLocalPasskeySupported,
  registerFidoPasskey,
} from "../utils/passkeyUtils";
import { getScopeMetaForRole, sanitizeRoleScopesForRole } from "../utils/roleScopes";
import {
  fetchMySpokeStaffApplicationState,
  MySpokeStaffApplicationState,
  reviewSpokeStaffApplication,
  SpokeStaffApplication,
  SpokeStaffTargetRole,
  submitSpokeStaffApplication,
  withdrawMySpokeStaffApplication,
} from "../utils/spokeStaffApplicationsClient";

const ROLE_RANKS: Record<string, number> = {
  citizen: 0,
  mason: 1,
  architect: 2,
  core_dev: 2,
  senior_architect: 3,
  oversight: 4,
  wayfinder: 5,
  admin: 6,
};

function getRoleRank(role?: string | null): number {
  return ROLE_RANKS[String(role || "citizen").trim().toLowerCase()] ?? 0;
}

function ScopeSelectorGrid({
  role,
  scopes,
  onChange,
  t,
}: {
  role: SpokeStaffTargetRole;
  scopes: string[] | null;
  onChange: (next: string[] | null) => void;
  t: (k: string, f?: string) => string;
}) {
  const scopeMetaOptions = getScopeMetaForRole(role);
  if (scopeMetaOptions.length === 0) return null;
  const isScopedMode = Array.isArray(scopes) && scopes.length > 0;

  return (
    <div className="flex flex-col gap-3 w-full">
      <SidePanelPillToggle
        label={t("role_scope_full_tier_access", "Full Tier Access (All Suites)")}
        checked={!isScopedMode}
        onChange={(fullAccess: boolean) => {
          if (fullAccess) {
            onChange(null);
          } else {
            onChange([scopeMetaOptions[0].id]);
          }
        }}
        icon={t("icon_all_inclusive", "all_inclusive")}
        variant="accent"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
        {scopeMetaOptions.map((scopeItem) => {
          const isChecked = !isScopedMode || scopes!.includes(scopeItem.id);
          const toggleScope = () => {
            const nextChecked = !isChecked;
            if (!isScopedMode) {
              if (nextChecked) return;
              const remaining = scopeMetaOptions
                .map((s) => s.id)
                .filter((id) => id !== scopeItem.id);
              onChange(remaining.length > 0 ? remaining : [scopeItem.id]);
              return;
            }
            const current = new Set(scopes || []);
            if (nextChecked) {
              current.add(scopeItem.id);
            } else {
              current.delete(scopeItem.id);
            }
            if (current.size === 0 || current.size === scopeMetaOptions.length) {
              onChange(null);
            } else {
              onChange(Array.from(current));
            }
          };
          return (
            <button
              key={scopeItem.id}
              type="button"
              role="switch"
              aria-checked={isChecked}
              onClick={toggleScope}
              className={`p-2.5 rounded-xl glass-surface border transition-all flex items-center justify-between gap-2.5 cursor-pointer select-none text-left ${
                isChecked
                  ? "border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                  : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-75 hover:opacity-100 hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div
                  className={`w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 transition-colors ${
                    isChecked ? "text-[var(--accent)]" : "text-[var(--subtext)]"
                  }`}
                >
                  <span className="material-symbols-outlined !text-[15px]">
                    {t(`icon_${scopeItem.icon}`, scopeItem.icon)}
                  </span>
                </div>
                <span
                  className={`text-xs font-bold leading-snug truncate ${
                    isChecked ? "text-[var(--text)]" : "text-[var(--subtext)]"
                  }`}
                >
                  {t(scopeItem.key, scopeItem.fallbackLabel)}
                </span>
              </div>
              <div
                className={`sa-glass-toggle shrink-0 ${isChecked ? "is-on" : ""}`}
                style={{ "--toggle-accent": "var(--accent)" } as React.CSSProperties}
              >
                <div className="sa-glass-toggle-thumb" />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SpokeStaffApplicationCard({
  app,
  onSelect,
}: {
  app: SpokeStaffApplication;
  onSelect: (app: SpokeStaffApplication) => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((state) => state.dateFormat);
  const isOversightTarget = app.target_role === "oversight";
  const isPending = app.status === "pending";
  const isApproved = app.status === "approved";
  const standing = app.standing_snapshot || {};
  const roleLabel = isOversightTarget
    ? t("role_oversight", "OVERSIGHT")
    : t("role_architect", "ARCHITECT");

  return (
    <UniversalCard
      layout="vertical"
      statusColor={
        isPending
          ? isOversightTarget
            ? "var(--warning)"
            : "var(--accent)"
          : isApproved
            ? "var(--success)"
            : undefined
      }
      icon={
        isOversightTarget
          ? t("icon_admin_panel_settings", "admin_panel_settings")
          : t("icon_engineering", "engineering")
      }
      bannerTopLabel={roleLabel}
      bannerTopRightLabel={formatSanctuaryDate(app.created_at, dateFormat)}
      title={
        app.applicant_username
          ? `@${app.applicant_username}`
          : app.applicant_profile_id.slice(0, 8)
      }
      subtitle={app.availability || t("staff_app_default_avail", "Part-Time")}
      onClick={() => onSelect(app)}
      badges={
        <>
          <span className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
              {t("icon_passkey", "passkey")}
            </span>
            <span className="text-[var(--success)]">
              {t("staff_app_fido_chip", "FIDO2")}
            </span>
          </span>
          {standing.is_verified_mason && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_verified", "verified")}
              </span>
              <span className="text-[var(--success)]">
                {t("term_mason", "{Mason}")}
              </span>
            </span>
          )}
          <span className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_tune", "tune")}
            </span>
            <span>
              {Array.isArray(app.preferred_scopes) && app.preferred_scopes.length > 0
                ? `${app.preferred_scopes.length} ${t("role_scope_selected_suffix", "Suites")}`
                : t("role_scope_unrestricted", "All Suites")}
            </span>
          </span>
        </>
      }
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-75">
            {app.status === "approved"
              ? t("approved", "Approved")
              : app.status === "rejected"
                ? t("rejected", "Rejected")
                : t("pending", "Pending")}
          </span>
          <span className="text-[10px] font-black text-[var(--accent)] flex items-center gap-1">
            {isPending ? t("staff_app_review_cta", "Review Dossier") : t("btn_view", "View")}
            <span className="material-symbols-outlined !text-[12px]">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed">
        {app.experience_summary}
      </p>
    </UniversalCard>
  );
}

export function SpokeStaffApplicationSidePanel({
  isOpen,
  onClose,
  initialTargetRole,
  onSubmitted,
  backdropZ = "z-[122000]",
  panelZ = "z-[122001]",
}: {
  isOpen: boolean;
  onClose: () => void;
  initialTargetRole?: SpokeStaffTargetRole;
  onSubmitted?: () => void;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const userRole = useStore((state) => state.userRole);
  const pushStatus = useStore((state) => state.pushStatus);

  const [loading, setLoading] = useState(false);
  const [appState, setAppState] = useState<MySpokeStaffApplicationState | null>(null);
  const [targetRole, setTargetRole] = useState<SpokeStaffTargetRole>(
    initialTargetRole || "architect"
  );
  const [preferredScopes, setPreferredScopes] = useState<string[] | null>(null);
  const [availability, setAvailability] = useState("Part-Time (5–15 hrs/wk)");
  const [experienceSummary, setExperienceSummary] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [ageCovenantAttested, setAgeCovenantAttested] = useState(false);
  const [confidentialityAttested, setConfidentialityAttested] = useState(false);

  const [passkeyEnrolled, setPasskeyEnrolled] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState(() => getPasskeyDeviceLabel());
  const [passkeyPassword, setPasskeyPassword] = useState("");
  const [enrollingPasskey, setEnrollingPasskey] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const currentRank = getRoleRank(userRole);
  const canApplyArchitect =
    currentRank < getRoleRank("architect") &&
    Boolean(appState?.accepting_architect_applications ?? true);
  const canApplyOversight =
    currentRank < getRoleRank("oversight") &&
    Boolean(appState?.accepting_oversight_applications ?? false);

  const activeRoleApp =
    appState?.my_applications?.find(
      (a) => a.target_role === targetRole && a.status !== "withdrawn"
    ) || null;

  const hydrateState = useCallback(async () => {
    if (!isOpen || !session?.user?.id) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const [remote, mfa] = await Promise.all([
        fetchMySpokeStaffApplicationState().catch(() => null),
        fetchMfaSecurityState().catch(() => null),
      ]);
      setAppState(remote);
      setPasskeyEnrolled(Boolean(remote?.passkey_enrolled || mfa?.hasPasskey || mfa?.hasTotp));

      let resolvedRole: SpokeStaffTargetRole = initialTargetRole || "architect";
      if (!initialTargetRole && remote) {
        if (
          (getRoleRank(userRole) >= getRoleRank("architect") ||
            !remote.accepting_architect_applications) &&
          remote.accepting_oversight_applications &&
          getRoleRank(userRole) < getRoleRank("oversight")
        ) {
          resolvedRole = "oversight";
        }
      }
      setTargetRole(resolvedRole);

      const existing = remote?.my_applications?.find(
        (a) => a.target_role === resolvedRole && a.status !== "withdrawn"
      );
      if (existing) {
        setPreferredScopes(existing.preferred_scopes || null);
        setAvailability(existing.availability || "Part-Time (5–15 hrs/wk)");
        setExperienceSummary(existing.experience_summary || "");
        setPortfolioUrl(existing.portfolio_url || "");
        setAgeCovenantAttested(Boolean(existing.age_covenant_attested));
        setConfidentialityAttested(Boolean(existing.confidentiality_attested));
      }
    } finally {
      setLoading(false);
    }
  }, [isOpen, session?.user?.id, initialTargetRole, userRole]);

  useEffect(() => {
    void hydrateState();
  }, [hydrateState]);

  const handleSelectTargetRole = (nextRole: SpokeStaffTargetRole) => {
    setTargetRole(nextRole);
    setErrorMsg("");
    const existing = appState?.my_applications?.find(
      (a) => a.target_role === nextRole && a.status !== "withdrawn"
    );
    setPreferredScopes(
      existing ? sanitizeRoleScopesForRole(nextRole, existing.preferred_scopes) : null
    );
    if (existing) {
      setAvailability(existing.availability || "Part-Time (5–15 hrs/wk)");
      setExperienceSummary(existing.experience_summary || "");
      setPortfolioUrl(existing.portfolio_url || "");
    }
  };

  const handleEnrollInlinePasskey = async () => {
    setErrorMsg("");
    setEnrollingPasskey(true);
    try {
      const res = await registerFidoPasskey(
        passkeyLabel.trim() || getPasskeyDeviceLabel(),
        { currentPassword: passkeyPassword }
      );
      if (res.error) throw res.error;
      setPasskeyEnrolled(true);
      setPasskeyPassword("");
      pushStatus(
        t("mason_apply_passkey_ready_toast", "Zero-PII FIDO2 Hardware Passkey enrolled!"),
        "success"
      );
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          t("mason_apply_passkey_err", "Failed to enroll FIDO2 Passkey. Check your password and try again.")
      );
    } finally {
      setEnrollingPasskey(false);
    }
  };

  const isSelectedRoleOpen =
    targetRole === "architect" ? canApplyArchitect : canApplyOversight;

  const handleSubmit = async () => {
    setErrorMsg("");
    if (!isSelectedRoleOpen) {
      setErrorMsg(
        t(
          "staff_app_err_closed",
          "Applications for this clearance tier are currently Invite-Only on this workspace."
        )
      );
      return;
    }
    if (!passkeyEnrolled) {
      setErrorMsg(
        t(
          "mason_apply_err_passkey_needed",
          "Enroll a Zero-PII FIDO2 Passkey in Step 1 before submitting your application."
        )
      );
      return;
    }
    if (experienceSummary.trim().length < 12) {
      setErrorMsg(
        t(
          "staff_app_err_summary_min",
          "Briefly summarize your modding, triage, or moderation background (at least 12 characters)."
        )
      );
      return;
    }
    if (!ageCovenantAttested || !confidentialityAttested) {
      setErrorMsg(
        t(
          "staff_app_err_covenants",
          "Confirm both the 18+ Clearance Covenant and Staff Confidentiality Covenant before submitting."
        )
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitSpokeStaffApplication({
        targetRole,
        preferredScopes,
        availability,
        experienceSummary: experienceSummary.trim(),
        portfolioUrl: portfolioUrl.trim() || undefined,
        ageCovenantAttested,
        confidentialityAttested,
      });
      pushStatus(
        t(
          "staff_app_submitted_toast",
          "Zero-PII Spoke Staff application submitted for review!"
        ),
        "success"
      );
      onSubmitted?.();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || t("staff_app_submit_err", "Failed to submit staff application."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    if (!activeRoleApp?.id) return;
    setWithdrawing(true);
    setErrorMsg("");
    try {
      await withdrawMySpokeStaffApplication(activeRoleApp.id);
      pushStatus(t("staff_app_withdrawn_toast", "Pending staff application withdrawn."), "info");
      onSubmitted?.();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || t("mason_apply_withdraw_err", "Failed to withdraw application."));
    } finally {
      setWithdrawing(false);
    }
  };

  const standing = appState?.standing_snapshot || {};

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      backdropZ={backdropZ}
      panelZ={panelZ}
      widthClass="w-[94vw] md:w-[760px] lg:w-[820px]"
      title={t("staff_app_drawer_title", "Spoke Staff Clearance Application")}
      subtitle={t(
        "staff_app_drawer_subtitle",
        "Zero-PII FIDO2 Hardware Seal, Domain Role Scopes & Automated Spoke Standing"
      )}
      icon={t("icon_admin_panel_settings", "admin_panel_settings")}
      headerActions={
        currentRank >= Math.max(getRoleRank("architect"), getRoleRank("oversight")) ? undefined : (
          <PanelHeaderGroup>
            {activeRoleApp?.status === "pending" && (
              <PanelHeaderButton
                icon={t("icon_cancel", "cancel")}
                variant="danger"
                tooltip={
                  withdrawing
                    ? t("loading", "Loading...")
                    : t("mason_apply_btn_withdraw", "Withdraw Application")
                }
                disabled={withdrawing || submitting}
                onClick={handleWithdraw}
              />
            )}
            <PanelHeaderButton
              icon={t("icon_check", "check")}
              variant="success"
              tooltip={
                submitting
                  ? t("loading", "Loading...")
                  : activeRoleApp?.status === "pending"
                    ? t("staff_app_btn_update", "Update Application")
                    : t("mason_apply_btn_submit", "Submit Zero-PII Application")
              }
              disabled={submitting || loading || !isSelectedRoleOpen}
              onClick={handleSubmit}
            />
          </PanelHeaderGroup>
        )
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={t("icon_engineering", "engineering")}
          overline={t("staff_app_hero_overline", "Zero-PII Community Governance")}
          title={t("staff_app_hero_title", "Join Your Workspace Moderation & Curation Team")}
          subtitle={t(
            "staff_app_hero_sub",
            "Separated 100% from Support Tickets — apply with your FIDO2 Hardware Passkey, preferred Domain Role Scopes, and server-verified Spoke Standing with zero real-world PII."
          )}
          variant="accent"
        />

        {activeRoleApp?.status === "rejected" && activeRoleApp.review_notes && (
          <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] flex items-start gap-3">
            <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
              {t("icon_rate_review", "rate_review")}
            </span>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-black uppercase tracking-wider text-[var(--warning)]">
                {t("staff_app_prev_feedback", "Reviewer Feedback")}
              </span>
              <p className="text-xs text-[var(--text)] leading-relaxed m-0">
                {activeRoleApp.review_notes}
              </p>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--danger)_38%,transparent)] flex items-center gap-3">
            <span className="material-symbols-outlined !text-[18px] text-[var(--danger)] shrink-0">
              {t("icon_error", "error")}
            </span>
            <p className="text-xs font-bold text-[var(--danger)] m-0 leading-relaxed">
              {errorMsg}
            </p>
          </div>
        )}

        {currentRank >= Math.max(getRoleRank("architect"), getRoleRank("oversight")) ? (
          <UniversalGroup
            icon={t("icon_verified_user", "verified_user")}
            title={t("staff_app_outranks_title", "Higher Clearance Already Active")}
            subtitle={t(
              "staff_app_outranks_sub",
              "Your current workspace role already outranks all open Spoke staff application tiers."
            )}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <StatBox
                label={t("staff_app_standing_role", "Assigned Role")}
                value={String(userRole || "Wayfinder")}
                icon={t("icon_admin_panel_settings", "admin_panel_settings")}
                iconColorClass="text-[var(--success)]"
              />
              <StatBox
                label={t("mason_apply_auth_assurance", "Authentication Seal")}
                value={
                  passkeyEnrolled
                    ? t("mason_apply_fido2_verified_val", "FIDO2 Public-Key Bound")
                    : t("mason_apply_passkey_missing", "Enrollment Required")
                }
                icon={t("icon_passkey", "passkey")}
                iconColorClass={passkeyEnrolled ? "text-[var(--success)]" : "text-[var(--warning)]"}
              />
            </div>
          </UniversalGroup>
        ) : (
        <>
        {/* TARGET CLEARANCE TIER */}
        <UniversalGroup
          title={t("staff_app_select_tier_title", "Target Clearance Tier")}
          icon={t("icon_badge", "badge")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
            <DashboardStatTile
              variant="filter"
              isActive={targetRole === "architect"}
              icon={t("icon_engineering", "engineering")}
              label={t("role_architect", "ARCHITECT")}
              value={
                currentRank >= getRoleRank("architect")
                  ? t("staff_app_already_held", "Already Unlocked")
                  : appState?.accepting_architect_applications ?? true
                    ? t("staff_recruiting_open", "Recruiting Open")
                    : t("staff_recruiting_closed", "Invite-Only")
              }
              onClick={() => handleSelectTargetRole("architect")}
            />
            <DashboardStatTile
              variant="filter"
              isActive={targetRole === "oversight"}
              icon={t("icon_admin_panel_settings", "admin_panel_settings")}
              label={t("role_oversight", "OVERSIGHT")}
              value={
                currentRank >= getRoleRank("oversight")
                  ? t("staff_app_already_held", "Already Unlocked")
                  : appState?.accepting_oversight_applications
                    ? t("staff_recruiting_open", "Recruiting Open")
                    : t("staff_recruiting_closed", "Invite-Only")
              }
              onClick={() => handleSelectTargetRole("oversight")}
            />
          </div>
        </UniversalGroup>

        {/* STEP 1: FIDO2 PASSKEY */}
        <UniversalGroup
          title={t("mason_apply_step1_title", "Hardware FIDO2 Passkey Seal")}
          icon={t("icon_passkey", "passkey")}
          headerAction={
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  passkeyEnrolled ? "text-[var(--success)]" : "text-[var(--warning)]"
                }`}
              >
                {passkeyEnrolled ? t("icon_verified", "verified") : t("icon_lock_open", "lock_open")}
              </span>
              <span className={passkeyEnrolled ? "text-[var(--success)]" : "text-[var(--warning)]"}>
                {passkeyEnrolled
                  ? t("mason_apply_passkey_active", "Passkey Enrolled")
                  : t("mason_apply_passkey_missing", "Enrollment Required")}
              </span>
            </span>
          }
        >
          {passkeyEnrolled ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <StatBox
                label={t("mason_apply_auth_assurance", "Authentication Seal")}
                value={t("mason_apply_fido2_verified_val", "FIDO2 Public-Key Bound")}
                icon={t("icon_key", "key")}
                iconColorClass="text-[var(--success)]"
              />
              <StatBox
                label={t("mason_apply_pii_exposure", "Personal Data Stored")}
                value={t("mason_apply_zero_pii_val", "Zero Biometrics / Zero PII")}
                icon={t("icon_visibility_off", "visibility_off")}
                iconColorClass="text-[var(--accent)]"
              />
            </div>
          ) : isNativeLocalPasskeySupported() ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <UniversalInput
                label={t("passkey_device_label", "Passkey Label")}
                value={passkeyLabel}
                onChange={setPasskeyLabel}
                placeholder={t("passkey_device_ph", "Desktop Rig")}
              />
              <UniversalInput
                label={t("current_password", "Current Account Password")}
                type="password"
                value={passkeyPassword}
                onChange={setPasskeyPassword}
                placeholder={t("enter_current_password_ph", "Confirm account password...")}
              />
              <div className="sm:col-span-2">
                <ActionButton
                  variant="accent"
                  className="w-full"
                  icon={t("icon_fingerprint", "fingerprint")}
                  label={
                    enrollingPasskey
                      ? t("loading", "Loading...")
                      : t("mason_apply_btn_enroll_passkey", "Enroll FIDO2 Hardware Passkey")
                  }
                  disabled={enrollingPasskey}
                  onClick={handleEnrollInlinePasskey}
                />
              </div>
            </div>
          ) : (
            <p className="text-xs font-bold text-[var(--warning)] m-0">
              {t(
                "mason_apply_passkey_companion_hint",
                "On Linux / SteamOS, enroll a Passkey once from your Phone or Desktop Web Browser in Account Security, then refresh this drawer."
              )}
            </p>
          )}
        </UniversalGroup>

        {/* STEP 2: AUTO-ATTACHED ZERO-PII SPOKE STANDING */}
        <UniversalGroup
          title={t("staff_app_standing_heading", "Auto-Attached Zero-PII Spoke Standing")}
          icon={t("icon_fact_check", "fact_check")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StatBox
              label={t("identities_role_label", "Current Role")}
              value={String(standing.current_spoke_role || userRole || "citizen").toUpperCase()}
              icon={t("icon_person", "person")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("staff_app_tenure_label", "Spoke Tenure")}
              value={`${Number(standing.account_tenure_days || 0)}d`}
              icon={t("icon_calendar_today", "calendar_today")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("staff_app_standing_record", "Conduct Record")}
              value={
                standing.clean_ban_record !== false
                  ? t("status_healthy", "Clean")
                  : t("status_restricted", "Restricted")
              }
              icon={t("icon_verified_user", "verified_user")}
              iconColorClass={
                standing.clean_ban_record !== false
                  ? "text-[var(--success)]"
                  : "text-[var(--danger)]"
              }
            />
            <StatBox
              label={t("staff_app_catalog_footprint", "Catalog Footprint")}
              value={`${Number(standing.published_mods_count || 0) + Number(standing.published_assets_count || 0)}`}
              icon={t("icon_deployed_code", "deployed_code")}
              iconColorClass="text-[var(--success)]"
            />
          </div>
        </UniversalGroup>

        {/* STEP 3: DOMAIN ROLE SCOPES & BACKGROUND */}
        <UniversalGroup
          title={t("identity_role_scopes_label", "Preferred Domain Role Scopes")}
          icon={t("icon_tune", "tune")}
        >
          <ScopeSelectorGrid
            role={targetRole}
            scopes={preferredScopes}
            onChange={setPreferredScopes}
            t={t}
          />
        </UniversalGroup>

        <UniversalGroup
          title={t("staff_app_background_heading", "Availability & Triage Experience")}
          icon={t("icon_work", "work")}
        >
          <div className="flex flex-col gap-3.5 w-full">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                  {t("landing_keeper_availability_label", "Weekly Availability")}
                </span>
                <CustomDropdown
                  disableTint={true}
                  value={availability}
                  onChange={(v: string[]) =>
                    setAvailability(v[0] || "Part-Time (5–15 hrs/wk)")
                  }
                  options={[
                    {
                      id: "Core Team (15+ hrs/wk)",
                      label: t("landing_keeper_avail_core", "Core Team (15+ hrs/wk)"),
                    },
                    {
                      id: "Part-Time (5–15 hrs/wk)",
                      label: t("landing_keeper_avail_part", "Part-Time (5–15 hrs/wk)"),
                    },
                    {
                      id: "Advisory / Triage (2–5 hrs/wk)",
                      label: t("landing_keeper_avail_advisory", "Advisory / Triage (2–5 hrs/wk)"),
                    },
                  ]}
                />
              </div>

              <UniversalInput
                label={t("mason_apply_portfolio_url_label", "GitHub / Creator / Profile HTTPS URL (Optional)")}
                value={portfolioUrl}
                onChange={setPortfolioUrl}
                placeholder="https://..."
              />
            </div>

            <UniversalTextArea
              label={t("staff_app_experience_label", "Modding, Conflict Triage & Moderation Background *")}
              value={experienceSummary}
              onChange={setExperienceSummary}
              rows={4}
              placeholder={t(
                "staff_app_experience_ph",
                "Describe your familiarity with this game engine's load orders, conflict triage, or community moderation (never include real names or personal emails)..."
              )}
            />
          </div>
        </UniversalGroup>

        {/* STEP 4: COVENANTS */}
        <UniversalGroup
          title={t("staff_app_covenants_heading", "Spoke Staff Covenants")}
          icon={t("icon_gavel", "gavel")}
        >
          <div className="flex flex-col gap-3 w-full">
            <SidePanelPillToggle
              label={t(
                "staff_app_attest_18_plus_title",
                "18+ Clearance & Active Hardware FIDO2 Passkey"
              )}
              description={t(
                "staff_app_attest_18_plus",
                "I confirm I am 18+ years of age and hold an active hardware FIDO2 Passkey on this account."
              )}
              checked={ageCovenantAttested}
              onChange={setAgeCovenantAttested}
              icon={t("icon_verified_user", "verified_user")}
              variant="accent"
            />
            <SidePanelPillToggle
              label={t(
                "staff_app_attest_confidentiality_title",
                "Zero-PII Privacy & Impartial Triage Covenant"
              )}
              description={t(
                "staff_app_attest_confidentiality",
                "I agree to uphold Zero-PII Citizen privacy, impartial triage, and permanent Audit Ledger accountability."
              )}
              checked={confidentialityAttested}
              onChange={setConfidentialityAttested}
              icon={t("icon_policy", "policy")}
              variant="success"
            />

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              {activeRoleApp?.status === "pending" && (
                <ActionButton
                  variant="danger"
                  icon={t("icon_cancel", "cancel")}
                  label={
                    withdrawing
                      ? t("loading", "Loading...")
                      : t("mason_apply_btn_withdraw", "Withdraw Application")
                  }
                  disabled={withdrawing || submitting}
                  onClick={handleWithdraw}
                />
              )}
              <ActionButton
                variant="accent"
                icon={t("icon_verified_user", "verified_user")}
                label={
                  submitting
                    ? t("loading", "Loading...")
                    : activeRoleApp?.status === "pending"
                      ? t("staff_app_btn_update", "Update Application")
                      : t("mason_apply_btn_submit", "Submit Zero-PII Application")
                }
                disabled={submitting || loading || !isSelectedRoleOpen}
                onClick={handleSubmit}
              />
            </div>
          </div>
        </UniversalGroup>
        </>
        )}
      </div>
    </SidePanel>
  );
}

export function SpokeStaffApplicationReviewSidePanel({
  application,
  isOpen,
  onClose,
  onReviewed,
  backdropZ = "z-[122600]",
  panelZ = "z-[122601]",
}: {
  application: SpokeStaffApplication | null;
  isOpen: boolean;
  onClose: () => void;
  onReviewed?: () => void;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((state) => state.pushStatus);

  const [grantedScopes, setGrantedScopes] = useState<string[] | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");
  const [busyDecision, setBusyDecision] = useState<"approve" | "reject" | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setGrantedScopes(
      application
        ? sanitizeRoleScopesForRole(
            application.target_role,
            application.approved_scopes ?? application.preferred_scopes
          )
        : null
    );
    setReviewNotes(application?.review_notes || "");
    setErrorMsg("");
    setBusyDecision(null);
  }, [application]);

  if (!application) return null;

  const isPending = application.status === "pending";
  const standing = application.standing_snapshot || {};
  const roleLabel =
    application.target_role === "oversight"
      ? t("role_oversight", "OVERSIGHT")
      : t("role_architect", "ARCHITECT");

  const handleDecision = async (decision: "approve" | "reject") => {
    setErrorMsg("");
    if (decision === "reject" && reviewNotes.trim().length < 3) {
      setErrorMsg(
        t("mason_review_err_reject_reason", "Provide a short feedback note for the applicant.")
      );
      return;
    }
    setBusyDecision(decision);
    try {
      await reviewSpokeStaffApplication({
        applicationId: application.id,
        decision,
        approvedScopes: grantedScopes,
        reviewNotes: reviewNotes.trim() || undefined,
      });
      pushStatus(
        decision === "approve"
          ? t("staff_review_approved_toast", "Staff clearance granted and role scopes assigned!")
          : t("mason_review_rejected_toast", "Feedback sent to applicant."),
        decision === "approve" ? "success" : "info"
      );
      onReviewed?.();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || t("mason_review_action_err", "Failed to save review decision."));
    } finally {
      setBusyDecision(null);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      backdropZ={backdropZ}
      panelZ={panelZ}
      widthClass="w-[94vw] md:w-[760px] lg:w-[820px]"
      title={`${roleLabel} — ${t("staff_review_panel_title", "Staff Application")}`}
      subtitle={
        application.applicant_username
          ? `@${application.applicant_username}`
          : application.applicant_profile_id.slice(0, 8)
      }
      icon={
        application.target_role === "oversight"
          ? t("icon_admin_panel_settings", "admin_panel_settings")
          : t("icon_engineering", "engineering")
      }
      headerActions={
        isPending ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_cancel", "cancel")}
              variant="danger"
              tooltip={
                busyDecision === "reject"
                  ? t("loading", "Loading...")
                  : t("mason_review_btn_reject", "Reject with Feedback")
              }
              disabled={busyDecision !== null}
              onClick={() => handleDecision("reject")}
            />
            <PanelHeaderButton
              icon={t("icon_check", "check")}
              variant="success"
              tooltip={
                busyDecision === "approve"
                  ? t("loading", "Loading...")
                  : `${t("staff_review_btn_appoint", "Approve & Appoint")} ${roleLabel}`
              }
              disabled={busyDecision !== null}
              onClick={() => handleDecision("approve")}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={
            application.target_role === "oversight"
              ? t("icon_admin_panel_settings", "admin_panel_settings")
              : t("icon_engineering", "engineering")
          }
          overline={roleLabel}
          title={
            application.applicant_username
              ? `@${application.applicant_username}`
              : application.applicant_profile_id.slice(0, 8)
          }
          subtitle={application.availability}
          badge={
            application.status === "approved"
              ? t("approved", "Approved")
              : application.status === "rejected"
                ? t("rejected", "Rejected")
                : t("pending", "Pending")
          }
          badgeIcon={
            application.status === "approved"
              ? t("icon_verified", "verified")
              : t("icon_schedule", "schedule")
          }
          variant="accent"
        />

        {errorMsg && (
          <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--danger)_38%,transparent)] flex items-center gap-3">
            <span className="material-symbols-outlined !text-[18px] text-[var(--danger)] shrink-0">
              {t("icon_error", "error")}
            </span>
            <p className="text-xs font-bold text-[var(--danger)] m-0">{errorMsg}</p>
          </div>
        )}

        <UniversalGroup
          title={t("staff_app_standing_heading", "Server-Verified Zero-PII Spoke Standing")}
          icon={t("icon_fact_check", "fact_check")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StatBox
              label={t("identities_role_label", "Role at Submit")}
              value={String(standing.current_spoke_role || "citizen").toUpperCase()}
              icon={t("icon_person", "person")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("staff_app_tenure_label", "Spoke Tenure")}
              value={`${Number(standing.account_tenure_days || 0)}d`}
              icon={t("icon_calendar_today", "calendar_today")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("mason_apply_step1_title", "FIDO2 Passkey")}
              value={application.passkey_verified ? t("verified", "Verified") : t("none", "None")}
              icon={t("icon_passkey", "passkey")}
              iconColorClass="text-[var(--success)]"
            />
            <StatBox
              label={t("verified_masons_tab", "Verified {Mason}")}
              value={
                standing.is_verified_mason
                  ? standing.verified_mason_name || t("verified", "Verified")
                  : t("none", "None")
              }
              icon={t("icon_architecture", "architecture")}
              iconColorClass={
                standing.is_verified_mason ? "text-[var(--success)]" : "text-[var(--subtext)]"
              }
            />
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("staff_app_background_heading", "Applicant Background & Portfolio")}
          icon={t("icon_description", "description")}
        >
          <div className="flex flex-col gap-3 w-full">
            <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
              <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap m-0">
                {application.experience_summary}
              </p>
            </div>
            {application.portfolio_url && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <span className="text-xs font-mono text-[var(--accent)] truncate">
                  {application.portfolio_url}
                </span>
                <ActionButton
                  variant="glass"
                  icon={t("icon_open_in_new", "open_in_new")}
                  label={t("open", "Open")}
                  onClick={() => handleOpenUrl(application.portfolio_url!)}
                />
              </div>
            )}
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("staff_review_granted_scopes_title", "Granted Domain Role Scopes")}
          icon={t("icon_admin_panel_settings", "admin_panel_settings")}
        >
          <ScopeSelectorGrid
            role={application.target_role}
            scopes={grantedScopes}
            onChange={(next) => {
              if (isPending) setGrantedScopes(next);
            }}
            t={t}
          />
        </UniversalGroup>

        <UniversalGroup
          title={t("mason_review_decision_heading", "Reviewer Notes")}
          icon={t("icon_gavel", "gavel")}
        >
          <UniversalTextArea
            label={t(
              "mason_review_notes_label",
              "Welcome Note or Rejection Feedback (Sent to Applicant)"
            )}
            value={reviewNotes}
            onChange={setReviewNotes}
            rows={3}
            readOnly={!isPending}
            placeholder={t(
              "mason_review_notes_ph",
              "Optional welcome note on approval, or clear instructions if rejecting..."
            )}
          />
          {isPending && (
            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              <ActionButton
                variant="danger"
                icon={t("icon_cancel", "cancel")}
                label={
                  busyDecision === "reject"
                    ? t("loading", "Loading...")
                    : t("mason_review_btn_reject", "Reject with Feedback")
                }
                disabled={busyDecision !== null}
                onClick={() => handleDecision("reject")}
              />
              <ActionButton
                variant="accent"
                icon={t("icon_verified_user", "verified_user")}
                label={
                  busyDecision === "approve"
                    ? t("loading", "Loading...")
                    : `${t("staff_review_btn_appoint", "Approve & Appoint")} ${roleLabel}`
                }
                disabled={busyDecision !== null}
                onClick={() => handleDecision("approve")}
              />
            </div>
          )}
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
