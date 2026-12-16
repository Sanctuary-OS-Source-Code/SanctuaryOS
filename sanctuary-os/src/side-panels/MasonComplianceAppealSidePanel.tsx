import { useEffect, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { supabaseAuth } from "../supabase";
import {
  ActionButton,
  CustomComplianceDropdown,
  CustomDropdown,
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
  normalizeExternalUrl,
  resolveActiveGatewayGameId,
} from "../hub-components/compliance/dmcaQueueHelpers";
import { formatSanctuaryDate } from "../utils/dateUtils";
import { invalidateHubCommandCache } from "../utils/hubCommandCache";

export interface MasonComplianceAppealInfo {
  ticket_id: string;
  target_mod_id: string | null;
  author_id?: string | null;
  status: string;
  is_open: boolean;
  outcome: "PENDING" | "CLEARED" | "ADJUSTED" | "UPHELD" | string;
  appeal_statement: string;
  requested_outcome: "clear_tier_0" | "reclassify_tier" | "false_positive_malware" | string;
  suggested_tier: number;
  reference_url: string | null;
  mason_name?: string | null;
  flagged_tier_at_submission?: number | null;
  resolution_note: string | null;
  resolved_tier: number | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MasonComplianceFlagRecord {
  mod_id: string;
  mod_name: string;
  master_author: string | null;
  mason_id: string | null;
  image_url: string | null;
  spoke_id: string;
  spoke_name: string;
  compliance_tier: number;
  status: string;
  is_pending_review: boolean;
  status_reason: string;
  updated_at: string;
  appeal: MasonComplianceAppealInfo | null;
}

export function getCanonicalComplianceTierLabel(
  tier: number,
  t: (key: string, fallback?: string) => string
): { label: string; colorClass: string } {
  switch (Number(tier)) {
    case 1:
      return {
        label: t("tier_1_fcl_explicit_label", "FCL — Explicit / Mature Content (T1)"),
        colorClass: "text-[var(--warning)]",
      };
    case 2:
      return {
        label: t("tier_2_fcl_illicit_label", "FCL — Illicit / Substance (T2)"),
        colorClass: "text-[var(--warning)]",
      };
    case 3:
      return {
        label: t("tier_3_fcl_violence_label", "FCL — Extreme Violence (T3)"),
        colorClass: "text-[var(--danger)]",
      };
    case 4:
      return {
        label: t("tier_4_fcl_taboo_label", "FCL — Taboo / Prohibited (T4)"),
        colorClass: "text-[var(--danger)]",
      };
    case 5:
      return {
        label: t("tier_5_dmca_label", "DMCA Copyright Hold — 17 U.S.C. § 512 (T5)"),
        colorClass: "text-[var(--warning)]",
      };
    case 6:
      return {
        label: t("tier_6_take_it_down_label", "TAKE IT DOWN Act — 48h NCII / Deepfake (T6)"),
        colorClass: "text-[var(--danger)]",
      };
    case 7:
      return {
        label: t(
          "tier_7_report_act_label",
          "REPORT Act — 18 U.S.C. § 2258A / 1-Yr NCMEC Vault (T7)"
        ),
        colorClass: "text-[var(--danger)]",
      };
    case 8:
      return {
        label: t("tier_8_malware_label", "Confirmed Malware / Security Threat (T8)"),
        colorClass: "text-[var(--danger)]",
      };
    default:
      return {
        label: t("tier_0_label", "Clean / Public Safe (T0)"),
        colorClass: "text-[var(--success)]",
      };
  }
}

export async function fetchMasonComplianceFlags(
  explicitGameId?: string
): Promise<MasonComplianceFlagRecord[]> {
  const token = useStore.getState().session?.access_token || "";
  if (!token) return [];
  const targetGameId = resolveActiveGatewayGameId(explicitGameId);
  if (!targetGameId) return [];

  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers: { Authorization: `Bearer ${token}` },
    body: {
      game_id: targetGameId,
      action: "list_mason_compliance_flags",
      payload: {},
    },
  });

  if (error || data?.error) {
    return [];
  }
  return Array.isArray(data?.items)
    ? (data.items as MasonComplianceFlagRecord[])
    : [];
}

export function isMasonComplianceFlagActive(
  item?: MasonComplianceFlagRecord | null
): boolean {
  if (!item) return false;
  const tier = Number(item.compliance_tier ?? 0);
  return tier >= 1 && tier <= 8 && tier !== 7;
}

