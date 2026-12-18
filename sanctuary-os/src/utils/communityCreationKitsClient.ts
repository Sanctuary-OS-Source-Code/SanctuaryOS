import { invoke } from "@tauri-apps/api/core";
import { supabase } from "../supabase";
import { isDesktop } from "./envUtils";

export interface CreationKitSelectOption {
  value: string;
  label: string;
}

export interface SchemaCreationKitRails {
  require_creator_namespace?: boolean;
  max_subfolder_depth?: number | null;
  target_container_mode?: "loose_files" | "zip_container" | "binary_chunk_index" | string;
  target_extension?: string | null;
  exclusive_slot_hint?: string | null;
}

export interface SchemaCreationKitField {
  id: string;
  label: string;
  field_type:
    | "text"
    | "textarea"
    | "number"
    | "slider"
    | "boolean"
    | "select"
    | "color"
    | "texture"
    | "audio"
    | "mesh_3d"
    | string;
  section?: string | null;
  help_text?: string | null;
  placeholder?: string | null;
  default_value?: string | null;
  required?: boolean;
  min_value?: number | null;
  max_value?: number | null;
  step?: number | null;
  unit?: string | null;
  options?: CreationKitSelectOption[];
  texture_format?: string | null;
  texture_width?: number | null;
  texture_height?: number | null;
  generate_mipmaps?: boolean;
}

export interface SchemaCreationKitOutputRule {
  id: string;
  label?: string | null;
  output_kind: "template_text" | "compiled_texture" | "copied_asset" | string;
  relative_path: string;
  container_entry_key_template?: string | null;
  source_field_id?: string | null;
  content_template?: string | null;
}

export interface SchemaAssetCreationKit {
  id: string;
  title: string;
  subtitle?: string | null;
  description: string;
  author?: string | null;
  version?: string | null;
  category?: string | null;
  icon?: string | null;
  difficulty?: "beginner" | "intermediate" | "advanced" | string;
  is_official_rail?: boolean;
  community_guide_notes?: string[];
  rails?: SchemaCreationKitRails | null;
  fields: SchemaCreationKitField[];
  outputs: SchemaCreationKitOutputRule[];
  // Cloud metadata when loaded from Spoke nexus_assets
  cloud_asset_id?: string | null;
  downloads?: number;
}

export interface KitMediaFieldAttachment {
  file_path?: string | null;
  raw_rgba_base64?: string | null;
  width?: number | null;
  height?: number | null;
  file_name?: string | null;
  preview_data_url?: string | null;
}

export interface KitValidationIssue {
  field_id?: string | null;
  severity: "error" | "warning" | string;
  message: string;
  fix_hint?: string | null;
}

export interface KitPreviewGeneratedFile {
  relative_path: string;
  output_kind: string;
  container_entry_key?: string | null;
  rendered_preview?: string | null;
}

export interface KitPreviewReport {
  ok: boolean;
  issues: KitValidationIssue[];
  generated_files: KitPreviewGeneratedFile[];
  target_container_mode: string;
  target_output_filename?: string | null;
}

export interface KitCompileResult {
  project_folder: string;
  project_dir: string;
  generated_files: string[];
  compiled_output_path?: string | null;
}

export interface SavedSandboxKitProjectState {
  schema_version: number;
  project_folder: string;
  project_name: string;
  creator_namespace: string;
  kit: SchemaAssetCreationKit;
  field_values: Record<string, string>;
  generated_files: string[];
  compiled_output_path?: string | null;
  updated_at: string;
}

