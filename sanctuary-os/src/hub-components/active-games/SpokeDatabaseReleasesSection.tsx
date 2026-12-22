import { useEffect, useState } from "react";
import { supabaseAuth } from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import {
  ActionButton,
  CustomDatePicker,
  SidePanel,
  SidePanelHeroCard,
  SidePanelPillToggle,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import {
  UniversalInput,
  UniversalTextArea,
} from "../../components/universal/UniversalLayout";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import {
  CommandScreenSectionHeading,
  DashboardStatTile,
} from "../SharedCommandScreenLayout";
import { formatSanctuaryDate } from "../../utils/dateUtils";
import {
  SPOKE_SCHEMA_RELEASES,
  SPOKE_SCHEMA_RELEASES_CHANGED_EVENT,
  mergeHubSpokeReleases,
  type SpokeReleasePriority,
  type SpokeSchemaReleaseInfo,
} from "../../utils/spokeSchemaReleases";

interface ChangeCardItem {
  title: string;
  detail: string;
}

interface ReleaseFormState {
  version: number;
  migration: string;
  title: string;
  summary: string;
  changes: ChangeCardItem[];
  priority: SpokeReleasePriority;
  /** YYYY-MM-DD (stored as noon UTC so timezone offsets never shift the calendar day). */
  publishedDate: string;
  warningAfterDays: number;
  strikeAfterDays: number;
  skipWarningStep: boolean;
  isNew: boolean;
}

function parseChangeCardString(raw: string): ChangeCardItem {
  const s = String(raw || "").trim();
  const colonIdx = s.indexOf(":");
  if (colonIdx > 0 && colonIdx <= 42) {
    return {
      title: s.slice(0, colonIdx).trim(),
      detail: s.slice(colonIdx + 1).trim(),
    };
  }
  return { title: "", detail: s };
}

function serializeChangeCardItem(item: ChangeCardItem): string {
  const title = item.title.trim();
  const detail = item.detail.trim();
  if (title && detail) return `${title}: ${detail}`;
  return title || detail;
}

const DAY_MS = 86_400_000;

/** Parse an ISO timestamp or YYYY-MM-DD into a safe noon-UTC Date so US/EU timezones show the exact calendar day. */
function parseCalendarDate(raw: string): Date {
  const ymd = String(raw || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return new Date(`${ymd}T12:00:00Z`);
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function toYmd(raw: string): string {
  const ymd = String(raw || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

/**
 * Keepers Core -> Partner Spokes -> Spoke Logic (Database Schema Truth).
 * Lets Keepers manage published Spoke SQL releases, priority tiers (Normal / High Priority / Critical),
 * publication dates, and Warning -> Strike grace windows using 100% native Sanctuary OS custom controls.
 */
export function SpokeDatabaseReleasesSection({
  searchQuery = "",
  onCountChange,
}: {
  searchQuery?: string;
  onCountChange?: (count: number) => void;
}) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);
  const dateFormat = useStore((s: any) => s.dateFormat);

  const [releases, setReleases] = useState<SpokeSchemaReleaseInfo[]>(SPOKE_SCHEMA_RELEASES);
  const [tableLive, setTableLive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<ReleaseFormState | null>(null);

  const loadReleases = async () => {
    try {
      const { data, error } = await supabaseAuth
        .from("spoke_schema_releases")
        .select("*")
        .order("version", { ascending: false });
      if (error) {
        setTableLive(false);
        setReleases([...SPOKE_SCHEMA_RELEASES].sort((a, b) => b.version - a.version));
        onCountChange?.(SPOKE_SCHEMA_RELEASES.length);
        return;
      }
      setTableLive(true);
      const merged = mergeHubSpokeReleases(data, SPOKE_SCHEMA_RELEASES).sort(
        (a, b) => b.version - a.version
      );
      setReleases(merged);
      onCountChange?.(merged.length);
    } catch {
      setTableLive(false);
      setReleases([...SPOKE_SCHEMA_RELEASES].sort((a, b) => b.version - a.version));
      onCountChange?.(SPOKE_SCHEMA_RELEASES.length);
    }
  };

  useEffect(() => {
    void loadReleases();
  }, []);

  const openEditorForRelease = (r: SpokeSchemaReleaseInfo) => {
    setEditing({
      version: r.version,
      migration: r.migration,
      title: r.title || "",
      summary: r.summary || "",
      changes:
        Array.isArray(r.changes) && r.changes.length > 0
          ? r.changes.map(parseChangeCardString)
          : [{ title: "", detail: "" }],
      priority: r.priority || (r.security ? "high" : "normal"),
      publishedDate: toYmd(r.publishedAt),
      warningAfterDays: r.warningAfterDays,
      strikeAfterDays: r.strikeAfterDays,
      skipWarningStep: Boolean(r.skipWarningStep || r.priority === "critical"),
      isNew: false,
    });
  };

  const openNewReleaseEditor = () => {
    const nextVer = releases.reduce((m, r) => Math.max(m, r.version), 16) + 1;
    setEditing({
      version: nextVer,
      migration: `00${nextVer}_spoke_schema_release`,
      title: "",
      summary: "",
      changes: [{ title: "", detail: "" }],
      priority: "normal",
      publishedDate: new Date().toISOString().slice(0, 10),
      warningAfterDays: 21,
      strikeAfterDays: 45,
      skipWarningStep: false,
      isNew: true,
    });
  };

  const applyPriorityPreset = (priority: SpokeReleasePriority) => {
    setEditing((prev) => {
      if (!prev) return prev;
      if (priority === "critical") {
        return {
          ...prev,
          priority,
          warningAfterDays: 0,
          strikeAfterDays: 7,
          skipWarningStep: true,
        };
      }
      if (priority === "high") {
        return {
          ...prev,
          priority,
          warningAfterDays: 7,
          strikeAfterDays: 14,
          skipWarningStep: false,
        };
      }
      return {
        ...prev,
        priority,
        warningAfterDays: 21,
        strikeAfterDays: 45,
        skipWarningStep: false,
      };
    });
  };

  const handleSave = async () => {
    if (!editing) return;
    const version = Math.floor(Number(editing.version));
    const warningAfterDays = Math.max(0, Math.floor(Number(editing.warningAfterDays || 0)));
    const strikeAfterDays = Math.max(1, Math.floor(Number(editing.strikeAfterDays || 1)));
    if (!Number.isFinite(version) || version <= 16) {
      pushStatus?.(
        t("spoke_logic_invalid_version", "Release version must be greater than v16."),
        "warning"
      );
      return;
    }
    if (!editing.title.trim() || !editing.migration.trim()) {
      pushStatus?.(
        t("fill_required_fields", "Please fill all required fields"),
        "warning"
      );
      return;
    }

    setSaving(true);
    try {
      const changes = editing.changes.map(serializeChangeCardItem).filter(Boolean);
      const publishedIso = `${toYmd(editing.publishedDate)}T12:00:00Z`;
      const payload = {
        version,
        migration_name: editing.migration.trim(),
        title: editing.title.trim(),
        summary: editing.summary.trim(),
        changes,
        priority: editing.priority,
        published_at: publishedIso,
        warning_after_days: editing.skipWarningStep ? 0 : warningAfterDays,
        strike_after_days: strikeAfterDays,
        skip_warning_step: Boolean(editing.skipWarningStep || editing.priority === "critical"),
        is_active: true,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabaseAuth
        .from("spoke_schema_releases")
        .upsert(payload, { onConflict: "version" });
      if (error) throw error;

      pushStatus?.(
        t("spoke_logic_release_saved", "Spoke schema release v{0} saved.").replace(
          "{0}",
          String(version)
        ),
        "success"
      );
      setEditing(null);
      await loadReleases();
      window.dispatchEvent(new CustomEvent(SPOKE_SCHEMA_RELEASES_CHANGED_EVENT));
    } catch (err: any) {
      pushStatus?.(err?.message || t("alert_error", "Error"), "error");
    } finally {
      setSaving(false);
    }
  };

  const priorityMeta = (r: SpokeSchemaReleaseInfo) => {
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
      label: t("spoke_schema_priority_normal", "Normal"),
    };
  };

  const filtered = releases.filter((r) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      `v${r.version}`.includes(q) ||
      r.migration.toLowerCase().includes(q) ||
      (r.title || "").toLowerCase().includes(q) ||
      (r.summary || "").toLowerCase().includes(q)
    );
  });

  const renderNumberStepper = (opts: {
    label: string;
    value: number;
    min: number;
    max?: number;
    suffix?: string;
    disabled?: boolean;
    onChange: (next: number) => void;
  }) => {
    const { label, value, min, max = 365, suffix, disabled = false, onChange } = opts;
    const clamp = (n: number) => Math.min(max, Math.max(min, Math.floor(n)));
    return (
      <div className={`flex flex-col gap-1.5 ${disabled ? "opacity-50 pointer-events-none" : ""}`}>
        <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1 leading-tight">
          {label}
        </span>
        <div className="h-11 glass-surface rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between px-1.5 gap-1">
          <button
            type="button"
            onClick={() => onChange(clamp(value - 1))}
            disabled={disabled || value <= min}
            className="w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] transition-colors cursor-pointer disabled:opacity-40"
          >
            <span className="material-symbols-outlined !text-[16px]">
              {t("icon_remove", "remove")}
            </span>
          </button>
          <div className="flex items-center justify-center gap-1 min-w-0 flex-1">
            <input
              type="text"
              inputMode="numeric"
              disabled={disabled}
              value={String(value)}
              onChange={(e) => {
                const digits = e.target.value.replace(/[^0-9]/g, "");
                onChange(digits ? clamp(Number(digits)) : min);
              }}
              className="w-12 bg-transparent text-center text-xs sm:text-sm font-black text-[var(--text)] focus:outline-none"
            />
            {suffix && (
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--subtext)]">
                {suffix}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onChange(clamp(value + 1))}
            disabled={disabled || value >= max}
            className="w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] transition-colors cursor-pointer disabled:opacity-40"
          >
            <span className="material-symbols-outlined !text-[16px]">
              {t("icon_add", "add")}
            </span>
          </button>
        </div>
      </div>
    );
  };

  // Live preview dates inside editor
  const previewPubDate = editing ? parseCalendarDate(editing.publishedDate) : null;
  const previewWarnDate =
    editing && previewPubDate && !editing.skipWarningStep
      ? new Date(previewPubDate.getTime() + editing.warningAfterDays * DAY_MS)
      : null;
  const previewStrikeDate =
    editing && previewPubDate
      ? new Date(previewPubDate.getTime() + editing.strikeAfterDays * DAY_MS)
      : null;

  return (
    <div className="flex flex-col gap-4">
      <CommandScreenSectionHeading
        icon={t("icon_database", "database")}
        iconColorClass="text-[var(--accent)]"
        title={t("spoke_logic_db_truth_title", "Database Schema Truth")}
        subtitle={t(
          "spoke_logic_db_truth_sub",
          "Published Spoke SQL releases, priority tiers, and Warning → Strike compliance windows"
        )}
        rightContent={
          !tableLive ? (
            <div className="px-3 flex items-center">
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_cloud_off", "cloud_off")}
                </span>
                <span className="text-[var(--warning)]">
                  {t("spoke_logic_bundled_chip", "Bundled Defaults")}
                </span>
              </span>
            </div>
          ) : undefined
        }
      />

      <div className="sa-card-grid w-full">
        <LiquidGlassAlertCard
          isAlertCard={true}
          tintedBorder={true}
          icon={t("icon_add_circle", "add_circle")}
          accentVar="var(--accent)"
          iconColorClass="text-[var(--accent)]"
          badgeIcon={t("icon_database", "database")}
          badgeLabel={t("spoke_logic_db_truth_title", "Database Schema Truth")}
          overline={t("keepers_tab_spoke_logic", "Spoke Logic")}
          title={t("spoke_logic_publish_release_btn", "Publish Schema Release")}
          description={t(
            "spoke_logic_publish_release_desc",
            "Define release notes, priority level, publication date, and Warning / Strike escalation windows for Partner Spokes."
          )}
          actionLabel={t("spoke_logic_publish_release_btn", "Publish Schema Release")}
          actionIcon={t("icon_add", "add")}
          actionVariant="glass"
          onAction={openNewReleaseEditor}
          onClick={openNewReleaseEditor}
        />

        {filtered.map((r) => {
          const meta = priorityMeta(r);
          const pubDate = parseCalendarDate(r.publishedAt);
          const warnDate = !r.skipWarningStep
            ? formatSanctuaryDate(new Date(pubDate.getTime() + r.warningAfterDays * DAY_MS), dateFormat)
            : null;
          const strikeDate = formatSanctuaryDate(
            new Date(pubDate.getTime() + r.strikeAfterDays * DAY_MS),
            dateFormat
          );

          return (
            <UniversalCard
              key={`spoke-rel-${r.version}`}
              layout="vertical"
              icon={meta.icon}
              title={`v${r.version} • ${r.title || r.migration}`}
              subtitle={r.migration}
              onClick={() => openEditorForRelease(r)}
              imageOverlay={
                <div className={VAULT_CHIP_CLASS}>
                  <span className={`material-symbols-outlined !text-[12px] ${meta.color}`}>
                    {meta.icon}
                  </span>
                  <span className={meta.color}>{meta.label}</span>
                </div>
              }
              badges={
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_calendar_today", "calendar_today")}
                    </span>
                    <span>{formatSanctuaryDate(pubDate, dateFormat)}</span>
                  </div>
                  <div className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                      {r.skipWarningStep
                        ? t("icon_fast_forward", "fast_forward")
                        : t("icon_warning", "warning")}
                    </span>
                    <span className={r.skipWarningStep ? "text-[var(--danger)]" : "text-[var(--warning)]"}>
                      {r.skipWarningStep
                        ? t("spoke_schema_stage_skipped", "Skipped")
                        : `${r.warningAfterDays}d`}
                    </span>
                  </div>
                  <div className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                      {t("icon_gavel", "gavel")}
                    </span>
                    <span className="text-[var(--danger)]">{`${r.strikeAfterDays}d`}</span>
                  </div>
                </div>
              }
              footer={
                <div className="flex items-center justify-between w-full">
                  <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
                    {warnDate
                      ? `${t("spoke_schema_stage_2_label", "Warning")}: ${warnDate}`
                      : `${t("spoke_schema_stage_3_label", "Strike")}: ${strikeDate}`}
                  </span>
                  <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
                    {t("edit", "Edit")} <span className="text-base leading-none">&rarr;</span>
                  </span>
                </div>
              }
            >
              <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed">
                {r.summary || t("spoke_schema_rel_generic_body", "Published Spoke schema improvements.")}
              </p>
            </UniversalCard>
          );
        })}
      </div>

      {/* Keeper Release Editor SidePanel — 100% Custom Sanctuary OS Controls */}
      <SidePanel
        isOpen={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={
          editing?.isNew
            ? t("spoke_logic_publish_release_btn", "Publish Database Release")
            : `${t("spoke_db_label", "Spoke Database")} v${editing?.version || ""}`
        }
        subtitle={editing?.migration || t("spoke_logic_db_truth_title", "Database Schema Truth")}
        icon={t("icon_database", "database")}
        iconColorClass={
          editing?.priority === "critical" || editing?.skipWarningStep
            ? "text-[var(--danger)]"
            : editing?.priority === "high"
              ? "text-[var(--warning)]"
              : "text-[var(--accent)]"
        }
        widthClass="w-[92vw] md:w-[660px]"
      >
        {editing && (
          <div className="flex flex-col gap-4 pb-10">
            <SidePanelHeroCard
              icon={t("icon_database", "database")}
              overline={t("spoke_logic_db_truth_title", "Database Schema Truth")}
              title={`v${editing.version} • ${editing.title.trim() || t("spoke_logic_untitled_release", "Untitled Release")}`}
              description={t(
                "spoke_logic_editor_hero_desc",
                "Controls how Partner Spokes see this release's severity (Blue → Amber → Red) and when the daily watchdog records Warnings or Strikes."
              )}
              variant={
                editing.priority === "critical" || editing.skipWarningStep
                  ? "danger"
                  : editing.priority === "high"
                    ? "warning"
                    : "accent"
              }
            />

            <UniversalGroup
              title={t("spoke_logic_release_identity", "Release Details")}
              icon={t("icon_new_releases", "new_releases")}
            >
              <div className="flex flex-col gap-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {renderNumberStepper({
                    label: t("version", "Version"),
                    value: editing.version,
                    min: 17,
                    max: 999,
                    disabled: !editing.isNew,
                    onChange: (next) =>
                      setEditing({
                        ...editing,
                        version: next,
                        migration: editing.isNew
                          ? `00${next}_spoke_schema_release`
                          : editing.migration,
                      }),
                  })}
                  <UniversalInput
                    wrapperClassName="sm:col-span-2"
                    label={t("spoke_logic_migration_name", "Migration Name")}
                    value={editing.migration}
                    onChange={(val) => setEditing({ ...editing, migration: val })}
                    className="font-mono"
                    placeholder="0019_spoke_schema_release"
                  />
                </div>

                <UniversalInput
                  label={t("spoke_logic_release_title", "Release Title")}
                  value={editing.title}
                  onChange={(val) => setEditing({ ...editing, title: val })}
                  placeholder={t("spoke_logic_release_title_ph", "e.g. Security Hardening")}
                />

                <UniversalTextArea
                  label={t("summary", "Summary")}
                  value={editing.summary}
                  onChange={(val) => setEditing({ ...editing, summary: val })}
                  className="!min-h-[96px]"
                  placeholder={t(
                    "spoke_logic_summary_ph",
                    "Plain-English explanation of what this release improves for Partner Spokes..."
                  )}
                />

                {/* Interactive Change Cards Grid (2-column cards) */}
                <div className="flex flex-col gap-2.5 pt-1">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest">
                      {t("spoke_logic_change_cards_label", "What's Changed Cards")}
                    </span>
                    <ActionButton
                      variant="glass"
                      icon={t("icon_add", "add")}
                      label={t("spoke_logic_add_change_card", "Add Change")}
                      onClick={() =>
                        setEditing({
                          ...editing,
                          changes: [...editing.changes, { title: "", detail: "" }],
                        })
                      }
                      className="!py-1.5 !px-3"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {editing.changes.map((item, idx) => (
                      <div
                        key={idx}
                        className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] flex items-center justify-center shrink-0 text-[var(--accent)]">
                            <span className="material-symbols-outlined !text-[14px]">
                              {t("icon_check_circle", "check_circle")}
                            </span>
                          </div>
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => {
                              const next = [...editing.changes];
                              next[idx] = { ...next[idx], title: e.target.value };
                              setEditing({ ...editing, changes: next });
                            }}
                            placeholder={t("spoke_logic_change_title_ph", "Card Title...")}
                            className="flex-1 min-w-0 bg-transparent text-xs font-black text-[var(--text)] placeholder:text-[var(--subtext)] placeholder:opacity-55 focus:outline-none"
                          />
                          {editing.changes.length > 1 && (
                            <ActionButton
                              variant="glass"
                              iconOnly
                              icon={t("icon_close", "close")}
                              tooltip={t("remove", "{Remove}")}
                              onClick={() => {
                                const next = editing.changes.filter((_, i) => i !== idx);
                                setEditing({
                                  ...editing,
                                  changes: next.length ? next : [{ title: "", detail: "" }],
                                });
                              }}
                            />
                          )}
                        </div>
                        <textarea
                          rows={3}
                          value={item.detail}
                          onChange={(e) => {
                            const next = [...editing.changes];
                            next[idx] = { ...next[idx], detail: e.target.value };
                            setEditing({ ...editing, changes: next });
                          }}
                          placeholder={t(
                            "spoke_logic_change_card_ph",
                            "Describe one concrete schema change..."
                          )}
                          className="w-full bg-transparent text-xs font-medium text-[var(--subtext)] leading-relaxed placeholder:text-[var(--subtext)] placeholder:opacity-45 focus:outline-none resize-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t("spoke_logic_escalation_policy", "Priority & Escalation Schedule")}
              icon={t("icon_event", "event")}
            >
              <div className="flex flex-col gap-4">
                {/* Priority Filter Tiles (Sanctuary OS SidePanel Pattern) */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                    {t("spoke_logic_priority_label", "Update Priority")}
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <DashboardStatTile
                      variant="filter"
                      active={editing.priority === "normal"}
                      icon={t("icon_bolt", "bolt")}
                      number="21d / 45d"
                      label={t("spoke_schema_priority_normal", "Normal")}
                      colorClass="text-[var(--accent)]"
                      onClick={() => applyPriorityPreset("normal")}
                    />
                    <DashboardStatTile
                      variant="filter"
                      active={editing.priority === "high"}
                      icon={t("icon_shield", "shield")}
                      number="7d / 14d"
                      label={t("spoke_schema_priority_high", "High Priority")}
                      colorClass="text-[var(--warning)]"
                      onClick={() => applyPriorityPreset("high")}
                    />
                    <DashboardStatTile
                      variant="filter"
                      active={editing.priority === "critical"}
                      icon={t("icon_gpp_maybe", "gpp_maybe")}
                      number={t("spoke_logic_fast_track_short", "Skip → 7d")}
                      label={t("spoke_schema_priority_critical", "Critical Security")}
                      colorClass="text-[var(--danger)]"
                      onClick={() => applyPriorityPreset("critical")}
                    />
                  </div>
                </div>

                {/* Custom DatePicker + Custom Day Steppers */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1 leading-tight">
                      {t("published", "Published")}
                    </span>
                    <CustomDatePicker
                      value={editing.publishedDate ? `${editing.publishedDate}T12:00:00` : null}
                      onChange={(nextDate: string) =>
                        setEditing({ ...editing, publishedDate: toYmd(nextDate) })
                      }
                    />
                  </div>
                  {renderNumberStepper({
                    label: t("spoke_logic_warning_days", "Warning After"),
                    value: editing.warningAfterDays,
                    min: 0,
                    max: 180,
                    suffix: t("days_short", "d"),
                    disabled: editing.skipWarningStep,
                    onChange: (next) => setEditing({ ...editing, warningAfterDays: next }),
                  })}
                  {renderNumberStepper({
                    label: t("spoke_logic_strike_days", "Strike After"),
                    value: editing.strikeAfterDays,
                    min: 1,
                    max: 365,
                    suffix: t("days_short", "d"),
                    onChange: (next) => setEditing({ ...editing, strikeAfterDays: next }),
                  })}
                </div>

                {/* Custom Glass Pill Toggle */}
                <SidePanelPillToggle
                  checked={editing.skipWarningStep}
                  onChange={(checked) =>
                    setEditing({
                      ...editing,
                      skipWarningStep: checked,
                      warningAfterDays: checked ? 0 : Math.max(7, editing.warningAfterDays || 14),
                    })
                  }
                  icon={t("icon_fast_forward", "fast_forward")}
                  variant="danger"
                  label={t("spoke_logic_skip_warning_label", "Skip Warning Step (Fast-Track to Strike)")}
                  description={t(
                    "spoke_logic_skip_warning_desc",
                    "For urgent security releases: immediately shows Red and escalates directly to a Compliance Strike if missed."
                  )}
                />

                {/* Live 3-Stage Escalation Timeline Preview */}
                {previewPubDate && previewStrikeDate && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                          {t("icon_publish", "publish")}
                        </span>
                        <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                          <span className="text-[var(--accent)]">
                            {t("spoke_schema_stage_active", "Published")}
                          </span>
                        </span>
                      </div>
                      <span className="text-xs font-bold text-[var(--text)]">
                        {formatSanctuaryDate(previewPubDate, dateFormat)}
                      </span>
                    </div>

                    <div
                      className={`glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5 ${
                        editing.skipWarningStep ? "opacity-60" : ""
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="material-symbols-outlined !text-[15px] text-[var(--warning)]">
                          {editing.skipWarningStep
                            ? t("icon_fast_forward", "fast_forward")
                            : t("icon_warning", "warning")}
                        </span>
                        <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                          <span className={editing.skipWarningStep ? "text-[var(--danger)]" : "text-[var(--warning)]"}>
                            {editing.skipWarningStep
                              ? t("spoke_schema_stage_skipped", "Skipped")
                              : `${editing.warningAfterDays}d`}
                          </span>
                        </span>
                      </div>
                      <span className="text-xs font-bold text-[var(--text)]">
                        {editing.skipWarningStep
                          ? t("spoke_schema_fast_track_note", "Fast-tracked")
                          : previewWarnDate
                            ? formatSanctuaryDate(previewWarnDate, dateFormat)
                            : "—"}
                      </span>
                    </div>

                    <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="material-symbols-outlined !text-[15px] text-[var(--danger)]">
                          {t("icon_gavel", "gavel")}
                        </span>
                        <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                          <span className="text-[var(--danger)]">{`${editing.strikeAfterDays}d`}</span>
                        </span>
                      </div>
                      <span className="text-xs font-bold text-[var(--text)]">
                        {formatSanctuaryDate(previewStrikeDate, dateFormat)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </UniversalGroup>

            <div className="flex items-center justify-end gap-2 pt-2">
              <ActionButton
                variant="glass"
                icon={t("icon_close", "close")}
                label={t("cancel", "Cancel")}
                disabled={saving}
                onClick={() => setEditing(null)}
              />
              <ActionButton
                variant="accent"
                icon={saving ? t("icon_sync", "sync") : t("icon_save", "save")}
                label={saving ? t("saving", "Saving...") : t("save", "Save")}
                disabled={saving}
                onClick={() => void handleSave()}
              />
            </div>
          </div>
        )}
      </SidePanel>
    </div>
  );
}
