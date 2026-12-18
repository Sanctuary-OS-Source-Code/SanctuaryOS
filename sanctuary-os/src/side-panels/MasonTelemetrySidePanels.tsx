import { useEffect, useMemo, useState } from "react";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import {
  UniversalInput,
  UniversalTextArea,
  UniversalToggle,
} from "../components/universal/UniversalLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { useLexicon } from "../LexiconContext";
import { useVirtualWindow } from "../hooks/useVirtualWindow";
import { scrubLogUserData } from "../utils/logScrubber";
import {
  dispatchStageMasonReproInLab,
  type MasonReproEnvelope,
  type MasonRigTelemetryCapsule,
  type MasonTelemetryPurgeRules,
  type MasonTelemetryVaultStats,
} from "../utils/masonTelemetryClient";

export interface UnifiedMasonTelemetryItem {
  uid: string;
  kind: "lab_report" | "support_ticket" | "rig_capsule";
  id: string;
  modId: string;
  modName: string;
  modVersion: string;
  gameVersion: string;
  signatureHash: string;
  headline: string;
  description: string;
  status: string;
  occurrenceCount: number;
  masonResolutionNote: string;
  fixedInVersion: string;
  reproEnvelope: MasonReproEnvelope | null;
  rawLogText: string | null;
  rawLogSlimmed: boolean;
  isPinnedOnRig: boolean;
  isUrgent: boolean;
  createdAt: string;
  updatedAt: string;
  rawRow: any;
}

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function renderUnifiedMasonItemCard({
  item,
  t,
  onSelect,
  compact = false,
}: {
  item: UnifiedMasonTelemetryItem;
  t: any;
  onSelect: (it: UnifiedMasonTelemetryItem) => void;
  compact?: boolean;
}) {
  const st = String(item.status || "open").toLowerCase();
  const isResolved =
    st === "resolved" || st === "closed" || st === "rejected" || st === "fixed";
  const isInvestigating =
    st === "investigating" || st === "pending" || st === "escalated";

  const statusColor = isResolved
    ? "text-[var(--success)]"
    : item.isUrgent || st === "escalated"
      ? "text-[var(--danger)]"
      : isInvestigating
        ? "text-[var(--warning)]"
        : "text-[var(--danger)]";

  const statusIcon = isResolved
    ? t("icon_check_circle", "check_circle")
    : item.kind === "support_ticket"
      ? t("icon_support_agent", "support_agent")
      : t("icon_science", "science");

  const statusLabel = isResolved
    ? t("ticket_status_resolved", "Resolved")
    : st === "investigating"
      ? t("mason_telemetry_status_investigating", "Investigating")
      : item.kind === "support_ticket"
        ? t("ticket_status_open", "Open")
        : t("ticket_status_pending", "Pending");

  return (
    <UniversalCard
      key={item.uid}
      layout={compact ? "vertical-compact" : "vertical"}
      isGhosted={isResolved}
      icon={
        item.kind === "support_ticket"
          ? t("icon_bug_report", "bug_report")
          : t("icon_terminal", "terminal")
      }
      title={item.headline}
      subtitle={`${item.modName}${item.modVersion ? ` • v${item.modVersion}` : ""}`}
      onClick={() => onSelect(item)}
      imageOverlay={
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-20 pointer-events-none max-w-[88%]">
          <span className={VAULT_CHIP_CLASS}>
            <span className={`material-symbols-outlined !text-[12px] ${statusColor}`}>
              {statusIcon}
            </span>
            <span>{statusLabel}</span>
          </span>
          {item.occurrenceCount > 1 && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_dynamic_feed", "dynamic_feed")}
              </span>
              <span>{`${item.occurrenceCount}x`}</span>
            </span>
          )}
          {item.isPinnedOnRig && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_keep", "keep")}
              </span>
              <span>{t("pinned", "Pinned")}</span>
            </span>
          )}
        </div>
      }
      badges={
        <>
          <span className={VAULT_CHIP_CLASS}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {item.kind === "support_ticket"
                ? t("icon_confirmation_number", "confirmation_number")
                : t("icon_science", "science")}
            </span>
            <span>
              {item.kind === "support_ticket"
                ? t("support_ticket", "Support Ticket")
                : t("tab_lab_reports", "Lab Reports")}
            </span>
          </span>
          {item.gameVersion && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_sell", "sell")}
              </span>
              <span>{item.gameVersion}</span>
            </span>
          )}
          {item.reproEnvelope && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_biotech", "biotech")}
              </span>
              <span>{t("mason_repro_ready_badge", "Repro Ready")}</span>
            </span>
          )}
          {item.fixedInVersion && (
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                {t("icon_verified", "verified")}
              </span>
              <span>{`v${item.fixedInVersion}`}</span>
            </span>
          )}
        </>
      }
      footer={
        <div className="flex items-center justify-between w-full gap-2">
          <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
            {new Date(item.updatedAt || item.createdAt || Date.now()).toLocaleDateString()}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
            {t("view_details", "View Details")}
            <span className="material-symbols-outlined !text-[14px]">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
          </span>
        </div>
      }
    >
      {(item.masonResolutionNote || item.description) && (
        <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0">
          {item.masonResolutionNote || item.description}
        </p>
      )}
    </UniversalCard>
  );
}

