import { useEffect, useMemo, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  StatBox,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import {
  UniversalGroup,
  UniversalTextArea,
} from "../components/universal/UniversalLayout";
import { openSanctuaryContextMenu } from "../shared-components/ContextMenu";
import { formatSanctuaryDate } from "../utils/dateUtils";
import {
  formatInfractionSeverityMeta,
  formatInfractionStatusMeta,
  formatInfractionTypeLabel,
  type SpokeComplianceInfraction,
} from "../utils/spokeInfractionsClient";
import {
  DmcaNoticeReviewSidePanel,
  fetchDmcaQueueNotices,
  type ResolvedDmcaTargetEntry,
} from "../hub-components/compliance/DmcaOversightQueueSection";
import {
  ComplianceQuickTemplatePicker,
  getKeeperInfractionResolutionTemplates,
} from "../hub-components/compliance/complianceTemplates";

export function extractDmcaNoticeRefFromText(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const raw of candidates) {
    const str = String(raw || "").trim();
    if (!str) continue;
    const uuidMatch = str.match(
      /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i
    );
    if (uuidMatch?.[1]) return uuidMatch[1].toLowerCase();
    const shortMatch = str.match(/#([0-9a-f]{8})\b/i);
    if (shortMatch?.[1]) return shortMatch[1].toLowerCase();
  }
  return null;
}

export function formatCleanInfractionCardTitle(rawTitle?: string | null): {
  cleanTitle: string;
  windowHint: string | null;
} {
  let title = String(rawTitle || "").trim();
  if (!title) return { cleanTitle: "", windowHint: null };
  title = title.replace(/^urgent\s+compliance\s+directive\s*[—–-]\s*/i, "").trim();
  let windowHint: string | null = null;
  const parenMatch = title.match(/\(([^)]*(?:overdue|window|sla)[^)]*)\)\s*$/i);
  if (parenMatch?.[1]) {
    windowHint = parenMatch[1].trim();
    title = title.slice(0, parenMatch.index).trim();
  }
  return { cleanTitle: title || String(rawTitle || "").trim(), windowHint };
}

