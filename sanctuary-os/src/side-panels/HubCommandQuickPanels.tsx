import { useState, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import { supabase, supabaseAuth } from "../supabase";
import { useStore } from "../store";
import { logArchitectAction, computeAuditDiff } from "../lib/audit";
import { invalidateNexusCatalogCache } from "../utils/nexusCatalogStats";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  ActionButton,
  CustomComplianceDropdown,
  PanelHeaderGroup,
  PanelHeaderButton,
  DashboardStatTile,
  SidePanelFilterBar,
  VAULT_CHIP_CLASS,
} from "../shared";
import {
  UniversalInput,
  UniversalTextArea,
  SidePanelPillToggle,
} from "../components/universal/UniversalLayout";
import { SpokeDatabaseHealthCard } from "../components/SpokeDatabaseHealthCard";
import { PartnerOnboardingChecklistCard } from "../components/PartnerOnboardingChecklist";
import { KeeperSpokeInfractionsSidePanel } from "./KeeperSpokeInfractionsSidePanel";
import { resolveEffectiveLaunchStage } from "../utils/roleScopes";
import {
  fetchSpokeComplianceInfractions,
  type SpokeComplianceInfraction,
  type SpokeInfractionSeverity,
} from "../utils/spokeInfractionsClient";
import { fetchSpokeOnboardingChecklist } from "../utils/spokeHealthClient";
import { mountApplyingSpokeExternalUserPreview } from "../utils/externalUserPreview";

/* ============================================================================
 * 1. ARCHITECT SCANNER (SCOUT CONSENSUS) QUICK SIDE PANEL
 * ============================================================================ */
