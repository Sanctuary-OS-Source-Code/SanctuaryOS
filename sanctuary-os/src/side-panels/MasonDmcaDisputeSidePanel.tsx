import { useEffect, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { supabaseAuth } from "../supabase";
import {
  ActionButton,
  GlassCheckbox,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  VAULT_CHIP_CLASS,
  handleOpenUrl,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import {
  UniversalInput,
  UniversalTextArea,
} from "../components/universal/UniversalLayout";
import {
  ACTIVE_DMCA_STATUSES,
  getNoticeActiveTimerInfo,
  getNoticeStatusMeta,
  normalizeExternalUrl,
  resolveActiveGatewayGameId,
} from "../hub-components/compliance/dmcaQueueHelpers";
import { formatSanctuaryDate } from "../utils/dateUtils";
import { invalidateHubCommandCache } from "../utils/hubCommandCache";
import { SpokeTargetDossierSidePanel } from "../landing/SpokeTargetDossierSidePanel";

export interface MasonDmcaResolvedTarget {
  identifier: string;
  kind: "mod" | "blueprint" | "collection" | string;
  title: string;
  compliance_tier?: number;
  has_pending_flag?: boolean;
  status?: string;
  status_reason?: string | null;
  version_label?: string | null;
  hash?: string;
}

export interface MasonDmcaNoticeRecord {
  id: string;
  notice_type: string;
  target_scope: string;
  target_spoke_id: string | null;
  target_spoke_name: string | null;
  target_identifiers: string[];
  resolved_targets: MasonDmcaResolvedTarget[];
  work_description: string | null;
  work_url: string | null;
  relay_status: string;
  sla_deadline_at: string | null;
  counter_window_ends_at: string | null;
  resolution_notes: string | null;
  created_at: string;
  updated_at?: string;
  claimant_organization: string | null;
  auto_flagged?: boolean;
  counter_notice_id?: string | null;
  counter_notice_filed_at?: string | null;
  counter_notice_statement?: string | null;
  last_mason_note?: string | null;
  mason_notified_at?: string | null;
}

export async function fetchMasonDmcaNotices(
  explicitGameId?: string
): Promise<MasonDmcaNoticeRecord[]> {
  const token = useStore.getState().session?.access_token || "";
  if (!token) return [];
  const targetGameId = resolveActiveGatewayGameId(explicitGameId);
  if (!targetGameId) return [];

  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers: { Authorization: `Bearer ${token}` },
    body: {
      game_id: targetGameId,
      action: "list_mason_dmca_notices",
      payload: {},
    },
  });

  if (error || data?.error) {
    return [];
  }
  return Array.isArray(data?.notices)
    ? (data.notices as MasonDmcaNoticeRecord[])
    : [];
}

export function isMasonDmcaNoticeActive(
  notice?: MasonDmcaNoticeRecord | null
): boolean {
  if (!notice) return false;
  return ACTIVE_DMCA_STATUSES.includes(
    String(notice.relay_status || "").toUpperCase()
  );
}