function buildFallbackWebKits(activeGameSchema?: any): SchemaAssetCreationKit[] {
  if (Array.isArray(activeGameSchema?.creation_kits) && activeGameSchema.creation_kits.length > 0) {
    return activeGameSchema.creation_kits;
  }
  const primaryExt =
    activeGameSchema?.extensions?.supported?.find(
      (e: string) => !["zip", "7z", "rar"].includes(e.replace(/^\./, "").toLowerCase())
    ) || ".json";

  return [
    {
      id: "guided_gameplay_feature_kit",
      title: "Custom Gameplay Rule or Feature",
      subtitle: "Beginner-friendly visual rule & stat builder",
      description:
        "Fill out plain-English settings, multipliers, and toggles — Sanctuary OS generates collision-free IDs and compiles your playable feature automatically.",
      author: "Sanctuary Community Rails",
      version: "1.0.0",
      category: "Gameplay",
      icon: "tune",
      difficulty: "beginner",
      is_official_rail: true,
      community_guide_notes: [
        "Every custom feature needs a unique internal ID so it never overwrites base-game items or other creators' work — Sanctuary OS hashes your Creator Handle + Feature Name automatically.",
        "Keep multipliers between 0.1x and 5.0x first when testing balance inside Homestead Lab.",
      ],
      rails: {
        require_creator_namespace: true,
        max_subfolder_depth: 4,
        target_container_mode: "loose_files",
        target_extension: primaryExt,
      },
      fields: [
        {
          id: "display_title",
          label: "In-Game Feature Title",
          field_type: "text",
          section: "1. Identity & In-Game Text",
          help_text: "The human-readable title players see in menus or tooltips.",
          default_value: "Custom Gameplay Boost",
          required: true,
        },
        {
          id: "effect_multiplier",
          label: "Effect Strength Multiplier",
          field_type: "slider",
          section: "2. Gameplay Balance",
          help_text: "1.00 = Vanilla speed/strength. 1.50 = 50% stronger.",
          default_value: "1.25",
          min_value: 0.1,
          max_value: 5.0,
          step: 0.05,
          unit: "x",
        },
        {
          id: "enable_notifications",
          label: "Show In-Game Notification When Triggered",
          field_type: "boolean",
          section: "2. Gameplay Balance",
          default_value: "true",
        },
      ],
      outputs: [
        {
          id: "feature_config_json",
          label: "Feature Data Configuration",
          output_kind: "template_text",
          relative_path: "data/{{project_slug_lower}}.json",
          content_template:
            '{\n  "id": "{{creator_namespace}}:{{display_title.lower}}",\n  "title": "{{display_title}}",\n  "multiplier": {{effect_multiplier}},\n  "show_notifications": {{enable_notifications}}\n}\n',
        },
      ],
    },
  ];
}

export async function fetchAllAvailableCreationKits(params: {
  vaultPath?: string;
  activeGameSchema?: any;
}): Promise<SchemaAssetCreationKit[]> {
  const byId = new Map<string, SchemaAssetCreationKit>();

  // 1. Load Schema Official Rails & Local Vault Kits (`Templates/CreationKits/*.sanctuary.kit.json`)
  if (isDesktop()) {
    try {
      const localAndSchema = await invoke<SchemaAssetCreationKit[]>(
        "list_local_and_schema_creation_kits",
        {
          vaultPath: params.vaultPath || null,
        }
      );
      for (const k of localAndSchema) {
        if (k?.id) byId.set(k.id, k);
      }
    } catch {
      for (const k of buildFallbackWebKits(params.activeGameSchema)) {
        byId.set(k.id, k);
      }
    }
  } else {
    for (const k of buildFallbackWebKits(params.activeGameSchema)) {
      byId.set(k.id, k);
    }
  }

  // 2. Merge Spoke Community Kits (`nexus_assets` where `asset_type = 'creation_kit'`)
  const localOnly =
    typeof localStorage !== "undefined" &&
    localStorage.getItem("sanctuary_local_only") === "true";
  if (typeof navigator !== "undefined" && navigator.onLine && !localOnly) {
    try {
      const { data } = await supabase
        .from("nexus_assets")
        .select("id, name, author, description, json_data, is_community_default, downloads, version")
        .eq("asset_type", "creation_kit")
        .eq("is_public", true)
        .order("is_community_default", { ascending: false })
        .order("downloads", { ascending: false })
        .limit(80);

      if (Array.isArray(data)) {
        for (const row of data) {
          try {
            const parsed: SchemaAssetCreationKit =
              typeof row.json_data === "string"
                ? JSON.parse(row.json_data)
                : (row.json_data as SchemaAssetCreationKit);
            if (!parsed || !parsed.id || !Array.isArray(parsed.fields)) continue;
            byId.set(parsed.id, {
              ...parsed,
              title: parsed.title || row.name,
              author: parsed.author || row.author,
              description: parsed.description || row.description || "",
              version: parsed.version || row.version || "1.0.0",
              is_official_rail: Boolean(row.is_community_default || parsed.is_official_rail),
              cloud_asset_id: row.id,
              downloads: Number(row.downloads || 0),
            });
          } catch {
            // Skip malformed community kit row
          }
        }
      }
    } catch {
      // Offline or unlinked workspace: keep local + schema kits seamlessly
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const aOfficial = a.is_official_rail ? 0 : 1;
    const bOfficial = b.is_official_rail ? 0 : 1;
    if (aOfficial !== bOfficial) return aOfficial - bOfficial;
    return (a.title || "").localeCompare(b.title || "");
  });
}

export async function saveCreationKitLocally(
  vaultPath: string,
  kit: SchemaAssetCreationKit
): Promise<string> {
  return invoke<string>("save_local_creation_kit", {
    vaultPath,
    kit,
  });
}

