import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { getActiveGameClient, supabase } from "../supabase";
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
import {
  buildManifestVerificationSnippet,
  computeStandaloneMasonChallengeToken,
  fetchMyMasonApplicationState,
  MasonApplicationMode,
  MasonProofCheckStatus,
  MasonProofMethod,
  MasonVerificationApplication,
  submitMasonVerificationApplication,
  verifyMasonProofUrlLive,
  withdrawMyMasonApplication,
} from "../utils/masonVerificationClient";
import {
  fetchMfaSecurityState,
  getPasskeyDeviceLabel,
  isNativeLocalPasskeySupported,
  registerFidoPasskey,
} from "../utils/passkeyUtils";

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export function getMasonProofStatusMeta(
  status: MasonProofCheckStatus | string | null | undefined,
  t: (k: string, f?: string) => string
): {
  label: string;
  icon: string;
  textColorClass: string;
} {
  const clean = String(status || "unchecked").toLowerCase();
  if (clean === "verified") {
    return {
      label: t("mason_proof_status_verified", "Cryptographic Token Matched"),
      icon: t("icon_verified", "verified"),
      textColorClass: "text-[var(--success)]",
    };
  }
  if (clean === "dna_bound") {
    return {
      label: t("mason_proof_status_dna_bound", "Artifact SHA-256 Bound"),
      icon: t("icon_fingerprint", "fingerprint"),
      textColorClass: "text-[var(--accent)]",
    };
  }
  if (clean === "not_found") {
    return {
      label: t("mason_proof_status_not_found", "Token Not Found Yet"),
      icon: t("icon_error", "error"),
      textColorClass: "text-[var(--danger)]",
    };
  }
  if (clean === "unreachable") {
    return {
      label: t("mason_proof_status_visual_review", "Queued for Visual Link Check"),
      icon: t("icon_travel_explore", "travel_explore"),
      textColorClass: "text-[var(--warning)]",
    };
  }
  return {
    label: t("mason_proof_status_unchecked", "Awaiting Proof Check"),
    icon: t("icon_schedule", "schedule"),
    textColorClass: "text-[var(--subtext)]",
  };
}

interface MasonVerificationApplicationSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: MasonApplicationMode;
  initialTargetMason?: { id: string; name: string } | null;
  onSubmitted?: (app: MasonVerificationApplication | null) => void;
  backdropZ?: string;
  panelZ?: string;
}