// ============================================================================
// 1. GROUPED MOD / FULL SEARCHABLE LIST DRAWER (z-[39000])
// ============================================================================
export function MasonCatalogListSidePanel({
  isOpen,
  onClose,
  title,
  subtitle,
  items,
  initialFilter = "all",
  onSelectItem,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  items: UnifiedMasonTelemetryItem[];
  initialFilter?: "all" | "lab" | "tickets" | "resolved";
  onSelectItem: (item: UnifiedMasonTelemetryItem) => void;
}) {
  const { t } = useLexicon();
  const [filter, setFilter] = useState<"all" | "lab" | "tickets" | "resolved">(
    initialFilter
  );
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (isOpen) {
      setFilter(initialFilter);
      setSearch("");
    }
  }, [isOpen, initialFilter]);

  const counts = useMemo(() => {
    let lab = 0;
    let tickets = 0;
    let resolved = 0;
    for (const it of items) {
      const st = String(it.status || "").toLowerCase();
      const isRes =
        st === "resolved" || st === "closed" || st === "rejected" || st === "fixed";
      if (isRes) resolved += 1;
      if (it.kind === "support_ticket") tickets += 1;
      else lab += 1;
    }
    return { all: items.length, lab, tickets, resolved };
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      const st = String(it.status || "").toLowerCase();
      const isRes =
        st === "resolved" || st === "closed" || st === "rejected" || st === "fixed";
      if (filter === "lab" && it.kind === "support_ticket") return false;
      if (filter === "tickets" && it.kind !== "support_ticket") return false;
      if (filter === "resolved" && !isRes) return false;
      if (!q) return true;

      return (
        it.headline.toLowerCase().includes(q) ||
        it.modName.toLowerCase().includes(q) ||
        it.modVersion.toLowerCase().includes(q) ||
        it.gameVersion.toLowerCase().includes(q) ||
        it.signatureHash.toLowerCase().includes(q) ||
        it.masonResolutionNote.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q)
      );
    });
  }, [items, filter, search]);

  const virtual = useVirtualWindow({
    count: filtered.length,
    estimateSize: 235,
    gap: 14,
    overscan: 3,
    threshold: 15,
    columns: 3,
  });

  const visibleSlice = useMemo(
    () =>
      virtual.isVirtualized
        ? filtered.slice(virtual.startIndex, virtual.endIndex)
        : filtered,
    [filtered, virtual.isVirtualized, virtual.startIndex, virtual.endIndex]
  );

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[94vw] md:w-[880px] lg:w-[980px]"
      backdropZ="z-[39000]"
      panelZ="z-[39001]"
      icon={t("icon_inventory_2", "inventory_2")}
      iconColorClass="text-[var(--accent)]"
      title={title}
      subtitle={subtitle || `${filtered.length} / ${items.length}`}
    >
      <div className="flex flex-col gap-4 w-full pb-10">
        <SidePanelFilterBar>
          <DashboardStatTile
            variant="filter"
            icon={t("icon_dashboard", "dashboard")}
            label={t("filter_all", "All")}
            number={counts.all}
            isActive={filter === "all"}
            onClick={() => setFilter("all")}
          />
          <DashboardStatTile
            variant="filter"
            icon={t("icon_science", "science")}
            label={t("tab_lab_reports", "Lab Reports")}
            number={counts.lab}
            isActive={filter === "lab"}
            onClick={() => setFilter("lab")}
          />
          <DashboardStatTile
            variant="filter"
            icon={t("icon_support_agent", "support_agent")}
            label={t("support_tickets", "Support Tickets")}
            number={counts.tickets}
            isActive={filter === "tickets"}
            onClick={() => setFilter("tickets")}
          />
          <DashboardStatTile
            variant="filter"
            icon={t("icon_done_all", "done_all")}
            label={t("ticket_status_resolved", "Resolved")}
            number={counts.resolved}
            isActive={filter === "resolved"}
            onClick={() => setFilter("resolved")}
          />
        </SidePanelFilterBar>

        <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] flex items-center gap-2.5 transition-colors w-full">
          <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] shrink-0">
            {t("icon_search", "search")}
          </span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              t(
                "mason_telemetry_search_ph",
                "Search by error headline, {mod} version, game patch, or your fix notes..."
              ) as string
            }
            className="bg-transparent border-none outline-none text-xs font-semibold text-[var(--text)] placeholder:text-[var(--subtext)] placeholder:opacity-65 w-full min-w-0"
          />
          {search.trim().length > 0 && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="w-6 h-6 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px]">
                {t("icon_close", "close")}
              </span>
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={t("icon_search_off", "search_off")}
            title={t("no_matches", "No matches found")}
            className="py-12"
          />
        ) : (
          <div ref={virtual.containerRef} className="w-full">
            {virtual.topPadding > 0 && (
              <div
                style={{ height: `${virtual.topPadding}px` }}
                aria-hidden="true"
              />
            )}
            <div
              ref={virtual.gridRef}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5"
            >
              {visibleSlice.map((it) =>
                renderUnifiedMasonItemCard({
                  item: it,
                  t,
                  onSelect: onSelectItem,
                  compact: true,
                })
              )}
            </div>
            {virtual.bottomPadding > 0 && (
              <div
                style={{ height: `${virtual.bottomPadding}px` }}
                aria-hidden="true"
              />
            )}
          </div>
        )}
      </div>
    </SidePanel>
  );
}

