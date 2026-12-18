import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { SidePanelPillToggle } from "../components/universal/UniversalLayout";
import { Slider } from "../components/universal/Slider";
import { SanctuaryColorPicker } from "../components/universal/SanctuaryColorPicker";
import {
  compileCreationKitToSandbox,
  fetchAllAvailableCreationKits,
  loadSandboxKitProjectState,
  previewCreationKitOutputs,
  publishCreationKitToSpokeNexus,
  saveCreationKitLocally,
  type KitCompileResult,
  type KitMediaFieldAttachment,
  type KitPreviewReport,
  type SchemaAssetCreationKit,
  type SchemaCreationKitField,
  type SchemaCreationKitOutputRule,
} from "../utils/communityCreationKitsClient";
import {
  compileSandboxContainerProject,
  decodeBrowserImageBlobToRawRgbaBase64,
  listSandboxWorkspaceSourceFiles,
  type ContainerWorkspaceEntryMapping,
} from "../utils/creatorStudioClient";

type CreationStudioMode = "guided" | "kit_builder" | "raw_tools";

function resolveDevSandboxProjectDir(vaultPath: string, sandboxModName: string): string {
  const cleanVault = vaultPath.replace(/[\\/]+$/, "");
  const isModsLeaf = /[\\/]mods$/i.test(cleanVault);
  const vaultRoot = isModsLeaf ? cleanVault.replace(/[\\/]mods$/i, "") : cleanVault;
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

function createStarterBlankKit(authorName: string, defaultExt: string): SchemaAssetCreationKit {
  return {
    id: `community_kit_${Date.now()}`,
    title: "New Community Creation Kit",
    subtitle: "Plain-English visual builder for this asset type",
    description:
      "Describe what this kit creates in-game so beginners know right away what they can build with it.",
    author: authorName || "Creator",
    version: "1.0.0",
    category: "Gameplay",
    icon: "auto_awesome",
    difficulty: "beginner",
    is_official_rail: false,
    community_guide_notes: [
      "Explain any important game rule here so creators never have to hunt forums or Discord servers.",
    ],
    rails: {
      require_creator_namespace: true,
      max_subfolder_depth: 4,
      target_container_mode: "loose_files",
      target_extension: defaultExt || ".json",
    },
    fields: [
      {
        id: "item_title",
        label: "In-Game Title",
        field_type: "text",
        section: "1. Basic Info",
        help_text: "Name shown to players in-game.",
        default_value: "My Custom Item",
        required: true,
      },
      {
        id: "power_value",
        label: "Strength / Value",
        field_type: "slider",
        section: "2. Balance & Tuning",
        help_text: "1.0 is base game balance.",
        default_value: "1.0",
        min_value: 0.1,
        max_value: 10.0,
        step: 0.1,
      },
    ],
    outputs: [
      {
        id: "main_output",
        label: "Primary Asset Definition",
        output_kind: "template_text",
        relative_path: "data/{{item_title.lower}}.json",
        content_template:
          '{\n  "id": "{{creator_namespace}}:{{item_title.lower}}",\n  "hash_id": "{{item_title.fnv64_hi_hex}}",\n  "title": "{{item_title}}",\n  "power": {{power_value}}\n}\n',
      },
    ],
  };
}

export function ModCreationStudioSidePanel({
  isOpen,
  onClose,
  vaultPath,
  activeMod,
  masonName,
  isVerifiedMason = false,
  backdropZ = "z-[52000]",
  panelZ = "z-[52001]",
  onModBuilt,
  onOpenMetadataOverlay,
  onOpenArchiveCloner,
  onOpenTableStudio,
  onOpenTextureAudioStudio,
  onOpenMesh3dStudio,
  onOpenModularInstaller,
  onOpenHasherGallery,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  activeMod?: any | null;
  masonName?: string;
  isVerifiedMason?: boolean;
  backdropZ?: string;
  panelZ?: string;
  onModBuilt?: (projectFolder: string, result?: KitCompileResult) => void;
  onOpenMetadataOverlay?: () => void;
  onOpenArchiveCloner: (suggestedName?: string) => void;
  onOpenTableStudio: (filePath?: string) => void;
  onOpenTextureAudioStudio: (filePath?: string) => void;
  onOpenMesh3dStudio: (filePath?: string) => void;
  onOpenModularInstaller: () => void;
  onOpenHasherGallery: () => void;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const session = useStore((s) => s.session);

  const defaultSchemaExt = useMemo(() => {
    const sup: string[] = activeGameSchema?.extensions?.supported || [];
    const found = sup.find(
      (e) => !["zip", "7z", "rar"].includes(String(e).replace(/^\./, "").toLowerCase())
    );
    return found || ".json";
  }, [activeGameSchema]);

  const [mode, setMode] = useState<CreationStudioMode>("guided");
  const [kits, setKits] = useState<SchemaAssetCreationKit[]>([]);
  const [selectedKitId, setSelectedKitId] = useState<string>("");
  const [showKitPickerGrid, setShowKitPickerGrid] = useState<boolean>(true);

  // Guided Visual Builder state
  const [projectName, setProjectName] = useState<string>("");
  const [creatorNamespace, setCreatorNamespace] = useState<string>(masonName || "creator");
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [mediaAttachments, setMediaAttachments] = useState<
    Record<string, KitMediaFieldAttachment>
  >({});
  const [previewReport, setPreviewReport] = useState<KitPreviewReport | null>(null);
  const [selectedPreviewFileIdx, setSelectedPreviewFileIdx] = useState<number>(0);
  const [isBuilding, setIsBuilding] = useState<boolean>(false);

  // Existing Sandbox Mod workspace files (when editing an existing Sandbox mod)
  const [workspaceEntries, setWorkspaceEntries] = useState<ContainerWorkspaceEntryMapping[]>([]);
  const [isRecompilingContainer, setIsRecompilingContainer] = useState<boolean>(false);

  // Kit Builder Authoring state
  const [draftKit, setDraftKit] = useState<SchemaAssetCreationKit>(() =>
    createStarterBlankKit(masonName || "Creator", defaultSchemaExt)
  );
  const [isSavingKit, setIsSavingKit] = useState<boolean>(false);

  const hiddenImageInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const sandboxModKey = activeMod?.physical_path || activeMod?.name || "";

  const refreshKits = useCallback(async () => {
    const list = await fetchAllAvailableCreationKits({
      vaultPath,
      activeGameSchema,
    });
    setKits(list);
    if (list.length > 0 && !selectedKitId) {
      setSelectedKitId(list[0].id);
    }
  }, [vaultPath, activeGameSchema, selectedKitId]);

  const refreshExistingProjectWorkspace = useCallback(async () => {
    if (!isDesktop() || !vaultPath || !sandboxModKey) {
      setWorkspaceEntries([]);
      return;
    }
    const [savedKitProj, wsFiles] = await Promise.all([
      loadSandboxKitProjectState(vaultPath, sandboxModKey),
      listSandboxWorkspaceSourceFiles(vaultPath, sandboxModKey),
    ]);
    setWorkspaceEntries(wsFiles);
    if (savedKitProj) {
      setProjectName(savedKitProj.project_name);
      setCreatorNamespace(savedKitProj.creator_namespace || masonName || "creator");
      setKits((prev) => {
        if (prev.some((k) => k.id === savedKitProj.kit.id)) return prev;
        return [savedKitProj.kit, ...prev];
      });
      setSelectedKitId(savedKitProj.kit.id);
      setFieldValues(savedKitProj.field_values || {});
      setShowKitPickerGrid(false);
    } else if (activeMod?.name) {
      const cleanTitle = ((activeMod.name || "").split(/[\\/]/).pop() || "").replace(
        /\.[^/.]+$/,
        ""
      );
      setProjectName(cleanTitle);
    }
  }, [vaultPath, sandboxModKey, masonName, activeMod?.name]);

  useEffect(() => {
    if (!isOpen) return;
    if (masonName && (!creatorNamespace || creatorNamespace === "creator")) {
      setCreatorNamespace(masonName);
    }
    void refreshKits();
    if (sandboxModKey) {
      void refreshExistingProjectWorkspace();
    } else {
      setWorkspaceEntries([]);
      setShowKitPickerGrid(true);
    }
  }, [isOpen, sandboxModKey]);

  const selectedKit = useMemo(() => {
    return kits.find((k) => k.id === selectedKitId) || kits[0] || null;
  }, [kits, selectedKitId]);

  // Seed default field values whenever the user selects a new kit (preserving matching keys)
  useEffect(() => {
    if (!selectedKit) return;
    setFieldValues((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const f of selectedKit.fields) {
        if (next[f.id] === undefined && f.default_value !== undefined && f.default_value !== null) {
          next[f.id] = String(f.default_value);
        }
      }
      return next;
    });
    setSelectedPreviewFileIdx(0);
  }, [selectedKit?.id]);

  // Live preview & rail validation
  useEffect(() => {
    if (!isOpen || mode !== "guided" || !selectedKit) return;
    let active = true;
    const effectiveName = projectName.trim() || selectedKit.title;
    previewCreationKitOutputs({
      projectName: effectiveName,
      creatorNamespace,
      kit: selectedKit,
      fieldValues,
      mediaAttachments,
    })
      .then((rep) => {
        if (active) setPreviewReport(rep);
      })
      .catch(() => {
        if (active) setPreviewReport(null);
      });
    return () => {
      active = false;
    };
  }, [isOpen, mode, selectedKit, projectName, creatorNamespace, fieldValues, mediaAttachments]);

  const groupedKitSections = useMemo(() => {
    if (!selectedKit) return [];
    const map = new Map<string, SchemaCreationKitField[]>();
    for (const f of selectedKit.fields) {
      const sec = f.section?.trim() || t("kit_default_section", "Creation Parameters");
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec)!.push(f);
    }
    return Array.from(map.entries());
  }, [selectedKit, t]);

  const handleBrowserImageUpload = async (
    fieldId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const decoded = await decodeBrowserImageBlobToRawRgbaBase64(file);
      setMediaAttachments((prev) => ({
        ...prev,
        [fieldId]: {
          file_name: file.name,
          raw_rgba_base64: decoded.rawRgbaBase64,
          width: decoded.width,
          height: decoded.height,
          preview_data_url: decoded.previewDataUrl,
        },
      }));
      setFieldValues((prev) => ({ ...prev, [fieldId]: file.name }));
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    }
  };

  const handlePickNativeMediaFile = async (field: SchemaCreationKitField) => {
    if (!isDesktop()) return;
    const exts =
      field.field_type === "audio"
        ? ["wav", "ogg"]
        : field.field_type === "mesh_3d"
          ? ["glb", "obj", "geom", "mesh"]
          : ["png", "dds", "ktx2", "tga"];
    const picked = await open({
      multiple: false,
      filters: [{ name: field.label, extensions: exts }],
    });
    if (typeof picked === "string" && picked.trim()) {
      const leaf = picked.split(/[\\/]/).pop() || picked;
      setMediaAttachments((prev) => ({
        ...prev,
        [field.id]: {
          file_path: picked.trim(),
          file_name: leaf,
        },
      }));
      setFieldValues((prev) => ({ ...prev, [field.id]: leaf }));
    }
  };

  const handleBuildModFromKit = async () => {
    if (!selectedKit) return;
    if (!isDesktop() || !vaultPath) {
      useStore
        .getState()
        .pushStatus(
          t(
            "kit_studio_desktop_req",
            "Building playable {mods} into Dev/Sandbox requires Sanctuary OS Desktop with an active {Vault}."
          ),
          "warning"
        );
      return;
    }
    const finalName = projectName.trim() || selectedKit.title;
    setIsBuilding(true);
    try {
      const res = await compileCreationKitToSandbox({
        vaultPath,
        projectName: finalName,
        creatorNamespace: creatorNamespace.trim() || masonName || "creator",
        kit: selectedKit,
        fieldValues,
        mediaAttachments,
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "kit_studio_built_toast",
            "Built {mod} into your Sandbox! Ready to test in {Lab} or edit metadata."
          ),
          "success"
        );
      onModBuilt?.(res.project_folder, res);
      await refreshExistingProjectWorkspace();
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsBuilding(false);
    }
  };

  const handleRecompileExistingContainer = async () => {
    if (!vaultPath || !sandboxModKey) return;
    const folder = sandboxModKey.replace(/\\/g, "/").split("/")[0] || sandboxModKey;
    setIsRecompilingContainer(true);
    try {
      await compileSandboxContainerProject(vaultPath, folder);
      useStore
        .getState()
        .pushStatus(
          t("coach_compile_success_toast", "Built playable {mod} package from your project files!"),
          "success"
        );
      onModBuilt?.(folder);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsRecompilingContainer(false);
    }
  };

  const handleOpenWorkspaceFileInIde = (item: ContainerWorkspaceEntryMapping) => {
    if (!vaultPath || !sandboxModKey) return;
    const fullPath = resolveProjectSourceFilePath(vaultPath, sandboxModKey, item);
    useStore.getState().setCwSelectedFile({
      name: item.workspace_rel_file,
      path: fullPath,
    });
  };

  const handleSaveKitToVault = async () => {
    if (!isDesktop() || !vaultPath) {
      useStore
        .getState()
        .pushStatus(
          t("kit_builder_local_save_req", "Open Sanctuary OS Desktop with an active {Vault} to save local .sanctuary.kit.json files."),
          "warning"
        );
      return;
    }
    setIsSavingKit(true);
    try {
      await saveCreationKitLocally(vaultPath, draftKit);
      await refreshKits();
      setSelectedKitId(draftKit.id);
      useStore
        .getState()
        .pushStatus(
          t("kit_builder_saved_local_toast", "Saved Creation Kit to Vault Templates/CreationKits!"),
          "success"
        );
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsSavingKit(false);
    }
  };

  const handlePublishKitToSpoke = async () => {
    if (!isVerifiedMason) {
      useStore
        .getState()
        .pushStatus(
          t(
            "kit_builder_verified_mason_req",
            "Publishing shared Creation Kits to {Nexus} requires a Verified {Mason} profile."
          ),
          "warning"
        );
      return;
    }
    setIsSavingKit(true);
    try {
      await publishCreationKitToSpokeNexus({
        kit: draftKit,
        authorName: masonName || draftKit.author || "Creator",
        authorProfileId: session?.user?.id || null,
      });
      if (isDesktop() && vaultPath) {
        await saveCreationKitLocally(vaultPath, {
          ...draftKit,
          is_official_rail: false,
        }).catch(() => {});
      }
      await refreshKits();
      setSelectedKitId(draftKit.id);
      useStore
        .getState()
        .pushStatus(
          t(
            "kit_builder_published_nexus_toast",
            "Published Community Creation Kit to {Nexus}!"
          ),
          "success"
        );
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsSavingKit(false);
    }
  };

  const activePreviewFile =
    previewReport?.generated_files[selectedPreviewFileIdx] ||
    previewReport?.generated_files[0] ||
    null;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={
        activeMod
          ? `${t("creation_studio_editing_prefix", "{Mod} Studio:")} ${
              (activeMod.name || "").split(/[\\/]/).pop() || activeMod.name
            }`
          : t("creation_studio_title", "{Mod} Creation Studio")
      }
      subtitle={t(
        "creation_studio_sub",
        "Community-powered visual builders, inline game guides & universal asset compilers — separated from metadata & publishing"
      )}
      icon={t("icon_architecture", "architecture")}
      widthClass="w-[95vw] max-w-[1320px]"
      backdropZ={backdropZ}
      panelZ={panelZ}
      headerActions={
        <PanelHeaderGroup>
          {activeMod && onOpenMetadataOverlay && (
            <PanelHeaderButton
              icon={t("icon_inventory_2", "inventory_2")}
              variant="accent"
              onClick={onOpenMetadataOverlay}
              tooltip={t(
                "creation_studio_open_metadata_overlay",
                "Open Metadata Record & Publishing On Top"
              )}
            />
          )}
          <PanelHeaderButton
            icon={t("icon_refresh", "refresh")}
            onClick={() => {
              void refreshKits();
              void refreshExistingProjectWorkspace();
            }}
            tooltip={t("refresh", "Refresh")}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-8">
        <SidePanelHeroCard
          icon={t("icon_auto_awesome", "auto_awesome")}
          title={t(
            "creation_studio_hero_title",
            "Build a {Mod} From Zero — Guided by Community Rails"
          )}
          subtitle={t(
            "creation_studio_hero_sub",
            "Communities define how game assets work; Sanctuary OS compiles the files, hashes, textures, and containers for you"
          )}
          description={t(
            "creation_studio_hero_desc",
            "Pick an Official Spoke Asset Schema or a Community Creation Kit below. Every field explains what it does in plain English — no hunting forums or external paywalled tools. When your {mod} is built, click Metadata & Publish in the top-right to configure release info without losing your workspace."
          )}
          badge={
            selectedKit?.is_official_rail
              ? t("active_default", "Default")
              : t("kit_badge_community", "Community Kit")
          }
          badgeIcon={t("icon_verified", "verified")}
          variant="accent"
        />

        {/* Top 3-Mode Studio Switcher (DashboardStatTile variant="filter" — zero PillTabs) */}
        <SidePanelFilterBar className="grid-cols-1 sm:grid-cols-3 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={mode === "guided"}
            onClick={() => setMode("guided")}
            icon={t("icon_auto_awesome", "auto_awesome")}
            value={String(kits.length)}
            label={t("creation_studio_tab_guided", "Guided Visual Builder")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={mode === "kit_builder"}
            onClick={() => setMode("kit_builder")}
            icon={t("icon_design_services", "design_services")}
            value=".KIT"
            label={t("creation_studio_tab_kit_author", "Build a Community Kit")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={mode === "raw_tools"}
            onClick={() => setMode("raw_tools")}
            icon={t("icon_handyman", "handyman")}
            value="7"
            label={t("creation_studio_tab_raw_tools", "Raw Tools & Cloner")}
          />
        </SidePanelFilterBar>

        {/* ===================================================================== */}
        {/* MODE 1: GUIDED VISUAL BUILDER (DEFAULT FRONT DOOR)                    */}
        {/* ===================================================================== */}
        {mode === "guided" && (
          <>
            {/* Collapsible Kit Picker */}
            <UniversalGroup
              title={t("kit_picker_group_title", "1. What Kind of {Mod} Are You Building?")}
              icon={t("icon_widgets", "widgets")}
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--subtext)]">
                    {selectedKit
                      ? `${t("kit_active_prefix", "Selected Blueprint:")} ${selectedKit.title}`
                      : t("kit_pick_prompt", "Select an Official Spoke Rail or Community Kit")}
                  </span>
                  <div className="flex items-center gap-2 ml-auto">
                    {selectedKit && (
                      <ActionButton
                        variant="glass"
                        icon={t("icon_edit_note", "edit_note")}
                        onClick={() => {
                          setDraftKit(JSON.parse(JSON.stringify(selectedKit)));
                          setMode("kit_builder");
                        }}
                      >
                        {t("kit_customize_logic_btn", "Inspect / Fork Kit Logic")}
                      </ActionButton>
                    )}
                    <ActionButton
                      variant="glass"
                      icon={
                        showKitPickerGrid
                          ? t("icon_expand_less", "expand_less")
                          : t("icon_expand_more", "expand_more")
                      }
                      onClick={() => setShowKitPickerGrid((v) => !v)}
                    >
                      {showKitPickerGrid
                        ? t("kit_hide_catalog_btn", "Collapse Kits")
                        : t("kit_change_kit_btn", "Switch Kit")}
                    </ActionButton>
                  </div>
                </div>

                {showKitPickerGrid && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                    {kits.map((kit) => {
                      const isSelected = selectedKit?.id === kit.id;
                      const glyph = kit.icon || "auto_awesome";
                      return (
                        <button
                          key={kit.id}
                          type="button"
                          onClick={() => {
                            setSelectedKitId(kit.id);
                            if (!projectName.trim()) {
                              setProjectName(kit.title);
                            }
                          }}
                          className={`text-left p-4 rounded-2xl glass-surface border transition-all flex flex-col justify-between gap-2.5 cursor-pointer ${
                            isSelected
                              ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--text)_34%,transparent)]"
                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                          }`}
                        >
                          <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="material-symbols-outlined !text-[19px] text-[var(--accent)] shrink-0">
                                  {t(`icon_${glyph}`, glyph)}
                                </span>
                                <span className="text-xs font-black text-[var(--text)] line-clamp-1">
                                  {kit.title}
                                </span>
                              </div>
                              <span
                                className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-black uppercase tracking-widest shrink-0 ${
                                  kit.is_official_rail
                                    ? "text-[var(--success)]"
                                    : "text-[var(--accent)]"
                                }`}
                              >
                                {kit.is_official_rail
                                  ? t("active_default", "Default")
                                  : t("kit_chip_community", "Community")}
                              </span>
                            </div>

                            <p className="text-[11px] font-semibold text-[var(--subtext)] leading-relaxed line-clamp-3">
                              {kit.description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                            <span className="text-[10px] font-bold text-[var(--subtext)] truncate">
                              {kit.author || t("community", "Community")}
                            </span>
                            <span className="text-[10px] font-mono text-[var(--subtext)] ml-auto">
                              {kit.fields.length} {t("kit_inputs_count", "inputs")}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </UniversalGroup>

            {selectedKit && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* LEFT 7 COLS: VISUAL GUIDED FORM & COMMUNITY TEACHING NOTES */}
                <div className="lg:col-span-7 flex flex-col gap-4">
                  {/* Project Name & Creator Handle */}
                  <UniversalGroup
                    title={t("kit_identity_group", "2. Name Your {Mod}")}
                    icon={t("icon_badge", "badge")}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                          {t("label_modname", "{Mod} Name")}
                        </label>
                        <input
                          value={projectName}
                          onChange={(e) => setProjectName(e.target.value)}
                          placeholder={selectedKit.title}
                          className="h-11 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                          {t("kit_creator_handle_label", "Your Creator Handle (For Unique IDs)")}
                        </label>
                        <input
                          value={creatorNamespace}
                          onChange={(e) => setCreatorNamespace(e.target.value)}
                          placeholder={t("kit_creator_handle_ph", "your_creator_name")}
                          className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                        />
                      </div>
                    </div>
                  </UniversalGroup>

                  {/* Read-Only Spoke Master Schema Rules Enforced by OS */}
                  <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined !text-[17px] text-[var(--accent)]">
                        {t("icon_verified_user", "verified_user")}
                      </span>
                      <span className="text-xs font-black text-[var(--text)]">
                        {t("kit_spoke_rules_enforced_lbl", "Spoke Master Schema Rules Active")}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                      <span
                        className={`${VAULT_CHIP_CLASS} px-2 py-0.5 text-[9px] font-mono font-bold text-[var(--text)]`}
                      >
                        {`${t("kit_rail_chip_depth", "Max Depth:")} ${
                          activeGameSchema?.constraints?.max_folder_depth ?? 5
                        }`}
                      </span>
                      <span
                        className={`${VAULT_CHIP_CLASS} px-2 py-0.5 text-[9px] font-mono font-bold text-[var(--accent)]`}
                      >
                        {selectedKit.rails?.target_container_mode === "binary_chunk_index"
                          ? t("kit_rail_chip_binary", "Binary Package")
                          : selectedKit.rails?.target_container_mode === "zip_container"
                            ? t("kit_rail_chip_zip", "ZIP Bundle")
                            : t("kit_rail_chip_loose", "Loose Files")}
                        {selectedKit.rails?.target_extension
                          ? ` (${selectedKit.rails.target_extension})`
                          : ""}
                      </span>
                    </div>
                  </div>

                  {/* Inline Community Knowledge Card */}
                  {Array.isArray(selectedKit.community_guide_notes) &&
                    selectedKit.community_guide_notes.length > 0 && (
                      <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <span className="material-symbols-outlined !text-[17px] text-[var(--accent)]">
                            {t("icon_menu_book", "menu_book")}
                          </span>
                          <span className="text-xs font-black text-[var(--text)]">
                            {t(
                              "kit_community_notes_title",
                              "Community Guide — How This Asset Works In-Game"
                            )}
                          </span>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {selectedKit.community_guide_notes.map((note, idx) => (
                            <div
                              key={idx}
                              className="flex items-start gap-2 text-[11px] font-semibold text-[var(--subtext)] leading-relaxed"
                            >
                              <span className="text-[10px] font-mono font-black text-[var(--accent)] mt-0.5 shrink-0">
                                0{idx + 1}
                              </span>
                              <span>{note}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Dynamic Visual Sections & 100% Liquid Glass Controls */}
                  {groupedKitSections.map(([sectionTitle, sectionFields]) => (
                    <UniversalGroup
                      key={sectionTitle}
                      title={sectionTitle}
                      icon={t("icon_tune", "tune")}
                    >
                      <div className="flex flex-col gap-4">
                        {sectionFields.map((field) => {
                          const val =
                            fieldValues[field.id] ??
                            (field.default_value != null ? String(field.default_value) : "");
                          const attachment = mediaAttachments[field.id];

                          return (
                            <div key={field.id} className="flex flex-col gap-1.5">
                              {field.field_type !== "boolean" && (
                                <div className="flex items-center justify-between gap-2">
                                  <label className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] ml-1">
                                    {field.label}
                                    {field.required ? " *" : ""}
                                  </label>
                                  {field.field_type === "slider" && (
                                    <span
                                      className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[10px] font-mono font-bold text-[var(--accent)]`}
                                    >
                                      {val}
                                      {field.unit || ""}
                                    </span>
                                  )}
                                </div>
                              )}

                              {field.field_type === "textarea" ? (
                                <textarea
                                  rows={3}
                                  value={val}
                                  onChange={(e) =>
                                    setFieldValues((prev) => ({
                                      ...prev,
                                      [field.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={field.placeholder || ""}
                                  className="glass-surface rounded-xl p-3 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)] resize-y"
                                />
                              ) : field.field_type === "slider" ? (
                                <div className="px-1 py-1">
                                  <Slider
                                    min={field.min_value ?? 0}
                                    max={field.max_value ?? 100}
                                    step={field.step ?? 1}
                                    value={Number(val) || field.min_value || 0}
                                    onChange={(e) =>
                                      setFieldValues((prev) => ({
                                        ...prev,
                                        [field.id]: e.target.value,
                                      }))
                                    }
                                  />
                                </div>
                              ) : field.field_type === "number" ? (
                                <input
                                  type="number"
                                  min={field.min_value ?? undefined}
                                  max={field.max_value ?? undefined}
                                  step={field.step ?? undefined}
                                  value={val}
                                  onChange={(e) =>
                                    setFieldValues((prev) => ({
                                      ...prev,
                                      [field.id]: e.target.value,
                                    }))
                                  }
                                  className="h-10 glass-surface rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                                />
                              ) : field.field_type === "boolean" ? (
                                <SidePanelPillToggle
                                  checked={val.toLowerCase() === "true" || val === "1"}
                                  onChange={(checked) =>
                                    setFieldValues((prev) => ({
                                      ...prev,
                                      [field.id]: checked ? "true" : "false",
                                    }))
                                  }
                                  label={field.label}
                                  description={field.help_text || undefined}
                                  icon={t("icon_toggle_on", "toggle_on")}
                                  variant="accent"
                                />
                              ) : field.field_type === "select" ? (
                                <CustomDropdown
                                  disableTint={true}
                                  value={val}
                                  onChange={(vals: string[]) => {
                                    if (vals[0] !== undefined) {
                                      setFieldValues((prev) => ({
                                        ...prev,
                                        [field.id]: vals[0],
                                      }));
                                    }
                                  }}
                                  options={(field.options || []).map((o) => ({
                                    id: o.value,
                                    label: o.label,
                                  }))}
                                />
                              ) : field.field_type === "color" ? (
                                <SanctuaryColorPicker
                                  value={val || "#5CE1E6"}
                                  onChange={(nextHex) =>
                                    setFieldValues((prev) => ({
                                      ...prev,
                                      [field.id]: nextHex,
                                    }))
                                  }
                                />
                              ) : field.field_type === "texture" ? (
                                <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-wrap items-center justify-between gap-3">
                                  <input
                                    ref={(el) => {
                                      hiddenImageInputRefs.current[field.id] = el;
                                    }}
                                    type="file"
                                    accept="image/png,image/webp,image/jpeg,image/svg+xml"
                                    className="hidden"
                                    onChange={(e) => void handleBrowserImageUpload(field.id, e)}
                                  />
                                  <div className="flex items-center gap-3 min-w-0">
                                    {attachment?.preview_data_url ? (
                                      <img
                                        src={attachment.preview_data_url}
                                        alt={field.label}
                                        className="w-12 h-12 rounded-lg object-cover border border-white/15 shrink-0"
                                      />
                                    ) : (
                                      <div className="w-12 h-12 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0">
                                        <span className="material-symbols-outlined !text-[20px] text-[var(--accent)]">
                                          {t("icon_image", "image")}
                                        </span>
                                      </div>
                                    )}
                                    <div className="flex flex-col min-w-0">
                                      <span className="text-xs font-bold text-[var(--text)] truncate">
                                        {attachment?.file_name ||
                                          t("kit_no_image_picked", "No image selected yet")}
                                      </span>
                                      <span className="text-[10px] font-mono text-[var(--subtext)]">
                                        {field.texture_format || "DDS_BC3"} •{" "}
                                        {t("kit_auto_mipmaps_note", "Auto-Mipmaps & POT")}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2 ml-auto">
                                    <ActionButton
                                      variant="glass"
                                      icon={t("icon_add_photo_alternate", "add_photo_alternate")}
                                      onClick={() =>
                                        hiddenImageInputRefs.current[field.id]?.click()
                                      }
                                    >
                                      {t("kit_upload_image_btn", "Choose PNG / WebP")}
                                    </ActionButton>
                                    {isDesktop() && (
                                      <ActionButton
                                        variant="glass"
                                        icon={t("icon_folder_open", "folder_open")}
                                        onClick={() => void handlePickNativeMediaFile(field)}
                                      >
                                        {t("kit_pick_dds_btn", "DDS / TGA")}
                                      </ActionButton>
                                    )}
                                  </div>
                                </div>
                              ) : field.field_type === "audio" ||
                                field.field_type === "mesh_3d" ? (
                                <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-[var(--text)] truncate">
                                    {attachment?.file_name ||
                                      t("kit_no_asset_picked", "No asset selected")}
                                  </span>
                                  <ActionButton
                                    variant="glass"
                                    icon={t("icon_folder_open", "folder_open")}
                                    onClick={() => void handlePickNativeMediaFile(field)}
                                  >
                                    {t("edge_autopush_btn_browse", "Browse")}
                                  </ActionButton>
                                </div>
                              ) : (
                                <input
                                  value={val}
                                  onChange={(e) =>
                                    setFieldValues((prev) => ({
                                      ...prev,
                                      [field.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={field.placeholder || ""}
                                  className="h-10 glass-surface rounded-xl px-3.5 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                                />
                              )}

                              {field.help_text && field.field_type !== "boolean" && (
                                <span className="text-[11px] font-medium text-[var(--subtext)] ml-1 leading-snug">
                                  {field.help_text}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </UniversalGroup>
                  ))}
                </div>

                {/* RIGHT 5 COLS: LIVE OUTPUT PREVIEW, COMMUNITY RAILS & 1-CLICK BUILD */}
                <div className="lg:col-span-5 flex flex-col gap-4">
                  <UniversalGroup
                    title={t("kit_live_preview_group", "3. Live Output & Community Rails Check")}
                    icon={t("icon_bolt", "bolt")}
                  >
                    <div className="flex flex-col gap-3.5">
                      {/* Rail Status Banner */}
                      <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`material-symbols-outlined !text-[19px] shrink-0 ${
                              previewReport?.ok !== false
                                ? "text-[var(--success)]"
                                : "text-[var(--warning)]"
                            }`}
                          >
                            {previewReport?.ok !== false
                              ? t("icon_check_circle", "check_circle")
                              : t("icon_info", "info")}
                          </span>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-black text-[var(--text)]">
                              {previewReport?.ok !== false
                                ? t("kit_rails_passed", "All Community Rails Passed")
                                : t("kit_rails_attention", "Check Required Fields Below")}
                            </span>
                            <span className="text-[10px] font-mono text-[var(--subtext)] truncate">
                              {previewReport?.target_output_filename
                                ? `${t("kit_target_pkg_lbl", "Packs into:")} ${previewReport.target_output_filename}`
                                : t("kit_target_loose_lbl", "Generates clean Sandbox files")}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${
                            previewReport?.ok !== false
                              ? "text-[var(--success)]"
                              : "text-[var(--warning)]"
                          }`}
                        >
                          {previewReport?.generated_files.length || 0}{" "}
                          {t("kit_outputs_badge", "Files")}
                        </span>
                      </div>

                      {/* Friendly Rail Issues */}
                      {previewReport && previewReport.issues.length > 0 && (
                        <div className="flex flex-col gap-2">
                          {previewReport.issues.map((iss, i) => (
                            <div
                              key={i}
                              className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-0.5"
                            >
                              <span
                                className={`text-xs font-bold ${
                                  iss.severity === "error"
                                    ? "text-[var(--danger)]"
                                    : "text-[var(--warning)]"
                                }`}
                              >
                                {iss.message}
                              </span>
                              {iss.fix_hint && (
                                <span className="text-[11px] text-[var(--subtext)]">
                                  {iss.fix_hint}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Generated File Tabs */}
                      {previewReport && previewReport.generated_files.length > 0 && (
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {previewReport.generated_files.map((gf, idx) => {
                              const active = idx === selectedPreviewFileIdx;
                              return (
                                <button
                                  key={gf.relative_path}
                                  type="button"
                                  onClick={() => setSelectedPreviewFileIdx(idx)}
                                  className={`px-2.5 py-1 rounded-lg glass-surface border text-[10px] font-mono cursor-pointer ${
                                    active
                                      ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--text)_32%,transparent)] text-[var(--text)]"
                                      : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)]"
                                  }`}
                                >
                                  {gf.relative_path}
                                </button>
                              );
                            })}
                          </div>

                          {activePreviewFile?.rendered_preview ? (
                            <pre className="text-[11px] font-mono text-[var(--text)] glass-surface p-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] overflow-x-auto whitespace-pre-wrap break-words max-h-[260px] custom-scrollbar">
                              {activePreviewFile.rendered_preview}
                            </pre>
                          ) : (
                            <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[11px] text-[var(--subtext)]">
                              {t(
                                "kit_binary_tex_output_note",
                                "This output compiles your uploaded image/asset directly into the engine's binary format when you click Build."
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* 1-Click Build to Sandbox */}
                      <ActionButton
                        variant="primary"
                        className="w-full"
                        icon={t("icon_build_circle", "build_circle")}
                        disabled={isBuilding || previewReport?.ok === false}
                        onClick={() => void handleBuildModFromKit()}
                      >
                        {isBuilding
                          ? t("loading", "Loading...")
                          : t("kit_build_to_sandbox_btn", "Build {Mod} Into My Sandbox")}
                      </ActionButton>

                      {activeMod && onOpenMetadataOverlay && (
                        <ActionButton
                          variant="glass"
                          className="w-full"
                          icon={t("icon_inventory_2", "inventory_2")}
                          onClick={onOpenMetadataOverlay}
                        >
                          {t(
                            "kit_open_metadata_after_build_btn",
                            "Edit Metadata, {Lab} Test & Publish →"
                          )}
                        </ActionButton>
                      )}
                    </div>
                  </UniversalGroup>

                  {/* Existing Project Source Files (Direct Code/Value/Texture Tweaking) */}
                  {workspaceEntries.length > 0 && (
                    <UniversalGroup
                      title={`${t("coach_project_files_title", "Your Project Source Files")} (${
                        workspaceEntries.length
                      })`}
                      icon={t("icon_folder_open", "folder_open")}
                    >
                      <div className="flex flex-col gap-2.5">
                        <div className="flex flex-col gap-2 max-h-[240px] overflow-y-auto custom-scrollbar pr-1">
                          {workspaceEntries.map((item) => {
                            const fullPath =
                              vaultPath && sandboxModKey
                                ? resolveProjectSourceFilePath(vaultPath, sandboxModKey, item)
                                : "";
                            const relLow = item.workspace_rel_file.toLowerCase();
                            const isPureCode =
                              /\.(py|lua|js|mjs|cjs|ts|tsx|cs|rs|txt|md)$/i.test(relLow);
                            const isTable =
                              !isPureCode &&
                              (item.asset_kind === "binary_table" ||
                                /\.(bin|tbl|dat|xml|json|ini|cfg|csv|tsv)$/i.test(relLow));
                            const isMedia =
                              item.asset_kind === "image" ||
                              item.asset_kind === "audio" ||
                              /\.(dds|ktx2|png|jpg|jpeg|tga|wav|ogg)$/i.test(relLow);
                            const is3d = /\.(glb|gltf|obj|geom|mesh)$/i.test(relLow);

                            return (
                              <div
                                key={`${item.entry_id}_${item.workspace_rel_file}`}
                                className="px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2"
                              >
                                <div className="flex flex-col min-w-0">
                                  <span className="text-xs font-bold text-[var(--text)] truncate">
                                    {item.label}
                                  </span>
                                  <span className="text-[10px] font-mono text-[var(--subtext)] truncate">
                                    {item.workspace_rel_file}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 ml-auto shrink-0">
                                  {is3d && fullPath && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenMesh3dStudio(fullPath)}
                                      className={`${VAULT_CHIP_CLASS} px-2 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer`}
                                    >
                                      {t("coach_chunk_3d_view_btn", "3D View")}
                                    </button>
                                  )}
                                  {isMedia && fullPath && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenTextureAudioStudio(fullPath)}
                                      className={`${VAULT_CHIP_CLASS} px-2 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer`}
                                    >
                                      {t("coach_chunk_edit_media_btn", "Edit Media")}
                                    </button>
                                  )}
                                  {isTable && fullPath && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenTableStudio(fullPath)}
                                      className={`${VAULT_CHIP_CLASS} px-2 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer`}
                                    >
                                      {t("coach_chunk_edit_values_btn", "Edit Values")}
                                    </button>
                                  )}
                                  {!isMedia && !is3d && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenWorkspaceFileInIde(item)}
                                      className={`${VAULT_CHIP_CLASS} px-2 py-1 text-[9px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer`}
                                    >
                                      {t("coach_chunk_edit_code_btn", "Edit Code")}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {workspaceEntries.some((e) => !e.entry_id.startsWith("root::")) && (
                          <ActionButton
                            variant="glass"
                            className="w-full"
                            icon={t("icon_sync", "sync")}
                            disabled={isRecompilingContainer}
                            onClick={() => void handleRecompileExistingContainer()}
                          >
                            {isRecompilingContainer
                              ? t("loading", "Loading...")
                              : t("coach_build_pkg_btn", "Rebuild Package From Edited Files")}
                          </ActionButton>
                        )}
                      </div>
                    </UniversalGroup>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* ===================================================================== */}
        {/* MODE 2: COMMUNITY KIT AUTHORING STUDIO (FOR VETERANS & WAYFINDERS)    */}
        {/* ===================================================================== */}
        {mode === "kit_builder" && (
          <div className="flex flex-col gap-5">
            {/* 1. KIT IDENTITY, OUTPUT FORMAT & CREATOR TIPS */}
            <UniversalGroup
              title={t(
                "kit_author_identity_v2_group",
                "1. Kit Identity, Output Format & Creator Tips"
              )}
              icon={t("icon_design_services", "design_services")}
            >
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--subtext)]">
                    {t(
                      "kit_author_intro_template",
                      "Build a reusable Creation Kit template so anyone in your community can build {mods} visually. Global folder depth and engine rules come automatically from the Spoke's Master Schema."
                    )}
                  </span>
                  <ActionButton
                    variant="glass"
                    icon={t("icon_add", "add")}
                    onClick={() =>
                      setDraftKit(createStarterBlankKit(masonName || "Creator", defaultSchemaExt))
                    }
                  >
                    {t("kit_author_reset_blank_btn", "New Blank Kit")}
                  </ActionButton>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div className="md:col-span-2 flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("kit_author_title_lbl", "Kit Title")}
                    </label>
                    <input
                      value={draftKit.title}
                      onChange={(e) => setDraftKit({ ...draftKit, title: e.target.value })}
                      className="h-10 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("category", "Category")}
                    </label>
                    <input
                      value={draftKit.category || ""}
                      onChange={(e) => setDraftKit({ ...draftKit, category: e.target.value })}
                      className="h-10 glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("kit_difficulty_lbl", "Difficulty Level")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={draftKit.difficulty || "beginner"}
                      onChange={(vals: string[]) =>
                        vals[0] && setDraftKit({ ...draftKit, difficulty: vals[0] })
                      }
                      options={[
                        { id: "beginner", label: t("kit_diff_beginner", "Beginner Friendly") },
                        { id: "intermediate", label: t("kit_diff_intermediate", "Intermediate") },
                        { id: "advanced", label: t("kit_diff_advanced", "Advanced") },
                      ]}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div className="md:col-span-2 flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("upload_desc", "Description")}
                    </label>
                    <input
                      value={draftKit.description}
                      onChange={(e) => setDraftKit({ ...draftKit, description: e.target.value })}
                      className="h-10 glass-surface rounded-xl px-3.5 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("kit_output_packaging_lbl", "Output Packaging")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={draftKit.rails?.target_container_mode || "loose_files"}
                      onChange={(vals: string[]) => {
                        if (vals[0]) {
                          setDraftKit({
                            ...draftKit,
                            rails: {
                              ...(draftKit.rails || {}),
                              target_container_mode: vals[0],
                            },
                          });
                        }
                      }}
                      options={[
                        {
                          id: "loose_files",
                          label: t("kit_pack_loose", "Loose Files (JSON / XML / INI / Folders)"),
                        },
                        {
                          id: "zip_container",
                          label: t("kit_pack_zip", "ZIP / Script Bundle Archive"),
                        },
                        {
                          id: "binary_chunk_index",
                          label: t(
                            "kit_pack_binary_index",
                            "Compiled Binary-Index Package (GameSchema Codec)"
                          ),
                        },
                      ]}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                      {t("kit_author_target_ext_lbl", "Target Package Extension")}
                    </label>
                    <input
                      value={draftKit.rails?.target_extension || defaultSchemaExt}
                      onChange={(e) =>
                        setDraftKit({
                          ...draftKit,
                          rails: {
                            ...(draftKit.rails || {}),
                            target_extension: e.target.value,
                          },
                        })
                      }
                      className="h-10 glass-surface rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t(
                      "kit_author_guide_notes_lbl",
                      "Community Teaching Notes (One Tip Per Line — Shown Inline to Beginners)"
                    )}
                  </label>
                  <textarea
                    rows={3}
                    value={(draftKit.community_guide_notes || []).join("\n")}
                    onChange={(e) =>
                      setDraftKit({
                        ...draftKit,
                        community_guide_notes: e.target.value
                          .split(/\r?\n/)
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="glass-surface rounded-xl p-3 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>
              </div>
            </UniversalGroup>

            {/* 2. VISUAL FORM QUESTIONS & INPUT CONTROLS */}
            <UniversalGroup
              title={`${t(
                "kit_author_fields_v3_group",
                "2. Visual Form Questions & Input Controls"
              )} (${draftKit.fields.length})`}
              icon={t("icon_dynamic_form", "dynamic_form")}
            >
              <div className="flex flex-col gap-3.5">
                {draftKit.fields.map((f, idx) => {
                  const updateThisField = (patch: Partial<SchemaCreationKitField>) => {
                    const next = [...draftKit.fields];
                    next[idx] = { ...f, ...patch };
                    setDraftKit({ ...draftKit, fields: next });
                  };

                  return (
                    <div
                      key={`${f.id}_${idx}`}
                      className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                        <div className="flex flex-col gap-1">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("kit_field_key_lbl", "Field Key")}
                          </label>
                          <input
                            value={f.id}
                            onChange={(e) =>
                              updateThisField({
                                id: e.target.value.replace(/[^a-zA-Z0-9_]/g, "_"),
                              })
                            }
                            placeholder="field_id"
                            className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>

                        <div className="flex flex-col gap-1 md:col-span-2">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("kit_field_label_ph", "Question / Field Label")}
                          </label>
                          <input
                            value={f.label}
                            onChange={(e) => updateThisField({ label: e.target.value })}
                            placeholder={t("kit_field_label_ph", "Question / Field Label")}
                            className="h-9 glass-surface rounded-lg px-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>

                        <div className="flex flex-col gap-1">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("kit_field_type_lbl", "Input Type")}
                          </label>
                          <CustomDropdown
                            disableTint={true}
                            value={f.field_type}
                            onChange={(vals: string[]) => {
                              if (!vals[0]) return;
                              const nextType = vals[0];
                              updateThisField({
                                field_type: nextType,
                                ...(nextType === "select" && (!f.options || f.options.length === 0)
                                  ? {
                                      options: [
                                        { value: "standard", label: "Standard" },
                                        { value: "boosted", label: "Boosted" },
                                      ],
                                    }
                                  : {}),
                              });
                            }}
                            options={[
                              { id: "text", label: t("kit_ftype_text", "Short Text") },
                              { id: "textarea", label: t("kit_ftype_textarea", "Paragraph Text") },
                              { id: "slider", label: t("kit_ftype_slider", "Number Slider") },
                              { id: "number", label: t("kit_ftype_number", "Exact Number") },
                              { id: "select", label: t("kit_ftype_select", "Dropdown Choices") },
                              { id: "boolean", label: t("kit_ftype_bool", "On / Off Toggle") },
                              { id: "color", label: t("kit_ftype_color", "Color Swatch Picker") },
                              {
                                id: "texture",
                                label: t("kit_ftype_texture", "Image -> Compiled GPU Texture"),
                              },
                              { id: "audio", label: t("kit_ftype_audio", "Audio Clip (WAV / OGG)") },
                              { id: "mesh_3d", label: t("kit_ftype_mesh", "3D Mesh (.glb / .obj)") },
                            ]}
                          />
                        </div>

                        <div className="flex flex-col gap-1">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("kit_field_section_lbl", "Section Group")}
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              value={f.section || ""}
                              onChange={(e) => updateThisField({ section: e.target.value })}
                              placeholder="1. Basic Info"
                              className="h-9 flex-1 min-w-0 glass-surface rounded-lg px-2.5 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                            {draftKit.fields.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftKit({
                                    ...draftKit,
                                    fields: draftKit.fields.filter((_, i) => i !== idx),
                                  })
                                }
                                className={`${VAULT_CHIP_CLASS} px-2 h-9 text-[10px] text-[var(--danger)] cursor-pointer flex items-center justify-center shrink-0`}
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_delete", "delete")}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Common Row: Default Value, Help Text & Required Rule */}
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 items-center">
                        <input
                          value={f.default_value || ""}
                          onChange={(e) => updateThisField({ default_value: e.target.value })}
                          placeholder={t("kit_field_default_ph", "Default value")}
                          className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                        />
                        <input
                          value={f.help_text || ""}
                          onChange={(e) => updateThisField({ help_text: e.target.value })}
                          placeholder={t(
                            "kit_field_help_ph",
                            "Plain-English explanation shown to beginners (e.g. what values work best in-game)"
                          )}
                          className="md:col-span-2 h-9 glass-surface rounded-lg px-2.5 text-xs text-[var(--subtext)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                        />
                        <button
                          type="button"
                          onClick={() => updateThisField({ required: !f.required })}
                          className="h-9 px-3 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="text-[11px] font-bold text-[var(--text)]">
                            {t("kit_rule_required_toggle", "Required Rule")}
                          </span>
                          <span
                            className={`text-[10px] font-black uppercase tracking-widest ${
                              f.required ? "text-[var(--success)]" : "text-[var(--subtext)]"
                            }`}
                          >
                            {f.required ? t("yes", "Yes") : t("optional", "Optional")}
                          </span>
                        </button>
                      </div>

                      {/* TYPE-SPECIFIC VALIDATION RULES: SLIDER / NUMBER */}
                      {(f.field_type === "slider" || f.field_type === "number") && (
                        <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] grid grid-cols-2 md:grid-cols-4 gap-2.5">
                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("kit_rule_min_val", "Min Allowed Value")}
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={f.min_value ?? ""}
                              onChange={(e) =>
                                updateThisField({
                                  min_value:
                                    e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                              placeholder="0"
                              className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("kit_rule_max_val", "Max Allowed Value")}
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={f.max_value ?? ""}
                              onChange={(e) =>
                                updateThisField({
                                  max_value:
                                    e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                              placeholder="100"
                              className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("kit_rule_step_val", "Increment Step")}
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={f.step ?? ""}
                              onChange={(e) =>
                                updateThisField({
                                  step: e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                              placeholder="0.1"
                              className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("kit_rule_unit_lbl", "Display Unit")}
                            </label>
                            <input
                              value={f.unit || ""}
                              onChange={(e) => updateThisField({ unit: e.target.value || null })}
                              placeholder="x, %, sec"
                              className="h-9 glass-surface rounded-lg px-2.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                          </div>
                        </div>
                      )}

                      {/* TYPE-SPECIFIC VALIDATION RULES: DROPDOWN CHOICES */}
                      {f.field_type === "select" && (
                        <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[9px] font-black uppercase tracking-widest text-[var(--accent)]">
                              {t("kit_rule_choices_title", "Allowed Dropdown Choices")}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateThisField({
                                  options: [
                                    ...(f.options || []),
                                    {
                                      value: `option_${(f.options?.length || 0) + 1}`,
                                      label: `Option ${(f.options?.length || 0) + 1}`,
                                    },
                                  ],
                                })
                              }
                              className={`${VAULT_CHIP_CLASS} px-2.5 py-1 text-[10px] font-bold text-[var(--accent)] cursor-pointer`}
                            >
                              {t("kit_rule_add_choice_btn", "+ Add Choice")}
                            </button>
                          </div>

                          <div className="flex flex-col gap-1.5">
                            {(f.options || []).map((opt, optIdx) => (
                              <div
                                key={optIdx}
                                className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center"
                              >
                                <input
                                  value={opt.value}
                                  onChange={(e) => {
                                    const nextOpts = [...(f.options || [])];
                                    nextOpts[optIdx] = { ...opt, value: e.target.value };
                                    updateThisField({ options: nextOpts });
                                  }}
                                  placeholder={t("kit_rule_opt_val_ph", "Engine value")}
                                  className="h-8 glass-surface rounded-lg px-2.5 text-xs font-mono text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                />
                                <input
                                  value={opt.label}
                                  onChange={(e) => {
                                    const nextOpts = [...(f.options || [])];
                                    nextOpts[optIdx] = { ...opt, label: e.target.value };
                                    updateThisField({ options: nextOpts });
                                  }}
                                  placeholder={t("kit_rule_opt_lbl_ph", "Human label")}
                                  className="h-8 glass-surface rounded-lg px-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateThisField({
                                      options: (f.options || []).filter((_, i) => i !== optIdx),
                                    })
                                  }
                                  className="w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
                                >
                                  <span className="material-symbols-outlined !text-[14px]">
                                    {t("icon_close", "close")}
                                  </span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* TYPE-SPECIFIC VALIDATION RULES: GPU TEXTURE */}
                      {f.field_type === "texture" && (
                        <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("schema_rails_gpu_fmt", "Preferred GPU Texture Format")}
                            </label>
                            <CustomDropdown
                              disableTint={true}
                              value={f.texture_format || "DDS_BC3"}
                              onChange={(v: string[]) =>
                                v[0] && updateThisField({ texture_format: v[0] })
                              }
                              options={[
                                { id: "DDS_BC3", label: t("gpu_fmt_bc3", "DDS BC3 / DXT5 (RGBA Alpha)") },
                                { id: "DDS_BC1", label: t("gpu_fmt_bc1", "DDS BC1 / DXT1 (Opaque RGB)") },
                                { id: "DDS_BC5", label: t("gpu_fmt_bc5", "DDS BC5 / ATI2 (Normal Map)") },
                                { id: "DDS_RGBA8", label: t("gpu_fmt_rgba8", "DDS Uncompressed RGBA8") },
                                { id: "KTX2_RGBA8", label: t("gpu_fmt_ktx2", "KTX2 GPU Container") },
                                { id: "PNG_RGBA8", label: t("gpu_fmt_png", "Lossless PNG RGBA8") },
                              ]}
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("kit_rule_tex_width", "Target Width (px)")}
                            </label>
                            <input
                              type="number"
                              value={f.texture_width ?? ""}
                              onChange={(e) =>
                                updateThisField({
                                  texture_width:
                                    e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                              placeholder="1024"
                              className="h-10 glass-surface rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("kit_rule_tex_height", "Target Height (px)")}
                            </label>
                            <input
                              type="number"
                              value={f.texture_height ?? ""}
                              onChange={(e) =>
                                updateThisField({
                                  texture_height:
                                    e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                              placeholder="1024"
                              className="h-10 glass-surface rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              updateThisField({
                                generate_mipmaps: f.generate_mipmaps === false,
                              })
                            }
                            className="h-10 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-xs font-bold text-[var(--text)]">
                              {t("kit_rule_mipmaps_short", "Auto-Mipmaps")}
                            </span>
                            <span
                              className={`text-[10px] font-black uppercase tracking-widest ${
                                f.generate_mipmaps !== false
                                  ? "text-[var(--success)]"
                                  : "text-[var(--subtext)]"
                              }`}
                            >
                              {f.generate_mipmaps !== false
                                ? t("enabled", "Enabled")
                                : t("disabled", "Disabled")}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                <div>
                  <ActionButton
                    variant="glass"
                    icon={t("icon_add", "add")}
                    onClick={() =>
                      setDraftKit({
                        ...draftKit,
                        fields: [
                          ...draftKit.fields,
                          {
                            id: `field_${draftKit.fields.length + 1}`,
                            label: "New Parameter",
                            field_type: "text",
                            section: "1. Basic Info",
                            help_text: "Explain how this affects the in-game asset.",
                            default_value: "",
                          },
                        ],
                      })
                    }
                  >
                    {t("kit_add_field_btn", "Add Visual Form Field")}
                  </ActionButton>
                </div>
              </div>
            </UniversalGroup>

            {/* 3. GENERATED STARTER FILES & HASH PLACEHOLDERS */}
            <UniversalGroup
              title={`${t(
                "kit_author_outputs_v3_group",
                "3. Generated Starter Files & Hash Placeholders"
              )} (${draftKit.outputs.length})`}
              icon={t("icon_code_blocks", "code_blocks")}
            >
              <div className="flex flex-col gap-3.5">
                <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[11px] font-mono text-[var(--subtext)]">
                  {t(
                    "kit_tokens_cheatsheet",
                    "Available placeholders: {{project_name}}, {{project_slug_lower}}, {{creator_namespace}}, plus for any field: {{field_id}}, {{field_id.lower}}, {{field_id.fnv64_hi_hex}}, {{field_id.fnv64_hi_dec}}, {{field_id.fnv32_hex}}"
                  )}
                </div>

                {draftKit.outputs.map((outRule: SchemaCreationKitOutputRule, idx: number) => (
                  <div
                    key={`${outRule.id}_${idx}`}
                    className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      <CustomDropdown
                        disableTint={true}
                        value={outRule.output_kind}
                        onChange={(vals: string[]) => {
                          if (!vals[0]) return;
                          const next = [...draftKit.outputs];
                          next[idx] = { ...outRule, output_kind: vals[0] };
                          setDraftKit({ ...draftKit, outputs: next });
                        }}
                        options={[
                          {
                            id: "template_text",
                            label: t("kit_okind_text", "Generated XML / JSON / Script File"),
                          },
                          {
                            id: "compiled_texture",
                            label: t("kit_okind_tex", "Compiled GPU Texture (DDS / KTX2 / PNG)"),
                          },
                          {
                            id: "copied_asset",
                            label: t("kit_okind_asset", "Copied 3D Mesh / Audio / Asset File"),
                          },
                        ]}
                      />

                      <input
                        value={outRule.relative_path}
                        onChange={(e) => {
                          const next = [...draftKit.outputs];
                          next[idx] = { ...outRule, relative_path: e.target.value };
                          setDraftKit({ ...draftKit, outputs: next });
                        }}
                        placeholder="data/{{project_slug_lower}}.xml"
                        className="h-10 glass-surface rounded-xl px-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />

                      <input
                        value={outRule.container_entry_key_template || ""}
                        onChange={(e) => {
                          const next = [...draftKit.outputs];
                          next[idx] = {
                            ...outRule,
                            container_entry_key_template: e.target.value || null,
                          };
                          setDraftKit({ ...draftKit, outputs: next });
                        }}
                        placeholder={t(
                          "kit_entry_key_ph",
                          "Optional container key (e.g. 03b33ddf00000000{{item_title.fnv64_hi_raw}})"
                        )}
                        className="h-10 glass-surface rounded-xl px-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    </div>

                    {outRule.output_kind === "compiled_texture" ||
                    outRule.output_kind === "copied_asset" ? (
                      <input
                        value={outRule.source_field_id || ""}
                        onChange={(e) => {
                          const next = [...draftKit.outputs];
                          next[idx] = { ...outRule, source_field_id: e.target.value };
                          setDraftKit({ ...draftKit, outputs: next });
                        }}
                        placeholder={t(
                          "kit_tex_source_field_ph",
                          "Field ID of the Image Texture input (e.g. albedo_texture)"
                        )}
                        className="h-9 glass-surface rounded-lg px-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    ) : (
                      <textarea
                        rows={6}
                        value={outRule.content_template || ""}
                        onChange={(e) => {
                          const next = [...draftKit.outputs];
                          next[idx] = { ...outRule, content_template: e.target.value };
                          setDraftKit({ ...draftKit, outputs: next });
                        }}
                        className="glass-surface rounded-xl p-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] custom-scrollbar"
                      />
                    )}
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_add", "add")}
                    onClick={() =>
                      setDraftKit({
                        ...draftKit,
                        outputs: [
                          ...draftKit.outputs,
                          {
                            id: `out_${draftKit.outputs.length + 1}`,
                            label: "Additional Output",
                            output_kind: "template_text",
                            relative_path: `data/extra_${draftKit.outputs.length + 1}.json`,
                            content_template: "{\n}\n",
                          },
                        ],
                      })
                    }
                  >
                    {t("kit_add_output_btn", "Add Output File")}
                  </ActionButton>

                  <div className="flex flex-wrap items-center gap-2 ml-auto">
                    <ActionButton
                      variant="glass"
                      icon={t("icon_play_arrow", "play_arrow")}
                      onClick={() => {
                        setKits((prev) => [
                          draftKit,
                          ...prev.filter((k) => k.id !== draftKit.id),
                        ]);
                        setSelectedKitId(draftKit.id);
                        setMode("guided");
                      }}
                    >
                      {t("kit_test_in_builder_btn", "Test in Visual Builder")}
                    </ActionButton>

                    <ActionButton
                      variant="glass"
                      icon={t("icon_save", "save")}
                      disabled={isSavingKit}
                      onClick={() => void handleSaveKitToVault()}
                    >
                      {t("kit_save_local_btn", "Save to Local Vault")}
                    </ActionButton>

                    <ActionButton
                      variant="primary"
                      icon={t("icon_cloud_upload", "cloud_upload")}
                      disabled={isSavingKit}
                      onClick={() => void handlePublishKitToSpoke()}
                    >
                      {t("kit_publish_spoke_btn", "Share Kit on {Nexus}")}
                    </ActionButton>
                  </div>
                </div>
              </div>
            </UniversalGroup>
          </div>
        )}

        {/* ===================================================================== */}
        {/* MODE 3: RAW ENGINE TOOLS & VANILLA CLONER (CLEAN 2-COL CARD DECK)     */}
        {/* ===================================================================== */}
        {mode === "raw_tools" && (
          <UniversalGroup
            title={t(
              "raw_tools_group_title",
              "Direct Engine Studios (For Cloning Base Game Assets & Low-Level Editing)"
            )}
            icon={t("icon_handyman", "handyman")}
          >
            {!isDesktop() ? (
              <EmptyState
                icon={t("icon_desktop_windows", "desktop_windows")}
                title={t(
                  "raw_tools_desktop_note",
                  "Direct local file & archive studios run inside the Sanctuary OS Desktop client"
                )}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {[
                  {
                    id: "cloner",
                    icon: t("icon_folder_zip", "folder_zip"),
                    title: t("varchive_title", "Game Asset Browser & Cloner"),
                    desc: t(
                      "raw_tool_cloner_desc",
                      "Browse read-only game archives with real asset names and live DDS previews, and copy any item + its linked files into your Sandbox."
                    ),
                    btn: t("coach_primary_browse_assets", "Browse Game Assets"),
                    onClick: () => onOpenArchiveCloner(projectName || undefined),
                  },
                  {
                    id: "table",
                    icon: t("icon_table_chart", "table_chart"),
                    title: t("coach_tool_value_table", "Value & Table Editor"),
                    desc: t(
                      "raw_tool_table_desc",
                      "Edit XML tuning parameters, JSON data, CSV/TSV sheets, INI configs, or binary struct tables in a lossless spreadsheet."
                    ),
                    btn: t("coach_primary_open_table", "Open Value Editor"),
                    onClick: () => onOpenTableStudio(undefined),
                  },
                  {
                    id: "tex_audio",
                    icon: t("icon_palette", "palette"),
                    title: t("tex_audio_studio_title", "Texture, PBR Channel Packer & Audio Loop Studio"),
                    desc: t(
                      "raw_tool_tex_desc",
                      "Convert PNG/WebP <-> DDS (BC1–BC5/RGBA8) & KTX2 with auto-mipmaps, pack 4-channel PBR masks, and set seamless WAV/OGG audio loops."
                    ),
                    btn: t("coach_primary_open_textures", "Open Texture Studio"),
                    onClick: () => onOpenTextureAudioStudio(undefined),
                  },
                  {
                    id: "mesh_3d",
                    icon: t("icon_view_in_ar", "view_in_ar"),
                    title: t("coach_tool_3d_swatches", "3D Mesh & Swatches"),
                    desc: t(
                      "raw_tool_3d_desc",
                      "Preview 3D meshes, compose multi-color swatches, snap EXIF-free WebP catalog thumbnails, and round-trip .glb files with Blender."
                    ),
                    btn: t("coach_chunk_3d_view_btn", "Open 3D Studio"),
                    onClick: () => onOpenMesh3dStudio(undefined),
                  },
                  {
                    id: "installer",
                    icon: t("icon_dynamic_form", "dynamic_form"),
                    title: t("modinst_studio_title", "Visual Modular Installer Composer"),
                    desc: t(
                      "raw_tool_inst_desc",
                      "Create multi-choice preset, resolution, and patch installers visually with zero raw XML."
                    ),
                    btn: t("coach_tool_installer", "Option Installer Builder"),
                    onClick: onOpenModularInstaller,
                  },
                  {
                    id: "hasher",
                    icon: t("icon_tag", "tag"),
                    title: t("creator_gallery_tab_hasher", "Resource ID Hash Suite"),
                    desc: t(
                      "raw_tool_hasher_desc",
                      "Compute deterministic FNV-32, FNV-64 (High-Bit), Jenkins JOAAT, and CRC-32 resource IDs."
                    ),
                    btn: t("coach_primary_open_hasher", "Open ID Hasher"),
                    onClick: onOpenHasherGallery,
                  },
                ].map((tool) => (
                  <div
                    key={tool.id}
                    className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col justify-between gap-3"
                  >
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined !text-[20px] text-[var(--accent)]">
                          {tool.icon}
                        </span>
                        <span className="text-xs font-black text-[var(--text)]">
                          {tool.title}
                        </span>
                      </div>
                      <p className="text-[11px] font-semibold text-[var(--subtext)] leading-relaxed">
                        {tool.desc}
                      </p>
                    </div>
                    <div className="flex justify-end">
                      <ActionButton
                        variant="glass"
                        icon={tool.icon}
                        onClick={tool.onClick}
                      >
                        {tool.btn}
                      </ActionButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
