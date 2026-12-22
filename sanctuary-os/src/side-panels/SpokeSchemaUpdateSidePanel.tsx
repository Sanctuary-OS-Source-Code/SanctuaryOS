import { useEffect, useState, type ReactNode } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  UniversalGroup,
  ActionButton,
  VAULT_CHIP_CLASS,
} from "../shared";
import { formatSanctuaryDate } from "../utils/dateUtils";
import { inspectSpokeDatabaseHealth, resolveSupabaseSqlEditorUrl } from "../utils/spokeHealthClient";
import {
  ONE_CLICK_MIN_SPOKE_SCHEMA_VERSION,
  SPOKE_SCHEMA_VERSION_CHANGED_EVENT,
  buildPendingSpokeSchemaUpdateSql,
  resolveSpokeUpdateTone,
  type SpokeSchemaReleaseInfo,
  type SpokeSchemaUpdateTimeline,
} from "../utils/spokeSchemaReleases";
import { applySpokeSchemaReleases } from "../utils/spokeSchemaApply";

interface SpokeSchemaUpdateSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  gameId: string;
  supabaseUrl?: string;
  currentVersion: number | null;
  latestVersion: number;
  pending: SpokeSchemaReleaseInfo[];
  timeline: SpokeSchemaUpdateTimeline;
  openEscalations?: Array<{ severity?: string; title?: string }>;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function formatExactUtc(d: Date | null): string {
  if (!d || Number.isNaN(d.getTime())) return "";
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function formatDurationCompact(ms: number): string {
  const abs = Math.max(0, Math.abs(ms));
  const days = Math.floor(abs / DAY_MS);
  const hours = Math.floor((abs % DAY_MS) / HOUR_MS);
  if (days > 0) return `${days}d ${hours}h`;
  const mins = Math.max(1, Math.floor((abs % HOUR_MS) / 60_000));
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

/**
 * Wayfinder-facing "Schema Update Available" flow. Explains that the database is healthy but behind a newer release,
 * lists what each pending release changes as structured Liquid Glass cards, shows a visual 3-stage Update Timeline
 * (Published -> Compliance Warning -> Compliance Strike, with High-Priority/Critical fast-tracking), and lets the
 * Wayfinder apply via one-click signed release or one-time manual setup. Keepers Core never runs SQL for them.
 */
export function SpokeSchemaUpdateSidePanel({
  isOpen,
  onClose,
  gameId,
  supabaseUrl,
  currentVersion,
  latestVersion,
  pending,
  timeline,
  openEscalations = [],
}: SpokeSchemaUpdateSidePanelProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);
  const dateFormat = useStore((s: any) => s.dateFormat);
  const [copied, setCopied] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [applying, setApplying] = useState(false);
  const [forceManual, setForceManual] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  const sqlEditorUrl = resolveSupabaseSqlEditorUrl(supabaseUrl);
  const hasPending = pending.length > 0;
  const hasStrike = openEscalations.some((e) => String(e?.severity) === "strike");
  const hasWarning = openEscalations.some((e) => String(e?.severity) === "warning");

  const describeRelease = (r: SpokeSchemaReleaseInfo): { title: string; body: string; bullets: string[] } => {
    // Prefer live Keepers Core overrides when customized, falling back to localized defaults for v17/v18.
    if (r.version === 17 && !r.title) {
      return {
        title: t("spoke_schema_rel_17_title", "Statutory Watchdog Flood Drain"),
        body: t(
          "spoke_schema_rel_17_body",
          "Lets the automatic 36-hour takedown safeguard clear up to 500 pending notices per pass, oldest first, so a sudden flood of filings is handled in one sweep."
        ),
        bullets: [
          t("spoke_schema_rel_17_b1", "Updates the background watchdog function only — no tables, columns, or community data change."),
          t("spoke_schema_rel_17_b2", "Takedown holds now process oldest-first, up to 500 per 15-minute pass (was 25)."),
        ],
      };
    }
    if (r.version === 18 && !r.title) {
      return {
        title: t("spoke_schema_rel_18_title", "Security Hardening"),
        body: t(
          "spoke_schema_rel_18_body",
          "Closes a hardware-ban injection path, reports whether session IP scrubbing is active, adds signature algorithm tags for future post-quantum keys, and fixes the health check falsely reporting locked-down tables as missing permissions."
        ),
        bullets: [
          t("spoke_schema_rel_18_b1", "Hardware bans: only staff and the Hub gateway can add entries; self-bans go through a new atomic RPC that suspends the caller."),
          t("spoke_schema_rel_18_b2", "Adds two columns (signing key algorithm, lineage root algorithm) defaulting to Ed25519 — existing rows are kept."),
          t("spoke_schema_rel_18_b3", "Records whether the session IP/User-Agent scrubber trigger is attached and exposes a status check."),
          t("spoke_schema_rel_18_b4", "Refreshes the health inspector, readiness validator, and self-repair RPCs (fixes the false permission drift)."),
          t("spoke_schema_rel_18_b5", "Installs one-click updates: future releases apply with a single button after Keepers' signature is verified inside your database."),
        ],
      };
    }
    return {
      title: r.title || `${t("version", "Version")} ${r.version}`,
      body: r.summary || t("spoke_schema_rel_generic_body", "Published Spoke schema improvements."),
      bullets: Array.isArray(r.changes) ? r.changes : [],
    };
  };

  // One-click updates arrive with v18 (apply_signed_spoke_schema_release). Older Spokes need one manual paste first.
  const oneClickReady = (currentVersion ?? 0) >= ONE_CLICK_MIN_SPOKE_SCHEMA_VERSION && !forceManual;

  const handleApplyNow = async () => {
    if (!gameId || currentVersion == null) return;
    setApplying(true);
    try {
      const res = await applySpokeSchemaReleases(gameId, currentVersion);
      if (res.newVersion) {
        window.dispatchEvent(
          new CustomEvent(SPOKE_SCHEMA_VERSION_CHANGED_EVENT, { detail: { gameId, version: res.newVersion } })
        );
      }
      if (res.success) {
        pushStatus?.(
          t("spoke_schema_update_applied", "Spoke updated to v{0}. Any related Keepers Core notices resolve automatically.").replace(
            "{0}",
            String(res.newVersion || latestVersion)
          ),
          "success"
        );
        onClose();
        return;
      }
      const code = res.failure?.code;
      if (code === "ONE_CLICK_NOT_INSTALLED" || code === "SIGNED_RELEASES_UNAVAILABLE") {
        setForceManual(true);
        pushStatus?.(
          t("spoke_schema_one_click_unavailable", "One-click updates aren't available on this Spoke yet — use the one-time manual setup below."),
          "warning"
        );
      } else {
        pushStatus?.(
          `${t("spoke_schema_update_failed", "Update stopped at v{0}; nothing after it was applied.").replace("{0}", String(res.failure?.version ?? ""))} ${res.failure?.message || ""}`.trim(),
          "error"
        );
      }
    } catch (err: any) {
      pushStatus?.(String(err?.message || t("spoke_schema_update_failed_generic", "Spoke update failed.")), "error");
    } finally {
      setApplying(false);
    }
  };

  const handleCopy = async () => {
    const sql = buildPendingSpokeSchemaUpdateSql(currentVersion ?? 0);
    if (!sql) return;
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      pushStatus?.(
        t("spoke_schema_update_sql_copied", "Schema update SQL copied. Paste it into your Supabase SQL Editor and run it."),
        "success"
      );
    } catch {
      pushStatus?.(t("copy_failed", "Copy failed"), "error");
    }
  };

  const handleVerify = async () => {
    if (!gameId) return;
    setVerifying(true);
    try {
      const snap = await inspectSpokeDatabaseHealth({ gameId });
      const ver = Number(snap?.schema_version || 0);
      window.dispatchEvent(
        new CustomEvent(SPOKE_SCHEMA_VERSION_CHANGED_EVENT, { detail: { gameId, version: ver } })
      );
      if (ver >= latestVersion) {
        pushStatus?.(
          t("spoke_schema_update_verified", "Spoke schema is up to date (v{0}). Any related Keepers Core notices resolve automatically.").replace(
            "{0}",
            String(ver)
          ),
          "success"
        );
        onClose();
      } else {
        pushStatus?.(
          t("spoke_schema_update_still_behind", "Still on v{0}. Make sure the full script ran without errors, then verify again.").replace(
            "{0}",
            String(ver || currentVersion || 0)
          ),
          "warning"
        );
      }
    } catch (err: any) {
      pushStatus?.(String(err?.message || t("spoke_health_probe_failed", "Unable to query Spoke database health.")), "error");
    } finally {
      setVerifying(false);
    }
  };

  const tone = hasPending ? resolveSpokeUpdateTone(timeline, openEscalations) : "success";
  const toneVar =
    tone === "danger" ? "--danger" : tone === "warning" ? "--warning" : tone === "accent" ? "--accent" : "--success";
  const fmt = (d: Date | null) => (d ? formatSanctuaryDate(d, dateFormat) : "");

  const formatCountdown = (target: Date | null): { text: string; overdue: boolean } | null => {
    if (!target) return null;
    const diffMs = target.getTime() - nowMs;
    if (diffMs <= 0) {
      return {
        text: t("spoke_schema_overdue_by", "{0} Overdue").replace(
          "{0}",
          formatDurationCompact(diffMs)
        ),
        overdue: true,
      };
    }
    return {
      text: t("spoke_schema_in_duration", "In {0}").replace(
        "{0}",
        formatDurationCompact(diffMs)
      ),
      overdue: false,
    };
  };

  const priorityChip = (r: SpokeSchemaReleaseInfo) => {
    if (r.priority === "critical" || r.skipWarningStep) {
      return {
        icon: t("icon_gpp_maybe", "gpp_maybe"),
        color: "text-[var(--danger)]",
        label: t("spoke_schema_priority_critical", "Critical Security"),
      };
    }
    if (r.priority === "high" || r.security) {
      return {
        icon: t("icon_shield", "shield"),
        color: "text-[var(--warning)]",
        label: t("spoke_schema_priority_high", "High Priority"),
      };
    }
    return {
      icon: t("icon_bolt", "bolt"),
      color: "text-[var(--accent)]",
      label: t("spoke_schema_improvement_chip", "Improvement"),
    };
  };

  const stepRow = (n: number, icon: string, title: string, body: string, action?: ReactNode) => (
    <div className="glass-surface rounded-xl px-4 py-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3">
      <div className="w-8 h-8 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] flex items-center justify-center shrink-0 text-[var(--accent)]">
        <span className="material-symbols-outlined !text-[16px]">{icon}</span>
      </div>
      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
        <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
          {`${t("step", "Step")} ${n}`}
        </span>
        <span className="text-xs sm:text-sm font-bold text-[var(--text)]">{title}</span>
        <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">{body}</span>
      </div>
      {action && <div className="shrink-0 ml-auto self-center">{action}</div>}
    </div>
  );

  const warningCountdown = formatCountdown(timeline.warningDueAt);
  const strikeCountdown = formatCountdown(timeline.strikeDueAt);
  const nextMilestoneTarget =
    !timeline.skipsWarningStep && timeline.warningDueAt && timeline.warningDueAt.getTime() > nowMs
      ? { label: t("spoke_schema_stage_2_label", "Stage 2 • Warning"), countdown: warningCountdown }
      : { label: t("spoke_schema_stage_3_label", "Stage 3 • Strike"), countdown: strikeCountdown };
  const isOverdueNow = Boolean(
    hasStrike ||
      hasWarning ||
      strikeCountdown?.overdue ||
      (!timeline.skipsWarningStep && warningCountdown?.overdue)
  );

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("spoke_db_update_title", "Spoke Database Update")}
      subtitle={
        hasPending
          ? `v${currentVersion ?? "?"} → v${latestVersion}`
          : t("spoke_schema_up_to_date", "Up to date")
      }
      icon={t("icon_system_update_alt", "system_update_alt")}
      iconColorClass={`text-[var(${toneVar})]`}
      widthClass="w-[92vw] md:w-[640px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={verifying ? t("icon_sync", "sync") : t("icon_network_check", "network_check")}
            tooltip={t("spoke_schema_update_verify", "I've Run It — Verify")}
            onClick={() => void handleVerify()}
            disabled={verifying}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 pb-10">
        <SidePanelHeroCard
          icon={t("icon_system_update_alt", "system_update_alt")}
          overline={
            hasPending
              ? timeline.highestPriority === "critical" || timeline.skipsWarningStep
                ? t("spoke_schema_critical_update_available", "Critical Security Update")
                : timeline.hasSecurityRelease
                  ? t("spoke_schema_security_update_available", "Security Update Available")
                  : t("spoke_schema_update_available", "Update Available")
              : t("spoke_schema_up_to_date", "Up to date")
          }
          title={
            hasPending
              ? `${t("spoke_db_label", "Spoke Database")} v${currentVersion ?? "?"} → v${latestVersion}`
              : `${t("spoke_db_label", "Spoke Database")} v${currentVersion ?? latestVersion}`
          }
          description={
            hasPending
              ? oneClickReady
                ? t(
                    "spoke_schema_update_hero_desc_one_click",
                    "Your database is healthy — nothing is broken. Keepers Core published newer Spoke schema releases. Review what changes below, then apply them with one click; your database verifies Keepers' signature before running anything."
                  )
                : t(
                    "spoke_schema_update_hero_desc_bootstrap",
                    "Your database is healthy — nothing is broken. This update includes one-click updates, so it needs a one-time manual paste in your Supabase SQL Editor. Every update after this is a single button."
                  )
              : t(
                  "spoke_schema_current_hero_desc",
                  "Your Spoke database is running the newest published schema. Nothing to do."
                )
          }
          badge={hasPending ? `${pending.length} ${t("spoke_schema_pending_short", "Pending")}` : undefined}
          badgeIcon={t("icon_schedule", "schedule")}
          variant={tone as any}
        >
          {hasPending && oneClickReady && (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <ActionButton
                variant="accent"
                icon={applying ? t("icon_sync", "sync") : t("icon_system_update_alt", "system_update_alt")}
                label={
                  applying
                    ? t("spoke_schema_updating", "Updating...")
                    : `${t("spoke_schema_update_now", "Update Now")} (v${latestVersion})`
                }
                disabled={applying}
                onClick={() => void handleApplyNow()}
              />
            </div>
          )}
        </SidePanelHeroCard>

        {hasPending && (
          <UniversalGroup
            title={t("spoke_schema_timeline_title", "Grace Window & Update Timeline")}
            icon={t("icon_schedule", "schedule")}
            headerColorClass={`text-[var(${toneVar})]`}
            headerAction={
              <span className={VAULT_CHIP_CLASS}>
                <span className={`material-symbols-outlined !text-[12px] text-[var(${toneVar})]`}>
                  {isOverdueNow ? t("icon_warning", "warning") : t("icon_timer", "timer")}
                </span>
                <span className={`text-[var(${toneVar})]`}>
                  {isOverdueNow
                    ? t("spoke_schema_status_overdue", "Overdue")
                    : t("spoke_schema_status_countdown", "In Countdown")}
                </span>
              </span>
            }
          >
            <div className="flex flex-col gap-3">
              {/* Current Version + Live Countdown Strip */}
              <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                    {t("icon_database", "database")}
                  </span>
                  <span className="text-xs font-bold text-[var(--text)]">
                    {`${t("spoke_db_current_version_label", "Current Spoke Database")}: v${currentVersion ?? "?"} → v${latestVersion}`}
                  </span>
                </div>
                {nextMilestoneTarget.countdown && (
                  <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                    <span className={`material-symbols-outlined !text-[12px] text-[var(${toneVar})]`}>
                      {t("icon_timer", "timer")}
                    </span>
                    <span className={`text-[var(${toneVar})]`}>
                      {`${nextMilestoneTarget.label}: ${nextMilestoneTarget.countdown.text}`}
                    </span>
                  </span>
                )}
              </div>

              {/* 3-Stage Milestone Cards with Exact UTC Timestamps */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {/* Stage 1: Published */}
                <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--accent)]">
                      <span className="material-symbols-outlined !text-[15px]">
                        {t("icon_publish", "publish")}
                      </span>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                      <span className="text-[var(--accent)]">
                        {t("spoke_schema_stage_active", "Published")}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
                      {t("spoke_schema_stage_1_label", "Stage 1 • Release")}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)]">
                      {timeline.publishedAt ? fmt(timeline.publishedAt) : t("now", "Now")}
                    </span>
                    {timeline.publishedAt && (
                      <span className="text-[10px] font-mono text-[var(--subtext)] opacity-80">
                        {formatExactUtc(timeline.publishedAt)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Stage 2: Compliance Warning (or Fast-Track Skipped) */}
                <div
                  className={`glass-surface rounded-xl p-3 border flex flex-col gap-2 ${
                    !timeline.skipsWarningStep && (hasWarning || timeline.urgency === "warning_due" || timeline.urgency === "warning_soon")
                      ? "border-[color-mix(in_srgb,var(--warning)_40%,transparent)]"
                      : "border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  } ${timeline.skipsWarningStep ? "opacity-65" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--warning)]">
                      <span className="material-symbols-outlined !text-[15px]">
                        {timeline.skipsWarningStep
                          ? t("icon_fast_forward", "fast_forward")
                          : t("icon_warning", "warning")}
                      </span>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                      <span className={timeline.skipsWarningStep ? "text-[var(--danger)]" : "text-[var(--warning)]"}>
                        {timeline.skipsWarningStep
                          ? t("spoke_schema_stage_skipped", "Skipped")
                          : hasWarning
                            ? t("active", "Active")
                            : warningCountdown?.text || t("upcoming", "Upcoming")}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
                      {t("spoke_schema_stage_2_label", "Stage 2 • Warning")}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)]">
                      {timeline.skipsWarningStep
                        ? t("spoke_schema_fast_track_note", "Fast-tracked")
                        : timeline.warningDueAt
                          ? fmt(timeline.warningDueAt)
                          : "—"}
                    </span>
                    {!timeline.skipsWarningStep && timeline.warningDueAt && (
                      <span className="text-[10px] font-mono text-[var(--subtext)] opacity-80">
                        {formatExactUtc(timeline.warningDueAt)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Stage 3: Compliance Strike */}
                <div
                  className={`glass-surface rounded-xl p-3 border flex flex-col gap-2 ${
                    hasStrike || timeline.urgency === "strike_due"
                      ? "border-[color-mix(in_srgb,var(--danger)_45%,transparent)]"
                      : "border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--danger)]">
                      <span className="material-symbols-outlined !text-[15px]">
                        {t("icon_gavel", "gavel")}
                      </span>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                      <span className="text-[var(--danger)]">
                        {hasStrike
                          ? t("active", "Active")
                          : strikeCountdown?.text || t("upcoming", "Upcoming")}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
                      {t("spoke_schema_stage_3_label", "Stage 3 • Strike")}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)]">
                      {timeline.strikeDueAt ? fmt(timeline.strikeDueAt) : "—"}
                    </span>
                    {timeline.strikeDueAt && (
                      <span className="text-[10px] font-mono text-[var(--subtext)] opacity-80">
                        {formatExactUtc(timeline.strikeDueAt)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                {t(
                  "spoke_schema_timeline_body",
                  "Keepers Core never changes your database. If an update is left unapplied, the Partners Agreement escalates it instead."
                )}
              </span>
            </div>
          </UniversalGroup>
        )}

        {hasPending && (
          <UniversalGroup
            title={t("spoke_schema_whats_new", "What's in This Update")}
            icon={t("icon_new_releases", "new_releases")}
          >
            <div className="flex flex-col gap-3">
              {pending.map((r) => {
                const d = describeRelease(r);
                const chip = priorityChip(r);
                return (
                  <div
                    key={r.version}
                    className="glass-surface rounded-xl p-4 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 ${chip.color}`}
                      >
                        <span className="material-symbols-outlined !text-[16px]">{chip.icon}</span>
                      </div>
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-xs sm:text-sm font-bold text-[var(--text)] truncate">
                          {`v${r.version} • ${d.title}`}
                        </span>
                        <span className="text-[10px] font-semibold text-[var(--subtext)] opacity-80">
                          {`${t("published", "Published")} ${fmt(new Date(r.publishedAt))}`}
                        </span>
                      </div>
                      <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                        <span className={`material-symbols-outlined !text-[12px] ${chip.color}`}>
                          {chip.icon}
                        </span>
                        <span className={chip.color}>{chip.label}</span>
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                      {d.body}
                    </span>
                    {d.bullets.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        {d.bullets.map((b, i) => {
                          const raw = String(b || "").trim();
                          const colonIdx = raw.indexOf(":");
                          const hasTitle = colonIdx > 0 && colonIdx <= 42;
                          const cardTitle = hasTitle ? raw.slice(0, colonIdx).trim() : "";
                          const cardBody = hasTitle ? raw.slice(colonIdx + 1).trim() : raw;
                          return (
                            <div
                              key={i}
                              className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <div
                                  className={`w-6 h-6 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 ${chip.color}`}
                                >
                                  <span className="material-symbols-outlined !text-[13px]">
                                    {t("icon_check_circle", "check_circle")}
                                  </span>
                                </div>
                                {cardTitle && (
                                  <span className="text-xs font-black text-[var(--text)] truncate">
                                    {cardTitle}
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                                {cardBody}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </UniversalGroup>
        )}

        {hasPending && !oneClickReady && (
          <UniversalGroup
            title={t("spoke_schema_one_time_setup", "One-Time Setup (3 Steps)")}
            icon={t("icon_checklist", "checklist")}
          >
            <div className="flex flex-col gap-2.5">
              {stepRow(
                1,
                t("icon_content_copy", "content_copy"),
                t("spoke_schema_step_copy_title", "Copy the update script"),
                t(
                  "spoke_schema_step_copy_body",
                  "Contains only the releases you are missing, in order, followed by a self-repair pass. Safe to re-run."
                ),
                <ActionButton
                  variant={copied ? "glass" : "accent"}
                  icon={copied ? t("icon_check_circle", "check_circle") : t("icon_content_copy", "content_copy")}
                  label={copied ? t("copied", "Copied") : t("copy", "Copy")}
                  onClick={() => void handleCopy()}
                />
              )}
              {stepRow(
                2,
                t("icon_terminal", "terminal"),
                t("spoke_schema_step_run_title", "Run it in your Supabase SQL Editor"),
                t(
                  "spoke_schema_step_run_body",
                  "Open your own Spoke project's SQL Editor, paste the script, and click Run."
                ),
                sqlEditorUrl ? (
                  <ActionButton
                    variant="glass"
                    icon={t("icon_open_in_new", "open_in_new")}
                    label={t("open", "Open")}
                    onClick={() => window.open(sqlEditorUrl, "_blank", "noopener,noreferrer")}
                  />
                ) : undefined
              )}
              {stepRow(
                3,
                t("icon_verified", "verified"),
                t("spoke_schema_step_verify_title", "Verify"),
                t(
                  "spoke_schema_step_verify_body",
                  "Sanctuary OS re-checks your schema version. Any Keepers Core notices for this update clear automatically."
                ),
                <ActionButton
                  variant="glass"
                  icon={verifying ? t("icon_sync", "sync") : t("icon_network_check", "network_check")}
                  label={t("verify", "Verify")}
                  disabled={verifying}
                  onClick={() => void handleVerify()}
                />
              )}
            </div>
          </UniversalGroup>
        )}

      </div>
    </SidePanel>
  );
}