export function MasonComplianceFlagCard({
  item,
  onSelect,
}: {
  item: MasonComplianceFlagRecord;
  onSelect: (item: MasonComplianceFlagRecord) => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const tierMeta = getCanonicalComplianceTierLabel(item.compliance_tier, t);
  const isCleared = Number(item.compliance_tier ?? 0) === 0;
  const hasOpenAppeal = Boolean(item.appeal?.is_open);
  const shortRef = `#${String(item.mod_id || "").slice(0, 8)}`;

  const chipIcon = isCleared
    ? t("icon_check_circle", "check_circle")
    : hasOpenAppeal
      ? t("icon_hourglass_top", "hourglass_top")
      : item.is_pending_review
        ? t("icon_schedule", "schedule")
        : t("icon_policy", "policy");

  const chipColor = isCleared
    ? "text-[var(--success)]"
    : hasOpenAppeal
      ? "text-[var(--accent)]"
      : item.is_pending_review
        ? "text-[var(--warning)]"
        : tierMeta.colorClass;

  const chipLabel = isCleared
    ? t("tier_clean", "Clean")
    : hasOpenAppeal
      ? t("comp_appeal_pending_chip", "Appeal Under Review")
      : item.is_pending_review
        ? t("pending", "Pending")
        : t("status_dd_confirmed", "Confirmed");

  return (
    <UniversalCard
      layout="vertical"
      icon={
        isCleared
          ? t("icon_check_circle", "check_circle")
          : hasOpenAppeal
            ? t("icon_hourglass_top", "hourglass_top")
            : t("icon_policy", "policy")
      }
      statusColor={
        isCleared
          ? "success"
          : hasOpenAppeal
            ? "accent"
            : item.compliance_tier === 3 || item.compliance_tier === 4 || item.compliance_tier >= 6
              ? "danger"
              : "warning"
      }
      isGhosted={isCleared}
      bannerTopLabel={t("compliance_tier", "Compliance Tier")}
      bannerTopRightLabel={shortRef}
      title={item.mod_name}
      subtitle={tierMeta.label}
      onClick={() => onSelect(item)}
      imageOverlay={
        <span className={VAULT_CHIP_CLASS}>
          <span className={`material-symbols-outlined !text-[12px] ${chipColor}`}>
            {chipIcon}
          </span>
          <span className={chipColor}>{chipLabel}</span>
        </span>
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-70 truncate">
            {`${shortRef} • ${formatSanctuaryDate(item.updated_at, dateFormat)}`}
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0">
            <span>
              {isCleared || hasOpenAppeal
                ? t("btn_inspect", "Inspect")
                : t("comp_appeal_review_cta", "Review & Appeal")}
            </span>
            <span className="material-symbols-outlined !text-sm">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0">
        {item.appeal?.resolution_note ||
          item.status_reason ||
          t(
            "comp_appeal_card_fallback_desc",
            "Flagged for compliance classification review. Open to inspect details or submit an appeal to Oversight."
          )}
      </p>
    </UniversalCard>
  );
}

export function MasonComplianceAppealSidePanel({
  item,
  isOpen,
  onClose,
  onAppealSubmitted,
}: {
  item: MasonComplianceFlagRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onAppealSubmitted?: () => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);

  const [requestedOutcome, setRequestedOutcome] = useState<string>("clear_tier_0");
  const [suggestedTier, setSuggestedTier] = useState<number>(1);
  const [appealStatement, setAppealStatement] = useState<string>("");
  const [referenceUrl, setReferenceUrl] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen || !item) return;
    if (item.appeal) {
      setRequestedOutcome(
        item.appeal.requested_outcome ||
          (item.compliance_tier === 8 ? "false_positive_malware" : "clear_tier_0")
      );
      setSuggestedTier(
        typeof item.appeal.suggested_tier === "number" &&
          item.appeal.suggested_tier >= 0 &&
          item.appeal.suggested_tier <= 4
          ? item.appeal.suggested_tier
          : 1
      );
      setAppealStatement(item.appeal.appeal_statement || "");
      setReferenceUrl(item.appeal.reference_url || "");
    } else {
      setRequestedOutcome(
        item.compliance_tier === 8 ? "false_positive_malware" : "clear_tier_0"
      );
      setSuggestedTier(1);
      setAppealStatement("");
      setReferenceUrl("");
    }
    setIsSubmitting(false);
  }, [isOpen, item?.mod_id]);

  if (!item) return null;

  const tierMeta = getCanonicalComplianceTierLabel(item.compliance_tier, t);
  const isCleared = Number(item.compliance_tier ?? 0) === 0;
  const hasOpenAppeal = Boolean(item.appeal?.is_open);
  const canSubmit = !isCleared && appealStatement.trim().length >= 15 && !isSubmitting;

  const handleSubmitAppeal = async () => {
    if (!canSubmit) return;
    const token = useStore.getState().session?.access_token || "";
    const targetGameId = resolveActiveGatewayGameId(item.spoke_id);
    if (!token || !targetGameId) {
      useStore
        .getState()
        .pushStatus(
          t("auth_signin_required", "Please sign in to submit an appeal."),
          "error"
        );
      return;
    }

    setIsSubmitting(true);
    try {
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: { Authorization: `Bearer ${token}` },
        body: {
          game_id: targetGameId,
          action: "submit_mason_compliance_appeal",
          payload: {
            mod_id: item.mod_id,
            requested_outcome: requestedOutcome,
            suggested_tier:
              requestedOutcome === "reclassify_tier" ? suggestedTier : 0,
            appeal_statement: appealStatement.trim(),
            reference_url: referenceUrl.trim() || null,
          },
        },
      });

      if (error || data?.error) {
        throw new Error(data?.error || error?.message || "Appeal submission failed");
      }

      invalidateHubCommandCache("mason");
      window.dispatchEvent(new CustomEvent("sanctuary-compliance-updated"));
      useStore
        .getState()
        .pushStatus(
          t(
            "comp_appeal_submitted_toast",
            "Compliance appeal submitted to Oversight for review."
          ),
          "success"
        );
      if (onAppealSubmitted) onAppealSubmitted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("identities_failed_prefix", "Failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("comp_appeal_panel_title", "Compliance Flag & Appeal")}
      subtitle={`${item.mod_name} • #${item.mod_id.slice(0, 8)}`}
      icon={t("icon_policy", "policy")}
      iconColorClass={
        isCleared
          ? "text-[var(--success)]"
          : item.compliance_tier === 3 || item.compliance_tier === 4 || item.compliance_tier >= 6
            ? "text-[var(--danger)]"
            : "text-[var(--warning)]"
      }
      widthClass="w-[90vw] md:w-[680px]"
      headerActions={
        !isCleared ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_send", "send")}
              tooltip={
                hasOpenAppeal
                  ? t("comp_appeal_update_btn", "Update Appeal")
                  : t("comp_appeal_submit_btn", "Submit Appeal")
              }
              variant="accent"
              disabled={!canSubmit}
              onClick={handleSubmitAppeal}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={
            isCleared
              ? t("icon_check_circle", "check_circle")
              : t("icon_policy", "policy")
          }
          overline={t("comp_appeal_overline", "Linked {Mason} Compliance Notice")}
          title={item.mod_name}
          description={t(
            "comp_appeal_hero_desc",
            "Inspect the assigned compliance classification on your {mod} or submit an appeal directly to Oversight."
          )}
          badge={tierMeta.label}
          badgeIcon={t("icon_policy", "policy")}
          variant={
            isCleared
              ? "success"
              : item.compliance_tier === 3 || item.compliance_tier === 4 || item.compliance_tier >= 6
                ? "danger"
                : "warning"
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <StatBox
              label={t("status", "Status")}
              value={
                isCleared
                  ? t("tier_clean", "Clean")
                  : item.is_pending_review
                    ? t("pending", "Pending")
                    : t("status_dd_confirmed", "Confirmed")
              }
              icon={
                isCleared
                  ? t("icon_check_circle", "check_circle")
                  : item.is_pending_review
                    ? t("icon_schedule", "schedule")
                    : t("icon_verified", "verified")
              }
              iconColorClass={
                isCleared
                  ? "text-[var(--success)]"
                  : item.is_pending_review
                    ? "text-[var(--warning)]"
                    : tierMeta.colorClass
              }
            />
            <StatBox
              label={t("comp_appeal_status_label", "Appeal Status")}
              value={
                item.appeal
                  ? item.appeal.is_open
                    ? t("comp_appeal_pending_chip", "Appeal Under Review")
                    : item.appeal.outcome === "CLEARED"
                      ? t("comp_appeal_outcome_cleared", "Approved (Cleared to T0)")
                      : item.appeal.outcome === "ADJUSTED"
                        ? t("comp_appeal_outcome_adjusted", "Tier Adjusted")
                        : t("comp_appeal_outcome_upheld", "Reviewed — Tier Upheld")
                  : t("comp_appeal_not_filed", "No Appeal Filed")
              }
              icon={
                item.appeal?.is_open
                  ? t("icon_hourglass_top", "hourglass_top")
                  : item.appeal?.outcome === "CLEARED"
                    ? t("icon_check_circle", "check_circle")
                    : t("icon_rate_review", "rate_review")
              }
              iconColorClass={
                item.appeal?.is_open
                  ? "text-[var(--accent)]"
                  : item.appeal?.outcome === "CLEARED"
                    ? "text-[var(--success)]"
                    : "text-[var(--subtext)]"
              }
            />
          </div>
        </SidePanelHeroCard>

        <UniversalGroup
          title={t("report_reason", "Reported / Flagged Context")}
          icon={t("icon_report", "report")}
        >
          <p className="text-xs font-semibold text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
            {item.status_reason ||
              t(
                "comp_appeal_card_fallback_desc",
                "Flagged for compliance classification review."
              )}
          </p>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
            <span className="text-[10px] font-mono text-[var(--subtext)] opacity-75">
              {`${t("lbl_uuid", "UUID")}: ${item.mod_id}`}
            </span>
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-75">
              {formatSanctuaryDate(item.updated_at, dateFormat)}
            </span>
          </div>
        </UniversalGroup>

        {item.appeal && !item.appeal.is_open && item.appeal.resolution_note && (
          <UniversalGroup
            title={t("comp_appeal_oversight_decision", "Oversight Appeal Decision")}
            icon={t("icon_verified", "verified")}
          >
            <p className="text-xs font-semibold text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
              {item.appeal.resolution_note}
            </p>
            {item.appeal.resolved_at && (
              <span className="text-[10px] font-mono text-[var(--subtext)] opacity-70">
                {formatSanctuaryDate(item.appeal.resolved_at, dateFormat)}
              </span>
            )}
          </UniversalGroup>
        )}

        {!isCleared && (
          <UniversalGroup
            title={
              hasOpenAppeal
                ? t("comp_appeal_update_heading", "Update Your Compliance Appeal")
                : t("comp_appeal_submit_heading", "Submit Compliance Appeal")
            }
            icon={t("icon_rate_review", "rate_review")}
          >
            <div className="flex flex-col gap-1.5 relative z-50">
              <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                {t("comp_appeal_requested_outcome", "Requested Review Outcome")}
              </label>
              <CustomDropdown
                disableTint={true}
                value={requestedOutcome}
                onChange={(v: string[]) =>
                  setRequestedOutcome(v[0] || "clear_tier_0")
                }
                options={[
                  {
                    id: "clear_tier_0",
                    label: t(
                      "comp_appeal_opt_clear_t0",
                      "Clear Flag — Restore Clean / Public Safe (T0)"
                    ),
                  },
                  {
                    id: "reclassify_tier",
                    label: t(
                      "comp_appeal_opt_reclassify",
                      "Reclassify FCL Compliance Tier (T1–T4)"
                    ),
                  },
                  {
                    id: "false_positive_malware",
                    label: t(
                      "comp_appeal_opt_false_positive",
                      "False-Positive Malware / Heuristic Verification"
                    ),
                  },
                ]}
              />
            </div>

            {requestedOutcome === "reclassify_tier" && (
              <div className="flex flex-col gap-1.5 relative z-40">
                <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                  {t("comp_appeal_suggested_tier", "Requested Compliance Tier")}
                </label>
                <CustomComplianceDropdown
                  value={suggestedTier}
                  onChange={setSuggestedTier}
                  allowedTiers={[0, 1, 2, 3, 4]}
                />
              </div>
            )}

            <div className="flex flex-col gap-1.5 relative z-30">
              <UniversalTextArea
                label={`${t("comp_appeal_statement_label", "Appeal Explanation & Context")} *`}
                value={appealStatement}
                onChange={setAppealStatement}
                className="min-h-[120px]"
                placeholder={t(
                  "comp_appeal_statement_ph",
                  "Explain why this {mod} should be cleared or reclassified (e.g., content audit context, false-positive details, or updated release notes)..."
                )}
              />
            </div>

            <div className="flex flex-col gap-1.5 relative z-20">
              <UniversalInput
                label={t(
                  "comp_appeal_ref_url_label",
                  "Supporting Release / Source URL (Optional)"
                )}
                value={referenceUrl}
                onChange={setReferenceUrl}
                placeholder={t(
                  "comp_appeal_ref_url_ph",
                  "https://..."
                )}
              />
              {item.appeal?.reference_url && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const clean = normalizeExternalUrl(item.appeal?.reference_url);
                      if (clean) handleOpenUrl(clean);
                    }}
                    className="text-[10px] font-black text-[var(--accent)] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_open_in_new", "open_in_new")}
                    </span>
                    <span>{t("open_link", "Open Link")}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end pt-2">
              <ActionButton
                variant="primary"
                icon={isSubmitting ? t("icon_sync", "sync") : t("icon_send", "send")}
                label={
                  isSubmitting
                    ? t("btn_submitting", "Submitting...")
                    : hasOpenAppeal
                      ? t("comp_appeal_update_btn", "Update Appeal")
                      : t("comp_appeal_submit_btn", "Submit Appeal")
                }
                disabled={!canSubmit}
                onClick={handleSubmitAppeal}
              />
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