export function CommandScoutReviewSidePanel({
  isOpen,
  onClose,
  scoutItem,
  onCompleted,
  onOpenFullQueue,
}: {
  isOpen: boolean;
  onClose: () => void;
  scoutItem: any | null;
  onCompleted: () => void;
  onOpenFullQueue?: () => void;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const [name, setName] = useState("");
  const [author, setAuthor] = useState("");
  const [version, setVersion] = useState("");
  const [subType, setSubType] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [complianceTier, setComplianceTier] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState(false);

  const defaultRoleLabel =
    activeGameSchema?.module_roles?.[0]?.label ||
    activeGameSchema?.module_roles?.[0]?.id ||
    t("artifact", "{Mod}");

  useEffect(() => {
    if (!scoutItem) return;
    setName(
      String(scoutItem.suggested_name || "")
        .replace(/_/g, " ")
        .trim()
    );
    setAuthor(String(scoutItem.suggested_author || "").trim());
    setVersion(String(scoutItem.suggested_version || "1.0.0").trim());
    setSubType(String(scoutItem.suggested_sub_type || scoutItem.suggested_type || "").trim());
    setUrl(String(scoutItem.suggested_url || "").trim());
    setDescription(String(scoutItem.description || "").trim());
    setComplianceTier(Math.min(4, Math.max(0, Number(scoutItem.compliance_tier || 0))));
  }, [scoutItem]);

  const handleDecision = async (decision: "approved" | "rejected") => {
    if (!scoutItem) return;
    setIsProcessing(true);
    try {
      if (decision === "approved") {
        let resolvedMasonId: string | null = null;
        if (author) {
          const { data: masonMatch } = await supabase
            .from("masons")
            .select("id")
            .ilike("name", author)
            .maybeSingle();
          if (masonMatch?.id) resolvedMasonId = masonMatch.id;
        }

        const targetTier = Math.min(4, Math.max(0, Number(complianceTier || 0)));
        const targetStatus = targetTier >= 1 ? "pending" : "verified";

        const { data: modData, error: insErr } = await supabase
          .from("mods")
          .insert({
            name: name || scoutItem.dna_hash,
            master_author: author || null,
            mason_id: resolvedMasonId,
            category_override: scoutItem.suggested_type || defaultRoleLabel,
            sub_type: subType || null,
            latest_version: version || "1.0.0",
            url: url || null,
            description: description || null,
            compliance_tier: targetTier,
            status: targetStatus,
            ...(targetTier >= 1
              ? {
                status_reason: `[ARCHITECT SCOUT QUEUE] Flagged Tier ${targetTier} for Oversight Compliance review`,
              }
              : {}),
          })
          .select()
          .single();

        if (insErr) throw insErr;

        if (modData?.id && scoutItem.dna_hash) {
          await supabase.from("mod_versions").upsert(
            {
              mod_id: modData.id,
              dna_hash: scoutItem.dna_hash,
              version_label: version || "1.0.0",
            },
            { onConflict: "dna_hash" }
          );
        }

        if (scoutItem.dna_hash) {
          await supabase
            .from("scout_suggestions")
            .update({ status: "approved" })
            .eq("dna_hash", scoutItem.dna_hash)
            .eq("status", "pending");
        } else {
          await supabase
            .from("scout_suggestions")
            .update({ status: "approved" })
            .eq("id", scoutItem.id);
        }

        await logArchitectAction(
          targetTier >= 1 ? "Flagged Scout Submission for Oversight Compliance" : "Approved Scout Submission",
          "scout_suggestions",
          name || scoutItem.dna_hash || scoutItem.id,
          targetTier >= 1 ? `Flagged Tier ${targetTier} (Pending)` : undefined,
          "Architect Console",
          false,
          computeAuditDiff(null, { name, latest_version: version, compliance_tier: targetTier, status: targetStatus })
        );
        useStore
          .getState()
          .pushStatus(
            targetTier >= 1
              ? t(
                "nexus_mod_flagged_compliance_toast",
                "{Mod} flagged for Oversight Compliance review (Pending)."
              )
              : t("scout_approved_toast", "Scanner submission approved."),
            targetTier >= 1 ? "warning" : "success"
          );
      } else {
        if (scoutItem.dna_hash) {
          await supabase
            .from("scout_suggestions")
            .update({ status: "rejected" })
            .eq("dna_hash", scoutItem.dna_hash)
            .eq("status", "pending");
        } else {
          await supabase
            .from("scout_suggestions")
            .update({ status: "rejected" })
            .eq("id", scoutItem.id);
        }
        await logArchitectAction(
          "Rejected Scout Submission",
          "scout_suggestions",
          name || scoutItem.dna_hash || scoutItem.id,
          undefined,
          "Architect Console",
          false
        );
        useStore
          .getState()
          .pushStatus(t("scout_rejected_toast", "Scanner submission rejected."), "info");
      }

      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen && Boolean(scoutItem)}
      onClose={onClose}
      title={t("scout_queue", "Scout Queue")}
      subtitle={t("scout_consensus_dossier", "Consensus Telemetry Review")}
      icon={t("icon_radar", "radar")}
      widthClass="w-[90vw] md:w-[580px]"
      headerActions={
        onOpenFullQueue ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_open_in_new", "open_in_new")}
              tooltip={t("open_scout_queue", "Open Full Scout Queue")}
              onClick={() => {
                onClose();
                onOpenFullQueue();
              }}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      {scoutItem && (
        <div className="space-y-4 mt-2 pb-6">
          <SidePanelHeroCard
            icon={t("icon_radar", "radar")}
            overline={author || t("unknown_author", "Unknown Author")}
            title={name || scoutItem.dna_hash || t("unknown", "Unknown")}
            description={t("scout_consensus_dossier", "Consensus Telemetry Review")}
            badge={`${scoutItem.submission_count || 1} ${t("submissions", "Submissions")}`}
            badgeIcon={t("icon_groups", "groups")}
          >
            {scoutItem.dna_hash && (
              <div className="pt-1 flex flex-wrap gap-1.5">
                <span className={`${VAULT_CHIP_CLASS} font-mono`}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                    {t("icon_fingerprint", "fingerprint")}
                  </span>
                  <span>{String(scoutItem.dna_hash).substring(0, 20)}...</span>
                </span>
              </div>
            )}
          </SidePanelHeroCard>

          <UniversalGroup title={t("consensus_metadata", "Consensus Metadata")} icon={t("icon_tune", "tune")}>
            <div className="space-y-3">
              <UniversalInput
                label={t("name", "Name")}
                value={name}
                onChange={(val) => setName(val)}
              />
              <div className="grid grid-cols-2 gap-3">
                <UniversalInput
                  label={t("author", "Author")}
                  value={author}
                  onChange={(val) => setAuthor(val)}
                />
                <UniversalInput
                  label={t("version", "Version")}
                  value={version}
                  onChange={(val) => setVersion(val)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <UniversalInput
                  label={t("category", "Category")}
                  value={subType}
                  onChange={(val) => setSubType(val)}
                />
                <UniversalInput
                  label={t("source_url", "Source URL")}
                  value={url}
                  onChange={(val) => setUrl(val)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                  {t("compliance_tier", "Compliance Tier")}
                </label>
                <CustomComplianceDropdown
                  value={complianceTier}
                  onChange={(val) => setComplianceTier(val)}
                  allowedTiers={[0, 1, 2, 3, 4]}
                />
              </div>
              <UniversalTextArea
                label={t("description", "Description")}
                value={description}
                rows={3}
                onChange={(val) => setDescription(val)}
              />
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]/40 w-full">
                <ActionButton
                  variant="danger"
                  icon={t("icon_close", "close")}
                  label={t("reject", "Reject")}
                  disabled={isProcessing}
                  onClick={() => handleDecision("rejected")}
                />
                <ActionButton
                  variant={complianceTier >= 1 ? "warning" : "primary"}
                  icon={complianceTier >= 1 ? t("icon_policy", "policy") : t("icon_verified", "verified")}
                  label={
                    complianceTier >= 1
                      ? t("submit_compliance_flag_btn", "Submit to Oversight Compliance")
                      : t("approve", "Approve")
                  }
                  disabled={isProcessing || !name.trim()}
                  onClick={() => handleDecision("approved")}
                />
              </div>
            </div>
          </UniversalGroup>
        </div>
      )}
    </SidePanel>
  );
}

/* ============================================================================
 * 2. ARCHITECT {MASON} SUBMISSION QUICK SIDE PANEL
 * ============================================================================ */
export function CommandMasonSubmissionSidePanel({
  isOpen,
  onClose,
  submission,
  onCompleted,
  onOpenMetadataEditor,
  onOpenFullQueue,
}: {
  isOpen: boolean;
  onClose: () => void;
  submission: any | null;
  onCompleted: () => void;
  onOpenMetadataEditor?: (modId: string) => void;
  onOpenFullQueue?: () => void;
}) {
  const { t } = useLexicon();
  const [rejectReason, setRejectReason] = useState("");
  const [complianceTier, setComplianceTier] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    setRejectReason("");
    setComplianceTier(Math.min(4, Math.max(0, Number(submission?.compliance_tier || 0))));
  }, [submission]);

  const handleApprove = async () => {
    if (!submission) return;
    setIsProcessing(true);
    try {
      const targetTier = Math.min(4, Math.max(0, Number(complianceTier || 0)));
      const targetStatus = targetTier >= 1 ? "pending" : "verified";
      const updatePayload: any = {
        compliance_tier: targetTier,
        status: targetStatus,
        ...(targetTier >= 1
          ? {
            status_reason: `[ARCHITECT MASON QUEUE] Flagged Tier ${targetTier} for Oversight Compliance review${rejectReason.trim() ? `: ${rejectReason.trim()}` : ""
              }`,
          }
          : {}),
      };
      const { error } = await supabase
        .from("mods")
        .update(updatePayload)
        .eq("id", submission.id);
      if (error) throw error;

      await logArchitectAction(
        targetTier >= 1 ? "Flagged Mod for Oversight Compliance" : "Updated Mod Metadata",
        "mods",
        submission.name || submission.id,
        targetTier >= 1 ? `Flagged Tier ${targetTier} (Pending)` : undefined,
        "Architect Console",
        false,
        computeAuditDiff(submission, { ...submission, ...updatePayload })
      );
      useStore
        .getState()
        .pushStatus(
          targetTier >= 1
            ? t(
              "nexus_mod_flagged_compliance_toast",
              "{Mod} flagged for Oversight Compliance review (Pending)."
            )
            : t("mason_sub_approved_toast", "{Mason} submission verified."),
          targetTier >= 1 ? "warning" : "success"
        );
      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!submission) return;
    if (!rejectReason.trim()) {
      useStore
        .getState()
        .pushStatus(t("prompt_reject_reason", "Enter rejection reason:"), "error");
      return;
    }
    setIsProcessing(true);
    try {
      const nextDesc = `${submission.description || ""}\n\nREJECTION REASON: ${rejectReason.trim()}`.trim();
      const { error } = await supabase
        .from("mods")
        .update({ status: "unverified", description: nextDesc })
        .eq("id", submission.id);
      if (error) throw error;

      await logArchitectAction(
        "Updated Mod Metadata",
        "mods",
        submission.name || submission.id,
        rejectReason.trim(),
        "Architect Console",
        false,
        computeAuditDiff(submission, { ...submission, status: "unverified" })
      );
      useStore
        .getState()
        .pushStatus(t("mason_sub_rejected_toast", "Submission returned to {Mason}."), "info");
      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen && Boolean(submission)}
      onClose={onClose}
      title={t("mason_queue", "{Mason} Queue")}
      subtitle={t("mason_queue_desc", "Review submissions from {masons}.")}
      icon={t("icon_construction", "construction")}
      widthClass="w-[90vw] md:w-[580px]"
      headerActions={
        <PanelHeaderGroup>
          {submission && onOpenMetadataEditor && (
            <PanelHeaderButton
              icon={t("icon_edit_note", "edit_note")}
              tooltip={t("edit_metadata", "Edit Metadata")}
              onClick={() => {
                onClose();
                onOpenMetadataEditor(submission.id);
              }}
            />
          )}
          {onOpenFullQueue && (
            <PanelHeaderButton
              icon={t("icon_open_in_new", "open_in_new")}
              tooltip={t("open_mason_queue", "Open Full {Mason} Queue")}
              onClick={() => {
                onClose();
                onOpenFullQueue();
              }}
            />
          )}
        </PanelHeaderGroup>
      }
    >
      {submission && (
        <div className="space-y-4 mt-2 pb-6">
          <SidePanelHeroCard
            icon={t("icon_extension", "extension")}
            overline={
              submission.mason_name ||
              submission.master_author ||
              t("verified_mason", "Verified {Mason}")
            }
            title={submission.name || t("untitled", "Untitled")}
            badge={t("under_review", "Under Review")}
            badgeIcon={t("icon_schedule", "schedule")}
          >
            <div className="grid grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t("category", "Category")}
                value={submission.sub_type || submission.category_override || t("artifact", "{Mod}")}
                icon={t("icon_category", "category")}
              />
              <StatBox
                label={t("version", "Version")}
                value={submission.latest_version || "1.0.0"}
                icon={t("icon_sell", "sell")}
              />
            </div>
          </SidePanelHeroCard>

          {submission.description && (
            <UniversalGroup title={t("description", "Description")} icon={t("icon_description", "description")}>
              <p className="text-xs text-[var(--subtext)] leading-relaxed whitespace-pre-wrap">
                {submission.description}
              </p>
            </UniversalGroup>
          )}

          <UniversalGroup title={t("compliance_tier", "Compliance Tier")} icon={t("icon_policy", "policy")}>
            <CustomComplianceDropdown
              value={complianceTier}
              onChange={(val) => setComplianceTier(val)}
              allowedTiers={[0, 1, 2, 3, 4]}
            />
          </UniversalGroup>

          <UniversalGroup title={t("review_notes", "Review / Rejection Note")} icon={t("icon_rate_review", "rate_review")}>
            <UniversalTextArea
              label={t("reason", "Reason")}
              placeholder={t("prompt_reject_reason", "Enter rejection reason (required to reject)...")}
              value={rejectReason}
              rows={3}
              onChange={(val) => setRejectReason(val)}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]/40 w-full">
              <ActionButton
                variant="danger"
                icon={t("icon_close", "close")}
                label={t("reject", "Reject")}
                disabled={isProcessing}
                onClick={handleReject}
              />
              <ActionButton
                variant={complianceTier >= 1 ? "warning" : "primary"}
                icon={complianceTier >= 1 ? t("icon_policy", "policy") : t("icon_verified", "verified")}
                label={
                  complianceTier >= 1
                    ? t("submit_compliance_flag_btn", "Submit to Oversight Compliance")
                    : t("approve", "Approve")
                }
                disabled={isProcessing}
                onClick={handleApprove}
              />
            </div>
          </UniversalGroup>
        </div>
      )}
    </SidePanel>
  );
}

