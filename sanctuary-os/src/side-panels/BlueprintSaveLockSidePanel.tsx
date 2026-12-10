import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  DashboardStatTile,
  EmptyState,
  GlassCheckbox,
  HoverTooltip,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalSearch } from "../components/universal/UniversalLayout";
import { isDesktop } from "../utils/envUtils";

export interface SaveClusterEntry {
  cluster_id: string;
  display_name: string;
  primary_name: string;
  target_rel: string;
  is_directory: boolean;
  member_rel_paths: string[];
  file_count: number;
  total_bytes: number;
  modified_at_secs: number;
  locked_to_blueprint?: string | null;
  is_currently_mounted: boolean;
}

function formatSaveBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatSaveTimestamp(modifiedSecs: number): string {
  if (!modifiedSecs || modifiedSecs <= 0) return "";
  const dt = new Date(modifiedSecs * 1000);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function BlueprintSaveLockSidePanel({
  isOpen,
  onClose,
  blueprintName,
  activeSetName,
  saveLockStatus,
  onStatusUpdated,
}: {
  isOpen: boolean;
  onClose: () => void;
  blueprintName: string;
  activeSetName?: string | null;
  saveLockStatus: any | null;
  onStatusUpdated: (nextStatus: any) => void;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s: any) => s.activeGameSchema);
  const pushStatus = useStore((s: any) => s.pushStatus);

  const [modeTab, setModeTab] = useState<"selective" | "full_isolation">(
    saveLockStatus?.mode === "full_isolation" ? "full_isolation" : "selective"
  );
  const [clusters, setClusters] = useState<SaveClusterEntry[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [cloningFull, setCloningFull] = useState(false);

  const loadClustersAndSelection = async () => {
    if (!isDesktop() || !blueprintName) return;
    setLoading(true);
    try {
      const [statusRes, clustersRes]: [any, any] = await Promise.all([
        invoke("get_blueprint_save_lock_status", {
          blueprintName,
          gameSchema: activeGameSchema,
        }),
        invoke("list_blueprint_save_clusters", {
          activeBlueprintName: activeSetName || null,
          gameSchema: activeGameSchema,
        }),
      ]);
      onStatusUpdated(statusRes);
      const list = Array.isArray(clustersRes) ? clustersRes : [];
      setClusters(list);
      setSelectedIds(
        Array.isArray(statusRes?.locked_cluster_ids)
          ? statusRes.locked_cluster_ids
          : []
      );
      setModeTab(
        statusRes?.mode === "full_isolation" ? "full_isolation" : "selective"
      );
    } catch (err: any) {
      pushStatus(String(err || "Failed inspecting save clusters"), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadClustersAndSelection();
  }, [isOpen, blueprintName, activeSetName]);

  const normBp = String(blueprintName || "").trim().toLowerCase();

  const savedIdsSet = useMemo(
    () =>
      new Set<string>(
        Array.isArray(saveLockStatus?.locked_cluster_ids)
          ? saveLockStatus.locked_cluster_ids
          : []
      ),
    [saveLockStatus?.locked_cluster_ids]
  );

  const filteredClusters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = q
      ? clusters.filter(
          (c) =>
            c.display_name.toLowerCase().includes(q) ||
            c.primary_name.toLowerCase().includes(q) ||
            c.target_rel.toLowerCase().includes(q)
        )
      : clusters;

    return [...base].sort((a, b) => {
      const aSaved = savedIdsSet.has(a.cluster_id) ? 1 : 0;
      const bSaved = savedIdsSet.has(b.cluster_id) ? 1 : 0;
      if (aSaved !== bSaved) return bSaved - aSaved;
      if (a.is_directory !== b.is_directory) return a.is_directory ? 1 : -1;
      const timeDiff = (b.modified_at_secs || 0) - (a.modified_at_secs || 0);
      if (timeDiff !== 0) return timeDiff;
      return a.display_name.localeCompare(b.display_name);
    });
  }, [clusters, savedIdsSet, searchQuery]);

  const handleApplySelectiveLocks = async (nextClusterIds: string[]) => {
    if (!isDesktop() || saving) return;
    setSaving(true);
    try {
      const nextStatus: any = await invoke("set_blueprint_save_locks", {
        blueprintName,
        mode: nextClusterIds.length > 0 ? "selective" : "none",
        clusterIds: nextClusterIds,
        activeBlueprintName: activeSetName || null,
        gameSchema: activeGameSchema,
      });
      onStatusUpdated(nextStatus);
      const refreshed: any = await invoke("list_blueprint_save_clusters", {
        activeBlueprintName: activeSetName || null,
        gameSchema: activeGameSchema,
      });
      setClusters(Array.isArray(refreshed) ? refreshed : []);
      setSelectedIds(
        Array.isArray(nextStatus?.locked_cluster_ids)
          ? nextStatus.locked_cluster_ids
          : []
      );
      pushStatus(
        nextClusterIds.length > 0
          ? t(
              "bp_save_selective_applied_toast",
              "Locked selected saves to this {Blueprint}."
            )
          : t(
              "bp_save_lock_disabled_toast",
              "{Blueprint} returned to shared {Citizen} saves."
            ),
        "success"
      );
    } catch (err: any) {
      pushStatus(String(err || "Failed updating locked saves"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleCloneClusterForBlueprint = async (cluster: SaveClusterEntry) => {
    if (!isDesktop() || cloningId) return;
    setCloningId(cluster.cluster_id);
    try {
      const nextStatus: any = await invoke("clone_save_cluster_for_blueprint", {
        blueprintName,
        clusterId: cluster.cluster_id,
        activeBlueprintName: activeSetName || null,
        gameSchema: activeGameSchema,
      });
      onStatusUpdated(nextStatus);
      const refreshed: any = await invoke("list_blueprint_save_clusters", {
        activeBlueprintName: activeSetName || null,
        gameSchema: activeGameSchema,
      });
      setClusters(Array.isArray(refreshed) ? refreshed : []);
      setSelectedIds(
        Array.isArray(nextStatus?.locked_cluster_ids)
          ? nextStatus.locked_cluster_ids
          : []
      );
      pushStatus(
        t(
          "bp_save_cluster_cloned_toast",
          "Cloned save and locked copy to this {Blueprint}!"
        ),
        "success"
      );
    } catch (err: any) {
      pushStatus(String(err || "Failed cloning save"), "error");
    } finally {
      setCloningId(null);
    }
  };

  const handleToggleFullIsolation = async (enable: boolean) => {
    if (!isDesktop() || saving) return;
    setSaving(true);
    try {
      const nextStatus: any = await invoke("set_blueprint_save_locks", {
        blueprintName,
        mode: enable ? "full_isolation" : "none",
        clusterIds: [],
        activeBlueprintName: activeSetName || null,
        gameSchema: activeGameSchema,
      });
      onStatusUpdated(nextStatus);
      const refreshed: any = await invoke("list_blueprint_save_clusters", {
        activeBlueprintName: activeSetName || null,
        gameSchema: activeGameSchema,
      });
      setClusters(Array.isArray(refreshed) ? refreshed : []);
      setSelectedIds([]);
      pushStatus(
        enable
          ? t(
              "bp_save_lock_enabled_toast",
              "Saves isolated and locked to this {Blueprint}."
            )
          : t(
              "bp_save_lock_disabled_toast",
              "{Blueprint} returned to shared {Citizen} saves."
            ),
        "info"
      );
    } catch (err: any) {
      pushStatus(String(err || "Failed toggling full folder isolation"), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleCloneAllIntoFullSlot = async () => {
    if (!isDesktop() || cloningFull) return;
    setCloningFull(true);
    try {
      const res = await invoke("clone_saves_into_blueprint_slot", {
        blueprintName,
        overwrite: true,
        gameSchema: activeGameSchema,
      });
      onStatusUpdated(res);
      pushStatus(
        t(
          "bp_save_clone_success_toast",
          "Copied clean saves into isolated {Blueprint} save slot!"
        ),
        "success"
      );
    } catch (err: any) {
      pushStatus(String(err || "Failed cloning saves"), "error");
    } finally {
      setCloningFull(false);
    }
  };

  const selectableFilteredIds = useMemo(
    () =>
      filteredClusters
        .filter((c) => {
          const owner = c.locked_to_blueprint || null;
          return !owner || owner.trim().toLowerCase() === normBp;
        })
        .map((c) => c.cluster_id),
    [filteredClusters, normBp]
  );
  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedIds.includes(id));

  const hasUnsavedSelection =
    modeTab === "selective" &&
    (selectedIds.length !== savedIdsSet.size ||
      selectedIds.some((id) => !savedIdsSet.has(id)));

  const isFullIsoActive = saveLockStatus?.mode === "full_isolation";

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("bp_save_protection_title", "{Blueprint} Save Protection")}
      subtitle={blueprintName}
      icon={t("icon_lock", "lock")}
      iconColorClass="text-[var(--warning)]"
      widthClass="w-[92vw] md:w-[760px]"
      backdropZ="z-[100020]"
      panelZ="z-[100021]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_lock", "lock")}
          overline={blueprintName}
          title={t("bp_save_protection_hero", "Protect Saves From {Mod} Mismatches")}
          description={t(
            "bp_save_protection_hero_desc",
            "Lock specific saves (or your whole save folder) to this {Blueprint}. Locked saves automatically hide on standby and mount only when this {Blueprint} is deployed."
          )}
          badge={
            isFullIsoActive
              ? t("bp_save_mode_full_short", "Full Isolation")
              : savedIdsSet.size > 0
                ? `${savedIdsSet.size} ${t("bp_save_locked_suffix", "Locked")}`
                : t("bp_save_mode_unlocked", "Unlocked")
          }
          badgeIcon={
            isFullIsoActive || savedIdsSet.size > 0
              ? t("icon_lock", "lock")
              : t("icon_lock_open", "lock_open")
          }
          variant={isFullIsoActive || savedIdsSet.size > 0 ? "warning" : "accent"}
        />

        <SidePanelFilterBar className="grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_checklist", "checklist")}
            label={t("bp_save_tab_selective", "Individual Saves")}
            value={selectedIds.length}
            colorClass="text-[var(--warning)]"
            active={modeTab === "selective"}
            onClick={() => setModeTab("selective")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_folder_special", "folder_special")}
            label={t("bp_save_tab_full_iso", "Full Folder Isolation")}
            value={
              isFullIsoActive
                ? t("active", "Active")
                : t("inactive", "Off")
            }
            colorClass="text-[var(--accent)]"
            active={modeTab === "full_isolation"}
            onClick={() => setModeTab("full_isolation")}
          />
        </SidePanelFilterBar>

        {modeTab === "selective" ? (
          <UniversalGroup
            title={t("bp_save_select_saves_title", "Select Saves to Lock")}
            icon={t("icon_save", "save")}
            count={clusters.length}
            headerActions={
              selectableFilteredIds.length > 0 || selectedIds.length > 0 ? (
                <div className="flex items-center gap-3">
                  {selectableFilteredIds.length > 0 && !allFilteredSelected && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds((prev) =>
                          Array.from(new Set([...prev, ...selectableFilteredIds]))
                        )
                      }
                      className="text-[10px] font-black uppercase tracking-wider text-[var(--accent)] hover:underline transition-colors cursor-pointer"
                    >
                      {t("select_all", "Select All")}
                    </button>
                  )}
                  {selectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer"
                    >
                      {t("clear", "Clear")}
                    </button>
                  )}
                </div>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-3 w-full">
              <UniversalSearch
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={t("bp_save_search_ph", "Filter saves by name or folder...")}
              />

              {loading ? (
                <EmptyState
                  icon={t("icon_sync", "sync")}
                  title={t("loading", "Loading...")}
                  className="py-10 animate-pulse"
                />
              ) : filteredClusters.length === 0 ? (
                <EmptyState
                  icon={t("icon_save", "save")}
                  title={t("bp_save_none_found", "No Saves Detected in Schema Targets")}
                  subtitle={t(
                    "bp_save_none_found_sub",
                    "Launch the game once or point your User Data path to manage save files."
                  )}
                  className="py-8"
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                  {filteredClusters.map((c) => {
                    const owner = c.locked_to_blueprint || null;
                    const lockedToOther = Boolean(
                      owner && owner.trim().toLowerCase() !== normBp
                    );
                    const isChecked = selectedIds.includes(c.cluster_id);
                    const isSavedHere = savedIdsSet.has(c.cluster_id);
                    const modifiedLabel = formatSaveTimestamp(c.modified_at_secs);
                    const fileCountUnit =
                      c.file_count === 1
                        ? t("file_singular", "File")
                        : t("files", "Files");

                    return (
                      <label
                        key={c.cluster_id}
                        className={`p-3.5 rounded-2xl glass-surface border transition-all flex flex-col gap-2.5 justify-between ${
                          lockedToOther
                            ? "opacity-55 cursor-not-allowed border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                            : isChecked
                              ? "cursor-pointer border-[color-mix(in_srgb,var(--warning)_50%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)]"
                              : "cursor-pointer border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5 min-w-0">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <GlassCheckbox
                              checked={isChecked}
                              disabled={lockedToOther || saving}
                              variant="warning"
                              size="sm"
                              ariaLabel={c.display_name}
                              onChange={(nextChecked) => {
                                setSelectedIds((prev) =>
                                  nextChecked
                                    ? prev.includes(c.cluster_id)
                                      ? prev
                                      : [...prev, c.cluster_id]
                                    : prev.filter((id) => id !== c.cluster_id)
                                );
                              }}
                            />
                            <div
                              className={`w-8 h-8 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.20))] flex items-center justify-center shrink-0 ${
                                isChecked
                                  ? "text-[var(--warning)]"
                                  : c.is_directory
                                    ? "text-[var(--subtext)]"
                                    : "text-[var(--accent)]"
                              }`}
                            >
                              <span className="material-symbols-outlined !text-[16px]">
                                {c.is_directory
                                  ? t("icon_folder", "folder")
                                  : t("icon_save", "save")}
                              </span>
                            </div>
                            <div className="flex flex-col min-w-0 flex-1">
                              <span className="text-xs font-black text-[var(--text)] truncate no-text-case">
                                {c.display_name}
                              </span>
                              <span className="text-[10px] font-medium text-[var(--subtext)] opacity-80 truncate">
                                {modifiedLabel || c.target_rel}
                              </span>
                            </div>
                          </div>

                          <span className={`${VAULT_CHIP_CLASS} shrink-0 ml-auto`}>
                            <span
                              className={`material-symbols-outlined !text-[12px] ${
                                lockedToOther
                                  ? "text-[var(--subtext)]"
                                  : isSavedHere
                                    ? c.is_currently_mounted
                                      ? "text-[var(--success)]"
                                      : "text-[var(--warning)]"
                                    : "text-[var(--subtext)]"
                              }`}
                            >
                              {lockedToOther || isSavedHere
                                ? t("icon_lock", "lock")
                                : t("icon_lock_open", "lock_open")}
                            </span>
                            <span className="truncate max-w-[110px]">
                              {lockedToOther
                                ? `${t("bp_save_locked_other_prefix", "Locked")}: ${owner}`
                                : isSavedHere
                                  ? c.is_currently_mounted
                                    ? t("bp_save_mounted_live", "Mounted")
                                    : t("bp_save_vaulted_standby", "Vaulted")
                                  : t("bp_save_shared_status", "Shared")}
                            </span>
                          </span>
                        </div>

                        <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_7%,transparent)] flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80 truncate no-text-case">
                            {`${c.target_rel} • ${c.file_count} ${fileCountUnit} • ${formatSaveBytes(c.total_bytes)}`}
                          </span>

                          {!lockedToOther && (
                            <button
                              type="button"
                              disabled={cloningId === c.cluster_id || saving}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                handleCloneClusterForBlueprint(c);
                              }}
                              className="h-6 px-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[var(--accent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center gap-1 text-[10px] font-bold transition-all relative cursor-pointer disabled:opacity-45 shrink-0"
                            >
                              <span className="material-symbols-outlined !text-[12px]">
                                {cloningId === c.cluster_id
                                  ? t("icon_sync", "sync")
                                  : t("icon_content_copy", "content_copy")}
                              </span>
                              <span>{t("clone", "Clone")}</span>
                              <HoverTooltip
                                title={t(
                                  "bp_save_clone_lock_tooltip",
                                  "Clone Save & Lock Copy to This {Blueprint}"
                                )}
                              />
                            </button>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              <div
                className={`grid grid-cols-1 ${
                  savedIdsSet.size > 0 ? "sm:grid-cols-2" : ""
                } gap-2.5 pt-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]`}
              >
                <ActionButton
                  variant={hasUnsavedSelection ? "accent" : "glass"}
                  icon={saving ? t("icon_sync", "sync") : t("icon_lock", "lock")}
                  disabled={saving || (!hasUnsavedSelection && saveLockStatus?.mode !== "full_isolation")}
                  onClick={() => handleApplySelectiveLocks(selectedIds)}
                  className="w-full justify-center !py-2.5"
                >
                  {saving
                    ? t("loading", "Saving...")
                    : `${t("bp_save_apply_btn", "Apply Save Selection")} (${selectedIds.length})`}
                </ActionButton>
                {savedIdsSet.size > 0 && (
                  <ActionButton
                    variant="glass"
                    icon={t("icon_lock_open", "lock_open")}
                    disabled={saving}
                    onClick={() => handleApplySelectiveLocks([])}
                    className="w-full justify-center !py-2.5"
                  >
                    {t("bp_save_unlock_all_btn", "Unlock All Saves")}
                  </ActionButton>
                )}
              </div>
            </div>
          </UniversalGroup>
        ) : (
          <UniversalGroup
            title={t("bp_save_full_isolation_title", "Full Save Folder Isolation")}
            icon={t("icon_folder_special", "folder_special")}
          >
            <div className="flex flex-col gap-3.5 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "bp_save_full_isolation_desc",
                  "Keep the entire schema save directory sandboxed to this {Blueprint}. General {Citizen} saves automatically vault while deployed, and any new saves stay private to this {Blueprint}."
                )}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <ActionButton
                  variant={isFullIsoActive ? "glass" : "accent"}
                  icon={isFullIsoActive ? t("icon_lock_open", "lock_open") : t("icon_lock", "lock")}
                  disabled={saving}
                  onClick={() => handleToggleFullIsolation(!isFullIsoActive)}
                  className="w-full justify-center"
                >
                  {isFullIsoActive
                    ? t("bp_save_disable_full_iso", "Disable Full Isolation")
                    : t("bp_save_enable_full_iso", "Enable Full Isolation")}
                </ActionButton>

                <ActionButton
                  variant="glass"
                  icon={t("icon_content_copy", "content_copy")}
                  disabled={cloningFull || saving}
                  onClick={handleCloneAllIntoFullSlot}
                  className="w-full justify-center"
                >
                  {cloningFull
                    ? t("loading", "Loading...")
                    : t("bp_save_clone_btn", "Clone Current Saves Into Slot")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
