import React, { useState, useMemo, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import {
  ActionButton,
  ActionPill,
  DashboardStatTile,
  EmptyState,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  formatDisplayName,
} from "../shared";
import { ModCard } from "../shared-components/ModCard";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import { resolveModSyncSource } from "../utils/modSyncAndStatus";

export type VaultOverviewDrawerGroup = "vault_alerts" | "missing_lab";
export type VaultAlertsSubTab = "ALL" | "ARCHIVES" | "MISSING_DEPS" | "HYGIENE";
export type MissingLabSubTab = "ALL" | "NEXUS" | "EDGE" | "LOCAL";

export interface VaultOverviewAlertsSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  drawerGroup: VaultOverviewDrawerGroup;
  initialSubTab?: string;
  archiveMods: any[];
  missingDepsMods: any[];
  corruptedMods: any[];
  missingLabMods: any[];
  emptyLocalFolderCount: number;
  onClearEmptyLocalFolders: () => void;
  onOpenVersionPool: () => void;
  onPurgeArchives: () => void;
  onOpenLab: () => void;
  isModEquipped: (mod: any) => boolean;
  onToggleModInSet: (
    mod: any,
    isEquipped: boolean,
    overrideBroken?: boolean,
    keepBoth?: boolean
  ) => void;
  onInspectMod: (mod: any) => void;
  selectedVersion?: string;
  ownedDLC?: string[];
  maskedDLC?: string[];
  anarchyRules?: any;
}

