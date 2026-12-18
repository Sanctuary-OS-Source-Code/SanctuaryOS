import { useEffect, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  CustomDropdown,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { SidePanelPillToggle } from "../components/universal/UniversalLayout";
import {
  compileSandboxModularInstaller,
  loadSandboxModularInstaller,
  type ModularInstallerProject,
} from "../utils/creatorStudioClient";

export function ModularInstallerStudioSidePanel({
  isOpen,
  onClose,
  vaultPath,
  sandboxModName,
  masonName,
  onCompiled,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  sandboxModName?: string;
  masonName?: string;
  onCompiled?: () => void;
}) {
  const { t } = useLexicon();
  const [project, setProject] = useState<ModularInstallerProject | null>(null);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen || !isDesktop() || !vaultPath || !sandboxModName) return;
    let active = true;
    loadSandboxModularInstaller(vaultPath, sandboxModName)
      .then((loaded) => {
        if (!active) return;
        setProject({
          ...loaded,
          author:
            loaded.author && loaded.author !== "Creator"
              ? loaded.author
              : masonName || "Creator",
        });
      })
      .catch((err) => {
        if (active) {
          useStore.getState().pushStatus(String(err?.message || err), "error");
        }
      });
    return () => {
      active = false;
    };
  }, [isOpen, vaultPath, sandboxModName, masonName]);

  const handleCompile = async () => {
    if (!vaultPath || !sandboxModName || !project) return;
    setIsCompiling(true);
    try {
      const res = await compileSandboxModularInstaller({
        vaultPath,
        sandboxModName,
        project,
      });
      useStore
        .getState()
        .pushStatus(
          `${t(
            "modinst_compiled_toast",
            "Compiled visual modular installer!"
          )} (${res.step_count} ${t("modinst_steps_lbl", "steps")}, ${res.option_count} ${t(
            "modinst_opts_lbl",
            "options"
          )})`,
          "success"
        );
      onCompiled?.();
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCompiling(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("modinst_studio_title", "Visual Modular Installer Composer")}
      subtitle={t(
        "modinst_studio_sub",
        "Build multi-choice add-on, preset, and patch installers visually — zero raw XML required"
      )}
      icon={t("icon_dynamic_form", "dynamic_form")}
      widthClass="w-[94vw] max-w-[1020px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_save", "save")}
            variant="success"
            disabled={!project || isCompiling}
            onClick={() => void handleCompile()}
            tooltip={t("modinst_compile_btn", "Compile Modular Installer")}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <SidePanelHeroCard
          icon={t("icon_view_quilt", "view_quilt")}
          title={t("modinst_hero_title", "Visual Multi-Option Package & FOMOD Compiler")}
          subtitle={t(
            "modinst_hero_sub",
            "Generates both .sanctuary.installer.json and standard fomod/ModuleConfig.xml automatically"
          )}
          description={t(
            "modinst_hero_desc",
            "Group optional presets, texture resolutions, or compatibility patches into clean wizard steps. Players installing your {Mod} get an interactive guided picker automatically."
          )}
          badge={t("modinst_badge_no_xml", "Zero Raw XML")}
          badgeIcon={t("icon_check_circle", "check_circle")}
          variant="accent"
        />

        {!isDesktop() || !sandboxModName ? (
          <EmptyState
            icon={t("icon_inventory_2", "inventory_2")}
            title={t(
              "modinst_open_sandbox_req",
              "Open a local Sandbox {Mod} folder in Sanctuary OS Desktop to compose its modular installer"
            )}
          />
        ) : !project ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("loading", "Loading...")}
          />
        ) : (
          <>
            <UniversalGroup
              title={t("modinst_meta_group", "Package Header & Compatibility Output")}
              icon={t("icon_settings", "settings")}
            >
              <div className="flex flex-col gap-3.5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    value={project.package_name}
                    onChange={(e) =>
                      setProject({ ...project, package_name: e.target.value })
                    }
                    placeholder={t("label_modname", "{Mod} Name")}
                    className="h-10 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                  <input
                    value={project.author}
                    onChange={(e) => setProject({ ...project, author: e.target.value })}
                    placeholder={t("author", "Author")}
                    className="h-10 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                  <input
                    value={project.version}
                    onChange={(e) => setProject({ ...project, version: e.target.value })}
                    placeholder={t("version", "Version")}
                    className="h-10 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>

                <SidePanelPillToggle
                  checked={project.emit_fomod_xml}
                  onChange={(v) => setProject({ ...project, emit_fomod_xml: v })}
                  label={t(
                    "modinst_emit_fomod_toggle",
                    "Compile Universal fomod/ModuleConfig.xml & info.xml Inside Sandbox Folder"
                  )}
                  icon={t("icon_code", "code")}
                  variant="accent"
                />
              </div>
            </UniversalGroup>

            {project.steps.map((step, sIdx) => (
              <UniversalGroup
                key={step.id}
                title={step.title}
                icon={t("icon_checklist", "checklist")}
              >
                <div className="flex flex-col gap-4">
                  <div className="flex items-center gap-2">
                    <input
                      value={step.title}
                      onChange={(e) => {
                        const nextSteps = [...project.steps];
                        nextSteps[sIdx] = { ...step, title: e.target.value };
                        setProject({ ...project, steps: nextSteps });
                      }}
                      className="h-10 flex-1 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                    {project.steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setProject({
                            ...project,
                            steps: project.steps.filter((_, i) => i !== sIdx),
                          })
                        }
                        className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-[var(--danger)] cursor-pointer`}
                      >
                        {t("remove", "Remove")}
                      </button>
                    )}
                  </div>

                  {step.groups.map((grp, gIdx) => (
                    <div
                      key={grp.id}
                      className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <input
                          value={grp.title}
                          onChange={(e) => {
                            const nextSteps = [...project.steps];
                            const nextGroups = [...step.groups];
                            nextGroups[gIdx] = { ...grp, title: e.target.value };
                            nextSteps[sIdx] = { ...step, groups: nextGroups };
                            setProject({ ...project, steps: nextSteps });
                          }}
                          className="h-10 glass-surface rounded-xl px-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                        />

                        <CustomDropdown
                          disableTint={true}
                          value={grp.group_type}
                          onChange={(vals: string[]) => {
                            if (!vals[0]) return;
                            const nextSteps = [...project.steps];
                            const nextGroups = [...step.groups];
                            nextGroups[gIdx] = { ...grp, group_type: vals[0] };
                            nextSteps[sIdx] = { ...step, groups: nextGroups };
                            setProject({ ...project, steps: nextSteps });
                          }}
                          options={[
                            {
                              id: "SelectExactlyOne",
                              label: t("modinst_gtype_one", "Radio Choice (Select Exactly One)"),
                            },
                            {
                              id: "SelectAtMostOne",
                              label: t("modinst_gtype_zero_one", "Optional Single Choice (At Most One)"),
                            },
                            {
                              id: "SelectAny",
                              label: t("modinst_gtype_any", "Multi-Select Checkboxes (Select Any)"),
                            },
                            {
                              id: "SelectAll",
                              label: t("modinst_gtype_all", "Mandatory Core Bundle (Select All)"),
                            },
                          ]}
                        />
                      </div>

                      <div className="flex flex-col gap-2.5">
                        {grp.options.map((opt, oIdx) => {
                          const firstMap = opt.files[0] || {
                            source_rel: "",
                            destination_rel: "",
                            is_folder: true,
                          };
                          return (
                            <div
                              key={opt.id}
                              className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] grid grid-cols-1 md:grid-cols-4 gap-2.5"
                            >
                              <input
                                value={opt.name}
                                onChange={(e) => {
                                  const nextSteps = [...project.steps];
                                  const nextGroups = [...step.groups];
                                  const nextOpts = [...grp.options];
                                  nextOpts[oIdx] = { ...opt, name: e.target.value };
                                  nextGroups[gIdx] = { ...grp, options: nextOpts };
                                  nextSteps[sIdx] = { ...step, groups: nextGroups };
                                  setProject({ ...project, steps: nextSteps });
                                }}
                                placeholder={t("modinst_opt_name_ph", "Option Title")}
                                className="h-9 glass-surface rounded-lg px-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                              />
                              <input
                                value={opt.description}
                                onChange={(e) => {
                                  const nextSteps = [...project.steps];
                                  const nextGroups = [...step.groups];
                                  const nextOpts = [...grp.options];
                                  nextOpts[oIdx] = { ...opt, description: e.target.value };
                                  nextGroups[gIdx] = { ...grp, options: nextOpts };
                                  nextSteps[sIdx] = { ...step, groups: nextGroups };
                                  setProject({ ...project, steps: nextSteps });
                                }}
                                placeholder={t("upload_desc", "Description")}
                                className="h-9 glass-surface rounded-lg px-2.5 text-xs text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                              />
                              <input
                                value={firstMap.source_rel}
                                onChange={(e) => {
                                  const nextSteps = [...project.steps];
                                  const nextGroups = [...step.groups];
                                  const nextOpts = [...grp.options];
                                  nextOpts[oIdx] = {
                                    ...opt,
                                    files: [{ ...firstMap, source_rel: e.target.value }],
                                  };
                                  nextGroups[gIdx] = { ...grp, options: nextOpts };
                                  nextSteps[sIdx] = { ...step, groups: nextGroups };
                                  setProject({ ...project, steps: nextSteps });
                                }}
                                placeholder={t("modinst_src_folder_ph", "Subfolder (e.g. Options/2K)")}
                                className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                              />
                              <div className="flex items-center gap-1.5">
                                <CustomDropdown
                                  disableTint={true}
                                  value={opt.selection_state}
                                  onChange={(vals: string[]) => {
                                    if (!vals[0]) return;
                                    const nextSteps = [...project.steps];
                                    const nextGroups = [...step.groups];
                                    const nextOpts = [...grp.options];
                                    nextOpts[oIdx] = { ...opt, selection_state: vals[0] };
                                    nextGroups[gIdx] = { ...grp, options: nextOpts };
                                    nextSteps[sIdx] = { ...step, groups: nextGroups };
                                    setProject({ ...project, steps: nextSteps });
                                  }}
                                  options={[
                                    { id: "Recommended", label: t("recommended", "Recommended") },
                                    { id: "Optional", label: t("optional", "Optional") },
                                    { id: "Required", label: t("required", "Required") },
                                  ]}
                                />
                                {grp.options.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextSteps = [...project.steps];
                                      const nextGroups = [...step.groups];
                                      nextGroups[gIdx] = {
                                        ...grp,
                                        options: grp.options.filter((_, i) => i !== oIdx),
                                      };
                                      nextSteps[sIdx] = { ...step, groups: nextGroups };
                                      setProject({ ...project, steps: nextSteps });
                                    }}
                                    className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-1 text-[10px] text-[var(--danger)] flex items-center cursor-pointer`}
                                  >
                                    <span className="material-symbols-outlined !text-[13px]">
                                      {t("icon_close", "close")}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        <div className="self-start">
                          <ActionButton
                            variant="glass"
                            icon={t("icon_add", "add")}
                            onClick={() => {
                              const nextSteps = [...project.steps];
                              const nextGroups = [...step.groups];
                              nextGroups[gIdx] = {
                                ...grp,
                                options: [
                                  ...grp.options,
                                  {
                                    id: `opt_${Date.now()}`,
                                    name: "New Option",
                                    description: "Optional add-on or preset",
                                    selection_state: "Optional",
                                    files: [
                                      {
                                        source_rel: `Option_${grp.options.length + 1}`,
                                        destination_rel: "",
                                        is_folder: true,
                                      },
                                    ],
                                  },
                                ],
                              };
                              nextSteps[sIdx] = { ...step, groups: nextGroups };
                              setProject({ ...project, steps: nextSteps });
                            }}
                          >
                            {t("modinst_add_option_btn", "Add Choice Option")}
                          </ActionButton>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </UniversalGroup>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <ActionButton
                variant="glass"
                icon={t("icon_add", "add")}
                onClick={() =>
                  setProject({
                    ...project,
                    steps: [
                      ...project.steps,
                      {
                        id: `step_${Date.now()}`,
                        title: `${project.steps.length + 1}. Additional Add-Ons`,
                        groups: [
                          {
                            id: `grp_${Date.now()}`,
                            title: "Optional Patches",
                            group_type: "SelectAny",
                            options: [
                              {
                                id: `opt_${Date.now()}`,
                                name: "Compatibility Patch",
                                description: "Enable if using companion overhaul",
                                selection_state: "Optional",
                                files: [
                                  {
                                    source_rel: "Patches/Compat",
                                    destination_rel: "",
                                    is_folder: true,
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  })
                }
              >
                {t("modinst_add_step_btn", "Add Wizard Step")}
              </ActionButton>

              <div className="ml-auto">
                <ActionButton
                  variant="primary"
                  icon={t("icon_auto_fix_high", "auto_fix_high")}
                  disabled={isCompiling}
                  onClick={() => void handleCompile()}
                >
                  {isCompiling
                    ? t("loading", "Loading...")
                    : t("modinst_compile_btn", "Compile Modular Installer")}
                </ActionButton>
              </div>
            </div>
          </>
        )}
      </div>
    </SidePanel>
  );
}
