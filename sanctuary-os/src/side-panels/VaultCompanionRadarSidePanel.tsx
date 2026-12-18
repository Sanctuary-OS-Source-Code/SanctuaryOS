import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import {
  ActionButton,
  ActionPill,
  DashboardStatTile,
  SidePanelFilterBar,
  EmptyState,
  HoverTooltip,
  SidePanel,
  VAULT_CHIP_CLASS,
  formatDisplayName,
  getModIcon,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import { SidePanelHeroCard, UniversalGroup } from "../components/layouts/ElevatedHubLayout";
import { formatCleanModTitle } from "./incompatible-panel/issueEvaluator";
import {
  VaultCompanionSnapshot,
  resolvePayloadDependencies,
} from "../utils/stagingCrypto";

function resolveKnownAuthor(mod: any, fallbackText: string): string {
  const explicit = String(mod?.master_author || mod?.author || "").trim();
  if (
    explicit &&
    explicit.toLowerCase() !== "unknown" &&
    explicit.toLowerCase() !== "unknown creator" &&
    explicit.toLowerCase() !== "unknown cc creator" &&
    explicit.toLowerCase() !== "unknown mason"
  ) {
    return explicit;
  }
  return fallbackText;
}

export default function VaultCompanionRadarSidePanel({
  isOpen,
  onClose,
  snapshot,
  enrichedArtifacts,
  initialFilter = "ISSUES",
  onOpenDossier,
  onNavigateToBlueprints,
}: {
  isOpen: boolean;
  onClose: () => void;
  snapshot: VaultCompanionSnapshot | null;
  enrichedArtifacts: any[];
  initialFilter?: "ISSUES" | "CRITICAL" | "ALERTS" | "UPDATES" | "ALL";
  onOpenDossier?: (mod: any) => void;
  onNavigateToBlueprints?: () => void;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const showImages = useStore((state) => state.showImages);
  const {
    stagingDraftItems,
    setStagingDraftItems,
    stagingDraftRemovedItems,
    toggleModInStagingDraft,
    toggleRemoveModInStagingDraft,
    setStagingDraftMode,
    setStagingDraftName,
    setStagingTargetDesktopBlueprint,
  } = useModalStore(
    useShallow((s) => ({
      stagingDraftItems: s.stagingDraftItems,
      setStagingDraftItems: s.setStagingDraftItems,
      stagingDraftRemovedItems: s.stagingDraftRemovedItems,
      toggleModInStagingDraft: s.toggleModInStagingDraft,
      toggleRemoveModInStagingDraft: s.toggleRemoveModInStagingDraft,
      setStagingDraftMode: s.setStagingDraftMode,
      setStagingDraftName: s.setStagingDraftName,
      setStagingTargetDesktopBlueprint: s.setStagingTargetDesktopBlueprint,
    }))
  );

  const [filterMode, setFilterMode] = useState<
    "ISSUES" | "CRITICAL" | "ALERTS" | "UPDATES" | "ALL"
  >(initialFilter);
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(80);
  const [selectedBpScope, setSelectedBpScope] = useState<string>(() => {
    return localStorage.getItem("sanctuary_mod_alerts_bp_scope") || "ACTIVE";
  });
  const [equipFilter, setEquipFilter] = useState<"ALL" | "IN_BP" | "NOT_IN_BP">("ALL");

  useEffect(() => {
    if (isOpen) {
      setFilterMode(initialFilter);
      setSearchQuery("");
      setVisibleCount(80);
    }
  }, [isOpen, initialFilter]);

  const desktopBlueprints = useMemo(
    () => (Array.isArray(snapshot?.desktopBlueprints) ? snapshot!.desktopBlueprints! : []),
    [snapshot]
  );

  const resolvedTargetBp = useMemo(() => {
    if (desktopBlueprints.length === 0) return null;
    if (selectedBpScope && selectedBpScope !== "ACTIVE" && selectedBpScope !== "ALL_VAULT") {
      const found = desktopBlueprints.find(
        (b) => b.name.toLowerCase() === selectedBpScope.toLowerCase()
      );
      if (found) return found;
    }
    return (
      desktopBlueprints.find((b) => b.isActive) ||
      desktopBlueprints.find(
        (b) =>
          snapshot?.activeBlueprintName &&
          b.name.toLowerCase() === snapshot.activeBlueprintName.toLowerCase()
      ) ||
      desktopBlueprints[0] ||
      null
    );
  }, [desktopBlueprints, selectedBpScope, snapshot?.activeBlueprintName]);

  const targetBpName =
    resolvedTargetBp?.name ||
    snapshot?.activeBlueprintName ||
    t("staging_mode_blueprint", "Curated {Blueprint}");

  const targetBpModKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!resolvedTargetBp) return keys;
    const bpArts = Array.isArray(resolvedTargetBp.artifacts) ? resolvedTargetBp.artifacts : [];
    bpArts.forEach((a: any) => {
      if (a?.dbId) keys.add(`id:${String(a.dbId).toLowerCase()}`);
      if (a?.hash) keys.add(`hash:${String(a.hash).toLowerCase()}`);
      if (a?.name) keys.add(`name:${String(a.name).toLowerCase()}`);
      if (a?.displayName) keys.add(`name:${String(a.displayName).toLowerCase()}`);
    });
    return keys;
  }, [resolvedTargetBp]);

  const isArtifactInTargetBp = (art: any): boolean => {
    if (targetBpModKeys.size === 0) {
      return Boolean(art?.isEquipped ?? true);
    }
    const id = art?.dbId ? `id:${String(art.dbId).toLowerCase()}` : "";
    const hash = art?.hash ? `hash:${String(art.hash).toLowerCase()}` : "";
    const name = art?.name ? `name:${String(art.name).toLowerCase()}` : "";
    const display = art?.displayName ? `name:${String(art.displayName).toLowerCase()}` : "";
    return Boolean(
      (id && targetBpModKeys.has(id)) ||
        (hash && targetBpModKeys.has(hash)) ||
        (name && targetBpModKeys.has(name)) ||
        (display && targetBpModKeys.has(display))
    );
  };

  const rawCriticalItems = useMemo(() => {
    if (Array.isArray(snapshot?.criticalArtifacts)) {
      return snapshot!.criticalArtifacts!.map((a) => ({
        ...a,
        isBroken: true,
        alertType: "critical" as const,
        needsAttention: true,
      }));
    }
    const list = enrichedArtifacts.filter(
      (a) => a.alertType === "critical" || a.isBroken
    );
    return typeof snapshot?.criticalCount === "number"
      ? list.slice(0, snapshot.criticalCount)
      : list;
  }, [snapshot, enrichedArtifacts]);

  const rawAlertItems = useMemo(() => {
    if (Array.isArray(snapshot?.alertArtifacts)) {
      return snapshot!.alertArtifacts!.map((a) => ({
        ...a,
        isBroken: false,
        alertType: "alert" as const,
        needsAttention: true,
      }));
    }
    const list = enrichedArtifacts.filter(
      (a) =>
        a.alertType === "alert" ||
        (!a.isBroken &&
          String(a.status || "").toLowerCase().includes("unstable"))
    );
    return typeof snapshot?.alertsCount === "number"
      ? list.slice(0, snapshot.alertsCount)
      : list;
  }, [snapshot, enrichedArtifacts]);

  const rawUpdatesItems = useMemo(() => {
    if (Array.isArray(snapshot?.updateArtifacts)) {
      return snapshot!.updateArtifacts!.map((a) => ({
        ...a,
        hasUpdate: true,
        needsAttention: true,
      }));
    }
    const list = enrichedArtifacts.filter((a) => a.hasUpdate);
    return typeof snapshot?.updatesCount === "number"
      ? list.slice(0, snapshot.updatesCount)
      : list;
  }, [snapshot, enrichedArtifacts]);

  const filterByScope = (list: any[]) => {
    if (
      selectedBpScope === "ALL_VAULT" ||
      selectedBpScope === "ACTIVE" ||
      targetBpModKeys.size === 0
    ) {
      return list;
    }
    return list.filter((item) => isArtifactInTargetBp(item));
  };

  const criticalItems = useMemo(
    () => filterByScope(rawCriticalItems),
    [rawCriticalItems, selectedBpScope, targetBpModKeys]
  );
  const alertItems = useMemo(
    () => filterByScope(rawAlertItems),
    [rawAlertItems, selectedBpScope, targetBpModKeys]
  );
  const updatesItems = useMemo(
    () => filterByScope(rawUpdatesItems),
    [rawUpdatesItems, selectedBpScope, targetBpModKeys]
  );

  const issueItemsToYeet = useMemo(() => {
    const seen = new Set<string>();
    const combined: any[] = [];
    const source =
      filterMode === "CRITICAL"
        ? criticalItems
        : filterMode === "ALERTS"
          ? alertItems
          : [...criticalItems, ...alertItems];
    source.forEach((item) => {
      const k = String(item.dbId || item.hash || item.name || "").toLowerCase();
      if (k && !seen.has(k)) {
        seen.add(k);
        combined.push(item);
      }
    });
    return combined;
  }, [criticalItems, alertItems, filterMode]);

  const attentionItems = useMemo(() => {
    const seen = new Set<string>();
    const combined: any[] = [];
    [...criticalItems, ...alertItems, ...updatesItems].forEach((item) => {
      const k = String(item.dbId || item.hash || item.name || "").toLowerCase();
      if (k && !seen.has(k)) {
        seen.add(k);
        combined.push(item);
      }
    });
    return combined;
  }, [criticalItems, alertItems, updatesItems]);

  const isCustomBpScope =
    selectedBpScope !== "ALL_VAULT" &&
    selectedBpScope !== "ACTIVE" &&
    targetBpModKeys.size > 0;

  const displayVaultCount = snapshot?.vaultCount ?? enrichedArtifacts.length;
  const displayCriticalCount = isCustomBpScope
    ? criticalItems.length
    : (snapshot?.criticalCount ?? criticalItems.length);
  const displayAlertsCount = isCustomBpScope
    ? alertItems.length
    : (snapshot?.alertsCount ?? alertItems.length);
  const displayUpdatesCount = isCustomBpScope
    ? updatesItems.length
    : (snapshot?.updatesCount ?? updatesItems.length);

  const filteredItems = useMemo(() => {
    let base = enrichedArtifacts;
    if (filterMode === "CRITICAL") {
      base = criticalItems;
    } else if (filterMode === "ALERTS") {
      base = alertItems;
    } else if (filterMode === "UPDATES") {
      base = updatesItems;
    } else if (filterMode === "ISSUES") {
      base = attentionItems.length > 0 ? attentionItems : enrichedArtifacts;
    }
    if (equipFilter === "IN_BP") {
      base = base.filter((a) => isArtifactInTargetBp(a));
    } else if (equipFilter === "NOT_IN_BP") {
      base = base.filter((a) => !isArtifactInTargetBp(a));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      base = base.filter(
        (a) =>
          String(a.displayName || a.name || "").toLowerCase().includes(q) ||
          String(a.author || "").toLowerCase().includes(q)
      );
    }
    return base;
  }, [
    enrichedArtifacts,
    criticalItems,
    alertItems,
    updatesItems,
    attentionItems,
    filterMode,
    equipFilter,
    targetBpModKeys,
    searchQuery,
  ]);

  const isSingleModStaged = (mod: any) => {
    const targetId = String(mod.id || mod.dbId || mod.hash || mod.name || "");
    const targetHash = String(mod.hash || "");
    const targetName = String(mod.name || mod.displayName || "").toLowerCase();
    return (stagingDraftItems || []).some(
      (item: any) =>
        (targetId && String(item.id) === targetId) ||
        (targetHash && item.hash && String(item.hash) === targetHash) ||
        (targetName && String(item.name || "").toLowerCase() === targetName)
    );
  };

  const isSingleModRemoved = (mod: any) => {
    const targetId = String(mod.id || mod.dbId || mod.hash || mod.name || "");
    const targetHash = String(mod.hash || "");
    const targetName = String(mod.name || mod.displayName || "").toLowerCase();
    return (stagingDraftRemovedItems || []).some(
      (item: any) =>
        (targetId && String(item.id) === targetId) ||
        (targetHash && item.hash && String(item.hash) === targetHash) ||
        (targetName && String(item.name || "").toLowerCase() === targetName)
    );
  };

  const handleYeetSingleMod = (art: any) => {
    setStagingDraftMode("blueprint");
    if (targetBpName) {
      setStagingDraftName(targetBpName);
      setStagingTargetDesktopBlueprint(targetBpName);
    }
    toggleRemoveModInStagingDraft({
      id: art.dbId || art.hash || art.name,
      dbId: art.dbId,
      hash: art.hash,
      name: art.name,
      displayName: art.displayName || art.name,
      author: art.author,
      version: art.version,
      category_override: art.category,
    });
  };

  const handleYeetAllIssues = () => {
    if (issueItemsToYeet.length === 0) return;
    setStagingDraftMode("blueprint");
    if (targetBpName) {
      setStagingDraftName(targetBpName);
      setStagingTargetDesktopBlueprint(targetBpName);
    }
    let count = 0;
    issueItemsToYeet.forEach((art) => {
      if (!isSingleModRemoved(art)) {
        toggleRemoveModInStagingDraft({
          id: art.dbId || art.hash || art.name,
          dbId: art.dbId,
          hash: art.hash,
          name: art.name,
          displayName: art.displayName || art.name,
          author: art.author,
          version: art.version,
          category_override: art.category,
        });
        count++;
      }
    });
    useStore
      .getState()
      .pushStatus(
        t(
          "staging_radar_yeeted_all_toast",
          "Marked {0} {mods} for removal from {Blueprint}!"
        ).replace("{0}", String(count || issueItemsToYeet.length)),
        "info"
      );
    if (onNavigateToBlueprints) {
      onClose();
      onNavigateToBlueprints();
    }
  };

  const handleStageSingleMod = async (art: any) => {
    setStagingDraftMode("blueprint");
    if (targetBpName) {
      setStagingDraftName(targetBpName);
      setStagingTargetDesktopBlueprint(targetBpName);
    }
    toggleModInStagingDraft({
      id: art.dbId || art.hash,
      dbId: art.dbId,
      hash: art.hash,
      name: art.name,
      displayName: art.displayName || art.name,
      author: art.author,
      url: art.url,
      version: art.newVersion || art.version,
      category_override: art.category,
    });
    const latestItems = useModalStore.getState().stagingDraftItems || [];
    if (latestItems.length > 0) {
      const { mergedItems } = await resolvePayloadDependencies(latestItems);
      setStagingDraftItems(
        mergedItems.map((item, idx) => ({ ...item, load_order_index: idx }))
      );
    }
  };

  const handleStageAllUpdates = () => {
    if (updatesItems.length === 0) return;
    setStagingDraftMode("blueprint");
    if (targetBpName) {
      setStagingDraftName(targetBpName);
      setStagingTargetDesktopBlueprint(targetBpName);
    }
    let added = 0;
    updatesItems.forEach((art) => {
      if (!isSingleModStaged(art)) {
        toggleModInStagingDraft({
          id: art.dbId || art.hash,
          dbId: art.dbId,
          hash: art.hash,
          name: art.name,
          displayName: art.displayName || art.name,
          author: art.author,
          url: art.url,
          version: art.newVersion || art.version,
          category_override: art.category,
        });
        added++;
      }
    });
    useStore
      .getState()
      .pushStatus(
        t(
          "staging_radar_staged_all_toast",
          "Added {0} {mod} updates to your staging queue!"
        ).replace("{0}", String(added || updatesItems.length)),
        "success"
      );
    if (onNavigateToBlueprints) {
      onClose();
      onNavigateToBlueprints();
    }
  };

  if (!isOpen) return null;

  const heroVariant =
    displayCriticalCount > 0
      ? "danger"
      : displayAlertsCount > 0 || displayUpdatesCount > 0
        ? "warning"
        : "success";
  const heroIcon =
    displayCriticalCount > 0
      ? t("icon_gpp_bad", "gpp_bad")
      : displayAlertsCount > 0
        ? t("icon_warning_amber", "warning_amber")
        : displayUpdatesCount > 0
          ? t("icon_update", "update")
          : t("icon_verified", "verified");

  return createPortal(
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("staging_radar_hero_title", "My {Vault} Patch Radar")}
      subtitle={
        snapshot
          ? `${displayVaultCount} ${t("term_mods", "Items")} • ${t(
              "staging_radar_last_synced",
              "Synced {0}"
            ).replace("{0}", new Date(snapshot.syncedAt).toLocaleDateString())}`
          : t("staging_radar_empty_title", "No Desktop {Vault} Synced Yet")
      }
      icon={t("icon_radar", "radar")}
      widthClass="w-[94vw] md:w-[820px] lg:w-[880px]"
      backdropZ="z-[100000]"
      panelZ="z-[100001]"
    >
      <div className="flex flex-col gap-4 pb-10">
        {!snapshot ? (
          <EmptyState
            icon={t("icon_radar", "radar")}
            title={t("staging_radar_empty_title", "No Desktop {Vault} Synced Yet")}
            subtitle={t(
              "staging_radar_empty_desc",
              "Sign in on your Windows PC or Steam Deck and run a Radar Sweep to sync your encrypted {Vault} DNA snapshot."
            )}
          />
        ) : (
          <>
            <SidePanelHeroCard
              icon={heroIcon}
              overline={t("staging_radar_hero_title", "My {Vault} Patch Radar")}
              title={
                selectedBpScope === "ALL_VAULT"
                  ? t("filter_all_vault_scope", "All {Vault}")
                  : targetBpName
              }
              description={t(
                "staging_radar_summary_context",
                "Monitoring {0} installed {mods} from your desktop {Vault} — {1} updates available, {2} broken in patch, and {3} verified stable. Select any {mod} to inspect its Dossier or stage updates to your desktop."
              )
                .replace("{0}", String(displayVaultCount))
                .replace("{1}", String(displayUpdatesCount))
                .replace("{2}", String(displayCriticalCount))
                .replace(
                  "{3}",
                  String(
                    Math.max(
                      0,
                      displayVaultCount -
                        displayCriticalCount -
                        displayAlertsCount -
                        displayUpdatesCount
                    )
                  )
                )}
              badge={
                attentionItems.length === 0
                  ? t("sys_stable", "System Stable")
                  : `${attentionItems.length} ${t("staging_radar_filter_issues", "Needs Attention")}`
              }
              badgeIcon={heroIcon}
              variant={heroVariant}
            >
              <div className="flex flex-wrap items-center justify-end gap-2 ml-auto w-full pt-1">
                {updatesItems.length > 0 &&
                  filterMode !== "CRITICAL" &&
                  filterMode !== "ALERTS" && (
                    <ActionButton
                      variant="accent"
                      icon={t("icon_playlist_add", "playlist_add")}
                      label={t(
                        "staging_radar_stage_all_btn",
                        "Stage All Updates ({0})"
                      ).replace("{0}", String(updatesItems.length))}
                      onClick={handleStageAllUpdates}
                    />
                  )}

                {issueItemsToYeet.length > 0 &&
                  (filterMode === "CRITICAL" ||
                    filterMode === "ALERTS" ||
                    updatesItems.length === 0) && (
                    <ActionButton
                      variant="danger"
                      icon={t("icon_remove_circle_outline", "remove_circle_outline")}
                      label={t(
                        "staging_radar_yeet_all_btn",
                        "{Remove} All Issues ({0})"
                      ).replace("{0}", String(issueItemsToYeet.length))}
                      onClick={handleYeetAllIssues}
                    />
                  )}
              </div>
            </SidePanelHeroCard>

            <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-4 gap-2.5">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_gpp_bad", "gpp_bad")}
                label={t("crit_fail", "Critical Failures")}
                number={displayCriticalCount}
                isActive={filterMode === "CRITICAL"}
                onClick={() => setFilterMode("CRITICAL")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_warning_amber", "warning_amber")}
                label={t("system_alerts_title", "System Alerts")}
                number={displayAlertsCount}
                isActive={filterMode === "ALERTS"}
                onClick={() => setFilterMode("ALERTS")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_update", "update")}
                label={t("updates_avail", "Updates Available")}
                number={displayUpdatesCount}
                isActive={filterMode === "UPDATES"}
                onClick={() => setFilterMode("UPDATES")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_account_balance", "account_balance")}
                label={t("vault_title", "Your {Vault}")}
                number={displayVaultCount}
                isActive={filterMode === "ALL"}
                onClick={() => setFilterMode("ALL")}
              />
            </SidePanelFilterBar>

            <ActionPill
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              searchPlaceholder={t("search_ph", "Search {mods}...")}
              primaryPopover={{
                icon: t("icon_tune", "tune"),
                label: t("filters", "Filters"),
                content: (
                  <div className="flex flex-col gap-4 w-64 sm:w-72">
                    {desktopBlueprints.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-60 px-2">
                          {t("filter_blueprint_scope", "{Blueprint} Scope")}
                        </span>
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBpScope("ALL_VAULT");
                              localStorage.setItem("sanctuary_mod_alerts_bp_scope", "ALL_VAULT");
                            }}
                            className={`px-3 py-2 rounded-xl text-left text-xs font-bold transition-all flex items-center justify-between cursor-pointer ${
                              selectedBpScope === "ALL_VAULT"
                                ? "bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                                : "text-[var(--text)] opacity-70 hover:opacity-100 hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] border border-transparent"
                            }`}
                          >
                            <span>{t("filter_all_vault_scope", "All {Vault}")}</span>
                            {selectedBpScope === "ALL_VAULT" && (
                              <span className="material-symbols-outlined !text-[14px]">
                                {t("icon_check", "check")}
                              </span>
                            )}
                          </button>
                          {desktopBlueprints.map((bp) => {
                            const isSelected =
                              selectedBpScope.toLowerCase() === bp.name.toLowerCase() ||
                              (selectedBpScope === "ACTIVE" && bp.isActive);
                            return (
                              <button
                                key={bp.name}
                                type="button"
                                onClick={() => {
                                  setSelectedBpScope(bp.name);
                                  localStorage.setItem("sanctuary_mod_alerts_bp_scope", bp.name);
                                }}
                                className={`px-3 py-2 rounded-xl text-left text-xs font-bold transition-all flex items-center justify-between gap-2 cursor-pointer ${
                                  isSelected
                                    ? "bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                                    : "text-[var(--text)] opacity-70 hover:opacity-100 hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] border border-transparent"
                                }`}
                              >
                                <span className="truncate">{bp.name}</span>
                                <span className="text-[10px] opacity-65 shrink-0">
                                  {bp.modsCount}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-60 px-2">
                        {t("filter_status", "Filter Status")}
                      </span>
                      <div className="flex flex-col gap-1">
                        {[
                          { id: "ALL" as const, label: t("filter_all", "All") },
                          {
                            id: "IN_BP" as const,
                            label: t("filter_in_blueprint", "In {Blueprint}"),
                          },
                          {
                            id: "NOT_IN_BP" as const,
                            label: t("filter_not_in_blueprint", "Not in {Blueprint}"),
                          },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setEquipFilter(opt.id)}
                            className={`px-3 py-2 rounded-xl text-left text-xs font-bold transition-all flex items-center justify-between cursor-pointer ${
                              equipFilter === opt.id
                                ? "bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                                : "text-[var(--text)] opacity-70 hover:opacity-100 hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] border border-transparent"
                            }`}
                          >
                            <span>{opt.label}</span>
                            {equipFilter === opt.id && (
                              <span className="material-symbols-outlined !text-[14px]">
                                {t("icon_check", "check")}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ),
              }}
            />

            <UniversalGroup
              title={`${
                filterMode === "CRITICAL"
                  ? t("crit_fail", "Critical Failures")
                  : filterMode === "ALERTS"
                    ? t("system_alerts_title", "System Alerts")
                    : filterMode === "UPDATES"
                      ? t("updates_avail", "Updates Available")
                      : filterMode === "ISSUES"
                        ? t("staging_radar_filter_issues", "Needs Attention")
                        : t("vault_title", "Your {Vault}")
              } (${filteredItems.length})`}
              icon={t("icon_radar", "radar")}
            >
              {filteredItems.length === 0 ? (
                <EmptyState
                  icon={t("icon_check_circle", "check_circle")}
                  title={t("no_results", "No matching {mods} found.")}
                  minHeightClass="min-h-[160px]"
                  className="py-6"
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                  {filteredItems.slice(0, visibleCount).map((art, idx) => {
                    const staged = isSingleModStaged(art);
                    const markedForRemoval = isSingleModRemoved(art);
                    const inBp = isArtifactInTargetBp(art);
                    const shouldOfferYeet =
                      art.isBroken ||
                      art.alertType === "alert" ||
                      filterMode === "CRITICAL" ||
                      filterMode === "ALERTS" ||
                      (filterMode === "ALL" && inBp && !art.hasUpdate);

                    const rawFormatted = formatDisplayName(art.displayName || art.name);
                    const cleanTitle =
                      formatCleanModTitle(rawFormatted) || rawFormatted || art.name;
                    const knownAuthorRaw = resolveKnownAuthor(art, "");
                    const cleanAuthor = knownAuthorRaw
                      ? formatCleanModTitle(knownAuthorRaw)
                      : t("unknown_mason", "Unknown {Mason}");
                    const cleanVer = art.version
                      ? String(art.version).replace(/^v\.?/i, "").trim()
                      : "";
                    const hasValidVer =
                      cleanVer.length > 0 &&
                      !["local", "unknown", "null"].includes(cleanVer.toLowerCase());
                    const cleanNewVer = art.newVersion
                      ? String(art.newVersion).replace(/^v\.?/i, "").trim()
                      : "";

                    const subtitleParts: string[] = [cleanAuthor];
                    if (art.moduleCount && art.moduleCount > 1) {
                      subtitleParts.push(
                        `${art.moduleCount} ${t("badge_modules_count", "Modules")}`
                      );
                    }
                    if (art.hasUpdate && cleanNewVer) {
                      subtitleParts.push(
                        hasValidVer ? `v${cleanVer} → v${cleanNewVer}` : `↑ v${cleanNewVer}`
                      );
                    } else if (hasValidVer) {
                      subtitleParts.push(`v${cleanVer}`);
                    }
                    if (filterMode === "ALL" && inBp) {
                      subtitleParts.push(t("filter_in_blueprint", "In {Blueprint}"));
                    }

                    const rawReason = String(art.alertReason || art.status_reason || "").trim();
                    const lowReason = rawReason.toLowerCase();
                    const alertCat = String(art.alertCategory || "").toLowerCase();
                    const compatVers = Array.isArray(art.compatibleVersions)
                      ? art.compatibleVersions.filter(Boolean)
                      : [];
                    const liveGameVer = String(snapshot?.gameVersion || "")
                      .replace(/^v\.?/i, "")
                      .trim();

                    let chipIcon = t("icon_verified", "verified");
                    let chipLabel = t("status_stable", "Stable");
                    let chipColor = "text-[var(--success)]";
                    let cardStatusColor = "success";
                    let reasonLine = rawReason;
                    let tooltipDetail = rawReason;

                    if (art.isBroken) {
                      cardStatusColor = "danger";
                      chipColor = "text-[var(--danger)]";
                      if (
                        alertCat === "missing_deps" ||
                        lowReason.startsWith("required:") ||
                        lowReason.includes("dependency")
                      ) {
                        chipIcon = t("icon_extension", "extension");
                        chipLabel = t("badge_missing_dep", "Missing Dependency");
                      } else if (
                        alertCat === "missing_dlc" ||
                        lowReason.includes("missing dlc")
                      ) {
                        chipIcon = t("icon_currency_exchange", "currency_exchange");
                        chipLabel = t("missing_dlc", "Missing DLC");
                      } else if (
                        alertCat === "version_mismatch" ||
                        lowReason.includes("version mismatch") ||
                        (compatVers.length > 0 && !rawReason)
                      ) {
                        chipIcon = t("icon_sports_esports", "sports_esports");
                        chipLabel = t("modal_version_mismatch", "Version Mismatch");
                        if (!reasonLine && compatVers.length > 0) {
                          reasonLine = liveGameVer
                            ? `${t("installed", "Installed")}: v${liveGameVer} • ${t("tooltip_required", "Required:")} ${compatVers.join(", ")}`
                            : `${t("tooltip_required", "Required:")} ${compatVers.join(", ")}`;
                        }
                      } else {
                        chipIcon = t("icon_gpp_bad", "gpp_bad");
                        chipLabel = t("staging_radar_broken_count", "Broken in Patch");
                      }
                      tooltipDetail =
                        reasonLine ||
                        (liveGameVer
                          ? t(
                              "companion_broken_patch_tooltip",
                              "Flagged incompatible with synced desktop build v{0}. Click to inspect Dossier or queue removal."
                            ).replace("{0}", liveGameVer)
                          : t(
                              "corrupted_default_tooltip",
                              "Flagged broken or incompatible. Open {Mod} Metadata to view issue details."
                            ));
                    } else if (art.alertType === "alert") {
                      cardStatusColor = "warning";
                      chipColor = "text-[var(--warning)]";
                      chipIcon = t("icon_warning_amber", "warning_amber");
                      chipLabel = t("label_unstable", "Unstable");
                      tooltipDetail =
                        reasonLine ||
                        t(
                          "unstable_default_tooltip",
                          "Reported minor glitches or conditional issues. Click to inspect Dossier."
                        );
                    } else if (art.hasUpdate) {
                      cardStatusColor = "warning";
                      chipColor = "text-[var(--warning)]";
                      chipIcon = t("icon_update", "update");
                      chipLabel = cleanNewVer
                        ? `${t("btn_update", "Update")} v${cleanNewVer}`
                        : t("updates_avail", "Update Available");
                      if (!reasonLine && cleanNewVer) {
                        reasonLine = hasValidVer
                          ? `${t("installed", "Installed")}: v${cleanVer} → v${cleanNewVer}`
                          : `${t("btn_update", "Update")}: v${cleanNewVer}`;
                      }
                      tooltipDetail = t(
                        "companion_stage_update_tooltip",
                        "Stage this update from Web / Pocket so your desktop rig installs it automatically."
                      );
                    } else {
                      tooltipDetail = t(
                        "companion_stable_tooltip",
                        "Verified compatible with your synced desktop {Blueprint}."
                      );
                    }

                    const cardImage =
                      showImages &&
                      (art.imageUrl || art.image_url) &&
                      String(art.imageUrl || art.image_url) !== "null"
                        ? art.imageUrl || art.image_url
                        : undefined;

                    const openCompanionDossier = () => {
                      const knownAuthor = resolveKnownAuthor(art, "");
                      onOpenDossier?.({
                        ...art,
                        id: art.dbId || art.hash || art.name,
                        dbId: art.dbId,
                        status: art.isBroken ? "broken" : art.status || "stable",
                        author: knownAuthor || art.author || "",
                        master_author: knownAuthor || art.author || "",
                        category_override: art.category || "",
                        isNexusView: true,
                      });
                    };

                    return (
                      <UniversalCard
                        key={`${art.hash || art.name}_${idx}`}
                        layout="vertical-compact"
                        isGhosted={markedForRemoval}
                        title={cleanTitle}
                        subtitle={subtitleParts.join(" • ")}
                        description={
                          reasonLine ? (
                            <span className="relative inline-block w-full cursor-help">
                              <span>{reasonLine}</span>
                              <HoverTooltip
                                title={chipLabel}
                                subtitle={tooltipDetail}
                                variant={
                                  art.isBroken
                                    ? "danger"
                                    : art.alertType === "alert" || art.hasUpdate
                                      ? "warning"
                                      : "default"
                                }
                              />
                            </span>
                          ) : undefined
                        }
                        image={cardImage}
                        icon={getModIcon(art, activeGameSchema, t)}
                        statusColor={cardStatusColor}
                        onClick={openCompanionDossier}
                        onContextMenu={(e) => {
                          const items: SanctuaryContextMenuItem[] = [
                            {
                              label: `${t("btn_inspect", "Inspect {Mod}")}: ${cleanTitle}`,
                              icon: t("icon_open_in_new", "open_in_new"),
                              onClick: openCompanionDossier,
                            },
                          ];
                          if (art.hasUpdate || !shouldOfferYeet) {
                            items.push({
                              label: staged
                                ? t("staging_btn_staged", "Staged")
                                : t("nexus_btn_stage_compact", "Stage to Desktop"),
                              icon: staged
                                ? t("icon_playlist_add_check", "playlist_add_check")
                                : t("icon_playlist_add", "playlist_add"),
                              dividerBefore: true,
                              onClick: () => void handleStageSingleMod(art),
                            });
                          }
                          if (shouldOfferYeet) {
                            items.push({
                              label: markedForRemoval
                                ? t("staging_badge_removing", "Queued to {Remove}")
                                : t("btn_remove", "{Remove}"),
                              icon: markedForRemoval
                                ? t("icon_undo", "undo")
                                : t("icon_remove_circle_outline", "remove_circle_outline"),
                              variant: "danger",
                              dividerBefore: true,
                              onClick: () => handleYeetSingleMod(art),
                            });
                          }
                          openSanctuaryContextMenu(e, items);
                        }}
                        imageOverlay={
                          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 max-w-[84%] pointer-events-auto">
                            <span className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
                              <span className={`material-symbols-outlined !text-[12px] shrink-0 ${chipColor}`}>
                                {chipIcon}
                              </span>
                              <span className={`truncate ${chipColor}`}>{chipLabel}</span>
                              <HoverTooltip
                                title={chipLabel}
                                subtitle={tooltipDetail}
                                variant={
                                  art.isBroken
                                    ? "danger"
                                    : art.alertType === "alert" || art.hasUpdate
                                      ? "warning"
                                      : "default"
                                }
                              />
                            </span>
                          </div>
                        }
                        footer={
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span
                              className={`text-[11px] font-semibold truncate ${
                                markedForRemoval
                                  ? "text-[var(--danger)]"
                                  : staged
                                    ? "text-[var(--accent)]"
                                    : "text-[var(--subtext)]"
                              }`}
                            >
                              {markedForRemoval
                                ? t("staging_badge_removing", "Queued to {Remove}")
                                : staged
                                  ? t("staging_btn_staged", "Staged")
                                  : art.hasUpdate && cleanNewVer
                                    ? `${t("updates_avail", "Update Ready")} • v${cleanNewVer}`
                                    : chipLabel}
                            </span>

                            <span className="relative text-[11px] font-bold text-[var(--subtext)] group-hover/card:text-[var(--accent)] flex items-center gap-1 transition-colors shrink-0 ml-auto">
                              <span>{t("inspect", "Inspect")}</span>
                              <span className="material-symbols-outlined !text-[14px]">
                                {t("icon_arrow_forward", "arrow_forward")}
                              </span>
                              <HoverTooltip
                                title={`${t("btn_inspect", "Inspect {Mod}")}: ${cleanTitle}`}
                                subtitle={tooltipDetail}
                              />
                            </span>
                          </div>
                        }
                      />
                    );
                  })}

                  {filteredItems.length > visibleCount && (
                    <button
                      type="button"
                      onClick={() => setVisibleCount((prev) => prev + 100)}
                      className="col-span-full w-full py-3 mt-1 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] rounded-2xl text-[10px] font-black uppercase tracking-widest text-[var(--text)] flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <span className="material-symbols-outlined !text-[16px]">
                        {t("icon_expand_more", "expand_more")}
                      </span>
                      {t("load_more_artifacts", "Load More {Mods}")} (
                      {filteredItems.length - visibleCount})
                    </button>
                  )}
                </div>
              )}
            </UniversalGroup>
          </>
        )}
      </div>
    </SidePanel>,
    document.body
  );
}

