import React, { useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { ActionButton, VAULT_CHIP_CLASS } from "../../shared";
import { LiquidGlassReadinessBar } from "../patch-readiness/LiquidGlassReadinessWidgets";

export type InteractiveDemoKind =
  | "shell_command_center"
  | "cartographer_setup"
  | "vault_symlink"
  | "blueprints_firedrill"
  | "nexus_intercept"
  | "conflict_radar"
  | "homestead_sandbox"
  | "workbench_capsule"
  | "passkey_handshake"
  | "edge_direct_push"
  | "schema_code_switch"
  | "support_sovereign_covenants"
  | null;

export function resolveInteractiveDemoKind(
  shortLabel?: string,
  title?: string
): InteractiveDemoKind {
  const key = `${shortLabel || ""} ${title || ""}`.toLowerCase();
  if (
    /(support & partners|support desk|sovereign covenants|cut the cord|spoke & covenants|supporter bridge)/.test(
      key
    )
  ) {
    return "support_sovereign_covenants";
  }
  if (
    /(static edge|edge pulse|edge direct push|static hosting|catalog distribution|static manifest)/.test(
      key
    )
  ) {
    return "edge_direct_push";
  }
  if (/(nexus|intercept queue|side browser|verified direct cdn)/.test(key)) {
    return "nexus_intercept";
  }
  if (
    /(hubs & security|themes & security|zero-knowledge|passkey|lockdown|bytecode hound)/.test(
      key
    )
  ) {
    return "passkey_handshake";
  }
  if (/(conflict radar|radar & lab|priority compiler|load order engine)/.test(key)) {
    return "conflict_radar";
  }
  if (/(groundhog|sandbox|homestead|autopsy)/.test(key)) {
    return "homestead_sandbox";
  }
  if (/(blueprint|patch fire drill|loadout hot-swap|beam to rig)/.test(key)) {
    return "blueprints_firedrill";
  }
  if (/(time capsule|workbench|live-wire|ide & backups|backups & ide)/.test(key)) {
    return "workbench_capsule";
  }
  if (
    /(your \{?vault\}?|5-tab|vault & cards|symlink airgap|highlander|echo archive)/.test(
      key
    )
  ) {
    return "vault_symlink";
  }
  if (/(master schema|code-switch|schema & lexicon|lexicon)/.test(key)) {
    return "schema_code_switch";
  }
  if (
    /(cartographer|binary version ripper|coordinates|mounting a workspace)/.test(key)
  ) {
    return "cartographer_setup";
  }
  if (/(shell & bars|global shell|command center|live telemetry)/.test(key)) {
    return "shell_command_center";
  }
  return null;
}

interface FlowStepHeaderMeta {
  title: string;
  desc: string;
  pill?: string;
}

/**
 * Shared neutral-glass step header + subtle scrubber bar for all Citizen Guide flows.
 * Zero neon/cyberpunk borders or glowing cyan progress bars.
 */
function InteractiveFlowStage({
  steps,
  activeStep,
  onSelectStep,
  topControls,
  children,
}: {
  steps: FlowStepHeaderMeta[];
  activeStep: number;
  onSelectStep: (step1Based: number) => void;
  topControls?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useLexicon();
  const total = steps.length;
  const clamped = Math.min(Math.max(1, activeStep), total);
  const current = steps[clamped - 1];

  return (
    <div className="flex flex-col gap-3">
      {topControls}

      <div className="rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-3.5 py-2.5 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-[11px] font-semibold text-[var(--subtext)] tabular-nums shrink-0">
              {`${clamped} / ${total}`}
            </span>
            <span className="text-[var(--subtext)] opacity-40 shrink-0">•</span>
            <span className="text-xs font-bold text-[var(--text)] leading-snug truncate">
              {current.title}
            </span>
          </div>
          {current.pill && (
            <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
              <span className="text-[var(--text)]">{current.pill}</span>
            </span>
          )}
        </div>

        <p className="text-[11px] text-[var(--subtext)] leading-relaxed m-0">
          {current.desc}
        </p>

        {/* Subtle neutral step bar (clickable to scrub) */}
        <div
          className="grid gap-1.5 pt-0.5"
          style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}
        >
          {steps.map((_, idx) => {
            const n = idx + 1;
            const isCurrent = n === clamped;
            const isDone = n < clamped;
            return (
              <button
                key={n}
                type="button"
                onClick={() => onSelectStep(n)}
                aria-label={`${t("step", "Step")} ${n}`}
                className={`h-1 rounded-full transition-all cursor-pointer ${
                  isCurrent
                    ? "bg-[color-mix(in_srgb,var(--text)_72%,transparent)]"
                    : isDone
                      ? "bg-[color-mix(in_srgb,var(--text)_34%,transparent)]"
                      : "bg-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                }`}
              />
            );
          })}
        </div>
      </div>

      {children}
    </div>
  );
}

function MiniDeviceFrame({
  icon,
  iconColorClass = "text-[var(--accent)]",
  title,
  statusLabel,
  children,
}: {
  icon: string;
  iconColorClass?: string;
  title: string;
  statusLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] overflow-hidden flex flex-col min-w-0">
      <div className="px-3 py-2 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2 bg-[color-mix(in_srgb,var(--text)_3%,transparent)]">
        <span className="text-[10.5px] font-bold text-[var(--text)] flex items-center gap-1.5 truncate">
          <span className={`material-symbols-outlined !text-[14px] ${iconColorClass}`}>
            {icon}
          </span>
          {title}
        </span>
        {statusLabel && (
          <span className="text-[10px] font-medium text-[var(--subtext)] opacity-80 shrink-0">
            {statusLabel}
          </span>
        )}
      </div>
      <div className="p-3.5 flex flex-col justify-between gap-2.5 flex-1 min-h-[156px]">
        {children}
      </div>
    </div>
  );
}

function ShellCommandCenterDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [health, setHealth] = useState<"stable" | "updates" | "warning" | "critical">("updates");

  const healthMeta = {
    stable: {
      label: t("demo_cc_state_stable", "System Stable"),
      color: "text-[var(--success)]",
      icon: t("icon_check_circle", "check_circle"),
      detail: t("demo_cc_detail_stable", "All equipped {mods} verified • 0 conflicts."),
    },
    updates: {
      label: t("demo_cc_state_updates", "Updates Available"),
      color: "text-[var(--accent)]",
      icon: t("icon_system_update_alt", "system_update_alt"),
      detail: t("demo_cc_detail_updates", "2 newer SHA-256 releases detected via Edge Pulse."),
    },
    warning: {
      label: t("demo_cc_state_warning", "Action Recommended"),
      color: "text-[var(--warning)]",
      icon: t("icon_warning", "warning"),
      detail: t("demo_cc_detail_warning", "1 Severity 3 overlap awaiting a Load Order winner."),
    },
    critical: {
      label: t("demo_cc_state_critical", "Critical Failure"),
      color: "text-[var(--danger)]",
      icon: t("icon_error", "error"),
      detail: t("demo_cc_detail_critical", "Missing mandatory dependency or patch mismatch."),
    },
  }[health];

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_cc_s1_title", "Inspect Command Center Health & Top Control Capsule"),
      desc: t(
        "demo_cc_s1_desc",
        "Switch between the 4 live health states or open Jump Gate (Ctrl+K) from the persistent top capsule."
      ),
      pill: healthMeta.label,
    },
    {
      title: t("demo_cc_s2_title", "Trigger Radar Sweep & Live Telemetry Toast"),
      desc: t(
        "demo_cc_s2_desc",
        "Running a quick operation surfaces a transient bottom-right telemetry toast linked to System Log History."
      ),
      pill: t("demo_cc_s2_pill", "Live Toast"),
    },
    {
      title: t("demo_cc_s3_title", "System Verified Green — Ready to Quick Launch"),
      desc: t(
        "demo_cc_s3_desc",
        "Command Center clears to System Stable and arms Quick Launch directly from the left navigation sidebar."
      ),
      pill: t("demo_cc_state_stable", "System Stable"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_space_dashboard", "space_dashboard")}
          title={t("demo_cc_left_title", "Top Capsule & Command Center")}
          statusLabel={t("demo_cc_shortcut", "Ctrl+K")}
        >
          <div className="grid grid-cols-2 gap-1.5">
            {(["stable", "updates", "warning", "critical"] as const).map((k) => {
              const active = health === k;
              const lbl =
                k === "stable"
                  ? t("demo_cc_short_stable", "Green Stable")
                  : k === "updates"
                    ? t("demo_cc_short_updates", "Blue Updates")
                    : k === "warning"
                      ? t("demo_cc_short_warning", "Amber Action")
                      : t("demo_cc_short_critical", "Red Critical");
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setHealth(k);
                    if (step === 3 && k !== "stable") setStep(1);
                  }}
                  className={`h-7 px-2 rounded-lg glass-surface border text-[10.5px] font-bold cursor-pointer transition-all truncate ${
                    active
                      ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--text)]"
                      : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)]"
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_radar", "radar") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_cc_btn_sweep", "Run Radar Sweep")
                : step === 2
                  ? t("demo_cc_btn_clear", "Confirm & Arm Quick Launch")
                  : t("demo_replay", "Replay")
            }
            onClick={() => {
              if (step === 1) {
                setStep(2);
              } else if (step === 2) {
                setHealth("stable");
                setStep(3);
              } else {
                setHealth("updates");
                setStep(1);
              }
            }}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_monitoring", "monitoring")}
          iconColorClass={healthMeta.color}
          title={t("demo_cc_right_title", "Live Telemetry & Toast")}
          statusLabel={step === 2 ? t("demo_cc_scanning", "Sweeping") : healthMeta.label}
        >
          <div className="flex flex-col gap-2 my-auto">
            <div className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] p-2.5 flex items-start gap-2">
              <span className={`material-symbols-outlined !text-[16px] shrink-0 mt-0.5 ${healthMeta.color}`}>
                {healthMeta.icon}
              </span>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-bold text-[var(--text)] truncate">
                  {healthMeta.label}
                </span>
                <span className="text-[10.5px] text-[var(--subtext)] leading-snug">
                  {healthMeta.detail}
                </span>
              </div>
            </div>

            {step >= 2 && (
              <div className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] px-2.5 py-2 flex items-center justify-between gap-2 text-[10.5px]">
                <span className="font-semibold text-[var(--text)] flex items-center gap-1.5 truncate">
                  <span className="material-symbols-outlined !text-[14px] text-[var(--success)]">
                    {t("icon_check_circle", "check_circle")}
                  </span>
                  {step === 2
                    ? t("demo_cc_toast_sweep", "Radar Sweep complete — 0 fatal clashes.")
                    : t("demo_cc_toast_launch", "Quick Launch armed in left sidebar.")}
                </span>
                <span className="font-mono text-[9.5px] text-[var(--subtext)] shrink-0">
                  {t("demo_cc_log_tag", "Log")}
                </span>
              </div>
            )}
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function CartographerSetupDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_cart_s1_title", "Cloud Auto-Detect & Binary Version Ripper"),
      desc: t(
        "demo_cart_s1_desc",
        "Cartographer locates your game binary and reads PE / Info.plist / Proton headers directly to extract the genuine engine version."
      ),
      pill: t("demo_cart_s1_pill", "PE / Plist / Proton"),
    },
    {
      title: t("demo_cart_s2_title", "Map Master {Vault} & Verify 0-Copy Symlink Airgap"),
      desc: t(
        "demo_cart_s2_desc",
        "Verifies Windows Developer Mode or POSIX hardlinks and initializes {Vault} subfolders without copying game files."
      ),
      pill: t("demo_cart_s2_pill", "0-Copy Ready"),
    },
    {
      title: t("demo_cart_s3_title", "Workspace Coordinates Locked & Mounted"),
      desc: t(
        "demo_cart_s3_desc",
        "All 3 coordinates (Game Bin, Active {Mods} Target, Isolated {Vault}) are bound with offline SQLite caching ready."
      ),
      pill: t("demo_cart_s3_pill", "v1.130.105 Rip"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_explore", "explore")}
          title={t("demo_cart_left_title", "Cartographer Coordinates")}
          statusLabel={step === 3 ? t("ready", "Ready") : t("demo_cart_scanning", "Setup")}
        >
          <div className="flex flex-col gap-1.5">
            {[
              {
                label: t("demo_cart_path_bin", "Game Executable (Bin)"),
                val: step >= 2 ? "v1.130.105" : t("demo_cart_pending", "Pending"),
                ok: step >= 2,
              },
              {
                label: t("demo_cart_path_mods", "Active {Mods} Target"),
                val: step >= 2 ? t("demo_cart_symlink_ok", "Symlink OK") : t("demo_cart_pending", "Pending"),
                ok: step >= 2,
              },
              {
                label: t("demo_cart_path_vault", "Master {Vault} Root"),
                val: step >= 3 ? t("demo_cart_airgap_ok", "Airgapped") : t("demo_cart_pending", "Pending"),
                ok: step >= 3,
              },
            ].map((row, idx) => (
              <div
                key={idx}
                className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-semibold text-[var(--text)] truncate">{row.label}</span>
                <span className={`text-[10px] font-mono shrink-0 ${row.ok ? "text-[var(--success)]" : "text-[var(--subtext)] opacity-70"}`}>
                  {row.val}
                </span>
              </div>
            ))}
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_my_location", "my_location") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_cart_btn_detect", "Run Cloud Auto-Detect & Rip Version")
                : step === 2
                  ? t("demo_cart_btn_verify", "Initialize Master {Vault} & Mount")
                  : t("demo_replay", "Replay")
            }
            onClick={() => setStep(step < 3 ? step + 1 : 1)}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_terminal", "terminal")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_cart_ripper_title", "Binary Version Ripper & Airgap")}
          statusLabel={step >= 2 ? "v1.130.105" : t("demo_standby", "Standby")}
        >
          {step === 1 ? (
            <div className="flex flex-col items-center justify-center text-center gap-1.5 my-auto">
              <span className="material-symbols-outlined !text-[22px] text-[var(--subtext)] opacity-70">
                {t("icon_search", "search")}
              </span>
              <span className="text-xs font-bold text-[var(--text)]">
                {t("demo_cart_wait_1", "Click Auto-Detect to scan game binary headers")}
              </span>
              <span className="text-[10.5px] text-[var(--subtext)]">
                {t("demo_cart_wait_sub", "Zero external scripts or antivirus false positives.")}
              </span>
            </div>
          ) : (
            <div className="flex flex-col justify-between gap-2 flex-1">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-2">
                  <span className="text-[10px] text-[var(--subtext)] block">
                    {t("demo_cart_ripped_ver", "Engine Version")}
                  </span>
                  <span className="text-xs font-mono font-bold text-[var(--success)]">
                    1.130.105
                  </span>
                </div>
                <div className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-2">
                  <span className="text-[10px] text-[var(--subtext)] block">
                    {t("demo_cart_mode", "Projection")}
                  </span>
                  <span className="text-xs font-bold text-[var(--text)]">
                    {t("demo_zero_bytes", "0 Bytes Copied")}
                  </span>
                </div>
              </div>
              <div className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-3 py-2 text-[11px] font-semibold text-[var(--text)] flex items-center gap-2">
                <span className="material-symbols-outlined !text-[15px] text-[var(--success)]">
                  {t("icon_check_circle", "check_circle")}
                </span>
                <span>
                  {step === 2
                    ? t("demo_cart_wait_2", "Binary header ripped — ready to initialize {Vault}.")
                    : t("demo_cart_mounted_toast", "Workspace mounted • Backups/ & Quarantine/ ready.")}
                </span>
              </div>
            </div>
          )}
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function VaultSymlinkDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [activeWeather, setActiveWeather] = useState<"a" | "b">("a");
  const [version, setVersion] = useState<"v1.3" | "v1.2">("v1.3");

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_vault_s1_title", "Zero-Copy Symlink Airgap & Two-Axis Badges"),
      desc: t(
        "demo_vault_s1_desc",
        "Files stay isolated in your {Vault} with [ {Nexus} | Edge | Local ] source badges while 0-byte symlinks project to the live game folder."
      ),
      pill: t("demo_zero_bytes", "0 Bytes Copied"),
    },
    {
      title: t("demo_vault_s2_title", "The Highlander Rule — Explicit Single-Slot Swap Alert"),
      desc: t(
        "demo_vault_s2_desc",
        "Equipping a rival {mod} in the same exclusive slot never silently deletes your current one—Sanctuary prompts a clean 1-click swap."
      ),
      pill: t("demo_vault_highlander_pill", "Highlander Guard"),
    },
    {
      title: t("demo_vault_s3_title", "Echo Archive Version Rollback (Backups/Mods/)"),
      desc: t(
        "demo_vault_s3_desc",
        "Every update is archived via zero-extra-byte OS hardlinks so you can roll back an entire suite from Version History in 1 click."
      ),
      pill: `${t("version", "Version")} ${version}`,
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_inventory_2", "inventory_2")}
          title={t("demo_vault_storage", "Isolated {Vault} & Dossier")}
          statusLabel={step === 2 ? t("demo_vault_swap_req", "Swap Alert") : t("demo_vault_airgapped", "Airgapped")}
        >
          {step === 1 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="flex flex-col gap-1.5">
                {[
                  { name: t("demo_vault_item_1", "Core Framework"), badge: t("term_nexus", "{Nexus}"), on: true },
                  { name: t("demo_vault_weather_a", "Atmospheric Weather A"), badge: t("demo_badge_edge", "Edge"), on: true },
                  { name: t("demo_vault_weather_b", "Stormfront Weather B"), badge: t("demo_badge_local", "Local"), on: false },
                ].map((it, idx) => (
                  <div
                    key={idx}
                    className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-[var(--text)] truncate">{it.name}</span>
                    <span className="text-[10px] font-mono text-[var(--subtext)] shrink-0">
                      {it.badge} • {it.on ? t("demo_linked", "Linked") : t("demo_unlinked", "Stored")}
                    </span>
                  </div>
                ))}
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_swap_horiz", "swap_horiz")}
                label={t("demo_vault_btn_equip_rival", "Try Equipping Stormfront Weather B")}
                onClick={() => setStep(2)}
                className="w-full"
              />
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] p-2.5 flex flex-col gap-1">
                <span className="text-[11px] font-bold text-[var(--warning)] flex items-center gap-1.5">
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_warning", "warning")}
                  </span>
                  {t("demo_vault_hl_title", "Highlander Slot Collision: weather_engine")}
                </span>
                <span className="text-[10.5px] text-[var(--subtext)] leading-snug">
                  {t(
                    "demo_vault_hl_desc",
                    "Atmospheric Weather A is already linked in this slot. Swap cleanly without deleting A from your {Vault}?"
                  )}
                </span>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_check_circle", "check_circle")}
                label={t("demo_vault_btn_swap", "Swap Cleanly (Keep A in {Vault})")}
                onClick={() => {
                  setActiveWeather("b");
                  setStep(3);
                }}
                className="w-full"
              />
            </div>
          )}

          {step === 3 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="flex flex-col gap-1.5">
                {(["v1.3", "v1.2"] as const).map((v) => {
                  const isCurrent = version === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVersion(v)}
                      className={`px-2.5 py-1.5 rounded-lg glass-surface border flex items-center justify-between gap-2 text-xs cursor-pointer transition-all ${
                        isCurrent
                          ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                      }`}
                    >
                      <span className="font-semibold text-[var(--text)]">
                        {t("demo_vault_weather_b", "Stormfront Weather B")} {v}
                      </span>
                      <span className={`text-[10px] font-mono ${isCurrent ? "text-[var(--success)]" : "text-[var(--subtext)]"}`}>
                        {isCurrent ? t("active", "Active") : t("demo_click_restore", "Roll Back")}
                      </span>
                    </button>
                  );
                })}
              </div>
              <ActionButton
                variant="glass"
                icon={version === "v1.3" ? t("icon_history", "history") : t("icon_restart_alt", "restart_alt")}
                label={
                  version === "v1.3"
                    ? t("demo_vault_btn_rollback", "Roll Back to v1.2 (Echo Archive)")
                    : t("demo_replay", "Replay")
                }
                onClick={() => {
                  if (version === "v1.3") {
                    setVersion("v1.2");
                  } else {
                    setActiveWeather("a");
                    setVersion("v1.3");
                    setStep(1);
                  }
                }}
                className="w-full"
              />
            </div>
          )}
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_sports_esports", "sports_esports")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_live_game_folder", "Live Game Folder (Symlinks)")}
          statusLabel={t("demo_zero_bytes", "0 Bytes Copied")}
        >
          <div className="flex flex-col gap-1.5 my-auto">
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[var(--text)] truncate">
                ↳ {t("demo_vault_item_1", "Core Framework")}
              </span>
              <span className="text-[10px] font-mono text-[var(--subtext)]">0 B</span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[var(--text)] truncate">
                ↳{" "}
                {activeWeather === "a"
                  ? t("demo_vault_weather_a", "Atmospheric Weather A")
                  : `${t("demo_vault_weather_b", "Stormfront Weather B")} ${version}`}
              </span>
              <span className="text-[10px] font-mono text-[var(--success)]">0 B</span>
            </div>
            <span className="text-[10.5px] text-[var(--subtext)] pt-1">
              {step === 1
                ? t("demo_vault_live_note_1", "Originals stay untouched in {Vault}; game only sees OS pointers.")
                : step === 2
                  ? t("demo_vault_live_note_2", "Waiting for your swap confirmation — live folder untouched.")
                  : t("demo_vault_live_note_3", "Echo Archive keeps prior hardlinked versions ready for 1-click rollback.")}
            </span>
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function BlueprintsFireDrillDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [targetPatch, setTargetPatch] = useState<"current" | "next">("next");

  const isCloned = step >= 2;
  const readyCount = isCloned ? 8 : targetPatch === "current" ? 12 : 8;
  const updateCount = targetPatch === "current" || isCloned ? 0 : 2;
  const blockingCount = targetPatch === "current" || isCloned ? 0 : 2;
  const totalCount = isCloned ? 8 : 12;

  const steps: FlowStepHeaderMeta[] = [
    {
      title:
        targetPatch === "current"
          ? t("demo_bp_s1_installed_title", "Verified Baseline on Installed Patch (v1.129)")
          : t("demo_bp_s1_next_title", "Simulate Upcoming Patch (v1.130) in Fire Drill"),
      desc:
        targetPatch === "current"
          ? t(
              "demo_bp_s1_installed_desc",
              "All 12 tracked {mods} in your active {Blueprint} are verified clear for v1.129."
            )
          : t(
              "demo_bp_s1_next_desc",
              "Fire Drill flags 2 pending & 2 broken {mods} on v1.130 before you touch your game."
            ),
      pill:
        targetPatch === "current"
          ? t("patch_sim_verdict_safe_short", "Safe to Update")
          : t("patch_sim_verdict_hold_short", "Hold Update"),
    },
    {
      title: t("demo_bp_s2_title", "Clone Ready {Blueprint} (+ Locked Save Carry-Over)"),
      desc: t(
        "demo_bp_s2_desc",
        "Spins off a clean playable copy with only verified {mods}, copies any locked save automatically, and leaves your original intact."
      ),
      pill: t("demo_bp_cloned_pill", "Original Preserved"),
    },
    {
      title: t("demo_bp_s3_title", "6-Digit Cloud Uplink (SNC7K4) & Beam to Rig"),
      desc: t(
        "demo_bp_s3_desc",
        "Share your loadout via a 6-character code or stage an E2EE queue from mobile for 1-click desktop approval."
      ),
      pill: "SNC7K4",
    },
  ];

  return (
    <InteractiveFlowStage
      steps={steps}
      activeStep={step}
      onSelectStep={(n) => {
        setStep(n);
        if (n === 1) setTargetPatch("next");
      }}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_map", "map")}
          title={t("demo_bp_left_title", "Patch Fire Drill & {Blueprints}")}
          statusLabel={isCloned ? t("demo_bp_cloned_short", "Cloned") : targetPatch === "next" ? "v1.130" : "v1.129"}
        >
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-1.5">
              {(["current", "next"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setTargetPatch(p);
                    setStep(1);
                  }}
                  className={`h-7 px-2 rounded-lg glass-surface border text-[10.5px] font-bold cursor-pointer transition-all ${
                    targetPatch === p && !isCloned
                      ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--text)]"
                      : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)]"
                  }`}
                >
                  {p === "current"
                    ? t("demo_patch_current", "v1.129 (Installed)")
                    : t("demo_patch_next", "v1.130 (New Patch)")}
                </button>
              ))}
            </div>

            <LiquidGlassReadinessBar
              readyCount={readyCount}
              updateCount={updateCount}
              blockingCount={blockingCount}
              totalCount={totalCount}
            />

            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              <span className="text-[var(--success)]">{`${readyCount} ${t("patch_sim_ready_label", "Ready")}`}</span>
              {updateCount > 0 && <span className="text-[var(--warning)]">{`${updateCount} ${t("demo_bp_pending", "Pending")}`}</span>}
              {blockingCount > 0 && <span className="text-[var(--danger)]">{`${blockingCount} ${t("demo_bp_broken", "Broken")}`}</span>}
              <span className="text-[var(--subtext)]">{`1 ${t("demo_bp_untracked", "Local Untracked")}`}</span>
            </div>
          </div>

          <ActionButton
            variant="glass"
            icon={
              step === 1
                ? t("icon_content_copy", "content_copy")
                : step === 2
                  ? t("icon_install_mobile", "install_mobile")
                  : t("icon_restart_alt", "restart_alt")
            }
            label={
              step === 1
                ? t("patch_sim_btn_clone_ready", "Clone Ready {Blueprint}")
                : step === 2
                  ? t("demo_bp_btn_beam", "Generate SNC7K4 / Beam to Rig")
                  : t("demo_replay", "Replay")
            }
            onClick={() => setStep(step < 3 ? step + 1 : 1)}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_layers", "layers")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_bp_right_title", "Active Profile & Rig Beam")}
          statusLabel={step === 3 ? "SNC7K4" : isCloned ? t("ready", "Ready") : t("demo_bp_baseline", "Baseline")}
        >
          {step === 1 && (
            <div className="flex flex-col gap-1.5 my-auto">
              <span className="text-xs font-bold text-[var(--text)]">
                {t("demo_bp_main_name", "Main Story {Blueprint}")}
              </span>
              <span className="text-[11px] text-[var(--subtext)] leading-snug">
                {targetPatch === "next"
                  ? t("demo_bp_hold_note", "2 {mods} would break on v1.130. Clone a clean Ready profile so you can play immediately.")
                  : t("demo_bp_safe_note", "All tracked {mods} match v1.129. Switch to v1.130 to rehearse an upcoming patch.")}
              </span>
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col gap-1.5 my-auto">
              <span className="text-xs font-bold text-[var(--success)]">
                {t("demo_bp_cloned_name", "Main Story (Patch-Ready Clone)")}
              </span>
              <span className="text-[11px] text-[var(--subtext)]">
                {t("demo_bp_save_copy_note", "8 verified {mods} linked • Locked Save Slot 02 copied cleanly.")}
              </span>
            </div>
          )}

          {step === 3 && (
            <div className="flex flex-col items-center justify-center text-center gap-1.5 my-auto">
              <span className="font-mono text-lg font-black tracking-[0.22em] text-[var(--text)]">
                SNC7K4
              </span>
              <span className="text-[11px] font-semibold text-[var(--success)]">
                {t("demo_bp_beam_ready", "E2EE Rig Beam Staged — 1-Click Approve on PC / Deck")}
              </span>
            </div>
          )}
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function ConflictRadarDemo() {
  const { t } = useLexicon();
  const [winner, setWinner] = useState<"a" | "b" | null>(null);
  const modA = t("demo_radar_mod_a", "UI Overhaul");
  const modB = t("demo_radar_mod_b", "Classic HUD");

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_radar_s1_title", "Deterministic Collision Detected"),
      desc: t(
        "demo_radar_s1_desc",
        "Click either {mod} card below (Card-Select Resolver) to choose which override wins in your active {Blueprint}."
      ),
      pill: t("demo_radar_s1_pill", "Severity 3 Overlap"),
    },
    {
      title: t("demo_radar_s2_title", "Priority Tier & Must-Load-After Rule Compiled"),
      desc: t(
        "demo_radar_s2_desc",
        "Winner is promoted to Late Load Tier 1 with a deterministic Must Load After rule and 0 circular loops."
      ),
      pill: t("lo_badge_wins_override", "Wins Override"),
    },
  ];

  return (
    <InteractiveFlowStage
      steps={steps}
      activeStep={winner ? 2 : 1}
      onSelectStep={(n) => {
        if (n === 1) setWinner(null);
        else if (!winner) setWinner("a");
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(["a", "b"] as const).map((side) => {
          const name = side === "a" ? modA : modB;
          const isWinner = winner === side;
          const isLoser = winner !== null && winner !== side;
          return (
            <button
              key={side}
              type="button"
              onClick={() => setWinner(side)}
              className={`rounded-xl glass-surface p-3.5 border text-left flex flex-col gap-1.5 transition-all cursor-pointer ${
                isWinner
                  ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                  : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text)]">{name}</span>
                <span className={VAULT_CHIP_CLASS}>
                  <span
                    className={`material-symbols-outlined !text-[12px] ${
                      isWinner
                        ? "text-[var(--success)]"
                        : isLoser
                          ? "text-[var(--subtext)]"
                          : "text-[var(--warning)]"
                    }`}
                  >
                    {isWinner
                      ? t("icon_workspace_premium", "workspace_premium")
                      : isLoser
                        ? t("icon_schedule", "schedule")
                        : t("icon_warning", "warning")}
                  </span>
                  <span className="text-[var(--text)]">
                    {isWinner
                      ? t("lo_badge_wins_override", "Wins Override")
                      : isLoser
                        ? t("demo_loads_first", "Loads First")
                        : t("demo_pick_winner", "Set Winner")}
                  </span>
                </span>
              </div>
              <span className="text-[11px] text-[var(--subtext)]">
                {isWinner
                  ? t("demo_tier1_promoted", "Promoted to Priority Tier 1 (loads last & wins)")
                  : t("demo_shared_record", "Modifies shared layout resource")}
              </span>
            </button>
          );
        })}
      </div>
      {winner && (
        <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[11px] text-[var(--text)]">
          <span>
            {`${t("demo_compiled_order", "Compiled Load Order")}: #01 ${
              winner === "a" ? modB : modA
            } → #02 ${winner === "a" ? modA : modB}`}
          </span>
          <ActionButton
            variant="glass"
            icon={t("icon_restart_alt", "restart_alt")}
            label={t("reset", "Reset")}
            onClick={() => setWinner(null)}
          />
        </div>
      )}
    </InteractiveFlowStage>
  );
}

function NexusInterceptDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_nx_s1_title", "Two-Track {Nexus} Queue (Direct CDN + Creator Page)"),
      desc: t(
        "demo_nx_s1_desc",
        "Verified-{Mason} Direct CDN releases auto-stream with SHA-256 + mirrors[], while unlinked entries route to creator landing pages."
      ),
      pill: t("demo_nx_s1_pill", "2-Stage Queue"),
    },
    {
      title: t("demo_nx_s2_title", "Guided Browser Stepper (1 of 1) & Bytecode Hound v4"),
      desc: t(
        "demo_nx_s2_desc",
        "Direct CDN finishes automatically; click Capture Download on the external page so Bytecode Hound screens both archives."
      ),
      pill: t("demo_nx_s2_pill", "1 of 1 Captured"),
    },
    {
      title: t("demo_nx_s3_title", "Final Keep / Disregard Summary — Cleanly Vaulted"),
      desc: t(
        "demo_nx_s3_desc",
        "Review SHA-256 verdicts and mount verified archives straight into your isolated {Vault} with 0% platform tax."
      ),
      pill: t("demo_nx_s3_pill", "2/2 Verified"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_hub", "hub")}
          title={t("demo_nx_left_title", "Download Intercept Queue")}
          statusLabel={step === 3 ? t("demo_nx_verified", "Verified") : t("demo_nx_batch", "2 Items")}
        >
          <div className="flex flex-col gap-1.5">
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text)] truncate">
                {t("demo_nx_sample_mod", "UI Overhaul v2.4")}
              </span>
              <span className={`text-[10px] font-mono shrink-0 ${step >= 2 ? "text-[var(--success)]" : "text-[var(--accent)]"}`}>
                {step >= 2 ? t("demo_nx_auto_done", "Auto-CDN OK") : t("demo_nx_direct_cdn", "Direct CDN")}
              </span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text)] truncate">
                {t("demo_nx_sample_ext", "Lighting Tweaks v1.8")}
              </span>
              <span className={`text-[10px] font-mono shrink-0 ${step >= 3 ? "text-[var(--success)]" : "text-[var(--subtext)]"}`}>
                {step === 1
                  ? t("demo_nx_ext_page", "Creator Page")
                  : step === 2
                    ? t("demo_nx_stepper", "Stepper 1 of 1")
                    : t("demo_nx_captured", "Captured")}
              </span>
            </div>
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_download", "download") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_nx_btn_1", "Start Two-Stage Queue")
                : step === 2
                  ? t("demo_nx_btn_2", "Capture External & Scan")
                  : t("demo_replay", "Replay")
            }
            onClick={() => setStep(step < 3 ? step + 1 : 1)}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_shield", "shield")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_nx_right_title", "Bytecode Hound & Final Review")}
          statusLabel={step === 3 ? t("demo_nx_keep_lbl", "Keep & Mount") : t("demo_nx_pipeline", "Pipeline")}
        >
          <div className="flex flex-col gap-1.5 my-auto">
            {[
              { label: t("demo_nx_chk_1", "Auto-Download Review (Direct CDN)"), done: step >= 2 },
              { label: t("demo_nx_chk_2", "Guided Browser Stepper + Bytecode Hound"), done: step >= 3 },
              { label: t("demo_nx_chk_3", "Final Keep / Disregard Summary -> {Vault}"), done: step >= 3 },
            ].map((chk, idx) => (
              <div
                key={idx}
                className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-semibold text-[var(--text)] truncate">{chk.label}</span>
                <span
                  className={`material-symbols-outlined !text-[14px] ${
                    chk.done ? "text-[var(--success)]" : "text-[var(--subtext)] opacity-45"
                  }`}
                >
                  {chk.done ? t("icon_check_circle", "check_circle") : t("icon_radio_button_unchecked", "radio_button_unchecked")}
                </span>
              </div>
            ))}
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function EdgeDirectPushDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [provider, setProvider] = useState<"github" | "r2" | "webdav">("github");

  const providerLabel =
    provider === "github"
      ? "GitHub / Codeberg"
      : provider === "r2"
        ? "Cloudflare R2 / S3"
        : "Personal WebDAV";

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_edge_s1_title", "Lineage Hash Rollover & FIDO2 Ed25519 Manifest"),
      desc: t(
        "demo_edge_s1_desc",
        "Exporting v1.1 rolls your v1.0 SHA-256 into previous_hashes[] inside .sanctuary.manifest.json automatically."
      ),
      pill: "previous_hashes[]",
    },
    {
      title: t("demo_edge_s2_title", "1-Click Edge Direct Push ($0 Server Hosting)"),
      desc: t(
        "demo_edge_s2_desc",
        "Push directly from your PC to your chosen static host—your Personal Access Token never leaves your machine."
      ),
      pill: providerLabel,
    },
    {
      title: t("demo_edge_s3_title", "{Citizen} Edge Pulse (ETag / 304) & In-Place Upgrade"),
      desc: t(
        "demo_edge_s3_desc",
        "Sanctuary's Rust poller detects the updated ETag, matches v1.0 via previous_hashes[], and swaps the file in-place."
      ),
      pill: t("demo_edge_s3_pill", "ETag Match"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_cloud_upload", "cloud_upload")}
          title={t("demo_edge_left_title", "{Mason} Edge Direct Push")}
          statusLabel={step >= 2 ? t("demo_edge_pushed", "Published") : "v1.0 → v1.1"}
        >
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-3 gap-1">
              {(["github", "r2", "webdav"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProvider(p)}
                  className={`h-7 px-1.5 rounded-lg glass-surface border text-[10px] font-bold cursor-pointer truncate ${
                    provider === p
                      ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--text)]"
                      : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)]"
                  }`}
                >
                  {p === "github" ? "GitHub" : p === "r2" ? "R2 / S3" : "WebDAV"}
                </button>
              ))}
            </div>
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] font-mono text-[10px] text-[var(--subtext)] flex flex-col gap-0.5">
              <span className="text-[var(--text)] font-bold">.sanctuary.manifest.json</span>
              <span>{`current: sha256:9f4a… (v1.1)`}</span>
              <span>{`previous_hashes: ["sha256:3c1e…"]`}</span>
            </div>
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_rocket_launch", "rocket_launch") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_edge_btn_push", "Push Manifest to Static Host")
                : step === 2
                  ? t("demo_edge_btn_poll", "Run {Citizen} Edge Pulse Poll")
                  : t("demo_replay", "Replay")
            }
            onClick={() => setStep(step < 3 ? step + 1 : 1)}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_sync", "sync")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_edge_right_title", "{Citizen} Rust Edge Pulse")}
          statusLabel={step === 3 ? t("demo_edge_updated", "In-Place") : "ETag / 304"}
        >
          <div className="flex flex-col gap-1.5 my-auto">
            <span className="text-xs font-bold text-[var(--text)]">
              {step === 1
                ? t("demo_edge_r1", "Listening on cached ETag (0 KB transferred)")
                : step === 2
                  ? t("demo_edge_r2", "New ETag live on host — ready for next poll")
                  : t("demo_edge_r3", "Update Available! Matched v1.0 via previous_hashes[]")}
            </span>
            <span className="text-[11px] text-[var(--subtext)] leading-snug">
              {step === 3
                ? t("demo_edge_r3_sub", "Dropping v1.1 replaces v1.0 in-place with zero duplicate files left in your {Vault}.")
                : t("demo_edge_r1_sub", "Local API tokens stay strictly on the {Mason}'s PC and never touch Sanctuary servers.")}
            </span>
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function HomesteadSandboxDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_lab_s1_title", "100% Nuke Symlink Injection & Save Airgap"),
      desc: t(
        "demo_lab_s1_desc",
        "Homestead strips your active loadout and shelters real saves, mounting only the test subject + a dedicated Lab Test Save."
      ),
      pill: t("demo_lab_s1_pill", "Saves Sheltered"),
    },
    {
      title: t("demo_lab_s2_title", "Run Isolated Playtest & Crash Autopsy Monitor"),
      desc: t(
        "demo_lab_s2_desc",
        "Purges stale logs before launch and watches exception traces in real time against Spoke diagnostic rules."
      ),
      pill: t("demo_lab_s2_pill", "Autopsy Live"),
    },
    {
      title: t("demo_lab_s3_title", "Zero-PII Ephemeral Ed25519 Proof & Save Rewind"),
      desc: t(
        "demo_lab_s3_desc",
        "Signs an opt-in redacted attestation (zero save/character names) and restores your primary saves byte-for-byte."
      ),
      pill: t("demo_lab_s3_pill", "Rewound Clean"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_science", "science")}
          title={t("term_lab", "{Lab}")}
          statusLabel={step === 2 ? t("demo_lab_running", "Testing") : t("demo_lab_ready", "Sandbox")}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-[var(--text)]">
              {step === 1
                ? t("demo_lab_state_1", "Primary Saves: Live (Click to Airgap)")
                : step === 2
                  ? t("demo_lab_state_2", "1v1 Isolation: Suspect Script Pack Active")
                  : t("demo_lab_state_4", "Sandbox Torn Down • Primary Saves Restored")}
            </span>
            <span className="text-[11px] text-[var(--subtext)]">
              {step === 2
                ? t("demo_lab_autopsy_line", "Crash Autopsy: 0 fatal exceptions • save_checkpoint_verified.")
                : t("demo_lab_safe_note", "Your primary campaign saves are never touched during testing.")}
            </span>
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_play_arrow", "play_arrow") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_lab_btn_1", "Airgap Saves & Launch 1v1")
                : step === 2
                  ? t("demo_lab_btn_3", "Sign Proof & Rewind Saves")
                  : t("demo_replay", "Replay")
            }
            onClick={() => setStep(step < 3 ? step + 1 : 1)}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_shield", "shield")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_lab_saves_title", "Primary Save Airgap")}
          statusLabel={step === 2 ? t("demo_lab_sheltered", "Sheltered") : t("active", "Active")}
        >
          <div className="flex flex-col items-center justify-center text-center gap-1.5 my-auto">
            <span
              className={`material-symbols-outlined !text-[24px] ${
                step === 2 ? "text-[var(--warning)]" : "text-[var(--success)]"
              }`}
            >
              {step === 2 ? t("icon_lock", "lock") : t("icon_verified_user", "verified_user")}
            </span>
            <span className="text-xs font-bold text-[var(--text)]">
              {step === 2
                ? t("demo_lab_airgap_locked", "Real Saves Sealed Offline")
                : t("demo_lab_airgap_live", "Real Saves Verified Intact")}
            </span>
            <span className="text-[11px] text-[var(--subtext)]">
              {step === 3
                ? t("demo_lab_restored_sub", "Ephemeral Ed25519 proof signed • Zero contamination.")
                : t("demo_lab_auto_recover", "Auto-recovers cleanly even after a crash.")}
            </span>
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function WorkbenchCapsuleDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [maxAgents, setMaxAgents] = useState<20 | 35>(20);
  const [activeBuild, setActiveBuild] = useState<"v1.130" | "v1.129">("v1.130");

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_cap_s1_title", "Live-Wire Visual Config & Side-by-Side Diff"),
      desc: t(
        "demo_cap_s1_desc",
        "Adjust a config setting visually in Workbench and watch the live-wire Raw Code Diff update before saving."
      ),
      pill: t("demo_cap_s1_pill", "Live-Wire Diff"),
    },
    {
      title: t("demo_cap_s2_title", "Zero-Copy Time Capsule Pointer Index (~9s Delta Math)"),
      desc: t(
        "demo_cap_s2_desc",
        "Indexes World State saves and Engine Core binaries already on your PC via native OS hardlink pointers (0 duplicated GB)."
      ),
      pill: t("demo_cap_s3_pill", "0-Copy Pointers"),
    },
    {
      title: t("demo_cap_s3_title", "Instant Version Pointer Swap (Zero Redownload)"),
      desc: t(
        "demo_cap_s3_desc",
        "Swap active game pointers back to Pre-Patch v1.129 in seconds without redownloading gigabytes from your launcher."
      ),
      pill: `${t("active", "Active")}: ${activeBuild}`,
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_construction", "construction")}
          title={t("demo_wb_left_title", "Live-Wire Workbench")}
          statusLabel={maxAgents === 35 ? t("demo_wb_modified", "1 Change") : t("demo_wb_synced", "Synced")}
        >
          <div className="flex flex-col gap-2">
            <div className="px-2.5 py-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text)]">
                {t("demo_wb_setting", "max_active_agents")}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMaxAgents((v) => (v === 20 ? 35 : 20));
                  setStep(1);
                }}
                className="px-2 py-0.5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_18%,transparent)] font-mono text-[11px] font-bold text-[var(--text)] cursor-pointer"
              >
                {maxAgents}
              </button>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] font-mono text-[10px] flex flex-col gap-0.5">
              <span className="text-[var(--subtext)]">{`- "max_active_agents": 20`}</span>
              <span className={maxAgents === 35 ? "text-[var(--success)] font-bold" : "text-[var(--subtext)]"}>
                {`+ "max_active_agents": ${maxAgents}`}
              </span>
            </div>
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_history", "history") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_wb_btn_index", "Seal & Index Time Capsule (~9s)")
                : step === 2
                  ? t("demo_wb_btn_swap", "Swap Pointer to v1.129")
                  : t("demo_replay", "Replay")
            }
            onClick={() => {
              if (step === 1) {
                setMaxAgents(35);
                setStep(2);
              } else if (step === 2) {
                setActiveBuild("v1.129");
                setStep(3);
              } else {
                setMaxAgents(20);
                setActiveBuild("v1.130");
                setStep(1);
              }
            }}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_history", "history")}
          iconColorClass="text-[var(--success)]"
          title={t("term_backups", "{Backups}")}
          statusLabel={t("demo_zero_bytes", "0 Bytes Copied")}
        >
          <div className="flex flex-col gap-1.5 my-auto">
            {(["v1.130", "v1.129"] as const).map((b) => {
              const isCurrent = activeBuild === b;
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setActiveBuild(b);
                    setStep(3);
                  }}
                  className={`px-2.5 py-2 rounded-lg glass-surface border flex items-center justify-between gap-2 text-xs cursor-pointer transition-all ${
                    isCurrent
                      ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                      : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                  }`}
                >
                  <span className="font-semibold text-[var(--text)]">
                    {`${t("demo_wb_engine_core", "Engine Core")} ${b}`}
                  </span>
                  <span className={`text-[10px] font-mono ${isCurrent ? "text-[var(--success)]" : "text-[var(--subtext)]"}`}>
                    {isCurrent ? t("active", "Active") : t("demo_wb_swap_lbl", "Swap Pointer")}
                  </span>
                </button>
              );
            })}
            <span className="text-[10.5px] text-[var(--subtext)] pt-0.5">
              {t("demo_wb_pointer_note", "World State saves & Engine Core hardlink pointers stay independent.")}
            </span>
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function SchemaCodeSwitchDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [strategy, setStrategy] = useState<"tiers" | "manifest">("tiers");
  const [vocabMode, setVocabMode] = useState<"standard" | "sanctuary">("sanctuary");

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_sf_s1_title", "Schema Forge — 27 Declarative Engine Presets"),
      desc: t(
        "demo_sf_s1_desc",
        "Paths, install_routes, launch_args_dlc_mask_template, and load-order compilers load 100% from the active schema."
      ),
      pill: t("demo_sf_s1_pill", "27 Engine Presets"),
    },
    {
      title: t("demo_sf_s2_title", "Code-Switch — 21 Dynamic {Glossary} Tokens"),
      desc: t(
        "demo_sf_s2_desc",
        "Editing core nouns hot-swaps 10,400+ OS strings with automatic Title/lower/UPPER casing and a/an grammar."
      ),
      pill: vocabMode === "sanctuary" ? t("lang_sanctuary", "Sanctuary") : t("lang_standard", "Standard English"),
    },
    {
      title: t("demo_sf_s3_title", "Guided Icon Override Builder (Live Glyph Swap)"),
      desc: t(
        "demo_sf_s3_desc",
        "Remap any OS Material Symbol visually with side-by-side Default → New glyph previews without rebuilding the app."
      ),
      pill: t("demo_sf_icon_pill", "0 Code Edits"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_schema", "schema")}
          title={t("demo_sf_schema_forge", "Schema Forge & Compiler")}
          statusLabel={strategy === "tiers" ? t("demo_sf_tiers", "Folder Tiers") : t("demo_sf_manifest", "Manifest List")}
        >
          <div className="grid grid-cols-2 gap-1.5">
            {(["tiers", "manifest"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStrategy(s);
                  setStep(1);
                }}
                className={`h-7 px-2 rounded-lg glass-surface border text-[10.5px] font-bold cursor-pointer ${
                  strategy === s
                    ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--text)]"
                    : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)]"
                }`}
              >
                {s === "tiers" ? t("demo_sf_tiers", "Folder Tiers") : t("demo_sf_manifest", "Manifest List")}
              </button>
            ))}
          </div>
          <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] font-mono text-[10px] text-[var(--subtext)] flex flex-col gap-0.5">
            <span>{`strategy: "${strategy === "tiers" ? "priority_folders" : "sequential_manifest"}"`}</span>
            <span>{`dlc_mask: launch_args_dlc_mask_template`}</span>
          </div>
          <ActionButton
            variant="glass"
            icon={step < 3 ? t("icon_arrow_forward", "arrow_forward") : t("icon_restart_alt", "restart_alt")}
            label={
              step === 1
                ? t("demo_sf_btn_vocab", "Test Code-Switch Tokens")
                : step === 2
                  ? t("demo_sf_btn_icon", "Preview Icon Override")
                  : t("demo_replay", "Replay")
            }
            onClick={() => {
              if (step === 1) {
                setVocabMode((v) => (v === "sanctuary" ? "standard" : "sanctuary"));
                setStep(2);
              } else if (step === 2) {
                setStep(3);
              } else {
                setStep(1);
              }
            }}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_translate", "translate")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_sf_left_title", "Code-Switch & Icon Preview")}
          statusLabel={vocabMode === "sanctuary" ? t("lang_sanctuary", "Sanctuary") : t("lang_standard", "Standard")}
        >
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            {[
              { k: "{Mod}", s: "Mod", d: "Artifact" },
              { k: "{Vault}", s: "Library", d: "Vault" },
              { k: "{Blueprint}", s: "Play Set", d: "Blueprint" },
              { k: "{Backups}", s: "Backups", d: "Time Capsule" },
            ].map((pair) => (
              <div
                key={pair.k}
                className="px-2 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-1"
              >
                <span className="font-mono text-[9.5px] text-[var(--subtext)]">{pair.k}</span>
                <span className="font-bold text-[var(--text)]">
                  {vocabMode === "standard" ? pair.s : pair.d}
                </span>
              </div>
            ))}
          </div>
          <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 text-[10.5px]">
            <span className="text-[var(--subtext)]">{t("demo_sf_icon_swap", "Icon Override")}</span>
            <span className="flex items-center gap-1.5 text-[var(--text)] font-semibold">
              <span className="material-symbols-outlined !text-[15px] text-[var(--subtext)]">
                {t("icon_inventory_2", "inventory_2")}
              </span>
              <span>→</span>
              <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                {step === 3 ? t("icon_deployed_code", "deployed_code") : t("icon_inventory_2", "inventory_2")}
              </span>
            </span>
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function SupportSovereignCovenantsDemo() {
  const { t } = useLexicon();
  const [step, setStep] = useState(1);
  const [devDays, setDevDays] = useState(0);
  const [severed, setSevered] = useState(false);

  const steps: FlowStepHeaderMeta[] = [
    {
      title: t("demo_sup_s1_title", "Supporter Bridge ($5 = +30 Days) & Blind Vouchers"),
      desc: t(
        "demo_sup_s1_desc",
        "Single-use burn-on-redeem Blind Donation Vouchers (bdv1_*) stack +30 days of Dev Builds with UTC-day privacy and 0% Partner cut."
      ),
      pill: devDays > 0 ? `+${devDays} ${t("demo_sup_days", "Days")}` : "$5 = +30d",
    },
    {
      title: t("demo_sup_s2_title", "Sovereign Covenants & Pairwise Blinded UUIDv8"),
      desc: t(
        "demo_sup_s2_desc",
        "Partner Spokes verify schema.sql readiness, review both legal covenants, and retain 100% database & donation ownership."
      ),
      pill: t("demo_sup_s2_pill", "0% Sanctuary Cut"),
    },
    {
      title: t("demo_sup_s3_title", "Unilateral 'Cut The Cord' Severance"),
      desc: t(
        "demo_sup_s3_desc",
        "Wayfinders can revoke all Hub gateway tokens & purge Hub credentials anytime while keeping their community database 100% intact."
      ),
      pill: severed ? t("demo_sup_standalone", "Standalone Active") : t("demo_sup_reversible_note", "100% Owned"),
    },
  ];

  return (
    <InteractiveFlowStage steps={steps} activeStep={step} onSelectStep={setStep}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <MiniDeviceFrame
          icon={t("icon_handshake", "handshake")}
          title={t("demo_sup_left_title", "Supporter Bridge & Covenants")}
          statusLabel={severed ? t("demo_sup_standalone", "Standalone") : t("demo_sup_federated", "Federated")}
        >
          <div className="flex flex-col gap-1.5">
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text)] truncate">
                {t("demo_sup_voucher_row", "Blind Voucher (bdv1_*)")}
              </span>
              <span className={`text-[10px] font-mono ${devDays > 0 ? "text-[var(--success)]" : "text-[var(--subtext)]"}`}>
                {devDays > 0 ? `+${devDays}d Dev` : t("demo_sup_ready_redeem", "Ready")}
              </span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text)] truncate">
                {t("demo_sup_covenants_row", "Partners & Compliance Covenants")}
              </span>
              <span className={`text-[10px] font-mono ${step >= 2 ? "text-[var(--success)]" : "text-[var(--subtext)]"}`}>
                {step >= 2 ? t("demo_sup_verified", "Verified") : t("demo_cart_pending", "Pending")}
              </span>
            </div>
          </div>
          <ActionButton
            variant="glass"
            icon={
              step === 1
                ? t("icon_volunteer_activism", "volunteer_activism")
                : step === 2
                  ? t("icon_link_off", "link_off")
                  : t("icon_restart_alt", "restart_alt")
            }
            label={
              step === 1
                ? t("demo_sup_btn_redeem", "Redeem $5 Blind Voucher (+30d)")
                : step === 2
                  ? t("demo_sup_btn_sever", "Simulate Cut The Cord")
                  : t("demo_replay", "Replay")
            }
            onClick={() => {
              if (step === 1) {
                setDevDays(30);
                setStep(2);
              } else if (step === 2) {
                setSevered(true);
                setStep(3);
              } else {
                setDevDays(0);
                setSevered(false);
                setStep(1);
              }
            }}
            className="w-full"
          />
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_database", "database")}
          iconColorClass={severed ? "text-[var(--warning)]" : "text-[var(--success)]"}
          title={t("demo_sup_right_title", "Community Spoke Database")}
          statusLabel={severed ? t("demo_sup_hub_revoked", "Hub Revoked") : t("demo_sup_100_owned", "100% Owned")}
        >
          <div className="flex flex-col gap-1.5 my-auto">
            <span className="text-xs font-bold text-[var(--text)]">
              {severed
                ? t("demo_sup_severed_title", "Hub Gateway Tokens Revoked — Spoke Still Online")
                : step === 2
                  ? t("demo_sup_ready_title", "Pairwise Blinded UUIDv8 & 0%-Cut Donations Active")
                  : t("demo_sup_base_title", "Sovereign Postgres Spoke (schema.sql)")}
            </span>
            <span className="text-[11px] text-[var(--subtext)] leading-snug">
              {severed
                ? t("demo_sup_severed_desc", "All Hub Vault credentials purged; your community's tables, {mods}, and {Citizens} remain 100% under your control.")
                : t("demo_sup_base_desc", "Zero vendor lock-in: bind your own Stripe/Ko-fi link with 0% Sanctuary cut and exit cleanly anytime.")}
            </span>
          </div>
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

