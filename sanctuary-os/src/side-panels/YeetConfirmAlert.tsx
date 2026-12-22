import { useLexicon } from "../LexiconContext";
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  ActionButton,
  VAULT_CHIP_CLASS,
  formatDisplayName,
  mapDlcCode,
  openModDossier,
} from "../shared";

export function YeetConfirmAlert({
  yeetConfirmPending,
  setYeetConfirmPending,
}: any) {
  const { t } = useLexicon();

  if (!yeetConfirmPending) return null;

  const mode = String(yeetConfirmPending?.mode || "yeet_cascade");
  const isPreEquip = mode === "pre_equip" || mode === "highlander_swap";

  const handleConfirm = () => {
    const cb = yeetConfirmPending.onConfirm;
    setYeetConfirmPending(null);
    cb?.();
  };

  const handleKeepBoth = () => {
    const cb = yeetConfirmPending.onKeepBoth;
    setYeetConfirmPending(null);
    cb?.();
  };

  const handleInspectRow = (item: any) => {
    const target =
      typeof item === "string"
        ? item
        : item?.targetMod || item?.rawName || item?.name || item?.dbId || item?.hash;
    if (target) {
      openModDossier(target);
    }
  };

  const getCascadeBadgeLabel = (item: any): string => {
    const rk = typeof item === "object" ? String(item?.reasonKind || "") : "";
    if (rk === "twin") return t("editor_twin", "Twin");
    if (rk === "addon") return t("editor_addon", "Addon");
    if (rk === "flavor") return t("studio_badge_flavor", "Flavor");
    if (rk === "folder_member") return t("module", "Module");
    if (rk === "core") return t("core_artifact", "Core {Mod}");
    if (rk === "dependency") return t("req_short", "Required");
    return t("protocol_override", "Dependent");
  };

  const renderClickableModRow = ({
    key,
    item,
    icon,
    colorVar,
    badgeLabel,
    subtitle,
  }: {
    key: string | number;
    item: any;
    icon: string;
    colorVar: "--danger" | "--warning" | "--accent" | "--success";
    badgeLabel: string;
    subtitle?: string;
  }) => {
    const title =
      typeof item === "string"
        ? formatDisplayName(item)
        : item?.displayName || formatDisplayName(item?.name || item?.rawName || "");
    const colorClass = `text-[var(${colorVar})]`;

    return (
      <div
        key={key}
        onClick={() => handleInspectRow(item)}
        className="group/alertrow glass-surface rounded-xl px-4 py-3 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] flex items-center justify-between gap-3 cursor-pointer transition-all"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] ${colorClass} flex items-center justify-center shrink-0`}
          >
            <span className="material-symbols-outlined !text-[16px]">{icon}</span>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs sm:text-sm font-bold text-[var(--text)] group-hover/alertrow:text-[var(--accent)] transition-colors truncate">
              {title}
            </span>
            {subtitle && (
              <span className="text-[10px] font-semibold text-[var(--subtext)] truncate">
                {subtitle}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
            <span className={`material-symbols-outlined !text-[12px] shrink-0 ${colorClass}`}>
              {icon}
            </span>
            <span>{badgeLabel}</span>
          </span>
          <span className="material-symbols-outlined !text-[15px] text-[var(--subtext)] group-hover/alertrow:text-[var(--accent)] transition-colors shrink-0">
            {t("icon_open_in_new", "open_in_new")}
          </span>
        </div>
      </div>
    );
  };

  if (isPreEquip) {
    const rivals: any[] = Array.isArray(yeetConfirmPending?.rivals)
      ? yeetConfirmPending.rivals
      : [];
    const autoEquipItems: any[] = Array.isArray(yeetConfirmPending?.autoEquipItems)
      ? yeetConfirmPending.autoEquipItems
      : [];
    const fatalConflicts: any[] = Array.isArray(yeetConfirmPending?.fatalConflicts)
      ? yeetConfirmPending.fatalConflicts
      : [];
    const tier3Conflicts: any[] = Array.isArray(yeetConfirmPending?.tier3Conflicts)
      ? yeetConfirmPending.tier3Conflicts
      : [];
    const brokenMods: any[] = Array.isArray(yeetConfirmPending?.brokenMods)
      ? yeetConfirmPending.brokenMods
      : [];
    const unstableMods: any[] = Array.isArray(yeetConfirmPending?.unstableMods)
      ? yeetConfirmPending.unstableMods
      : [];
    const missingDeps: any[] = Array.isArray(yeetConfirmPending?.missingDeps)
      ? yeetConfirmPending.missingDeps
      : [];
    const missingPacks: string[] = Array.isArray(yeetConfirmPending?.missingPacks)
      ? yeetConfirmPending.missingPacks
      : [];
    const isGameVersionMismatch = Boolean(yeetConfirmPending?.isGameVersionMismatch);
    const requiredGameVersion = String(yeetConfirmPending?.requiredGameVersion || "");
    const selectedGameVersion = String(yeetConfirmPending?.selectedGameVersion || "");
    const slotName = String(yeetConfirmPending?.slotName || "").trim();
    const targetTitle = String(yeetConfirmPending?.targetTitle || "").trim();

    const swapSlotTitle = slotName
      ? `${t("highlander_exclusive_slot", "Exclusive Slot")}: ${slotName}`
      : rivals.some((r) => r?.reasonKind === "swap_beta")
        ? t("beta_swap_title", "Beta Variant Swap")
        : t("flavor_swap", "Flavor Swap");

    const primaryTitle =
      fatalConflicts.length > 0
        ? t("fatal_conflict", "Severity 4 Collision")
        : brokenMods.length > 0
          ? t("broken_artifacts", "Corrupted {Mods}")
          : missingDeps.length > 0
            ? t("missing_artifacts", "Missing {Mods}")
            : missingPacks.length > 0
              ? t("missing_dlc", "Missing DLC")
              : isGameVersionMismatch
                ? t("unsupported_version", "Unsupported Game Version")
                : unstableMods.length > 0
                  ? t("unstable_mod_alert_title", "Unstable {Mod}")
                  : rivals.length > 0
                    ? swapSlotTitle
                    : tier3Conflicts.length > 0
                      ? t("tier3_conflict", "Severity 3 Collision")
                      : t("linked_equip_cascade_title", "Linked {Mods} Auto-Equip");

    const primaryIcon =
      fatalConflicts.length > 0
        ? t("icon_swords", "swords")
        : brokenMods.length > 0
          ? t("icon_pest_control", "pest_control")
          : missingDeps.length > 0
            ? t("icon_extension_off", "extension_off")
            : missingPacks.length > 0
              ? t("icon_redeem", "redeem")
              : isGameVersionMismatch
                ? t("icon_update_disabled", "update_disabled")
                : unstableMods.length > 0
                  ? t("icon_warning", "warning")
                  : rivals.length > 0
                    ? slotName
                      ? t("icon_workspace_premium", "workspace_premium")
                      : t("icon_swap_horiz", "swap_horiz")
                    : tier3Conflicts.length > 0
                      ? t("icon_tune", "tune")
                      : t("icon_library_add", "library_add");

    const primaryVariant: "danger" | "warning" | "accent" =
      fatalConflicts.length > 0 ||
      brokenMods.length > 0 ||
      missingDeps.length > 0
        ? "danger"
        : missingPacks.length > 0 ||
            isGameVersionMismatch ||
            unstableMods.length > 0 ||
            tier3Conflicts.length > 0
          ? "warning"
          : "accent";

    const confirmLabel =
      rivals.length > 0
        ? t("btn_swap_mods", "Swap {Mods}")
        : primaryVariant !== "accent"
          ? t("btn_equip_anyway", "Proceed Anyway")
          : t("btn_equip", "Equip {Mod}");

    return (
      <SidePanel
        isOpen={!!yeetConfirmPending}
        onClose={() => setYeetConfirmPending(null)}
        title={primaryTitle}
        subtitle={
          targetTitle ||
          t("swap_alert_subtitle", "Review affected {mods} before equipping")
        }
        icon={primaryIcon}
        iconColorClass={
          primaryVariant === "danger"
            ? "text-[var(--danger)]"
            : primaryVariant === "warning"
              ? "text-[var(--warning)]"
              : "text-[var(--accent)]"
        }
        backdropZ="z-[125000]"
        panelZ="z-[125001]"
        widthClass="w-[90vw] md:w-[620px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={
                rivals.length > 0
                  ? t("icon_swap_horiz", "swap_horiz")
                  : t("icon_check", "check")
              }
              tooltip={confirmLabel}
              variant={primaryVariant}
              onClick={handleConfirm}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={primaryIcon}
            overline={t("protocol_override", "Atomic Logic Pre-Flight")}
            title={primaryTitle}
            description={
              rivals.length > 0
                ? t(
                    "highlander_swap_prompt_desc",
                    "Another {mod} in this exclusive slot is already equipped. Swap to replace it cleanly, or keep both equipped and track the overlap in Conflict Radar."
                  )
                : t(
                    "atomic_preflight_click_to_inspect_desc",
                    "Click any {mod} below to open its Dossier and inspect before confirming."
                  )
            }
            badge={slotName || targetTitle || undefined}
            badgeIcon={primaryIcon}
            variant={primaryVariant}
          >
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <ActionButton
                variant="glass"
                icon={t("icon_close", "close")}
                label={t("cancel", "Cancel")}
                onClick={() => setYeetConfirmPending(null)}
              />
              {rivals.length > 0 && yeetConfirmPending?.onKeepBoth && (
                <ActionButton
                  variant="glass"
                  icon={t("icon_layers", "layers")}
                  label={t("btn_keep_both", "Keep Both")}
                  onClick={handleKeepBoth}
                />
              )}
              <ActionButton
                variant={primaryVariant}
                icon={
                  rivals.length > 0
                    ? t("icon_swap_horiz", "swap_horiz")
                    : t("icon_check_circle", "check_circle")
                }
                label={confirmLabel}
                onClick={handleConfirm}
              />
            </div>
          </SidePanelHeroCard>

          {autoEquipItems.length > 0 && (
            <UniversalGroup
              title={`${t("will_also_equip", "Will Also Equip")} (${autoEquipItems.length})`}
              icon={t("icon_library_add", "library_add")}
              headerColorClass="text-[var(--accent)]"
            >
              <div className="flex flex-col gap-2.5">
                {autoEquipItems.map((ae, i) =>
                  renderClickableModRow({
                    key: ae.rawName || i,
                    item: ae,
                    icon:
                      ae.reasonKind === "twin"
                        ? t("icon_account_tree", "account_tree")
                        : t("icon_add_link", "add_link"),
                    colorVar: "--accent",
                    badgeLabel: getCascadeBadgeLabel(ae),
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {rivals.length > 0 && (
            <UniversalGroup
              title={`${t("flavor_replaced", "Will Replace")} (${rivals.length})`}
              icon={t("icon_swap_horiz", "swap_horiz")}
              headerColorClass="text-[var(--accent)]"
            >
              <div className="flex flex-col gap-2.5">
                {rivals.map((rv, i) =>
                  renderClickableModRow({
                    key: rv.rawName || rv.name || i,
                    item: rv,
                    icon: t("icon_swap_horiz", "swap_horiz"),
                    colorVar: "--accent",
                    badgeLabel: t("flavor_replaced", "Will Replace"),
                    subtitle: rv.slotLabel
                      ? `${t("highlander_exclusive_slot", "Exclusive Slot")}: ${rv.slotLabel}`
                      : undefined,
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {fatalConflicts.length > 0 && (
            <UniversalGroup
              title={`${t("fatal_conflict", "Severity 4 Collision")} (${fatalConflicts.length})`}
              icon={t("icon_swords", "swords")}
              headerColorClass="text-[var(--danger)]"
            >
              <div className="flex flex-col gap-2.5">
                {fatalConflicts.map((fc, i) =>
                  renderClickableModRow({
                    key: fc.rawName || i,
                    item: fc,
                    icon: t("icon_swords", "swords"),
                    colorVar: "--danger",
                    badgeLabel: t("artifact_removed", "Will {Remove}"),
                    subtitle: fc.note || undefined,
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {tier3Conflicts.length > 0 && (
            <UniversalGroup
              title={`${t("tier3_conflict", "Severity 3 Collision")} (${tier3Conflicts.length})`}
              icon={t("icon_tune", "tune")}
              headerColorClass="text-[var(--warning)]"
            >
              <div className="flex flex-col gap-2.5">
                {tier3Conflicts.map((tc, i) =>
                  renderClickableModRow({
                    key: tc.rawName || i,
                    item: tc,
                    icon: t("icon_tune", "tune"),
                    colorVar: "--warning",
                    badgeLabel: t("tier3_conflict", "Severity 3 Collision"),
                    subtitle: tc.note || undefined,
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {brokenMods.length > 0 && (
            <UniversalGroup
              title={`${t("broken_artifacts", "Corrupted {Mods}")} (${brokenMods.length})`}
              icon={t("icon_pest_control", "pest_control")}
              headerColorClass="text-[var(--danger)]"
            >
              <div className="flex flex-col gap-2.5">
                {brokenMods.map((bm, i) =>
                  renderClickableModRow({
                    key: bm.rawName || i,
                    item: bm,
                    icon: t("icon_pest_control", "pest_control"),
                    colorVar: "--danger",
                    badgeLabel: t("status_corrupted", "Corrupted"),
                    subtitle: bm.note || undefined,
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {unstableMods.length > 0 && (
            <UniversalGroup
              title={`${t("unstable_mod_alert_title", "Unstable {Mod}")} (${unstableMods.length})`}
              icon={t("icon_warning", "warning")}
              headerColorClass="text-[var(--warning)]"
            >
              <div className="flex flex-col gap-2.5">
                {unstableMods.map((um, i) =>
                  renderClickableModRow({
                    key: um.rawName || i,
                    item: um,
                    icon: t("icon_warning", "warning"),
                    colorVar: "--warning",
                    badgeLabel: t("label_unstable", "Unstable"),
                    subtitle: um.note || undefined,
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {missingDeps.length > 0 && (
            <UniversalGroup
              title={`${t("missing_artifacts", "Missing {Mods}")} (${missingDeps.length})`}
              icon={t("icon_extension_off", "extension_off")}
              headerColorClass="text-[var(--danger)]"
            >
              <div className="flex flex-col gap-2.5">
                {missingDeps.map((md, i) =>
                  renderClickableModRow({
                    key: md.rawName || i,
                    item: md,
                    icon: t("icon_extension_off", "extension_off"),
                    colorVar: "--danger",
                    badgeLabel: t("status_missing", "Missing"),
                  })
                )}
              </div>
            </UniversalGroup>
          )}

          {isGameVersionMismatch && (
            <UniversalGroup
              title={t("unsupported_version", "Unsupported Game Version")}
              icon={t("icon_update_disabled", "update_disabled")}
              headerColorClass="text-[var(--warning)]"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StatBox
                  label={t("required_version", "Required Game Version")}
                  value={requiredGameVersion || t("unknown", "Unknown")}
                  icon={t("icon_sports_esports", "sports_esports")}
                  iconColorClass="text-[var(--warning)]"
                />
                <StatBox
                  label={t("label_game_version", "Game Version")}
                  value={selectedGameVersion || t("unknown", "Unknown")}
                  icon={t("icon_verified", "verified")}
                  iconColorClass="text-[var(--accent)]"
                />
              </div>
            </UniversalGroup>
          )}

          {missingPacks.length > 0 && (
            <UniversalGroup
              title={`${t("missing_dlc", "Missing DLC")} (${missingPacks.length})`}
              icon={t("icon_redeem", "redeem")}
              headerColorClass="text-[var(--danger)]"
            >
              <div className="flex flex-col gap-2.5">
                {missingPacks.map((p) => (
                  <div
                    key={p}
                    className="glass-surface rounded-xl px-4 py-3 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[var(--danger)] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_redeem", "redeem")}
                        </span>
                      </div>
                      <span className="text-xs sm:text-sm font-bold text-[var(--text)] truncate">
                        {mapDlcCode(p)}
                      </span>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
                      {p.split(" ")[0].toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>
    );
  }

  const casualties: any[] = Array.isArray(yeetConfirmPending?.casualties)
    ? yeetConfirmPending.casualties
    : [];

  // Post-Dev.21 Audit §3.1: per-file VFS masking leaves the parent {Mod} equipped, so Yeet Cascade never fires.
  // This mode reuses the cascade layout to warn that coupled Twins / dependents will lose the masked file.
  const isMaskCohesion = mode === "vfs_mask_cohesion";
  const alertTitle = isMaskCohesion
    ? t("vfs_mask_cohesion_title", "Hiding a Coupled File")
    : t("yeet_cascade_detected", "Cascade Removal Detected");
  const alertDescription = isMaskCohesion
    ? t(
        "vfs_mask_cohesion_desc",
        "This file belongs to a coupled Twin, suite, or prerequisite chain. Hiding it keeps the parent {mod} equipped, so the {mods} below stay deployed without it and may break. Click any {mod} to inspect its Dossier."
      )
    : t(
        "yeet_click_to_inspect_desc",
        "These coupled Twins, Add-ons, or dependent {mods} will also be unequipped. Click any {mod} to inspect its Dossier."
      );
  const confirmIcon = isMaskCohesion ? t("icon_visibility_off", "visibility_off") : t("icon_delete", "delete");
  const confirmLabel = isMaskCohesion
    ? t("vfs_mask_cohesion_confirm", "Hide Anyway")
    : t("yeet_btn_confirm", "Confirm Removal");
  const confirmVariant = isMaskCohesion ? "warning" : "danger";
  const accentVar: "--danger" | "--warning" = isMaskCohesion ? "--warning" : "--danger";

  return (
    <SidePanel
      isOpen={!!yeetConfirmPending}
      onClose={() => setYeetConfirmPending(null)}
      title={alertTitle}
      subtitle={
        yeetConfirmPending?.targetTitle ||
        t("yeet_removing_following", "Removing the following coupled or dependent {mods}")
      }
      icon={t("icon_warning_amber", "warning")}
      iconColorClass={`text-[var(${accentVar})] animate-pulse`}
      backdropZ="z-[125000]"
      panelZ="z-[125001]"
      widthClass="w-[90vw] md:w-[620px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={confirmIcon}
            tooltip={confirmLabel}
            variant={confirmVariant as any}
            onClick={handleConfirm}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_warning_amber", "warning")}
          overline={t("protocol_override", "Protocol Override")}
          title={alertTitle}
          description={alertDescription}
          badge={`${casualties.length} ${t("term_mods", "{Mods}")}`}
          badgeIcon={confirmIcon}
          variant={confirmVariant as any}
        >
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <ActionButton
              variant="glass"
              icon={t("icon_close", "close")}
              label={t("cancel", "Cancel")}
              onClick={() => setYeetConfirmPending(null)}
            />
            <ActionButton
              variant={confirmVariant as any}
              icon={confirmIcon}
              label={confirmLabel}
              onClick={handleConfirm}
            />
          </div>
        </SidePanelHeroCard>

        <UniversalGroup
          title={`${t("yeet_removing_following", "Affected {Mods}")} (${casualties.length})`}
          icon={confirmIcon}
          headerColorClass={`text-[var(${accentVar})]`}
        >
          <div className="flex flex-col gap-2.5">
            {casualties.map((c: any, i: number) =>
              renderClickableModRow({
                key: (typeof c === "object" ? c?.rawName || c?.name : c) || i,
                item: c,
                icon:
                  typeof c === "object" && c?.reasonKind === "twin"
                    ? t("icon_account_tree", "account_tree")
                    : confirmIcon,
                colorVar: accentVar,
                badgeLabel: getCascadeBadgeLabel(c),
              })
            )}
          </div>
        </UniversalGroup>
      </div>
    </SidePanel>
  );
}
