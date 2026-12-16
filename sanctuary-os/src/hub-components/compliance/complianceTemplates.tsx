import { useLexicon } from "../../LexiconContext";
import { HoverTooltip } from "../../shared";

export interface ComplianceQuickTemplate {
  id: string;
  label: string;
  body: string;
  tone?: "accent" | "warning" | "danger" | "success";
  icon?: string;
}

export function getDmcaTriageTemplates(
  t: (key: string, fallback?: string) => string
): ComplianceQuickTemplate[] {
  return [
    {
      id: "dmca_validate_notify",
      label: t("tpl_dmca_validate_label", "Validate Takedown & Notify {Mason}"),
      icon: t("icon_gavel", "gavel"),
      tone: "warning",
      body: t(
        "tpl_dmca_validate_body",
        "Validated sworn 17 U.S.C. § 512(c)(3) takedown notice after verifying target identifiers and claimant authorization. Content remains soft-hidden at Tier 5 across public catalogs and {Blueprints}; notice forwarded to the linked {Mason} with 10–14 business day § 512(g) counter-notice instructions."
      ),
    },
    {
      id: "dmca_hold_authority",
      label: t("tpl_dmca_authority_label", "Pause SLA — Verify Authority"),
      icon: t("icon_verified_user", "verified_user"),
      tone: "warning",
      body: t(
        "tpl_dmca_authority_body",
        "Paused pending 17 U.S.C. § 512(c)(3)(A)(i)/(vi) authority verification: Claimant must confirm corporate domain email or written authorization to act on behalf of the stated rights holder before permanent enforcement."
      ),
    },
    {
      id: "dmca_counter_window",
      label: t("tpl_dmca_counter_label", "Accept Counter-Notice (10–14d)"),
      icon: t("icon_hourglass_top", "hourglass_top"),
      tone: "accent",
      body: t(
        "tpl_dmca_counter_body",
        "Valid 17 U.S.C. § 512(g)(3) counter-notice received with Federal District Court jurisdiction consent. Forwarded to original claimant; material will restore to Tier 0 in 10–14 business days unless court-action notice is filed."
      ),
    },
    {
      id: "dmca_reject_512c3",
      label: t("tpl_dmca_reject_id_label", "Reject — Defective § 512(c)(3) ID"),
      icon: t("icon_cancel", "cancel"),
      tone: "success",
      body: t(
        "tpl_dmca_reject_id_body",
        "Rejected under 17 U.S.C. § 512(c)(3)(A): Filing uses an alias/unverifiable legal identity, omits a valid physical street address, or fails to identify specific infringing records. Restored to Tier 0."
      ),
    },
    {
      id: "dmca_reject_102b",
      label: t("tpl_dmca_reject_102b_label", "Reject — § 102(b) Non-Copyrightable"),
      icon: t("icon_info", "info"),
      tone: "success",
      body: t(
        "tpl_dmca_reject_102b_body",
        "Rejected under 17 U.S.C. § 102(b): Copyright protects original expression only — claims over {mod} ideas, gameplay mechanics, load-order rules, titles, or interpersonal disputes fail statutory subject-matter requirements. Restored to Tier 0."
      ),
    },
    {
      id: "dmca_restore_t0",
      label: t("tpl_dmca_restore_label", "Restore Material (Tier 0)"),
      icon: t("icon_restore", "restore"),
      tone: "success",
      body: t(
        "tpl_dmca_restore_body",
        "10–14 business day § 512(g)(2)(C) counter-notice window elapsed without notice of federal court action (or claim withdrawn by rights holder). Restored {Mod} to Tier 0 public visibility."
      ),
    },
  ];
}

