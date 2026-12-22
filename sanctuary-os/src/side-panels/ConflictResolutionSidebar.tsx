import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  formatDisplayName,
  getExtensionRegex,
  getModIcon,
  isScriptExtension,
  stripPriorityTierPrefix,
  HoverTooltip,
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  openModDossier,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import { ConflictLoadOrderInfo } from "../shared-components/ConflictCard";
import {
  classifyAgnosticConflictKind,
  describeAgnosticConflictMechanism,
  extractConflictFolderDisambiguator,
  resolveAgnosticArtifactTypeLabel,
} from "../utils/conflictEngine";
import { formatCleanModTitle } from "./incompatible-panel/issueEvaluator";
import { useModalStore } from "../store/modalStore";
import { computeYeetCascadeForTarget, type AtomicAffectedModItem } from "../utils/atomicEquipLogic";

const cleanModName = (name: string) => {
  let cleaned = formatDisplayName(String(name).split("/").pop()?.split("\\").pop() || name);
  const activeGameSchema = useStore.getState().activeGameSchema;
  if (activeGameSchema?.extensions?.labels) {
    for (const [ext, label] of Object.entries(activeGameSchema.extensions.labels)) {
      cleaned = cleaned
        .replace(new RegExp(`\\[${label}\\]`, "i"), "")
        .replace(new RegExp(ext.replace(".", "\\."), "i"), "");
    }
  }
  cleaned = cleaned
    .replace(getExtensionRegex(activeGameSchema), "")
    .replace(/\.(zip|rar|7z|tar|gz)$/i, "")
    .trim();
  const cleanedTitle = formatCleanModTitle(cleaned);
  return cleanedTitle || cleaned;
};

interface ConflictResolutionSidebarProps {
  conflict: any;
  loadOrderInfo?: ConflictLoadOrderInfo;
  scanScope?: string;
  onRefreshRadar?: () => void;
  onClose: () => void;
  onVault: (modName: string) => void;
  onOverride: (
    winnerName: string,
    modPair: string,
    targetTierFolder?: string,
    loserName?: string
  ) => void;
  onUndo?: (winnerName: string) => void;
  onIgnore?: (modPair: string) => void;
  onOpenLoadOrder?: (modName: string) => void;
}

