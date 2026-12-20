import { useMemo, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import {
  ActionButton,
  ActionPill,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../universal/UniversalCard";

export type EntrySetupViewMode = "new" | "version" | "module";

export function ArtifactEntryChoice({
  activeSandboxMod,
  sandboxDraftOptions = [],
  onSelectSandboxDraft,
  initialSetupView = "new",
  entryLinkMode,
  setEntryLinkMode,
  entryModuleRole,
  setEntryModuleRole,
  entryTargetMod,
  setEntryTargetMod,
  myModCandidates,
  isPullingFromTarget,
  onStartNewMod,
  onPullFromExistingMod,
  onCancelRelink,
  currentLinkedLabel,
}: {
  activeSandboxMod?: any;
  sandboxDraftOptions?: any[];
  onSelectSandboxDraft?: (draft: any) => void;
  initialSetupView?: EntrySetupViewMode;
  entryLinkMode: "version" | "module";
  setEntryLinkMode: (mode: "version" | "module") => void;
  entryModuleRole: "twin" | "addon" | "flavor" | "beta";
  setEntryModuleRole: (role: "twin" | "addon" | "flavor" | "beta") => void;
  entryTargetMod: any | null;
  setEntryTargetMod: (mod: any | null) => void;
  myModCandidates: any[];
  isPullingFromTarget: boolean;
  onStartNewMod: () => void;
  onPullFromExistingMod: (explicitTarget?: any) => Promise<void>;
  onCancelRelink?: () => void;
  currentLinkedLabel?: string | null;
}) {
  const { t } = useLexicon();
  const [setupView, setSetupView] = useState<EntrySetupViewMode>(initialSetupView);
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"ALL" | "NEXUS" | "EDGE" | "LOCAL">("ALL");

  const handleSelectSetupView = (nextView: EntrySetupViewMode) => {
    setSetupView(nextView);
    if (nextView === "version" || nextView === "module") {
      setEntryLinkMode(nextView);
    }
  };

  const cleanDraftName = useMemo(() => {
    const raw = String(
      activeSandboxMod?.name || activeSandboxMod?.physical_path || ""
    ).trim();
    return (raw.split(/[\\/]/).pop() || raw || t("filter_dev", "Sandbox")).trim();
  }, [activeSandboxMod?.name, activeSandboxMod?.physical_path, t]);

  const draftExtBadge = useMemo(() => {
    const ext = String(activeSandboxMod?.file_extension || "").trim();
    if (ext) return ext.toUpperCase();
    const match = cleanDraftName.match(/(\.[a-z0-9]+)$/i);
    return match ? match[1].toUpperCase() : t("filter_dev", "Sandbox");
  }, [activeSandboxMod?.file_extension, cleanDraftName, t]);

  const classifyCandidateSource = (cand: any): "NEXUS" | "EDGE" | "LOCAL" => {
    if (cand?.isStaticEdgeManifest || String(cand?.id || "").startsWith("edge:")) {
      return "EDGE";
    }
    if (cand?.isLocalSandbox) {
      return "LOCAL";
    }
    return "NEXUS";
  };

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (myModCandidates || []).filter((cand) => {
      const src = classifyCandidateSource(cand);
      if (sourceFilter !== "ALL" && src !== sourceFilter) return false;
      if (!q) return true;
      const displayName = String(cand?.raw_edge_name || cand?.name || "").toLowerCase();
      const cat = String(cand?.category_override || "").toLowerCase();
      const ver = String(cand?.latest_version || "").toLowerCase();
      return displayName.includes(q) || cat.includes(q) || ver.includes(q);
    });
  }, [myModCandidates, searchQuery, sourceFilter]);

  const roleOptions: Array<{
    id: "twin" | "addon" | "flavor" | "beta";
    label: string;
    icon: string;
  }> = [
    {
      id: "twin",
      label: t("editor_twin", "Script Twin"),
      icon: t("icon_hub", "hub"),
    },
    {
      id: "addon",
      label: t("editor_addon", "Add-on Module"),
      icon: t("icon_extension", "extension"),
    },
    {
      id: "flavor",
      label: t("studio_badge_flavor", "Flavor (Pick One)"),
      icon: t("icon_tune", "tune"),
    },
    {
      id: "beta",
      label: t("badge_beta", "Beta Variant"),
      icon: t("icon_science", "science"),
    },
  ];

  return (
    <div className="flex flex-col w-full gap-5">
      <SidePanelHeroCard
        icon={
          currentLinkedLabel
            ? t("icon_link", "link")
            : t("icon_deployed_code", "deployed_code")
        }
        overline={t("studio_lineage_overline", "Sandbox Lineage & Sync Target")}
        title={cleanDraftName}
        description={t(
          "studio_entry_subtitle",
          "Choose whether this Sandbox file is a brand-new {mod} or links to an existing {Nexus} or Static Edge {mod} in your catalog."
        )}
        badge={draftExtBadge}
        badgeIcon={t("icon_inventory_2", "inventory_2")}
        badges={[
          currentLinkedLabel
            ? {
                label: currentLinkedLabel,
                icon: t("icon_verified", "verified"),
                colorClass: "text-[var(--success)]",
              }
            : {
                label: t("studio_chip_pending_unlinked", "Pending (Unlinked)"),
                icon: t("icon_schedule", "schedule"),
                colorClass: "text-[var(--warning)]",
              },
        ]}
        variant={currentLinkedLabel ? "success" : "accent"}
      >
        {(onCancelRelink ||
          (onSelectSandboxDraft && sandboxDraftOptions.length > 1)) && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            {onSelectSandboxDraft && sandboxDraftOptions.length > 1 && (
              <div className="flex items-center gap-2 min-w-[220px] flex-1 max-w-md">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] shrink-0">
                  {t("studio_switch_draft_label", "Sandbox File")}
                </span>
                <div className="flex-1 min-w-0">
                  <CustomDropdown
                    flat={true}
                    variant="pill"
                    disableTint={true}
                    value={String(activeSandboxMod?.hash || activeSandboxMod?.name || "")}
                    onChange={(val: string[]) => {
                      const picked = sandboxDraftOptions.find(
                        (d) => String(d?.hash || d?.name || "") === val[0]
                      );
                      if (picked) onSelectSandboxDraft(picked);
                    }}
                    options={sandboxDraftOptions.map((d) => {
                      const nm = String(d?.name || d?.physical_path || "")
                        .split(/[\\/]/)
                        .pop();
                      return {
                        id: String(d?.hash || d?.name || ""),
                        label: nm || String(d?.hash || ""),
                      };
                    })}
                  />
                </div>
              </div>
            )}

            {onCancelRelink && (
              <button
                type="button"
                onClick={onCancelRelink}
                className="h-8 px-3 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 ml-auto shrink-0 cursor-pointer transition-all"
              >
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_arrow_back", "arrow_back")}
                </span>
                <span>{t("back", "Back")}</span>
              </button>
            )}
          </div>
        )}
      </SidePanelHeroCard>

      <SidePanelFilterBar>
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_history", "history")}
          label={t("studio_entry_link_mode_version", "New Version / Update")}
          number={String(myModCandidates.length)}
          isActive={setupView === "version"}
          onClick={() => handleSelectSetupView("version")}
        />
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_account_tree", "account_tree")}
          label={t("studio_entry_tile_companion", "Companion Module")}
          number={String(myModCandidates.length)}
          isActive={setupView === "module"}
          onClick={() => handleSelectSetupView("module")}
        />
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_add_box", "add_box")}
          label={t("studio_entry_new_mod_title", "Make a New {Mod}")}
          number={t("new", "New")}
          isActive={setupView === "new"}
          onClick={() => handleSelectSetupView("new")}
        />
      </SidePanelFilterBar>

      {setupView === "new" ? (
        <UniversalGroup
          title={t("studio_entry_new_mod_title", "Make a New {Mod}")}
          icon={t("icon_add_box", "add_box")}
        >
          <div className="flex flex-col gap-4">
            <p className="text-xs font-semibold text-[var(--subtext)] leading-relaxed">
              {t(
                "studio_entry_new_mod_desc",
                "Start fresh with a new {mod} entry, configure its files, folder layout, and publish or export."
              )}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5">
                <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
                  {t("icon_tune", "tune")}
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-black text-[var(--text)]">
                    {t("studio_tile_core", "Details & Versions")}
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--subtext)]">
                    {t(
                      "studio_new_step1_desc",
                      "Set title, category, description, and supported game patches."
                    )}
                  </span>
                </div>
              </div>
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5">
                <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
                  {t("icon_science", "science")}
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-black text-[var(--text)]">
                    {t("studio_new_step2_title", "Pending Until Synced")}
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--subtext)]">
                    {t(
                      "studio_new_step2_desc",
                      "Stays in Sandbox (Pending) until you sync to {Nexus} or Static Edge."
                    )}
                  </span>
                </div>
              </div>
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5">
                <span className="material-symbols-outlined !text-[18px] text-[var(--success)] shrink-0 mt-0.5">
                  {t("icon_link", "link")}
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-black text-[var(--text)]">
                    {t("studio_new_step3_title", "Reversible Anytime")}
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--subtext)]">
                    {t(
                      "studio_new_step3_desc",
                      "Misclicked? Switch or link to an existing {mod} anytime in 1 click."
                    )}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {myModCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectSetupView("version")}
                  className="h-9 px-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_38%,transparent)] text-[11px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-all"
                >
                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                    {t("icon_history", "history")}
                  </span>
                  <span>
                    {`${t("studio_entry_link_title", "Link to Existing {Mod}")} (${myModCandidates.length})`}
                  </span>
                </button>
              )}
              <div className="ml-auto">
                <ActionButton
                  variant="accent"
                  icon={t("icon_arrow_forward", "arrow_forward")}
                  label={t("studio_btn_continue_new_mod", "Continue as New {Mod}")}
                  onClick={onStartNewMod}
                />
              </div>
            </div>
          </div>
        </UniversalGroup>
      ) : (
        <UniversalGroup
          title={
            entryLinkMode === "version"
              ? t("studio_entry_link_mode_version", "New Version / Update")
              : t("studio_entry_link_mode_module", "Attach as Companion File")
          }
          icon={
            entryLinkMode === "version"
              ? t("icon_history", "history")
              : t("icon_account_tree", "account_tree")
          }
        >
          <div className="flex flex-col gap-4">
            <p className="text-xs font-semibold text-[var(--subtext)] leading-relaxed">
              {entryLinkMode === "version"
                ? t(
                    "studio_entry_link_mode_version_desc",
                    "Auto-pulls Title, Category, Description, DLC, Dependencies, Conflicts & Folder Layout from the previous version and clears Game Version for the new patch."
                  )
                : t(
                    "studio_entry_link_mode_module_desc",
                    "Attaches this file to the selected parent {mod} as a Script Twin, Add-on, or Pick-One Flavor."
                  )}
            </p>
            {entryLinkMode === "module" && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                {roleOptions.map((roleOpt) => {
                  const active = entryModuleRole === roleOpt.id;
                  return (
                    <button
                      key={roleOpt.id}
                      type="button"
                      onClick={() => setEntryModuleRole(roleOpt.id)}
                      className={`h-10 px-3 rounded-xl border text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all ${
                        active
                          ? "glass-surface border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--text)]"
                          : "bg-[color-mix(in_srgb,var(--text)_3%,transparent)] border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                      }`}
                    >
                      <span
                        className={`material-symbols-outlined !text-[15px] ${
                          active ? "text-[var(--accent)]" : ""
                        }`}
                      >
                        {roleOpt.icon}
                      </span>
                      <span className="truncate">{roleOpt.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {myModCandidates.length === 0 ? (
              <div className="flex flex-col items-center gap-4 py-4">
                <EmptyState
                  icon={t("icon_inventory_2", "inventory_2")}
                  title={t(
                    "studio_no_existing_mods_to_link",
                    "No Existing {Mods} in Your Catalog Yet"
                  )}
                  subtitle={t(
                    "studio_no_existing_mods_to_link_sub",
                    "Once you publish to {Nexus} or export a Static Edge manifest, your {mods} will appear here for 1-click version updates."
                  )}
                />
                <ActionButton
                  variant="glass"
                  icon={t("icon_add_box", "add_box")}
                  label={t("studio_btn_continue_new_mod", "Continue as New {Mod}")}
                  onClick={onStartNewMod}
                />
              </div>
            ) : (
              <>
                <ActionPill
                  searchQuery={searchQuery}
                  setSearchQuery={setSearchQuery}
                  searchPlaceholder={
                    t("studio_entry_select_target_ph", "Search your {mods} to link...") as string
                  }
                  primaryPopover={{
                    icon: t("icon_tune", "tune"),
                    label: t("vault_filter_sync_source", "Sync Source"),
                    content: (
                      <div className="flex flex-col w-[240px] p-3 gap-1.5">
                        {(
                          [
                            { id: "ALL", label: t("filter_all", "All") },
                            { id: "NEXUS", label: t("tab_nexus", "{Nexus}") },
                            { id: "EDGE", label: t("source_edge", "Edge") },
                            { id: "LOCAL", label: t("filter_dev", "Sandbox") },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSourceFilter(opt.id)}
                            className={`h-8 px-3 rounded-lg text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-all ${
                              sourceFilter === opt.id
                                ? "glass-surface text-[var(--accent)]"
                                : "text-[var(--subtext)] hover:text-[var(--text)]"
                            }`}
                          >
                            <span>{opt.label}</span>
                            {sourceFilter === opt.id && (
                              <span className="material-symbols-outlined !text-[14px]">
                                {t("icon_check", "check")}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    ),
                  }}
                />

                {filteredCandidates.length === 0 ? (
                  <EmptyState
                    icon={t("icon_search_off", "search_off")}
                    title={t("registry_no_mods", "No {Mods} Found")}
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[400px] overflow-y-auto custom-scrollbar pr-1">
                    {filteredCandidates.map((cand) => {
                      const candKey = String(cand.id || cand.artifact_id || cand.hash || cand.name);
                      const src = classifyCandidateSource(cand);
                      const cleanTitle = String(cand.raw_edge_name || cand.name || candKey)
                        .replace(/\s*\[Static Edge\]$/i, "")
                        .trim();
                      const isSelected =
                        entryTargetMod &&
                        String(entryTargetMod.id || entryTargetMod.hash) ===
                          String(cand.id || cand.hash);
                      const srcLabel =
                        src === "EDGE"
                          ? t("source_edge", "Edge")
                          : src === "LOCAL"
                            ? t("filter_dev", "Sandbox")
                            : t("tab_nexus", "{Nexus}");
                      const srcIcon =
                        src === "EDGE"
                          ? t("icon_hub", "hub")
                          : src === "LOCAL"
                            ? t("icon_architecture", "architecture")
                            : t("icon_verified", "verified");
                      const srcColor =
                        src === "EDGE"
                          ? "text-[var(--accent)]"
                          : src === "LOCAL"
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]";

                      return (
                        <UniversalCard
                          key={candKey}
                          layout="vertical-compact"
                          isActive={Boolean(isSelected)}
                          icon={
                            src === "EDGE"
                              ? t("icon_hub", "hub")
                              : t("icon_deployed_code", "deployed_code")
                          }
                          title={cleanTitle}
                          subtitle={`v${String(cand.latest_version || "1.0.0").replace(
                            /^v/i,
                            ""
                          )} • ${cand.category_override || t("type_package", "Module")}`}
                          onClick={() => {
                            if (isPullingFromTarget) return;
                            setEntryTargetMod(cand);
                            void onPullFromExistingMod(cand);
                          }}
                          badges={
                            <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                              <span className={`material-symbols-outlined !text-[12px] ${srcColor}`}>
                                {srcIcon}
                              </span>
                              <span>{srcLabel}</span>
                            </span>
                          }
                          footer={
                            <div className="flex items-center justify-between gap-2 w-full">
                              <span className="text-[10px] font-semibold text-[var(--subtext)] truncate">
                                {entryLinkMode === "version"
                                  ? t("studio_card_hint_pull", "Auto-pulls dossier & rules")
                                  : roleOptions.find((r) => r.id === entryModuleRole)?.label}
                              </span>
                              <span className="text-[10px] font-black uppercase tracking-wider text-[var(--accent)] flex items-center gap-1 shrink-0 ml-auto">
                                <span>
                                  {isPullingFromTarget && isSelected
                                    ? t("loading", "Loading...")
                                    : entryLinkMode === "version"
                                      ? t("studio_btn_link_pull_short", "Link & Pull")
                                      : t("studio_btn_attach_short", "Attach")}
                                </span>
                                <span className="material-symbols-outlined !text-[13px]">
                                  {t("icon_arrow_forward", "arrow_forward")}
                                </span>
                              </span>
                            </div>
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </UniversalGroup>
      )}
    </div>
  );
}
