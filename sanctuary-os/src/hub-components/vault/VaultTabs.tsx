import React from 'react';
import { HoverTabDrawer, VerticalTabButton, DashboardStatTile, isVersionMatch, isVaultArtifactVisible } from "../../shared";
import { StatTileCarousel } from "../SharedCommandScreenLayout";
import { useStore } from "../../store";

export const VaultTabs = React.memo(function VaultTabs({ t, equipFilter, setEquipFilter, vaultTabCounts, equippedDisplayMods, displayModList, selectedVersion }: any) {
  const activeGameSchema = useStore((state: any) => state.activeGameSchema);
  const { totalCount, allCount, equippedCount, unequippedCount, archiveCount } = React.useMemo(() => {
    if (vaultTabCounts) {
      return {
        totalCount: vaultTabCounts.total ?? 0,
        allCount: vaultTabCounts.all ?? 0,
        equippedCount: vaultTabCounts.equipped ?? 0,
        unequippedCount: vaultTabCounts.unequipped ?? 0,
        archiveCount: vaultTabCounts.archives ?? 0,
      };
    }

    const list = displayModList || [];
    const virtualFolderIds = new Set<string>();
    list.forEach((v: any) => {
      if (v?.isVirtual && v.dbId) {
        virtualFolderIds.add(String(v.dbId));
      }
    });

    let baseCount = 0;
    let archive = 0;

    for (let i = 0; i < list.length; i++) {
      const mod = list[i];
      if (!mod) continue;
      if (!mod.isVirtual && mod.name && !isVaultArtifactVisible(mod.name, activeGameSchema)) continue;
      const modNameUpper = String(mod.displayName || mod.meta_name || mod.name || mod.title || "").toUpperCase().trim();
      const baseModName = modNameUpper.split(/[\\/]/).pop()?.replace(/\.[^/.]+$/, "") || modNameUpper;
      if (baseModName === "FILTERS") continue;

      if (!mod.isVirtual) {
        const folderExists =
          (mod.familyId && virtualFolderIds.has(String(mod.familyId))) ||
          (mod.setId && virtualFolderIds.has(String(mod.setId)));
        if (folderExists) continue;
      }

      baseCount++;

      if (selectedVersion && selectedVersion !== "") {
        if (!(mod.isVirtual && mod.isLocalOverride && (!mod.flavors || mod.flavors.length === 0))) {
          let modGameVersions: string[] = [];
          if (mod.isVirtual) {
            modGameVersions = Array.from(new Set((mod.flavors || []).flatMap((f: any) => {
              const v = f.compatible_versions;
              if (!v) return [];
              if (typeof v === 'string') return v.split(',').map((s: string) => s.trim()).filter(Boolean);
              return Array.isArray(v) ? v : [];
            }))).filter(Boolean) as string[];
          } else {
            const v = mod.compatible_versions;
            if (typeof v === 'string') {
              modGameVersions = v.split(',').map((s: string) => s.trim()).filter(Boolean);
            } else {
              modGameVersions = Array.isArray(v) ? v : [];
            }
          }
          if (modGameVersions.length > 0 && !isVersionMatch(modGameVersions, selectedVersion)) {
            archive++;
          }
        }
      }
    }

    const all = Math.max(0, baseCount - archive);
    const eq = Math.min(all, equippedDisplayMods?.length || 0);
    return {
      totalCount: baseCount,
      allCount: all,
      equippedCount: eq,
      unequippedCount: Math.max(0, all - eq),
      archiveCount: archive,
    };
  }, [vaultTabCounts, displayModList, selectedVersion, equippedDisplayMods, activeGameSchema]);

  const [optimisticTab, setOptimisticTab] = React.useState<string>(equipFilter);
  React.useEffect(() => {
    setOptimisticTab(equipFilter);
  }, [equipFilter]);

  const handleSelectTab = React.useCallback(
    (nextTab: string) => {
      if (nextTab === optimisticTab && nextTab === equipFilter) return;
      setOptimisticTab(nextTab);
      const scroller = document.getElementById("sanctuary-main-scroll");
      if (scroller && scroller.scrollTop > 0) {
        scroller.scrollTop = 0;
      }
      React.startTransition(() => {
        setEquipFilter(nextTab);
      });
    },
    [optimisticTab, equipFilter, setEquipFilter]
  );

  return (
    <>
      <div className="md:hidden">
        <HoverTabDrawer title={t("vault_title", "Your {Vault}")}>
          <VerticalTabButton id="OVERVIEW" icon={t("icon_space_dashboard", "space_dashboard")} label={t("tab_overview", "Overview")} activeTab={optimisticTab} setTab={handleSelectTab} />
          <VerticalTabButton id="ALL" icon={t("icon_inventory_2", "inventory_2")} label={t("term_vault", "{Vault}")} activeTab={optimisticTab} setTab={handleSelectTab} />
          <VerticalTabButton id="EQUIPPED" icon={t("icon_check_circle", "check_circle")} label={t("filter_equipped", "In {Blueprint}")} activeTab={optimisticTab} setTab={handleSelectTab} />
          <VerticalTabButton id="UNEQUIPPED" icon={t("icon_cancel", "cancel")} label={t("filter_unequipped", "Not Equipped")} activeTab={optimisticTab} setTab={handleSelectTab} />
          <VerticalTabButton id="ARCHIVES" icon={t("icon_archive", "archive")} label={t("filter_archives", "Archives")} activeTab={optimisticTab} setTab={handleSelectTab} />
        </HoverTabDrawer>
      </div>

      <div className="flex flex-col w-full gap-3 mb-8 md:mb-10">
        <StatTileCarousel>
          <DashboardStatTile variant="tab" icon={t("icon_space_dashboard", "space_dashboard")} label={t("tab_overview", "Overview")} number={totalCount} onClick={() => handleSelectTab("OVERVIEW")} isActive={optimisticTab === "OVERVIEW"} />
          <DashboardStatTile variant="tab" icon={t("icon_inventory_2", "inventory_2")} label={t("term_vault", "{Vault}")} number={allCount} onClick={() => handleSelectTab("ALL")} isActive={optimisticTab === "ALL"} />
          <DashboardStatTile variant="tab" icon={t("icon_check_circle", "check_circle")} label={t("filter_equipped", "In {Blueprint}")} number={equippedCount} onClick={() => handleSelectTab("EQUIPPED")} isActive={optimisticTab === "EQUIPPED"} />
          <DashboardStatTile variant="tab" icon={t("icon_cancel", "cancel")} label={t("filter_unequipped", "Not Equipped")} number={unequippedCount} onClick={() => handleSelectTab("UNEQUIPPED")} isActive={optimisticTab === "UNEQUIPPED"} />
          <DashboardStatTile variant="tab" icon={t("icon_archive", "archive")} label={t("filter_archives", "Archives")} number={archiveCount !== undefined ? archiveCount : ""} onClick={() => handleSelectTab("ARCHIVES")} isActive={optimisticTab === "ARCHIVES"} />
        </StatTileCarousel>
      </div>
    </>
  );
});