/* ============================================================================
 * 3. ARCHITECT DIAGNOSTIC REPORT QUICK SIDE PANEL
 * ============================================================================ */
export function CommandDiagnosticDossierSidePanel({
  isOpen,
  onClose,
  diagnostic,
  onCompleted,
  onOpenFullDiagnostics,
}: {
  isOpen: boolean;
  onClose: () => void;
  diagnostic: any | null;
  onCompleted: () => void;
  onOpenFullDiagnostics?: () => void;
}) {
  const { t } = useLexicon();
  const [isProcessing, setIsProcessing] = useState(false);

  const handleSetModStatus = async (nextModStatus: "stable" | "broken") => {
    if (!diagnostic?.mod_id) return;
    setIsProcessing(true);
    try {
      const { error } = await supabase
        .from("mods")
        .update({ status: nextModStatus })
        .eq("id", diagnostic.mod_id);
      if (error) throw error;

      if (diagnostic.id) {
        await supabase
          .from("homestead_lab_logs")
          .update({ status: "reviewed" })
          .eq("id", diagnostic.id);
      }

      await logArchitectAction(
        `Diagnostic Verdict (${nextModStatus.toUpperCase()})`,
        "mods",
        diagnostic.mod_name || diagnostic.mod_id,
        undefined,
        "Architect Diagnostics",
        false,
        { status: { from: diagnostic.mod_status || "under_review", to: nextModStatus } }
      );
      useStore
        .getState()
        .pushStatus(t("diagnostic_status_saved", "Diagnostic status updated."), "success");
      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen && Boolean(diagnostic)}
      onClose={onClose}
      title={t("tab_diagnostics", "Diagnostics")}
      subtitle={t("lab_telemetry_dossier", "{Lab} Telemetry Dossier")}
      icon={t("icon_science", "science")}
      widthClass="w-[90vw] md:w-[600px]"
      headerActions={
        onOpenFullDiagnostics ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_open_in_new", "open_in_new")}
              tooltip={t("open_diagnostics_console", "Open Diagnostics & Known Error Rules")}
              onClick={() => {
                onClose();
                onOpenFullDiagnostics();
              }}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      {diagnostic && (
        <div className="space-y-4 mt-2 pb-6">
          <SidePanelHeroCard
            icon={t("icon_science", "science")}
            overline={diagnostic.mod_author || t("lab_diagnostic_entry", "{Lab} Report")}
            title={diagnostic.mod_name || t("unknown", "Unknown")}
            badge={t("pending", "Pending")}
            badgeIcon={t("icon_pending_actions", "pending_actions")}
          >
            <div className="grid grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t("status", "Status")}
                value={diagnostic.mod_status || t("under_review", "Under Review")}
                icon={t("icon_vital_signs", "vital_signs")}
              />
              <StatBox
                label={t("reported", "Reported")}
                value={
                  diagnostic.created_at
                    ? new Date(diagnostic.created_at).toLocaleDateString()
                    : t("recent", "Recent")
                }
                icon={t("icon_schedule", "schedule")}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border)]/40 w-full">
              <ActionButton
                variant="danger"
                icon={t("icon_broken_image", "broken_image")}
                label={t("mark_broken", "Mark Broken")}
                disabled={isProcessing || !diagnostic?.mod_id}
                onClick={() => handleSetModStatus("broken")}
              />
              <ActionButton
                variant="primary"
                icon={t("icon_verified", "verified")}
                label={t("mark_stable", "Mark Stable")}
                disabled={isProcessing || !diagnostic?.mod_id}
                onClick={() => handleSetModStatus("stable")}
              />
            </div>
          </SidePanelHeroCard>

          {(diagnostic.notes || diagnostic.exception_summary || diagnostic.log_content) && (
            <UniversalGroup title={t("telemetry_excerpt", "Telemetry Excerpt")} icon={t("icon_terminal", "terminal")}>
              <pre className="text-[11px] font-mono text-[var(--subtext)] whitespace-pre-wrap break-words max-h-64 overflow-y-auto p-3 rounded-xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_60%,transparent)]">
                {String(
                  diagnostic.notes ||
                  diagnostic.exception_summary ||
                  diagnostic.log_content ||
                  ""
                ).slice(0, 2400)}
              </pre>
            </UniversalGroup>
          )}
        </div>
      )}
    </SidePanel>
  );
}

/* ============================================================================
 * 4. UNIFIED REPORT RESOLUTION QUICK SIDE PANEL (NEXUS / BLUEPRINT / COMM-LINK)
 * ============================================================================ */