export default function ConflictResolutionSidebar({
  conflict,
  loadOrderInfo,
  scanScope,
  onRefreshRadar,
  onClose,
  onVault,
  onOverride,
  onIgnore,
  onOpenLoadOrder,
}: ConflictResolutionSidebarProps) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const modList = useStore((state) => state.modList);
  const showImages = useStore((state) => state.showImages);
  const playSets = useStore((state) => state.playSets);
  const setPlaySets = useStore((state) => state.setPlaySets);
  const vaultPath = useStore((state) => state.vaultPath);
  const anarchyRules = useStore((state) => state.anarchyRules);
  const [selectedMod, setSelectedMod] = useState<string | null>(null);
  const [fileWinnerState, setFileWinnerState] = useState<Record<string, "A" | "B">>({});

  const overrideTiers = (
    Array.isArray(activeGameSchema?.load_order?.priority_tiers)
      ? activeGameSchema.load_order.priority_tiers
      : []
  ).filter((pt: any) => pt.folder && pt.folder.length > 0);

  const defaultOverrideFolder = overrideTiers[0]?.folder || "";

  useEffect(() => {
    if (!conflict) return;
    const soluble =
      conflict.is_load_order_soluble !== undefined
        ? Boolean(conflict.is_load_order_soluble)
        : Number(conflict.severity_rank || 3) !== 4 &&
          Number(conflict.severity_rank || 3) !== 2 &&
          conflict.conflict_kind !== "duplicate_variant";
    if (soluble && loadOrderInfo?.winner === "A") {
      setSelectedMod(conflict.modA);
    } else if (soluble && loadOrderInfo?.winner === "B") {
      setSelectedMod(conflict.modB);
    } else {
      // Never pre-pick a favorite before the user chooses ("Advise. Never Dictate.")
      setSelectedMod(null);
    }
  }, [conflict?.mod_pair, loadOrderInfo?.winner]);

  if (!conflict) return null;

  const classification = classifyAgnosticConflictKind(
    conflict,
    String(conflict.modA || ""),
    String(conflict.modB || ""),
    undefined,
    undefined,
    activeGameSchema
  );
  const sevRank = Number(conflict.severity_rank || classification.severityRank || 3);
  const isDuplicateVariant =
    conflict.conflict_kind === "duplicate_variant" ||
    classification.kind === "duplicate_variant" ||
    sevRank === 2;
  const isTier4 = !isDuplicateVariant && sevRank >= 4;
  const isTier2 = isDuplicateVariant;
  const isTier3 = !isTier4 && !isTier2 && sevRank === 3;
  const isLoadOrderSoluble =
    conflict.is_load_order_soluble !== undefined
      ? Boolean(conflict.is_load_order_soluble)
      : classification.isLoadOrderSoluble;
  const mechanism = describeAgnosticConflictMechanism(
    {
      ...conflict,
      conflict_kind: conflict.conflict_kind || classification.kind,
      severity_rank: isTier2 ? 2 : sevRank,
    },
    t
  );
  const collidingFiles: string[] =
    String(conflict.conflict_type || "").includes("virtual_fs_path") &&
    Array.isArray(conflict.sample_resources)
      ? conflict.sample_resources.filter((r: unknown): r is string => typeof r === "string" && r.length > 0)
      : [];

  const toCleanFolderKey = (rawName: string) => {
    const stripped = stripPriorityTierPrefix(String(rawName || ""), activeGameSchema)
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    return stripped.split("/")[0] || stripped;
  };

  const toNormModPath = (rawName: string) =>
    stripPriorityTierPrefix(String(rawName || ""), activeGameSchema)
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .toLowerCase();

  // Resolves the physical {Mod} entry being masked and runs the same deterministic Yeet Cascade engine used for
  // unequips, returning every OTHER equipped Twin / suite member / dependent that would lose this file.
  const findCoupledCasualtiesForMaskedFile = (
    loserFolder: string,
    normFile: string,
    matchedSet: any
  ): AtomicAffectedModItem[] => {
    const list: any[] = Array.isArray(modList) ? modList : [];
    if (list.length === 0) return [];
    const fullRel = `${loserFolder.toLowerCase()}/${normFile}`;
    const target = list.find((m: any) => {
      if (!m || m.isVirtual || !m.name) return false;
      const n = toNormModPath(m.name);
      return n === fullRel || n === normFile || n.endsWith(`/${fullRel}`);
    });
    if (!target) return [];

    const scopedNames: Set<string> | null =
      matchedSet && Array.isArray(matchedSet.mods)
        ? new Set(matchedSet.mods.map((n: string) => toNormModPath(n)))
        : null;
    const equippedPhysicalMods = list.filter(
      (m: any) => m && !m.isVirtual && m.name && (!scopedNames || scopedNames.has(toNormModPath(m.name)))
    );

    try {
      return computeYeetCascadeForTarget({
        targetMod: target,
        equippedPhysicalMods,
        activeGameSchema,
        playSets: Array.isArray(playSets) ? playSets : [],
        familyRulesEnabled: anarchyRules?.family !== false,
        dependenciesRulesEnabled: anarchyRules?.dependencies !== false,
      }).filter((c) => c.rawName !== target.name);
    } catch {
      return [];
    }
  };

  const applyPerFileWinner = async (relFile: string, winnerSide: "A" | "B", confirmedCohesion = false) => {
    const normFile = relFile.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    const winnerFolder = toCleanFolderKey(winnerSide === "A" ? conflict.modA : conflict.modB);
    const loserFolder = toCleanFolderKey(winnerSide === "A" ? conflict.modB : conflict.modA);
    if (!winnerFolder || !loserFolder || winnerFolder.toLowerCase() === loserFolder.toLowerCase()) {
      return;
    }

    const matchedSet = Array.isArray(playSets)
      ? playSets.find(
          (s: any) => scanScope && s.name.toLowerCase() === scanScope.toLowerCase()
        )
      : null;

    // Post-Dev.21 Audit §3.1: per-file VFS masks keep the parent {Mod} equipped, so Yeet Cascade never fires.
    // Before hiding, check whether the masked file is a coupled Twin / suite / prerequisite and warn first.
    if (!confirmedCohesion && anarchyRules?.intercept !== false) {
      const coupled = findCoupledCasualtiesForMaskedFile(loserFolder, normFile, matchedSet);
      if (coupled.length > 0) {
        useModalStore.getState().setYeetConfirmPending({
          mode: "vfs_mask_cohesion",
          targetTitle: formatDisplayName(relFile.split(/[\\/]/).pop() || relFile),
          casualties: coupled,
          onConfirm: () => void applyPerFileWinner(relFile, winnerSide, true),
        });
        return;
      }
    }

    setFileWinnerState((prev) => ({ ...prev, [normFile]: winnerSide }));

    if (matchedSet) {
      setPlaySets((prevSets: any[]) =>
        prevSets.map((s: any) => {
          if (s.name.toLowerCase() !== matchedSet.name.toLowerCase()) return s;
          const prevHidden = { ...(s.hiddenFiles || {}) };
          const loserList: string[] = Array.isArray(prevHidden[loserFolder])
            ? [...prevHidden[loserFolder]]
            : [];
          if (!loserList.some((f) => f.toLowerCase() === normFile)) {
            loserList.push(normFile);
          }
          prevHidden[loserFolder] = loserList;
          if (Array.isArray(prevHidden[winnerFolder])) {
            const nextWinnerList = prevHidden[winnerFolder].filter(
              (f: string) => f.toLowerCase() !== normFile
            );
            if (nextWinnerList.length > 0) {
              prevHidden[winnerFolder] = nextWinnerList;
            } else {
              delete prevHidden[winnerFolder];
            }
          }
          return { ...s, hiddenFiles: prevHidden };
        })
      );
    } else if (isDesktop() && vaultPath) {
      try {
        const [curLoser, curWinner] = await Promise.all([
          invoke<string[]>("get_mod_hidden_files", { vaultPath, modFolder: loserFolder }),
          invoke<string[]>("get_mod_hidden_files", { vaultPath, modFolder: winnerFolder }),
        ]);
        const nextLoser = Array.from(new Set([...(curLoser || []), normFile]));
        const nextWinner = (curWinner || []).filter((f) => f.toLowerCase() !== normFile);
        await Promise.all([
          invoke("set_mod_hidden_files", { vaultPath, modFolder: loserFolder, hiddenFiles: nextLoser }),
          invoke("set_mod_hidden_files", { vaultPath, modFolder: winnerFolder, hiddenFiles: nextWinner }),
        ]);
      } catch (err) {
        console.error("Failed to update .sanctuary_hidden.json sidecar:", err);
      }
    }

    useStore
      .getState()
      .pushStatus(
        t("radar_file_winner_applied", "Per-file winner set for {file}").replace("{file}", relFile),
        "success"
      );
    onRefreshRadar?.();
  };

  const applyWinnerChoice = (chosenMod: string) => {
    if (!chosenMod) return;
    const loser = conflict.modA === chosenMod ? conflict.modB : conflict.modA;
    if (isLoadOrderSoluble) {
      onOverride(chosenMod, conflict.mod_pair, defaultOverrideFolder, loser);
    } else {
      onVault(loser);
    }
    onClose();
  };

  const handleConfirmWinner = () => {
    if (!selectedMod) return;
    applyWinnerChoice(selectedMod);
  };

  const sharedCount = Number(conflict.shared_assets || 0);
  const overlapPctText =
    typeof conflict.overlap_ratio === "number" && conflict.overlap_ratio > 0
      ? `${Math.round(conflict.overlap_ratio * 100)}%`
      : "";
  const isExactDup = String(conflict.conflict_type || "")
    .toLowerCase()
    .includes("exact_content_duplicate");
  const plainCategoryLabel = isTier4
    ? t("radar_chip_incompatible", "Incompatible")
    : isTier3
      ? t("radar_lane_load_overlaps", "Load Order Overlaps")
      : isTier2
        ? isExactDup
          ? t("conflict_kind_exact_dup", "Exact Duplicate")
          : t("radar_chip_extra_copy", "Duplicate / Variant")
        : t("radar_lane_minor_safe", "Minor Shared Resources");

  const plainScopeValue = conflict.highlander_slot
    ? String(conflict.highlander_slot)
    : isExactDup
      ? t("radar_badge_identical_copy", "Identical File Copy")
      : isTier2 && sharedCount <= 1
        ? t("radar_badge_multi_version", "Multiple Versions / Variants")
        : sharedCount > 0
          ? overlapPctText
            ? `${sharedCount} (${overlapPctText})`
            : `${sharedCount} ${t("radar_overlapping_records", "Overlapping Settings")}`
          : mechanism.badgeLabel;

  const heroSubtitle = mechanism.badgeLabel;

  const heroIcon = isTier4
    ? t("icon_crisis_alert", "crisis_alert")
    : isTier2
      ? t("icon_file_copy", "file_copy")
      : isTier3
        ? t("icon_tune", "tune")
        : t("icon_palette", "palette");

  return (
    <SidePanel
      isOpen={!!conflict}
      onClose={onClose}
      title={t("radar_title", "Conflict Resolution")}
      subtitle={heroSubtitle}
      icon={t("icon_warning", "warning")}
      iconColorClass={
        isTier4
          ? "text-[var(--danger)]"
          : isTier3
            ? "text-[var(--warning)]"
            : "text-[var(--accent)]"
      }
      widthClass="w-[94vw] md:w-[820px] lg:w-[880px]"
      backdropZ="z-[45000]"
      panelZ="z-[45001]"
      headerActions={
        <PanelHeaderGroup>
          {onIgnore && conflict.mod_pair && (
            <PanelHeaderButton
              icon={t("icon_visibility_off", "visibility_off")}
              tooltip={t("ignore_tooltip", "Ignore this conflict")}
              onClick={() => {
                onIgnore(conflict.mod_pair);
                onClose();
              }}
            />
          )}
          <PanelHeaderButton
            icon={t("icon_check_circle", "check_circle")}
            tooltip={
              isLoadOrderSoluble
                ? t("btn_set_winner", "Confirm Winner")
                : t("btn_keep_mod", "Keep Winner & Disable Rival")
            }
            variant="success"
            disabled={!selectedMod}
            onClick={handleConfirmWinner}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-10">
        <SidePanelHeroCard
          overline={t("radar_title", "Conflict Resolution")}
          title={heroSubtitle}
          icon={heroIcon}
          variant={isTier4 ? "danger" : isTier3 ? "warning" : "accent"}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full pt-1">
            <StatBox
              label={t("category", "Category")}
              value={plainCategoryLabel}
              icon={heroIcon}
              iconColorClass={
                isTier4 ? "text-[var(--danger)]" : isTier3 ? "text-[var(--warning)]" : "text-[var(--accent)]"
              }
            />
            <StatBox
              label={t("radar_overlap_scope_label", "Shared Scope")}
              value={plainScopeValue}
              icon={t("icon_layers", "layers")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={
                isLoadOrderSoluble
                  ? t("lo_current_winner", "Current Winner")
                  : t("status", "Status")
              }
              value={
                !isLoadOrderSoluble
                  ? t("radar_both_enabled", "Both Enabled")
                  : loadOrderInfo?.winner === "A"
                    ? cleanModName(conflict.modA)
                    : loadOrderInfo?.winner === "B"
                      ? cleanModName(conflict.modB)
                      : t("radar_no_rule_set", "Default Order")
              }
              icon={t("icon_verified", "verified")}
              iconColorClass={
                isLoadOrderSoluble && loadOrderInfo?.winner
                  ? "text-[var(--success)]"
                  : "text-[var(--subtext)]"
              }
            />
          </div>
          <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 mt-1">
            <div className="flex items-start gap-2.5">
              <span
                className={`material-symbols-outlined !text-[16px] shrink-0 mt-0.5 ${
                  isTier4 ? "text-[var(--danger)]" : isTier2 ? "text-[var(--accent)]" : "text-[var(--warning)]"
                }`}
              >
                {t("icon_policy", "policy")}
              </span>
              <span className="text-xs font-bold text-[var(--text)] opacity-90 leading-relaxed">
                {mechanism.explanation}
              </span>
            </div>
            {mechanism.samples.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                <span className="text-[10px] font-mono font-black uppercase tracking-wider text-[var(--subtext)] mr-1">
                  {t("radar_overlapping_evidence", "Overlapping Targets")}:
                </span>
                {mechanism.samples.map((samp) => (
                  <span key={samp} className={`${VAULT_CHIP_CLASS} font-mono max-w-full`}>
                    <span className="material-symbols-outlined !text-[11px] text-[var(--accent)]">
                      {t("icon_data_object", "data_object")}
                    </span>
                    <span className="truncate">{samp}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </SidePanelHeroCard>

        {/* 1. Pick a Winner / Resolution Action */}
        <UniversalGroup
          title={
            isLoadOrderSoluble
              ? t("radar_choose_load_priority", "Choose Load Priority")
              : t("radar_choose_which_to_keep", "Choose Which {Mod} to Keep")
          }
          icon={t("icon_compare_arrows", "compare_arrows")}
        >
          <div className="flex flex-col gap-3">
            <p className="text-[11px] font-bold text-[var(--subtext)] opacity-85">
              {isLoadOrderSoluble
                ? t(
                    "radar_step1_winner_desc",
                    "Select the {mod} whose changes should take priority in-game. Sanctuary will promote it so it loads after the rival {mod}."
                  )
                : isTier2
                  ? t(
                      "radar_step1_variant_desc",
                      "Both files provide variants or duplicate copies of the same {mod}. Load Order cannot run both cleanly — choose the variant to keep active and Sanctuary will move the extra copy to standby."
                    )
                  : t(
                      "radar_step1_keep_desc",
                      "Only one of these {mods} should remain active. Select the {mod} you want to keep; the other will be safely moved out of your active {blueprint}."
                    )}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
              {[conflict.modA, conflict.modB].map((modName, idx) => {
                const isActive = selectedMod === modName;
                const isSideA = idx === 0;
                const isCurrentWinner =
                  isLoadOrderSoluble &&
                  ((isSideA && loadOrderInfo?.winner === "A") ||
                    (!isSideA && loadOrderInfo?.winner === "B"));
                const cleanTitle = cleanModName(modName);
                const folderHint = extractConflictFolderDisambiguator(
                  String(modName || ""),
                  activeGameSchema
                );
                const isScript = isScriptExtension(String(modName || ""), activeGameSchema);
                const typeLabel = resolveAgnosticArtifactTypeLabel(
                  modName,
                  activeGameSchema,
                  t
                );
                const leafLow =
                  String(modName || "")
                    .split(/[\\/]/)
                    .pop()
                    ?.toLowerCase() || "";
                const vaultMod = Array.isArray(modList)
                  ? modList.find((m: any) => {
                      const mLeaf =
                        String(m?.name || m?.path || "")
                          .split(/[\\/]/)
                          .pop()
                          ?.toLowerCase() || "";
                      return (
                        mLeaf === leafLow ||
                        cleanModName(mLeaf).toLowerCase() === cleanTitle.toLowerCase()
                      );
                    }) || null
                  : null;
                const cardImg =
                  showImages &&
                  (vaultMod?.image_url || vaultMod?.image) &&
                  String(vaultMod?.image_url || vaultMod?.image) !== "null"
                    ? vaultMod.image_url || vaultMod.image
                    : undefined;
                const cardIcon = vaultMod
                  ? getModIcon(vaultMod, activeGameSchema, t)
                  : isScript
                    ? t("icon_code", "code")
                    : t("icon_deployed_code", "deployed_code");
                const creatorRaw = String(
                  vaultMod?.author || vaultMod?.master_author || ""
                ).trim();
                const hasValidCreator =
                  creatorRaw.length > 0 &&
                  !["unknown", "local", "unknown mason", "unknown creator"].includes(
                    creatorRaw.toLowerCase()
                  );
                const verRaw = String(vaultMod?.version || "")
                  .replace(/^v\.?/i, "")
                  .trim();
                const hasValidVer =
                  verRaw.length > 0 &&
                  !["local", "unknown", "null"].includes(verRaw.toLowerCase());
                const subtitleParts: string[] = [];
                if (hasValidCreator) subtitleParts.push(formatCleanModTitle(creatorRaw));
                else subtitleParts.push(typeLabel);
                if (hasValidVer) subtitleParts.push(`v${verRaw}`);

                return (
                  <UniversalCard
                    key={modName}
                    layout="vertical-compact"
                    isActive={isActive}
                    title={cleanTitle}
                    subtitle={subtitleParts.join(" • ")}
                    description={
                      folderHint
                        ? `${t("folder", "Folder")}: ${folderHint}`
                        : undefined
                    }
                    image={cardImg}
                    icon={cardIcon}
                    statusColor={
                      isActive || isCurrentWinner
                        ? "success"
                        : isTier4
                          ? "danger"
                          : isTier3
                            ? "warning"
                            : "accent"
                    }
                    onClick={() =>
                      setSelectedMod((prev) => (prev === modName ? null : modName))
                    }
                    onContextMenu={(e) => {
                      const items: SanctuaryContextMenuItem[] = [
                        {
                          label: `${t("select", "Select")}: ${cleanTitle}`,
                          icon: isActive
                            ? t("icon_check_circle", "check_circle")
                            : t("icon_radio_button_unchecked", "radio_button_unchecked"),
                          onClick: () => setSelectedMod(modName),
                        },
                        {
                          label: `${t("btn_inspect", "Inspect {Mod}")}: ${cleanTitle}`,
                          icon: t("icon_open_in_new", "open_in_new"),
                          dividerBefore: true,
                          onClick: () => openModDossier(vaultMod || modName),
                        },
                      ];
                      if (onOpenLoadOrder) {
                        items.push({
                          label: t("lo_configure_mod", "Configure {Mod}"),
                          icon: t("icon_low_priority", "low_priority"),
                          onClick: () => onOpenLoadOrder(modName),
                        });
                      }
                      openSanctuaryContextMenu(e, items);
                    }}
                    imageOverlay={
                      <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 max-w-[78%] pointer-events-auto">
                        <span className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {isScript
                              ? t("icon_code", "code")
                              : t("icon_deployed_code", "deployed_code")}
                          </span>
                          <span>{typeLabel}</span>
                          <HoverTooltip
                            title={cleanTitle}
                            subtitle={String(modName || "")}
                          />
                        </span>
                        {isActive ? (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                              {t("icon_check_circle", "check_circle")}
                            </span>
                            <span className="text-[var(--success)]">
                              {t("selected", "Selected")}
                            </span>
                          </span>
                        ) : (
                          isCurrentWinner && (
                            <span className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                                {t("icon_verified", "verified")}
                              </span>
                              <span className="text-[var(--success)]">
                                {t("radar_winner_prefix", "Winner")}
                              </span>
                              <HoverTooltip
                                title={t(
                                  "lo_status_loads_later_wins",
                                  "Loads Later • Wins Override"
                                )}
                              />
                            </span>
                          )
                        )}
                      </div>
                    }
                    actions={
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openModDossier(vaultMod || modName);
                          }}
                          className="relative w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--accent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all cursor-pointer"
                        >
                          <span className="material-symbols-outlined !text-[14px]">
                            {t("icon_open_in_new", "open_in_new")}
                          </span>
                          <HoverTooltip
                            className="z-[100] !right-0 !translate-x-0 !left-auto"
                            title={t("btn_inspect", "Inspect {Mod}")}
                          />
                        </button>
                        {onOpenLoadOrder && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenLoadOrder(modName);
                            }}
                            className="relative w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--accent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all cursor-pointer"
                          >
                            <span className="material-symbols-outlined !text-[14px]">
                              {t("icon_low_priority", "low_priority")}
                            </span>
                            <HoverTooltip
                              className="z-[100] !right-0 !translate-x-0 !left-auto"
                              title={t("lo_configure_mod", "Configure {Mod}")}
                            />
                          </button>
                        )}
                      </div>
                    }
                    footer={
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span
                          className={`text-[11px] font-semibold truncate ${
                            isActive ? "text-[var(--success)]" : "text-[var(--subtext)]"
                          }`}
                        >
                          {isActive
                            ? t("selected", "Selected")
                            : t("radar_click_to_select", "Click to Select")}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openModDossier(vaultMod || modName);
                          }}
                          className="relative text-[11px] font-bold text-[var(--subtext)] hover:text-[var(--accent)] flex items-center gap-1 transition-colors cursor-pointer shrink-0 ml-auto"
                        >
                          <span>{t("inspect", "Inspect")}</span>
                          <span className="material-symbols-outlined !text-[14px]">
                            {t("icon_arrow_forward", "arrow_forward")}
                          </span>
                          <HoverTooltip
                            title={`${t("btn_inspect", "Inspect {Mod}")}: ${cleanTitle}`}
                          />
                        </button>
                      </div>
                    }
                  />
                );
              })}
            </div>

            <ActionButton
              variant={selectedMod ? "accent" : "glass"}
              className="w-full"
              disabled={!selectedMod}
              icon={
                selectedMod
                  ? t("icon_check_circle", "check_circle")
                  : t("icon_touch_app", "touch_app")
              }
              label={
                !selectedMod
                  ? t(
                      "radar_select_card_prompt",
                      "Select a {Mod} Card Above to Confirm"
                    )
                  : isLoadOrderSoluble
                    ? `${t("btn_set_winner", "Confirm Winner")}: ${cleanModName(selectedMod)}`
                    : `${t("radar_confirm_keep_selected", "Confirm & Keep")}: ${cleanModName(selectedMod)}`
              }
              onClick={handleConfirmWinner}
            />
          </div>
        </UniversalGroup>

        {collidingFiles.length > 0 && (
          <UniversalGroup
            title={t("radar_step2_per_file_mask", "2. Per-File Conflict Masking")}
            icon={t("icon_rule", "rule")}
          >
            <p className="text-[11px] font-bold text-[var(--subtext)] opacity-85 m-0">
              {t(
                "radar_per_file_mask_desc",
                "Choose which {mod} supplies each overlapping asset file. The losing file is masked cleanly from virtual deployment."
              )}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full">
              {collidingFiles.map((relFile) => {
                const normKey = relFile.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
                const activeSide = fileWinnerState[normKey];
                return (
                  <UniversalCard
                    key={relFile}
                    layout="vertical-compact"
                    headerStyle="inline"
                    icon={t("icon_insert_drive_file", "insert_drive_file")}
                    title={relFile.split("/").pop() || relFile}
                    subtitle={relFile}
                    footer={
                      <div className="grid grid-cols-2 gap-1.5 w-full">
                        <button
                          type="button"
                          onClick={() => void applyPerFileWinner(relFile, "A")}
                          className={`relative h-7 px-2.5 rounded-lg glass-surface border text-[10.5px] font-bold transition-all cursor-pointer truncate ${
                            activeSide === "A"
                              ? "border-[color-mix(in_srgb,var(--success)_55%,transparent)] text-[var(--success)]"
                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                          }`}
                        >
                          <span className="truncate">{cleanModName(conflict.modA)}</span>
                          <HoverTooltip title={cleanModName(conflict.modA)} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void applyPerFileWinner(relFile, "B")}
                          className={`relative h-7 px-2.5 rounded-lg glass-surface border text-[10.5px] font-bold transition-all cursor-pointer truncate ${
                            activeSide === "B"
                              ? "border-[color-mix(in_srgb,var(--success)_55%,transparent)] text-[var(--success)]"
                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                          }`}
                        >
                          <span className="truncate">{cleanModName(conflict.modB)}</span>
                          <HoverTooltip title={cleanModName(conflict.modB)} />
                        </button>
                      </div>
                    }
                  />
                );
              })}
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