function MiniQrGraphic() {
  const cells = [
    1, 1, 1, 0, 1, 0, 1, 1, 1,
    1, 0, 1, 0, 0, 1, 1, 0, 1,
    1, 1, 1, 0, 1, 0, 1, 1, 1,
    0, 0, 0, 1, 0, 1, 0, 0, 0,
    1, 0, 1, 1, 1, 0, 1, 0, 1,
    0, 1, 0, 0, 1, 1, 0, 1, 0,
    1, 1, 1, 0, 1, 0, 1, 0, 1,
    1, 0, 1, 0, 0, 1, 0, 1, 0,
    1, 1, 1, 0, 1, 1, 1, 0, 1,
  ];
  return (
    <div className="w-14 h-14 rounded-lg p-1.5 bg-[color-mix(in_srgb,var(--text)_92%,white)] grid grid-cols-9 gap-[1px] shrink-0">
      {cells.map((on, i) => (
        <span
          key={i}
          className={on ? "bg-[#081224] rounded-[0.5px]" : "bg-transparent"}
        />
      ))}
    </div>
  );
}

function PasskeyHandshakeDemo() {
  const { t } = useLexicon();
  const [flow, setFlow] = useState<"paired_push" | "new_rig">("paired_push");
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [selectedMatchNum, setSelectedMatchNum] = useState<string | null>(null);
  const [wrongGuess, setWrongGuess] = useState<string | null>(null);

  const switchFlow = (next: "paired_push" | "new_rig") => {
    setFlow(next);
    setStep(1);
    setSelectedMatchNum(null);
    setWrongGuess(null);
  };

  const stepMeta: FlowStepHeaderMeta[] =
    flow === "paired_push"
      ? [
          {
            title: t("demo_hs_f1_s1_title", "Initiate Handshake from Per-Session Gate"),
            desc: t(
              "demo_hs_f1_s1_desc",
              "Click Show Code on Desktop while your Mobile PWA is completely closed."
            ),
            pill: t("demo_hs_f1_s1_pill", "1 Click • 0 Typing"),
          },
          {
            title: t("demo_hs_f1_s2_title", "Encrypted Code 783-797 Fires Direct Push"),
            desc: t(
              "demo_hs_f1_s2_desc",
              "Desktop shows 783-797 and dispatches an encrypted Web Push to your phone."
            ),
            pill: t("demo_hs_f1_s2_pill", "Instant Web Push"),
          },
          {
            title: t("demo_hs_f1_s3_title", "Tap Push to Open Pre-Filled Approval Drawer"),
            desc: t(
              "demo_hs_f1_s3_desc",
              "Mobile PWA opens with 783-797 already pre-filled — zero digits to type."
            ),
            pill: t("demo_hs_f1_s3_pill", "Pre-Filled Code"),
          },
          {
            title: t("demo_hs_f1_s4_title", "Native OS FIDO2 Biometric Verification"),
            desc: t(
              "demo_hs_f1_s4_desc",
              "Tap fingerprint/face once on hardware WebAuthn while Desktop awaits signature."
            ),
            pill: t("demo_hs_f1_s4_pill", "1 Fingerprint Tap"),
          },
          {
            title: t("demo_hs_f1_s5_title", "Both Drawers Auto-Close & Desktop Unlocks"),
            desc: t(
              "demo_hs_f1_s5_desc",
              "Desktop unlocks Command Center immediately with live FIDO2 confirmation."
            ),
            pill: t("demo_hs_f1_s5_pill", "~10s Total"),
          },
        ]
      : [
          {
            title: t("demo_hs_f2_s1_title", "Display QR & 6-Digit Code on Signed-Out Rig"),
            desc: t(
              "demo_hs_f2_s1_desc",
              "Unauthenticated PC or Steam Deck displays QR + 536-543; open Companion Handshake on phone."
            ),
            pill: t("demo_hs_f2_s1_pill", "0 Keys on PC"),
          },
          {
            title: t("demo_hs_f2_s2_title", "Scan QR or Enter 536-543 on Phone"),
            desc: t(
              "demo_hs_f2_s2_desc",
              "Entering the 6th digit (or scanning the QR) auto-resolves the waiting rig."
            ),
            pill: t("demo_hs_f2_s2_pill", "Auto-Lookup"),
          },
          {
            title: t("demo_hs_f2_s3_title", "Real-Time 2-Digit Anti-Phishing Match ('90')"),
            desc: t(
              "demo_hs_f2_s3_desc",
              "Desktop flips live to '90'; tap the matching number on your phone to confirm proximity."
            ),
            pill: t("demo_hs_f2_s3_pill", "Anti-Phishing Match"),
          },
          {
            title: t("demo_hs_f2_s4_title", "Native OS FIDO2 Hardware Passkey Attestation"),
            desc: t(
              "demo_hs_f2_s4_desc",
              "Approve with hardware biometric — zero emails or passwords ever typed on PC."
            ),
            pill: t("demo_hs_f2_s4_pill", "Hardware WebAuthn"),
          },
          {
            title: t("demo_hs_f2_s5_title", "Desktop Signs Straight In & Hydrates Roles"),
            desc: t(
              "demo_hs_f2_s5_desc",
              "Session seals over AES-256-GCM and Desktop mounts your workspaces automatically."
            ),
            pill: t("demo_hs_f2_s5_pill", "~15s Total"),
          },
        ];

  return (
    <InteractiveFlowStage
      steps={stepMeta}
      activeStep={step}
      onSelectStep={(n) => {
        setStep(n as 1 | 2 | 3 | 4 | 5);
        setWrongGuess(null);
        if (n < 3) setSelectedMatchNum(null);
      }}
      topControls={
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => switchFlow("paired_push")}
            className={`px-3 py-2 rounded-xl glass-surface border text-left flex items-center gap-2 transition-all cursor-pointer ${
              flow === "paired_push"
                ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-75 hover:opacity-100"
            }`}
          >
            <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
              {t("icon_notifications_active", "notifications_active")}
            </span>
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-bold text-[var(--text)] truncate">
                {t("demo_hs_flow1_label", "Paired Push Unlock")}
              </span>
              <span className="text-[10px] text-[var(--subtext)] truncate">
                {t("demo_hs_flow1_sub", "~10s • 0 Typing")}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => switchFlow("new_rig")}
            className={`px-3 py-2 rounded-xl glass-surface border text-left flex items-center gap-2 transition-all cursor-pointer ${
              flow === "new_rig"
                ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-75 hover:opacity-100"
            }`}
          >
            <span className="material-symbols-outlined !text-[15px] text-[var(--success)] shrink-0">
              {t("icon_qr_code_2", "qr_code_2")}
            </span>
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-bold text-[var(--text)] truncate">
                {t("demo_hs_flow2_label", "New Rig Sign-In")}
              </span>
              <span className="text-[10px] text-[var(--subtext)] truncate">
                {t("demo_hs_flow2_sub", "~15s • QR + Match")}
              </span>
            </div>
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-[1.25fr_1fr] gap-3 items-stretch">
        <MiniDeviceFrame
          icon={t("icon_desktop_windows", "desktop_windows")}
          title={t("demo_hs_desktop", "Desktop / Steam Deck")}
          statusLabel={
            step === 5
              ? t("demo_hs_status_unlocked", "Unlocked")
              : flow === "paired_push"
                ? t("demo_hs_frame_gate", "Hardware Gate")
                : t("demo_hs_frame_auth", "Authenticate")
          }
        >
          {flow === "paired_push" && step === 1 && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-2.5 flex flex-col gap-1 opacity-70">
                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                    {t("icon_passkey", "passkey")}
                  </span>
                  <span className="text-[11px] font-bold text-[var(--text)]">
                    {t("auth_passkey_badge_fido", "FIDO2 Passkey")}
                  </span>
                  <span className="text-[10px] text-[var(--subtext)]">
                    {t("demo_hs_local_gate", "Local hardware key")}
                  </span>
                </div>
                <div className="rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_24%,transparent)] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] p-2.5 flex flex-col gap-1">
                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                    {t("icon_smartphone", "smartphone")}
                  </span>
                  <span className="text-[11px] font-bold text-[var(--text)]">
                    {t("demo_hs_companion_title", "Companion Handshake")}
                  </span>
                  <span className="text-[10px] text-[var(--subtext)]">
                    {t("demo_hs_cross_rig_sub", "6-digit AES-256-GCM")}
                  </span>
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_qr_code_2", "qr_code_2")}
                label={t("demo_hs_show_code", "Show Code")}
                onClick={() => setStep(2)}
                className="w-full"
              />
            </>
          )}

          {flow === "paired_push" && (step === 2 || step === 3 || step === 4) && (
            <div className="flex flex-col items-center justify-center gap-2 text-center my-auto">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--subtext)]">
                {t("demo_hs_live_code_label", "Live Cryptographic Handshake Code")}
              </span>
              <div className="px-4 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-lg font-mono font-bold tracking-[0.26em] text-[var(--text)]">
                783-797
              </div>
              <span className="text-[10.5px] text-[var(--subtext)] flex items-center gap-1.5">
                <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                  {step === 4 ? t("icon_fingerprint", "fingerprint") : t("icon_sync", "sync")}
                </span>
                {step === 2
                  ? t("demo_hs_waiting_push_tap", "Encrypted push sent — waiting for phone tap…")
                  : step === 3
                    ? t("demo_hs_holding_handshake", "Holding live handshake — approve on phone…")
                    : t("demo_hs_awaiting_sig", "Awaiting hardware FIDO2 signature…")}
              </span>
            </div>
          )}

          {flow === "new_rig" && (step === 1 || step === 2) && (
            <div className="flex flex-col gap-2.5 my-auto">
              <div className="flex items-center gap-3">
                <MiniQrGraphic />
                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--subtext)]">
                    {t("demo_hs_live_code_label", "Live Cryptographic Handshake Code")}
                  </span>
                  <div className="px-3 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-base font-mono font-bold tracking-[0.22em] text-[var(--text)] text-center">
                    536-543
                  </div>
                </div>
              </div>
              <span className="text-[10.5px] text-[var(--subtext)]">
                {step === 1
                  ? t("demo_hs_qr_hint", "Scan QR or enter 536-543 on your signed-in phone — zero typing on PC.")
                  : t("demo_hs_resolving_rig", "Phone connected to 536-543 — generating anti-phishing match…")}
              </span>
            </div>
          )}

          {flow === "new_rig" && (step === 3 || step === 4) && (
            <div className="flex flex-col items-center justify-center gap-2 text-center my-auto">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--success)] flex items-center gap-1">
                <span className="material-symbols-outlined !text-[13px]">
                  {t("icon_verified_user", "verified_user")}
                </span>
                {t("demo_hs_match_header", "Match This Number On Your Phone")}
              </span>
              <div className="px-5 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_18%,transparent)] text-2xl font-mono font-bold tracking-[0.22em] text-[var(--text)]">
                90
              </div>
              <span className="text-[10.5px] text-[var(--subtext)]">
                {step === 3
                  ? t("demo_hs_match_wait", "Tap '90' on your phone to prove physical proximity.")
                  : t("demo_hs_awaiting_sig", "Awaiting hardware FIDO2 signature…")}
              </span>
            </div>
          )}

          {step === 5 && (
            <div className="flex flex-col justify-between gap-3 flex-1">
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { icon: t("icon_inventory_2", "inventory_2"), label: t("term_vault", "{Vault}") },
                  { icon: t("icon_hub", "hub"), label: t("term_nexus", "{Nexus}") },
                  { icon: t("icon_layers", "layers"), label: t("term_blueprints", "{Blueprints}") },
                ].map((tile, i) => (
                  <div
                    key={i}
                    className="rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-2 flex flex-col items-center gap-1"
                  >
                    <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                      {tile.icon}
                    </span>
                    <span className="text-[9.5px] font-bold text-[var(--text)] truncate max-w-full">
                      {tile.label}
                    </span>
                  </div>
                ))}
              </div>
              <div className="rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] px-3 py-2 flex items-center gap-2">
                <span className="material-symbols-outlined !text-[15px] text-[var(--success)] shrink-0">
                  {t("icon_check_circle", "check_circle")}
                </span>
                <span className="text-[11px] font-bold text-[var(--text)] leading-snug">
                  {flow === "paired_push"
                    ? t("demo_hs_toast_unlocked", "Companion Passkey Handshake verified via live FIDO2 — Hub unlocked.")
                    : t("demo_hs_toast_signed_in", "Signed in via Companion Passkey — elevated clearances hydrated.")}
                </span>
              </div>
            </div>
          )}
        </MiniDeviceFrame>

        <MiniDeviceFrame
          icon={t("icon_smartphone", "smartphone")}
          iconColorClass="text-[var(--success)]"
          title={t("demo_hs_phone", "Signed-In Phone PWA")}
          statusLabel={
            step === 4
              ? t("demo_hs_phone_os_prompt", "OS Biometric")
              : step === 5
                ? t("demo_hs_phone_done", "Auto-Closed")
                : t("demo_hs_phone_ready", "PWA")
          }
        >
          {flow === "paired_push" && step === 1 && (
            <div className="flex flex-col items-center justify-center text-center gap-2 my-auto">
              <div className="w-10 h-10 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--subtext)]">
                <span className="material-symbols-outlined !text-[20px]">
                  {t("icon_shield", "shield")}
                </span>
              </div>
              <span className="text-[11px] font-bold text-[var(--text)]">
                {t("demo_hs_pwa_closed", "Closed on Home Screen")}
              </span>
              <span className="text-[10.5px] text-[var(--subtext)]">
                {t("demo_hs_phone_idle", "Standing by — click Show Code on Desktop to fire Web Push.")}
              </span>
            </div>
          )}

          {flow === "paired_push" && step === 2 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_18%,transparent)] p-2.5 flex items-start gap-2.5">
                <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] shrink-0 mt-0.5">
                  {t("icon_notifications_active", "notifications_active")}
                </span>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-[11px] font-bold text-[var(--text)] truncate">
                    {t("demo_hs_push_title", "Approve Desktop Rig")}
                  </span>
                  <span className="text-[10px] text-[var(--subtext)] leading-snug">
                    {t("demo_hs_push_body", "Live handshake 783-797 • Tap to open approval drawer")}
                  </span>
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_touch_app", "touch_app")}
                label={t("demo_hs_tap_push", "Tap Push Notification")}
                onClick={() => setStep(3)}
                className="w-full"
              />
            </div>
          )}

          {flow === "paired_push" && step === 3 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[10px] text-[var(--subtext)]">
                  <span>{t("demo_hs_prefilled_lbl", "Pre-Filled Code")}</span>
                  <span className="font-mono font-bold text-[var(--text)]">783-797</span>
                </div>
                <div className="px-3 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-center font-mono text-sm font-bold tracking-[0.22em] text-[var(--text)]">
                  783-797
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_passkey", "passkey")}
                label={t("demo_hs_btn_verify_passkey", "Verify Live Passkey")}
                onClick={() => setStep(4)}
                className="w-full"
              />
            </div>
          )}

          {flow === "new_rig" && step === 1 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--subtext)]">
                  {t("demo_hs_enter_code_lbl", "Enter 6-Digit Rig Code")}
                </span>
                <div className="px-3 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-center font-mono text-sm font-bold tracking-[0.24em] text-[var(--subtext)] opacity-70">
                  000-000
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_qr_code_scanner", "qr_code_scanner")}
                label={t("demo_hs_btn_scan_enter", "Scan QR / Enter 536-543")}
                onClick={() => setStep(2)}
                className="w-full"
              />
            </div>
          )}

          {flow === "new_rig" && step === 2 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--success)]">
                  {t("demo_hs_auto_resolved_lbl", "Auto-Resolved on 6th Digit")}
                </span>
                <div className="px-3 py-1.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_18%,transparent)] text-center font-mono text-sm font-bold tracking-[0.24em] text-[var(--text)]">
                  536-543
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_arrow_forward", "arrow_forward")}
                label={t("demo_hs_btn_load_match", "Load Anti-Phishing Match")}
                onClick={() => {
                  setSelectedMatchNum(null);
                  setWrongGuess(null);
                  setStep(3);
                }}
                className="w-full"
              />
            </div>
          )}

          {flow === "new_rig" && step === 3 && (
            <div className="flex flex-col justify-between gap-2 flex-1">
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-semibold text-[var(--warning)] flex items-center gap-1">
                  <span className="material-symbols-outlined !text-[12px]">
                    {t("icon_wifi", "wifi")}
                  </span>
                  {t("demo_hs_proximity_warn", "Tap the 2-digit number shown on your PC:")}
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {["76", "90", "87"].map((num) => {
                    const isPicked = selectedMatchNum === num;
                    return (
                      <button
                        key={num}
                        type="button"
                        onClick={() => {
                          if (num === "90") {
                            setSelectedMatchNum("90");
                            setWrongGuess(null);
                          } else {
                            setSelectedMatchNum(null);
                            setWrongGuess(num);
                          }
                        }}
                        className={`h-8 rounded-lg glass-surface border text-xs font-mono font-bold cursor-pointer transition-all flex items-center justify-center gap-1 ${
                          isPicked
                            ? "border-[color-mix(in_srgb,var(--text)_30%,transparent)] bg-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--text)]"
                            : "border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)]"
                        }`}
                      >
                        <span>{num}</span>
                        {isPicked && (
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_check_circle", "check_circle")}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {wrongGuess && (
                  <span className="text-[10px] text-[var(--warning)] font-semibold">
                    {t("demo_hs_wrong_num", "Mismatch blocked — tap 90 to match Desktop.")}
                  </span>
                )}
              </div>
              <ActionButton
                variant="glass"
                disabled={selectedMatchNum !== "90"}
                icon={t("icon_passkey", "passkey")}
                label={t("demo_hs_btn_verify_passkey", "Verify Live Passkey")}
                onClick={() => setStep(4)}
                className="w-full"
              />
            </div>
          )}

          {step === 4 && (
            <div className="flex flex-col items-center justify-between gap-2.5 flex-1 text-center">
              <div className="flex flex-col items-center gap-1.5 my-auto">
                <div className="w-11 h-11 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_18%,transparent)] flex items-center justify-center text-[var(--accent)]">
                  <span className="material-symbols-outlined !text-[24px]">
                    {t("icon_fingerprint", "fingerprint")}
                  </span>
                </div>
                <span className="text-[11px] font-bold text-[var(--text)]">
                  {t("demo_hs_biometric_title", "Hardware WebAuthn Prompt")}
                </span>
                <span className="text-[10px] text-[var(--subtext)] leading-snug">
                  {t("demo_hs_biometric_sub", "1 fingerprint/face tap • Private key never leaves secure enclave")}
                </span>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_fingerprint", "fingerprint")}
                label={t("demo_hs_btn_tap_biometric", "Tap Biometric Sensor")}
                onClick={() => setStep(5)}
                className="w-full"
              />
            </div>
          )}

          {step === 5 && (
            <div className="flex flex-col justify-between gap-2.5 flex-1">
              <div className="flex flex-col items-center text-center gap-1.5 my-auto">
                <span className="material-symbols-outlined !text-[22px] text-[var(--success)]">
                  {t("icon_verified_user", "verified_user")}
                </span>
                <span className="text-[11px] font-bold text-[var(--text)]">
                  {t("demo_hs_phone_verified_title", "Verified & Drawer Auto-Closed")}
                </span>
                <span className="text-[10px] text-[var(--subtext)]">
                  {t("demo_hs_done_hint", "1 fingerprint tap • 0 secrets stored")}
                </span>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_restart_alt", "restart_alt")}
                label={t("demo_replay", "Replay")}
                onClick={() => {
                  setStep(1);
                  setSelectedMatchNum(null);
                  setWrongGuess(null);
                }}
                className="w-full"
              />
            </div>
          )}
        </MiniDeviceFrame>
      </div>
    </InteractiveFlowStage>
  );
}

export function CitizenGuideInteractiveDemo({
  shortLabel,
  title,
}: {
  shortLabel?: string;
  title?: string;
}) {
  const { t } = useLexicon();
  const kind = resolveInteractiveDemoKind(shortLabel, title);
  if (!kind) return null;

  return (
    <div className="rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] p-4 flex flex-col gap-3 w-full">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className={VAULT_CHIP_CLASS}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
            {t("icon_touch_app", "touch_app")}
          </span>
          <span className="text-[var(--text)]">
            {t("demo_try_it_live", "Try It Live")}
          </span>
        </span>
        <span className="text-[10.5px] font-semibold text-[var(--subtext)] opacity-80">
          {t("demo_safe_sandbox_note", "Interactive Preview • No Real Files Touched")}
        </span>
      </div>

      {kind === "shell_command_center" && <ShellCommandCenterDemo />}
      {kind === "cartographer_setup" && <CartographerSetupDemo />}
      {kind === "vault_symlink" && <VaultSymlinkDemo />}
      {kind === "blueprints_firedrill" && <BlueprintsFireDrillDemo />}
      {kind === "nexus_intercept" && <NexusInterceptDemo />}
      {kind === "conflict_radar" && <ConflictRadarDemo />}
      {kind === "homestead_sandbox" && <HomesteadSandboxDemo />}
      {kind === "workbench_capsule" && <WorkbenchCapsuleDemo />}
      {kind === "passkey_handshake" && <PasskeyHandshakeDemo />}
      {kind === "edge_direct_push" && <EdgeDirectPushDemo />}
      {kind === "schema_code_switch" && <SchemaCodeSwitchDemo />}
      {kind === "support_sovereign_covenants" && <SupportSovereignCovenantsDemo />}
    </div>
  );
}