export function CommandReportResolutionSidePanel({
  isOpen,
  onClose,
  report,
  onCompleted,
  onOpenFullReports,
}: {
  isOpen: boolean;
  onClose: () => void;
  report: any | null;
  onCompleted: () => void;
  onOpenFullReports?: () => void;
}) {
  const { t } = useLexicon();
  const [resolutionReason, setResolutionReason] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    setResolutionReason("");
  }, [report]);

  const handleResolve = async (action: "dismiss" | "remove") => {
    if (!report) return;
    setIsProcessing(true);
    try {
      const contentType = report.content_type || report.metadata?.content_type;
      const table =
        report.metadata?.report_table ||
        (contentType === "collection"
          ? "content_flags"
          : report.source === "blueprint"
            ? "blueprint_reports"
            : report.source === "comm-link"
              ? "content_flags"
              : "nexus_reports");

      if (action === "dismiss") {
        const { error } = await supabase
          .from(table)
          .update({ status: "dismissed" })
          .eq("id", report.id);
        if (error) throw error;
        await logArchitectAction(
          `Dismissed Report: ${report.title}`,
          table,
          report.id,
          resolutionReason || undefined,
          undefined,
          false,
          { status: { from: report.status || "pending", to: "dismissed" } }
        );
      } else {
        if (contentType === "collection" && report.target_id) {
          await supabase
            .from("collections")
            .update({ status: "hidden", has_pending_flag: false })
            .eq("id", report.target_id);
        } else if (report.source === "nexus" && report.target_id) {
          await supabase
            .from("nexus_assets")
            .update({ is_public: false })
            .eq("id", report.target_id);
        } else if (report.source === "blueprint" && report.target_id) {
          await supabase
            .from("blueprints")
            .update({ is_public: false })
            .eq("id", report.target_id);
        } else if (report.source === "comm-link" && report.target_id) {
          if (contentType === "post") {
            await supabase.from("mason_posts").delete().eq("id", report.target_id);
          } else if (contentType === "comment") {
            await supabase.from("mason_post_comments").delete().eq("id", report.target_id);
          }
        }
        const { error } = await supabase
          .from(table)
          .update({ status: "resolved" })
          .eq("id", report.id);
        if (error) throw error;
        await logArchitectAction(
          `Resolved & Hidden Reported Target: ${report.title}`,
          table,
          report.id,
          resolutionReason || undefined,
          undefined,
          false,
          { status: { from: report.status || "pending", to: "resolved" } }
        );
      }

      useStore
        .getState()
        .pushStatus(t("report_resolved_toast", "Report updated."), "success");
      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen && Boolean(report)}
      onClose={onClose}
      title={t("nexus_reports", "{Nexus} Reports")}
      subtitle={t("moderation_report_dossier", "Reported Content Review")}
      icon={t("icon_flag", "flag")}
      widthClass="w-[90vw] md:w-[580px]"
      headerActions={
        onOpenFullReports ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_open_in_new", "open_in_new")}
              tooltip={t("open_reports_console", "Open Full Reports Console")}
              onClick={() => {
                onClose();
                onOpenFullReports();
              }}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      {report && (
        <div className="space-y-4 mt-2 pb-6">
          <SidePanelHeroCard
            icon={t("icon_flag", "flag")}
            overline={report.reporter_name || t("citizen", "{Citizen}")}
            title={report.title || t("reported_item", "Reported Item")}
            badge={String(report.source || "nexus").toUpperCase()}
            badgeIcon={t("icon_flag", "flag")}
          />

          <UniversalGroup title={t("report_reason", "Reported Reason")} icon={t("icon_report", "report")}>
            <p className="text-xs text-[var(--subtext)] leading-relaxed whitespace-pre-wrap">
              {report.reason || report.description || t("no_reason", "No reason provided")}
            </p>
          </UniversalGroup>

          <UniversalGroup title={t("moderator_note", "Moderator Resolution Note")} icon={t("icon_edit_note", "edit_note")}>
            <UniversalTextArea
              label={t("reason", "Reason")}
              value={resolutionReason}
              rows={3}
              placeholder={t("optional_audit_note", "Optional audit log note...")}
              onChange={(val) => setResolutionReason(val)}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]/40 w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_check_circle", "check_circle")}
                label={t("dismiss", "Dismiss")}
                disabled={isProcessing}
                onClick={() => handleResolve("dismiss")}
              />
              <ActionButton
                variant="danger"
                icon={t("icon_visibility_off", "visibility_off")}
                label={t("unpublish_and_resolve", "Hide Target & Resolve")}
                disabled={isProcessing}
                onClick={() => handleResolve("remove")}
              />
            </div>
          </UniversalGroup>
        </div>
      )}
    </SidePanel>
  );
}

/* ============================================================================
 * 5. OVERSIGHT / WAYFINDER MALWARE THREAT MANIFEST QUICK SIDE PANEL
 * ============================================================================ */
export function CommandMalwareManifestSidePanel({
  isOpen,
  onClose,
  manifest,
  onCompleted,
  onOpenManualFlag,
  onOpenFullMalware,
}: {
  isOpen: boolean;
  onClose: () => void;
  manifest: any | null;
  onCompleted: () => void;
  onOpenManualFlag?: () => void;
  onOpenFullMalware?: () => void;
}) {
  const { t } = useLexicon();
  const [isProcessing, setIsProcessing] = useState(false);

  const handleStatusUpdate = async (newStatus: "confirmed" | "dismissed") => {
    if (!manifest) return;
    setIsProcessing(true);
    try {
      const { error } = await supabase
        .from("malware_reports")
        .update({ status: newStatus })
        .eq("id", manifest.id);
      if (error) throw error;

      await logArchitectAction(
        `Updated malware report status to: ${newStatus}`,
        "malware_reports",
        manifest.id,
        undefined,
        "Malware & Manifests",
        false,
        { status: { from: manifest.status || "pending", to: newStatus } }
      );
      useStore
        .getState()
        .pushStatus(t("malware_manifest_updated", "Threat manifest updated."), "success");
      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsProcessing(false);
    }
  };

  const displayName =
    manifest?.mod_name ||
    manifest?.file_name ||
    (manifest?.detected_hash ? String(manifest.detected_hash).substring(0, 16) : "") ||
    t("threat_manifest", "Threat Manifest");

  return (
    <SidePanel
      isOpen={isOpen && Boolean(manifest)}
      onClose={onClose}
      title={t("malware_manifests", "Malware & Manifests")}
      subtitle={t("threat_manifest_dossier", "Threat Telemetry Inspection")}
      icon={t("icon_coronavirus", "coronavirus")}
      widthClass="w-[90vw] md:w-[600px]"
      headerActions={
        <PanelHeaderGroup>
          {onOpenManualFlag && (
            <PanelHeaderButton
              icon={t("icon_gpp_bad", "gpp_bad")}
              tooltip={t("manual_flag_title", "Manual Compliance / Malware Flag")}
              onClick={() => {
                onClose();
                onOpenManualFlag();
              }}
            />
          )}
          {onOpenFullMalware && (
            <PanelHeaderButton
              icon={t("icon_open_in_new", "open_in_new")}
              tooltip={t("open_malware_console", "Open Malware & Heuristics")}
              onClick={() => {
                onClose();
                onOpenFullMalware();
              }}
            />
          )}
        </PanelHeaderGroup>
      }
    >
      {manifest && (
        <div className="space-y-4 mt-2 pb-6">
          <SidePanelHeroCard
            icon={t("icon_coronavirus", "coronavirus")}
            overline={manifest.matched_rule || manifest.threat_type || t("heuristic_alert", "Heuristic Match")}
            title={displayName}
            badge={String(manifest.status || "pending").toUpperCase()}
            badgeIcon={t("icon_warning", "warning")}
            variant="danger"
          >
            <div className="grid grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t("file_target", "Target File")}
                value={manifest.file_name || manifest.mod_name || t("unknown", "Unknown")}
                icon={t("icon_description", "description")}
              />
              <StatBox
                label={t("detected", "Detected")}
                value={
                  manifest.created_at
                    ? new Date(manifest.created_at).toLocaleDateString()
                    : t("recent", "Recent")
                }
                icon={t("icon_schedule", "schedule")}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border)]/40 w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_check_circle", "check_circle")}
                label={t("false_positive_dismiss", "False Positive")}
                disabled={isProcessing}
                onClick={() => handleStatusUpdate("dismissed")}
              />
              <ActionButton
                variant="danger"
                icon={t("icon_gpp_bad", "gpp_bad")}
                label={t("confirm_threat", "Confirm Threat")}
                disabled={isProcessing}
                onClick={() => handleStatusUpdate("confirmed")}
              />
            </div>
          </SidePanelHeroCard>

          {(manifest.details || manifest.matched_pattern || manifest.detected_hash) && (
            <UniversalGroup title={t("signature_telemetry", "Signature Telemetry")} icon={t("icon_terminal", "terminal")}>
              <pre className="text-[11px] font-mono text-[var(--subtext)] whitespace-pre-wrap break-words max-h-56 overflow-y-auto p-3 rounded-xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_60%,transparent)]">
                {JSON.stringify(
                  {
                    hash: manifest.detected_hash,
                    matched_rule: manifest.matched_rule || manifest.matched_pattern,
                    details: manifest.details || manifest.reason,
                  },
                  null,
                  2
                )}
              </pre>
            </UniversalGroup>
          )}
        </div>
      )}
    </SidePanel>
  );
}

