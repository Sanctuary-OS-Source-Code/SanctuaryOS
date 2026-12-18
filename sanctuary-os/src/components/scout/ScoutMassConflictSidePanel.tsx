import { useMemo, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import {
  ActionButton,
  ActionPill,
  compareVersions,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  stripPriorityTierPrefix,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import ConflictCard, { ConflictLoadOrderInfo } from "../../shared-components/ConflictCard";
import { useVirtualWindow } from "../../hooks/useVirtualWindow";
import { formatReadableModCardName } from "../../utils/conflictEngine";

export type MassConflictLaneTier = 4 | 3 | 2 | 1;

interface ScoutMassConflictSidePanelProps {
  isOpen: boolean;
  tier: MassConflictLaneTier | null;
  onClose: () => void;
  conflicts: any[];
  activeGameSchema?: any;
  getConflictLoadOrderInfo: (c: any) => ConflictLoadOrderInfo;
  onSelectConflict: (c: any) => void;
  onVaultSingle: (modName: string) => void;
  onIgnoreSingle: (modPair: string) => void;
  onOverrideSingle: (
    winnerName: string,
    modPair: string,
    targetTierFolder?: string,
    loserName?: string
  ) => void;
  onBatchVaultMods: (modNames: string[]) => void;
  onBatchIgnoreConflicts: (modPairs: string[]) => void;
  onBatchApplyOverrides: (
    entries: Array<{ winnerName: string; loserName: string; modPair: string }>
  ) => void;
}

function extractInlineVersionToken(rawName: string): string {
  const leaf = String(rawName || "").split(/[\\/]/).pop() || "";
  const withoutExt = leaf.replace(/\.[^/.]+$/, "");
  const match = withoutExt.match(/(?:^|[\s._\-[\]()])v?(\d+(?:\.\d+){1,3})(?=$|[\s._\-[\])a-z])/i);
  return match ? match[1] : "";
}

function hasCopySuffix(rawName: string): boolean {
  const leaf = String(rawName || "").split(/[\\/]/).pop() || "";
  return /\(\s*\d+\s*\)|\bcopy\s*\d*\b/i.test(leaf);
}

/**
 * Picks the redundant loser copy in a Duplicate / Variant pair:
 * 1. Explicit `(1)` / `Copy` suffix loses against the clean original filename.
 * 2. Lower inline semantic version (`2.1.5` vs `2.1.6`) loses against the newer version.
 * 3. Deeper nested subfolder copy loses against the shallower primary path.
 */
export function pickSmartRedundantDuplicateLoser(
  rawA: string,
  rawB: string,
  activeGameSchema?: any
): { winner: string; loser: string } {
  const copyA = hasCopySuffix(rawA);
  const copyB = hasCopySuffix(rawB);
  if (copyA !== copyB) {
    return copyA ? { winner: rawB, loser: rawA } : { winner: rawA, loser: rawB };
  }

  const verA = extractInlineVersionToken(rawA);
  const verB = extractInlineVersionToken(rawB);
  if (verA && verB && verA !== verB) {
    const cmp = compareVersions(verA, verB);
    if (cmp > 0) return { winner: rawA, loser: rawB };
    if (cmp < 0) return { winner: rawB, loser: rawA };
  }

  const depthA = stripPriorityTierPrefix(String(rawA || ""), activeGameSchema)
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean).length;
  const depthB = stripPriorityTierPrefix(String(rawB || ""), activeGameSchema)
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean).length;
  if (depthA !== depthB) {
    return depthA < depthB
      ? { winner: rawA, loser: rawB }
      : { winner: rawB, loser: rawA };
  }

  return { winner: rawA, loser: rawB };
}