export function MasonVerificationApplicationSidePanel({
  isOpen,
  onClose,
  initialMode = "new_creator",
  initialTargetMason = null,
  onSubmitted,
  backdropZ = "z-[122000]",
  panelZ = "z-[122001]",
}: MasonVerificationApplicationSidePanelProps) {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const modList = useStore((state) => state.modList);
  const pushStatus = useStore((state) => state.pushStatus);

  const [loadingState, setLoadingState] = useState(false);
  const [applicationMode, setApplicationMode] = useState<MasonApplicationMode>(initialMode);
  const [targetMasonId, setTargetMasonId] = useState<string>(initialTargetMason?.id || "");
  const [unlinkedMasons, setUnlinkedMasons] = useState<any[]>([]);
  const [requestedMasonName, setRequestedMasonName] = useState<string>(
    initialTargetMason?.name || ""
  );
  const [proofMethod, setProofMethod] = useState<MasonProofMethod>("manifest_or_repo");
  const [challengeToken, setChallengeToken] = useState<string>("");
  const [proofUrl, setProofUrl] = useState<string>("");
  const [portfolioUrl, setPortfolioUrl] = useState<string>("");
  const [artifactName, setArtifactName] = useState<string>("");
  const [artifactDnaHash, setArtifactDnaHash] = useState<string>("");
  const [creatorSummary, setCreatorSummary] = useState<string>("");
  const [ageCovenantAttested, setAgeCovenantAttested] = useState(false);
  const [tierPolicyAttested, setTierPolicyAttested] = useState(false);

  const [passkeyEnrolled, setPasskeyEnrolled] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState(() => getPasskeyDeviceLabel());
  const [passkeyPassword, setPasskeyPassword] = useState("");
  const [enrollingPasskey, setEnrollingPasskey] = useState(false);

  const [latestApp, setLatestApp] = useState<MasonVerificationApplication | null>(null);
  const [proofCheckStatus, setProofCheckStatus] = useState<MasonProofCheckStatus>("unchecked");
  const [proofCheckDetail, setProofCheckDetail] = useState<string>("");
  const [checkingProof, setCheckingProof] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [copiedField, setCopiedField] = useState<"token" | "snippet" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const localHashInputRef = useRef<HTMLInputElement | null>(null);

  const localSandboxArtifacts = useMemo(() => {
    const items = Array.isArray(modList) ? modList : [];
    const out: Array<{ id: string; label: string; name: string; hash: string }> = [];
    const seen = new Set<string>();
    for (const item of items) {
      const hash = String(item?.hash || item?.dna_hash || "").trim().toLowerCase();
      if (!SHA256_HEX_REGEX.test(hash) || seen.has(hash)) continue;
      const isSandboxItem =
        Boolean(item?.isDev) ||
        /[/\\]dev[/\\]sandbox[/\\]/i.test(String(item?.path || ""));
      if (!isSandboxItem && out.length >= 40) continue;
      seen.add(hash);
      const cleanName = String(item?.displayName || item?.name || "Artifact").trim();
      out.push({
        id: hash,
        name: cleanName,
        hash,
        label: `${cleanName} (${hash.slice(0, 10)}…)`,
      });
    }
    return out;
  }, [modList]);

  const loadUnlinkedMasonsCatalog = useCallback(async () => {
    try {
      const client = getActiveGameClient() || supabase;
      const { data } = await client
        .from("masons")
        .select("id, name, profile_id, is_verified, website_url, patreon_url")
        .order("name");
      if (Array.isArray(data)) {
        setUnlinkedMasons(
          data.filter(
            (m: any) => !m.is_verified || !m.profile_id || m.profile_id === session?.user?.id
          )
        );
      }
    } catch {
      // Best-effort catalog fetch
    }
  }, [session?.user?.id]);

  const hydrateApplicationState = useCallback(async () => {
    if (!isOpen || !session?.user?.id) return;
    setLoadingState(true);
    setErrorMsg("");
    try {
      const [remoteState, mfaState] = await Promise.all([
        fetchMyMasonApplicationState({
          targetMasonId: initialTargetMason?.id || null,
          requestedMasonName: initialTargetMason?.name || undefined,
        }).catch(() => null),
        fetchMfaSecurityState().catch(() => null),
        loadUnlinkedMasonsCatalog(),
      ]);

      const hasPk = Boolean(
        remoteState?.passkey_enrolled || mfaState?.hasPasskey || mfaState?.hasTotp
      );
      setPasskeyEnrolled(hasPk);

      if (initialTargetMason?.id) {
        setApplicationMode("claim_unlinked");
        setTargetMasonId(initialTargetMason.id);
        setRequestedMasonName(initialTargetMason.name);
        if (proofMethod === "sandbox_dna") {
          setProofMethod("manifest_or_repo");
        }
      } else if (remoteState?.latest_application && remoteState.latest_application.status !== "withdrawn") {
        const prev = remoteState.latest_application;
        setLatestApp(prev);
        setApplicationMode(prev.application_mode || "new_creator");
        setTargetMasonId(prev.target_mason_id || "");
        setRequestedMasonName(prev.requested_mason_name || remoteState.requested_mason_name || "");
        setProofMethod(prev.proof_method || "manifest_or_repo");
        setProofUrl(prev.proof_url || "");
        setPortfolioUrl(prev.portfolio_url || "");
        setArtifactName(prev.artifact_name || "");
        setArtifactDnaHash(prev.artifact_dna_hash || "");
        setCreatorSummary(prev.creator_summary || "");
        setAgeCovenantAttested(Boolean(prev.age_covenant_attested));
        setTierPolicyAttested(Boolean(prev.tier_policy_attested));
        setProofCheckStatus(prev.proof_check_status || "unchecked");
        setProofCheckDetail(prev.proof_check_detail || "");
      } else if (remoteState?.requested_mason_name) {
        setRequestedMasonName((cur) => cur || remoteState.requested_mason_name);
      }

      if (remoteState?.challenge_token) {
        setChallengeToken(remoteState.challenge_token);
      } else if (session?.user?.id) {
        const fallbackTok = await computeStandaloneMasonChallengeToken(
          activeWorkspaceId || "spoke",
          session.user.id,
          initialTargetMason?.name || requestedMasonName
        );
        setChallengeToken(fallbackTok);
      }
    } finally {
      setLoadingState(false);
    }
  }, [
    isOpen,
    session?.user?.id,
    initialTargetMason?.id,
    initialTargetMason?.name,
    activeWorkspaceId,
    loadUnlinkedMasonsCatalog,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    setApplicationMode(initialTargetMason?.id ? "claim_unlinked" : initialMode);
    if (initialTargetMason?.id) {
      setTargetMasonId(initialTargetMason.id);
      setRequestedMasonName(initialTargetMason.name);
    }
    void hydrateApplicationState();
  }, [isOpen, initialMode, initialTargetMason?.id, initialTargetMason?.name, hydrateApplicationState]);

  // Refresh challenge token smoothly when creator handle changes
  useEffect(() => {
    if (!isOpen || !session?.user?.id || !requestedMasonName.trim()) return;
    const timer = window.setTimeout(() => {
      fetchMyMasonApplicationState({
        targetMasonId: applicationMode === "claim_unlinked" ? targetMasonId || null : null,
        requestedMasonName: requestedMasonName.trim(),
      })
        .then((res) => {
          if (res?.challenge_token) {
            setChallengeToken(res.challenge_token);
          }
        })
        .catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isOpen, session?.user?.id, applicationMode, targetMasonId, requestedMasonName]);

  const handleCopyText = (val: string, kind: "token" | "snippet") => {
    if (!val) return;
    navigator.clipboard.writeText(val);
    setCopiedField(kind);
    window.setTimeout(() => setCopiedField(null), 1800);
  };

  const handleEnrollInlinePasskey = async () => {
    setErrorMsg("");
    setEnrollingPasskey(true);
    try {
      const res = await registerFidoPasskey(
        passkeyLabel.trim() || getPasskeyDeviceLabel(),
        { currentPassword: passkeyPassword }
      );
      if (res.error) {
        throw res.error;
      }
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

  const handleVerifyProofNow = async () => {
    if (!requestedMasonName.trim()) {
      setErrorMsg(
        t("mason_apply_err_handle_required", "Enter your {Mason} handle before running the live proof check.")
      );
      return;
    }
    if (!proofUrl.trim()) {
      setErrorMsg(
        t("mason_apply_err_proof_url_required", "Paste your HTTPS proof URL first.")
      );
      return;
    }
    setErrorMsg("");
    setCheckingProof(true);
    try {
      const res = await verifyMasonProofUrlLive({
        requestedMasonName: requestedMasonName.trim(),
        proofUrl: proofUrl.trim(),
      });
      setChallengeToken(res.challenge_token);
      setProofCheckStatus(res.proof_check_status);
      setProofCheckDetail(res.proof_check_detail);
    } catch (err: any) {
      setErrorMsg(err?.message || t("mason_apply_err_verify_failed", "Live proof check failed."));
    } finally {
      setCheckingProof(false);
    }
  };

  const handleLocalFileHashPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buf);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      setArtifactName(file.name);
      setArtifactDnaHash(hex);
      setProofCheckStatus("dna_bound");
      setProofCheckDetail(
        t(
          "mason_apply_dna_computed_local",
          "Computed SHA-256 DNA locally in memory — zero file bytes uploaded."
        )
      );
    } catch {
      setErrorMsg(
        t("mason_apply_dna_compute_err", "Could not compute SHA-256 hash for the selected file.")
      );
    } finally {
      e.target.value = "";
    }
  };

  const handleSubmit = async () => {
    setErrorMsg("");
    if (!passkeyEnrolled) {
      setErrorMsg(
        t(
          "mason_apply_err_passkey_needed",
          "Enroll a Zero-PII FIDO2 Passkey in Step 1 before submitting your application."
        )
      );
      return;
    }
    if (applicationMode === "claim_unlinked" && !targetMasonId) {
      setErrorMsg(
        t("mason_apply_err_select_target", "Select the unlinked {Mason} profile you are claiming.")
      );
      return;
    }
    if (requestedMasonName.trim().length < 2) {
      setErrorMsg(
        t("mason_apply_err_handle_min", "{Mason} handle must be at least 2 characters.")
      );
      return;
    }
    if (proofMethod !== "sandbox_dna" && !proofUrl.trim()) {
      setErrorMsg(
        t("mason_apply_err_proof_url_required", "Paste your HTTPS proof URL first.")
      );
      return;
    }
    if (proofMethod === "sandbox_dna" && !SHA256_HEX_REGEX.test(artifactDnaHash.trim())) {
      setErrorMsg(
        t(
          "mason_apply_err_dna_required",
          "Select or hash an authored Sandbox {Mod} to bind its SHA-256 DNA signature."
        )
      );
      return;
    }
    if (!ageCovenantAttested || !tierPolicyAttested) {
      setErrorMsg(
        t(
          "mason_apply_err_covenants_required",
          "Confirm both Creator Covenants (18+ and Tier-0 / FCL Compliance) before submitting."
        )
      );
      return;
    }

    setSubmitting(true);
    try {
      const saved = await submitMasonVerificationApplication({
        applicationMode,
        targetMasonId: applicationMode === "claim_unlinked" ? targetMasonId : null,
        requestedMasonName: requestedMasonName.trim(),
        proofMethod,
        proofUrl: proofMethod !== "sandbox_dna" ? proofUrl.trim() : undefined,
        portfolioUrl: portfolioUrl.trim() || undefined,
        artifactName: proofMethod === "sandbox_dna" ? artifactName.trim() : undefined,
        artifactDnaHash: proofMethod === "sandbox_dna" ? artifactDnaHash.trim() : undefined,
        creatorSummary: creatorSummary.trim() || undefined,
        ageCovenantAttested,
        tierPolicyAttested,
      });
      setLatestApp(saved);
      setProofCheckStatus(saved.proof_check_status);
      setProofCheckDetail(saved.proof_check_detail || "");
      pushStatus(
        t(
          "mason_apply_submitted_toast",
          "Verified {Mason} application dispatched with Zero-PII ownership proof!"
        ),
        "success"
      );
      onSubmitted?.(saved);
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.message || t("mason_apply_submit_err", "Failed to submit Verified {Mason} application.")
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    if (!latestApp?.id) return;
    setWithdrawing(true);
    setErrorMsg("");
    try {
      await withdrawMyMasonApplication(latestApp.id);
      setLatestApp(null);
      pushStatus(
        t("mason_apply_withdrawn_toast", "Pending Verified {Mason} application withdrawn."),
        "info"
      );
      onSubmitted?.(null);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || t("mason_apply_withdraw_err", "Failed to withdraw application."));
    } finally {
      setWithdrawing(false);
    }
  };

  const proofMeta = getMasonProofStatusMeta(proofCheckStatus, t);
  const manifestSnippet = buildManifestVerificationSnippet(challengeToken || "snc_vfy_...");

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      backdropZ={backdropZ}
      panelZ={panelZ}
      widthClass="w-[94vw] md:w-[760px] lg:w-[820px]"
      title={t("mason_apply_drawer_title", "Verified {Mason} Verification")}
      subtitle={t(
        "mason_apply_drawer_subtitle",
        "Zero-PII Cryptographic Creator Ownership & Hardware Passkey Seal"
      )}
      icon={t("icon_verified_user", "verified_user")}
      headerActions={
        <PanelHeaderGroup>
          {latestApp?.status === "pending" && (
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
                : latestApp?.status === "pending"
                  ? t("mason_apply_btn_update", "Update & Re-Verify Proof")
                  : t("mason_apply_btn_submit", "Submit Zero-PII Application")
            }
            disabled={submitting || loadingState}
            onClick={handleSubmit}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={t("icon_shield_lock", "shield_lock")}
          overline={t("mason_apply_hero_overline", "Zero-PII Creator Clearance")}
          title={t("mason_apply_hero_title", "Prove Creator Ownership Without Real-World PII")}
          subtitle={t(
            "mason_apply_hero_sub",
            "No government ID, legal name, or personal email required — bind a hardware FIDO2 Passkey and prove ownership with a cryptographic challenge code or authored Sandbox DNA."
          )}
          variant="accent"
        />

        {latestApp?.status === "rejected" && latestApp.review_notes && (
          <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] flex items-start gap-3">
            <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
              {t("icon_rate_review", "rate_review")}
            </span>
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-[11px] font-black uppercase tracking-wider text-[var(--warning)]">
                {t("mason_apply_prev_feedback_heading", "Oversight Review Feedback")}
              </span>
              <p className="text-xs text-[var(--text)] leading-relaxed m-0">
                {latestApp.review_notes}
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

        {/* STEP 1: ZERO-PII FIDO2 HARDWARE PASSKEY PREREQUISITE */}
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
                {passkeyEnrolled
                  ? t("icon_verified", "verified")
                  : t("icon_lock_open", "lock_open")}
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
          ) : (
            <div className="flex flex-col gap-3 w-full">
              <p className="text-xs text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "mason_apply_passkey_enroll_desc",
                  "Verified {Masons} sign cloud releases and enter {Mason} Workshop behind a Zero-PII FIDO2 Passkey (Windows Hello, Touch ID, or hardware security key — only a cryptographic public key is stored)."
                )}
              </p>
              {isNativeLocalPasskeySupported() ? (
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
            </div>
          )}
        </UniversalGroup>

        {/* STEP 2: CREATOR IDENTITY MODE (NEW HANDLE VS CLAIM EXISTING UNLINKED MASON) */}
        <UniversalGroup
          title={t("mason_apply_step2_title", "Creator Identity Target")}
          icon={t("icon_architecture", "architecture")}
        >
          <div className="flex flex-col gap-3.5 w-full">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
              <DashboardStatTile
                variant="filter"
                active={applicationMode === "new_creator"}
                icon={t("icon_person_add", "person_add")}
                label={t("mason_apply_mode_new", "New {Mason} Handle")}
                value={t("mason_apply_mode_new_sub", "Register Fresh Identity")}
                onClick={() => setApplicationMode("new_creator")}
              />
              <DashboardStatTile
                variant="filter"
                active={applicationMode === "claim_unlinked"}
                icon={t("icon_add_link", "add_link")}
                label={t("mason_apply_mode_claim", "Claim Unlinked {Mason}")}
                value={`${unlinkedMasons.length} ${t("mason_apply_unlinked_in_catalog", "In Catalog")}`}
                onClick={() => {
                  setApplicationMode("claim_unlinked");
                  if (proofMethod === "sandbox_dna") {
                    setProofMethod("manifest_or_repo");
                  }
                }}
              />
            </div>

            {applicationMode === "claim_unlinked" ? (
              <div className="flex flex-col gap-1.5 w-full">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                  {t("mason_apply_select_unlinked_label", "Unlinked Catalog {Mason}")}
                </span>
                <CustomDropdown
                  disableTint={true}
                  searchable={true}
                  value={targetMasonId}
                  placeholder={t(
                    "mason_apply_select_unlinked_ph",
                    "Search unlinked {Mason} catalog profiles..."
                  )}
                  options={unlinkedMasons.map((m: any) => ({
                    id: String(m.id),
                    label: String(m.name),
                  }))}
                  onChange={(vals: string[]) => {
                    const picked = Array.isArray(vals) ? vals[0] : vals;
                    setTargetMasonId(picked || "");
                    const found = unlinkedMasons.find((m: any) => String(m.id) === String(picked));
                    if (found) {
                      setRequestedMasonName(String(found.name));
                      if (!portfolioUrl && (found.website_url || found.patreon_url)) {
                        setPortfolioUrl(String(found.website_url || found.patreon_url));
                      }
                    }
                  }}
                />
              </div>
            ) : (
              <UniversalInput
                label={t("mason_name", "{Mason} Name")}
                value={requestedMasonName}
                onChange={setRequestedMasonName}
                placeholder={t(
                  "placeholder_enter_mason_name",
                  "Enter your public {Mason} handle..."
                )}
              />
            )}

            <UniversalInput
              label={t("mason_apply_portfolio_url_label", "Public Creator Website / Repo URL (Optional)")}
              value={portfolioUrl}
              onChange={setPortfolioUrl}
              placeholder="https://..."
            />
          </div>
        </UniversalGroup>

        {/* STEP 3: ZERO-PII CRYPTOGRAPHIC OWNERSHIP PROOF */}
        <UniversalGroup
          title={t("mason_apply_step3_title", "Zero-PII Ownership Proof")}
          icon={t("icon_verified", "verified")}
          headerAction={
            <span className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${proofMeta.textColorClass}`}>
                {proofMeta.icon}
              </span>
              <span className={proofMeta.textColorClass}>{proofMeta.label}</span>
            </span>
          }
        >
          <div className="flex flex-col gap-3.5 w-full">
            <div
              className={`grid grid-cols-1 ${
                applicationMode === "new_creator" ? "sm:grid-cols-3" : "sm:grid-cols-2"
              } gap-2.5 w-full`}
            >
              <DashboardStatTile
                variant="filter"
                active={proofMethod === "manifest_or_repo"}
                icon={t("icon_code", "code")}
                label={t("mason_proof_method_manifest", "Manifest / Git / Domain")}
                value={t("mason_proof_method_auto", "Auto-Verified HTTPS")}
                onClick={() => setProofMethod("manifest_or_repo")}
              />
              <DashboardStatTile
                variant="filter"
                active={proofMethod === "creator_bio"}
                icon={t("icon_public", "public")}
                label={t("mason_proof_method_bio", "Public Creator Bio")}
                value={t("mason_proof_method_bio_sub", "Patreon / Itch / Ko-fi")}
                onClick={() => setProofMethod("creator_bio")}
              />
              {applicationMode === "new_creator" && (
                <DashboardStatTile
                  variant="filter"
                  active={proofMethod === "sandbox_dna"}
                  icon={t("icon_fingerprint", "fingerprint")}
                  label={t("mason_proof_method_dna", "Sandbox {Mod} DNA")}
                  value={t("mason_proof_method_dna_sub", "First-Release SHA-256")}
                  onClick={() => setProofMethod("sandbox_dna")}
                />
              )}
            </div>

            {proofMethod !== "sandbox_dna" ? (
              <div className="flex flex-col gap-3 w-full">
                {/* Cryptographic Challenge Token Card */}
                <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("mason_apply_challenge_code_label", "Your Cryptographic Challenge Token")}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(challengeToken, "token")}
                        className={`${VAULT_CHIP_CLASS} cursor-pointer hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]`}
                      >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {copiedField === "token"
                            ? t("icon_check", "check")
                            : t("icon_content_copy", "content_copy")}
                        </span>
                        <span>
                          {copiedField === "token"
                            ? t("copied", "Copied")
                            : t("mason_apply_copy_token", "Copy Token")}
                        </span>
                      </button>
                      {proofMethod === "manifest_or_repo" && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(manifestSnippet, "snippet")}
                          className={`${VAULT_CHIP_CLASS} cursor-pointer hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]`}
                        >
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {copiedField === "snippet"
                              ? t("icon_check", "check")
                              : t("icon_data_object", "data_object")}
                          </span>
                          <span>
                            {copiedField === "snippet"
                              ? t("copied", "Copied")
                              : t("mason_apply_copy_json_field", "Copy JSON Field")}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  <code className="text-xs font-mono font-black text-[var(--accent)] select-all break-all">
                    {challengeToken || "snc_vfy_..."}
                  </code>

                  <p className="text-[11px] text-[var(--subtext)] opacity-85 leading-relaxed m-0">
                    {proofMethod === "manifest_or_repo"
                      ? t(
                          "mason_apply_manifest_instructions",
                          "Paste this token inside your live .sanctuary.manifest.json / .sanctuary.catalog.json (via 1-click Edge Direct Push), a public GitHub Gist / README, or https://your-domain/.well-known/sanctuary-mason.txt, then verify below."
                        )
                      : t(
                          "mason_apply_bio_instructions",
                          "Temporarily paste this token into the public Bio / About section or a public post on your official creator page (Patreon, Itch.io, Ko-fi, Modrinth, etc.). You can remove it right after approval."
                        )}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5 w-full">
                  <div className="flex-1 min-w-0">
                    <UniversalInput
                      label={
                        proofMethod === "manifest_or_repo"
                          ? t("mason_apply_manifest_url_label", "Live Manifest / Gist / Repo / Domain HTTPS URL *")
                          : t("mason_apply_bio_url_label", "Public Creator Profile / Post HTTPS URL *")
                      }
                      value={proofUrl}
                      onChange={(v) => {
                        setProofUrl(v);
                        if (proofCheckStatus !== "unchecked") {
                          setProofCheckStatus("unchecked");
                        }
                      }}
                      placeholder="https://..."
                    />
                  </div>
                  <ActionButton
                    variant="glass"
                    icon={t("icon_fact_check", "fact_check")}
                    label={
                      checkingProof
                        ? t("loading", "Loading...")
                        : t("mason_apply_btn_check_url", "Check Proof Now")
                    }
                    disabled={checkingProof || !proofUrl.trim()}
                    onClick={handleVerifyProofNow}
                  />
                  {proofUrl.trim().startsWith("https://") && (
                    <ActionButton
                      variant="glass"
                      icon={t("icon_open_in_new", "open_in_new")}
                      label={t("open", "Open")}
                      onClick={() => handleOpenUrl(proofUrl.trim())}
                    />
                  )}
                </div>

                {proofCheckDetail && (
                  <p className={`text-xs font-semibold m-0 leading-relaxed ${proofMeta.textColorClass}`}>
                    {proofCheckDetail}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3 w-full">
                <p className="text-xs text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "mason_apply_sandbox_dna_desc",
                    "Launching your very first original {Mod}? Select a staged creation from your local Sandbox or compute its SHA-256 DNA fingerprint locally in memory (zero file bytes leave your rig)."
                  )}
                </p>

                {localSandboxArtifacts.length > 0 && (
                  <CustomDropdown
                    disableTint={true}
                    searchable={true}
                    value={artifactDnaHash}
                    placeholder={t(
                      "mason_apply_pick_sandbox_mod_ph",
                      "Select a staged Sandbox {Mod}..."
                    )}
                    options={localSandboxArtifacts.map((a) => ({
                      id: a.hash,
                      label: a.label,
                    }))}
                    onChange={(vals: string[]) => {
                      const pickedHash = Array.isArray(vals) ? vals[0] : vals;
                      const found = localSandboxArtifacts.find((a) => a.hash === pickedHash);
                      if (found) {
                        setArtifactName(found.name);
                        setArtifactDnaHash(found.hash);
                        setProofCheckStatus("dna_bound");
                      }
                    }}
                  />
                )}

                <input
                  ref={localHashInputRef}
                  type="file"
                  className="hidden"
                  onChange={handleLocalFileHashPick}
                />

                <div className="flex flex-wrap items-center gap-2.5">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_fingerprint", "fingerprint")}
                    label={t("mason_apply_btn_hash_local_file", "Hash Local {Mod} File (In-Memory)")}
                    onClick={() => localHashInputRef.current?.click()}
                  />
                </div>

                {artifactDnaHash && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <StatBox
                      label={t("artifact", "{Mod}")}
                      value={artifactName || t("filter_dev", "Sandbox")}
                      icon={t("icon_deployed_code", "deployed_code")}
                      iconColorClass="text-[var(--accent)]"
                    />
                    <StatBox
                      label={t("dna_hash", "SHA-256 DNA")}
                      value={`${artifactDnaHash.slice(0, 12)}…${artifactDnaHash.slice(-8)}`}
                      icon={t("icon_tag", "tag")}
                      iconColorClass="text-[var(--success)]"
                    />
                  </div>
                )}
              </div>
            )}

            <UniversalTextArea
              label={t("mason_apply_summary_label", "Creator Notes for Spoke Oversight (Zero-PII Optional)")}
              value={creatorSummary}
              onChange={setCreatorSummary}
              rows={3}
              placeholder={t(
                "mason_apply_summary_ph",
                "Briefly describe your {Mods}, tools, or catalog releases (never include real names or emails)..."
              )}
            />
          </div>
        </UniversalGroup>

        {/* STEP 4: CREATOR COVENANTS */}
        <UniversalGroup
          title={t("mason_apply_step4_title", "Verified {Mason} Covenants")}
          icon={t("icon_gavel", "gavel")}
        >
          <div className="flex flex-col gap-3 w-full">
            <SidePanelPillToggle
              label={t(
                "mason_apply_attest_18_plus_title",
                "18+ Creator Age & Authentic Authorship"
              )}
              description={t(
                "mason_apply_attest_18_plus",
                "I confirm I am 18+ years of age and the authentic author/maintainer of these creations."
              )}
              checked={ageCovenantAttested}
              onChange={setAgeCovenantAttested}
              icon={t("icon_verified_user", "verified_user")}
              variant="accent"
            />
            <SidePanelPillToggle
              label={t(
                "mason_apply_attest_fcl_title",
                "Tier-0 / FCL Classification & Anti-Malware Covenant"
              )}
              description={t(
                "mason_apply_attest_fcl",
                "I agree to classify public {Nexus} uploads accurately under Tier-0 & FCL Tiers 1–4 and never upload malware or stolen assets."
              )}
              checked={tierPolicyAttested}
              onChange={setTierPolicyAttested}
              icon={t("icon_policy", "policy")}
              variant="success"
            />

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              {latestApp?.status === "pending" && (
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
                icon={t("icon_verified", "verified")}
                label={
                  submitting
                    ? t("loading", "Loading...")
                    : latestApp?.status === "pending"
                      ? t("mason_apply_btn_update", "Update & Re-Verify Proof")
                      : t("mason_apply_btn_submit", "Submit Zero-PII Application")
                }
                disabled={submitting || loadingState}
                onClick={handleSubmit}
              />
            </div>
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
