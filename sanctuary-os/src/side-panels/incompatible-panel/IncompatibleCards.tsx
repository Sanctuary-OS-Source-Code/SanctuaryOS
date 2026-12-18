import { useMemo, useState } from "react";
import { SidePanel, formatDisplayName, getModIcon, EmptyState, PanelHeaderGroup, PanelHeaderButton, handleOpenUrl, getModFallbackUrl, HoverTooltip, ActionPill, InlineFilterGroup, SidePanelHeroCard, DashboardStatTile, SidePanelFilterBar, UniversalGroup, VAULT_CHIP_CLASS, isScriptExtension, openModDossier } from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { RadarPairPreviewBanner } from "../../shared-components/ConflictCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../../shared-components/ContextMenu";
import { useShallow } from "zustand/react/shallow";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { type MissingDepTarget, type StackedModIssue, cleanModIssueReason, formatVersionBadgeText, evaluateModIssues, extractValidCreator, groupBrokenMods, formatCleanModTitle } from "./issueEvaluator";
import ConflictResolutionSidebar from "../ConflictResolutionSidebar";
import {
  describeAgnosticConflictMechanism,
  sanitizeConflictNote,
} from "../../utils/conflictEngine";

export function IncompatibleModCard({
  mod,
  isIgnored,
  isAmber,
  setIgnoredBroken,
  ignoredBroken,
  toggleInActiveSet,
  allow_write,
  t,
  activeGameSchema,
}: any) {
  const showImages = useStore((state: any) => state.showImages);
  const image =
    showImages &&
    (mod.image_url || mod.imageUrl) &&
    String(mod.image_url || mod.imageUrl) !== "null" &&
    String(mod.image_url || mod.imageUrl).trim() !== ""
      ? mod.image_url || mod.imageUrl
      : undefined;
  const modIcon = getModIcon(mod, activeGameSchema, t);
  const groupedMods: any[] =
    Array.isArray(mod._groupedMods) && mod._groupedMods.length > 0 ? mod._groupedMods : [mod];
  const allGroupIgnored =
    ignoredBroken instanceof Set ? groupedMods.every((m) => ignoredBroken.has(m.name)) : false;
  const effectiveIgnored = Boolean(isIgnored || allGroupIgnored);

  const rawTitle = mod._groupedTitle || formatDisplayName(mod.displayName || mod.name);
  const title = formatCleanModTitle(rawTitle) || rawTitle;

  const hasRealVersion = Boolean(
    mod.version &&
      String(mod.version).trim() !== "" &&
      String(mod.version).toLowerCase() !== "v.local" &&
      String(mod.version).toLowerCase() !== "vlocal" &&
      String(mod.version).toLowerCase() !== "local" &&
      String(mod.version).toLowerCase() !== "unknown"
  );
  const cleanInstalledVer = hasRealVersion
    ? String(mod.version).replace(/^v\.?/i, "").trim()
    : null;

  const validCreator = extractValidCreator(mod, ...groupedMods);
  const hasScriptFile = groupedMods.some((gm) =>
    isScriptExtension(String(gm?.name || gm?._originalSetName || ""), activeGameSchema)
  );
  const fallbackTypeLabel = hasScriptFile
    ? t("type_script", "Script")
    : t("type_package", "Module");

  const hasUpdate = Boolean(mod.hasUpdate && mod.newVersion);
  const cleanNewVer = mod.newVersion
    ? String(mod.newVersion).replace(/^v\.?/i, "").trim()
    : null;

  const resolvedFallbackUrl = getModFallbackUrl(
    title || mod.name || "",
    mod.hash,
    activeGameSchema,
    { url: mod.download_url || mod.url }
  );

  const openModUpdate = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const targetUrl = mod.download_url || mod.url || resolvedFallbackUrl;
    handleOpenUrl(targetUrl);
  };

  const selectedWorkspaceVersion = useStore((state: any) => state.selectedVersion);

  const categories: StackedModIssue["category"][] =
    Array.isArray(mod._categories) && mod._categories.length > 0
      ? mod._categories
      : [mod._alert_category || (isAmber ? "unstable" : "corrupted")];

  const stackedIssues: StackedModIssue[] =
    Array.isArray(mod._issues) && mod._issues.length > 0
      ? mod._issues
      : [
          {
            category: categories[0],
            type: isAmber ? "amber" : "red",
            icon: isAmber
              ? t("icon_warning", "warning")
              : t("icon_error", "error"),
            title: isAmber
              ? t("label_unstable", "Unstable")
              : t("status_corrupted", "Corrupted"),
            detail: cleanModIssueReason(mod.status_reason),
          },
        ];

  const missingDepTargets: MissingDepTarget[] = [];
  const seenDepNames = new Set<string>();
  const missingDlcLabels: string[] = [];
  let customStatusReason = "";

  stackedIssues.forEach((iss) => {
    if (iss.category === "missing_deps") {
      const depName = iss.depTarget?.name || iss.detail || "";
      const depKey = depName.toLowerCase().trim();
      if (depKey && !seenDepNames.has(depKey)) {
        seenDepNames.add(depKey);
        missingDepTargets.push(
          iss.depTarget || {
            name: depName,
            url: getModFallbackUrl(depName, undefined, activeGameSchema),
          }
        );
      }
    } else if (iss.category === "missing_dlc" && iss.detail) {
      if (!missingDlcLabels.includes(iss.detail)) {
        missingDlcLabels.push(iss.detail);
      }
    } else if (
      (iss.category === "corrupted" || iss.category === "unstable") &&
      iss.detail &&
      !customStatusReason
    ) {
      customStatusReason = iss.detail;
    }
  });

  const vaultDepsToEquip = missingDepTargets.filter((d) => Boolean(d.vaultModName));

  const issueRows: {
    icon: string;
    issueLabel: string;
    detailValue?: string;
    tooltipLines: string[];
    type: "red" | "amber";
  }[] = stackedIssues.map((iss) => {
    const hasCustomDetail = Boolean(
      iss.detail &&
        iss.detail.toLowerCase() !== rawTitle.toLowerCase() &&
        iss.detail.toLowerCase() !== title.toLowerCase() &&
        iss.detail.toLowerCase() !== iss.title.toLowerCase()
    );

    if (iss.category === "version_mismatch") {
      const instLabel =
        iss.installedVersion ||
        formatVersionBadgeText(selectedWorkspaceVersion, t("unknown", "Unknown"));
      const reqLabel =
        iss.requiredVersion ||
        (hasCustomDetail ? formatVersionBadgeText(iss.detail, t("unknown", "Unknown")) : t("unknown", "Unknown"));
      return {
        icon: t("icon_sports_esports", "sports_esports"),
        issueLabel: t("modal_version_mismatch", "Version Mismatch"),
        detailValue: reqLabel,
        tooltipLines: [
          `${t("installed", "Installed")}: ${instLabel}`,
          `${t("tooltip_required", "Required:")} ${reqLabel}`,
        ],
        type: iss.type,
      };
    }
    if (iss.category === "missing_deps") {
      const depName = iss.depTarget?.name || iss.detail || t("unknown", "Unknown");
      const whereHint =
        iss.depTarget?.vaultModName && allow_write && toggleInActiveSet
          ? t(
              "dep_in_vault_open_hint",
              "Available in {Vault} — open card to resolve missing dependency"
            )
          : iss.depTarget?.sourceHost
            ? `${t("source", "Source")}: ${iss.depTarget.sourceHost}`
            : t(
                "dep_open_card_download_hint",
                "Open card to download or resolve missing dependency"
              );
      return {
        icon: iss.icon || t("icon_extension", "extension"),
        issueLabel: t("badge_missing_dep", "Missing Dependency"),
        detailValue: depName,
        tooltipLines: [`${t("tooltip_required", "Required:")} ${depName}`, whereHint],
        type: iss.type,
      };
    }
    if (iss.category === "missing_dlc") {
      return {
        icon: iss.icon || t("icon_currency_exchange", "currency_exchange"),
        issueLabel: t("missing_dlc", "Missing DLC"),
        detailValue: hasCustomDetail ? iss.detail : undefined,
        tooltipLines: [
          `${t("tooltip_required", "Required:")} ${iss.detail || t("unknown", "Unknown")}`,
        ],
        type: iss.type,
      };
    }
    if (iss.category === "corrupted") {
      return {
        icon: t("icon_gpp_bad", "gpp_bad"),
        issueLabel: iss.title || t("status_corrupted", "Corrupted"),
        detailValue: hasCustomDetail ? iss.detail : undefined,
        tooltipLines: hasCustomDetail
          ? [iss.detail]
          : [
              t(
                "corrupted_default_tooltip",
                "Flagged broken or incompatible. Open {Mod} Metadata to add or view issue details."
              ),
            ],
        type: iss.type,
      };
    }
    if (iss.category === "unstable") {
      return {
        icon: t("icon_warning_amber", "warning_amber"),
        issueLabel: iss.title || t("label_unstable", "Unstable"),
        detailValue: hasCustomDetail ? iss.detail : undefined,
        tooltipLines: hasCustomDetail
          ? [iss.detail]
          : [
              t(
                "unstable_default_tooltip",
                "Reported minor glitches or conditional issues. Open {Mod} Metadata to add or view issue details."
              ),
            ],
        type: iss.type,
      };
    }
    return {
      icon: iss.icon || t("icon_error", "error"),
      issueLabel: iss.title,
      detailValue: hasCustomDetail ? iss.detail : undefined,
      tooltipLines: hasCustomDetail ? [iss.detail] : [],
      type: iss.type,
    };
  });

  const primaryIssue = issueRows[0];
  const extraIssues = issueRows.slice(1);

  const openDossierForCard = () => {
    openModDossier(
      groupedMods.length > 1
        ? {
            ...mod,
            displayName: title || mod._groupedTitle || mod.displayName || mod.name,
            isVirtual: true,
            flavors: groupedMods,
          }
        : mod
    );
  };

  const subtitleParts: string[] = [];
  if (validCreator) {
    subtitleParts.push(formatCleanModTitle(validCreator));
  } else {
    subtitleParts.push(fallbackTypeLabel);
  }
  if (groupedMods.length > 1) {
    subtitleParts.push(`${groupedMods.length} ${t("badge_modules_count", "Modules")}`);
  }
  if (hasUpdate && cleanNewVer) {
    subtitleParts.push(`↑ v${cleanNewVer}`);
  } else if (cleanInstalledVer) {
    subtitleParts.push(`v${cleanInstalledVer}`);
  }

  const versionMismatchRow = issueRows.find(
    (r, idx) => stackedIssues[idx]?.category === "version_mismatch"
  );
  const versionMismatchText = versionMismatchRow
    ? versionMismatchRow.tooltipLines.join(" • ")
    : undefined;

  const issueDescriptionText =
    missingDepTargets.length > 0
      ? `${t("tooltip_required", "Required:")} ${missingDepTargets
          .map((d) => {
            const cleanDep = formatCleanModTitle(d.name) || d.name;
            if (cleanDep.toLowerCase() === title.toLowerCase() && d.vaultModName) {
              return String(d.vaultModName).split(/[\\/]/).pop() || cleanDep;
            }
            return cleanDep;
          })
          .join(", ")}`
      : missingDlcLabels.length > 0
        ? `${t("tooltip_required", "Required:")} ${missingDlcLabels.join(", ")}`
        : customStatusReason || versionMismatchText || undefined;

  const combinedTooltipSummary =
    issueRows.length === 1
      ? issueRows[0].tooltipLines.join("\n")
      : issueRows
          .map((r) =>
            r.tooltipLines.length > 0
              ? `${r.issueLabel}: ${r.tooltipLines[0]}${
                  r.tooltipLines.length > 1 ? `\n${r.tooltipLines.slice(1).join("\n")}` : ""
                }`
              : r.issueLabel
          )
          .join("\n");

  const issueDescription = issueDescriptionText ? (
    <span className="relative inline-block w-full cursor-help">
      <span>{issueDescriptionText}</span>
      <HoverTooltip
        title={primaryIssue?.issueLabel || title}
        subtitle={combinedTooltipSummary || issueDescriptionText}
        variant={isAmber ? "warning" : "danger"}
      />
    </span>
  ) : undefined;

  return (
    <UniversalCard
      layout="vertical-compact"
      className={effectiveIgnored ? "opacity-55 grayscale-[35%]" : ""}
      title={title}
      subtitle={subtitleParts.join(" • ")}
      description={issueDescription}
      image={image}
      icon={modIcon}
      statusColor={isAmber ? "warning" : "danger"}
      onClick={openDossierForCard}
      onContextMenu={(e) => {
        const items: SanctuaryContextMenuItem[] = [
          {
            label: t("btn_inspect", "Inspect {Mod}"),
            icon: t("icon_open_in_new", "open_in_new"),
            onClick: openDossierForCard,
          },
        ];
        if (allow_write && toggleInActiveSet && vaultDepsToEquip.length > 0) {
          items.push({
            label: `${t("equip", "Equip")}: ${vaultDepsToEquip.map((d) => d.name).join(", ")}`,
            icon: t("icon_add_link", "add_link"),
            variant: "success",
            dividerBefore: true,
            onClick: () => {
              vaultDepsToEquip.forEach((d) => {
                if (d.vaultModName) {
                  toggleInActiveSet(d.vaultModName, false, false, true);
                }
              });
            },
          });
        } else if (missingDepTargets.length > 0 && missingDepTargets[0]?.url) {
          items.push({
            label: `${t("btn_get_dependency", "Get Dependency")}: ${missingDepTargets[0].name}`,
            icon: t("icon_download", "download"),
            dividerBefore: true,
            onClick: () => handleOpenUrl(missingDepTargets[0].url),
          });
        }
        if (hasUpdate && cleanNewVer) {
          items.push({
            label: `${t("btn_update", "Update")} (v${cleanNewVer})`,
            icon: t("icon_update", "update"),
            onClick: () => openModUpdate(),
          });
        }
        if (setIgnoredBroken && ignoredBroken instanceof Set) {
          items.push({
            label: effectiveIgnored
              ? t("bp_restore_alert", "Restore")
              : t("btn_ignore", "Ignore"),
            icon: effectiveIgnored
              ? t("icon_visibility", "visibility")
              : t("icon_visibility_off", "visibility_off"),
            dividerBefore: true,
            onClick: () => {
              const next = new Set(ignoredBroken);
              if (effectiveIgnored) {
                groupedMods.forEach((m) => next.delete(m.name));
              } else {
                groupedMods.forEach((m) => next.add(m.name));
              }
              setIgnoredBroken(next);
            },
          });
        }
        if (allow_write && toggleInActiveSet) {
          items.push({
            label: t("btn_remove", "{Remove}"),
            icon: t("icon_remove_circle_outline", "remove_circle_outline"),
            variant: "danger",
            dividerBefore: true,
            onClick: () => {
              groupedMods.forEach((m) => {
                toggleInActiveSet(m._originalSetName || m.name, true, true);
              });
            },
          });
        }
        openSanctuaryContextMenu(e, items);
      }}
      imageOverlay={
        primaryIssue ? (
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 max-w-[82%] pointer-events-auto">
            <span className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
              <span
                className={`material-symbols-outlined !text-[12px] shrink-0 ${
                  primaryIssue.type === "amber"
                    ? "text-[var(--warning)]"
                    : "text-[var(--danger)]"
                }`}
              >
                {primaryIssue.icon}
              </span>
              <span
                className={`truncate ${
                  primaryIssue.type === "amber"
                    ? "text-[var(--warning)]"
                    : "text-[var(--danger)]"
                }`}
              >
                {primaryIssue.issueLabel}
              </span>
              {extraIssues.length > 0 && (
                <span className="opacity-80 shrink-0">+{extraIssues.length}</span>
              )}
              <HoverTooltip
                title={
                  extraIssues.length > 0
                    ? issueRows.map((r) => r.issueLabel).join(" • ")
                    : primaryIssue.issueLabel
                }
                subtitle={combinedTooltipSummary}
                variant={primaryIssue.type === "amber" ? "warning" : "danger"}
              />
            </span>
          </div>
        ) : undefined
      }
      actions={
        setIgnoredBroken && ignoredBroken instanceof Set ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const next = new Set(ignoredBroken);
              if (effectiveIgnored) {
                groupedMods.forEach((m) => next.delete(m.name));
              } else {
                groupedMods.forEach((m) => next.add(m.name));
              }
              setIgnoredBroken(next);
            }}
            className="relative group/ignbtn w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined !text-[14px]">
              {effectiveIgnored
                ? t("icon_visibility", "visibility")
                : t("icon_visibility_off", "visibility_off")}
            </span>
            <HoverTooltip
              className="z-[100] !right-0 !translate-x-0 !left-auto"
              title={
                effectiveIgnored
                  ? t("bp_restore_alert", "Restore")
                  : t("btn_ignore", "Ignore")
              }
            />
          </button>
        ) : undefined
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[11px] font-semibold text-[var(--subtext)] truncate">
            {vaultDepsToEquip.length > 0
              ? t("dep_status_in_vault_ready", "In {Vault} • Ready to Equip")
              : missingDepTargets.length > 0
                ? t("dep_status_download_needed", "Dependency Required")
                : hasUpdate && cleanNewVer
                  ? `${t("updates_avail", "Update Ready")} • v${cleanNewVer}`
                  : groupedMods.length > 1
                    ? `${groupedMods.length} ${t("badge_modules_count", "Modules")}`
                    : primaryIssue?.issueLabel || t("action_required", "Action Required")}
          </span>

          <span className="relative text-[11px] font-bold text-[var(--subtext)] group-hover/card:text-[var(--accent)] flex items-center gap-1 transition-colors shrink-0 ml-auto">
            <span>
              {missingDepTargets.length > 0 || (hasUpdate && cleanNewVer)
                ? t("radar_resolve_short", "Resolve")
                : t("inspect", "Inspect")}
            </span>
            <span className="material-symbols-outlined !text-[14px]">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
            <HoverTooltip
              title={`${t("btn_inspect", "Inspect {Mod}")}: ${title}`}
              subtitle={combinedTooltipSummary}
            />
          </span>
        </div>
      }
    />
  );
}

