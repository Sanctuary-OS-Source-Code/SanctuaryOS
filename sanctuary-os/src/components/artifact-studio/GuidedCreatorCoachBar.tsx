import { useCallback, useEffect, useMemo, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { isDesktop } from "../../utils/envUtils";
import {
  ActionButton,
  DashboardStatTile,
  SidePanelFilterBar,
  VAULT_CHIP_CLASS,
} from "../../shared";
import {
  compileSandboxContainerProject,
  getSandboxProjectCoachState,
  listSandboxWorkspaceSourceFiles,
  updateSandboxProjectCoachState,
  type ContainerWorkspaceEntryMapping,
  type SandboxProjectCoachState,
} from "../../utils/creatorStudioClient";

function resolveDevSandboxProjectDir(vaultPath: string, sandboxModName: string): string {
  const cleanVault = vaultPath.replace(/[\\/]+$/, "");
  const isModsLeaf = /[\\/]mods$/i.test(cleanVault);
  const vaultRoot = isModsLeaf
    ? cleanVault.replace(/[\\/]mods$/i, "")
    : cleanVault;
  const sep = cleanVault.includes("\\") ? "\\" : "/";
  const firstSeg = sandboxModName.replace(/\\/g, "/").split("/")[0] || sandboxModName;
  return `${vaultRoot}${sep}Dev${sep}Sandbox${sep}${firstSeg}`;
}

function resolveProjectSourceFilePath(
  vaultPath: string,
  sandboxModName: string,
  item: ContainerWorkspaceEntryMapping
): string {
  const projDir = resolveDevSandboxProjectDir(vaultPath, sandboxModName);
  const sep = projDir.includes("\\") ? "\\" : "/";
  const rel = item.workspace_rel_file.replace(/\//g, sep);
  if (item.entry_id.startsWith("root::")) {
    return `${projDir}${sep}${rel}`;
  }
  return `${projDir}${sep}.sanctuary_workspace${sep}${rel}`;
}

export function GuidedCreatorCoachBar({
  vaultPath,
  sandboxModName,
  isLabVerified,
  onOpenRecipeGallery,
  onOpenArchiveCloner,
  onOpenTableStudio,
  onOpenTextureAudioStudio,
  onOpenMesh3dStudio,
  onOpenModularInstaller,
  onOpenGuidedRelease,
  onCompiled,
}: {
  vaultPath?: string;
  sandboxModName: string;
  isLabVerified?: boolean;
  onOpenRecipeGallery: () => void;
  onOpenArchiveCloner: () => void;
  onOpenTableStudio?: (filePath?: string) => void;
  onOpenTextureAudioStudio?: (filePath?: string) => void;
  onOpenMesh3dStudio?: (filePath?: string) => void;
  onOpenModularInstaller?: () => void;
  onOpenGuidedRelease: () => void;
  onCompiled?: (compiledPath: string) => void;
}) {
  const { t } = useLexicon();
  const [coachState, setCoachState] = useState<SandboxProjectCoachState | null>(null);
  const [workspaceEntries, setWorkspaceEntries] = useState<ContainerWorkspaceEntryMapping[]>([]);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [showMoreTools, setShowMoreTools] = useState<boolean>(false);

  const refreshCoachAndWorkspace = useCallback(async () => {
    if (!vaultPath || !sandboxModName || !isDesktop()) {
      setCoachState(null);
      setWorkspaceEntries([]);
      return;
    }
    const [st, entries] = await Promise.all([
      getSandboxProjectCoachState(vaultPath, sandboxModName),
      listSandboxWorkspaceSourceFiles(vaultPath, sandboxModName),
    ]);
    setCoachState(st);
    setWorkspaceEntries(entries);
  }, [vaultPath, sandboxModName]);

  useEffect(() => {
    void refreshCoachAndWorkspace();
  }, [refreshCoachAndWorkspace]);

  const workflowKind = coachState?.workflow_kind || "custom";

  const activeStep = useMemo(() => {
    if (isLabVerified && (coachState?.active_step || 1) < 5) {
      return 5;
    }
    if (coachState?.active_step === 1 && workflowKind !== "vanilla_clone" && workspaceEntries.length > 0) {
      return 2;
    }
    return coachState?.active_step || 2;
  }, [coachState?.active_step, isLabVerified, workflowKind, workspaceEntries.length]);

  const isGuidedMode = (coachState?.coach_mode || "guided") !== "pro";

  const handleToggleCoachMode = async () => {
    if (!vaultPath || !sandboxModName) return;
    const nextMode = isGuidedMode ? "pro" : "guided";
    try {
      const updated = await updateSandboxProjectCoachState({
        vaultPath,
        sandboxModName,
        coachMode: nextMode,
      });
      if (updated) setCoachState(updated);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    }
  };

  const handleSetStep = async (stepNum: number) => {
    if (!vaultPath || !sandboxModName) return;
    try {
      const updated = await updateSandboxProjectCoachState({
        vaultPath,
        sandboxModName,
        activeStep: stepNum,
      });
      if (updated) setCoachState(updated);
    } catch {
      // ignore non-project loose file
    }
  };

  const handleOpenChunkInIde = useCallback(
    (item: ContainerWorkspaceEntryMapping) => {
      if (!vaultPath) return;
      const fullPath = resolveProjectSourceFilePath(vaultPath, sandboxModName, item);
      useStore.getState().setCwSelectedFile({
        name: item.workspace_rel_file,
        path: fullPath,
      });
    },
    [vaultPath, sandboxModName]
  );

  const handleCompileContainer = async () => {
    if (!vaultPath || !sandboxModName) return;
    const firstSeg = sandboxModName.replace(/\\/g, "/").split("/")[0] || sandboxModName;
    setIsCompiling(true);
    try {
      const outPath = await compileSandboxContainerProject(vaultPath, firstSeg);
      await updateSandboxProjectCoachState({
        vaultPath,
        sandboxModName,
        activeStep: 3,
        markCompletedStep: "container_compiled",
      });
      await refreshCoachAndWorkspace();
      useStore
        .getState()
        .pushStatus(
          t(
            "coach_compile_success_toast",
            "Built playable {mod} package from your project files!"
          ),
          "success"
        );
      onCompiled?.(outPath);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCompiling(false);
    }
  };

  const primaryToolAction = useMemo(() => {
    if (workflowKind === "script_scaffold") {
      const firstCodeFile = workspaceEntries.find((e) =>
        /\.(py|lua|js|mjs|ts|cs|txt)$/i.test(e.workspace_rel_file)
      );
      if (firstCodeFile) {
        return {
          label: t("coach_primary_edit_script", "Edit Script Code"),
          icon: t("icon_code", "code"),
          onClick: () => handleOpenChunkInIde(firstCodeFile),
        };
      }
    }
    if (workflowKind === "texture_swatch" && onOpenTextureAudioStudio) {
      return {
        label: t("coach_primary_open_textures", "Open Texture Studio"),
        icon: t("icon_palette", "palette"),
        onClick: () => onOpenTextureAudioStudio(undefined),
      };
    }
    if (workflowKind === "data_override" && onOpenTableStudio) {
      const firstTable = workspaceEntries.find((e) =>
        /\.(xml|json|ini|cfg|csv|tsv)$/i.test(e.workspace_rel_file)
      );
      return {
        label: t("coach_primary_open_table", "Open Value Editor"),
        icon: t("icon_table_chart", "table_chart"),
        onClick: () =>
          onOpenTableStudio(
            firstTable && vaultPath
              ? resolveProjectSourceFilePath(vaultPath, sandboxModName, firstTable)
              : undefined
          ),
      };
    }
    if (workflowKind === "translation") {
      return {
        label: t("coach_primary_open_hasher", "String Hasher"),
        icon: t("icon_tag", "tag"),
        onClick: onOpenRecipeGallery,
      };
    }
    return {
      label: t("coach_primary_browse_assets", "Browse Game Assets"),
      icon: t("icon_folder_zip", "folder_zip"),
      onClick: onOpenArchiveCloner,
    };
  }, [
    workflowKind,
    workspaceEntries,
    t,
    handleOpenChunkInIde,
    onOpenTextureAudioStudio,
    onOpenTableStudio,
    vaultPath,
    sandboxModName,
    onOpenRecipeGallery,
    onOpenArchiveCloner,
  ]);

  const stepGuidanceText = useMemo(() => {
    switch (activeStep) {
      case 1:
        return t(
          "coach_step1_plain_desc",
          "Next Step: Click Browse Game Assets to pick an item, outfit, or texture from the game and copy it into this project."
        );
      case 2:
        if (workflowKind === "script_scaffold") {
          return t(
            "coach_step2_script_desc",
            "Next Step: Click Edit Code on your script file below to write your logic. When finished, click Build Script Package to create your playable file."
          );
        }
        return t(
          "coach_step2_plain_desc",
          "Next Step: Edit your project files below (values, code, or textures). If your project packs into a container, click Build Package when you're done editing."
        );
      case 3:
        return t(
          "coach_step3_plain_desc",
          "Next Step: Open Safety Check & Publish to automatically scan for folder-depth mistakes, hidden OS junk files, or unsafe scripts."
        );
      case 4:
        return t(
          "coach_step4_plain_desc",
          "Next Step: Click Run Timed {Lab} Verification below to test your {mod} in a safe sandboxed game session before publishing."
        );
      default:
        return t(
          "coach_step5_plain_desc",
          "Ready to Publish: Open Sign & Publish to attach your cryptographic Creator Signature and upload your {mod}!"
        );
    }
  }, [activeStep, workflowKind, t]);

  const buildButtonLabel =
    workflowKind === "script_scaffold"
      ? t("coach_build_script_pkg_btn", "Build Script Package")
      : t("coach_build_pkg_btn", "Build Package");

  return (
    <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="material-symbols-outlined !text-[19px] text-[var(--accent)]">
            {t("icon_school", "school")}
          </span>
          <div className="flex flex-col min-w-0">
            <span className="text-xs font-black text-[var(--text)] truncate">
              {coachState?.recipe_title ||
                t("coach_bar_default_title", "Creator Studio Guide")}
            </span>
            <span className="text-[10px] font-semibold text-[var(--subtext)] truncate">
              {t(
                "coach_bar_plain_sub",
                "Step-by-step workspace — edit, build, test in {Lab}, and publish from one place"
              )}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <ActionButton
            variant="primary"
            icon={primaryToolAction.icon}
            onClick={primaryToolAction.onClick}
          >
            {primaryToolAction.label}
          </ActionButton>

          <ActionButton
            variant="glass"
            icon={showMoreTools ? t("icon_expand_less", "expand_less") : t("icon_handyman", "handyman")}
            onClick={() => setShowMoreTools((v) => !v)}
          >
            {t("coach_more_tools_btn", "Studio Tools")}
          </ActionButton>

          {coachState && (
            <button
              type="button"
              onClick={() => void handleToggleCoachMode()}
              className={`${VAULT_CHIP_CLASS} px-2.5 py-1.5 text-[10px] font-black uppercase tracking-widest ${
                isGuidedMode ? "text-[var(--success)]" : "text-[var(--subtext)]"
              } flex items-center gap-1 cursor-pointer`}
            >
              <span className="material-symbols-outlined !text-[13px]">
                {isGuidedMode
                  ? t("icon_visibility", "visibility")
                  : t("icon_visibility_off", "visibility_off")}
              </span>
              <span>
                {isGuidedMode
                  ? t("coach_mode_guided", "Guide On")
                  : t("coach_mode_pro", "Guide Hidden")}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Additional Studio Tools Drawer (Zero Clutter by Default) */}
      {showMoreTools && (
        <div className="p-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-wrap items-center gap-2">
          <ActionButton
            variant="glass"
            icon={t("icon_folder_zip", "folder_zip")}
            onClick={onOpenArchiveCloner}
          >
            {t("coach_tool_asset_cloner", "Game Asset Cloner")}
          </ActionButton>

          {onOpenTableStudio && (
            <ActionButton
              variant="glass"
              icon={t("icon_table_chart", "table_chart")}
              onClick={() => onOpenTableStudio(undefined)}
            >
              {t("coach_tool_value_table", "Value & Table Editor")}
            </ActionButton>
          )}

          {onOpenTextureAudioStudio && (
            <ActionButton
              variant="glass"
              icon={t("icon_palette", "palette")}
              onClick={() => onOpenTextureAudioStudio(undefined)}
            >
              {t("coach_tool_tex_audio", "Textures & Audio")}
            </ActionButton>
          )}

          {onOpenMesh3dStudio && (
            <ActionButton
              variant="glass"
              icon={t("icon_view_in_ar", "view_in_ar")}
              onClick={() => onOpenMesh3dStudio(undefined)}
            >
              {t("coach_tool_3d_swatches", "3D Mesh & Swatches")}
            </ActionButton>
          )}

          {onOpenModularInstaller && (
            <ActionButton
              variant="glass"
              icon={t("icon_dynamic_form", "dynamic_form")}
              onClick={onOpenModularInstaller}
            >
              {t("coach_tool_installer", "Option Installer Builder")}
            </ActionButton>
          )}

          <ActionButton
            variant="glass"
            icon={t("icon_tag", "tag")}
            onClick={onOpenRecipeGallery}
          >
            {t("coach_tool_recipes_hasher", "Starter Recipes & ID Hasher")}
          </ActionButton>
        </div>
      )}

      {coachState && isGuidedMode && (
        <>
          <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-5 gap-2">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={activeStep === 1}
              onClick={() => void handleSetStep(1)}
              icon={t("icon_auto_awesome", "auto_awesome")}
              value="01"
              label={t("coach_stage_1_plain", "Choose Base")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={activeStep === 2}
              onClick={() => void handleSetStep(2)}
              icon={t("icon_edit_note", "edit_note")}
              value="02"
              label={t("coach_stage_2_plain", "Edit & Build")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={activeStep === 3}
              onClick={() => void handleSetStep(3)}
              icon={t("icon_troubleshoot", "troubleshoot")}
              value="03"
              label={t("coach_stage_3_plain", "Safety Check")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={activeStep === 4}
              onClick={() => void handleSetStep(4)}
              icon={
                isLabVerified
                  ? t("icon_verified", "verified")
                  : t("icon_science", "science")
              }
              value="04"
              label={t("coach_stage_4", "{Lab} Test")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={activeStep === 5}
              onClick={() => {
                void handleSetStep(5);
                onOpenGuidedRelease();
              }}
              icon={t("icon_rocket_launch", "rocket_launch")}
              value="05"
              label={t("coach_stage_5_plain", "Sign & Publish")}
            />
          </SidePanelFilterBar>

          <div className="px-3.5 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-[11px] font-semibold text-[var(--text)]">
              {stepGuidanceText}
            </span>
            {activeStep === 1 && (
              <div className="ml-auto shrink-0">
                <ActionButton
                  variant="primary"
                  icon={t("icon_folder_zip", "folder_zip")}
                  onClick={onOpenArchiveCloner}
                >
                  {t("coach_primary_browse_assets", "Browse Game Assets")}
                </ActionButton>
              </div>
            )}
            {(activeStep === 3 || activeStep === 5) && (
              <div className="ml-auto shrink-0">
                <ActionButton
                  variant="primary"
                  icon={t("icon_rocket_launch", "rocket_launch")}
                  onClick={onOpenGuidedRelease}
                >
                  {activeStep === 3
                    ? t("coach_open_safety_check_btn", "Run Safety Check")
                    : t("coach_open_sign_publish_btn", "Open Sign & Publish")}
                </ActionButton>
              </div>
            )}
          </div>
        </>
      )}

      {workspaceEntries.length > 0 && (
        <div className="flex flex-col gap-2.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
              {t("coach_project_files_title", "Your Project Source Files")} (
              {workspaceEntries.length})
            </span>

            {coachState?.has_container_project && (
              <div className="ml-auto">
                <ActionButton
                  variant="primary"
                  icon={t("icon_build_circle", "build_circle")}
                  disabled={isCompiling}
                  onClick={() => void handleCompileContainer()}
                >
                  {isCompiling ? t("loading", "Loading...") : buildButtonLabel}
                </ActionButton>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[184px] overflow-y-auto custom-scrollbar pr-1">
            {workspaceEntries.map((item) => {
              const fullChunkPath = vaultPath
                ? resolveProjectSourceFilePath(vaultPath, sandboxModName, item)
                : "";
              const relLow = item.workspace_rel_file.toLowerCase();

              const isPureCodeOrProse =
                /\.(py|lua|js|mjs|cjs|ts|tsx|cs|rs|txt|md)$/i.test(relLow);

              const isStructuredTuningOrTable =
                !isPureCodeOrProse &&
                (item.asset_kind === "binary_table" ||
                  item.asset_kind === "xml" ||
                  item.asset_kind === "json" ||
                  /\.(bin|tbl|dat|xml|json|ini|cfg|conf|csv|tsv)$/i.test(relLow));

              const isCodeIdeEditable =
                isPureCodeOrProse ||
                item.asset_kind === "xml" ||
                item.asset_kind === "xml_or_text" ||
                item.asset_kind === "json" ||
                item.asset_kind === "text" ||
                /\.(xml|json|cfg|ini|yaml|yml|toml|csv|tsv)$/i.test(relLow);

              const isMediaEditable =
                item.asset_kind === "image" ||
                item.asset_kind === "audio" ||
                /\.(dds|ktx2|png|jpg|jpeg|tga|wav|ogg)$/i.test(relLow);

              const isMesh3dEditable = /\.(glb|gltf|obj|geom|mesh)$/i.test(relLow);

              return (
                <div
                  key={`${item.entry_id}_${item.workspace_rel_file}`}
                  className="px-3 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] font-bold text-[var(--text)] truncate">
                      {item.label}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--subtext)] truncate">
                      {item.workspace_rel_file}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto shrink-0">
                    {isMesh3dEditable && onOpenMesh3dStudio && fullChunkPath && (
                      <button
                        type="button"
                        onClick={() => onOpenMesh3dStudio(fullChunkPath)}
                        className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer`}
                      >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_view_in_ar", "view_in_ar")}
                        </span>
                        <span>{t("coach_chunk_3d_view_btn", "3D View")}</span>
                      </button>
                    )}

                    {isMediaEditable && onOpenTextureAudioStudio && fullChunkPath && (
                      <button
                        type="button"
                        onClick={() => onOpenTextureAudioStudio(fullChunkPath)}
                        className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer`}
                      >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_palette", "palette")}
                        </span>
                        <span>{t("coach_chunk_edit_media_btn", "Edit Media")}</span>
                      </button>
                    )}

                    {isStructuredTuningOrTable && onOpenTableStudio && fullChunkPath && (
                      <button
                        type="button"
                        onClick={() => onOpenTableStudio(fullChunkPath)}
                        className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer`}
                      >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_table_chart", "table_chart")}
                        </span>
                        <span>{t("coach_chunk_edit_values_btn", "Edit Values")}</span>
                      </button>
                    )}

                    {isCodeIdeEditable && (
                      <button
                        type="button"
                        onClick={() => handleOpenChunkInIde(item)}
                        className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] flex items-center gap-1 cursor-pointer`}
                      >
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {t("icon_code", "code")}
                        </span>
                        <span>{t("coach_chunk_edit_code_btn", "Edit Code")}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
