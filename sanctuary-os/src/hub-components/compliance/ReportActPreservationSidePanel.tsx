import { useEffect, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { supabaseAuth } from "../../supabase";
import {
  ActionButton,
  handleOpenUrl,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  StatBox,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import {
  UniversalGroup,
  UniversalInput,
  UniversalTextArea,
} from "../../components/universal/UniversalLayout";
import { SidePanelPillToggle } from "../../components/layouts/ElevatedHubLayout";
import { invalidateHubCommandCache } from "../../utils/hubCommandCache";
import { formatSanctuaryDate } from "../../utils/dateUtils";
import {
  SpokeTargetDossierSidePanel,
  type SpokeTargetPreResolvedMeta,
} from "../../landing/SpokeTargetDossierSidePanel";
import type { LegalTargetItem } from "../../landing/DmcaAndLegalFlowSteps";
import { normalizeExternalUrl } from "./dmcaQueueHelpers";
import {
  detectOfflinePrivateKeyFormat,
  unsealStatutoryEnvelopeLocally,
} from "../../lib/statutoryHybridVaultKeys";
import {
  ComplianceQuickTemplatePicker,
  getReportActCustodyTemplates,
} from "./complianceTemplates";

export interface ReportActPreservationRecord {
  id: string;
  source_notice_id?: string | null;
  ticket_id?: string | null;
  report_category: string;
  intake_channel: string;
  target_scope: "hub" | "spoke";
  target_spoke_id?: string | null;
  target_spoke_name?: string | null;
  target_identifiers: string[];
  preserved_dna_hashes: string[];
  affected_user_id?: string | null;
  escalated_by_user_id?: string | null;
  capsule_sha256: string;
  preservation_status:
    | "PENDING_NCMEC_REPORT"
    | "NCMEC_REPORTED_PRESERVING"
    | "LAW_ENFORCEMENT_HOLD"
    | "DISMISSED_FALSE_POSITIVE"
    | "RETENTION_EXPIRED_PURGED";
  ncmec_report_id?: string | null;
  ncmec_reported_at?: string | null;
  preserve_until: string;
  legal_hold: boolean;
  suspect_account_locked: boolean;
  tip_off_suppressed: boolean;
  audit_trail?: Array<{
    at?: string;
    action?: string;
    actor_id?: string | null;
    ncmec_report_id?: string;
    notes?: string | null;
  }>;
  metadata?: Record<string, any>;
  created_at: string;
  updated_at?: string;
  retention_days_remaining?: number;
  can_purge_expired?: boolean;
  requires_offline_unseal?: boolean;
  forensic_summary?: {
    statutory_authority?: string;
    reported_url?: string | null;
    report_narrative?: string | null;
    reporter_contact?: {
      full_legal_name?: string | null;
      email?: string | null;
      company_or_agent?: string | null;
    } | null;
    matched_artifacts?: Array<{
      id?: string;
      name?: string;
      master_author?: string;
      url?: string;
      status?: string;
      compliance_tier?: number;
      created_at?: string;
    }>;
    commingled_account_context?: {
      suspect_profile_id?: string | null;
      spoke_masons?: any[];
      spoke_profile?: any;
      hub_profile?: any;
      commingled_catalog_entries?: any[];
      commingled_dispatches?: any[];
    } | null;
  } | null;
}

export async function fetchKeeperReportActPreservations(): Promise<
  ReportActPreservationRecord[]
> {
  const token = useStore.getState().session?.access_token || "";
  if (!token) return [];
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers: { Authorization: `Bearer ${token}` },
    body: {
      action: "keeper_list_report_act_preservations",
      payload: {},
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to fetch REPORT Act vault");
  }
  return Array.isArray(data?.preservations) ? data.preservations : [];
}

export function getReportActStatusMeta(
  status: string | undefined,
  t: (key: string, fallback?: string) => string
) {
  const clean = String(status || "PENDING_NCMEC_REPORT").toUpperCase();
  if (clean === "PENDING_NCMEC_REPORT") {
    return {
      label: t("report_act_status_pending_ncmec", "Pending NCMEC Report"),
      iconName: t("icon_gpp_bad", "gpp_bad"),
      iconColorClass: "text-[var(--danger)]",
      color: "var(--danger)",
      variant: "danger" as const,
    };
  }
  if (clean === "LAW_ENFORCEMENT_HOLD") {
    return {
      label: t("report_act_status_le_hold", "Law Enforcement Hold"),
      iconName: t("icon_shield_lock", "shield_lock"),
      iconColorClass: "text-[var(--warning)]",
      color: "var(--warning)",
      variant: "warning" as const,
    };
  }
  if (clean === "NCMEC_REPORTED_PRESERVING") {
    return {
      label: t("report_act_status_preserving", "NCMEC Filed • 1-Yr Vault"),
      iconName: t("icon_lock_clock", "lock_clock"),
      iconColorClass: "text-[var(--accent)]",
      color: "var(--accent)",
      variant: "accent" as const,
    };
  }
  if (clean === "DISMISSED_FALSE_POSITIVE") {
    return {
      label: t("report_act_status_dismissed", "Dismissed (False Positive)"),
      iconName: t("icon_task_alt", "task_alt"),
      iconColorClass: "text-[var(--success)]",
      color: "var(--success)",
      variant: "success" as const,
    };
  }
  return {
    label: t("report_act_status_purged", "1-Yr Expired & Purged"),
    iconName: t("icon_delete_forever", "delete_forever"),
    iconColorClass: "text-[var(--subtext)]",
    color: "var(--subtext)",
    variant: "default" as const,
  };
}

export function getReportActCategoryLabel(
  cat: string | undefined,
  t: (key: string, fallback?: string) => string
): string {
  const clean = String(cat || "csam_2258a").toLowerCase();
  if (clean === "child_trafficking") {
    return t(
      "report_act_cat_trafficking",
      "Child Trafficking (§ 2258A / § 1591)"
    );
  }
  if (clean === "minor_enticement_coercion") {
    return t(
      "report_act_cat_enticement",
      "Online Enticement / Coercion of Minors (§ 2422(b))"
    );
  }
  if (clean === "fosta_sesta") {
    return t("report_act_cat_fosta", "FOSTA-SESTA Sex Trafficking (§ 2421A)");
  }
  return t("report_act_cat_csam", "CSAM / Child Sexual Exploitation (§ 2258A)");
}

interface ReportActPreservationCardProps {
  record: ReportActPreservationRecord;
  gamesMap?: Record<string, any>;
  onSelect: (record: ReportActPreservationRecord) => void;
}

export function ReportActPreservationCard({
  record,
  gamesMap = {},
  onSelect,
}: ReportActPreservationCardProps) {
  const { t } = useLexicon();
  const statusMeta = getReportActStatusMeta(record.preservation_status, t);
  const categoryLabel = getReportActCategoryLabel(record.report_category, t);
  const sid = String(record.target_spoke_id || "").trim();
  const scopeLabel =
    record.target_spoke_name ||
    (sid && gamesMap[sid]?.name) ||
    t("dmca_scope_core", "Keepers Core");
  const primaryArtifact = record.forensic_summary?.matched_artifacts?.[0];
  const shortRef = `#${String(record.id || "").slice(0, 8)}`;
  const daysLeft = Number(record.retention_days_remaining ?? 0);

  return (
    <UniversalCard
      layout="vertical"
      statusColor={statusMeta.color}
      icon={statusMeta.iconName}
      bannerTopLabel={t("tier_7_report_act_short", "Tier 7 • REPORT Act")}
      bannerTopRightLabel={
        record.ncmec_report_id
          ? `NCMEC #${record.ncmec_report_id}`
          : `${daysLeft}d`
      }
      bannerBottomLabel={scopeLabel}
      title={primaryArtifact?.name || `${categoryLabel} ${shortRef}`}
      subtitle={
        <span className="no-text-case text-[11px]">
          {[
            categoryLabel,
            `${Array.isArray(record.preserved_dna_hashes) ? record.preserved_dna_hashes.length : 0} SHA-256`,
            shortRef,
          ].join(" • ")}
        </span>
      }
      description={
        record.forensic_summary?.report_narrative ? (
          <span className="line-clamp-2 text-xs text-[var(--subtext)]">
            {record.forensic_summary.report_narrative}
          </span>
        ) : undefined
      }
      imageOverlay={
        <span className={`${VAULT_CHIP_CLASS} min-w-0 max-w-full`}>
          <span
            className={`material-symbols-outlined !text-[12px] shrink-0 ${statusMeta.iconColorClass}`}
          >
            {statusMeta.iconName}
          </span>
          <span className={`truncate ${statusMeta.iconColorClass}`}>
            {statusMeta.label}
          </span>
        </span>
      }
      onClick={() => onSelect(record)}
      className="w-full h-full"
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[10px] font-black opacity-70 text-[var(--subtext)] flex items-center gap-1.5">
            <span className="material-symbols-outlined !text-[12px]">
              {t("icon_lock_clock", "lock_clock")}
            </span>
            <span>
              {`${t("report_act_preserve_until_short", "Hold Until")} ${new Date(
                record.preserve_until
              ).toLocaleDateString()}`}
            </span>
          </span>
          <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] capitalize tracking-widest transition-colors flex items-center gap-1 shrink-0">
            <span>{t("report_act_inspect_capsule_btn", "Inspect Capsule")}</span>
            <span className="material-symbols-outlined !text-sm">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    />
  );
}

interface ReportActPreservationSidePanelProps {
  record: ReportActPreservationRecord | null;
  isOpen: boolean;
  onClose: () => void;
  gamesMap?: Record<string, any>;
  onRefresh?: () => Promise<void> | void;
}

export function ReportActPreservationSidePanel({
  record,
  isOpen,
  onClose,
  gamesMap = {},
  onRefresh,
}: ReportActPreservationSidePanelProps) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const [ncmecReportId, setNcmecReportId] = useState("");
  const [auditNote, setAuditNote] = useState("");
  const [legalHoldToggle, setLegalHoldToggle] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [offlinePrivKey, setOfflinePrivKey] = useState("");
  const [showOfflineKeyPrompt, setShowOfflineKeyPrompt] = useState(false);
  const [localForensic, setLocalForensic] = useState<
    ReportActPreservationRecord["forensic_summary"]
  >(null);
  const [dossierTarget, setDossierTarget] = useState<{
    item: LegalTargetItem;
    spokeGame: any | null;
    preResolved?: SpokeTargetPreResolvedMeta;
  } | null>(null);

  useEffect(() => {
    if (!record) return;
    setNcmecReportId(String(record.ncmec_report_id || ""));
    setLegalHoldToggle(Boolean(record.legal_hold));
    setAuditNote("");
    setDossierTarget(null);
    setOfflinePrivKey("");
    setShowOfflineKeyPrompt(false);
    setLocalForensic(null);
  }, [record?.id, record?.ncmec_report_id, record?.legal_hold]);

  if (!record) return null;

  const forensicSummary = record.forensic_summary || localForensic || null;

  const handleLocalUnseal = async () => {
    if (isBusy || !detectOfflinePrivateKeyFormat(offlinePrivKey)) return;
    setIsBusy(true);
    try {
      // Red-Team MED-01: fetch the SEALED capsule (audited) and decrypt in-browser; the key never leaves.
      const token = useStore.getState().session?.access_token || "";
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: {
          action: "keeper_update_report_act_preservation",
          payload: {
            preservation_id: record.id,
            sub_action: "RELEASE_SEALED_CAPSULE",
            notes: auditNote.trim() || undefined,
          },
        },
      });
      if (error || data?.error || !data?.sealed_envelope) {
        throw new Error(
          error?.message ||
            data?.error ||
            t(
              "statutory_local_unseal_failed_toast",
              "Local unseal failed. Check that this is the offline private key matching the envelope."
            )
        );
      }
      const opened = await unsealStatutoryEnvelopeLocally({
        sealedEnvelope: String(data.sealed_envelope),
        expectedAadContext: `report_act:${record.id}`,
        serverAadContext: data.aad_context,
        privateKeyMaterial: offlinePrivKey,
      });
      if (!opened) {
        throw new Error(
          t(
            "statutory_local_unseal_failed_toast",
            "Local unseal failed. Check that this is the offline private key matching the envelope."
          )
        );
      }
      setLocalForensic(opened as ReportActPreservationRecord["forensic_summary"]);
      setOfflinePrivKey("");
      setShowOfflineKeyPrompt(false);
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setIsBusy(false);
    }
  };

  const statusMeta = getReportActStatusMeta(record.preservation_status, t);
  const categoryLabel = getReportActCategoryLabel(record.report_category, t);
  const sid = String(record.target_spoke_id || "").trim();
  const spokeGame = (sid && gamesMap[sid]) || null;
  const scopeLabel =
    record.target_spoke_name ||
    spokeGame?.name ||
    t("dmca_scope_core", "Keepers Core");
  const commingled = forensicSummary?.commingled_account_context || null;
  const matchedArtifacts = forensicSummary?.matched_artifacts || [];
  const preservedHashes = Array.isArray(record.preserved_dna_hashes)
    ? record.preserved_dna_hashes
    : [];
  const auditTrail = Array.isArray(record.audit_trail) ? record.audit_trail : [];

  const invokePreservationAction = async (
    subAction:
      | "EXPORT_NCMEC_PACKET"
      | "RECORD_NCMEC_REPORT"
      | "TOGGLE_LEGAL_HOLD"
      | "DISMISS_FALSE_POSITIVE"
      | "PURGE_EXPIRED_CAPSULE",
    extraPayload: Record<string, any> = {}
  ) => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const token = useStore.getState().session?.access_token || "";
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: {
          action: "keeper_update_report_act_preservation",
          payload: {
            preservation_id: record.id,
            sub_action: subAction,
            notes: auditNote.trim() || undefined,
            ...extraPayload,
          },
        },
      });
      if (error || data?.error || data?.ok === false) {
        throw new Error(
          error?.message || data?.error || "Failed to update REPORT Act capsule"
        );
      }

      if (subAction === "EXPORT_NCMEC_PACKET" && data?.packet) {
        const packet = { ...data.packet };
        if (data?.requires_local_unseal) {
          if (!localForensic) {
            setShowOfflineKeyPrompt(true);
            useStore
              .getState()
              .pushStatus(
                t(
                  "report_act_unseal_before_export_toast",
                  "Unseal the forensic capsule locally with the offline private key before exporting."
                ),
                "warning"
              );
            return;
          }
          packet.forensic_and_commingled_evidence = localForensic;
        }
        const blob = new Blob([JSON.stringify(packet, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const dlUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = dlUrl;
        anchor.download = `ncmec-esp-preservation-${record.id.slice(0, 8)}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(dlUrl);
        useStore
          .getState()
          .pushStatus(
            t(
              "report_act_exported_packet_toast",
              "NCMEC CyberTipline ESP forensic packet exported (.json)."
            ),
            "success"
          );
        return;
      }

      invalidateHubCommandCache("keeper");
      invalidateHubCommandCache("oversight");
      invalidateHubCommandCache("wayfinder");

      if (subAction === "RECORD_NCMEC_REPORT") {
        useStore
          .getState()
          .pushStatus(
            t(
              "report_act_ncmec_recorded_toast",
              "NCMEC CyberTipline Report ID recorded — 1-year § 2258A(h) preservation clock anchored and suspect account locked."
            ),
            "success"
          );
      } else if (subAction === "TOGGLE_LEGAL_HOLD") {
        useStore
          .getState()
          .pushStatus(
            t(
              "report_act_legal_hold_updated_toast",
              "Law Enforcement hold and statutory retention window updated."
            ),
            "success"
          );
      } else if (subAction === "DISMISS_FALSE_POSITIVE") {
        useStore
          .getState()
          .pushStatus(
            t(
              "report_act_dismissed_toast",
              "False-positive report dismissed and affected catalog entries restored to Tier 0."
            ),
            "success"
          );
      } else if (subAction === "PURGE_EXPIRED_CAPSULE") {
        useStore
          .getState()
          .pushStatus(
            t(
              "report_act_purged_toast",
              "Expired forensic ciphertext purged following statutory 1-year retention."
            ),
            "success"
          );
      }

      setAuditNote("");
      await onRefresh?.();
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        title={t(
          "report_act_panel_title",
          "Federal REPORT Act Preservation Capsule"
        )}
        subtitle={`#${record.id.slice(0, 8)} • 18 U.S.C. § 2258A(h)`}
        icon={t("icon_gpp_bad", "gpp_bad")}
        iconColorClass="text-[var(--danger)]"
        widthClass="w-[92vw] md:w-[820px]"
        backdropZ="z-[50150]"
        panelZ="z-[50151]"
        headerActions={
          <PanelHeaderGroup>
            {onRefresh && (
              <PanelHeaderButton
                icon={t("icon_refresh", "refresh")}
                tooltip={t("refresh", "Refresh")}
                onClick={onRefresh}
              />
            )}
            <PanelHeaderButton
              icon={t("icon_download", "download")}
              tooltip={t(
                "report_act_export_ncmec_btn",
                "Export NCMEC CyberTipline Packet (.json)"
              )}
              onClick={() => invokePreservationAction("EXPORT_NCMEC_PACKET")}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 pb-8">
          <SidePanelHeroCard
            icon={statusMeta.iconName}
            overline={`${scopeLabel} • #${record.id.slice(0, 8)} • ${t(
              "tier_7_report_act_short",
              "Tier 7 • REPORT Act"
            )}`}
            title={matchedArtifacts[0]?.name || categoryLabel}
            description={t(
              "report_act_hero_desc",
              "18 U.S.C. § 2258A(h) requires 1-year NIST-aligned encrypted preservation of reported artifacts and commingled account records with strict zero tip-off to the suspect uploader."
            )}
            badge={statusMeta.label}
            badgeIcon={statusMeta.iconName}
            variant={statusMeta.variant}
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
              <StatBox
                label={t("report_act_retention_stat", "1-Year Mandatory Hold")}
                value={`${Number(record.retention_days_remaining ?? 0)}d (${formatSanctuaryDate(
                  record.preserve_until,
                  dateFormat
                )})`}
                icon={t("icon_lock_clock", "lock_clock")}
                iconColorClass="text-[var(--warning)]"
              />
              <StatBox
                label={t("report_act_tipoff_stat", "Uploader Tip-Off Shield")}
                value={
                  record.tip_off_suppressed
                    ? t("report_act_tipoff_suppressed", "Zero Tip-Off Enforced")
                    : t("active", "Active")
                }
                icon={t("icon_visibility_off", "visibility_off")}
                iconColorClass="text-[var(--success)]"
              />
              <StatBox
                label={t("report_act_suspect_lock_stat", "Suspect Account")}
                value={
                  record.suspect_account_locked
                    ? t("report_act_suspect_locked", "Globally Suspended")
                    : record.affected_user_id
                      ? t("report_act_suspect_pending", "Locks on NCMEC Confirm")
                      : t("report_act_no_account", "Unlinked / External")
                }
                icon={
                  record.suspect_account_locked
                    ? t("icon_block", "block")
                    : t("icon_person_alert", "person_alert")
                }
                iconColorClass={
                  record.suspect_account_locked
                    ? "text-[var(--danger)]"
                    : "text-[var(--warning)]"
                }
              />
            </div>
          </SidePanelHeroCard>

          {/* NCMEC CyberTipline Filing & ESP Packet Export */}
          <UniversalGroup
            title={t(
              "report_act_ncmec_group_title",
              "NCMEC CyberTipline Report & ESP Packet"
            )}
            icon={t("icon_verified_user", "verified_user")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-7">
                <UniversalInput
                  label={t(
                    "report_act_ncmec_id_label",
                    "NCMEC CyberTipline Report ID / Confirmation #"
                  )}
                  value={ncmecReportId}
                  onChange={setNcmecReportId}
                  placeholder={t(
                    "report_act_ncmec_id_ph",
                    "Enter CyberTipline Report ID..."
                  )}
                  className="no-text-case font-mono"
                />
              </div>
              <div className="sm:col-span-5">
                <ActionButton
                  variant="danger"
                  className="w-full justify-center"
                  icon={
                    isBusy
                      ? t("icon_sync", "sync")
                      : t("icon_gavel", "gavel")
                  }
                  disabled={isBusy || ncmecReportId.trim().length < 3}
                  onClick={() =>
                    invokePreservationAction("RECORD_NCMEC_REPORT", {
                      ncmec_report_id: ncmecReportId.trim(),
                    })
                  }
                  label={
                    record.ncmec_report_id
                      ? t("report_act_update_ncmec_btn", "Update NCMEC ID")
                      : t("report_act_record_ncmec_btn", "Confirm NCMEC Filing")
                  }
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              <span className="text-[11px] text-[var(--subtext)] no-text-case">
                {record.ncmec_reported_at
                  ? `${t(
                      "report_act_filed_at_prefix",
                      "CyberTipline filed"
                    )}: ${formatSanctuaryDate(record.ncmec_reported_at, dateFormat)}`
                  : t(
                      "report_act_export_help_note",
                      "Export the encrypted capsule's unsealed JSON evidence packet for NCMEC CyberTipline ESP submission."
                    )}
              </span>
              <ActionButton
                variant="glass"
                icon={t("icon_download", "download")}
                disabled={
                  isBusy ||
                  record.preservation_status === "RETENTION_EXPIRED_PURGED"
                }
                onClick={() => invokePreservationAction("EXPORT_NCMEC_PACKET")}
                label={t(
                  "report_act_export_ncmec_btn",
                  "Export NCMEC CyberTipline Packet (.json)"
                )}
              />
            </div>
          </UniversalGroup>

          {/* Forensic Digest, Matched Artifacts & Commingled Account Context */}
          <UniversalGroup
            title={t(
              "report_act_forensic_group_title",
              "Sealed Forensic Capsule & Commingled Evidence"
            )}
            icon={t("icon_fingerprint", "fingerprint")}
          >
            <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1 text-xs no-text-case">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                {t(
                  "report_act_capsule_digest_label",
                  "AES-256-GCM Capsule Integrity SHA-256"
                )}
              </span>
              <span className="font-mono text-[11px] text-[var(--text)] break-all">
                {record.capsule_sha256}
              </span>
            </div>

            {record.requires_offline_unseal && !localForensic && (
              <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_28%,transparent)] flex flex-col gap-2.5 no-text-case">
                {showOfflineKeyPrompt ? (
                  <>
                    <UniversalTextArea
                      label={t(
                        "dmca_offline_privkey_bundle_label",
                        "Offline Statutory Private Key (Hybrid Bundle or Legacy P-256 JWK)"
                      )}
                      value={offlinePrivKey}
                      onChange={setOfflinePrivKey}
                      rows={3}
                      placeholder={t(
                        "dmca_offline_privkey_bundle_placeholder",
                        "Paste the ssv2priv. bundle or a legacy P-256 private JWK"
                      )}
                      className="font-mono text-xs"
                    />
                    <span className="text-[11px] text-[var(--subtext)]">
                      {t(
                        "statutory_local_unseal_hint",
                        "Decrypted locally in your browser. The private key is never sent to the server."
                      )}
                    </span>
                    <div className="flex justify-end gap-2">
                      <ActionButton
                        variant="glass"
                        label={t("cancel", "Cancel")}
                        onClick={() => {
                          setShowOfflineKeyPrompt(false);
                          setOfflinePrivKey("");
                        }}
                      />
                      <ActionButton
                        variant="accent"
                        icon={t("icon_lock_open", "lock_open")}
                        disabled={!detectOfflinePrivateKeyFormat(offlinePrivKey) || isBusy}
                        label={t("dmca_decrypt_envelope_btn", "Unseal Envelope")}
                        onClick={handleLocalUnseal}
                      />
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <span className="text-xs text-[var(--subtext)]">
                      {t(
                        "report_act_offline_sealed_note",
                        "This forensic capsule is sealed to the offline statutory key. Unseal it locally to view the summary or export the full packet."
                      )}
                    </span>
                    <ActionButton
                      variant="accent"
                      icon={t("icon_lock_open", "lock_open")}
                      label={t("dmca_decrypt_envelope_btn", "Unseal Envelope")}
                      onClick={() => setShowOfflineKeyPrompt(true)}
                    />
                  </div>
                )}
              </div>
            )}

            {forensicSummary?.report_narrative && (
              <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1 text-xs no-text-case">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t(
                    "report_act_narrative_label",
                    "Intake Report & Factual Narrative"
                  )}
                </span>
                <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                  {forensicSummary?.report_narrative}
                </p>
              </div>
            )}

            {matchedArtifacts.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                {matchedArtifacts.map((art, idx) => {
                  const idToken = String(art.id || idx);
                  const cardItem: LegalTargetItem = {
                    identifier: idToken,
                    kind: "mod",
                    title: String(art.name || idToken),
                    subtitle: art.master_author
                      ? String(art.master_author)
                      : scopeLabel,
                    is_held: true,
                  };
                  return (
                    <UniversalCard
                      key={idToken}
                      layout="vertical-compact"
                      icon={t("icon_inventory_2", "inventory_2")}
                      title={cardItem.title}
                      subtitle={
                        art.master_author
                          ? `${t("by_prefix", "By")} ${art.master_author} • #${idToken.slice(0, 8)}`
                          : `${scopeLabel} • #${idToken.slice(0, 8)}`
                      }
                      onClick={() =>
                        setDossierTarget({
                          item: cardItem,
                          spokeGame,
                          preResolved: {
                            complianceTier: Number(art.compliance_tier ?? 7),
                            status: art.status || "blacklisted",
                            url: art.url || undefined,
                            createdAt: art.created_at || undefined,
                          },
                        })
                      }
                      imageOverlay={
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                            {t("icon_gpp_bad", "gpp_bad")}
                          </span>
                          <span className="text-[var(--danger)]">
                            {`${t("stat_tier", "Tier")} ${Number(
                              art.compliance_tier ?? 7
                            )}`}
                          </span>
                        </span>
                      }
                      footer={
                        <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          <span className="truncate">{scopeLabel}</span>
                          <span className="text-[var(--text)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                            <span>{t("view_dossier", "Inspect Dossier")}</span>
                            <span className="material-symbols-outlined !text-sm">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </span>
                        </div>
                      }
                    />
                  );
                })}
              </div>
            )}

            {forensicSummary?.reported_url && (
              <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-3 text-xs no-text-case">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("report_act_reported_url_label", "Reported External / Catalog URL")}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text)] truncate">
                    {forensicSummary?.reported_url}
                  </span>
                </div>
                <ActionButton
                  variant="glass"
                  icon={t("icon_open_in_new", "open_in_new")}
                  onClick={() => {
                    const safe = normalizeExternalUrl(
                      forensicSummary?.reported_url
                    );
                    if (safe) handleOpenUrl(safe);
                  }}
                  label={t("btn_open", "Open")}
                />
              </div>
            )}

            {preservedHashes.length > 0 && (
              <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--danger)_24%,transparent)] flex flex-col gap-1.5 text-xs no-text-case">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--danger)]">
                  {`${t(
                    "report_act_t7_quarantined_hashes_label",
                    "Tier 7 Quarantined SHA-256 Binary Hashes"
                  )} (${preservedHashes.length})`}
                </span>
                <div className="flex flex-col gap-1 max-h-28 overflow-y-auto font-mono text-[11px] text-[var(--text)]">
                  {preservedHashes.map((h) => (
                    <span key={h} className="break-all">
                      {h}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {commingled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                <StatBox
                  label={t("report_act_suspect_id_stat", "Suspect Profile UUID")}
                  value={
                    commingled.suspect_profile_id
                      ? `#${String(commingled.suspect_profile_id).slice(0, 8)}`
                      : t("none", "None")
                  }
                  icon={t("icon_person", "person")}
                  iconColorClass="text-[var(--warning)]"
                />
                <StatBox
                  label={t(
                    "report_act_commingled_mods_stat",
                    "Commingled {Mods} Preserved"
                  )}
                  value={String(
                    Array.isArray(commingled.commingled_catalog_entries)
                      ? commingled.commingled_catalog_entries.length
                      : 0
                  )}
                  icon={t("icon_inventory_2", "inventory_2")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t(
                    "report_act_commingled_posts_stat",
                    "Commingled {Dispatches}"
                  )}
                  value={String(
                    Array.isArray(commingled.commingled_dispatches)
                      ? commingled.commingled_dispatches.length
                      : 0
                  )}
                  icon={t("icon_forum", "forum")}
                  iconColorClass="text-[var(--accent)]"
                />
              </div>
            )}
          </UniversalGroup>

          {/* Law Enforcement Hold, False-Positive Dismissal & Retention Purge */}
          <UniversalGroup
            title={t(
              "report_act_controls_group_title",
              "Law Enforcement Hold & Statutory Retention Controls"
            )}
            icon={t("icon_shield_lock", "shield_lock")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <SidePanelPillToggle
                checked={legalHoldToggle}
                onChange={(next) => {
                  setLegalHoldToggle(next);
                  invokePreservationAction("TOGGLE_LEGAL_HOLD", {
                    legal_hold: next,
                  });
                }}
                label={t(
                  "report_act_legal_hold_toggle",
                  "Law Enforcement Preservation Hold"
                )}
                icon={t("icon_lock", "lock")}
                variant="warning"
              />
              <ActionButton
                variant="glass"
                icon={t("icon_more_time", "more_time")}
                disabled={isBusy}
                className="w-full justify-center"
                onClick={() =>
                  invokePreservationAction("TOGGLE_LEGAL_HOLD", {
                    legal_hold: true,
                    extend_days: 365,
                  })
                }
                label={t(
                  "report_act_extend_365_btn",
                  "Extend Hold +365 Days"
                )}
              />
            </div>

            <ComplianceQuickTemplatePicker
              templates={getReportActCustodyTemplates(t)}
              currentValue={auditNote}
              onSelect={setAuditNote}
            />

            <UniversalTextArea
              label={t(
                "report_act_audit_note_label",
                "Keeper Chain-of-Custody Note (Required for False-Positive Dismissal)"
              )}
              value={auditNote}
              onChange={setAuditNote}
              rows={2}
              className="no-text-case"
              placeholder={t(
                "report_act_audit_note_ph",
                "Record law enforcement subpoena reference, NCMEC supplement, or false-positive review findings..."
              )}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <ActionButton
                variant="glass"
                icon={t("icon_restore", "restore")}
                disabled={
                  isBusy ||
                  auditNote.trim().length < 5 ||
                  record.preservation_status === "DISMISSED_FALSE_POSITIVE"
                }
                className="w-full justify-center"
                onClick={() => invokePreservationAction("DISMISS_FALSE_POSITIVE")}
                label={t(
                  "report_act_dismiss_false_pos_btn",
                  "Dismiss False Positive (Restore Tier 0)"
                )}
              />
              <ActionButton
                variant="danger"
                icon={t("icon_delete_forever", "delete_forever")}
                disabled={isBusy || !record.can_purge_expired}
                className="w-full justify-center"
                onClick={() => invokePreservationAction("PURGE_EXPIRED_CAPSULE")}
                label={t(
                  "report_act_purge_expired_btn",
                  "Purge Expired Ciphertext"
                )}
              />
            </div>
          </UniversalGroup>

          {auditTrail.length > 0 && (
            <UniversalGroup
              title={t(
                "report_act_audit_trail_title",
                "Chain-of-Custody Audit Trail"
              )}
              icon={t("icon_history", "history")}
            >
              <div className="flex flex-col gap-2">
                {auditTrail.map((entry, idx) => (
                  <div
                    key={`${entry.at || idx}-${idx}`}
                    className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-1 text-xs no-text-case"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-black text-[11px] text-[var(--accent)]">
                        {entry.action || "EVENT"}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--subtext)]">
                        {entry.at
                          ? formatSanctuaryDate(entry.at, dateFormat)
                          : ""}
                      </span>
                    </div>
                    {entry.notes && (
                      <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                        {entry.notes}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      <SpokeTargetDossierSidePanel
        isOpen={Boolean(dossierTarget)}
        onClose={() => setDossierTarget(null)}
        item={dossierTarget?.item || null}
        spokeGame={dossierTarget?.spokeGame || null}
        preResolved={dossierTarget?.preResolved}
        backdropZ="z-[50250]"
        panelZ="z-[50251]"
      />
    </>
  );
}