export function getTakeItDownTriageTemplates(
  t: (key: string, fallback?: string) => string
): ComplianceQuickTemplate[] {
  return [
    {
      id: "tid_validate_t6",
      label: t("tpl_tid_validate_label", "Validate 48h Removal & Hash Scrub (T6)"),
      icon: t("icon_policy", "policy"),
      tone: "danger",
      body: t(
        "tpl_tid_validate_body",
        "Validated under 47 U.S.C. § 223a (Pub. L. 119-12) within the mandatory 48-hour statutory window. Permanently suppressed at Tier 6, scrubbed all known identical SHA-256 binary copies across public catalogs and {Blueprints}, and kept victim identity sealed."
      ),
    },
    {
      id: "tid_hold_guardian",
      label: t("tpl_tid_hold_rep_label", "Verify Guardian / Representative"),
      icon: t("icon_verified_user", "verified_user"),
      tone: "warning",
      body: t(
        "tpl_tid_hold_rep_body",
        "Content remains soft-hidden at Tier 6 while staff confirm authorized representative, parent, or legal guardian standing under Pub. L. 119-12 without disclosing reporter PII."
      ),
    },
    {
      id: "tid_escalate_report_act",
      label: t("tpl_tid_escalate_t7_label", "Escalate Minor Depiction to REPORT Act (T7)"),
      icon: t("icon_gpp_bad", "gpp_bad"),
      tone: "danger",
      body: t(
        "tpl_tid_escalate_t7_body",
        "Immediately escalated to Keepers Core Tier 7 Federal REPORT Act (18 U.S.C. § 2258A) 1-Year Encrypted Preservation Vault for NCMEC CyberTipline review. Strict zero uploader tip-off enforced."
      ),
    },
    {
      id: "tid_reject_out_of_scope",
      label: t("tpl_tid_reject_scope_label", "Reject — Outside § 223a NCII Scope"),
      icon: t("icon_cancel", "cancel"),
      tone: "success",
      body: t(
        "tpl_tid_reject_scope_body",
        "Reviewed within 48 hours and determined reported asset contains fictional game textures/avatars rather than an identifiable person's authentic or AI-forged intimate depiction under 47 U.S.C. § 223a. Restored to Tier 0."
      ),
    },
  ];
}

export function getKeeperInfractionTemplates(
  t: (key: string, fallback?: string) => string,
  isTakeItDown = false
): ComplianceQuickTemplate[] {
  if (isTakeItDown) {
    return [
      {
        id: "inf_tid_final_12h",
        label: t("tpl_inf_tid_12h_label", "Final 12h FTC Window Directive"),
        icon: t("icon_notification_important", "notification_important"),
        tone: "danger",
        body: t(
          "tpl_inf_tid_12h_body",
          "URGENT 48-HOUR TAKE IT DOWN ACT DIRECTIVE (47 U.S.C. § 223a): Less than 12 hours remain before FTC statutory breach exposure (~$53,088 per violation). Keepers Core Hour-36 duplicate-hash auto-purge has locked matching SHA-256 binaries at Tier 6 — Wayfinder staff must complete final triage audit immediately."
        ),
      },
      {
        id: "inf_tid_overdue_strike",
        label: t("tpl_inf_tid_overdue_label", "Formal 48h TAKE IT DOWN SLA Strike"),
        icon: t("icon_gavel", "gavel"),
        tone: "danger",
        body: t(
          "tpl_inf_tid_overdue_body",
          "Formal Partner Covenant Strike: Partner Spoke failed to complete human triage on a Federal TAKE IT DOWN Act (Pub. L. 119-12) notice within 48 hours, requiring Keepers Core emergency duplicate-hash suppression. Acknowledge and remediate queue coverage within 24 hours."
        ),
      },
    ];
  }

  return [
    {
      id: "inf_dmca_sla_overdue",
      label: t("tpl_inf_dmca_48h_label", "48h DMCA Relay SLA Breach"),
      icon: t("icon_schedule", "schedule"),
      tone: "warning",
      body: t(
        "tpl_inf_dmca_48h_body",
        "Partner Spoke exceeded the 48-hour statutory DMCA triage SLA under the Partner Covenant. Wayfinder & Oversight staff must review the sworn § 512(c)(3) notice immediately and either validate Tier 5 hold, request authority verification, or reject statutory deficiencies."
      ),
    },
    {
      id: "inf_dmca_counter_overdue",
      label: t("tpl_inf_dmca_counter_label", "Overdue 10–14d Counter Window"),
      icon: t("icon_hourglass_top", "hourglass_top"),
      tone: "warning",
      body: t(
        "tpl_inf_dmca_counter_body",
        "17 U.S.C. § 512(g)(2)(C) 10–14 business day counter-notice waiting window has elapsed. Confirm whether the claimant provided notice of a federal court action seeking a restraining order; if none was received, restore the {Mod} to Tier 0 immediately."
      ),
    },
    {
      id: "inf_repeat_sla_warning",
      label: t("tpl_inf_repeat_sla_label", "Repeat SLA Coverage Warning"),
      icon: t("icon_gpp_bad", "gpp_bad"),
      tone: "danger",
      body: t(
        "tpl_inf_repeat_sla_body",
        "Critical Governance Directive: Repeated overdue statutory compliance notices risk safe-harbor standing across the workspace. Appoint additional active Oversight officers or acknowledge handover readiness immediately."
      ),
    },
  ];
}

