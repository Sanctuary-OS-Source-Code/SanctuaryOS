import { useEffect, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  VAULT_CHIP_CLASS,
  handleOpenUrl,
} from "../shared";
import {
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  UniversalInput,
  UniversalTextArea,
} from "../components/universal/UniversalLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { formatSanctuaryDate } from "../utils/dateUtils";
import {
  MasonVerificationApplication,
  reviewSpokeMasonApplication,
} from "../utils/masonVerificationClient";
import { getMasonProofStatusMeta } from "./MasonVerificationApplicationSidePanel";

export function MasonApplicationCard({
  app,
  onSelect,
}: {
  app: MasonVerificationApplication;
  onSelect: (app: MasonVerificationApplication) => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((state) => state.dateFormat);
  const proofMeta = getMasonProofStatusMeta(app.proof_check_status, t);
  const isClaimMode = app.application_mode === "claim_unlinked";
  const isPending = app.status === "pending";
  const isApproved = app.status === "approved";

  return (
    <UniversalCard
      layout="vertical"
      statusColor={
        isPending
          ? isClaimMode
            ? "var(--warning)"
            : "var(--accent)"
          : isApproved
            ? "var(--success)"
            : undefined
      }
      icon={
        isClaimMode
          ? t("icon_add_link", "add_link")
          : t("icon_verified_user", "verified_user")
      }
      bannerTopLabel={
        isClaimMode
          ? t("mason_apply_mode_claim", "Claim Unlinked {Mason}")
          : t("mason_apply_mode_new", "New {Mason} Handle")
      }
      bannerTopRightLabel={formatSanctuaryDate(app.created_at, dateFormat)}
      title={app.requested_mason_name}
      subtitle={
        app.applicant_username
          ? `@${app.applicant_username}`
          : app.applicant_profile_id.slice(0, 8)
      }
      onClick={() => onSelect(app)}
      badges={
        <>
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${proofMeta.textColorClass}`}
            >
              {proofMeta.icon}
            </span>
            <span className={proofMeta.textColorClass}>{proofMeta.label}</span>
          </span>
          {isClaimMode && Number(app.target_mason_mod_count || 0) > 0 && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                {t("icon_deployed_code", "deployed_code")}
              </span>
              <span className="text-[var(--warning)]">
                {app.target_mason_mod_count} {t("term_mods", "{Mods}")}
              </span>
            </span>
          )}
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
            {isPending
              ? t("mason_review_cta", "Review Proof")
              : t("btn_view", "View")}
            <span className="material-symbols-outlined !text-[12px]">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed">
        {app.creator_summary ||
          app.proof_check_detail ||
          t(
            "mason_review_card_fallback_desc",
            "Zero-PII creator verification dossier with hardware FIDO2 Passkey attestation."
          )}
      </p>
    </UniversalCard>
  );
}

export function MasonApplicationReviewSidePanel({
  application,
  isOpen,
  onClose,
  onReviewed,
  backdropZ = "z-[122500]",
  panelZ = "z-[122501]",
}: {
  application: MasonVerificationApplication | null;
  isOpen: boolean;
  onClose: () => void;
  onReviewed?: () => void;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((state) => state.pushStatus);

  const [liveApp, setLiveApp] = useState<MasonVerificationApplication | null>(application);
  const [approvedName, setApprovedName] = useState<string>("");
  const [reviewNotes, setReviewNotes] = useState<string>("");
  const [busyAction, setBusyAction] = useState<"approve" | "reject" | "recheck" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [copiedToken, setCopiedToken] = useState(false);

  useEffect(() => {
    setLiveApp(application);
    setApprovedName(application?.requested_mason_name || "");
    setReviewNotes(application?.review_notes || "");
    setErrorMsg("");
    setBusyAction(null);
  }, [application]);

  if (!liveApp) return null;

  const isPending = liveApp.status === "pending";
  const isClaimMode = liveApp.application_mode === "claim_unlinked";
  const proofMeta = getMasonProofStatusMeta(liveApp.proof_check_status, t);

  const proofMethodLabel =
    liveApp.proof_method === "manifest_or_repo"
      ? t("mason_proof_method_manifest", "Manifest / Git / Domain")
      : liveApp.proof_method === "creator_bio"
        ? t("mason_proof_method_bio", "Public Creator Bio")
        : t("mason_proof_method_dna", "Sandbox {Mod} DNA");

  const handleRecheck = async () => {
    setErrorMsg("");
    setBusyAction("recheck");
    try {
      const res = await reviewSpokeMasonApplication({
        applicationId: liveApp.id,
        decision: "recheck_proof",
      });
      setLiveApp(res.application);
      pushStatus(
        t("mason_review_recheck_done", "Re-checked live creator proof URL."),
        "info"
      );
      onReviewed?.();
    } catch (err: any) {
      setErrorMsg(err?.message || t("mason_apply_err_verify_failed", "Live proof check failed."));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecision = async (decision: "approve" | "reject") => {
    setErrorMsg("");
    if (decision === "reject" && reviewNotes.trim().length < 3) {
      setErrorMsg(
        t(
          "mason_review_err_reject_reason",
          "Provide a short feedback note so the applicant knows how to fix their proof."
        )
      );
      return;
    }
    setBusyAction(decision);
    try {
      await reviewSpokeMasonApplication({
        applicationId: liveApp.id,
        decision,
        reviewNotes: reviewNotes.trim() || undefined,
        approvedMasonName:
          decision === "approve" && !isClaimMode ? approvedName.trim() : undefined,
      });
      pushStatus(
        decision === "approve"
          ? t(
              "mason_review_approved_toast",
              "Verified {Mason} approved and linked to creator profile!"
            )
          : t("mason_review_rejected_toast", "Feedback sent to applicant."),
        decision === "approve" ? "success" : "info"
      );
      onReviewed?.();
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.message || t("mason_review_action_err", "Failed to save review decision.")
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      backdropZ={backdropZ}
      panelZ={panelZ}
      widthClass="w-[94vw] md:w-[760px] lg:w-[820px]"
      title={t("mason_review_panel_title", "Verified {Mason} Application")}
      subtitle={
        isClaimMode
          ? t("mason_apply_mode_claim", "Claim Unlinked {Mason}")
          : t("mason_apply_mode_new", "New {Mason} Handle")
      }
      icon={t("icon_verified_user", "verified_user")}
      headerActions={
        isPending ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_cancel", "cancel")}
              variant="danger"
              tooltip={
                busyAction === "reject"
                  ? t("loading", "Loading...")
                  : t("mason_review_btn_reject", "Reject with Feedback")
              }
              disabled={busyAction !== null}
              onClick={() => handleDecision("reject")}
            />
            <PanelHeaderButton
              icon={t("icon_check", "check")}
              variant="success"
              tooltip={
                busyAction === "approve"
                  ? t("loading", "Loading...")
                  : t("mason_review_btn_approve", "Approve & Link Verified {Mason}")
              }
              disabled={busyAction !== null}
              onClick={() => handleDecision("approve")}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={t("icon_verified_user", "verified_user")}
          overline={
            isClaimMode
              ? t("mason_apply_mode_claim", "Claim Unlinked {Mason}")
              : t("mason_apply_mode_new", "New {Mason} Handle")
          }
          title={liveApp.requested_mason_name}
          subtitle={
            liveApp.applicant_username
              ? `${t("applicant", "Applicant")}: @${liveApp.applicant_username}`
              : `${t("applicant", "Applicant")}: ${liveApp.applicant_profile_id.slice(0, 8)}`
          }
          badge={
            liveApp.status === "approved"
              ? t("approved", "Approved")
              : liveApp.status === "rejected"
                ? t("rejected", "Rejected")
                : t("pending", "Pending")
          }
          badgeIcon={
            liveApp.status === "approved"
              ? t("icon_verified", "verified")
              : t("icon_schedule", "schedule")
          }
          variant="accent"
        />

        {isClaimMode && Number(liveApp.target_mason_mod_count || 0) > 0 && (
          <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] flex items-start gap-3">
            <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
              {t("icon_warning", "warning")}
            </span>
            <p className="text-xs text-[var(--text)] leading-relaxed m-0">
              {t(
                "mason_review_claim_existing_mods_notice",
                "This unlinked {Mason} already owns cataloged {Mods} on this workspace. Confirm the challenge token matches an official domain, manifest, or public creator page owned by this creator before approving."
              )}{" "}
              <strong className="text-[var(--warning)]">
                ({liveApp.target_mason_mod_count} {t("term_mods", "{Mods}")})
              </strong>
            </p>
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

        {/* ZERO-PII ATTESTATION SEALS */}
        <UniversalGroup
          title={t("mason_review_seals_heading", "Zero-PII Security & Covenant Seals")}
          icon={t("icon_shield_lock", "shield_lock")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <StatBox
              label={t("mason_apply_step1_title", "FIDO2 Passkey")}
              value={
                liveApp.passkey_verified
                  ? t("verified", "Verified")
                  : t("unverified", "Unverified")
              }
              icon={t("icon_passkey", "passkey")}
              iconColorClass={
                liveApp.passkey_verified ? "text-[var(--success)]" : "text-[var(--warning)]"
              }
            />
            <StatBox
              label={t("mason_review_age_seal", "18+ Creator Covenant")}
              value={
                liveApp.age_covenant_attested
                  ? t("mason_seal_attested", "Attested")
                  : t("none", "None")
              }
              icon={t("icon_verified_user", "verified_user")}
              iconColorClass="text-[var(--success)]"
            />
            <StatBox
              label={t("mason_review_fcl_seal", "Tier-0 / FCL Covenant")}
              value={
                liveApp.tier_policy_attested
                  ? t("mason_seal_attested", "Attested")
                  : t("none", "None")
              }
              icon={t("icon_policy", "policy")}
              iconColorClass="text-[var(--success)]"
            />
          </div>
        </UniversalGroup>

        {/* CRYPTOGRAPHIC PROOF DOSSIER */}
        <UniversalGroup
          title={t("mason_apply_step3_title", "Zero-PII Ownership Proof")}
          icon={t("icon_fact_check", "fact_check")}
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <StatBox
                label={t("mason_review_proof_method", "Proof Channel")}
                value={proofMethodLabel}
                icon={t("icon_hub", "hub")}
                iconColorClass="text-[var(--accent)]"
              />
              <div
                onClick={() => {
                  navigator.clipboard.writeText(liveApp.challenge_token);
                  setCopiedToken(true);
                  window.setTimeout(() => setCopiedToken(false), 1600);
                }}
                className="cursor-pointer"
              >
                <StatBox
                  label={
                    copiedToken
                      ? t("copied", "Copied")
                      : t("mason_apply_challenge_code_label", "Challenge Token (Click to Copy)")
                  }
                  value={liveApp.challenge_token}
                  icon={t("icon_key", "key")}
                  iconColorClass="text-[var(--accent)]"
                />
              </div>
            </div>

            {liveApp.proof_url && (
              <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("mason_review_proof_url_heading", "Submitted Proof HTTPS Link")}
                </span>
                <span className="text-xs font-mono text-[var(--accent)] break-all">
                  {liveApp.proof_url}
                </span>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_open_in_new", "open_in_new")}
                    label={t("mason_review_btn_open_proof", "Open Proof URL")}
                    onClick={() => handleOpenUrl(liveApp.proof_url!)}
                  />
                  {isPending && (
                    <ActionButton
                      variant="glass"
                      icon={t("icon_refresh", "refresh")}
                      label={
                        busyAction === "recheck"
                          ? t("loading", "Loading...")
                          : t("mason_review_btn_recheck", "Re-Check Live Token")
                      }
                      disabled={busyAction !== null}
                      onClick={handleRecheck}
                    />
                  )}
                </div>
              </div>
            )}

            {liveApp.artifact_dna_hash && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <StatBox
                  label={t("artifact", "{Mod}")}
                  value={liveApp.artifact_name || t("filter_dev", "Sandbox")}
                  icon={t("icon_deployed_code", "deployed_code")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("dna_hash", "SHA-256 DNA")}
                  value={`${liveApp.artifact_dna_hash.slice(0, 12)}…${liveApp.artifact_dna_hash.slice(-8)}`}
                  icon={t("icon_fingerprint", "fingerprint")}
                  iconColorClass="text-[var(--success)]"
                />
              </div>
            )}

            {liveApp.portfolio_url && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <div className="flex flex-col min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("link_website", "Website")}
                  </span>
                  <span className="text-xs font-mono text-[var(--text)] truncate">
                    {liveApp.portfolio_url}
                  </span>
                </div>
                <ActionButton
                  variant="glass"
                  icon={t("icon_open_in_new", "open_in_new")}
                  label={t("open", "Open")}
                  onClick={() => handleOpenUrl(liveApp.portfolio_url!)}
                />
              </div>
            )}

            {liveApp.proof_check_detail && (
              <p className={`text-xs font-semibold m-0 leading-relaxed ${proofMeta.textColorClass}`}>
                {liveApp.proof_check_detail}
              </p>
            )}

            {liveApp.creator_summary && (
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] block mb-1">
                  {t("mason_review_applicant_notes", "Applicant Notes")}
                </span>
                <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap m-0">
                  {liveApp.creator_summary}
                </p>
              </div>
            )}
          </div>
        </UniversalGroup>

        {/* REVIEWER DECISION CONTROLS */}
        <UniversalGroup
          title={t("mason_review_decision_heading", "Oversight Decision & Notes")}
          icon={t("icon_gavel", "gavel")}
        >
          <div className="flex flex-col gap-3 w-full">
            {!isClaimMode && isPending && (
              <UniversalInput
                label={t("mason_name", "{Mason} Name")}
                value={approvedName}
                onChange={setApprovedName}
                placeholder={liveApp.requested_mason_name}
              />
            )}
            <UniversalTextArea
              label={t(
                "mason_review_notes_label",
                "Review Note / Rejection Feedback (Sent to Applicant)"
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
                    busyAction === "reject"
                      ? t("loading", "Loading...")
                      : t("mason_review_btn_reject", "Reject with Feedback")
                  }
                  disabled={busyAction !== null}
                  onClick={() => handleDecision("reject")}
                />
                <ActionButton
                  variant="accent"
                  icon={t("icon_verified", "verified")}
                  label={
                    busyAction === "approve"
                      ? t("loading", "Loading...")
                      : t("mason_review_btn_approve", "Approve & Link Verified {Mason}")
                  }
                  disabled={busyAction !== null}
                  onClick={() => handleDecision("approve")}
                />
              </div>
            )}
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