export function ScoutMassConflictSidePanel({
  isOpen,
  tier,
  onClose,
  conflicts,
  activeGameSchema,
  getConflictLoadOrderInfo,
  onSelectConflict,
  onVaultSingle,
  onIgnoreSingle,
  onOverrideSingle,
  onBatchVaultMods,
  onBatchIgnoreConflicts,
  onBatchApplyOverrides,
}: ScoutMassConflictSidePanelProps) {
  const { t } = useLexicon();
  const [searchQuery, setSearchQuery] = useState("");
  const [focusedModFilter, setFocusedModFilter] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    null | { kind: "smart_dedup" | "ignore_all"; targets: string[] }
  >(null);

  const laneMeta = useMemo(() => {
    if (tier === 4) {
      return {
        title: t("radar_lane_incompatible", "Incompatible {Mods}"),
        subtitle: t(
          "radar_drawer_s4_sub",
          "Click Keep on either {mod} below to keep it enabled and move the conflicting rival to {Vault} standby."
        ),
        icon: t("icon_crisis_alert", "crisis_alert"),
        variant: "danger" as const,
        colorClass: "text-[var(--danger)]",
      };
    }
    if (tier === 2) {
      return {
        title: t("radar_lane_duplicates", "Duplicate & Extra Copies"),
        subtitle: t(
          "radar_drawer_s2_sub",
          "Click Keep on the copy or version you want to use, or remove all older/duplicate copies in one click."
        ),
        icon: t("icon_file_copy", "file_copy"),
        variant: "accent" as const,
        colorClass: "text-[var(--accent)]",
      };
    }
    if (tier === 3) {
      return {
        title: t("radar_lane_load_overlaps", "Load Order Overlaps"),
        subtitle: t(
          "radar_drawer_s3_sub",
          "Both {mods} can stay active together. Click the {mod} whose settings should load last and win."
        ),
        icon: t("icon_tune", "tune"),
        variant: "warning" as const,
        colorClass: "text-[var(--warning)]",
      };
    }
    return {
      title: t("radar_lane_minor_safe", "Minor Shared Resources"),
      subtitle: t(
        "radar_drawer_s1_sub",
        "Shared creator menus or harmless low-impact overrides — safe to leave alone or hide."
      ),
      icon: t("icon_check_circle", "check_circle"),
      variant: "accent" as const,
      colorClass: "text-[var(--accent)]",
    };
  }, [tier, t]);

  const filteredConflicts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (conflicts || []).filter((c: any) => {
      if (focusedModFilter) {
        if (c.modA !== focusedModFilter && c.modB !== focusedModFilter) {
          return false;
        }
      }
      if (!q) return true;
      const nameA = formatReadableModCardName(c.modA, activeGameSchema).toLowerCase();
      const nameB = formatReadableModCardName(c.modB, activeGameSchema).toLowerCase();
      return (
        nameA.includes(q) ||
        nameB.includes(q) ||
        String(c.modA || "").toLowerCase().includes(q) ||
        String(c.modB || "").toLowerCase().includes(q)
      );
    });
  }, [conflicts, searchQuery, focusedModFilter, activeGameSchema]);

  // Compact multi-clash filter chips (only shown when a single {mod} appears in 2+ pairs)
  const topHotspotMods = useMemo(() => {
    const counts = new Map<
      string,
      { rawMod: string; displayName: string; pairs: any[] }
    >();
    for (const c of conflicts || []) {
      for (const sideRaw of [c.modA, c.modB]) {
        const key = String(sideRaw || "");
        if (!key) continue;
        let entry = counts.get(key);
        if (!entry) {
          entry = {
            rawMod: key,
            displayName: formatReadableModCardName(key, activeGameSchema),
            pairs: [],
          };
          counts.set(key, entry);
        }
        entry.pairs.push(c);
      }
    }
    return Array.from(counts.values())
      .filter((e) => e.pairs.length >= 2)
      .sort((a, b) => b.pairs.length - a.pairs.length)
      .slice(0, 5);
  }, [conflicts, activeGameSchema]);

  const smartDedupTargets = useMemo(() => {
    if (tier !== 2) return [];
    const losers = new Set<string>();
    const winners = new Set<string>();
    for (const c of filteredConflicts) {
      const { winner, loser } = pickSmartRedundantDuplicateLoser(
        c.modA,
        c.modB,
        activeGameSchema
      );
      if (!losers.has(winner)) {
        winners.add(winner);
        if (!winners.has(loser)) {
          losers.add(loser);
        }
      }
    }
    return Array.from(losers);
  }, [tier, filteredConflicts, activeGameSchema]);

  const virtualGrid = useVirtualWindow({
    count: filteredConflicts.length,
    estimateSize: 270,
    gap: 16,
    overscan: 3,
    threshold: 14,
    columns: 2,
  });

  const handleClose = () => {
    setSearchQuery("");
    setFocusedModFilter(null);
    setConfirmAction(null);
    onClose();
  };

  const handleLockCurrentLoadOrder = () => {
    const entries = filteredConflicts.map((c: any) => {
      const info = getConflictLoadOrderInfo(c);
      const winnerIsB = info?.winner === "B";
      return {
        winnerName: winnerIsB ? c.modB : c.modA,
        loserName: winnerIsB ? c.modA : c.modB,
        modPair: c.mod_pair,
      };
    });
    if (entries.length === 0) return;
    onBatchApplyOverrides(entries);
    setConfirmAction(null);
  };

  const focusedHotspotObj = focusedModFilter
    ? topHotspotMods.find((h) => h.rawMod === focusedModFilter) || null
    : null;

  return (
    <SidePanel
      isOpen={Boolean(isOpen && tier !== null)}
      onClose={handleClose}
      widthClass="w-[94vw] md:w-[820px] lg:w-[880px]"
      title={laneMeta.title}
      subtitle={`${conflicts.length} ${t("conflicts", "Conflicts")}`}
      icon={laneMeta.icon}
      iconColorClass={laneMeta.colorClass}
      headerActions={
        conflicts.length > 0 ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_visibility_off", "visibility_off")}
              tooltip={t("radar_mass_ignore_lane_btn", "Ignore All")}
              onClick={() =>
                setConfirmAction({
                  kind: "ignore_all",
                  targets: filteredConflicts.map((c: any) => c.mod_pair),
                })
              }
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 w-full pb-10">
        {/* Compact Hero + Explicit 1-Row Batch Controls (No giant banner cards pushing conflicts off-screen!) */}
        <SidePanelHeroCard
          icon={laneMeta.icon}
          overline={t("conflict_radar_title", "Conflict Radar")}
          title={laneMeta.title}
          subtitle={laneMeta.subtitle}
          badge={`${filteredConflicts.length} ${t("active", "Active")}`}
          badgeIcon={laneMeta.icon}
          variant={laneMeta.variant}
        >
          {filteredConflicts.length > 0 && (
            confirmAction ? (
              <div className="rounded-xl p-3 glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] flex flex-col gap-2.5 w-full mt-1">
                <div className="text-xs font-bold text-[var(--text)] leading-relaxed">
                  {confirmAction.kind === "smart_dedup"
                    ? t(
                        "radar_confirm_smart_dedup",
                        "Keep newer / primary versions and move {0} redundant duplicate {mods} to {Vault} standby?"
                      ).replace("{0}", String(confirmAction.targets.length))
                    : t(
                        "radar_confirm_ignore_lane",
                        "Dismiss and ignore {0} collision alerts in this view?"
                      ).replace("{0}", String(confirmAction.targets.length))}
                </div>
                {confirmAction.kind === "smart_dedup" && (
                  <div className="flex flex-wrap gap-1.5">
                    {confirmAction.targets.slice(0, 6).map((tMod) => (
                      <span key={tMod} className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[11px] text-[var(--warning)]">
                          {t("icon_do_not_disturb_on", "do_not_disturb_on")}
                        </span>
                        <span className="truncate max-w-[200px]">
                          {formatReadableModCardName(tMod, activeGameSchema)}
                        </span>
                      </span>
                    ))}
                    {confirmAction.targets.length > 6 && (
                      <span className={VAULT_CHIP_CLASS}>
                        +{confirmAction.targets.length - 6}
                      </span>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <ActionButton
                    variant={confirmAction.kind === "ignore_all" ? "warning" : "accent"}
                    icon={t("icon_check", "check")}
                    label={`${t("confirm", "Confirm")} (${confirmAction.targets.length})`}
                    onClick={() => {
                      const act = confirmAction;
                      setConfirmAction(null);
                      if (act.kind === "ignore_all") {
                        onBatchIgnoreConflicts(act.targets);
                      } else {
                        onBatchVaultMods(act.targets);
                      }
                    }}
                  />
                  <ActionButton
                    variant="glass"
                    icon={t("icon_close", "close")}
                    label={t("cancel", "Cancel")}
                    onClick={() => setConfirmAction(null)}
                  />
                </div>
              </div>
            ) : (
              (tier === 2 || tier === 3 || tier === 1) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full pt-1">
                  {tier === 2 && smartDedupTargets.length > 0 && (
                    <ActionButton
                      variant="glass"
                      className="w-full"
                      icon={t("icon_cleaning_services", "cleaning_services")}
                      label={`${t("radar_btn_remove_extra_copies", "Remove Extra Copies")} (${smartDedupTargets.length})`}
                      onClick={() =>
                        setConfirmAction({
                          kind: "smart_dedup",
                          targets: smartDedupTargets,
                        })
                      }
                    />
                  )}
                  {(tier === 3 || tier === 1) && (
                    <ActionButton
                      variant="glass"
                      className="w-full"
                      icon={t("icon_low_priority", "low_priority")}
                      label={`${t("radar_btn_use_current_order", "Accept Current Load Order")} (${filteredConflicts.length})`}
                      onClick={handleLockCurrentLoadOrder}
                    />
                  )}
                  <ActionButton
                    variant="glass"
                    className="w-full"
                    icon={t("icon_visibility_off", "visibility_off")}
                    label={`${t("radar_mass_ignore_lane_btn", "Ignore All")} (${filteredConflicts.length})`}
                    onClick={() =>
                      setConfirmAction({
                        kind: "ignore_all",
                        targets: filteredConflicts.map((c: any) => c.mod_pair),
                      })
                    }
                  />
                </div>
              )
            )
          )}
        </SidePanelHeroCard>

        {/* Immediately Visible Search + Compact Hotspot Filter Pills + 2-Column Card Grid */}
        <UniversalGroup
          title={laneMeta.title}
          icon={laneMeta.icon}
          count={filteredConflicts.length}
        >
          <ActionPill
            className="w-full"
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={t("search_ph", "Search {mods}...") as string}
          />

          {topHotspotMods.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setFocusedModFilter(null)}
                className={`h-7 px-3 rounded-lg glass-surface border text-[11px] font-bold transition-all cursor-pointer ${
                  focusedModFilter === null
                    ? "sa-glass-pill-active border-[var(--accent)] text-[var(--text)]"
                    : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                }`}
              >
                {`${t("all", "All")} (${conflicts.length})`}
              </button>
              {topHotspotMods.map((hs) => {
                const active = focusedModFilter === hs.rawMod;
                return (
                  <button
                    key={hs.rawMod}
                    type="button"
                    onClick={() =>
                      setFocusedModFilter((prev) => (prev === hs.rawMod ? null : hs.rawMod))
                    }
                    className={`h-7 px-3 rounded-lg glass-surface border text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 max-w-[230px] ${
                      active
                        ? "sa-glass-pill-active border-[var(--accent)] text-[var(--text)]"
                        : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span className="truncate">{hs.displayName}</span>
                    <span className="opacity-70 shrink-0">({hs.pairs.length})</span>
                  </button>
                );
              })}
            </div>
          )}

          {focusedHotspotObj && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] flex-wrap">
              <span className="text-xs font-bold text-[var(--text)] truncate">
                {`${focusedHotspotObj.displayName} • ${focusedHotspotObj.pairs.length} ${t("conflicts", "Conflicts")}`}
              </span>
              <div className="flex items-center gap-2 ml-auto">
                {tier === 3 || tier === 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      const entries = focusedHotspotObj.pairs.map((c: any) => ({
                        winnerName: focusedHotspotObj.rawMod,
                        loserName:
                          c.modA === focusedHotspotObj.rawMod ? c.modB : c.modA,
                        modPair: c.mod_pair,
                      }));
                      onBatchApplyOverrides(entries);
                      setFocusedModFilter(null);
                    }}
                    className="h-7 px-3 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--success)_45%,transparent)] text-[11px] font-bold text-[var(--success)] flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_emoji_events", "emoji_events")}
                    </span>
                    <span>{t("radar_win_all_overlaps", "Win All Overlaps")}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onBatchVaultMods([focusedHotspotObj.rawMod]);
                      setFocusedModFilter(null);
                    }}
                    className="h-7 px-3 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[11px] font-bold text-[var(--danger)] flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_do_not_disturb_on", "do_not_disturb_on")}
                    </span>
                    <span>{t("radar_disable_hotspot_btn", "Move This {Mod} to Standby")}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {filteredConflicts.length === 0 ? (
            <EmptyState
              icon={t("icon_verified", "verified")}
              title={t("clear_title", "{Blueprint} Clear")}
              subtitle={t(
                "clear_desc",
                "No conflicts were detected in your deployed {blueprint}."
              )}
              className="py-10"
            />
          ) : (
            <div ref={virtualGrid.containerRef} className="w-full">
              {virtualGrid.topPadding > 0 && (
                <div style={{ height: virtualGrid.topPadding }} aria-hidden="true" />
              )}
              <div
                ref={virtualGrid.gridRef}
                className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full"
              >
                {(virtualGrid.isVirtualized
                  ? filteredConflicts.slice(virtualGrid.startIndex, virtualGrid.endIndex)
                  : filteredConflicts
                ).map((c: any) => (
                  <ConflictCard
                    key={c.mod_pair}
                    conflict={c}
                    tier={tier || 3}
                    quickResolveMode={true}
                    loadOrderInfo={getConflictLoadOrderInfo(c)}
                    onClick={() => onSelectConflict(c)}
                    onOverrideA={
                      tier === 3 || tier === 1
                        ? () => onOverrideSingle(c.modA, c.mod_pair, undefined, c.modB)
                        : undefined
                    }
                    onOverrideB={
                      tier === 3 || tier === 1
                        ? () => onOverrideSingle(c.modB, c.mod_pair, undefined, c.modA)
                        : undefined
                    }
                    onRemoveA={() => onVaultSingle(c.modA)}
                    onRemoveB={() => onVaultSingle(c.modB)}
                    onIgnore={() => onIgnoreSingle(c.mod_pair)}
                  />
                ))}
              </div>
              {virtualGrid.bottomPadding > 0 && (
                <div style={{ height: virtualGrid.bottomPadding }} aria-hidden="true" />
              )}
            </div>
          )}
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