export function getFclModerationTemplates(
  t: (key: string, fallback?: string) => string,
  targetTier = 1
): ComplianceQuickTemplate[] {
  return [
    {
      id: "fcl_clear_t0",
      label: t("tpl_fcl_clear_t0_label", "Clear Flag — Safe Public Catalog (T0)"),
      icon: t("icon_check_circle", "check_circle"),
      tone: "success",
      body: t(
        "tpl_fcl_clear_t0_body",
        "Audited reported {Mod} and confirmed compliance with Tier 0 public catalog standards. Cleared pending flag and restored full public {Nexus} visibility."
      ),
    },
    {
      id: "fcl_confirm_t1",
      label: t("tpl_fcl_t1_label", "Confirm T1 Mature — {Mason} Notice"),
      icon: t("icon_18_up_rating", "18_up_rating"),
      tone: targetTier === 1 ? "accent" : "warning",
      body: t(
        "tpl_fcl_t1_body",
        "Confirmed FCL Tier 1 (Explicit / Mature Content): {Mod} contains 18+ adult assets or themes. Local {Vault} usage remains unrestricted for {Citizens}, while public {Nexus} discovery is isolated per FCL protocol. Linked {Mason} may appeal via Workshop if mature assets were removed."
      ),
    },
    {
      id: "fcl_confirm_t2",
      label: t("tpl_fcl_t2_label", "Confirm T2 Substance — {Mason} Notice"),
      icon: t("icon_medication", "medication"),
      tone: targetTier === 2 ? "accent" : "warning",
      body: t(
        "tpl_fcl_t2_body",
        "Confirmed FCL Tier 2 (Illicit / Substance Content): {Mod} features controlled-substance or contraband mechanics isolated from unrated public {Nexus} listings. Local {Vault} management remains permitted."
      ),
    },
    {
      id: "fcl_confirm_t3",
      label: t("tpl_fcl_t3_violence_label", "Confirm T3 Violence — {Mason} Notice"),
      icon: t("icon_local_fire_department", "local_fire_department"),
      tone: targetTier === 3 ? "accent" : "danger",
      body: t(
        "tpl_fcl_t3_violence_body",
        "Confirmed FCL Tier 3 (Extreme Violence): {Mod} contains graphic gore or lethal violence isolated from public {Nexus} and shared {Blueprints}. Local {Vault} management remains permitted."
      ),
    },
    {
      id: "fcl_confirm_t4",
      label: t("tpl_fcl_t4_taboo_label", "Confirm T4 Taboo — Public Delist"),
      icon: t("icon_block", "block"),
      tone: targetTier === 4 ? "accent" : "danger",
      body: t(
        "tpl_fcl_t4_taboo_body",
        "Confirmed FCL Tier 4 (Taboo / Prohibited Content): Delisted from all public {Nexus} catalogs and shared {Blueprints} under workspace FCL policy."
      ),
    },
    {
      id: "fcl_appeal_uphold",
      label: t("tpl_fcl_appeal_uphold_label", "Uphold Tier After {Mason} Appeal"),
      icon: t("icon_gavel", "gavel"),
      tone: "warning",
      body: t(
        "tpl_fcl_appeal_uphold_body",
        "Reviewed {Mason} appeal and inspected current binary/package assets: restricted content remains present in the distributed archive. Current FCL classification is upheld until a sanitized revision hash is published."
      ),
    },
    {
      id: "fcl_appeal_approve",
      label: t("tpl_fcl_appeal_approve_label", "Approve {Mason} Appeal (Restore T0)"),
      icon: t("icon_verified", "verified"),
      tone: "success",
      body: t(
        "tpl_fcl_appeal_approve_body",
        "Approved {Mason} compliance appeal after verifying updated assets meet Tier 0 public safety guidelines. Restored {Mod} to full public {Nexus} discovery."
      ),
    },
  ];
}

export function getReportActCustodyTemplates(
  t: (key: string, fallback?: string) => string
): ComplianceQuickTemplate[] {
  return [
    {
      id: "ra_ncmec_logged",
      label: t("tpl_ra_ncmec_filed_label", "NCMEC CyberTipline Packet Submitted"),
      icon: t("icon_shield_lock", "shield_lock"),
      tone: "danger",
      body: t(
        "tpl_ra_ncmec_filed_body",
        "Submitted ESP forensic packet to NCMEC CyberTipline under 18 U.S.C. § 2258A. Encrypted 1-year § 2258A(h) preservation hold anchored; suspect account globally suspended with zero tip-off."
      ),
    },
    {
      id: "ra_le_hold",
      label: t("tpl_ra_le_hold_label", "Law Enforcement Preservation Hold"),
      icon: t("icon_lock_clock", "lock_clock"),
      tone: "warning",
      body: t(
        "tpl_ra_le_hold_body",
        "Extended encrypted forensic preservation hold pursuant to 18 U.S.C. § 2258A(h)(3) / formal law enforcement preservation request. Chain-of-custody SHA-256 digest verified."
      ),
    },
    {
      id: "ra_false_positive",
      label: t("tpl_ra_false_pos_label", "False Positive — Restore Tier 0"),
      icon: t("icon_restore", "restore"),
      tone: "success",
      body: t(
        "tpl_ra_false_pos_body",
        "Completed human Keeper forensic audit: confirmed reported asset contains benign non-exploitative game content with zero 18 U.S.C. § 2258A indicators. Dismissed false positive and restored affected catalog records to Tier 0."
      ),
    },
  ];
}

