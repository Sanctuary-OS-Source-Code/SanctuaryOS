import { useState, useEffect, useMemo } from "react";
import { supabase } from "../supabase";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  SidePanel,
  StatBox,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  UniversalGroup,
  CustomDropdown,
  HoverTooltip,
  VAULT_CHIP_CLASS,
  EmptyState,
  handleOpenUrl,
} from "../shared";
import { logArchitectAction } from "../lib/audit";

function sanitizeOptionalHttpsUrl(raw: string): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

export function DefconSidePanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const [status, setStatus] = useState<any>(null);
  const [gameVersions, setGameVersions] = useState<any[]>([]);
  const [baselineVersion, setBaselineVersion] = useState<string>("");
  const [incomingVersion, setIncomingVersion] = useState<string>("");
  const [patchNotesUrl, setPatchNotesUrl] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savingContext, setSavingContext] = useState(false);
  const [actionStatus, setActionStatus] = useState("");
  const [confirmMode, setConfirmMode] = useState<
    "execute" | "standDown" | null
  >(null);

  const fetchStatusAndVersions = async (preserveDrafts = false) => {
    if (!preserveDrafts) setLoading(true);
    const [{ data: netData }, { data: verData }] = await Promise.all([
      supabase.from("global_network_status").select("*").maybeSingle(),
      supabase
        .from("game_versions")
        .select("*")
        .order("release_date", { ascending: false })
        .order("version", { ascending: false }),
    ]);
    const list = Array.isArray(verData) ? verData : [];
    setGameVersions(list);
    if (netData) {
      setStatus(netData);
      if (!preserveDrafts) {
        const defaultBaseline =
          String(netData.baseline_game_version || "").trim() ||
          String(list[0]?.version || "").trim();
        setBaselineVersion(defaultBaseline);
        setIncomingVersion(String(netData.incoming_game_version || "").trim());
        setPatchNotesUrl(String(netData.patch_notes_url || "").trim());
      }
    } else if (!preserveDrafts && list[0]?.version) {
      setBaselineVersion(String(list[0].version).trim());
    }
    setLoading(false);
  };

  useEffect(() => {
    if (isOpen) {
      void fetchStatusAndVersions(false);
      setActionStatus("");
      setConfirmMode(null);
    }
  }, [isOpen]);

  const knownVersionSet = useMemo(
    () =>
      new Set(
        gameVersions.map((v: any) =>
          String(v?.version || "")
            .trim()
            .toLowerCase()
        )
      ),
    [gameVersions]
  );

  const cleanIncoming = incomingVersion.trim();
  const cleanBaseline = baselineVersion.trim();
  const cleanPatchUrl = sanitizeOptionalHttpsUrl(patchNotesUrl);
  const hasInvalidUrlDraft =
    patchNotesUrl.trim().length > 0 && cleanPatchUrl === null;
  const incomingAlreadyInCatalog =
    cleanIncoming.length > 0 &&
    knownVersionSet.has(cleanIncoming.toLowerCase());

  const ensureIncomingVersionRegistered = async (
    ver: string,
    notesUrl: string | null,
    auditContext: string
  ) => {
    const cleanVer = ver.trim();
    if (!cleanVer) return false;
    const token = useStore.getState().session?.access_token || "";
    const existingRow = gameVersions.find(
      (g: any) =>
        String(g?.version || "")
          .trim()
          .toLowerCase() === cleanVer.toLowerCase()
    );
    const shouldUpsert =
      !existingRow ||
      (notesUrl && String(existingRow.patch_notes_url || "").trim() !== notesUrl);
    if (!shouldUpsert) return false;

    const payload: Record<string, any> = {
      version: existingRow ? existingRow.version : cleanVer,
    };
    if (notesUrl) {
      payload.patch_notes_url = notesUrl;
    }

    const { error } = await supabase.rpc("secure_upsert_cloud_file", {
      p_token: token,
      p_target: "game_versions",
      p_payload: payload,
    });
    if (error) {
      const fallback = await supabase.rpc("secure_upsert_cloud_file", {
        p_token: token,
        p_target: "game_versions",
        p_payload: { version: payload.version },
      });
      if (fallback.error) throw fallback.error;
    }

    await logArchitectAction(
      existingRow
        ? `Updated Game Version ${payload.version} Patch Context`
        : `Added Game Version ${payload.version}`,
      "game_versions",
      String(payload.version),
      auditContext,
      "DEFCON Patch Context",
      false,
      {
        version: {
          from: existingRow ? existingRow.version : null,
          to: payload.version,
        },
        ...(notesUrl ? { patch_notes_url: { to: notesUrl } } : {}),
      }
    );
    return !existingRow;
  };

  const buildDefconStatusMessage = (
    active: boolean,
    baseVer: string,
    incVer: string
  ) => {
    if (!active) {
      if (incVer) {
        return `Network Secure. Latest verified patch: ${incVer}.`;
      }
      return "Network Secure. All systems nominal.";
    }
    if (baseVer && incVer) {
      return `Global DEFCON 1 override active • Patch rollout ${baseVer} -> ${incVer}.`;
    }
    if (incVer) {
      return `Global DEFCON 1 override active • Incoming patch ${incVer}.`;
    }
    if (baseVer) {
      return `Global DEFCON 1 override active • Outgoing ${baseVer} (incoming patch version pending retro-fill).`;
    }
    return "Global DEFCON 1 override active • Incoming patch version pending retro-fill.";
  };

  const savePatchContextOnly = async () => {
    if (hasInvalidUrlDraft) {
      setActionStatus(
        t("defcon_invalid_url_err", "Enter a valid HTTPS patch notes link or clear the URL field.")
      );
      return;
    }
    setSavingContext(true);
    setActionStatus(
      t("defcon_saving_patch_context", "Saving patch context & syncing Game Versions...")
    );
    try {
      const token = useStore.getState().session?.access_token || "";
      const targetId = status?.id || 1;
      const isCurrentlyLocked = status?.defcon_level === 1;

      if (cleanIncoming) {
        await ensureIncomingVersionRegistered(
          cleanIncoming,
          cleanPatchUrl,
          isCurrentlyLocked
            ? "Retro-filled incoming patch version during DEFCON 1"
            : "Registered patch version via DEFCON panel"
        );
      }

      const nextStatusMessage = buildDefconStatusMessage(
        Boolean(isCurrentlyLocked),
        cleanBaseline,
        cleanIncoming
      );

      const { error } = await supabase.rpc("secure_upsert_cloud_file", {
        p_token: token,
        p_target: "global_network_status",
        p_payload: {
          id: targetId,
          defcon_level: status?.defcon_level ?? 5,
          message: status?.message || (isCurrentlyLocked ? "EMERGENCY: SYSTEM LOCKDOWN" : "System Normal"),
          status_message: nextStatusMessage,
          baseline_game_version: cleanBaseline || null,
          incoming_game_version: cleanIncoming || null,
          patch_notes_url: cleanPatchUrl,
          updated_at: new Date().toISOString(),
        },
      });
      if (error) throw error;

      await logArchitectAction(
        cleanIncoming && !status?.incoming_game_version
          ? `Retro-Filled DEFCON Patch Version (${cleanIncoming})`
          : "Updated DEFCON Patch Context",
        "global_network_status",
        cleanIncoming || cleanBaseline || "GLOBAL NETWORK",
        "Updated DEFCON Game Version & Patch Link Context",
        "Command Center Oversight",
        false,
        {
          baseline_game_version: {
            from: status?.baseline_game_version || null,
            to: cleanBaseline || null,
          },
          incoming_game_version: {
            from: status?.incoming_game_version || null,
            to: cleanIncoming || null,
          },
          patch_notes_url: {
            from: status?.patch_notes_url || null,
            to: cleanPatchUrl,
          },
        }
      );

      await fetchStatusAndVersions(true);
      if (cleanIncoming && cleanBaseline !== cleanIncoming && !isCurrentlyLocked) {
        setBaselineVersion(cleanIncoming);
      }
      setActionStatus(
        cleanIncoming
          ? t("defcon_patch_context_saved_registered", "Patch context saved & synced to Game Versions.")
          : t("defcon_patch_context_saved_pending", "Patch context saved (incoming version marked pending retro-fill).")
      );
    } catch (err: any) {
      setActionStatus(err?.message || t("status_error", "Failed to update"));
    } finally {
      setSavingContext(false);
    }
  };

  const executeDefcon = async () => {
    if (hasInvalidUrlDraft) {
      setActionStatus(
        t("defcon_invalid_url_err", "Enter a valid HTTPS patch notes link or clear the URL field.")
      );
      return;
    }
    setSubmitting(true);
    setActionStatus(
      t("defcon_executing_status", "Engaging DEFCON 1 Lockdown...")
    );

    try {
      const token = useStore.getState().session?.access_token || "";
      if (cleanIncoming) {
        await ensureIncomingVersionRegistered(
          cleanIncoming,
          cleanPatchUrl,
          "Registered incoming patch on DEFCON 1 Lockdown"
        );
      }

      const targetId = status?.id || 1;
      const statusMsg = buildDefconStatusMessage(true, cleanBaseline, cleanIncoming);
      const { error } = await supabase.rpc("secure_upsert_cloud_file", {
        p_token: token,
        p_target: "global_network_status",
        p_payload: {
          id: targetId,
          defcon_level: 1,
          message: "EMERGENCY: SYSTEM LOCKDOWN",
          status_message: statusMsg,
          baseline_game_version: cleanBaseline || null,
          incoming_game_version: cleanIncoming || null,
          patch_notes_url: cleanPatchUrl,
          updated_at: new Date().toISOString(),
        },
      });

      if (error) throw error;

      useStore.getState().setDefconLevel(1);
      useStore.getState().setIsPatchDetected(true);
      await logArchitectAction(
        "Triggered Global DEFCON 1 Override",
        "global_network_status",
        cleanIncoming || cleanBaseline || "GLOBAL NETWORK",
        cleanIncoming
          ? `Game Patch Imminent (${cleanBaseline ? `${cleanBaseline} -> ` : ""}${cleanIncoming})`
          : "Game Patch Imminent (Incoming Version Pending Retro-Fill)",
        "Command Center Oversight",
        false,
        {
          defcon_level: { from: status?.defcon_level ?? 5, to: 1 },
          baseline_game_version: {
            from: status?.baseline_game_version || null,
            to: cleanBaseline || null,
          },
          incoming_game_version: {
            from: status?.incoming_game_version || null,
            to: cleanIncoming || "PENDING_RETRO_FILL",
          },
          ...(cleanPatchUrl ? { patch_notes_url: { to: cleanPatchUrl } } : {}),
        }
      );

      await fetchStatusAndVersions(true);
      setActionStatus(t("defcon_executed_status", "DEFCON 1 Lockdown Engaged"));
      setSubmitting(false);
      setConfirmMode(null);
      setTimeout(onClose, 1800);
    } catch (error: any) {
      console.error("Defcon update error:", error);
      setActionStatus(error?.message || t("status_error", "Failed to update"));
      setSubmitting(false);
    }
  };

  const standDown = async () => {
    if (hasInvalidUrlDraft) {
      setActionStatus(
        t("defcon_invalid_url_err", "Enter a valid HTTPS patch notes link or clear the URL field.")
      );
      return;
    }
    setSubmitting(true);
    setActionStatus(
      t("defcon_lifting_status", "Standing Down to Normal Operations...")
    );

    try {
      const token = useStore.getState().session?.access_token || "";
      if (cleanIncoming) {
        await ensureIncomingVersionRegistered(
          cleanIncoming,
          cleanPatchUrl,
          "Finalized incoming patch version on DEFCON Stand Down"
        );
      }

      const nextBaseline = cleanIncoming || cleanBaseline || null;
      const targetId = status?.id || 1;
      const { error } = await supabase.rpc("secure_upsert_cloud_file", {
        p_token: token,
        p_target: "global_network_status",
        p_payload: {
          id: targetId,
          defcon_level: 5,
          message: "System Normal",
          status_message: buildDefconStatusMessage(false, cleanBaseline, cleanIncoming),
          baseline_game_version: nextBaseline,
          incoming_game_version: null,
          patch_notes_url: cleanPatchUrl,
          updated_at: new Date().toISOString(),
        },
      });

      if (error) throw error;

      useStore.getState().setDefconLevel(5);
      useStore.getState().setIsPatchDetected(false);
      await logArchitectAction(
        "Stood Down Global DEFCON Alert",
        "global_network_status",
        cleanIncoming || cleanBaseline || "GLOBAL NETWORK",
        cleanIncoming
          ? `Game Patch Concluded (Active Baseline: ${cleanIncoming})`
          : "Game Patch Concluded",
        "Command Center Oversight",
        false,
        {
          defcon_level: { from: status?.defcon_level ?? 1, to: 5 },
          baseline_game_version: {
            from: status?.baseline_game_version || null,
            to: nextBaseline,
          },
          ...(cleanIncoming ? { finalized_patch_version: { to: cleanIncoming } } : {}),
        }
      );

      await fetchStatusAndVersions(false);
      setActionStatus(
        t("defcon_stood_down_status", "Stood Down — Network Returned to Normal")
      );
      setSubmitting(false);
      setConfirmMode(null);
      setTimeout(onClose, 1800);
    } catch (error: any) {
      console.error("Defcon update error:", error);
      setActionStatus(error?.message || t("status_error", "Failed to update"));
      setSubmitting(false);
    }
  };

  const isDefconActive = status?.defcon_level === 1;
  const hasContextDiff =
    cleanBaseline !== String(status?.baseline_game_version || "").trim() ||
    cleanIncoming !== String(status?.incoming_game_version || "").trim() ||
    (cleanPatchUrl || "") !== String(status?.patch_notes_url || "").trim() ||
    (cleanIncoming.length > 0 && !incomingAlreadyInCatalog);

  const versionDropdownOptions = useMemo(() => {
    const baseOpts = [
      {
        id: "",
        label: t("defcon_patch_unspecified", "Unspecified / Auto"),
        icon: t("icon_help_outline", "help_outline"),
      },
      ...gameVersions.map((v: any, idx: number) => {
        const ver = String(v?.version || "").trim();
        return {
          id: ver,
          label:
            idx === 0
              ? `${ver} (${t("latest", "Latest")})`
              : ver,
          icon: t("icon_gamepad", "gamepad"),
        };
      }),
    ];
    if (
      cleanBaseline &&
      !baseOpts.some((o) => o.id.toLowerCase() === cleanBaseline.toLowerCase())
    ) {
      baseOpts.splice(1, 0, {
        id: cleanBaseline,
        label: cleanBaseline,
        icon: t("icon_gamepad", "gamepad"),
      });
    }
    return baseOpts;
  }, [gameVersions, cleanBaseline, t]);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("defcon_title", "Defcon Override")}
      subtitle={t("defcon_auth_req", "Oversight Authorization Required")}
      icon={
        isDefconActive
          ? t("icon_warning_amber", "warning")
          : t("icon_security", "security")
      }
      iconColorClass={
        isDefconActive
          ? "text-[var(--danger)] animate-pulse"
          : "text-[var(--accent)]"
      }
      widthClass="w-[90vw] md:w-[680px]"
      isResizable={true}
      defaultWidth={680}
      headerActions={
        !loading ? (
          <PanelHeaderGroup>
            {isDefconActive ? (
              <PanelHeaderButton
                icon={t("icon_lock_open", "lock_open")}
                tooltip={t("defcon_stand_down", "Stand Down (Return To Normal)")}
                variant="success"
                disabled={submitting || savingContext}
                onClick={() => setConfirmMode("standDown")}
              />
            ) : (
              <PanelHeaderButton
                icon={t("icon_warning_amber", "warning")}
                tooltip={t("defcon_execute", "Engage DEFCON 1 Lockdown")}
                variant="danger"
                disabled={submitting || savingContext}
                onClick={() => setConfirmMode("execute")}
              />
            )}
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-6">
        {loading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("defcon_accessing", "Accessing Network Status...")}
          />
        ) : (
          <>
            {/* 1. Global Network Status & Telemetry Card */}
            <SidePanelHeroCard
              icon={
                isDefconActive
                  ? t("icon_warning_amber", "warning")
                  : t("icon_verified_user", "verified_user")
              }
              overline={t("defcon_override_title", "Global Network Override")}
              title={
                isDefconActive
                  ? t("defcon_active", "Defcon 1 Active")
                  : t("defcon_normal", "Defcon 5 Normal")
              }
              description={
                isDefconActive
                  ? status?.status_message ||
                    t("defcon_active_sub", "{Vault} lockdown engaged across all clients")
                  : status?.status_message ||
                    t("defcon_normal_sub", "Network Secure — All Systems Nominal")
              }
              badge={
                isDefconActive
                  ? t("defcon_status_locked_badge", "Lockdown Active")
                  : t("defcon_status_nominal_badge", "Systems Nominal")
              }
              badgeIcon={
                isDefconActive
                  ? t("icon_lock", "lock")
                  : t("icon_check_circle", "check_circle")
              }
              variant={isDefconActive ? "danger" : "success"}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                <StatBox
                  icon={t("icon_public", "public")}
                  iconColorClass={
                    isDefconActive
                      ? "text-[var(--danger)]"
                      : "text-[var(--success)]"
                  }
                  label={t("defcon_network_status_label", "Network Status")}
                  value={
                    isDefconActive
                      ? t("defcon_val_locked", "Locked (DEFCON 1)")
                      : t("defcon_val_secure", "Secure (DEFCON 5)")
                  }
                />
                <StatBox
                  icon={
                    isDefconActive
                      ? t("icon_lock", "lock")
                      : t("icon_verified_user", "verified_user")
                  }
                  iconColorClass={
                    isDefconActive
                      ? "text-[var(--danger)]"
                      : "text-[var(--success)]"
                  }
                  label={t("defcon_client_protocol_label", "Client Protocol")}
                  value={
                    isDefconActive
                      ? t("defcon_val_sealed", "Auto-Seal & Backup")
                      : t("defcon_val_online", "Standard Operations")
                  }
                />
                <StatBox
                  icon={t("icon_gamepad", "gamepad")}
                  iconColorClass="text-[var(--accent)]"
                  label={t("defcon_current_patch_stat", "Current Baseline Patch")}
                  value={
                    cleanBaseline ||
                    status?.baseline_game_version ||
                    t("defcon_patch_unspecified_short", "Unspecified")
                  }
                />
                <StatBox
                  icon={
                    cleanIncoming || status?.incoming_game_version
                      ? t("icon_new_releases", "new_releases")
                      : t("icon_schedule", "schedule")
                  }
                  iconColorClass={
                    cleanIncoming || status?.incoming_game_version
                      ? "text-[var(--accent)]"
                      : isDefconActive
                        ? "text-[var(--warning)]"
                        : "text-[var(--subtext)]"
                  }
                  label={t("defcon_incoming_patch_stat", "Incoming Patch")}
                  value={
                    cleanIncoming ||
                    status?.incoming_game_version ||
                    (isDefconActive
                      ? t("defcon_patch_pending_retrofill", "Unknown (Pending Retro-Fill)")
                      : t("none", "None"))
                  }
                />
              </div>
            </SidePanelHeroCard>

            {/* 2. Game Version & Patch Context Card */}
            <UniversalGroup
              title={t("defcon_patch_context_title", "Patch Context & Game Versions")}
              icon={t("icon_gamepad", "gamepad")}
              headerActions={
                <span className={VAULT_CHIP_CLASS}>
                  <span
                    className={`material-symbols-outlined !text-[12px] shrink-0 ${
                      cleanIncoming
                        ? incomingAlreadyInCatalog
                          ? "text-[var(--success)]"
                          : "text-[var(--accent)]"
                        : isDefconActive
                          ? "text-[var(--warning)]"
                          : "text-[var(--subtext)]"
                    }`}
                  >
                    {cleanIncoming
                      ? incomingAlreadyInCatalog
                        ? t("icon_check_circle", "check_circle")
                        : t("icon_new_releases", "new_releases")
                      : isDefconActive
                        ? t("icon_edit_note", "edit_note")
                        : t("icon_history", "history")}
                  </span>
                  <span>
                    {cleanIncoming
                      ? incomingAlreadyInCatalog
                        ? t("defcon_badge_in_catalog", "In Game Versions")
                        : t("defcon_badge_adds_version", "Registers New Version")
                      : isDefconActive
                        ? t("defcon_badge_retrofill_ready", "Retro-Fill Ready")
                        : `${gameVersions.length} ${t("sa_game_versions", "Game Versions")}`}
                  </span>
                </span>
              }
            >
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "defcon_patch_context_desc",
                  "Select the outgoing baseline patch and optionally record the incoming patch number or announcement link. If the new build number is not yet known when a patch starts rolling out, leave Incoming Patch blank and retro-fill it once discovered."
                )}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {t("defcon_baseline_patch_label", "Current / Outgoing Patch")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    searchable={gameVersions.length > 6}
                    searchPlaceholder={t("search", "Search")}
                    value={baselineVersion}
                    options={versionDropdownOptions}
                    onChange={(vals: string[]) => setBaselineVersion(vals[0] ?? "")}
                    placeholder={t("defcon_select_current_patch", "Select current patch...")}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {isDefconActive && !status?.incoming_game_version
                      ? t("defcon_retrofill_patch_label", "Retro-Fill Incoming Patch")
                      : t("defcon_incoming_patch_label", "Incoming New Patch (Blank if Unknown)")}
                  </label>
                  <input
                    type="text"
                    value={incomingVersion}
                    onChange={(e) => setIncomingVersion(e.target.value)}
                    placeholder={t(
                      "defcon_incoming_patch_ph",
                      "e.g. 1.113.291 — or leave blank to retro-fill"
                    )}
                    className="h-10 w-full glass-surface rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                  {t("defcon_patch_link_label", "Patch Notes / Announcement Link (Optional)")}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={patchNotesUrl}
                    onChange={(e) => setPatchNotesUrl(e.target.value)}
                    placeholder={t(
                      "defcon_patch_link_ph",
                      "https://... (official patch notes or rollout post)"
                    )}
                    className={`h-10 flex-1 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border focus:outline-none ${
                      hasInvalidUrlDraft
                        ? "border-[color-mix(in_srgb,var(--danger)_55%,transparent)] focus:border-[var(--danger)]"
                        : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:border-[var(--accent)]"
                    }`}
                  />
                  {cleanPatchUrl && (
                    <div className="relative flex shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenUrl(cleanPatchUrl)}
                        className="w-10 h-10 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[var(--accent)] text-[var(--accent)] flex items-center justify-center transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[17px]">
                          {t("icon_open_in_new", "open_in_new")}
                        </span>
                      </button>
                      <HoverTooltip
                        title={t("defcon_open_patch_link", "Open Patch Link")}
                      />
                    </div>
                  )}
                </div>
              </div>

              {(hasContextDiff || (isDefconActive && !status?.incoming_game_version && cleanIncoming)) && (
                <ActionButton
                  variant="glass"
                  icon={
                    savingContext
                      ? t("icon_sync", "sync")
                      : cleanIncoming && !incomingAlreadyInCatalog
                        ? t("icon_add_circle", "add_circle")
                        : t("icon_save", "save")
                  }
                  label={
                    isDefconActive && !status?.incoming_game_version && cleanIncoming
                      ? t(
                          "defcon_btn_retrofill_save",
                          "Retro-Fill & Register Incoming Patch"
                        )
                      : cleanIncoming && !incomingAlreadyInCatalog
                        ? t(
                            "defcon_btn_save_and_add_version",
                            "Save Context & Add to Game Versions"
                          )
                        : t("defcon_btn_save_context", "Save Patch Context")
                  }
                  disabled={savingContext || submitting || hasInvalidUrlDraft}
                  onClick={savePatchContextOnly}
                  className="w-full !py-2.5 justify-center"
                />
              )}
            </UniversalGroup>

            {/* 3. Operational Impact & Protocol Directives Card */}
            <UniversalGroup
              title={t("defcon_warnings_title", "Operational Impact")}
              icon={t("icon_gavel", "gavel")}
              headerActions={
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--accent)]">
                    {t("icon_public", "public")}
                  </span>
                  <span>{t("defcon_scope_global", "All Connected Clients")}</span>
                </span>
              }
            >
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "defcon_warning",
                  "Initiating a DEFCON Override broadcasts an immediate pre-patch alarm across connected Sanctuary OS clients. Rigs whose current patch is not yet indexed will write zero-copy hardlink pointers before letting the launcher update, while rigs that already indexed the current patch when it dropped skip redundant work automatically."
                )}
              </p>

              <div className="rounded-xl p-3.5 border glass-surface border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--danger)] flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined !text-[16px]">
                    {t("icon_threat_intelligence", "warning")}
                  </span>
                </div>
                <p className="text-xs font-bold text-[var(--danger)] leading-relaxed m-0">
                  {t(
                    "defcon_warning_red",
                    "Do not use unless an official game patch is actively rolling out."
                  )}
                </p>
              </div>
            </UniversalGroup>

            {/* 4. Live Action Status Banner (if active) */}
            {actionStatus && (
              <div
                className={`rounded-xl p-3.5 border bg-transparent flex items-center justify-center gap-2 ${
                  isDefconActive
                    ? "border-[color-mix(in_srgb,var(--warning)_42%,transparent)] text-[var(--warning)]"
                    : "border-[color-mix(in_srgb,var(--success)_42%,transparent)] text-[var(--success)]"
                }`}
              >
                <span className="material-symbols-outlined !text-[16px] animate-pulse">
                  {t("icon_info", "info")}
                </span>
                <span className="text-xs font-bold tracking-wide">
                  {actionStatus}
                </span>
              </div>
            )}

            {/* 5. Override Execution / Stand Down Controls */}
            {isDefconActive ? (
              confirmMode === "standDown" ? (
                <div className="glass-panel rounded-2xl p-4 border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] flex flex-col gap-3">
                  <span className="text-xs font-bold text-[var(--text)] text-center">
                    {t(
                      "defcon_confirm_stand_down",
                      "Confirm returning the Global Network to normal operations (DEFCON 5)?"
                    )}
                  </span>
                  {!cleanIncoming && (
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[10px] font-black uppercase tracking-widest text-[var(--warning)] px-1">
                        {t(
                          "defcon_stand_down_retrofill_hint",
                          "Optional: Retro-fill landed patch number before standing down"
                        )}
                      </label>
                      <input
                        type="text"
                        value={incomingVersion}
                        onChange={(e) => setIncomingVersion(e.target.value)}
                        placeholder={t(
                          "defcon_incoming_patch_ph",
                          "e.g. 1.113.291 — or leave blank to retro-fill"
                        )}
                        className="h-10 w-full glass-surface rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ActionButton
                      variant="glass"
                      icon={t("icon_close", "close")}
                      label={t("btn_abort", "Cancel")}
                      disabled={submitting}
                      onClick={() => setConfirmMode(null)}
                      className="w-full !py-3 justify-center"
                    />
                    <ActionButton
                      variant="accent"
                      icon={t("icon_lock_open", "lock_open")}
                      label={t("btn_proceed", "Proceed")}
                      disabled={submitting || hasInvalidUrlDraft}
                      onClick={standDown}
                      className="w-full !py-3 justify-center"
                    />
                  </div>
                </div>
              ) : (
                <ActionButton
                  variant="accent"
                  icon={t("icon_lock_open", "lock_open")}
                  label={t(
                    "defcon_stand_down",
                    "Stand Down (Return To Normal)"
                  )}
                  disabled={submitting || savingContext}
                  onClick={() => setConfirmMode("standDown")}
                  className="w-full !py-3.5 justify-center"
                />
              )
            ) : confirmMode === "execute" ? (
              <div className="glass-panel rounded-2xl p-4 border border-[color-mix(in_srgb,var(--danger)_42%,transparent)] flex flex-col gap-3">
                <span className="text-xs font-bold text-[var(--danger)] text-center">
                  {t(
                    "defcon_confirm_execute",
                    "Confirm engaging Global DEFCON 1 Lockdown across all connected clients?"
                  )}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_close", "close")}
                    label={t("btn_abort", "Cancel")}
                    disabled={submitting}
                    onClick={() => setConfirmMode(null)}
                    className="w-full !py-3 justify-center"
                  />
                  <ActionButton
                    variant="danger"
                    icon={t("icon_warning_amber", "warning")}
                    label={t("btn_proceed", "Proceed")}
                    disabled={submitting || hasInvalidUrlDraft}
                    onClick={executeDefcon}
                    className="w-full !py-3 justify-center"
                  />
                </div>
              </div>
            ) : (
              <ActionButton
                variant="danger"
                icon={t("icon_warning_amber", "warning")}
                label={t("defcon_execute", "Engage DEFCON 1 Lockdown")}
                disabled={submitting || savingContext || hasInvalidUrlDraft}
                onClick={() => setConfirmMode("execute")}
                className="w-full !py-3.5 justify-center"
              />
            )}
          </>
        )}
      </div>
    </SidePanel>
  );
}