export function MasonDmcaClaimCard({
  notice,
  onSelect,
}: {
  notice: MasonDmcaNoticeRecord;
  onSelect: (notice: MasonDmcaNoticeRecord) => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const statusMeta = getNoticeStatusMeta(notice, t);
  const timerInfo = getNoticeActiveTimerInfo(notice, t);
  const shortRef = `#${String(notice.id || "").slice(0, 8)}`;
  const primaryTarget = notice.resolved_targets?.[0];
  const hasCounterFiled =
    Boolean(notice.counter_notice_id) ||
    String(notice.relay_status || "").toUpperCase() ===
      "COUNTER_NOTICE_PENDING_10_14D";
  const isSettled = !isMasonDmcaNoticeActive(notice);

  const cardTitle =
    primaryTarget?.title ||
    `${t("dmca_flow_takedown_label", "DMCA Takedown")} ${shortRef}`;
  const cardSubtitle = [
    notice.claimant_organization ||
      t("dmca_individual_rights_holder", "Rights Holder Filing"),
    timerInfo.text || shortRef,
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <UniversalCard
      layout="vertical"
      icon={
        isSettled
          ? t("icon_check_circle", "check_circle")
          : hasCounterFiled
            ? t("icon_hourglass_top", "hourglass_top")
            : t("icon_gavel", "gavel")
      }
      statusColor={
        isSettled ? "success" : hasCounterFiled ? "accent" : "warning"
      }
      isGhosted={isSettled}
      bannerTopLabel={t("dmca_flow_takedown_label", "DMCA Takedown")}
      bannerTopRightLabel={shortRef}
      title={cardTitle}
      subtitle={cardSubtitle}
      onClick={() => onSelect(notice)}
      imageOverlay={
        <span className={VAULT_CHIP_CLASS}>
          <span
            className={`material-symbols-outlined !text-[12px] ${
              hasCounterFiled
                ? "text-[var(--accent)]"
                : statusMeta.iconColorClass
            }`}
          >
            {hasCounterFiled
              ? t("icon_hourglass_top", "hourglass_top")
              : statusMeta.iconName}
          </span>
          <span
            className={
              hasCounterFiled
                ? "text-[var(--accent)]"
                : statusMeta.iconColorClass
            }
          >
            {hasCounterFiled
              ? t("dmca_counter_filed_chip", "Counter-Notice Filed")
              : statusMeta.label}
          </span>
        </span>
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-70 truncate">
            {`${shortRef} • ${formatSanctuaryDate(notice.created_at, dateFormat)}`}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--warning)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0">
            <span>
              {isSettled || hasCounterFiled
                ? t("btn_inspect", "Inspect")
                : t("mason_dmca_review_fight_cta", "Review & Dispute")}
            </span>
            <span className="material-symbols-outlined !text-sm">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0">
        {notice.last_mason_note ||
          notice.work_description ||
          t(
            "mason_dmca_card_fallback_desc",
            "Sworn 17 U.S.C. § 512(c)(3) copyright notice referencing your {Mod}. Inspect the claim or submit an in-app § 512(g)(3) counter-notice."
          )}
      </p>
    </UniversalCard>
  );
}

export function MasonDmcaDisputeSidePanel({
  notice,
  isOpen,
  onClose,
  onCounterSubmitted,
  backdropZ = "z-[62000]",
  panelZ = "z-[62001]",
}: {
  notice: MasonDmcaNoticeRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onCounterSubmitted?: () => void;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const pushStatus = useStore((s) => s.pushStatus);
  const userEmail = useStore((s) => s.session?.user?.email || "");

  const [fullLegalName, setFullLegalName] = useState("");
  const [replyEmail, setReplyEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [physicalAddress, setPhysicalAddress] = useState("");
  const [counterStatement, setCounterStatement] = useState("");
  const [electronicSignature, setElectronicSignature] = useState("");
  const [perjuryMistakeAttested, setPerjuryMistakeAttested] = useState(false);
  const [jurisdictionAttested, setJurisdictionAttested] = useState(false);
  const [forwardingAcknowledged, setForwardingAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [inspectTarget, setInspectTarget] = useState<any | null>(null);

  useEffect(() => {
    if (!isOpen || !notice) return;
    setFormError("");
    setSubmitting(false);
    setCounterStatement("");
    setElectronicSignature("");
    setPerjuryMistakeAttested(false);
    setJurisdictionAttested(false);
    setForwardingAcknowledged(false);
    if (
      userEmail &&
      !/@blind\.sanctuaryos\.(net|local)$/i.test(userEmail) &&
      !replyEmail
    ) {
      setReplyEmail(userEmail);
    }
  }, [isOpen, notice?.id]);

  if (!notice) {
    return (
      <SidePanel
        isOpen={false}
        onClose={onClose}
        title={t("mason_dmca_panel_title", "DMCA Claim & Counter-Notice")}
        icon={t("icon_gavel", "gavel")}
      >
        {null}
      </SidePanel>
    );
  }

  const statusMeta = getNoticeStatusMeta(notice, t);
  const timerInfo = getNoticeActiveTimerInfo(notice, t);
  const shortRef = `#${String(notice.id || "").slice(0, 8)}`;
  const primaryTarget = notice.resolved_targets?.[0];
  const isSettled = !isMasonDmcaNoticeActive(notice);
  const hasCounterFiled =
    Boolean(notice.counter_notice_id) ||
    String(notice.relay_status || "").toUpperCase() ===
      "COUNTER_NOTICE_PENDING_10_14D";

  const signatureMatchesName =
    fullLegalName.trim().length >= 3 &&
    electronicSignature.trim().toLowerCase() ===
      fullLegalName.trim().toLowerCase();

  const canSubmitCounter =
    !submitting &&
    !isSettled &&
    !hasCounterFiled &&
    fullLegalName.trim().length >= 3 &&
    replyEmail.trim().includes("@") &&
    phone.trim().length >= 7 &&
    physicalAddress.trim().length >= 12 &&
    counterStatement.trim().length >= 15 &&
    perjuryMistakeAttested &&
    jurisdictionAttested &&
    forwardingAcknowledged &&
    signatureMatchesName;

  const handleSubmitCounterNotice = async () => {
    if (!canSubmitCounter) {
      setFormError(
        t(
          "mason_dmca_counter_validation_err",
          "Complete all required statutory § 512(g)(3) contact fields, attestations, and matching electronic signature."
        )
      );
      return;
    }

    setSubmitting(true);
    setFormError("");
    try {
      const token = useStore.getState().session?.access_token || "";
      const targetSpokeId =
        notice.target_spoke_id || resolveActiveGatewayGameId();
      const { data, error } = await supabaseAuth.functions.invoke(
        "game-gateway",
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          body: {
            ...(targetSpokeId ? { game_id: targetSpokeId } : {}),
            action: "submit_dmca_or_legal_notice",
            payload: {
              notice_type: "dmca_counter",
              original_notice_id: notice.id,
              target_scope: "spoke",
              target_spoke_id: targetSpokeId,
              target_identifiers: notice.target_identifiers || [],
              subject: `Counter-Notice on ${primaryTarget?.title || shortRef}`,
              work_description: counterStatement.trim(),
              legal_contact: {
                full_legal_name: fullLegalName.trim(),
                email: replyEmail.trim(),
                phone: phone.trim(),
                physical_address: physicalAddress.trim(),
              },
              good_faith_attested: perjuryMistakeAttested,
              perjury_authority_attested: perjuryMistakeAttested,
              jurisdiction_attested: jurisdictionAttested,
              forwarding_acknowledged: forwardingAcknowledged,
              electronic_signature: electronicSignature.trim(),
            },
          },
        }
      );

      if (error || data?.error || data?.ok === false) {
        throw new Error(
          error?.message ||
            data?.error ||
            t("alert_error", "Failed to submit counter-notice")
        );
      }

      invalidateHubCommandCache("mason");
      invalidateHubCommandCache("wayfinder");
      invalidateHubCommandCache("oversight");
      invalidateHubCommandCache("keeper");

      pushStatus(
        t(
          "mason_dmca_counter_submitted_toast",
          "17 U.S.C. § 512(g)(3) counter-notice filed — 10–14 business day statutory restoration clock started."
        ),
        "success"
      );
      onCounterSubmitted?.();
      onClose();
    } catch (err: any) {
      setFormError(err?.message || String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const openExternalWorkUrl = (rawUrl?: string | null) => {
    const safe = normalizeExternalUrl(rawUrl);
    if (safe) handleOpenUrl(safe);
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("mason_dmca_panel_title", "DMCA Claim & Counter-Notice")}
      subtitle={`${shortRef} • ${statusMeta.label}`}
      icon={t("icon_gavel", "gavel")}
      iconColorClass="text-[var(--warning)]"
      widthClass="w-[94vw] md:w-[760px]"
      backdropZ={backdropZ}
      panelZ={panelZ}
      headerActions={
        !isSettled && !hasCounterFiled ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={
                submitting
                  ? t("icon_sync", "sync")
                  : t("icon_send", "send")
              }
              variant="accent"
              disabled={!canSubmitCounter}
              tooltip={t(
                "mason_dmca_submit_counter_btn",
                "Submit § 512(g)(3) Counter-Notice"
              )}
              onClick={handleSubmitCounterNotice}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5 pb-10 w-full">
        <SidePanelHeroCard
          icon={t("icon_copyright", "copyright")}
          overline={`${
            notice.target_spoke_name || t("wf_tab_spoke_node", "Spoke Node")
          } • ${shortRef}`}
          title={
            primaryTarget?.title ||
            `${t("dmca_flow_takedown_label", "DMCA Takedown")} ${shortRef}`
          }
          description={
            notice.claimant_organization
              ? `${t("dmca_represented_by_prefix", "Filed on behalf of")} ${notice.claimant_organization}`
              : t(
                  "mason_dmca_hero_desc",
                  "Local {Citizen} {Vault} files are never touched or deleted. Only public {Nexus} visibility is paused during statutory review."
                )
          }
          badge={
            hasCounterFiled
              ? t("dmca_counter_filed_chip", "Counter-Notice Filed")
              : statusMeta.label
          }
          badgeIcon={
            hasCounterFiled
              ? t("icon_hourglass_top", "hourglass_top")
              : statusMeta.iconName
          }
          variant={
            isSettled ? "success" : hasCounterFiled ? "accent" : "warning"
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
            <StatBox
              label={t("dmca_auto_filter_stat", "Public {Nexus} Visibility")}
              value={
                isSettled
                  ? t("dmca_visibility_live_tier0", "Live on {Nexus} (Tier 0)")
                  : String(notice.relay_status || "").toUpperCase() ===
                        "VALIDATED_HOLD" || hasCounterFiled
                    ? t("dmca_visibility_tier5_hold", "Soft-Delisted (Tier 5 Hold)")
                    : t("dmca_visibility_auto_filtered", "Auto Soft-Hidden (Tier 5)")
              }
              icon={
                isSettled
                  ? t("icon_public", "public")
                  : t("icon_visibility_off", "visibility_off")
              }
              iconColorClass={
                isSettled ? "text-[var(--success)]" : "text-[var(--warning)]"
              }
            />
            <StatBox
              label={
                timerInfo.kind === "counter_window"
                  ? t("dmca_counter_window_stat", "Counter Window")
                  : t("dmca_sla_window_label", "SLA / Window")
              }
              value={
                timerInfo.text ||
                formatSanctuaryDate(notice.created_at, dateFormat)
              }
              icon={
                hasCounterFiled
                  ? t("icon_hourglass_top", "hourglass_top")
                  : t("icon_schedule", "schedule")
              }
              iconColorClass={
                hasCounterFiled
                  ? "text-[var(--accent)]"
                  : "text-[var(--warning)]"
              }
            />
            <StatBox
              label={t("mason_dmca_dispute_stat", "Dispute Status")}
              value={
                isSettled
                  ? t("resolved", "Resolved")
                  : hasCounterFiled
                    ? t("mason_dmca_10_14d_clock", "10–14d Restoration Clock")
                    : t("mason_dmca_eligible_to_dispute", "Eligible to Contest")
              }
              icon={t("icon_gavel", "gavel")}
              iconColorClass={
                isSettled
                  ? "text-[var(--success)]"
                  : hasCounterFiled
                    ? "text-[var(--accent)]"
                    : "text-[var(--warning)]"
              }
            />
          </div>
        </SidePanelHeroCard>

        {/* SECTION 1: REPORTED TARGETS & CLAIM STATEMENT */}
        <UniversalGroup
          title={t("dmca_admin_sec_targets", "Reported Content & Reference")}
          icon={t("icon_fingerprint", "fingerprint")}
        >
          {(notice.resolved_targets.length > 0 || Boolean(notice.work_url)) && (
            <div
              className={`grid grid-cols-1 ${
                notice.resolved_targets.length + (notice.work_url ? 1 : 0) > 1
                  ? "sm:grid-cols-2"
                  : ""
              } gap-4 w-full`}
            >
              {notice.resolved_targets.map((target, idx) => (
                <UniversalCard
                  key={`${target.identifier}-${idx}`}
                  layout="vertical-compact"
                  icon={
                    target.kind === "blueprint"
                      ? t("icon_layers", "layers")
                      : t("icon_inventory_2", "inventory_2")
                  }
                  title={target.title}
                  subtitle={`#${String(target.identifier || "").slice(0, 8)}`}
                  statusColor={isSettled ? "success" : "warning"}
                  onClick={() =>
                    setInspectTarget({
                      identifier: target.identifier,
                      kind:
                        target.kind === "blueprint" || target.kind === "collection"
                          ? target.kind
                          : "mod",
                      title: target.title,
                      is_held: Number(target.compliance_tier || 0) >= 1,
                    })
                  }
                  imageOverlay={
                    <span className={VAULT_CHIP_CLASS}>
                      <span
                        className={`material-symbols-outlined !text-[12px] ${
                          isSettled
                            ? "text-[var(--success)]"
                            : "text-[var(--warning)]"
                        }`}
                      >
                        {isSettled
                          ? t("icon_public", "public")
                          : t("icon_visibility_off", "visibility_off")}
                      </span>
                      <span
                        className={
                          isSettled
                            ? "text-[var(--success)]"
                            : "text-[var(--warning)]"
                        }
                      >
                        {isSettled
                          ? t("live", "Live")
                          : Number(target.compliance_tier || 0) >= 1
                            ? `${t("stat_tier", "Tier")} ${Number(target.compliance_tier || 5)}`
                            : t("mason_dmca_auto_filtered_chip", "Pending Review")}
                      </span>
                    </span>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full text-[10px] font-bold text-[var(--subtext)]">
                      <span>
                        {target.kind === "blueprint"
                          ? t("term_blueprint", "{Blueprint}")
                          : t("term_mod", "{Mod}")}
                      </span>
                      <span className="font-mono">{shortRef}</span>
                    </div>
                  }
                />
              ))}

              {notice.work_url && (
                <UniversalCard
                  layout="vertical-compact"
                  icon={t("icon_link", "link")}
                  title={t(
                    "dmca_work_url_opt_label",
                    "Original Work / Reference URL"
                  )}
                  subtitle={String(notice.work_url).replace(/^https?:\/\//i, "")}
                  onClick={() => openExternalWorkUrl(notice.work_url)}
                  imageOverlay={
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_public", "public")}
                      </span>
                      <span>
                        {t("dmca_external_ref_chip", "External Reference")}
                      </span>
                    </span>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      <span>{t("link", "Link")}</span>
                      <span className="text-[var(--text)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                        <span>{t("dmca_open_reference_url", "Open Link")}</span>
                        <span className="material-symbols-outlined !text-sm">
                          {t("icon_open_in_new", "open_in_new")}
                        </span>
                      </span>
                    </div>
                  }
                />
              )}
            </div>
          )}

          {notice.work_description && (
            <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5 no-text-case">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                {t(
                  "dmca_sworn_statement_label",
                  "Sworn Claim & Infringement Statement"
                )}
              </span>
              <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                {notice.work_description}
              </p>
            </div>
          )}

          {(notice.last_mason_note || notice.resolution_notes) && (
            <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--accent)_24%,transparent)] flex flex-col gap-1.5 no-text-case">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                {t("mason_dmca_staff_note_label", "Spoke Oversight Note")}
              </span>
              <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                {notice.last_mason_note || notice.resolution_notes}
              </p>
            </div>
          )}
        </UniversalGroup>

        {/* SECTION 2: COUNTER-NOTICE STATUS OR § 512(g)(3) COUNTER-NOTICE FILING FORM */}
        {isSettled ? (
          <UniversalGroup
            title={t("mason_dmca_settled_heading", "Claim Resolved & Listing Active")}
            icon={t("icon_check_circle", "check_circle")}
          >
            <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--success)_30%,transparent)] flex items-start gap-3 no-text-case">
              <span className="material-symbols-outlined !text-[20px] text-[var(--success)] shrink-0 mt-0.5">
                {t("icon_verified", "verified")}
              </span>
              <p className="text-xs text-[var(--text)] leading-relaxed m-0">
                {t(
                  "mason_dmca_settled_desc",
                  "This DMCA notice has been resolved or rejected and your content is live on public {Nexus} feeds (Tier 0)."
                )}
              </p>
            </div>
          </UniversalGroup>
        ) : String(notice.notice_type || "").toLowerCase() === "take_it_down_ncii" ? (
          <UniversalGroup
            title={t(
              "take_it_down_mason_notice_heading",
              "Federal TAKE IT DOWN Act 48-Hour Statutory Notice (Pub. L. 119-12)"
            )}
            icon={t("icon_policy", "policy")}
          >
            <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--warning)_30%,transparent)] flex items-start gap-3 no-text-case">
              <span className="material-symbols-outlined !text-[20px] text-[var(--warning)] shrink-0 mt-0.5">
                {t("icon_gavel", "gavel")}
              </span>
              <p className="text-xs text-[var(--text)] leading-relaxed m-0">
                {t(
                  "take_it_down_mason_notice_desc",
                  "This entry was soft-hidden as Tier 6 under the federal TAKE IT DOWN Act (48-hour non-consensual intimate depiction / AI digital forgery mandate). Unlike copyright claims, TAKE IT DOWN Act notices are not subject to 17 U.S.C. § 512(g)(3) counter-notice restoration; contact Spoke Oversight support if this record was misidentified."
                )}
              </p>
            </div>
          </UniversalGroup>
        ) : hasCounterFiled ? (
          <UniversalGroup
            title={t(
              "mason_dmca_counter_active_heading",
              "17 U.S.C. § 512(g)(3) Counter-Notice Active"
            )}
            icon={t("icon_hourglass_top", "hourglass_top")}
          >
            <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] flex flex-col gap-2.5 no-text-case">
              <div className="flex items-start gap-3">
                <span className="material-symbols-outlined !text-[20px] text-[var(--accent)] shrink-0 mt-0.5">
                  {t("icon_gavel", "gavel")}
                </span>
                <p className="text-xs text-[var(--text)] leading-relaxed m-0">
                  {t(
                    "mason_dmca_counter_active_desc",
                    "Your sworn § 512(g)(3) counter-notice is on file. Under federal safe-harbor rules, your content becomes eligible for restoration to public {Nexus} after 10–14 business days unless the claimant notifies Spoke Oversight that they have filed a court action."
                  )}
                </p>
              </div>
              {notice.counter_notice_statement && (
                <div className="glass-panel rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-xs text-[var(--subtext)] whitespace-pre-wrap">
                  {notice.counter_notice_statement}
                </div>
              )}
            </div>
          </UniversalGroup>
        ) : (
          <UniversalGroup
            title={t(
              "mason_dmca_fight_claim_heading",
              "Contest Takedown — File § 512(g)(3) Counter-Notice"
            )}
            icon={t("icon_gavel", "gavel")}
          >
            <div className="flex flex-col gap-4 w-full">
              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] flex items-start gap-3 no-text-case">
                <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
                  {t("icon_info", "info")}
                </span>
                <p className="text-[11px] text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "mason_dmca_counter_statutory_notice",
                    "If this claim was filed by mistake, misidentification, or against your own original/authorized work, you may submit a sworn 17 U.S.C. § 512(g)(3) counter-notice below. By statute, a valid counter-notice requires your real legal contact information and starts the 10–14 business day restoration clock."
                  )}
                </p>
              </div>

              {formError && (
                <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--danger)_36%,transparent)] text-xs font-bold text-[var(--danger)] no-text-case">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                <UniversalInput
                  label={`${t("dmca_legal_name_label", "Full Legal Name")} *`}
                  value={fullLegalName}
                  onChange={setFullLegalName}
                  placeholder={t(
                    "dmca_legal_name_ph",
                    "First and last legal name..."
                  )}
                />
                <UniversalInput
                  label={`${t("dmca_email_short_label", "Email Address")} *`}
                  value={replyEmail}
                  onChange={setReplyEmail}
                  placeholder={t(
                    "dmca_real_email_ph",
                    "Real routable email address..."
                  )}
                />
                <UniversalInput
                  label={`${t("dmca_phone_label", "Phone Number")} *`}
                  value={phone}
                  onChange={setPhone}
                  placeholder="+1 (555) 000-0000"
                />
                <UniversalInput
                  label={`${t("dmca_physical_address_label", "Mailing Address")} *`}
                  value={physicalAddress}
                  onChange={setPhysicalAddress}
                  placeholder={t(
                    "dmca_address_ph",
                    "Street number, city, state/region, postal code..."
                  )}
                />
              </div>

              <UniversalTextArea
                label={`${t(
                  "mason_dmca_counter_statement_label",
                  "Statement of Good-Faith Mistake or Misidentification"
                )} *`}
                value={counterStatement}
                onChange={setCounterStatement}
                rows={4}
                className="no-text-case"
                placeholder={t(
                  "mason_dmca_counter_statement_ph",
                  "Explain why the flagged {Mod} was removed or disabled as a result of mistake or misidentification (e.g., original code/assets created by you, licensed permission, or non-copyrightable mechanics)..."
                )}
              />

              <div className="flex flex-col gap-2.5 w-full">
                <div
                  onClick={() => setPerjuryMistakeAttested((v) => !v)}
                  className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3 cursor-pointer select-none no-text-case"
                >
                  <GlassCheckbox
                    checked={perjuryMistakeAttested}
                    onChange={() => setPerjuryMistakeAttested((v) => !v)}
                  />
                  <span className="text-xs text-[var(--text)] leading-relaxed">
                    {t(
                      "mason_dmca_attest_perjury",
                      "I swear, under penalty of perjury, that I have a good-faith belief the material was removed or disabled as a result of mistake or misidentification (17 U.S.C. § 512(g)(3)(C))."
                    )}
                  </span>
                </div>

                <div
                  onClick={() => setJurisdictionAttested((v) => !v)}
                  className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3 cursor-pointer select-none no-text-case"
                >
                  <GlassCheckbox
                    checked={jurisdictionAttested}
                    onChange={() => setJurisdictionAttested((v) => !v)}
                  />
                  <span className="text-xs text-[var(--text)] leading-relaxed">
                    {t(
                      "mason_dmca_attest_jurisdiction",
                      "I consent to the jurisdiction of the Federal District Court for my judicial district (or any judicial district in which the service provider may be found if outside the United States) and will accept service of process from the claimant or their agent (17 U.S.C. § 512(g)(3)(D))."
                    )}
                  </span>
                </div>

                <div
                  onClick={() => setForwardingAcknowledged((v) => !v)}
                  className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3 cursor-pointer select-none no-text-case"
                >
                  <GlassCheckbox
                    checked={forwardingAcknowledged}
                    onChange={() => setForwardingAcknowledged((v) => !v)}
                  />
                  <span className="text-xs text-[var(--text)] leading-relaxed">
                    {t(
                      "mason_dmca_attest_forwarding",
                      "I understand that under 17 U.S.C. § 512(g)(2)(B), a copy of this counter-notice is provided to the claimant to trigger the 10–14 business day restoration clock."
                    )}
                  </span>
                </div>
              </div>

              <UniversalInput
                label={`${t(
                  "dmca_signature_match_label",
                  "Electronic Signature (Type Full Legal Name)"
                )} *`}
                value={electronicSignature}
                onChange={setElectronicSignature}
                placeholder={
                  fullLegalName.trim() ||
                  t("dmca_signature_ph", "Must match full legal name...")
                }
              />

              <ActionButton
                variant="accent"
                icon={
                  submitting
                    ? t("icon_sync", "sync")
                    : t("icon_gavel", "gavel")
                }
                disabled={!canSubmitCounter}
                onClick={handleSubmitCounterNotice}
                className="w-full justify-center !py-3"
                label={
                  submitting
                    ? t("ui_btn_processing", "Processing...")
                    : t(
                        "mason_dmca_submit_counter_btn",
                        "Submit § 512(g)(3) Counter-Notice"
                      )
                }
              />
            </div>
          </UniversalGroup>
        )}

        <SpokeTargetDossierSidePanel
          isOpen={Boolean(inspectTarget)}
          onClose={() => setInspectTarget(null)}
          item={inspectTarget}
          spokeGame={
            notice.target_spoke_id
              ? { id: notice.target_spoke_id, name: notice.target_spoke_name }
              : null
          }
          backdropZ="z-[120200]"
          panelZ="z-[120201]"
        />
      </div>
    </SidePanel>
  );
}