export function getKeeperInfractionResolutionTemplates(
  t: (key: string, fallback?: string) => string
): ComplianceQuickTemplate[] {
  return [
    {
      id: "inf_res_remediated",
      label: t("tpl_inf_res_remediated_label", "SLA Queue Remediated & Verified"),
      icon: t("icon_check_circle", "check_circle"),
      tone: "success",
      body: t(
        "tpl_inf_res_remediated_body",
        "Verified that Partner Spoke Wayfinder & Oversight staff completed triage on all overdue statutory notices and restored active 48-hour queue coverage. Infraction closed in good standing."
      ),
    },
    {
      id: "inf_res_36h_verified",
      label: t("tpl_inf_res_36h_label", "Hour-36 TAKE IT DOWN Audit Completed"),
      icon: t("icon_policy", "policy"),
      tone: "success",
      body: t(
        "tpl_inf_res_36h_body",
        "Confirmed Spoke staff completed human audit following Keepers Core Hour-36 duplicate-hash auto-purge under 47 U.S.C. § 223a. All matching SHA-256 copies remain suppressed at Tier 6."
      ),
    },
  ];
}

export function ComplianceQuickTemplatePicker({
  templates,
  currentValue,
  onSelect,
  label,
}: {
  templates: ComplianceQuickTemplate[];
  currentValue?: string;
  onSelect: (body: string) => void;
  label?: string;
}) {
  const { t } = useLexicon();
  if (!Array.isArray(templates) || templates.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 w-full no-text-case">
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 flex items-center gap-1.5">
          <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
            {t("icon_quickreply", "quickreply")}
          </span>
          <span>
            {label ||
              t("compliance_quick_templates_label", "Quick Response Templates")}
          </span>
        </span>
        {currentValue && currentValue.trim().length > 0 && (
          <button
            type="button"
            onClick={() => onSelect("")}
            className="text-[10px] font-bold text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer"
          >
            {t("clear", "Clear")}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
        {templates.map((tpl) => {
          const isSelected =
            Boolean(currentValue) &&
            String(currentValue).trim() === tpl.body.trim();
          const iconColor =
            tpl.tone === "danger"
              ? "text-[var(--danger)]"
              : tpl.tone === "warning"
                ? "text-[var(--warning)]"
                : tpl.tone === "success"
                  ? "text-[var(--success)]"
                  : "text-[var(--accent)]";
          const tooltipVariant =
            tpl.tone === "danger"
              ? "danger"
              : tpl.tone === "warning"
                ? "warning"
                : tpl.tone === "success"
                  ? "accent"
                  : "info";

          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelect(tpl.body)}
              className={`relative group/tpl w-full text-left p-2.5 rounded-2xl glass-surface border transition-all cursor-pointer flex items-center gap-2.5 min-w-0 no-text-case ${
                isSelected
                  ? "border-[var(--accent)] sa-glass-active"
                  : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
              }`}
            >
              <div className="w-8 h-8 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0">
                <span
                  className={`material-symbols-outlined !text-[16px] ${iconColor}`}
                >
                  {tpl.icon || t("icon_quickreply", "quickreply")}
                </span>
              </div>

              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="text-xs font-black text-[var(--text)] truncate leading-snug">
                  {tpl.label}
                </span>
                <span className="text-[10px] font-medium text-[var(--subtext)] opacity-80 truncate leading-tight">
                  {tpl.body}
                </span>
              </div>

              <span
                className={`material-symbols-outlined !text-[16px] shrink-0 transition-opacity ${
                  isSelected
                    ? "text-[var(--accent)] opacity-100"
                    : "text-[var(--subtext)] opacity-45 group-hover/tpl:opacity-90 group-hover/tpl:text-[var(--accent)]"
                }`}
              >
                {isSelected
                  ? t("icon_check_circle", "check_circle")
                  : t("icon_add_circle_outline", "add_circle_outline")}
              </span>

              <HoverTooltip
                title={tpl.label}
                subtitle={tpl.body}
                icon={tpl.icon || t("icon_quickreply", "quickreply")}
                variant={tooltipVariant}
                normalFont={true}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