export async function publishCreationKitToSpokeNexus(params: {
  kit: SchemaAssetCreationKit;
  authorName: string;
  authorProfileId?: string | null;
}): Promise<string> {
  const cleanKit: SchemaAssetCreationKit = {
    ...params.kit,
    author: params.authorName || params.kit.author || "Creator",
    version: params.kit.version || "1.0.0",
    is_official_rail: false,
  };

  const basePayload: Record<string, any> = {
    asset_type: "creation_kit",
    name: cleanKit.title,
    author: cleanKit.author,
    description: cleanKit.description,
    json_data: cleanKit,
    version: cleanKit.version || "1.0.0",
    is_public: true,
    ...(params.authorProfileId ? { author_id: params.authorProfileId } : {}),
  };

  if (params.kit.cloud_asset_id) {
    const { error } = await supabase
      .from("nexus_assets")
      .update(basePayload)
      .eq("id", params.kit.cloud_asset_id);
    if (error) throw error;
    return params.kit.cloud_asset_id;
  }

  const { data, error } = await supabase
    .from("nexus_assets")
    .insert({
      ...basePayload,
      is_community_default: false,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data?.id || cleanKit.id;
}

export async function previewCreationKitOutputs(params: {
  projectName: string;
  creatorNamespace: string;
  kit: SchemaAssetCreationKit;
  fieldValues: Record<string, string>;
  mediaAttachments?: Record<string, KitMediaFieldAttachment>;
}): Promise<KitPreviewReport> {
  if (!isDesktop()) {
    const generated = (params.kit.outputs || []).map((o) => ({
      relative_path: o.relative_path.replace(
        /\{\{project_slug_lower\}\}/g,
        (params.projectName || "custom_creation").toLowerCase().replace(/[^a-z0-9]+/g, "_")
      ),
      output_kind: o.output_kind,
      container_entry_key: o.container_entry_key_template || null,
      rendered_preview: o.content_template || null,
    }));
    return {
      ok: Boolean(params.projectName.trim()),
      issues: params.projectName.trim()
        ? []
        : [{ severity: "error", message: "Enter a name for your creation." }],
      generated_files: generated,
      target_container_mode: params.kit.rails?.target_container_mode || "loose_files",
      target_output_filename: null,
    };
  }

  const strippedMedia: Record<string, Omit<KitMediaFieldAttachment, "preview_data_url">> = {};
  for (const [k, v] of Object.entries(params.mediaAttachments || {})) {
    strippedMedia[k] = {
      file_path: v.file_path || null,
      raw_rgba_base64: v.raw_rgba_base64 || null,
      width: v.width || null,
      height: v.height || null,
      file_name: v.file_name || null,
    };
  }

  return invoke<KitPreviewReport>("preview_creation_kit_outputs", {
    projectName: params.projectName,
    creatorNamespace: params.creatorNamespace,
    kit: params.kit,
    fieldValues: params.fieldValues,
    mediaAttachments: strippedMedia,
  });
}

export async function compileCreationKitToSandbox(params: {
  vaultPath: string;
  projectName: string;
  creatorNamespace: string;
  kit: SchemaAssetCreationKit;
  fieldValues: Record<string, string>;
  mediaAttachments?: Record<string, KitMediaFieldAttachment>;
}): Promise<KitCompileResult> {
  const strippedMedia: Record<string, Omit<KitMediaFieldAttachment, "preview_data_url">> = {};
  for (const [k, v] of Object.entries(params.mediaAttachments || {})) {
    strippedMedia[k] = {
      file_path: v.file_path || null,
      raw_rgba_base64: v.raw_rgba_base64 || null,
      width: v.width || null,
      height: v.height || null,
      file_name: v.file_name || null,
    };
  }

  return invoke<KitCompileResult>("compile_creation_kit_to_sandbox", {
    vaultPath: params.vaultPath,
    projectName: params.projectName,
    creatorNamespace: params.creatorNamespace,
    kit: params.kit,
    fieldValues: params.fieldValues,
    mediaAttachments: strippedMedia,
  });
}

export async function loadSandboxKitProjectState(
  vaultPath: string,
  sandboxModName: string
): Promise<SavedSandboxKitProjectState | null> {
  if (!isDesktop() || !vaultPath || !sandboxModName) return null;
  try {
    return await invoke<SavedSandboxKitProjectState | null>(
      "load_sandbox_kit_project_state",
      {
        vaultPath,
        sandboxModName,
      }
    );
  } catch {
    return null;
  }
}