export function VaultOverviewAlertsSidePanel({
  isOpen,
  onClose,
  drawerGroup,
  initialSubTab = "ALL",
  archiveMods,
  missingDepsMods,
  corruptedMods,
  missingLabMods,
  emptyLocalFolderCount,
  onClearEmptyLocalFolders,
  onOpenVersionPool,
  onPurgeArchives,
  onOpenLab,
  isModEquipped,
  onToggleModInSet,
  onInspectMod,
  selectedVersion,
  ownedDLC = [],
  maskedDLC = [],
  anarchyRules,
}: VaultOverviewAlertsSidePanelProps) {
  const { t } = useLexicon();
  const [subTab, setSubTab] = useState<string>(initialSubTab || "ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(36);

  useEffect(() => {
    if (isOpen) {
      setSubTab(initialSubTab || "ALL");
      setSearchQuery("");
      setVisibleLimit(36);
    }
  }, [isOpen, drawerGroup, initialSubTab]);

  useEffect(() => {
    setVisibleLimit(36);
  }, [subTab, searchQuery]);

  const combinedVaultAlertMods = useMemo(() => {
    const map = new Map<string, any>();
    for (const item of [...missingDepsMods, ...corruptedMods, ...archiveMods]) {
      if (!item) continue;
      const key = String(item.hash || item.name || item.dbId || "");
      if (key && !map.has(key)) map.set(key, item);
    }
    return Array.from(map.values());
  }, [archiveMods, missingDepsMods, corruptedMods]);

  const missingLabBySource = useMemo(() => {
    const nexus: any[] = [];
    const edge: any[] = [];
    const local: any[] = [];
    for (const m of missingLabMods) {
      const src = resolveModSyncSource(m);
      if (src === "nexus") nexus.push(m);
      else if (src === "edge") edge.push(m);
      else local.push(m);
    }
    return { nexus, edge, local };
  }, [missingLabMods]);

  const activeSourceList = useMemo(() => {
    if (drawerGroup === "vault_alerts") {
      if (subTab === "ARCHIVES") return archiveMods;
      if (subTab === "MISSING_DEPS") return missingDepsMods;
      if (subTab === "HYGIENE") return corruptedMods;
      return combinedVaultAlertMods;
    }
    if (subTab === "NEXUS") return missingLabBySource.nexus;
    if (subTab === "EDGE") return missingLabBySource.edge;
    if (subTab === "LOCAL") return missingLabBySource.local;
    return missingLabMods;
  }, [
    drawerGroup,
    subTab,
    archiveMods,
    missingDepsMods,
    corruptedMods,
    combinedVaultAlertMods,
    missingLabBySource,
    missingLabMods,
  ]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeSourceList;
    return activeSourceList.filter((m: any) => {
      const title = formatDisplayName(
        m?.displayName || m?.meta_name || m?.name || ""
      ).toLowerCase();
      const raw = String(m?.name || "").toLowerCase();
      const author = String(m?.author || m?.meta_author || "").toLowerCase();
      return title.includes(q) || raw.includes(q) || author.includes(q);
    });
  }, [activeSourceList, searchQuery]);

  const visibleSlice = useMemo(
    () => filteredList.slice(0, visibleLimit),
    [filteredList, visibleLimit]
  );

  const isVaultAlerts = drawerGroup === "vault_alerts";
  const totalVaultAlertsCount =
    combinedVaultAlertMods.length + emptyLocalFolderCount;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={
        isVaultAlerts
          ? t("vault_alerts_title", "{Vault} Alerts")
          : t("vault_missing_lab_title", "Missing {Lab} Reports")
      }
      subtitle={
        isVaultAlerts
          ? t(
              "vault_alerts_row_sub",
              "Cross-backup archive mismatches, missing dependencies, and hygiene across your entire {Vault}."
            )
          : t(
              "vault_missing_lab_sub",
              "Any {mod} across Static Edge, {Nexus}, or Local without a verified {Lab} report."
            )
      }
      icon={
        isVaultAlerts
          ? t("icon_account_balance", "account_balance")
          : t("icon_science", "science")
      }
      iconColorClass={
        isVaultAlerts
          ? missingDepsMods.length > 0 || corruptedMods.length > 0
            ? "text-[var(--danger)]"
            : "text-[var(--warning)]"
          : "text-[var(--warning)]"
      }
      widthClass="w-[95vw] md:w-[980px] lg:w-[1120px]"
      backdropZ="z-[121000]"
      panelZ="z-[121001]"
    >
      <div className="flex flex-col gap-5 mt-2 pb-10 w-full">
        <SidePanelHeroCard
          icon={
            isVaultAlerts
              ? t("icon_inventory_2", "inventory_2")
              : t("icon_biotech", "biotech")
          }
          variant={
            isVaultAlerts
              ? missingDepsMods.length > 0 || corruptedMods.length > 0
                ? "danger"
                : totalVaultAlertsCount > 0
                  ? "warning"
                  : "success"
              : missingLabMods.length > 0
                ? "warning"
                : "success"
          }
          overline={
            isVaultAlerts
              ? t("term_vault", "{Vault}")
              : t("term_lab", "{Lab}")
          }
          title={
            isVaultAlerts
              ? `${totalVaultAlertsCount} ${t("vault_alerts_title", "{Vault} Alerts")}`
              : `${missingLabMods.length} ${t("vault_missing_lab_title", "Missing {Lab} Reports")}`
          }
          description={
            isVaultAlerts
              ? t(
                  "vault_alerts_panel_hero_desc",
                  "Inspect, equip, unequip, or clean up {Vault}-wide items right here without losing your place."
                )
              : t(
                  "vault_missing_lab_desc",
                  "Verify runtime stability in {Lab} to seal local certificates for Static Edge and {Nexus} {mods}."
                )
          }
          badge={
            isVaultAlerts
              ? `${filteredList.length} ${t("term_mods", "{Mods}")}`
              : `${filteredList.length} ${t("unverified", "Unverified")}`
          }
          badgeIcon={
            isVaultAlerts
              ? t("icon_account_balance", "account_balance")
              : t("icon_science", "science")
          }
        >
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isVaultAlerts ? (
              <>
                <ActionButton
                  variant="glass"
                  icon={t("icon_history", "history")}
                  label={t("version_pool_title", "{Mod} Version {Backups}")}
                  onClick={() => {
                    onClose();
                    onOpenVersionPool();
                  }}
                />
                {archiveMods.length > 0 &&
                  (subTab === "ARCHIVES" || subTab === "ALL") && (
                    <ActionButton
                      variant="danger"
                      icon={t("icon_delete_sweep", "delete_sweep")}
                      label={`${t("purge_archives", "Purge Archives")} (${archiveMods.length})`}
                      onClick={() => {
                        onClose();
                        onPurgeArchives();
                      }}
                    />
                  )}
                {emptyLocalFolderCount > 0 && (
                  <ActionButton
                    variant="warning"
                    icon={t("icon_folder_off", "folder_off")}
                    label={`${t("vault_clear_empty_nodes", "Clear Empty Nodes")} (${emptyLocalFolderCount})`}
                    onClick={onClearEmptyLocalFolders}
                  />
                )}
              </>
            ) : (
              <ActionButton
                variant="accent"
                icon={t("icon_science", "science")}
                label={t("open_homestead_lab", "Open {Lab}")}
                onClick={() => {
                  onClose();
                  onOpenLab();
                }}
              />
            )}
          </div>
        </SidePanelHeroCard>

        <SidePanelFilterBar>
          {isVaultAlerts ? (
            <>
              <DashboardStatTile
                variant="filter"
                icon={t("icon_apps", "apps")}
                label={t("filter_all", "All")}
                number={totalVaultAlertsCount}
                isActive={subTab === "ALL"}
                onClick={() => setSubTab("ALL")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_archive", "archive")}
                label={t("filter_archives", "Archives")}
                number={archiveMods.length}
                isActive={subTab === "ARCHIVES"}
                onClick={() => setSubTab("ARCHIVES")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_extension_off", "extension_off")}
                label={t("badge_missing_dep", "Missing Dependency")}
                number={missingDepsMods.length}
                isActive={subTab === "MISSING_DEPS"}
                onClick={() => setSubTab("MISSING_DEPS")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_pest_control", "pest_control")}
                label={t("vault_hygiene_tab", "Corrupted & Hygiene")}
                number={corruptedMods.length + emptyLocalFolderCount}
                isActive={subTab === "HYGIENE"}
                onClick={() => setSubTab("HYGIENE")}
              />
            </>
          ) : (
            <>
              <DashboardStatTile
                variant="filter"
                icon={t("icon_apps", "apps")}
                label={t("filter_all", "All")}
                number={missingLabMods.length}
                isActive={subTab === "ALL"}
                onClick={() => setSubTab("ALL")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_hub", "hub")}
                label={t("badge_source_nexus", "{Nexus}")}
                number={missingLabBySource.nexus.length}
                isActive={subTab === "NEXUS"}
                onClick={() => setSubTab("NEXUS")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_rss_feed", "rss_feed")}
                label={t("badge_source_edge", "Edge")}
                number={missingLabBySource.edge.length}
                isActive={subTab === "EDGE"}
                onClick={() => setSubTab("EDGE")}
              />
              <DashboardStatTile
                variant="filter"
                icon={t("icon_hard_drive", "hard_drive")}
                label={t("badge_source_local", "Local")}
                number={missingLabBySource.local.length}
                isActive={subTab === "LOCAL"}
                onClick={() => setSubTab("LOCAL")}
              />
            </>
          )}
        </SidePanelFilterBar>

        <ActionPill
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          searchPlaceholder={t("search_ph", "Search {mods}...")}
          className="!w-full !max-w-full"
        />

        {isVaultAlerts &&
          (subTab === "ALL" || subTab === "HYGIENE") &&
          emptyLocalFolderCount > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t("icon_delete_sweep", "delete_sweep")}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t("icon_folder_off", "folder_off")}
                badgeLabel={`${emptyLocalFolderCount}`}
                overline={t("local_folders", "Local Folders")}
                title={t("vault_clear_empty_nodes", "Clear Empty Nodes")}
                description={t(
                  "vault_clear_empty_nodes_desc",
                  "Remove empty local folders that contain 0 {mods}."
                )}
                actionIcon={t("icon_delete_sweep", "delete_sweep")}
                actionLabel={t("vault_clear_empty_nodes", "Clear Empty Nodes")}
                onAction={onClearEmptyLocalFolders}
              />
            </div>
          )}

        {filteredList.length === 0 ? (
          <EmptyState
            icon={t("icon_verified", "verified")}
            title={t("registry_no_mods", "No {Mods} Found")}
            subtitle={t(
              "vault_alert_drawer_empty_sub",
              "Zero items require attention in this category."
            )}
            minHeightClass="min-h-[220px]"
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {visibleSlice.map((mod: any, idx: number) => {
                const equipped = isModEquipped(mod);
                return (
                  <ModCard
                    key={`${mod.hash || mod.name || idx}`}
                    layout="compact"
                    compact={true}
                    hideHitBox={true}
                    mod={mod}
                    gameVersion={selectedVersion}
                    ownedDLC={ownedDLC}
                    maskedDLC={maskedDLC}
                    anarchyRules={anarchyRules}
                    isInActiveSet={equipped}
                    onSelect={() => onInspectMod(mod)}
                    onInspectItem={(target: any) => onInspectMod(target)}
                    onToggleSet={(
                      e: React.MouseEvent,
                      overrideBroken = false,
                      keepBoth = false
                    ) => {
                      e.stopPropagation();
                      onToggleModInSet(mod, equipped, overrideBroken, keepBoth);
                    }}
                  />
                );
              })}
            </div>
            {visibleLimit < filteredList.length && (
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 36)}
                className="mx-auto px-5 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-xs font-black uppercase tracking-wider text-[var(--text)] hover:text-[var(--accent)] transition-all cursor-pointer"
              >
                {`${t("btn_load_more", "Load More")} (${
                  filteredList.length - visibleLimit
                })`}
              </button>
            )}
          </div>
        )}
      </div>
    </SidePanel>
  );
}

export default VaultOverviewAlertsSidePanel;