/* ============================================================================
 * 6. OVERSIGHT / WAYFINDER COMPLIANCE TIER REVIEW QUICK SIDE PANEL
 * ============================================================================ */
export function CommandComplianceReviewSidePanel({
  isOpen,
  onClose,
  modItem,
  onCompleted,
  onOpenMetadataEditor,
  onOpenFullCompliance,
}: {
  isOpen: boolean;
  onClose: () => void;
  modItem: any | null;
  onCompleted: () => void;
  onOpenMetadataEditor?: (modId: string) => void;
  onOpenFullCompliance?: () => void;
}) {
  const { t } = useLexicon();
  const [editTier, setEditTier] = useState<number>(1);
  const [editReason, setEditReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!modItem) return;
    setEditTier(Number(modItem.compliance_tier ?? 1));
    setEditReason("");
  }, [modItem]);

  const handleSave = async () => {
    if (!modItem) return;
    if (!editReason.trim()) {
      useStore
        .getState()
        .pushStatus(
          t("identities_req_reason", "Reason is required when changing compliance tier."),
          "error"
        );
      return;
    }

    setIsSubmitting(true);
    try {
      const nextStatus = editTier >= 7 ? "blacklisted" : "verified";
      if (editTier === 7) {
        const state = useStore.getState();
        const token = state.session?.access_token || "";
        const activeWs = Array.isArray(state.workspaces)
          ? state.workspaces.find((w: any) => w.id === state.activeWorkspaceId)
          : null;
        const targetGameId = activeWs?.game_id || activeWs?.schema_id || state.activeGameSchema?.id;
        if (token && targetGameId) {
          const { supabaseAuth } = await import("../supabase");
          await supabaseAuth.functions.invoke("game-gateway", {
            headers: { Authorization: `Bearer ${token}` },
            body: {
              game_id: String(targetGameId),
              action: "escalate_spoke_report_act",
              payload: {
                target_identifiers: [modItem.id],
                notes: editReason.trim(),
              },
            },
          });
        }
      }
      const { error } = await supabase.rpc("secure_upsert_cloud_file", {
        p_token: useStore.getState().session?.access_token || "",
        p_target: "mods",
        p_payload: {
          id: modItem.id,
          compliance_tier: editTier,
          status: nextStatus,
          status_reason: editReason.trim(),
        },
      });
      if (error) throw error;

      await logArchitectAction(
        `Changed compliance tier from ${modItem.compliance_tier} to ${editTier}`,
        "mods",
        modItem.name || modItem.id,
        editReason.trim() || "Compliance Review",
        "Oversight Compliance",
        false,
        {
          compliance_tier: { from: modItem.compliance_tier, to: editTier },
          status: { from: modItem.status, to: nextStatus },
        }
      );
      useStore
        .getState()
        .pushStatus(t("identities_updated", "Success"), "success");
      invalidateNexusCatalogCache({ dispatchEvent: true });
      onCompleted();
      onClose();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
          "error"
        );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen && Boolean(modItem)}
      onClose={onClose}
      title={t("tab_compliance", "Compliance")}
      subtitle={t("compliance_tier_dossier", "Compliance Tier Classification")}
      icon={t("icon_policy", "policy")}
      widthClass="w-[90vw] md:w-[580px]"
      headerActions={
        <PanelHeaderGroup>
          {modItem && onOpenMetadataEditor && (
            <PanelHeaderButton
              icon={t("icon_edit_note", "edit_note")}
              tooltip={t("edit_metadata", "Edit Metadata")}
              onClick={() => {
                onClose();
                onOpenMetadataEditor(modItem.id);
              }}
            />
          )}
          {onOpenFullCompliance && (
            <PanelHeaderButton
              icon={t("icon_open_in_new", "open_in_new")}
              tooltip={t("open_compliance_console", "Open Full Compliance View")}
              onClick={() => {
                onClose();
                onOpenFullCompliance();
              }}
            />
          )}
        </PanelHeaderGroup>
      }
    >
      {modItem && (
        <div className="space-y-4 mt-2 pb-6">
          <SidePanelHeroCard
            icon={t("icon_policy", "policy")}
            overline={modItem.master_author || t("artifact", "{Mod}")}
            title={modItem.name || t("unknown", "Unknown")}
            badge={`${t("stat_tier", "Tier")} ${modItem.compliance_tier ?? 1}`}
            badgeIcon={t("icon_policy", "policy")}
          />

          {modItem.status_reason && (
            <UniversalGroup
              title={t("report_reason", "Reported / Flagged Context")}
              icon={t("icon_report", "report")}
            >
              <p className="text-xs font-bold text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words m-0">
                {modItem.status_reason}
              </p>
            </UniversalGroup>
          )}

          <UniversalGroup title={t("compliance_classification", "Compliance Classification")} icon={t("icon_gavel", "gavel")}>
            <div className="space-y-3">
              <div className="flex flex-col gap-1.5 relative z-50">
                <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                  {t("compliance_tier", "Compliance Tier")}
                </label>
                <CustomComplianceDropdown
                  value={editTier}
                  onChange={setEditTier}
                  maxTier={8}
                />
              </div>
              <UniversalTextArea
                label={t("reason", "Reason")}
                value={editReason}
                rows={3}
                placeholder={t(
                  "identities_req_reason",
                  "Reason is required when changing compliance tier."
                )}
                onChange={(val) => setEditReason(val)}
              />
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[var(--border)]/40 w-full">
                <ActionButton
                  variant="glass"
                  label={t("cancel", "Cancel")}
                  onClick={onClose}
                  disabled={isSubmitting}
                />
                <ActionButton
                  variant="primary"
                  icon={t("icon_save", "save")}
                  label={t("save", "Save")}
                  disabled={isSubmitting || !editReason.trim()}
                  onClick={handleSave}
                />
              </div>
            </div>
          </UniversalGroup>
        </div>
      )}
    </SidePanel>
  );
}

/* ============================================================================
 * 7. KEEPERS CORE UNIFIED PARTNER SPOKE CONTROL DRAWER (1:1 WITH PARTNER SPOKES)
 * ============================================================================ */