// ============================================================================
// 2. INDIVIDUAL TELEMETRY INSPECTOR, REPRO STUDIO & TROUBLESHOOTING NOTES (z-[40500])
// ============================================================================
export function MasonTelemetryInspectorSidePanel({
  item,
  rigCapsule,
  onClose,
  onSaveTroubleshooting,
  onTogglePinRig,
}: {
  item: UnifiedMasonTelemetryItem | null;
  rigCapsule?: MasonRigTelemetryCapsule | null;
  onClose: () => void;
  onSaveTroubleshooting: (opts: {
    item: UnifiedMasonTelemetryItem;
    status: "pending" | "investigating" | "resolved";
    resolutionNote: string;
    fixedInVersion: string;
    slimRawLogOnSpoke: boolean;
  }) => Promise<void>;
  onTogglePinRig: (item: UnifiedMasonTelemetryItem, nextPinned: boolean) => Promise<void>;
}) {
  const { t } = useLexicon();
  const [statusVal, setStatusVal] = useState<"pending" | "investigating" | "resolved">(
    "pending"
  );
  const [noteVal, setNoteVal] = useState("");
  const [fixedVerVal, setFixedVerVal] = useState("");
  const [slimSpokeAfterSave, setSlimSpokeAfterSave] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const [copiedSettings, setCopiedSettings] = useState(false);

  useEffect(() => {
    if (!item) return;
    const st = String(item.status || "").toLowerCase();
    setStatusVal(
      st === "resolved" || st === "closed" || st === "fixed"
        ? "resolved"
        : st === "investigating"
          ? "investigating"
          : "pending"
    );
    setNoteVal(item.masonResolutionNote || rigCapsule?.mason_resolution_note || "");
    setFixedVerVal(item.fixedInVersion || rigCapsule?.fixed_in_version || "");
    setSlimSpokeAfterSave(false);
    setCopiedLog(false);
    setCopiedSettings(false);
  }, [item, rigCapsule]);

  if (!item) return null;

  const isPinned = Boolean(item.isPinnedOnRig || rigCapsule?.is_pinned);
  const effectiveRawLog = scrubLogUserData(
    item.rawLogText || rigCapsule?.raw_log_text || item.description || ""
  );
  const env = item.reproEnvelope || rigCapsule?.repro_envelope || null;

  return (
    <SidePanel
      isOpen={Boolean(item)}
      onClose={onClose}
      widthClass="w-[92vw] md:w-[840px]"
      backdropZ="z-[40500]"
      panelZ="z-[40501]"
      icon={t("icon_science", "science")}
      iconColorClass={
        statusVal === "resolved"
          ? "text-[var(--success)]"
          : "text-[var(--danger)]"
      }
      title={item.modName}
      subtitle={`${item.signatureHash} • ${item.occurrenceCount}x`}
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_keep", "keep")}
            isActive={isPinned}
            variant={isPinned ? "accent" : "default"}
            tooltip={
              isPinned
                ? t("mason_unpin_from_rig", "Unpin From Local Rig")
                : t("mason_pin_to_rig", "Pin To Local Rig (Protect From SSD Purge)")
            }
            onClick={() => onTogglePinRig(item, !isPinned)}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 w-full pb-10">
        <SidePanelHeroCard
          icon={
            statusVal === "resolved"
              ? t("icon_check_circle", "check_circle")
              : t("icon_warning", "warning")
          }
          overline={t("mason_telemetry_overline", "Zero-PII Diagnostic Signature")}
          title={item.headline}
          subtitle={`${item.modName}${item.modVersion ? ` • v${item.modVersion}` : ""}`}
          badge={`${item.occurrenceCount}x`}
          badgeIcon={t("icon_dynamic_feed", "dynamic_feed")}
          variant={statusVal === "resolved" ? "success" : "danger"}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
            <StatBox
              icon={t("icon_sell", "sell")}
              iconColorClass="text-[var(--accent)]"
              label={t("game_version", "Game Version")}
              value={item.gameVersion || t("unknown", "Unknown")}
            />
            <StatBox
              icon={t("icon_memory", "memory")}
              iconColorClass="text-[var(--accent)]"
              label={t("mod_version", "{Mod} Version")}
              value={item.modVersion || t("unknown", "Unknown")}
            />
            <StatBox
              icon={t("icon_save", "save")}
              iconColorClass={
                isPinned ? "text-[var(--success)]" : "text-[var(--accent)]"
              }
              label={t("mason_rig_vault_status_label", "Local Rig Vault")}
              value={
                isPinned
                  ? t("pinned", "Pinned")
                  : rigCapsule
                    ? t("synced", "Synced")
                    : t("cloud", "Cloud")
              }
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 w-full">
            <ActionButton
              variant="accent"
              className="flex-1"
              icon={t("icon_science", "science")}
              label={t(
                "mason_btn_replicate_in_lab",
                "Replicate in {Lab} Sandbox"
              )}
              onClick={() => {
                onClose();
                dispatchStageMasonReproInLab({
                  modId: item.modId,
                  modName: item.modName,
                  dnaHash: env?.target_mod?.dna_hash,
                  reproEnvelope: env,
                });
              }}
            />
            <ActionButton
              variant={isPinned ? "success" : "glass"}
              icon={t("icon_keep", "keep")}
              label={
                isPinned
                  ? t("pinned", "Pinned")
                  : t("mason_btn_keep_on_rig", "Keep on Rig")
              }
              onClick={() => onTogglePinRig(item, !isPinned)}
            />
          </div>
        </SidePanelHeroCard>

        {/* REPRODUCIBLE ENVIRONMENT & WORKBENCH SETTINGS SNAPSHOT */}
        <UniversalGroup
          title={t(
            "mason_repro_env_group_title",
            "Reproducible Loadout & Settings Snapshot"
          )}
          icon={t("icon_biotech", "biotech")}
        >
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
                  {`${t("lab_slot_deps_title", "2. Dependencies")} (${env?.dependencies?.length || 0})`}
                </span>
                {env?.dependencies && env.dependencies.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {env.dependencies.map((d) => (
                      <span
                        key={d.dna_hash || d.mod_id || d.name}
                        className={VAULT_CHIP_CLASS}
                      >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_hub", "hub")}
                        </span>
                        <span>{`${d.name} (v${d.version_label})`}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs text-[var(--subtext)] opacity-75">
                    {t("lab_report_none_loaded", "None Loaded")}
                  </span>
                )}
              </div>

              <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
                  {t("lab_slot_conflict_title", "3. Conflict Check")}
                </span>
                {env?.conflict_target ? (
                  <div className="flex flex-wrap gap-1.5">
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                        {t("icon_compare_arrows", "compare_arrows")}
                      </span>
                      <span>{`${env.conflict_target.name} (v${env.conflict_target.version_label})`}</span>
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-[var(--subtext)] opacity-75">
                    {t("target_engine_core", "Target: Engine Core Only")}
                  </span>
                )}
              </div>
            </div>

            {env?.workbench_settings?.scrubbed_content && (
              <div className="glass-surface rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] overflow-hidden flex flex-col">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                      {t("icon_tune", "tune")}
                    </span>
                    <span className="text-xs font-black font-mono text-[var(--text)] truncate">
                      {env.workbench_settings.file_label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        env.workbench_settings!.scrubbed_content
                      );
                      setCopiedSettings(true);
                      setTimeout(() => setCopiedSettings(false), 1800);
                    }}
                    className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-colors cursor-pointer`}
                  >
                    <span
                      className={`material-symbols-outlined !text-[12px] ${
                        copiedSettings
                          ? "text-[var(--success)]"
                          : "text-[var(--accent)]"
                      }`}
                    >
                      {copiedSettings
                        ? t("icon_check", "check")
                        : t("icon_content_copy", "content_copy")}
                    </span>
                    <span>
                      {copiedSettings
                        ? t("copied", "Copied")
                        : t("mason_copy_settings_btn", "Copy Settings")}
                    </span>
                  </button>
                </div>
                <pre className="p-3.5 font-mono text-[11px] text-[var(--text)] opacity-90 max-h-44 overflow-y-auto custom-scrollbar whitespace-pre-wrap break-words m-0">
                  {env.workbench_settings.scrubbed_content}
                </pre>
              </div>
            )}
          </div>
        </UniversalGroup>

        {/* PERMANENT TROUBLESHOOTING & RESOLUTION KNOWLEDGE */}
        {item.kind !== "support_ticket" && (
          <UniversalGroup
            title={t(
              "mason_troubleshooting_notes_title",
              "Permanent Troubleshooting & Fix Record"
            )}
            icon={t("icon_menu_book", "menu_book")}
          >
            <div className="flex flex-col gap-3.5">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: "pending",
                      label: t("ticket_status_pending", "Pending"),
                      icon: t("icon_schedule", "schedule"),
                    },
                    {
                      id: "investigating",
                      label: t(
                        "mason_telemetry_status_investigating",
                        "Investigating"
                      ),
                      icon: t("icon_troubleshoot", "troubleshoot"),
                    },
                    {
                      id: "resolved",
                      label: t("ticket_status_resolved", "Resolved"),
                      icon: t("icon_check_circle", "check_circle"),
                    },
                  ] as const
                ).map((stOpt) => (
                  <button
                    key={stOpt.id}
                    type="button"
                    onClick={() => setStatusVal(stOpt.id)}
                    className={`py-2.5 px-3 rounded-xl glass-surface border text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      statusVal === stOpt.id
                        ? "sa-glass-pill-active border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--text)]"
                        : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span className="material-symbols-outlined !text-[15px]">
                      {stOpt.icon}
                    </span>
                    <span className="truncate">{stOpt.label}</span>
                  </button>
                ))}
              </div>

              <UniversalInput
                label={t("mason_fixed_in_version_label", "Fixed in Version")}
                value={fixedVerVal}
                onChange={(val) => setFixedVerVal(val)}
                placeholder={t("mason_fixed_in_version_ph", "e.g. 2.4.1") as string}
              />

              <UniversalTextArea
                label={t(
                  "mason_resolution_note_label",
                  "Root Cause & Workaround Notes (Preserved Across Purges)"
                )}
                rows={3}
                value={noteVal}
                onChange={(val) => setNoteVal(val)}
                placeholder={
                  t(
                    "mason_resolution_note_ph",
                    "Document root cause, conflict workaround, or patch fix so this intelligence stays searchable even after heavy raw logs are slimmed..."
                  ) as string
                }
              />

              {item.kind === "lab_report" && !item.rawLogSlimmed && (
                <UniversalToggle
                  layout="pill"
                  icon={t("icon_cleaning_services", "cleaning_services")}
                  checked={slimSpokeAfterSave}
                  onChange={setSlimSpokeAfterSave}
                  label={t(
                    "mason_slim_spoke_raw_toggle",
                    "Slim heavy raw log on Spoke DB (keeps signature, repro loadout & your notes)"
                  )}
                />
              )}

              <ActionButton
                variant="accent"
                className="w-full"
                disabled={isSaving}
                icon={isSaving ? t("icon_sync", "sync") : t("icon_save", "save")}
                label={t("save", "Save")}
                onClick={async () => {
                  setIsSaving(true);
                  try {
                    await onSaveTroubleshooting({
                      item,
                      status: statusVal,
                      resolutionNote: noteVal,
                      fixedInVersion: fixedVerVal,
                      slimRawLogOnSpoke: slimSpokeAfterSave,
                    });
                  } finally {
                    setIsSaving(false);
                  }
                }}
              />
            </div>
          </UniversalGroup>
        )}

        {/* SCRUBBED LOG TERMINAL */}
        <div className="min-h-[300px] glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] rounded-2xl overflow-hidden shadow-inner flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] shrink-0">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[var(--accent)] !text-[16px]">
                {t("icon_terminal", "terminal")}
              </span>
              <span className="text-xs font-black font-mono text-[var(--text)]">
                {item.rawLogSlimmed && !rigCapsule?.raw_log_text
                  ? t(
                      "mason_raw_log_slimmed_header",
                      "Slimmed Summary (Raw Dump Purged)"
                    )
                  : `${item.signatureHash}.log`}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap ml-auto">
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_verified_user", "verified_user")}
                </span>
                <span>
                  {t("lab_report_pii_scrubbed_badge", "User Data Scrubbed")}
                </span>
              </span>

              {effectiveRawLog && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(effectiveRawLog);
                    setCopiedLog(true);
                    setTimeout(() => setCopiedLog(false), 1800);
                  }}
                  className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-colors cursor-pointer`}
                >
                  <span
                    className={`material-symbols-outlined !text-[12px] ${
                      copiedLog ? "text-[var(--success)]" : "text-[var(--accent)]"
                    }`}
                  >
                    {copiedLog
                      ? t("icon_check", "check")
                      : t("icon_content_copy", "content_copy")}
                  </span>
                  <span
                    className={
                      copiedLog ? "text-[var(--success)]" : "text-[var(--text)]"
                    }
                  >
                    {copiedLog
                      ? t("copied", "Copied")
                      : t("lab_report_copy_btn", "Copy Log")}
                  </span>
                </button>
              )}
            </div>
          </div>

          <pre className="p-5 font-mono text-[12px] text-[var(--text)] whitespace-pre-wrap break-words leading-relaxed flex-1 max-h-[420px] overflow-y-auto custom-scrollbar opacity-90 m-0">
            {effectiveRawLog ||
              t(
                "mason_raw_log_slimmed_body",
                "Heavy raw log text was slimmed to save SSD/Spoke space. Reproducible loadout, occurrence history, and troubleshooting notes remain preserved above."
              )}
          </pre>
        </div>
      </div>
    </SidePanel>
  );
}

// ============================================================================
// 3. LOCAL RIG TELEMETRY VAULT & SSD AUTO-PURGE RULES DRAWER (z-[41000])
// ============================================================================
export function MasonSsdVaultAndPurgeSidePanel({
  isOpen,
  onClose,
  stats,
  onSaveRulesAndPurge,
  onSyncAllToRig,
  onSlimSpokeBloat,
}: {
  isOpen: boolean;
  onClose: () => void;
  stats: MasonTelemetryVaultStats;
  onSaveRulesAndPurge: (
    nextRules: MasonTelemetryPurgeRules,
    runPurgeNow: boolean
  ) => Promise<void>;
  onSyncAllToRig: () => Promise<void>;
  onSlimSpokeBloat: () => Promise<void>;
}) {
  const { t } = useLexicon();
  const [draft, setDraft] = useState<MasonTelemetryPurgeRules>(stats.rules);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraft(stats.rules);
    }
  }, [isOpen, stats.rules]);

  const pctUsed =
    stats.max_bytes > 0
      ? Math.min(100, Math.round((stats.total_bytes / stats.max_bytes) * 100))
      : 0;

  const ssdCapPresets = [
    { mb: 100, label: "100 MB", sub: t("compact", "Compact") },
    { mb: 250, label: "250 MB", sub: t("recommended", "Recommended") },
    { mb: 500, label: "500 MB", sub: t("mason_ssd_preset_extended", "Extended") },
    { mb: 1024, label: "1 GB", sub: t("archive", "Archive") },
  ];

  const resolvedTtlOptions = [7, 14, 30, 60, 90].map((d) => ({
    id: String(d),
    label: `${d} ${t("days", "Days")}`,
  }));

  const openRawTtlOptions = [30, 60, 90, 180, 365].map((d) => ({
    id: String(d),
    label: `${d} ${t("days", "Days")}`,
  }));

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[92vw] md:w-[720px]"
      backdropZ="z-[41000]"
      panelZ="z-[41001]"
      icon={t("icon_hard_drive", "hard_drive")}
      iconColorClass="text-[var(--accent)]"
      title={t(
        "mason_ssd_vault_panel_title",
        "Local Rig Telemetry Vault & SSD Purge Rules"
      )}
      subtitle={t(
        "mason_ssd_vault_panel_sub",
        "Archive Zero-PII telemetry on your own rig with strict SSD caps and non-destructive log slimming"
      )}
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_delete_sweep", "delete_sweep")}
            variant="warning"
            disabled={busy}
            tooltip={t("mason_btn_run_ssd_purge_now", "Save & Run Purge Now")}
            onClick={async () => {
              setBusy(true);
              try {
                await onSaveRulesAndPurge(draft, true);
              } finally {
                setBusy(false);
              }
            }}
          />
          <PanelHeaderButton
            icon={busy ? t("icon_sync", "sync") : t("icon_save", "save")}
            variant="accent"
            disabled={busy}
            tooltip={t("save", "Save")}
            onClick={async () => {
              setBusy(true);
              try {
                await onSaveRulesAndPurge(draft, false);
              } finally {
                setBusy(false);
              }
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 w-full pb-10">
        <SidePanelHeroCard
          icon={t("icon_hard_drive", "hard_drive")}
          overline={t("mason_rig_vault_status_label", "Local Rig Vault")}
          title={`${formatBytesHuman(stats.total_bytes)} / ${draft.max_storage_mb >= 1024 ? `${(draft.max_storage_mb / 1024).toFixed(0)} GB` : `${draft.max_storage_mb} MB`}`}
          subtitle={t(
            "mason_ssd_hero_sub",
            "Pinned capsules and <1 KB troubleshooting summaries survive SSD purges so you never lose past fixes."
          )}
          badge={`${pctUsed}%`}
          badgeIcon={t("icon_storage", "storage")}
          variant="accent"
        >
          <div className="grid grid-cols-3 gap-2.5 w-full">
            <StatBox
              icon={t("icon_inventory_2", "inventory_2")}
              iconColorClass="text-[var(--accent)]"
              label={t("mason_stat_vaulted_capsules", "Vaulted")}
              value={String(stats.capsule_count)}
            />
            <StatBox
              icon={t("icon_keep", "keep")}
              iconColorClass="text-[var(--success)]"
              label={t("pinned", "Pinned")}
              value={String(stats.pinned_count)}
            />
            <StatBox
              icon={t("icon_compress", "compress")}
              iconColorClass="text-[var(--accent)]"
              label={t("mason_stat_slimmed_cards", "Slimmed Notes")}
              value={String(stats.slimmed_knowledge_count)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full pt-1">
            <ActionButton
              variant="accent"
              className="w-full"
              disabled={busy}
              icon={t("icon_download", "download")}
              label={t("mason_btn_sync_to_rig", "Sync Reports to Rig")}
              onClick={async () => {
                setBusy(true);
                try {
                  await onSyncAllToRig();
                } finally {
                  setBusy(false);
                }
              }}
            />
            <ActionButton
              variant="glass"
              className="w-full"
              disabled={busy}
              icon={t("icon_cleaning_services", "cleaning_services")}
              label={t("mason_btn_slim_spoke_db", "Slim Resolved Spoke Logs")}
              onClick={async () => {
                setBusy(true);
                try {
                  await onSlimSpokeBloat();
                } finally {
                  setBusy(false);
                }
              }}
            />
          </div>
        </SidePanelHeroCard>

        <UniversalGroup
          title={t("mason_rule_max_ssd_mb", "Maximum Local SSD Allocation")}
          icon={t("icon_storage", "storage")}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {ssdCapPresets.map((preset) => (
              <DashboardStatTile
                key={preset.mb}
                variant="filter"
                isActive={draft.max_storage_mb === preset.mb}
                icon={t("icon_hard_drive", "hard_drive")}
                label={preset.sub}
                number={preset.label}
                onClick={() =>
                  setDraft({ ...draft, max_storage_mb: preset.mb })
                }
              />
            ))}
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("mason_retention_window_group", "Raw Log Retention Schedule")}
          icon={t("icon_schedule", "schedule")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                {t(
                  "mason_rule_resolved_days",
                  "Slim Raw Logs on Resolved Reports After"
                )}
              </span>
              <CustomDropdown
                disableTint={true}
                flat={true}
                variant="pill"
                value={String(draft.auto_purge_resolved_days)}
                onChange={(vals: any) => {
                  const picked = Number(
                    Array.isArray(vals) ? vals[0] : vals
                  );
                  if (Number.isFinite(picked) && picked > 0) {
                    setDraft({ ...draft, auto_purge_resolved_days: picked });
                  }
                }}
                options={resolvedTtlOptions}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                {t(
                  "mason_rule_open_raw_days",
                  "Maximum Unpinned Raw Log Retention Age"
                )}
              </span>
              <CustomDropdown
                disableTint={true}
                flat={true}
                variant="pill"
                value={String(draft.auto_purge_raw_logs_days)}
                onChange={(vals: any) => {
                  const picked = Number(
                    Array.isArray(vals) ? vals[0] : vals
                  );
                  if (Number.isFinite(picked) && picked > 0) {
                    setDraft({ ...draft, auto_purge_raw_logs_days: picked });
                  }
                }}
                options={openRawTtlOptions}
              />
            </div>
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t(
            "mason_preservation_safeguards_group",
            "Knowledge Preservation Safeguards"
          )}
          icon={t("icon_shield", "shield")}
        >
          <div className="flex flex-col gap-2.5">
            <UniversalToggle
              layout="pill"
              icon={t("icon_menu_book", "menu_book")}
              checked={draft.keep_knowledge_summaries_on_purge}
              onChange={(v) =>
                setDraft({ ...draft, keep_knowledge_summaries_on_purge: v })
              }
              label={t(
                "mason_rule_keep_summaries",
                "Keep <1 KB troubleshooting summaries & repro loadouts when purging raw logs"
              )}
            />
            <UniversalToggle
              layout="pill"
              icon={t("icon_cloud_done", "cloud_done")}
              checked={draft.slim_spoke_raw_after_rig_sync}
              onChange={(v) =>
                setDraft({ ...draft, slim_spoke_raw_after_rig_sync: v })
              }
              label={t(
                "mason_rule_auto_slim_spoke",
                "Automatically slim resolved raw log blobs on Spoke after syncing to this rig"
              )}
            />
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