export function SpokeInfractionCard({
  infraction,
  compact = false,
  showSpokeBadge = false,
  onSelect,
}: {
  infraction: SpokeComplianceInfraction;
  compact?: boolean;
  showSpokeBadge?: boolean;
  onSelect: (infraction: SpokeComplianceInfraction) => void;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const sevMeta = formatInfractionSeverityMeta(infraction.severity, t);
  const statusMeta = formatInfractionStatusMeta(infraction.status, t);
  const typeLabel = formatInfractionTypeLabel(infraction.infraction_type, t);
  const { cleanTitle, windowHint } = formatCleanInfractionCardTitle(
    infraction.title
  );
  const isResolved = infraction.status === "resolved";
  const noticeRef = extractDmcaNoticeRefFromText(
    infraction.dmca_notice_id,
    infraction.title,
    infraction.reason
  );

  const toneStatusColor = isResolved
    ? "success"
    : infraction.severity === "warning"
      ? "warning"
      : "danger";

  const subtitleParts = [
    showSpokeBadge && infraction.spoke_name ? infraction.spoke_name : null,
    typeLabel,
    windowHint,
  ].filter(Boolean);

  return (
    <UniversalCard
      layout={compact ? "vertical-compact" : "vertical"}
      icon={isResolved ? t("icon_verified_user", "verified_user") : sevMeta.iconName}
      statusColor={toneStatusColor}
      bannerTopLabel={
        showSpokeBadge && infraction.spoke_name ? infraction.spoke_name : typeLabel
      }
      bannerTopRightLabel={formatSanctuaryDate(infraction.created_at, dateFormat)}
      title={cleanTitle || typeLabel}
      subtitle={subtitleParts.join(" • ")}
      onClick={() => onSelect(infraction)}
      onContextMenu={(e) => {
        openSanctuaryContextMenu(e, [
          {
            label: t("btn_inspect", "Inspect"),
            icon: sevMeta.iconName,
            onClick: () => onSelect(infraction),
          },
          {
            label: t("copy", "Copy"),
            icon: t("icon_content_copy", "content_copy"),
            dividerBefore: true,
            onClick: () =>
              navigator.clipboard?.writeText(
                `${infraction.title}\n${infraction.reason}`
              ),
          },
        ]);
      }}
      imageOverlay={
        <span className={VAULT_CHIP_CLASS}>
          <span
            className={`material-symbols-outlined !text-[12px] ${
              isResolved ? "text-[var(--success)]" : sevMeta.colorClass
            }`}
          >
            {isResolved
              ? t("icon_check_circle", "check_circle")
              : sevMeta.iconName}
          </span>
          <span
            className={isResolved ? "text-[var(--success)]" : sevMeta.colorClass}
          >
            {isResolved ? statusMeta.label : sevMeta.label}
          </span>
        </span>
      }
      actions={
        !isResolved ? (
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${statusMeta.colorClass}`}
            >
              {statusMeta.iconName}
            </span>
            <span className={statusMeta.colorClass}>{statusMeta.label}</span>
          </span>
        ) : undefined
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
          <span className="font-mono opacity-75 truncate">
            {noticeRef
              ? `#${noticeRef.slice(0, 8)} • ${formatSanctuaryDate(
                  infraction.created_at,
                  dateFormat
                )}`
              : formatSanctuaryDate(infraction.created_at, dateFormat)}
          </span>
          <span className="text-[var(--text)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
            <span>{t("btn_inspect", "Inspect")}</span>
            <span className="material-symbols-outlined !text-sm">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    >
      <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0 no-text-case">
        {infraction.reason}
      </p>
    </UniversalCard>
  );
}

export function SpokeInfractionDossierSidePanel({
  infraction,
  isOpen,
  onClose,
  onAcknowledge,
  acknowledgingId = null,
  isKeepersView = false,
  onKeeperResolve,
  resolvingId = null,
  prefetchedDmcaNotices,
  prefetchedResolvedTargetsMap,
  prefetchedGamesMap,
  onDmcaTriageCompleted,
  backdropZ = "z-[100070]",
  panelZ = "z-[100071]",
}: {
  infraction: SpokeComplianceInfraction | null;
  isOpen: boolean;
  onClose: () => void;
  onAcknowledge?: (
    infraction: SpokeComplianceInfraction,
    note: string
  ) => Promise<void> | void;
  acknowledgingId?: string | null;
  isKeepersView?: boolean;
  onKeeperResolve?: (
    infraction: SpokeComplianceInfraction,
    resolutionNotes: string,
    nextStatus: "resolved" | "open"
  ) => Promise<void> | void;
  resolvingId?: string | null;
  prefetchedDmcaNotices?: any[];
  prefetchedResolvedTargetsMap?: Record<string, ResolvedDmcaTargetEntry>;
  prefetchedGamesMap?: Record<string, any>;
  onDmcaTriageCompleted?: () => void;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t } = useLexicon();
  const dateFormat = useStore((s) => s.dateFormat);
  const [ackNote, setAckNote] = useState("");
  const [keeperResNote, setKeeperResNote] = useState("");
  const [localNotices, setLocalNotices] = useState<any[]>([]);
  const [localTargetsMap, setLocalTargetsMap] = useState<
    Record<string, ResolvedDmcaTargetEntry>
  >({});
  const [localGamesMap, setLocalGamesMap] = useState<Record<string, any>>({});
  const [activeDmcaNotice, setActiveDmcaNotice] = useState<any | null>(null);

  useEffect(() => {
    setAckNote(infraction?.acknowledgment_note || "");
    setKeeperResNote(infraction?.resolution_notes || "");
    setActiveDmcaNotice(null);
  }, [infraction?.id]);

  const linkedNoticeToken = useMemo(
    () =>
      infraction
        ? extractDmcaNoticeRefFromText(
            infraction.dmca_notice_id,
            infraction.title,
            infraction.reason
          )
        : null,
    [infraction]
  );

  const loadLinkedNotices = async () => {
    try {
      const res = await fetchDmcaQueueNotices({ isKeepersHub: isKeepersView });
      setLocalNotices(res.notices || []);
      setLocalTargetsMap(res.resolvedTargetsMap || {});
      setLocalGamesMap(res.gamesMap || {});
    } catch {
      // Best-effort lookup for linked DMCA notice
    }
  };

  useEffect(() => {
    if (!isOpen || !linkedNoticeToken) return;
    if (Array.isArray(prefetchedDmcaNotices) && prefetchedDmcaNotices.length > 0) {
      return;
    }
    loadLinkedNotices();
  }, [isOpen, linkedNoticeToken, prefetchedDmcaNotices]);

  const allNotices =
    Array.isArray(prefetchedDmcaNotices) && prefetchedDmcaNotices.length > 0
      ? prefetchedDmcaNotices
      : localNotices;
  const effectiveTargetsMap =
    prefetchedResolvedTargetsMap &&
    Object.keys(prefetchedResolvedTargetsMap).length > 0
      ? prefetchedResolvedTargetsMap
      : localTargetsMap;
  const effectiveGamesMap =
    prefetchedGamesMap && Object.keys(prefetchedGamesMap).length > 0
      ? prefetchedGamesMap
      : localGamesMap;

  const matchedDmcaNotice = useMemo(() => {
    if (!linkedNoticeToken) return null;
    const lowerTok = linkedNoticeToken.toLowerCase();
    return (
      allNotices.find((n: any) => {
        const nid = String(n?.id || "").toLowerCase();
        return nid === lowerTok || nid.startsWith(lowerTok);
      }) || null
    );
  }, [allNotices, linkedNoticeToken]);

  if (!infraction && !isOpen) return null;

  const sevMeta = formatInfractionSeverityMeta(infraction?.severity, t);
  const stMeta = formatInfractionStatusMeta(infraction?.status, t);
  const typeLabel = formatInfractionTypeLabel(infraction?.infraction_type, t);
  const { cleanTitle, windowHint } = formatCleanInfractionCardTitle(
    infraction?.title
  );
  const isResolved = infraction?.status === "resolved";
  const isAcknowledging = Boolean(
    infraction && acknowledgingId === infraction.id
  );
  const isResolvingKeeper = Boolean(
    infraction && resolvingId === infraction.id
  );
  const heroVariant = isResolved
    ? "success"
    : infraction?.severity === "warning"
      ? "warning"
      : "danger";

  return (
    <>
      <SidePanel
        isOpen={isOpen && Boolean(infraction)}
        onClose={onClose}
        title={t("spoke_infraction_dossier_title", "Compliance Infraction")}
        subtitle={
          infraction
            ? `#${String(infraction.id).slice(0, 8)} • ${stMeta.label}`
            : undefined
        }
        icon={isResolved ? t("icon_verified_user", "verified_user") : sevMeta.iconName}
        iconColorClass={isResolved ? "text-[var(--success)]" : sevMeta.colorClass}
        widthClass="w-[94vw] md:w-[740px]"
        backdropZ={backdropZ}
        panelZ={panelZ}
        headerActions={
          matchedDmcaNotice ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_gavel", "gavel")}
                variant="accent"
                tooltip={t("review_dmca_notice", "Review DMCA Notice")}
                onClick={() => setActiveDmcaNotice(matchedDmcaNotice)}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        {infraction && (
          <div className="flex flex-col gap-5 pb-8">
            <SidePanelHeroCard
              icon={
                isResolved
                  ? t("icon_verified_user", "verified_user")
                  : sevMeta.iconName
              }
              overline={
                infraction.spoke_name
                  ? `${infraction.spoke_name} • ${typeLabel}`
                  : typeLabel
              }
              title={cleanTitle || infraction.title}
              description={windowHint || undefined}
              badge={stMeta.label}
              badgeIcon={stMeta.iconName}
              variant={heroVariant}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                <StatBox
                  label={t("infraction_severity_label", "Severity")}
                  value={sevMeta.label}
                  icon={sevMeta.iconName}
                  iconColorClass={sevMeta.colorClass}
                />
                <StatBox
                  label={t("status", "Status")}
                  value={stMeta.label}
                  icon={stMeta.iconName}
                  iconColorClass={stMeta.colorClass}
                />
                <StatBox
                  label={t("date", "Recorded")}
                  value={formatSanctuaryDate(infraction.created_at, dateFormat)}
                  icon={t("icon_calendar_today", "calendar_today")}
                />
              </div>
            </SidePanelHeroCard>

            {/* Keeper Compliance Directive & Violation Statement */}
            <UniversalGroup
              title={t(
                "spoke_infraction_reason_heading",
                "Keeper Compliance Directive"
              )}
              icon={t("icon_policy", "policy")}
            >
              <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words no-text-case">
                {infraction.reason}
              </div>
            </UniversalGroup>

            {/* Linked Statutory DMCA Notice Card */}
            {matchedDmcaNotice && (
              <UniversalGroup
                title={t("spoke_linked_compliance_case", "Linked Compliance Case")}
                icon={t("icon_gavel", "gavel")}
                headerAction={
                  <PanelHeaderGroup>
                    <PanelHeaderButton
                      variant="accent"
                      icon={t("icon_open_in_new", "open_in_new")}
                      tooltip={t("review_dmca_notice", "Review DMCA Notice")}
                      onClick={() => setActiveDmcaNotice(matchedDmcaNotice)}
                    />
                  </PanelHeaderGroup>
                }
              >
                <UniversalCard
                  layout="horizontal"
                  icon={t("icon_gavel", "gavel")}
                  statusColor="warning"
                  title={`${t("dmca_admin_panel_title", "DMCA & Legal Notice")} #${String(
                    matchedDmcaNotice.id
                  ).slice(0, 8)}`}
                  subtitle={
                    windowHint ||
                    t(
                      "spoke_open_linked_dmca_sub",
                      "Open statutory notice dossier to execute takedown, hold, restoration, or rejection"
                    )
                  }
                  onClick={() => setActiveDmcaNotice(matchedDmcaNotice)}
                  actions={
                    <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                        {t("icon_open_in_new", "open_in_new")}
                      </span>
                      <span>{t("btn_open", "Open")}</span>
                    </span>
                  }
                />
              </UniversalGroup>
            )}

            {/* Wayfinder Remediation & Official Acknowledgment */}
            <UniversalGroup
              title={t(
                "spoke_wayfinder_remediation_heading",
                "Wayfinder Remediation & Acknowledgment"
              )}
              icon={t("icon_task_alt", "task_alt")}
            >
              {infraction.status === "open" && onAcknowledge ? (
                <div className="flex flex-col gap-3 w-full">
                  <UniversalTextArea
                    label={t(
                      "spoke_wayfinder_remediation_note_label",
                      "Remediation Note for Keepers Core (Optional)"
                    )}
                    value={ackNote}
                    onChange={setAckNote}
                    rows={3}
                    placeholder={t(
                      "wayfinder_infraction_ack_note_ph",
                      "Optional remediation note for Keepers Core..."
                    )}
                  />
                  <ActionButton
                    variant="accent"
                    icon={
                      isAcknowledging
                        ? t("icon_sync", "sync")
                        : t("icon_task_alt", "task_alt")
                    }
                    disabled={isAcknowledging}
                    className="w-full justify-center !py-2.5"
                    onClick={() => onAcknowledge(infraction, ackNote)}
                    label={
                      isAcknowledging
                        ? t("loading", "Loading...")
                        : t(
                            "acknowledge_infraction_btn",
                            "Acknowledge Infraction"
                          )
                    }
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-3 w-full no-text-case">
                  <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--warning)_24%,transparent)] flex flex-col gap-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--warning)]">
                      {t("wayfinder_response_prefix", "Wayfinder Note")}
                    </span>
                    <span className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words">
                      {infraction.acknowledgment_note ||
                        t(
                          "infraction_acknowledged_awaiting_keeper",
                          "Acknowledged — awaiting Keepers Core verification"
                        )}
                    </span>
                  </div>

                  {infraction.resolution_notes && infraction.status === "resolved" && (
                    <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--success)_26%,transparent)] flex flex-col gap-1">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--success)]">
                        {t("status_resolved", "Resolved")}
                      </span>
                      <span className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap break-words">
                        {infraction.resolution_notes}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {isKeepersView && onKeeperResolve && (
                <div className="flex flex-col gap-3 pt-3 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] w-full">
                  {!isResolved && (
                    <ComplianceQuickTemplatePicker
                      templates={getKeeperInfractionResolutionTemplates(t)}
                      currentValue={keeperResNote}
                      onSelect={setKeeperResNote}
                      label={t(
                        "keeper_resolution_templates_label",
                        "Resolution Templates"
                      )}
                    />
                  )}
                  <UniversalTextArea
                    label={t(
                      "keeper_infraction_res_note_label",
                      "Keepers Core Resolution Note"
                    )}
                    value={keeperResNote}
                    onChange={setKeeperResNote}
                    rows={2}
                    placeholder={t(
                      "keeper_infraction_res_note_ph",
                      "Document how the Partner Spoke remediated this violation..."
                    )}
                  />
                  <ActionButton
                    variant={isResolved ? "glass" : "primary"}
                    icon={
                      isResolvingKeeper
                        ? t("icon_sync", "sync")
                        : isResolved
                          ? t("icon_replay", "replay")
                          : t("icon_check_circle", "check_circle")
                    }
                    disabled={isResolvingKeeper}
                    className="w-full justify-center !py-2.5"
                    onClick={() =>
                      onKeeperResolve(
                        infraction,
                        keeperResNote.trim(),
                        isResolved ? "open" : "resolved"
                      )
                    }
                    label={
                      isResolvingKeeper
                        ? t("loading", "Loading...")
                        : isResolved
                          ? t("reopen_infraction_btn", "Reopen Infraction")
                          : t("resolve_infraction_btn", "Mark Infraction Resolved")
                    }
                  />
                </div>
              )}
            </UniversalGroup>
          </div>
        )}
      </SidePanel>

      <DmcaNoticeReviewSidePanel
        notice={activeDmcaNotice}
        isOpen={Boolean(activeDmcaNotice)}
        onClose={() => setActiveDmcaNotice(null)}
        resolvedTargetsMap={effectiveTargetsMap}
        gamesMap={effectiveGamesMap}
        isKeepersView={isKeepersView}
        backdropZ="z-[100080]"
        panelZ="z-[100081]"
        onRefresh={loadLinkedNotices}
        onTriageCompleted={() => {
          setActiveDmcaNotice(null);
          onDmcaTriageCompleted?.();
        }}
      />
    </>
  );
}