export function CommandSpokeNodeSidePanel({
  isOpen,
  onClose,
  gameNode,
  onCompleted,
  onOpenPartnerSpokes,
}: {
  isOpen: boolean;
  onClose: () => void;
  gameNode: any | null;
  onCompleted: () => void;
  onOpenPartnerSpokes?: () => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);
  const [activeTab, setActiveTab] = useState<"governance" | "checklist" | "health">(
    "governance"
  );
  const [isActive, setIsActive] = useState(true);
  const [isKeepersOnly, setIsKeepersOnly] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const currentStage = gameNode ? resolveEffectiveLaunchStage(gameNode) : "live";
  const [pendingStage, setPendingStage] = useState<"live" | "staff_testing" | "hidden">("live");
  const [stageReason, setStageReason] = useState("");
  const [updatingStage, setUpdatingStage] = useState(false);

  const [linkedApp, setLinkedApp] = useState<any | null>(null);
  const [spokeInfractions, setSpokeInfractions] = useState<SpokeComplianceInfraction[]>([]);
  const [infractionsDrawerMode, setInfractionsDrawerMode] = useState<
    "active" | "record" | null
  >(null);
  const [infractionPrefill, setInfractionPrefill] = useState<{
    severity?: SpokeInfractionSeverity;
    title?: string;
    reason?: string;
  } | null>(null);

  const [isSeverOpen, setIsSeverOpen] = useState(false);
  const [severReason, setSeverReason] = useState("");
  const [severConfirmText, setSeverConfirmText] = useState("");
  const [confirmSever, setConfirmSever] = useState(false);
  const [isSevering, setIsSevering] = useState(false);
  const isSeverPhraseValid = severConfirmText.trim().toUpperCase() === "CUT THE CORD";

  const loadSpokeGovernanceTelemetry = async (spokeId: string) => {
    if (!spokeId) return;
    const [infRes, onboardRes] = await Promise.all([
      fetchSpokeComplianceInfractions({ isKeepersHub: true, spokeId }).catch(() => null),
      fetchSpokeOnboardingChecklist(spokeId).catch(() => null),
    ]);
    setSpokeInfractions(infRes?.infractions || []);
    setLinkedApp(onboardRes?.ticket || null);
  };

  useEffect(() => {
    if (!isOpen || !gameNode) {
      setActiveTab("governance");
      setStageReason("");
      setLinkedApp(null);
      setSpokeInfractions([]);
      setInfractionsDrawerMode(null);
      setInfractionPrefill(null);
      setIsSeverOpen(false);
      setSeverReason("");
      setSeverConfirmText("");
      setConfirmSever(false);
      return;
    }
    setIsActive(Boolean(gameNode.is_active !== false));
    setIsKeepersOnly(Boolean(gameNode.is_keepers_only));
    const eff = resolveEffectiveLaunchStage(gameNode);
    setPendingStage(eff === "staff_testing" || eff === "hidden" ? eff : "live");
    setStageReason("");
    if (gameNode.id) {
      void loadSpokeGovernanceTelemetry(String(gameNode.id));
    }
  }, [isOpen, gameNode?.id]);

  const handleSaveKeepersSandboxFlags = async () => {
    if (!gameNode) return;
    setIsSaving(true);
    try {
      const upsertPayload = {
        id: gameNode.id,
        name: gameNode.name,
        schema_id: String(gameNode.schema_id || "").toUpperCase(),
        supabase_url: gameNode.supabase_url,
        supabase_anon_key: gameNode.supabase_anon_key,
        icon: gameNode.icon,
        is_active: isActive,
        is_keepers_only: isKeepersOnly,
      };
      const res: any = await supabaseAuth.functions.invoke("game-gateway", {
        body: {
          action: "keeper_upsert_game",
          payload: upsertPayload,
        },
      });
      const invokeErr = res?.error || (res?.data?.error ? { message: res.data.error } : null);
      if (invokeErr) throw new Error(invokeErr.message || String(invokeErr));

      await logArchitectAction(
        `Updated Spoke Node Telemetry: ${gameNode.name}`,
        "sanctuary_games",
        gameNode.name,
        undefined,
        "Keepers Core",
        true,
        {
          is_active: { from: gameNode.is_active, to: isActive },
          is_keepers_only: { from: Boolean(gameNode.is_keepers_only), to: isKeepersOnly },
        }
      );
      pushStatus(t("spoke_node_updated_toast", "Partner Spoke node updated."), "success");
      onCompleted();
    } catch (err: any) {
      pushStatus(
        `${t("err_save_failed", "Save failed:")} ${err?.message || String(err)}`,
        "error"
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleApplyPartnerStage = async () => {
    if (!gameNode?.id || stageReason.trim().length < 3) return;
    setUpdatingStage(true);
    try {
      const res: any = await (supabase as any).rpc(
        "secure_keeper_update_partner_spoke_stage",
        {
          p_payload: {
            game_id: gameNode.id,
            launch_stage: pendingStage,
            reason: stageReason.trim(),
          },
        }
      );
      const errMsg = res?.error?.message || res?.data?.error;
      if (errMsg) throw new Error(errMsg);
      pushStatus(
        pendingStage === "hidden"
          ? t("keeper_spoke_hidden_toast", "Partner Spoke hidden from Hub directory.")
          : pendingStage === "staff_testing"
            ? t(
                "spoke_launch_stage_testing_toast",
                "Community Spoke set to Pre-Launch Staff Testing (Architect+ only)."
              )
            : t("spoke_launch_stage_live_toast", "Community Spoke is now LIVE for all Citizens."),
        "success"
      );
      setStageReason("");
      onCompleted();
    } catch (err: any) {
      pushStatus(
        err?.message || t("spoke_launch_stage_failed", "Failed to update launch stage"),
        "error"
      );
    } finally {
      setUpdatingStage(false);
    }
  };

  const handleExecuteSever = async () => {
    if (!gameNode || !isSeverPhraseValid) return;
    if (!confirmSever) {
      setConfirmSever(true);
      setTimeout(() => setConfirmSever(false), 6000);
      return;
    }
    setIsSevering(true);
    try {
      const reasonText =
        severReason.trim() || "Keeper Executed Severance Protocol (Cut the Cord)";
      const res: any = await supabase.rpc("secure_sever_spoke_cord", {
        p_game_id: gameNode.id || gameNode.schema_id,
        p_payload: { reason: reasonText },
      });
      if (res?.error || res?.data?.error) {
        throw new Error(res?.error?.message || res?.data?.error);
      }
      pushStatus(t("ui_fdw_severed", "Spoke uplink severed."), "info");
      setIsSeverOpen(false);
      onCompleted();
      onClose();
    } catch (err: any) {
      pushStatus(err?.message || "Failed to sever uplink", "error");
    } finally {
      setIsSevering(false);
    }
  };

  const isKeepersSandboxNode = Boolean(gameNode?.is_keepers_only);

  return (
    <>
      <SidePanel
        isOpen={isOpen && Boolean(gameNode)}
        onClose={onClose}
        title={
          isKeepersSandboxNode
            ? t("edit_db_node", "Edit Database Node")
            : t("keeper_partner_spoke_gov_title", "Partner Spoke Control")
        }
        subtitle={gameNode?.name || gameNode?.schema_id || "SPOKE"}
        icon={t("icon_dns", "dns")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[92vw] md:w-[720px] lg:w-[760px]"
        headerActions={
          onOpenPartnerSpokes && gameNode ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_open_in_new", "open_in_new")}
                tooltip={t("open_partner_spokes", "Open Full Partner Spokes Console")}
                onClick={() => {
                  try {
                    sessionStorage.setItem(
                      "sanctuary_open_keeper_spoke_id",
                      String(gameNode.id)
                    );
                  } catch {}
                  onClose();
                  onOpenPartnerSpokes();
                }}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        {gameNode && (
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t("icon_dns", "dns")}
              overline={gameNode.schema_id || t("partner_spoke", "Partner Spoke")}
              title={gameNode.name || gameNode.schema_id}
              description={gameNode.supabase_url || "--"}
              badge={
                isKeepersSandboxNode
                  ? t("lex_studio_keepers_only_short", "Keepers Only")
                  : currentStage === "staff_testing"
                    ? t("launch_stage_staff_testing_short", "Pre-Launch Testing")
                    : currentStage === "hidden"
                      ? t("launch_stage_hidden_short", "Hidden / Unlisted")
                      : t("launch_stage_live_short", "Live Public Spoke")
              }
              badgeIcon={
                isKeepersSandboxNode
                  ? t("icon_visibility_off", "visibility_off")
                  : currentStage === "staff_testing"
                    ? t("icon_science", "science")
                    : currentStage === "hidden"
                      ? t("icon_visibility_off", "visibility_off")
                      : t("icon_public", "public")
              }
            />

            <SidePanelFilterBar className="grid-cols-3 gap-2.5">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_rocket_launch", "rocket_launch")}
                label={t("spoke_ctrl_tab_gov_over", "Stage & Sever")}
                number={t("keeper_partner_gov_short", "Governance")}
                isActive={activeTab === "governance"}
                onClick={() => setActiveTab("governance")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_checklist", "checklist")}
                label={t("spoke_app_tab_checklist_over", "5-Stage Roadmap")}
                number={t("spoke_ctrl_tab_checklist_short", "Checklist")}
                isActive={activeTab === "checklist"}
                onClick={() => setActiveTab("checklist")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_health_and_safety", "health_and_safety")}
                label={t("spoke_ctrl_tab_health_over", "Read-Only Audit")}
                number={t("spoke_ctrl_tab_health_short", "Health & Strikes")}
                isActive={activeTab === "health"}
                onClick={() => setActiveTab("health")}
              />
            </SidePanelFilterBar>

            {activeTab === "checklist" && (() => {
              const pApp = linkedApp?.metadata?.partner_application || {};
              return (
                <PartnerOnboardingChecklistCard
                  ticket={linkedApp}
                  linkedGame={gameNode}
                  viewerRole="keeper"
                  onTicketUpdated={(updated) => {
                    setLinkedApp(updated);
                    onCompleted();
                  }}
                  onConnectExternalUserPreview={
                    (pApp.supabase_url && pApp.supabase_anon_key) ||
                    (/^https:\/\//i.test(String(gameNode.supabase_url || "")) &&
                      gameNode.supabase_anon_key)
                      ? () => {
                          void mountApplyingSpokeExternalUserPreview({
                            ticketId: linkedApp ? String(linkedApp.id) : undefined,
                            gameTitle:
                              pApp.approved_game_name ||
                              pApp.game_title ||
                              gameNode.name ||
                              "Partner Spoke",
                            schemaId:
                              pApp.approved_schema_id || gameNode.schema_id || "SPOKE",
                            supabaseUrl: String(
                              pApp.supabase_url || gameNode.supabase_url
                            ),
                            supabaseAnonKey: String(
                              pApp.supabase_anon_key || gameNode.supabase_anon_key
                            ),
                            uplinkBundle: pApp.uplink_bundle || undefined,
                          });
                        }
                      : undefined
                  }
                />
              );
            })()}

            {activeTab === "health" && (
              <>
                <SpokeDatabaseHealthCard
                  gameId={String(gameNode.id)}
                  supabaseUrl={gameNode.supabase_url}
                  supabaseAnonKey={gameNode.supabase_anon_key}
                  autoRunOnMount={/^https:\/\//i.test(String(gameNode.supabase_url || ""))}
                  viewerMode={isKeepersSandboxNode ? "wayfinder" : "keeper"}
                  onIssueGovernanceAction={
                    !isKeepersSandboxNode
                      ? (prefill) => {
                          setInfractionPrefill(prefill);
                          setInfractionsDrawerMode("record");
                        }
                      : undefined
                  }
                  onHealthResult={() => onCompleted()}
                />

                <UniversalGroup
                  title={t(
                    "spoke_compliance_infractions_group",
                    "Compliance Infractions & Violations"
                  )}
                  icon={t("icon_gavel", "gavel")}
                >
                  <div className="grid grid-cols-2 gap-2.5 w-full">
                    <StatBox
                      label={t("spoke_open_infractions_chip", "Open Infractions")}
                      value={String(
                        spokeInfractions.filter((inf) => inf.status !== "resolved").length
                      )}
                      icon={t("icon_error", "error")}
                      iconColorClass={
                        spokeInfractions.some((inf) => inf.status !== "resolved")
                          ? "text-[var(--danger)]"
                          : "text-[var(--success)]"
                      }
                      onClick={() => setInfractionsDrawerMode("active")}
                    />
                    <StatBox
                      label={t("spoke_total_strikes_stat", "Recorded Strikes")}
                      value={String(
                        spokeInfractions.filter(
                          (inf) => inf.severity === "strike" || inf.severity === "critical"
                        ).length
                      )}
                      icon={t("icon_gpp_bad", "gpp_bad")}
                      iconColorClass="text-[var(--warning)]"
                      onClick={() => setInfractionsDrawerMode("active")}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                    <ActionButton
                      variant="glass"
                      icon={t("icon_add_alert", "add_alert")}
                      label={t("spoke_infraction_new_btn", "Record Warning / Infraction")}
                      className="w-full justify-center"
                      onClick={() => {
                        setInfractionPrefill(null);
                        setInfractionsDrawerMode("record");
                      }}
                    />
                    <ActionButton
                      variant="accent"
                      icon={t("icon_open_in_new", "open_in_new")}
                      label={t(
                        "spoke_infractions_open_tab_btn",
                        "Open Infractions Ledger"
                      )}
                      className="w-full justify-center"
                      onClick={() => setInfractionsDrawerMode("active")}
                    />
                  </div>
                </UniversalGroup>
              </>
            )}

            {activeTab === "governance" && (
              <>
                {isKeepersSandboxNode ? (
                  <UniversalGroup
                    title={t("routing_visibility", "Routing & Visibility")}
                    icon={t("icon_alt_route", "alt_route")}
                  >
                    <div className="flex flex-col gap-3">
                      <SidePanelPillToggle
                        label={t("online", "Online")}
                        checked={isActive}
                        onChange={setIsActive}
                      />
                      <SidePanelPillToggle
                        label={t(
                          "keepers_only_spoke_toggle",
                          "Keepers-Classified Spoke (Foundry Test Node)"
                        )}
                        checked={isKeepersOnly}
                        onChange={setIsKeepersOnly}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                        {onOpenPartnerSpokes && (
                          <ActionButton
                            variant="glass"
                            icon={t("icon_tune", "tune")}
                            label={t("edit_db_node", "Edit Database Node")}
                            onClick={() => {
                              try {
                                sessionStorage.setItem(
                                  "sanctuary_open_keeper_spoke_id",
                                  String(gameNode.id)
                                );
                              } catch {}
                              onClose();
                              onOpenPartnerSpokes();
                            }}
                          />
                        )}
                        <ActionButton
                          variant="accent"
                          icon={t("icon_save", "save")}
                          label={t("save", "Save")}
                          disabled={isSaving}
                          onClick={handleSaveKeepersSandboxFlags}
                          className="ml-auto"
                        />
                      </div>
                    </div>
                  </UniversalGroup>
                ) : (
                  <UniversalGroup
                    title={t("spoke_launch_stage_group", "Community Launch Stage & Visibility")}
                    icon={t("icon_rocket_launch", "rocket_launch")}
                  >
                    <div className="flex flex-col gap-2.5 w-full">
                      <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                        {t(
                          "keeper_partner_stage_desc",
                          "Partner Spokes retain sovereign local administration. Keepers Core only adjusts Hub directory visibility or executes compliance severance."
                        )}
                      </p>
                      <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {([
                          {
                            id: "live",
                            label: t("launch_stage_live_short", "Live Public Spoke"),
                            icon: t("icon_public", "public"),
                            textClass: "text-[var(--success)]",
                          },
                          {
                            id: "staff_testing",
                            label: t("launch_stage_staff_testing_short", "Pre-Launch Testing"),
                            icon: t("icon_science", "science"),
                            textClass: "text-[var(--warning)]",
                          },
                          {
                            id: "hidden",
                            label: t("launch_stage_hidden_short", "Hidden / Unlisted"),
                            icon: t("icon_visibility_off", "visibility_off"),
                            textClass: "text-[var(--danger)]",
                          },
                        ] as const).map((opt) => {
                          const isSelected = pendingStage === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              disabled={updatingStage}
                              onClick={() => setPendingStage(opt.id)}
                              className={`rounded-xl p-3.5 border flex flex-col justify-between gap-2.5 text-left transition-all cursor-pointer disabled:opacity-50 min-h-[78px] ${
                                isSelected
                                  ? "glass-surface border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[var(--text)]"
                                  : "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-65 hover:opacity-95 text-[var(--subtext)]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 w-full">
                                <span
                                  className={`material-symbols-outlined !text-[18px] shrink-0 ${
                                    isSelected ? opt.textClass : "text-[var(--subtext)]"
                                  }`}
                                >
                                  {opt.icon}
                                </span>
                                <span
                                  className={`material-symbols-outlined !text-[17px] shrink-0 ${
                                    isSelected
                                      ? opt.textClass
                                      : "text-[var(--subtext)] opacity-60"
                                  }`}
                                >
                                  {isSelected
                                    ? t("icon_check_circle", "check_circle")
                                    : t("icon_radio_button_unchecked", "radio_button_unchecked")}
                                </span>
                              </div>
                              <span className="text-xs font-black tracking-wide leading-snug">
                                {opt.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <input
                        type="text"
                        value={stageReason}
                        onChange={(e) => setStageReason(e.target.value)}
                        placeholder={t(
                          "spoke_launch_stage_reason_ph",
                          "Explain why visibility is changing (logged to Audit Trail)..."
                        )}
                        className="w-full glass-surface rounded-xl px-4 py-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <ActionButton
                        variant="accent"
                        icon={t("icon_rocket_launch", "rocket_launch")}
                        disabled={
                          updatingStage ||
                          pendingStage === currentStage ||
                          stageReason.trim().length < 3
                        }
                        onClick={handleApplyPartnerStage}
                        className="w-full justify-center !py-2.5"
                      >
                        {updatingStage
                          ? t("loading", "Updating...")
                          : t("spoke_launch_stage_apply_btn", "Apply Launch Stage")}
                      </ActionButton>
                    </div>
                  </UniversalGroup>
                )}

                <UniversalGroup
                  title={t("danger_zone", "Danger Zone")}
                  icon={t("icon_warning", "warning")}
                  headerColorClass="text-[var(--danger)]"
                >
                  <ActionButton
                    variant="glass"
                    icon={t("icon_link_off", "link_off")}
                    onClick={() => setIsSeverOpen(true)}
                    className="w-full justify-center !py-3 !text-[var(--danger)]"
                  >
                    {t("keeper_open_sever_btn", "Open Spoke Sever (Cut the Cord)")}
                  </ActionButton>
                </UniversalGroup>
              </>
            )}
          </div>
        )}
      </SidePanel>

      <SidePanel
        isOpen={isSeverOpen && Boolean(gameNode)}
        onClose={() => {
          setIsSeverOpen(false);
          setConfirmSever(false);
          setSeverConfirmText("");
          setSeverReason("");
        }}
        title={t("wf_card_spoke_sever_title", "Spoke Sever (Cut the Cord)")}
        subtitle={t("wf_badge_sovereign", "Bilateral Sovereignty")}
        icon={t("icon_link_off", "link_off")}
        iconColorClass="text-[var(--danger)]"
        widthClass="w-[90vw] md:w-[680px]"
        backdropZ="z-[100020]"
        panelZ="z-[100021]"
      >
        <div className="flex flex-col gap-4 mt-2 pb-8">
          <UniversalGroup
            title={t("wf_cut_cord_title", "Cut the Cord (Sever Sanctuary Uplink)")}
            icon={t("icon_link_off", "link_off")}
            headerColorClass="text-[var(--danger)]"
          >
            <div className="flex flex-col gap-3.5 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "wf_sever_warning_desc",
                  "Cutting the cord immediately deactivates the Spoke on the Sanctuary OS Hub, revokes all active Spoke Gateway Tokens, and permanently purges its sealed Vault credential from Keepers Core. 100% of the Spoke database tables remain intact in the community's own Supabase project."
                )}
              </p>
              <input
                type="text"
                value={severReason}
                onChange={(e) => setSeverReason(e.target.value)}
                placeholder={t(
                  "wf_cut_cord_reason_ph",
                  "Optional reason for severing the uplink (logged to Audit Trail)..."
                )}
                className="w-full glass-surface rounded-xl px-4 py-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--danger)]"
              />
              <input
                type="text"
                value={severConfirmText}
                onChange={(e) => {
                  setSeverConfirmText(e.target.value);
                  setConfirmSever(false);
                }}
                placeholder={t("wf_sever_type_confirm_ph", "CUT THE CORD")}
                className="w-full glass-surface rounded-xl px-4 py-3 text-xs font-mono font-black uppercase tracking-wider text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--danger)]"
              />
              <ActionButton
                variant="danger"
                icon={t("icon_link_off", "link_off")}
                onClick={handleExecuteSever}
                disabled={isSevering || !isSeverPhraseValid}
                className={`w-full justify-center !py-3.5 ${confirmSever ? "animate-pulse" : ""}`}
              >
                {!isSeverPhraseValid
                  ? t("wf_sever_btn_locked", 'Type "CUT THE CORD" Above to Unlock')
                  : confirmSever
                    ? t(
                        "wf_cut_cord_confirm_btn",
                        "Confirm: Click Again to Permanently Sever Uplink"
                      )
                    : t("wf_cut_cord_btn", "Cut the Cord (Double-Click to Sever)")}
              </ActionButton>
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>

      {gameNode && (
        <KeeperSpokeInfractionsSidePanel
          isOpen={Boolean(infractionsDrawerMode)}
          onClose={() => {
            setInfractionsDrawerMode(null);
            setInfractionPrefill(null);
          }}
          lockedSpoke={{
            id: String(gameNode.id),
            name: String(gameNode.name || gameNode.schema_id || "Spoke"),
          }}
          initialView={infractionsDrawerMode || "active"}
          initialSeverity={infractionPrefill?.severity || "warning"}
          prefillRecord={infractionPrefill}
          onChanged={async () => {
            await loadSpokeGovernanceTelemetry(String(gameNode.id));
            onCompleted();
          }}
        />
      )}
    </>
  );
}
