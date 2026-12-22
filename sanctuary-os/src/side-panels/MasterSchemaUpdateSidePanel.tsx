import { useState } from "react";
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
import { groupBaselineMissingPaths } from "../utils/masterSchemaBaseline";
import {
  applyKeepersBaselineToLive,
  cleanUpDeprecatedSchemaKeys,
  stageKeepersBaselineToTest,
} from "../utils/masterSchemaBaselineClient";
import type { MasterSchemaBaselineStatus } from "../hooks/useMasterSchemaBaselineStatus";

interface MasterSchemaUpdateSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  gameId: string;
  schemaIdHint?: string | null;
  spokeName?: string | null;
  status: MasterSchemaBaselineStatus;
  onOpenVisualStudio?: () => void;
}

/**
 * Wayfinder-facing "Master Schema Update Available" flow. Keepers Core owns the Master Schema Default template; this
 * panel lists exactly which template keys the Spoke's live schema is missing and adds them with one click. Existing
 * Spoke values are never changed.
 */
export function MasterSchemaUpdateSidePanel({
  isOpen,
  onClose,
  gameId,
  schemaIdHint,
  spokeName,
  status,
  onOpenVisualStudio,
}: MasterSchemaUpdateSidePanelProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);
  const [busy, setBusy] = useState<null | "apply" | "stage" | "cleanup">(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);

  const { missingPaths, deprecatedCount, baselineVersion, appliedBaselineVersion, updateAvailable } = status;
  const sections = groupBaselineMissingPaths(missingPaths);
  const missingCount = missingPaths.length;

  const describeSection = (section: string): string => {
    switch (section) {
      case "authoring_codecs":
        return t(
          "master_schema_section_authoring_codecs",
          "How creator tools read and write this game's file formats."
        );
      case "creator_recipes":
        return t(
          "master_schema_section_creator_recipes",
          "Step-by-step templates {Masons} can use to build new {Mods}."
        );
      case "mesh_rig_adapters":
        return t(
          "master_schema_section_mesh_rig_adapters",
          "Maps 3D models and skeletons so creator tools can preview and convert them."
        );
      case "table_struct_schemas":
        return t(
          "master_schema_section_table_struct_schemas",
          "Describes the layout of data tables so their values can be edited safely."
        );
      case "texture_audio_profiles":
        return t(
          "master_schema_section_texture_audio_profiles",
          "Texture and audio format profiles used for previews and conversions."
        );
      default:
        return t(
          "master_schema_section_generic",
          "New settings defined by the Master Schema Default template. Your Spoke can fill them in whenever it's ready."
        );
    }
  };

  const errorText = (err: any) => {
    const msg = String(err?.message || err || "");
    if (msg === "KEEPERS_BASELINE_UNAVAILABLE") {
      return t("master_schema_baseline_unavailable", "The Master Schema Default template could not be loaded. Try again shortly.");
    }
    if (msg === "SPOKE_LIVE_SCHEMA_NOT_FOUND") {
      return t("master_schema_live_not_found", "No Live Master Schema was found on this Spoke.");
    }
    return msg || t("master_schema_update_failed", "Master Schema update failed.");
  };

  const handleApply = async () => {
    if (!gameId) return;
    setBusy("apply");
    try {
      const res = await applyKeepersBaselineToLive({ gameId, schemaIdHint, spokeName });
      pushStatus?.(
        t(
          "master_schema_update_applied",
          "Master Schema updated to Master Schema Default v{0}. {1} keys added; your existing values were not changed."
        )
          .replace("{0}", String(res.baselineVersion))
          .replace("{1}", String(res.addedPaths.length)),
        "success"
      );
      if (onOpenVisualStudio) {
        onOpenVisualStudio();
      } else {
        onClose();
      }
    } catch (err: any) {
      pushStatus?.(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const handleStage = async () => {
    if (!gameId) return;
    setBusy("stage");
    try {
      const res = await stageKeepersBaselineToTest({ gameId, schemaIdHint });
      pushStatus?.(
        t(
          "master_schema_staged_to_test",
          "Staged the updated Master Schema to the Test slot as {0}. Promote it to Live from Channels & Test when ready."
        ).replace("{0}", res.schemaId),
        "success"
      );
      if (onOpenVisualStudio) {
        onOpenVisualStudio();
      } else {
        onClose();
      }
    } catch (err: any) {
      pushStatus?.(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const handleCleanup = async () => {
    if (!gameId) return;
    if (!confirmCleanup) {
      setConfirmCleanup(true);
      setTimeout(() => setConfirmCleanup(false), 4500);
      return;
    }
    setConfirmCleanup(false);
    setBusy("cleanup");
    try {
      await cleanUpDeprecatedSchemaKeys({ gameId, schemaIdHint });
      pushStatus?.(
        t("master_schema_deprecated_cleaned", "Removed keys the Keepers baseline no longer defines."),
        "success"
      );
    } catch (err: any) {
      pushStatus?.(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const versionTransitionLabel =
    appliedBaselineVersion != null
      ? `v${appliedBaselineVersion} → v${baselineVersion}`
      : `v${baselineVersion}`;
  const tone = updateAvailable ? "accent" : "success";
  const toneVar = updateAvailable ? "--accent" : "--success";

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("master_schema_update_title", "Master Schema Update")}
      subtitle={
        updateAvailable
          ? `${t("master_schema_default_template", "Master Schema Default")} ${versionTransitionLabel}`
          : t("spoke_schema_up_to_date", "Up to date")
      }
      icon={t("icon_schema", "schema")}
      iconColorClass={`text-[var(${toneVar})]`}
      widthClass="w-[92vw] md:w-[640px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={status.loading ? t("icon_sync", "sync") : t("icon_refresh", "refresh")}
            tooltip={t("refresh", "Refresh")}
            onClick={() => void status.refresh(true)}
            disabled={status.loading}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 pb-10">
        <SidePanelHeroCard
          icon={t("icon_schema", "schema")}
          overline={
            updateAvailable
              ? t("spoke_schema_update_available", "Update Available")
              : t("spoke_schema_up_to_date", "Up to date")
          }
          title={
            updateAvailable
              ? `${t("master_schema_default_template", "Master Schema Default")} ${versionTransitionLabel}`
              : `${t("master_schema_default_template", "Master Schema Default")} v${baselineVersion}`
          }
          description={
            updateAvailable
              ? missingCount > 0
                ? t(
                    "master_schema_update_hero_desc",
                    "Keepers Core added new sections to the Master Schema Default template. Your schema keeps working as-is; update to pick up the new structure. Only missing keys are added — every value your Spoke already set stays exactly as it is."
                  )
                : t(
                    "master_schema_update_hero_desc_stamp",
                    "Your schema already has every Master Schema Default key. Updating records that it matches the newest template — no values change."
                  )
              : t(
                  "master_schema_current_hero_desc",
                  "Your Live Master Schema matches the newest Master Schema Default template. Nothing to do."
                )
          }
          badge={
            updateAvailable && missingCount > 0
              ? `${missingCount} ${t("missing_keys_stat", "Missing Keys")}`
              : undefined
          }
          badgeIcon={t("icon_add_circle", "add_circle")}
          variant={tone as any}
        >
          {updateAvailable && (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <ActionButton
                variant="glass"
                icon={busy === "stage" ? t("icon_sync", "sync") : t("icon_science", "science")}
                label={t("master_schema_stage_to_test", "Stage to Test First")}
                disabled={busy !== null}
                onClick={() => void handleStage()}
              />
              <ActionButton
                variant="accent"
                icon={busy === "apply" ? t("icon_sync", "sync") : t("icon_system_update_alt", "system_update_alt")}
                label={
                  busy === "apply"
                    ? t("spoke_schema_updating", "Updating...")
                    : `${t("spoke_schema_update_now", "Update Now")} (v${baselineVersion})`
                }
                disabled={busy !== null}
                onClick={() => void handleApply()}
              />
            </div>
          )}
        </SidePanelHeroCard>

        {sections.length > 0 && (
          <>
            <UniversalGroup
              title={t("master_schema_whats_added", "What's Being Added")}
              icon={t("icon_playlist_add", "playlist_add")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {sections.map((s) => (
                  <div
                    key={s.section}
                    className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3 justify-between"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 text-[var(--accent)]">
                        <span className="material-symbols-outlined !text-[18px]">
                          {t("icon_data_object", "data_object")}
                        </span>
                      </div>
                      <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_add", "add")}
                        </span>
                        <span className="text-[var(--accent)]">
                          {s.paths.length === 1 && s.paths[0] === s.section
                            ? t("master_schema_new_section_chip", "New Section")
                            : `${s.paths.length} ${t("missing_keys_stat", "Missing Keys")}`}
                        </span>
                      </span>
                    </div>

                    <div className="flex flex-col gap-1.5 flex-1">
                      <span className="text-xs sm:text-sm font-black font-mono text-[var(--text)] break-words">
                        {s.section}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                        {describeSection(s.section)}
                      </span>
                    </div>

                    {!(s.paths.length === 1 && s.paths[0] === s.section) && (
                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                        {s.paths.map((p) => (
                          <span
                            key={p}
                            className="glass-surface rounded-lg px-2 py-1 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[10px] font-mono text-[var(--text)] truncate max-w-full"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t("master_schema_safe_merge_title", "Safe Additive Merge")}
              icon={t("icon_verified_user", "verified_user")}
              headerColorClass="text-[var(--success)]"
            >
              <span className="text-xs font-medium text-[var(--subtext)] leading-relaxed">
                {t(
                  "master_schema_values_untouched_note",
                  "Existing Spoke values are never changed. New keys arrive with the Master Schema Default template values (usually empty), so nothing changes for {Citizens} until you fill them in."
                )}
              </span>
            </UniversalGroup>
          </>
        )}

        {deprecatedCount > 0 && (
          <UniversalGroup
            title={t("master_schema_deprecated_title", "Keys No Longer in the Baseline")}
            icon={t("icon_info", "info")}
          >
            <div className="flex flex-col gap-2.5">
              <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                {t(
                  "master_schema_deprecated_body",
                  "Your schema has {0} keys the Keepers baseline no longer defines. They are harmless and are not touched by Update Now. You can remove them separately if you no longer need them."
                ).replace("{0}", String(deprecatedCount))}
              </span>
              <div className="flex justify-end">
                <ActionButton
                  variant={confirmCleanup ? "danger" : "glass"}
                  icon={busy === "cleanup" ? t("icon_sync", "sync") : t("icon_cleaning_services", "cleaning_services")}
                  label={
                    confirmCleanup
                      ? t("master_schema_cleanup_confirm", "Click Again to Confirm")
                      : t("master_schema_cleanup_deprecated", "Clean Up Deprecated Keys")
                  }
                  disabled={busy !== null}
                  onClick={() => void handleCleanup()}
                />
              </div>
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