export function renderGroupedIncompatibleSections({
  groupedBrokenMods,
  ignoredBroken,
  setIgnoredBroken,
  toggleInActiveSet,
  allow_write,
  t,
  activeGameSchema,
}: any) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
      {groupedBrokenMods.map((mod: any) => {
        const groupNames: string[] = mod._groupOriginalNames || [mod.name];
        const isGroupIgnored =
          ignoredBroken instanceof Set ? groupNames.every((n) => ignoredBroken.has(n)) : false;
        return (
          <IncompatibleModCard
            key={mod._groupedTitle || mod.name}
            mod={mod}
            isIgnored={isGroupIgnored}
            isAmber={mod._alert_type === "amber"}
            setIgnoredBroken={setIgnoredBroken}
            ignoredBroken={ignoredBroken}
            toggleInActiveSet={toggleInActiveSet}
            allow_write={allow_write}
            t={t}
            activeGameSchema={activeGameSchema}
          />
        );
      })}
    </div>
  );
}

export function ConflictComparisonCard({
  ac,
  ignoredConflicts,
  setIgnoredConflicts,
  showImages,
  allow_write,
  toggleInActiveSet,
  applyConflictOverride,
  scopeName,
  getPriorityDrop,
  activeGameSchema,
  t,
}: any) {
  const [isResolverOpen, setIsResolverOpen] = useState(false);
  const isIgnored = ignoredConflicts instanceof Set ? ignoredConflicts.has(ac.pairId) : false;
  const isTier4 = Number(ac.conflict?.severity_rank) === 4;

  const prefixA =
    String(ac.modA?._originalSetName || ac.modA?.name || "")
      .split(/[/\\]/)
      .slice(0, -1)
      .join("/") || "";
  const prefixB =
    String(ac.modB?._originalSetName || ac.modB?.name || "")
      .split(/[/\\]/)
      .slice(0, -1)
      .join("/") || "";
  const isWinnerA = prefixA.toLowerCase() === "sanctuary";
  const isWinnerB = prefixB.toLowerCase() === "sanctuary";

  const isDuplicateVariant =
    ac.conflict?.conflict_kind === "duplicate_variant" ||
    Number(ac.conflict?.severity_rank) === 2;
  const requiresDisablement =
    isTier4 ||
    isDuplicateVariant ||
    ac.conflict?.is_load_order_soluble === false;

  const iconName = isTier4
    ? t("icon_crisis_alert", "crisis_alert")
    : isDuplicateVariant
      ? t("icon_file_copy", "file_copy")
      : t("icon_tune", "tune");

  const imageA =
    showImages &&
    (ac.modA?.image_url || ac.modA?.imageUrl) &&
    String(ac.modA?.image_url || ac.modA?.imageUrl) !== "null"
      ? ac.modA.image_url || ac.modA.imageUrl
      : undefined;
  const imageB =
    showImages &&
    (ac.modB?.image_url || ac.modB?.imageUrl) &&
    String(ac.modB?.image_url || ac.modB?.imageUrl) !== "null"
      ? ac.modB.image_url || ac.modB.imageUrl
      : undefined;

  const mechanism = describeAgnosticConflictMechanism(ac.conflict || {}, t);
  const cleanNote = sanitizeConflictNote(ac.conflict?.resolution_note);
  const conflictTitle = cleanNote || mechanism.explanation;
  const conflictBadgeLabel =
    ac.conflict?.badge_label || mechanism.badgeLabel;

  const titleA = formatCleanModTitle(
    formatDisplayName(ac.modA?.displayName || ac.modA?.name || "")
  );
  const titleB = formatCleanModTitle(
    formatDisplayName(ac.modB?.displayName || ac.modB?.name || "")
  );
  const isScriptA = isScriptExtension(
    String(ac.modA?.name || ac.modA?._originalSetName || ""),
    activeGameSchema
  );
  const isScriptB = isScriptExtension(
    String(ac.modB?.name || ac.modB?._originalSetName || ""),
    activeGameSchema
  );
  const accentVar = isTier4
    ? "var(--danger)"
    : isDuplicateVariant
      ? "var(--accent)"
      : "var(--warning)";
  const chipColorClass = isTier4
    ? "text-[var(--danger)]"
    : isDuplicateVariant
      ? "text-[var(--accent)]"
      : "text-[var(--warning)]";

  const resolverConflictPayload = {
    ...ac.conflict,
    mod_pair: ac.pairId,
    modA: ac.modA?._originalSetName || ac.modA?.name || ac.conflict?.modA || titleA,
    modB: ac.modB?._originalSetName || ac.modB?.name || ac.conflict?.modB || titleB,
  };

  return (
    <>
    <UniversalCard
      layout="vertical-compact"
      className={isIgnored ? "opacity-55 grayscale-[35%]" : ""}
      title={
        <div className="flex flex-col gap-1.5 w-full min-w-0">
          <div className="text-[13.5px] font-bold text-[var(--text)] leading-snug line-clamp-1">
            {titleA}
          </div>
          <div className="flex items-center gap-2 w-full">
            <span className="px-1.5 py-0.5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] shrink-0 leading-none">
              {t("vs", "VS")}
            </span>
            <div className="h-px flex-1 bg-[color-mix(in_srgb,var(--text)_10%,transparent)]" />
          </div>
          <div className="text-[13.5px] font-bold text-[var(--text)] leading-snug line-clamp-1">
            {titleB}
          </div>
        </div>
      }
      description={
        <span className="relative inline-block w-full cursor-help">
          <span>{conflictTitle}</span>
          <HoverTooltip
            title={conflictBadgeLabel}
            subtitle={conflictTitle}
            variant={isTier4 ? "danger" : "warning"}
          />
        </span>
      }
      image={imageA || imageB}
      icon={iconName}
      statusColor={isTier4 ? "danger" : isDuplicateVariant ? "accent" : "warning"}
      onClick={() => setIsResolverOpen(true)}
      onContextMenu={(e) => {
        const items: SanctuaryContextMenuItem[] = [
          {
            label: t("radar_inspect_btn", "Inspect & Resolve"),
            icon: t("icon_troubleshoot", "troubleshoot"),
            onClick: () => setIsResolverOpen(true),
          },
        ];
        if (ac.modA) {
          items.push({
            label: `${t("btn_inspect", "Inspect {Mod}")}: ${titleA}`,
            icon: t("icon_open_in_new", "open_in_new"),
            dividerBefore: true,
            onClick: () => openModDossier(ac.modA),
          });
        }
        if (ac.modB) {
          items.push({
            label: `${t("btn_inspect", "Inspect {Mod}")}: ${titleB}`,
            icon: t("icon_open_in_new", "open_in_new"),
            onClick: () => openModDossier(ac.modB),
          });
        }
        if (setIgnoredConflicts && ignoredConflicts instanceof Set) {
          items.push({
            label: isIgnored
              ? t("bp_restore_alert", "Restore Alert")
              : t("btn_ignore", "Ignore"),
            icon: isIgnored
              ? t("icon_visibility", "visibility")
              : t("icon_visibility_off", "visibility_off"),
            dividerBefore: items.length > 0,
            onClick: () => {
              const next = new Set(ignoredConflicts);
              if (isIgnored) next.delete(ac.pairId);
              else next.add(ac.pairId);
              setIgnoredConflicts(next);
            },
          });
        }
        openSanctuaryContextMenu(e, items);
      }}
      customIcon={
        <RadarPairPreviewBanner
          leftIcon={iconName}
          leftPrimary={t("vs", "VS")}
          accentColorVar={accentVar}
          topIcon={isScriptA ? t("icon_code", "code") : t("icon_deployed_code", "deployed_code")}
          topLabel={titleA}
          bottomIcon={isScriptB ? t("icon_code", "code") : t("icon_deployed_code", "deployed_code")}
          bottomLabel={titleB}
        />
      }
      imageOverlay={
        <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 max-w-[82%] pointer-events-auto">
          <span className={`${VAULT_CHIP_CLASS} relative cursor-help`}>
            <span className={`material-symbols-outlined !text-[12px] ${chipColorClass}`}>
              {iconName}
            </span>
            <span className={`truncate ${chipColorClass}`}>{conflictBadgeLabel}</span>
            <HoverTooltip
              title={conflictBadgeLabel}
              subtitle={conflictTitle}
              variant={isTier4 ? "danger" : "warning"}
            />
          </span>
        </div>
      }
      actions={
        setIgnoredConflicts && ignoredConflicts instanceof Set ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const next = new Set(ignoredConflicts);
              if (isIgnored) next.delete(ac.pairId);
              else next.add(ac.pairId);
              setIgnoredConflicts(next);
            }}
            className="relative group/ignbtn w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined !text-[14px]">
              {isIgnored
                ? t("icon_visibility", "visibility")
                : t("icon_visibility_off", "visibility_off")}
            </span>
            <HoverTooltip
              className="z-[100] !right-0 !translate-x-0 !left-auto"
              title={
                isIgnored
                  ? t("bp_restore_alert", "Restore Alert")
                  : t("btn_ignore", "Ignore")
              }
            />
          </button>
        ) : undefined
      }
      footer={
        <div
          className="flex items-center justify-between gap-2 w-full"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="text-[11px] font-semibold text-[var(--subtext)] truncate">
            {requiresDisablement
              ? t("radar_footer_keep_one", "Keep One Active")
              : isWinnerA
                ? `${t("radar_winner_prefix", "Winner")}: ${titleA}`
                : isWinnerB
                  ? `${t("radar_winner_prefix", "Winner")}: ${titleB}`
                  : t("radar_footer_choose_winner", "Choose Load Winner")}
          </span>
          <span className="relative text-[11px] font-bold text-[var(--subtext)] group-hover/card:text-[var(--accent)] flex items-center gap-1 transition-colors shrink-0 ml-auto">
            <span>{t("radar_resolve_short", "Resolve")}</span>
            <span className="material-symbols-outlined !text-[14px]">
              {t("icon_arrow_forward", "arrow_forward")}
            </span>
            <HoverTooltip
              title={t("radar_inspect_btn", "Inspect & Resolve")}
              subtitle={`${titleA}\n${t("vs", "VS")} ${titleB}`}
            />
          </span>
        </div>
      }
    />
    {isResolverOpen && (
      <ConflictResolutionSidebar
        conflict={resolverConflictPayload}
        loadOrderInfo={{ winner: isWinnerA ? "A" : isWinnerB ? "B" : null }}
        scanScope={scopeName}
        onClose={() => setIsResolverOpen(false)}
        onVault={(modName: string) => {
          if (toggleInActiveSet) {
            toggleInActiveSet(modName, true, true);
          }
        }}
        onOverride={(winnerName: string, modPair: string) => {
          if (applyConflictOverride && scopeName) {
            applyConflictOverride(winnerName, modPair, scopeName);
          }
        }}
        onIgnore={
          setIgnoredConflicts && ignoredConflicts instanceof Set
            ? (modPair: string) => {
                const next = new Set(ignoredConflicts);
                next.add(modPair);
                setIgnoredConflicts(next);
              }
            : undefined
        }
      />
    )}
    </>
  );
}

