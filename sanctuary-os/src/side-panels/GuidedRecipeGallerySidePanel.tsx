import { useEffect, useMemo, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  DashboardStatTile,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import {
  computeCreatorResourceHashes,
  listGuidedCreatorRecipes,
  scaffoldGuidedCreatorRecipe,
  type CreatorResourceHashSuite,
  type SandboxProjectCoachState,
  type SchemaCreatorRecipe,
} from "../utils/creatorStudioClient";

type GalleryMode = "recipes" | "hasher";

export function GuidedRecipeGallerySidePanel({
  isOpen,
  onClose,
  vaultPath,
  masonName,
  onProjectCreated,
  onOpenArchiveCloner,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  masonName?: string;
  onProjectCreated?: (state: SandboxProjectCoachState) => void;
  onOpenArchiveCloner?: (suggestedProjectName?: string) => void;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const [mode, setMode] = useState<GalleryMode>("recipes");
  const [recipes, setRecipes] = useState<SchemaCreatorRecipe[]>([]);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>("");
  const [projectName, setProjectName] = useState<string>("");
  const [isScaffolding, setIsScaffolding] = useState<boolean>(false);

  // Hash Calculator state
  const [hashInput, setHashInput] = useState<string>("creator:custom_asset_id");
  const [hashResult, setHashResult] = useState<CreatorResourceHashSuite | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    listGuidedCreatorRecipes(activeGameSchema).then((list) => {
      if (!active) return;
      setRecipes(list);
      if (list.length > 0 && !selectedRecipeId) {
        setSelectedRecipeId(list[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, activeGameSchema]);

  useEffect(() => {
    if (!isOpen || mode !== "hasher") return;
    let active = true;
    computeCreatorResourceHashes(hashInput).then((res) => {
      if (active) setHashResult(res);
    });
    return () => {
      active = false;
    };
  }, [isOpen, mode, hashInput]);

  const selectedRecipe = useMemo(() => {
    return recipes.find((r) => r.id === selectedRecipeId) || recipes[0] || null;
  }, [recipes, selectedRecipeId]);

  const handleCopyHash = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      useStore
        .getState()
        .pushStatus(
          `${label}: ${t("copied_to_clipboard", "Copied to clipboard")}`,
          "success"
        );
    } catch {
      useStore.getState().pushStatus(value, "info");
    }
  };

  const handleCreateProject = async () => {
    if (!selectedRecipe) return;
    if (!isDesktop() || !vaultPath) {
      useStore
        .getState()
        .pushStatus(
          t(
            "creator_recipe_desktop_req",
            "Local Sandbox project scaffolding requires the Desktop Sanctuary OS app with an active {Vault}."
          ),
          "warning"
        );
      return;
    }
    const cleanName =
      projectName.trim() ||
      t(
        selectedRecipe.title_lexicon_key || "creator_recipe_default_proj",
        selectedRecipe.title
      );
    setIsScaffolding(true);
    try {
      const created = await scaffoldGuidedCreatorRecipe({
        vaultPath,
        recipeId: selectedRecipe.id,
        projectName: cleanName,
        authorName: masonName || "Creator",
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "creator_recipe_created_toast",
            "Guided {Mod} project scaffolded in Dev/Sandbox!"
          ),
          "success"
        );
      onProjectCreated?.(created);
      if (
        selectedRecipe.workflow_kind === "vanilla_clone" &&
        onOpenArchiveCloner
      ) {
        onClose();
        onOpenArchiveCloner(cleanName);
      } else {
        onClose();
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsScaffolding(false);
    }
  };

  const hashRows = useMemo(() => {
    if (!hashResult) return [];
    return [
      {
        id: "fnv64_hi",
        label: t("hash_suite_fnv64_hi", "FNV-1 64-Bit (High-Bit Set)"),
        hex: hashResult.fnv1_64_high_bit_hex,
        dec: hashResult.fnv1_64_high_bit_dec,
      },
      {
        id: "fnv64",
        label: t("hash_suite_fnv64", "FNV-1 64-Bit"),
        hex: hashResult.fnv1_64_hex,
        dec: hashResult.fnv1_64_dec,
      },
      {
        id: "fnv1a64",
        label: t("hash_suite_fnv1a64", "FNV-1a 64-Bit"),
        hex: hashResult.fnv1a_64_hex,
        dec: "",
      },
      {
        id: "fnv32",
        label: t("hash_suite_fnv32", "FNV-1 32-Bit"),
        hex: hashResult.fnv1_32_hex,
        dec: hashResult.fnv1_32_dec,
      },
      {
        id: "fnv1a32",
        label: t("hash_suite_fnv1a32", "FNV-1a 32-Bit"),
        hex: hashResult.fnv1a_32_hex,
        dec: "",
      },
      {
        id: "joaat",
        label: t("hash_suite_joaat32", "Jenkins JOAAT 32-Bit"),
        hex: hashResult.joaat_32_hex,
        dec: "",
      },
      {
        id: "crc32",
        label: t("hash_suite_crc32", "IEEE CRC-32"),
        hex: hashResult.crc32_hex,
        dec: "",
      },
      {
        id: "sha256_64",
        label: t("hash_suite_sha256_64", "SHA-256 64-Bit Prefix"),
        hex: hashResult.sha256_prefix_64_hex,
        dec: "",
      },
    ];
  }, [hashResult, t]);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("creator_gallery_title", "Guided {Mod} Studio & Hash Suite")}
      subtitle={t(
        "creator_gallery_sub",
        "Zero external tools required — pick a starter recipe or generate collision-free resource IDs"
      )}
      icon={t("icon_auto_awesome", "auto_awesome")}
      widthClass="w-[92vw] max-w-[920px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
    >
      <div className="flex flex-col gap-5 pb-6">
        <SidePanelHeroCard
          icon={t("icon_architecture", "architecture")}
          title={t("creator_gallery_hero_title", "What Do You Want to Create Today?")}
          subtitle={t("creator_gallery_hero_sub", "100% In-House Sovereign Creator Toolchain")}
          description={t(
            "creator_gallery_hero_desc",
            "Choose a guided recipe tailored to your active game schema. Sanctuary OS stages your workspace, walks you through cloning or authoring assets, compiles your container, verifies stability in {Lab}, and signs your release."
          )}
          badge={t("creator_gallery_badge_guided", "Guided Coach")}
          badgeIcon={t("icon_school", "school")}
          variant="accent"
        />

        <SidePanelFilterBar className="grid-cols-2 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={mode === "recipes"}
            onClick={() => setMode("recipes")}
            icon={t("icon_auto_awesome", "auto_awesome")}
            value={String(recipes.length)}
            label={t("creator_gallery_tab_recipes", "Starter {Mod} Recipes")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={mode === "hasher"}
            onClick={() => setMode("hasher")}
            icon={t("icon_tag", "tag")}
            value="8"
            label={t("creator_gallery_tab_hasher", "Resource ID Hash Suite")}
          />
        </SidePanelFilterBar>

        {mode === "recipes" ? (
          <>
            <UniversalGroup
              title={t("creator_gallery_pick_title", "1. Choose Your Guided Starter Recipe")}
              icon={t("icon_widgets", "widgets")}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {recipes.map((recipe) => {
                  const isSelected = selectedRecipe?.id === recipe.id;
                  const iconGlyph = recipe.icon || "deployed_code";
                  const diff = (recipe.difficulty || "beginner").toLowerCase();
                  return (
                    <button
                      key={recipe.id}
                      type="button"
                      onClick={() => setSelectedRecipeId(recipe.id)}
                      className={`text-left p-4 rounded-2xl glass-surface border transition-all flex flex-col gap-2.5 cursor-pointer ${
                        isSelected
                          ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--text)_34%,transparent)]"
                          : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 w-full">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="material-symbols-outlined !text-[20px] text-[var(--accent)] shrink-0">
                            {t(`icon_${iconGlyph}`, iconGlyph)}
                          </span>
                          <span className="text-xs font-black text-[var(--text)] truncate">
                            {t(recipe.title_lexicon_key || "", recipe.title)}
                          </span>
                        </div>
                        <span
                          className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-black uppercase tracking-widest shrink-0 ${
                            diff === "beginner"
                              ? "text-[var(--success)]"
                              : "text-[var(--accent)]"
                          }`}
                        >
                          {diff === "beginner"
                            ? t("difficulty_beginner", "Beginner")
                            : t("difficulty_intermediate", "Intermediate")}
                        </span>
                      </div>

                      <p className="text-[11px] font-semibold text-[var(--subtext)] leading-relaxed">
                        {t(recipe.desc_lexicon_key || "", recipe.description)}
                      </p>

                      {recipe.target_extension && (
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[10px] font-bold text-[var(--subtext)]">
                            {t("creator_recipe_target_format", "Target Output")}
                          </span>
                          <span
                            className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[10px] font-mono text-[var(--text)]`}
                          >
                            {recipe.target_extension}
                          </span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </UniversalGroup>

            {selectedRecipe && (
              <UniversalGroup
                title={t("creator_gallery_setup_title", "2. Name & Launch Your Sandbox Project")}
                icon={t("icon_rocket_launch", "rocket_launch")}
              >
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("label_modname", "{Mod} Name")}
                    </label>
                    <input
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder={t(
                        "creator_recipe_name_ph",
                        "e.g. My First Custom Overhaul"
                      )}
                      className="h-11 glass-surface rounded-xl px-4 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                    />
                  </div>

                  {Array.isArray(selectedRecipe.coach_steps) &&
                    selectedRecipe.coach_steps.length > 0 && (
                      <div className="flex flex-col gap-2 p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                        <span className="text-[9px] font-black uppercase tracking-widest text-[var(--accent)]">
                          {t("creator_recipe_walkthrough_steps", "Guided Walkthrough Steps")}
                        </span>
                        <div className="flex flex-col gap-1.5">
                          {selectedRecipe.coach_steps.map((stepText, idx) => (
                            <div key={idx} className="flex items-start gap-2 text-[11px] font-semibold text-[var(--subtext)]">
                              <span className="text-[10px] font-mono font-black text-[var(--accent)] shrink-0 mt-0.5">
                                0{idx + 1}
                              </span>
                              <span>{stepText}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                    {onOpenArchiveCloner && (
                      <ActionButton
                        variant="glass"
                        icon={t("icon_folder_zip", "folder_zip")}
                        onClick={() => {
                          onClose();
                          onOpenArchiveCloner(projectName.trim() || undefined);
                        }}
                      >
                        {t(
                          "creator_open_vanilla_cloner_btn",
                          "Browse Game Assets Directly"
                        )}
                      </ActionButton>
                    )}

                    <ActionButton
                      variant="primary"
                      icon={t("icon_add_circle", "add_circle")}
                      disabled={isScaffolding}
                      onClick={() => void handleCreateProject()}
                    >
                      {isScaffolding
                        ? t("loading", "Loading...")
                        : selectedRecipe.workflow_kind === "vanilla_clone"
                          ? t(
                              "creator_start_and_open_cloner_btn",
                              "Create Project & Browse Game Assets"
                            )
                          : t("creator_create_guided_btn", "Create Sandbox Project")}
                    </ActionButton>
                  </div>
                </div>
              </UniversalGroup>
            )}
          </>
        ) : (
          <UniversalGroup
            title={t("hash_suite_group_title", "Universal Creator Resource Hash Suite")}
            icon={t("icon_tag", "tag")}
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                  {t(
                    "hash_suite_input_label",
                    "Creator Namespace & Asset Identifier (Auto-Lowercased for Deterministic Hashing)"
                  )}
                </label>
                <input
                  value={hashInput}
                  onChange={(e) => setHashInput(e.target.value)}
                  placeholder={t("hash_suite_input_ph", "creator_handle:my_unique_item_name")}
                  className="h-11 glass-surface rounded-xl px-4 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {hashRows.map((row) => (
                  <div
                    key={row.id}
                    className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {row.label}
                      </span>
                      <span className="text-xs font-mono font-bold text-[var(--text)] select-all">
                        {row.hex}
                      </span>
                      {row.dec && (
                        <span className="text-[10px] font-mono text-[var(--subtext)] select-all">
                          {t("hash_suite_decimal_prefix", "DEC:")} {row.dec}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      <button
                        type="button"
                        onClick={() => void handleCopyHash(row.hex, row.label)}
                        className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer`}
                      >
                        <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                          {t("icon_content_copy", "content_copy")}
                        </span>
                        <span>{t("hash_suite_copy_hex", "Hex")}</span>
                      </button>
                      {row.dec && (
                        <button
                          type="button"
                          onClick={() => void handleCopyHash(row.dec, row.label)}
                          className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer`}
                        >
                          <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                            {t("icon_pin", "pin")}
                          </span>
                          <span>{t("hash_suite_copy_dec", "Dec")}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