export default function CommandIncompatiblePanel({
  isOpen,
  onClose,
  activeMods,
  allow_write,
  toggleInActiveSet,
}: any) {
  const { t } = useLexicon();
  const { ownedDLC, maskedDLC, selectedVersion, activeGameSchema } = useStore(
    useShallow((s) => ({
      ownedDLC: s.ownedDLC,
      maskedDLC: s.maskedDLC,
      selectedVersion: s.selectedVersion,
      activeGameSchema: s.activeGameSchema,
    }))
  );
  const [ignoredBroken, setIgnoredBroken] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  const brokenMods = useMemo(() => {
    return (activeMods || [])
      .map((mod: any) =>
        evaluateModIssues(mod, {
          activeMods,
          selectedVersion,
          ownedDLC,
          maskedDLC,
          t,
          activeGameSchema,
        })
      )
      .filter(Boolean)
      .sort((a: any, b: any) => {
        if (a._alert_type === "red" && b._alert_type === "amber") return -1;
        if (a._alert_type === "amber" && b._alert_type === "red") return 1;
        return 0;
      });
  }, [activeMods, selectedVersion, ownedDLC, maskedDLC, t, activeGameSchema]);

  const redMods = useMemo(
    () => brokenMods.filter((m: any) => m._alert_type === "red"),
    [brokenMods]
  );
  const amberMods = useMemo(
    () => brokenMods.filter((m: any) => m._alert_type === "amber"),
    [brokenMods]
  );
  const groupedBrokenMods = useMemo(() => groupBrokenMods(brokenMods), [brokenMods]);
  const groupedRedMods = useMemo(
    () => groupedBrokenMods.filter((m: any) => m._alert_type === "red"),
    [groupedBrokenMods]
  );
  const groupedAmberMods = useMemo(
    () => groupedBrokenMods.filter((m: any) => m._alert_type === "amber"),
    [groupedBrokenMods]
  );

  const corruptedCount = useMemo(
    () =>
      groupedBrokenMods.filter((m: any) =>
        (Array.isArray(m._categories) ? m._categories : [m._alert_category]).includes("corrupted")
      ).length,
    [groupedBrokenMods]
  );
  const mismatchCount = useMemo(
    () =>
      groupedBrokenMods.filter((m: any) =>
        (Array.isArray(m._categories) ? m._categories : [m._alert_category]).includes(
          "version_mismatch"
        )
      ).length,
    [groupedBrokenMods]
  );
  const filteredGroupedBrokenMods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groupedBrokenMods.filter((mod: any) => {
      const cats: string[] = Array.isArray(mod._categories)
        ? mod._categories
        : [mod._alert_category];

      if (categoryFilter === "corrupted") {
        if (!cats.includes("corrupted")) return false;
      } else if (categoryFilter === "version_mismatch") {
        if (!cats.includes("version_mismatch")) return false;
      } else if (categoryFilter === "missing_reqs") {
        if (!cats.includes("missing_dlc") && !cats.includes("missing_deps")) {
          return false;
        }
      } else if (categoryFilter === "unstable") {
        if (!cats.includes("unstable") && mod._alert_type !== "amber") return false;
      }

      if (!q) return true;
      const title = String(mod._groupedTitle || mod.displayName || mod.name || "").toLowerCase();
      const author = String(mod.author || "").toLowerCase();
      const reason = String(mod._alert_reason || "").toLowerCase();
      return title.includes(q) || author.includes(q) || reason.includes(q);
    });
  }, [groupedBrokenMods, searchQuery, categoryFilter]);

  const panelIcon =
    redMods.length > 0 ? t("icon_gpp_bad", "gpp_bad") : t("icon_gpp_maybe", "gpp_maybe");

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("citizen_action_incompatible", "Incompatible")}
      subtitle={t("incompatible_broken", "Incompatible {Mods}")}
      icon={panelIcon}
      iconColorClass={redMods.length > 0 ? "text-[var(--danger)]" : "text-[var(--warning)]"}
      widthClass="w-[94vw] md:w-[820px] lg:w-[880px]"
      headerActions={
        allow_write && (redMods.length > 0 || amberMods.length > 0) ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_remove_circle_outline", "remove_circle_outline")}
              tooltip={`${t("btn_remove", "{Remove}")} ${groupedRedMods.length + groupedAmberMods.length} ${t("term_mods", "{Mods}")}`}
              tooltipSubtitle={`${t("bp_purge_unstable", "{Remove} {0} Unstable").replace(/^.*\{0\}\s*/, `${groupedAmberMods.length} `)}\n${t("bp_purge_corrupted", "{Remove} {0} Corrupted").replace(/^.*\{0\}\s*/, `${groupedRedMods.length} `)}`}
              variant={groupedRedMods.length > 0 ? "danger" : "warning"}
              onClick={() => {
                brokenMods.forEach((m: any) =>
                  toggleInActiveSet && toggleInActiveSet(m._originalSetName || m.name, true, true)
                );
              }}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={panelIcon}
          overline={t("citizen_action_incompatible", "Incompatible")}
          title={t("incompatible_broken", "Incompatible {Mods}")}
          description={t("action_required", "Action Required")}
          badge={`${groupedBrokenMods.length} ${t("term_mods", "Items")}`}
          badgeIcon={panelIcon}
          variant={
            redMods.length > 0
              ? "danger"
              : groupedBrokenMods.length > 0
                ? "warning"
                : "success"
          }
        />

        {groupedBrokenMods.length > 0 && (
          <SidePanelFilterBar className="sm:grid-cols-3 gap-2.5">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={panelIcon}
              label={t("filter_all", "All")}
              number={groupedBrokenMods.length}
              colorClass={redMods.length > 0 ? "text-[var(--danger)]" : "text-[var(--warning)]"}
              isActive={categoryFilter === "all"}
              onClick={() => setCategoryFilter("all")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_broken_image", "broken_image")}
              label={t("status_corrupted", "Corrupted")}
              number={corruptedCount}
              colorClass="text-[var(--danger)]"
              isActive={categoryFilter === "corrupted"}
              onClick={() =>
                setCategoryFilter(categoryFilter === "corrupted" ? "all" : "corrupted")
              }
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_sports_esports", "sports_esports")}
              label={t("modal_version_mismatch", "Version Mismatch")}
              number={mismatchCount}
              colorClass="text-[var(--danger)]"
              isActive={categoryFilter === "version_mismatch"}
              onClick={() =>
                setCategoryFilter(
                  categoryFilter === "version_mismatch" ? "all" : "version_mismatch"
                )
              }
            />
          </SidePanelFilterBar>
        )}

        {groupedBrokenMods.length > 0 && (
          <ActionPill
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={t("nav_search", "Search...")}
            primaryPopover={{
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters"),
              content: (
                <div className="flex flex-col gap-4 w-[280px] p-3">
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                      {t("status", "Status")}
                    </span>
                    <InlineFilterGroup
                      value={categoryFilter}
                      onChange={(v: string) => setCategoryFilter(v)}
                      options={[
                        { id: "all", label: t("filter_all", "All") },
                        { id: "corrupted", label: t("status_corrupted", "Corrupted") },
                        { id: "version_mismatch", label: t("modal_version_mismatch", "Version Mismatch") },
                        { id: "missing_reqs", label: t("badge_missing_dep", "Missing Dependency") },
                        { id: "unstable", label: t("label_unstable", "Unstable") },
                      ]}
                    />
                  </div>
                </div>
              ),
            }}
          />
        )}

        {filteredGroupedBrokenMods.length === 0 ? (
          <EmptyState
            icon={t("icon_check_circle", "check_circle")}
            title={t("no_incompatible_detected", "No Incompatible {Mods} Detected")}
          />
        ) : (
          <UniversalGroup
            title={`${t("citizen_action_incompatible", "Incompatible")} (${filteredGroupedBrokenMods.length})`}
            icon={panelIcon}
            headerAction={
              allow_write && toggleInActiveSet ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    filteredGroupedBrokenMods.forEach((mod: any) => {
                      const members: any[] =
                        Array.isArray(mod._groupedMods) && mod._groupedMods.length > 0
                          ? mod._groupedMods
                          : [mod];
                      members.forEach((m: any) => {
                        toggleInActiveSet(m._originalSetName || m.name, true, true);
                      });
                    });
                  }}
                  className={`relative group/subaction w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] ${
                    filteredGroupedBrokenMods.some((m: any) => m._alert_type === "red")
                      ? "text-[var(--danger)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)]"
                      : "text-[var(--warning)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:bg-[color-mix(in_srgb,var(--warning)_10%,transparent)]"
                  } flex items-center justify-center transition-all cursor-pointer shrink-0`}
                >
                  <span className="material-symbols-outlined !text-[15px]">
                    {t("icon_remove_circle_outline", "remove_circle_outline")}
                  </span>
                  <HoverTooltip
                    className="z-[100] !right-0 !translate-x-0 !left-auto"
                    title={(filteredGroupedBrokenMods.some((m: any) => m._alert_type === "red")
                      ? t("bp_purge_corrupted", "{Remove} {0} Corrupted")
                      : t("bp_purge_unstable", "{Remove} {0} Unstable")
                    ).replace("{0}", String(filteredGroupedBrokenMods.length))}
                    icon={t("icon_remove_circle_outline", "remove_circle_outline")}
                    variant={
                      filteredGroupedBrokenMods.some((m: any) => m._alert_type === "red")
                        ? "danger"
                        : "warning"
                    }
                  />
                </button>
              ) : undefined
            }
          >
            {renderGroupedIncompatibleSections({
              groupedBrokenMods: filteredGroupedBrokenMods,
              ignoredBroken,
              setIgnoredBroken,
              toggleInActiveSet,
              allow_write,
              t,
              activeGameSchema,
            })}
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}

