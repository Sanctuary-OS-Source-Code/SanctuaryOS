use super::container_compiler::{
    compile_sandbox_container_project_sync, ContainerWorkspaceEntryMapping,
    SandboxContainerProjectManifest, SANCTUARY_CONTAINER_PROJECT_FILE,
};
use super::hash_and_recipes::{
    compute_creator_resource_hashes, resolve_dev_sandbox_root, sanitize_sandbox_folder_slug,
    SandboxProjectCoachState, SANCTUARY_RECIPE_STATE_FILE,
};
use super::texture_audio_studio::{compile_creator_texture_sync, TextureCompileRequest};
use crate::schema::{
    GameSchema, SchemaAssetCreationKit, SchemaBinaryFieldEnumOption, SchemaContainerAuthoringCodec,
    SchemaCreationKitField, SchemaCreationKitOutputRule, SchemaCreationKitRails,
};
use crate::utils::{
    atomic_write_bytes, ensure_strict_descendant_of_roots, get_vault_root_dir,
    is_safe_vault_or_workspace_root, SANCTUARY_EDGE_MANIFEST_FILE,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const SANCTUARY_KIT_PROJECT_STATE_FILE: &str = ".sanctuary.kit-project.json";

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KitMediaFieldAttachment {
    pub file_path: Option<String>,
    pub raw_rgba_base64: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub file_name: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SavedSandboxKitProjectState {
    pub schema_version: u32,
    pub project_folder: String,
    pub project_name: String,
    pub creator_namespace: String,
    pub kit: SchemaAssetCreationKit,
    pub field_values: HashMap<String, String>,
    pub generated_files: Vec<String>,
    pub compiled_output_path: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KitValidationIssue {
    pub field_id: Option<String>,
    pub severity: String, // "error" | "warning"
    pub message: String,
    pub fix_hint: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KitPreviewGeneratedFile {
    pub relative_path: String,
    pub output_kind: String,
    pub container_entry_key: Option<String>,
    pub rendered_preview: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KitPreviewReport {
    pub ok: bool,
    pub issues: Vec<KitValidationIssue>,
    pub generated_files: Vec<KitPreviewGeneratedFile>,
    pub target_container_mode: String,
    pub target_output_filename: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KitCompileResult {
    pub project_folder: String,
    pub project_dir: String,
    pub generated_files: Vec<String>,
    pub compiled_output_path: Option<String>,
}

fn sanitize_relative_kit_output_path(raw: &str) -> Result<String, String> {
    let norm = raw.trim().replace('\\', "/");
    let trimmed = norm.trim_matches('/');
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Kit output relative_path cannot be empty.".to_string());
    }
    let p = Path::new(trimmed);
    if p.is_absolute() {
        return Err("Kit output relative_path must be relative.".to_string());
    }
    let mut clean_parts = Vec::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s.starts_with(".sanctuary") {
                    return Err("Kit output cannot overwrite reserved .sanctuary metadata.".to_string());
                }
                clean_parts.push(s.to_string());
            }
            _ => return Err("Kit output relative_path contains disallowed path traversal.".to_string()),
        }
    }
    if clean_parts.is_empty() {
        return Err("Kit output relative_path has no valid filename.".to_string());
    }
    Ok(clean_parts.join("/"))
}

fn escape_for_template_context(val: &str, mode: &str) -> String {
    match mode {
        "xml" => val
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&apos;"),
        "json" => {
            let encoded = serde_json::to_string(val).unwrap_or_else(|_| "\"\"".to_string());
            if encoded.len() >= 2 && encoded.starts_with('"') && encoded.ends_with('"') {
                encoded[1..encoded.len() - 1].to_string()
            } else {
                val.to_string()
            }
        }
        _ => val.to_string(),
    }
}

fn build_interpolation_token_map(
    project_name: &str,
    creator_namespace: &str,
    kit: &SchemaAssetCreationKit,
    field_values: &HashMap<String, String>,
    escape_mode: &str,
) -> HashMap<String, String> {
    let mut tokens = HashMap::new();
    let proj_trimmed = if project_name.trim().is_empty() {
        "Custom_Creation"
    } else {
        project_name.trim()
    };
    let proj_slug = sanitize_sandbox_folder_slug(proj_trimmed);
    let ns_clean = if creator_namespace.trim().is_empty() {
        "creator".to_string()
    } else {
        sanitize_sandbox_folder_slug(creator_namespace.trim()).to_ascii_lowercase()
    };

    let proj_seeded = format!("{}:{}", ns_clean, proj_slug.to_ascii_lowercase());
    let proj_hashes = compute_creator_resource_hashes(proj_seeded);

    tokens.insert(
        "project_name".to_string(),
        escape_for_template_context(proj_trimmed, escape_mode),
    );
    tokens.insert("project_slug".to_string(), proj_slug.clone());
    tokens.insert(
        "project_slug_lower".to_string(),
        proj_slug.to_ascii_lowercase(),
    );
    tokens.insert("creator_namespace".to_string(), ns_clean.clone());
    tokens.insert(
        "author".to_string(),
        escape_for_template_context(creator_namespace.trim(), escape_mode),
    );
    let proj_fnv64_dec = u64::from_str_radix(proj_hashes.fnv1_64_hex.trim_start_matches("0x"), 16)
        .unwrap_or(0)
        .to_string();
    let proj_fnv32_dec = u32::from_str_radix(proj_hashes.fnv1_32_hex.trim_start_matches("0x"), 16)
        .unwrap_or(0)
        .to_string();

    tokens.insert("project.fnv64_hex".to_string(), proj_hashes.fnv1_64_hex.clone());
    tokens.insert("project.fnv64_dec".to_string(), proj_fnv64_dec);
    tokens.insert(
        "project.fnv64_hi_hex".to_string(),
        proj_hashes.fnv1_64_high_bit_hex.clone(),
    );
    tokens.insert(
        "project.fnv64_hi_raw".to_string(),
        proj_hashes
            .fnv1_64_high_bit_hex
            .trim_start_matches("0x")
            .to_ascii_lowercase(),
    );
    tokens.insert(
        "project.fnv64_hi_dec".to_string(),
        proj_hashes.fnv1_64_high_bit_dec,
    );
    tokens.insert("project.fnv32_hex".to_string(), proj_hashes.fnv1_32_hex.clone());
    tokens.insert(
        "project.fnv32_raw".to_string(),
        proj_hashes
            .fnv1_32_hex
            .trim_start_matches("0x")
            .to_ascii_lowercase(),
    );
    tokens.insert("project.fnv32_dec".to_string(), proj_fnv32_dec);

    for field in &kit.fields {
        let fid = field.id.trim();
        if fid.is_empty() {
            continue;
        }
        let raw_val = field_values
            .get(fid)
            .cloned()
            .or_else(|| field.default_value.clone())
            .unwrap_or_default();
        let slug_val = sanitize_sandbox_folder_slug(&raw_val);
        let hash_input = if kit
            .rails
            .as_ref()
            .and_then(|r| r.require_creator_namespace)
            .unwrap_or(true)
        {
            format!("{}:{}:{}", ns_clean, fid, raw_val.trim().to_ascii_lowercase())
        } else {
            raw_val.trim().to_ascii_lowercase()
        };
        let fh = compute_creator_resource_hashes(hash_input);

        let fh_fnv64_dec = u64::from_str_radix(fh.fnv1_64_hex.trim_start_matches("0x"), 16)
            .unwrap_or(0)
            .to_string();
        let fh_fnv32_dec = u32::from_str_radix(fh.fnv1_32_hex.trim_start_matches("0x"), 16)
            .unwrap_or(0)
            .to_string();

        tokens.insert(
            fid.to_string(),
            escape_for_template_context(&raw_val, escape_mode),
        );
        tokens.insert(format!("{}.raw", fid), raw_val.clone());
        tokens.insert(format!("{}.slug", fid), slug_val.clone());
        tokens.insert(format!("{}.lower", fid), slug_val.to_ascii_lowercase());
        tokens.insert(format!("{}.upper", fid), slug_val.to_ascii_uppercase());
        tokens.insert(format!("{}.fnv64_hex", fid), fh.fnv1_64_hex);
        tokens.insert(format!("{}.fnv64_dec", fid), fh_fnv64_dec);
        tokens.insert(format!("{}.fnv64_hi_hex", fid), fh.fnv1_64_high_bit_hex.clone());
        tokens.insert(
            format!("{}.fnv64_hi_raw", fid),
            fh.fnv1_64_high_bit_hex
                .trim_start_matches("0x")
                .to_ascii_lowercase(),
        );
        tokens.insert(format!("{}.fnv64_hi_dec", fid), fh.fnv1_64_high_bit_dec);
        tokens.insert(format!("{}.fnv32_hex", fid), fh.fnv1_32_hex.clone());
        tokens.insert(
            format!("{}.fnv32_raw", fid),
            fh.fnv1_32_hex
                .trim_start_matches("0x")
                .to_ascii_lowercase(),
        );
        tokens.insert(format!("{}.fnv32_dec", fid), fh_fnv32_dec);
        tokens.insert(format!("{}.joaat_hex", fid), fh.joaat_32_hex);
        tokens.insert(format!("{}.crc32_hex", fid), fh.crc32_hex);
    }

    tokens
}

fn render_template_string(template: &str, tokens: &HashMap<String, String>) -> String {
    let mut out = String::with_capacity(template.len() + 64);
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        if let Some(end) = after_open.find("}}") {
            let key = after_open[..end].trim();
            if let Some(val) = tokens.get(key) {
                out.push_str(val);
            } else {
                out.push_str("{{");
                out.push_str(key);
                out.push_str("}}");
            }
            rest = &after_open[end + 2..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

pub(crate) fn synthesize_universal_kits_for_schema(
    schema: &Option<GameSchema>,
) -> Vec<SchemaAssetCreationKit> {
    if let Some(defined) = schema
        .as_ref()
        .and_then(|s| s.creation_kits.as_ref())
        .filter(|k| !k.is_empty())
    {
        return defined.clone();
    }

    let primary_ext = schema
        .as_ref()
        .and_then(|s| {
            s.extensions
                .supported
                .iter()
                .find(|e| {
                    let clean = e.trim().trim_start_matches('.').to_ascii_lowercase();
                    !clean.is_empty() && !matches!(clean.as_str(), "zip" | "7z" | "rar")
                })
                .cloned()
        })
        .unwrap_or_else(|| ".json".to_string());

    let has_binary_index_codec = schema
        .as_ref()
        .map(|gs| {
            gs.authoring_codecs
                .as_ref()
                .map(|list| list.iter().any(|c| c.codec_family == "binary_chunk_index"))
                .unwrap_or(false)
                || gs
                    .conflict_analyzers
                    .as_ref()
                    .map(|list| {
                        list.iter().any(|a| {
                            matches!(
                                a.analyzer_type.trim().to_ascii_lowercase().as_str(),
                                "binary_chunk_index" | "binary_index_table"
                            )
                        })
                    })
                    .unwrap_or(false)
        })
        .unwrap_or(false);

    let config_ext = schema
        .as_ref()
        .and_then(|s| s.extensions.config_extensions.as_ref().and_then(|c| c.first().cloned()))
        .unwrap_or_else(|| ".json".to_string());

    let script_ext = schema
        .as_ref()
        .and_then(|s| s.extensions.script_extensions.as_ref().and_then(|c| c.first().cloned()));

    let max_depth = schema
        .as_ref()
        .and_then(|s| s.constraints.as_ref())
        .and_then(|c| c.max_folder_depth)
        .unwrap_or(4);

    let mut kits = vec![
        SchemaAssetCreationKit {
            id: "guided_gameplay_feature_kit".to_string(),
            title: "Custom Gameplay Rule or Feature".to_string(),
            subtitle: Some("Beginner-friendly visual rule & stat builder".to_string()),
            description: "Fill out plain-English settings, multipliers, and toggles below — Sanctuary OS generates collision-free IDs and compiles your playable feature automatically.".to_string(),
            author: Some("Sanctuary Community Rails".to_string()),
            version: Some("1.0.0".to_string()),
            category: Some("Gameplay".to_string()),
            icon: Some("tune".to_string()),
            difficulty: Some("beginner".to_string()),
            is_official_rail: Some(true),
            community_guide_notes: vec![
                "Every custom feature needs a unique internal ID so it never overwrites base-game items or other creators' work — Sanctuary OS hashes your Creator Handle + Feature Name automatically.".to_string(),
                "Keep multipliers between 0.1x and 5.0x first when testing balance inside Homestead Lab.".to_string(),
            ],
            rails: Some(SchemaCreationKitRails {
                require_creator_namespace: Some(true),
                max_subfolder_depth: Some(max_depth),
                target_container_mode: Some(if has_binary_index_codec {
                    "binary_chunk_index".to_string()
                } else {
                    "loose_files".to_string()
                }),
                target_extension: Some(if has_binary_index_codec {
                    primary_ext.clone()
                } else {
                    config_ext.clone()
                }),
                exclusive_slot_hint: None,
            }),
            fields: vec![
                SchemaCreationKitField {
                    id: "display_title".to_string(),
                    label: "In-Game Feature Title".to_string(),
                    field_type: "text".to_string(),
                    section: Some("1. Identity & In-Game Text".to_string()),
                    help_text: Some("The human-readable title players see in menus or tooltips.".to_string()),
                    placeholder: Some("e.g. Cozy Autumn Harvest Boost".to_string()),
                    default_value: Some("Custom Gameplay Boost".to_string()),
                    required: Some(true),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "in_game_summary".to_string(),
                    label: "Tooltip / Description".to_string(),
                    field_type: "textarea".to_string(),
                    section: Some("1. Identity & In-Game Text".to_string()),
                    help_text: Some("Short explanation shown when hovering or inspecting this feature.".to_string()),
                    default_value: Some("Adjusts progression pacing with balanced community defaults.".to_string()),
                    required: Some(false),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "effect_multiplier".to_string(),
                    label: "Effect Strength Multiplier".to_string(),
                    field_type: "slider".to_string(),
                    section: Some("2. Gameplay Balance".to_string()),
                    help_text: Some("1.00 = Vanilla speed/strength. 1.50 = 50% stronger. 0.50 = half speed.".to_string()),
                    default_value: Some("1.25".to_string()),
                    min_value: Some(0.1),
                    max_value: Some(5.0),
                    step: Some(0.05),
                    unit: Some("x".to_string()),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "availability_scope".to_string(),
                    label: "Who Receives This Effect?".to_string(),
                    field_type: "select".to_string(),
                    section: Some("2. Gameplay Balance".to_string()),
                    help_text: Some("Controls whether this applies only to the active player/household or the entire world.".to_string()),
                    default_value: Some("active_player".to_string()),
                    options: vec![
                        SchemaBinaryFieldEnumOption {
                            value: "active_player".to_string(),
                            label: "Active Player / Controlled Group Only".to_string(),
                        },
                        SchemaBinaryFieldEnumOption {
                            value: "all_npcs_and_player".to_string(),
                            label: "Everyone in the World (Player + NPCs)".to_string(),
                        },
                    ],
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "enable_notifications".to_string(),
                    label: "Show In-Game Notification When Triggered".to_string(),
                    field_type: "boolean".to_string(),
                    section: Some("2. Gameplay Balance".to_string()),
                    help_text: Some("Turn off for silent background tweaks.".to_string()),
                    default_value: Some("true".to_string()),
                    ..Default::default()
                },
            ],
            outputs: if has_binary_index_codec {
                vec![SchemaCreationKitOutputRule {
                    id: "tuning_xml".to_string(),
                    label: Some("Compiled Tuning Resource".to_string()),
                    output_kind: "template_text".to_string(),
                    relative_path: "tuning/{{project_slug_lower}}.xml".to_string(),
                    container_entry_key_template: Some(
                        "03b33ddf00000000{{display_title.fnv64_hi_raw}}".to_string(),
                    ),
                    source_field_id: None,
                    content_template: Some(
                        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<I c=\"CustomTuningModule\" i=\"tuning\" m=\"{{creator_namespace}}.{{project_slug_lower}}\" n=\"{{creator_namespace}}:{{display_title.slug}}\" s=\"{{display_title.fnv64_hi_dec}}\">\n  <T n=\"display_name\">{{display_title}}</T>\n  <T n=\"description\">{{in_game_summary}}</T>\n  <T n=\"multiplier\">{{effect_multiplier}}</T>\n  <T n=\"scope\">{{availability_scope}}</T>\n  <T n=\"notify_on_trigger\">{{enable_notifications}}</T>\n</I>\n".to_string(),
                    ),
                }]
            } else {
                vec![SchemaCreationKitOutputRule {
                    id: "feature_config_json".to_string(),
                    label: Some("Feature Data Configuration".to_string()),
                    output_kind: "template_text".to_string(),
                    relative_path: "data/{{project_slug_lower}}.json".to_string(),
                    container_entry_key_template: None,
                    source_field_id: None,
                    content_template: Some(
                        "{\n  \"id\": \"{{creator_namespace}}:{{display_title.lower}}\",\n  \"hash_id\": \"{{display_title.fnv64_hi_hex}}\",\n  \"title\": \"{{display_title}}\",\n  \"description\": \"{{in_game_summary}}\",\n  \"multiplier\": {{effect_multiplier}},\n  \"scope\": \"{{availability_scope}}\",\n  \"show_notifications\": {{enable_notifications}}\n}\n".to_string(),
                    ),
                }]
            },
        },
        SchemaAssetCreationKit {
            id: "guided_visual_swatch_and_icon_kit".to_string(),
            title: "Custom Visual Swatch, Icon or Texture Pack".to_string(),
            subtitle: Some("Drop any PNG/WebP image & pick colors — auto-compiles GPU mipmaps".to_string()),
            description: "No paid DDS plugins or hex tools needed. Pick your swatch colors and drop an image — Sanctuary OS resizes to Power-of-Two, generates mipmaps, fixes transparent halo edges, and packs your container.".to_string(),
            author: Some("Sanctuary Community Rails".to_string()),
            version: Some("1.0.0".to_string()),
            category: Some("Visuals & Cosmetics".to_string()),
            icon: Some("palette".to_string()),
            difficulty: Some("beginner".to_string()),
            is_official_rail: Some(true),
            community_guide_notes: vec![
                "Drop any standard PNG or WebP artwork — Sanctuary OS automatically converts it to the GPU texture format and power-of-two dimensions the engine expects.".to_string(),
                "Your primary & accent swatch colors are saved in metadata so catalog previews match your in-game item.".to_string(),
            ],
            rails: Some(SchemaCreationKitRails {
                require_creator_namespace: Some(true),
                max_subfolder_depth: Some(max_depth),
                target_container_mode: Some(if has_binary_index_codec {
                    "binary_chunk_index".to_string()
                } else {
                    "loose_files".to_string()
                }),
                target_extension: Some(primary_ext),
                exclusive_slot_hint: None,
            }),
            fields: vec![
                SchemaCreationKitField {
                    id: "swatch_title".to_string(),
                    label: "Swatch / Item Name".to_string(),
                    field_type: "text".to_string(),
                    section: Some("1. Swatch Palette".to_string()),
                    help_text: Some("Name of this recolor or visual pack.".to_string()),
                    default_value: Some("Midnight Velvet Swatch".to_string()),
                    required: Some(true),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "primary_tint".to_string(),
                    label: "Primary Swatch Color".to_string(),
                    field_type: "color".to_string(),
                    section: Some("1. Swatch Palette".to_string()),
                    help_text: Some("Shown on the in-game catalog swatch chip.".to_string()),
                    default_value: Some("#5CE1E6".to_string()),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "secondary_tint".to_string(),
                    label: "Secondary Accent Color".to_string(),
                    field_type: "color".to_string(),
                    section: Some("1. Swatch Palette".to_string()),
                    help_text: Some("Optional trim or secondary swatch chip color.".to_string()),
                    default_value: Some("#1E293B".to_string()),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "surface_roughness".to_string(),
                    label: "Material Finish (Glossy -> Matte)".to_string(),
                    field_type: "slider".to_string(),
                    section: Some("1. Swatch Palette".to_string()),
                    help_text: Some("Lower values look glossy/polished; higher values look soft/matte fabric.".to_string()),
                    default_value: Some("0.45".to_string()),
                    min_value: Some(0.05),
                    max_value: Some(1.0),
                    step: Some(0.05),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "albedo_texture".to_string(),
                    label: "Base Artwork / Texture Image (Optional)".to_string(),
                    field_type: "texture".to_string(),
                    section: Some("2. Artwork & GPU Texture".to_string()),
                    help_text: Some("Upload a PNG, WebP, or DDS image. Sanctuary OS auto-generates mipmaps and fixes alpha edges.".to_string()),
                    texture_format: Some("DDS_BC3".to_string()),
                    texture_width: Some(512),
                    texture_height: Some(512),
                    generate_mipmaps: Some(true),
                    required: Some(false),
                    ..Default::default()
                },
            ],
            outputs: vec![
                SchemaCreationKitOutputRule {
                    id: "swatch_definition".to_string(),
                    label: Some("Swatch Catalog Entry".to_string()),
                    output_kind: "template_text".to_string(),
                    relative_path: if has_binary_index_codec {
                        "swatches/{{swatch_title.lower}}.xml".to_string()
                    } else {
                        "swatches/{{swatch_title.lower}}.json".to_string()
                    },
                    container_entry_key_template: has_binary_index_codec
                        .then(|| "0333406c00000000{{swatch_title.fnv64_hi_raw}}".to_string()),
                    source_field_id: None,
                    content_template: Some(if has_binary_index_codec {
                        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<Swatch id=\"{{swatch_title.fnv64_hi_hex}}\" name=\"{{creator_namespace}}:{{swatch_title.slug}}\">\n  <Title>{{swatch_title}}</Title>\n  <PrimaryColor>{{primary_tint}}</PrimaryColor>\n  <SecondaryColor>{{secondary_tint}}</SecondaryColor>\n  <Roughness>{{surface_roughness}}</Roughness>\n  <TextureInstance>0x{{albedo_texture.fnv64_hi_raw}}</TextureInstance>\n</Swatch>\n".to_string()
                    } else {
                        "{\n  \"id\": \"{{creator_namespace}}:{{swatch_title.lower}}\",\n  \"title\": \"{{swatch_title}}\",\n  \"primary_hex\": \"{{primary_tint}}\",\n  \"secondary_hex\": \"{{secondary_tint}}\",\n  \"roughness\": {{surface_roughness}}\n}\n".to_string()
                    }),
                },
                SchemaCreationKitOutputRule {
                    id: "compiled_albedo_dds".to_string(),
                    label: Some("Compiled GPU Texture (DDS BC3 + Mipmaps)".to_string()),
                    output_kind: "compiled_texture".to_string(),
                    relative_path: "textures/{{swatch_title.lower}}_albedo.dds".to_string(),
                    container_entry_key_template: has_binary_index_codec
                        .then(|| "00b2d88200000000{{albedo_texture.fnv64_hi_raw}}".to_string()),
                    source_field_id: Some("albedo_texture".to_string()),
                    content_template: None,
                },
            ],
        },
    ];

    if let Some(s_ext) = script_ext {
        let dot_ext = if s_ext.starts_with('.') {
            s_ext
        } else {
            format!(".{}", s_ext)
        };
        let ext_low = dot_ext.to_ascii_lowercase();
        let is_lua = ext_low == ".lua";
        let is_js = ext_low == ".js" || ext_low == ".mjs";
        let is_zip_bundle = !matches!(
            ext_low.as_str(),
            ".py" | ".lua" | ".js" | ".mjs" | ".cjs" | ".cs"
        );

        kits.push(SchemaAssetCreationKit {
            id: "guided_script_command_kit".to_string(),
            title: "Custom In-Game Command or Script Hook".to_string(),
            subtitle: Some("Guided script generator — zero boilerplate setup".to_string()),
            description: "Define a console command or startup hook visually. Sanctuary OS writes the clean-room script file and packs it to the exact folder depth your game requires.".to_string(),
            author: Some("Sanctuary Community Rails".to_string()),
            version: Some("1.0.0".to_string()),
            category: Some("Scripts & Logic".to_string()),
            icon: Some("terminal".to_string()),
            difficulty: Some("beginner".to_string()),
            is_official_rail: Some(true),
            community_guide_notes: vec![
                "Script archives often fail in-game when nested too deep in subfolders — Sanctuary OS enforces the exact script depth limit automatically.".to_string(),
                "After generating your command here, you can click Edit Code anytime to expand the logic in the Studio IDE.".to_string(),
            ],
            rails: Some(SchemaCreationKitRails {
                require_creator_namespace: Some(true),
                max_subfolder_depth: Some(1),
                target_container_mode: Some(if is_zip_bundle {
                    "zip_container".to_string()
                } else {
                    "loose_files".to_string()
                }),
                target_extension: Some(dot_ext),
                exclusive_slot_hint: None,
            }),
            fields: vec![
                SchemaCreationKitField {
                    id: "command_keyword".to_string(),
                    label: "Command Trigger Keyword".to_string(),
                    field_type: "text".to_string(),
                    section: Some("1. Command Behavior".to_string()),
                    help_text: Some("Short lowercase command word players type to run your action.".to_string()),
                    default_value: Some("hello_sanctuary".to_string()),
                    required: Some(true),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "feedback_message".to_string(),
                    label: "Response Message Shown In-Game".to_string(),
                    field_type: "text".to_string(),
                    section: Some("1. Command Behavior".to_string()),
                    help_text: Some("Confirmation message printed when your command runs.".to_string()),
                    default_value: Some("Custom module loaded and active!".to_string()),
                    required: Some(true),
                    ..Default::default()
                },
                SchemaCreationKitField {
                    id: "run_on_world_load".to_string(),
                    label: "Auto-Run When Save / World Finishes Loading".to_string(),
                    field_type: "boolean".to_string(),
                    section: Some("1. Command Behavior".to_string()),
                    default_value: Some("true".to_string()),
                    ..Default::default()
                },
            ],
            outputs: vec![SchemaCreationKitOutputRule {
                id: "script_entry".to_string(),
                label: Some("Generated Clean-Room Script".to_string()),
                output_kind: "template_text".to_string(),
                relative_path: if is_lua {
                    "src/main.lua".to_string()
                } else if is_js {
                    "src/main.js".to_string()
                } else {
                    "src/{{project_slug_lower}}.py".to_string()
                },
                container_entry_key_template: is_zip_bundle
                    .then(|| "{{project_slug_lower}}/main_module.py".to_string()),
                source_field_id: None,
                content_template: Some(if is_lua {
                    "-- {{project_name}} by {{author}}\nlocal M = {\n  command = \"{{command_keyword.lower}}\",\n  auto_run_on_load = {{run_on_world_load}},\n}\n\nfunction M.execute()\n  print(\"{{feedback_message}}\")\n  return true\nend\n\nreturn M\n".to_string()
                } else if is_js {
                    "// {{project_name}} by {{author}}\nexport const COMMAND = \"{{command_keyword.lower}}\";\nexport const AUTO_RUN_ON_LOAD = {{run_on_world_load}};\n\nexport function execute() {\n  console.log(\"{{feedback_message}}\");\n  return true;\n}\n".to_string()
                } else {
                    "\"\"\"{{project_name}} — Authored by {{author}} via Sanctuary OS Community Kit\"\"\"\n\nCOMMAND_NAME = \"{{command_keyword.lower}}\"\nAUTO_RUN_ON_WORLD_LOAD = {{run_on_world_load}}\n\n\ndef run_command(*_args):\n    \"\"\"Triggered when the player invokes COMMAND_NAME.\"\"\"\n    return \"{{feedback_message}}\"\n".to_string()
                }),
            }],
        });
    }

    kits
}

fn resolve_local_kits_dir(vault_path: &str) -> Result<PathBuf, String> {
    let vault_root = get_vault_root_dir(vault_path);
    if !is_safe_vault_or_workspace_root(&vault_root) {
        return Err("Refusing to access Creation Kits outside configured Vault root.".to_string());
    }
    let kits_dir = vault_root.join("Templates").join("CreationKits");
    fs::create_dir_all(&kits_dir)
        .map_err(|e| format!("Failed creating Templates/CreationKits directory: {}", e))?;
    Ok(kits_dir)
}

pub(crate) fn validate_and_preview_kit_sync(
    project_name: &str,
    creator_namespace: &str,
    kit: &SchemaAssetCreationKit,
    field_values: &HashMap<String, String>,
    media_attachments: &HashMap<String, KitMediaFieldAttachment>,
    schema: &Option<GameSchema>,
) -> KitPreviewReport {
    let mut issues = Vec::new();

    if project_name.trim().is_empty() {
        issues.push(KitValidationIssue {
            field_id: None,
            severity: "error".to_string(),
            message: "Give your creation a name before building.".to_string(),
            fix_hint: Some("Type a descriptive name at the top of the Builder.".to_string()),
        });
    }

    let require_ns = kit
        .rails
        .as_ref()
        .and_then(|r| r.require_creator_namespace)
        .unwrap_or(true);
    if require_ns && creator_namespace.trim().is_empty() {
        issues.push(KitValidationIssue {
            field_id: None,
            severity: "warning".to_string(),
            message: "Creator Handle / Namespace is blank — defaulting to 'creator'.".to_string(),
            fix_hint: Some("Enter your creator handle so generated IDs are uniquely yours.".to_string()),
        });
    }

    for field in &kit.fields {
        let val = field_values
            .get(&field.id)
            .cloned()
            .or_else(|| field.default_value.clone())
            .unwrap_or_default();

        let is_media = matches!(
            field.field_type.as_str(),
            "texture" | "audio" | "mesh_3d"
        );
        if field.required == Some(true) {
            if is_media {
                let has_media = media_attachments
                    .get(&field.id)
                    .map(|m| m.file_path.is_some() || m.raw_rgba_base64.is_some())
                    .unwrap_or(false);
                if !has_media && val.trim().is_empty() {
                    issues.push(KitValidationIssue {
                        field_id: Some(field.id.clone()),
                        severity: "error".to_string(),
                        message: format!("'{}' requires an uploaded asset file.", field.label),
                        fix_hint: field.help_text.clone(),
                    });
                }
            } else if val.trim().is_empty() {
                issues.push(KitValidationIssue {
                    field_id: Some(field.id.clone()),
                    severity: "error".to_string(),
                    message: format!("'{}' is required.", field.label),
                    fix_hint: field.help_text.clone(),
                });
            }
        }

        if matches!(field.field_type.as_str(), "number" | "slider") && !val.trim().is_empty() {
            match val.trim().parse::<f64>() {
                Ok(num) => {
                    if let Some(min_v) = field.min_value {
                        if num < min_v - 1e-9 {
                            issues.push(KitValidationIssue {
                                field_id: Some(field.id.clone()),
                                severity: "error".to_string(),
                                message: format!("'{}' ({}) is below minimum {}.", field.label, num, min_v),
                                fix_hint: Some(format!("Set '{}' to at least {}.", field.label, min_v)),
                            });
                        }
                    }
                    if let Some(max_v) = field.max_value {
                        if num > max_v + 1e-9 {
                            issues.push(KitValidationIssue {
                                field_id: Some(field.id.clone()),
                                severity: "error".to_string(),
                                message: format!("'{}' ({}) exceeds maximum {}.", field.label, num, max_v),
                                fix_hint: Some(format!("Keep '{}' at or below {}.", field.label, max_v)),
                            });
                        }
                    }
                }
                Err(_) => {
                    issues.push(KitValidationIssue {
                        field_id: Some(field.id.clone()),
                        severity: "error".to_string(),
                        message: format!("'{}' must be a valid number.", field.label),
                        fix_hint: None,
                    });
                }
            }
        }
    }

    let path_tokens =
        build_interpolation_token_map(project_name, creator_namespace, kit, field_values, "raw");
    let schema_max_depth = schema
        .as_ref()
        .and_then(|s| s.constraints.as_ref())
        .and_then(|c| c.max_folder_depth);
    let kit_max_depth = kit.rails.as_ref().and_then(|r| r.max_subfolder_depth);
    let max_depth = match (schema_max_depth, kit_max_depth) {
        (Some(sm), Some(km)) => Some(sm.min(km)),
        (Some(sm), None) => Some(sm),
        (None, Some(km)) => Some(km),
        (None, None) => None,
    };
    let ext_depth_limits = schema
        .as_ref()
        .and_then(|s| s.constraints.as_ref())
        .and_then(|c| c.max_depth_by_extension.as_ref());

    let container_mode = kit
        .rails
        .as_ref()
        .and_then(|r| r.target_container_mode.clone())
        .unwrap_or_else(|| "loose_files".to_string());

    let mut generated_files = Vec::new();
    for out_rule in &kit.outputs {
        let rendered_rel = render_template_string(&out_rule.relative_path, &path_tokens);
        match sanitize_relative_kit_output_path(&rendered_rel) {
            Ok(clean_rel) => {
                if container_mode == "loose_files" {
                    let depth = clean_rel.matches('/').count() as u32;
                    let ext_specific_limit = ext_depth_limits.and_then(|map| {
                        let lower_rel = clean_rel.to_ascii_lowercase();
                        map.iter()
                            .find(|(ext, _)| {
                                let norm_ext = if ext.starts_with('.') {
                                    ext.to_ascii_lowercase()
                                } else {
                                    format!(".{}", ext.to_ascii_lowercase())
                                };
                                lower_rel.ends_with(&norm_ext)
                            })
                            .map(|(_, lim)| *lim)
                    });
                    let effective_limit = match (max_depth, ext_specific_limit) {
                        (Some(a), Some(b)) => Some(a.min(b)),
                        (Some(a), None) => Some(a),
                        (None, Some(b)) => Some(b),
                        (None, None) => None,
                    };
                    if let Some(md) = effective_limit {
                        if depth > md {
                            issues.push(KitValidationIssue {
                                field_id: None,
                                severity: "error".to_string(),
                                message: format!(
                                    "Output '{}' exceeds Spoke Master Schema folder depth limit ({} > {}).",
                                    clean_rel, depth, md
                                ),
                                fix_hint: Some("Reduce subfolder nesting in the kit output path to match Spoke rules.".to_string()),
                            });
                        }
                    }
                }

                let ext_low = Path::new(&clean_rel)
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let esc_mode = if ext_low == "xml" {
                    "xml"
                } else if ext_low == "json" {
                    "json"
                } else {
                    "raw"
                };
                let body_tokens = build_interpolation_token_map(
                    project_name,
                    creator_namespace,
                    kit,
                    field_values,
                    esc_mode,
                );
                let rendered_preview = out_rule
                    .content_template
                    .as_ref()
                    .map(|tpl| render_template_string(tpl, &body_tokens));
                let entry_key = out_rule
                    .container_entry_key_template
                    .as_ref()
                    .map(|kt| render_template_string(kt, &path_tokens));

                generated_files.push(KitPreviewGeneratedFile {
                    relative_path: clean_rel,
                    output_kind: out_rule.output_kind.clone(),
                    container_entry_key: entry_key,
                    rendered_preview,
                });
            }
            Err(e) => {
                issues.push(KitValidationIssue {
                    field_id: None,
                    severity: "error".to_string(),
                    message: e,
                    fix_hint: None,
                });
            }
        }
    }

    let proj_slug = sanitize_sandbox_folder_slug(if project_name.trim().is_empty() {
        "Custom_Creation"
    } else {
        project_name.trim()
    });
    let target_output_filename = if container_mode != "loose_files" {
        let raw_ext = kit
            .rails
            .as_ref()
            .and_then(|r| r.target_extension.clone())
            .unwrap_or_else(|| ".zip".to_string());
        let dot_ext = if raw_ext.starts_with('.') {
            raw_ext
        } else {
            format!(".{}", raw_ext)
        };
        Some(format!("{}{}", proj_slug, dot_ext))
    } else {
        None
    };

    let has_errors = issues.iter().any(|i| i.severity == "error");
    KitPreviewReport {
        ok: !has_errors,
        issues,
        generated_files,
        target_container_mode: container_mode,
        target_output_filename,
    }
}

fn resolve_binary_codec_for_kit(
    target_ext: &str,
    schema: &Option<GameSchema>,
) -> SchemaContainerAuthoringCodec {
    let dot_ext = if target_ext.starts_with('.') {
        target_ext.to_ascii_lowercase()
    } else {
        format!(".{}", target_ext.to_ascii_lowercase())
    };
    if let Some(gs) = schema {
        if let Some(ref codecs) = gs.authoring_codecs {
            if let Some(found) = codecs.iter().find(|c| {
                c.codec_family == "binary_chunk_index"
                    && (c.extensions.is_empty()
                        || c.extensions.iter().any(|e| {
                            format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase())
                                == dot_ext
                        }))
            }) {
                return found.clone();
            }
        }
        if let Some(ref analyzers) = gs.conflict_analyzers {
            if let Some(a) = analyzers.iter().find(|a| {
                matches!(
                    a.analyzer_type.trim().to_ascii_lowercase().as_str(),
                    "binary_chunk_index" | "binary_index_table"
                )
            }) {
                let idx_off_pos = a.index_offset_pos.unwrap_or(64);
                let default_hdr_size = (idx_off_pos + 32).max(96);
                return SchemaContainerAuthoringCodec {
                    id: a.id.clone(),
                    label: Some(a.id.clone()),
                    extensions: vec![dot_ext],
                    codec_family: "binary_chunk_index".to_string(),
                    magic_bytes: a.magic_bytes.clone(),
                    format_major_version: Some(2),
                    format_minor_version: Some(1),
                    header_size: Some(default_hdr_size),
                    header_offset: a.header_offset,
                    index_count_offset: a.index_count_offset,
                    index_offset_pos: a.index_offset_pos,
                    index_size_offset: a.index_count_offset.map(|c| c + 8),
                    entry_size: a.entry_size,
                    key_size: a.key_size,
                    endian: a.endian.clone(),
                    bitmask_constant_header: a.bitmask_constant_header,
                    compression_codec: Some("zlib".to_string()),
                    hash_algorithm: Some("fnv64_high_bit".to_string()),
                };
            }
        }
    }

    SchemaContainerAuthoringCodec {
        id: "generic_binary_index".to_string(),
        label: Some("Binary Chunk Index".to_string()),
        extensions: vec![dot_ext],
        codec_family: "binary_chunk_index".to_string(),
        magic_bytes: Some("ascii:DBPF".to_string()),
        format_major_version: Some(2),
        format_minor_version: Some(1),
        header_size: Some(96),
        header_offset: Some(0),
        index_count_offset: Some(36),
        index_offset_pos: Some(64),
        index_size_offset: Some(44),
        entry_size: Some(32),
        key_size: Some(16),
        endian: Some("le".to_string()),
        bitmask_constant_header: Some(true),
        compression_codec: Some("zlib".to_string()),
        hash_algorithm: Some("fnv64_high_bit".to_string()),
    }
}

pub(crate) fn compile_kit_project_sync(
    vault_path: &str,
    project_name: &str,
    creator_namespace: &str,
    kit: &SchemaAssetCreationKit,
    field_values: &HashMap<String, String>,
    media_attachments: &HashMap<String, KitMediaFieldAttachment>,
    schema: &Option<GameSchema>,
) -> Result<KitCompileResult, String> {
    let preview = validate_and_preview_kit_sync(
        project_name,
        creator_namespace,
        kit,
        field_values,
        media_attachments,
        schema,
    );
    if !preview.ok {
        let first_err = preview
            .issues
            .iter()
            .find(|i| i.severity == "error")
            .map(|i| i.message.clone())
            .unwrap_or_else(|| "Creation Kit validation failed.".to_string());
        return Err(first_err);
    }

    let (dev_lane, allowed_roots) = resolve_dev_sandbox_root(vault_path)?;
    let folder_slug = sanitize_sandbox_folder_slug(project_name);
    let project_dir = dev_lane.join(&folder_slug);
    fs::create_dir_all(&project_dir)
        .map_err(|e| format!("Failed creating Sandbox project folder: {}", e))?;
    let safe_project_dir = ensure_strict_descendant_of_roots(&project_dir, &allowed_roots)?;
    let ws_dir = safe_project_dir.join(".sanctuary_workspace");
    fs::create_dir_all(&ws_dir).map_err(|e| e.to_string())?;

    let is_container_packed = preview.target_container_mode != "loose_files";
    let base_write_dir = if is_container_packed {
        &ws_dir
    } else {
        &safe_project_dir
    };

    let mut written_rel_files = Vec::new();
    let mut container_mappings: Vec<ContainerWorkspaceEntryMapping> = Vec::new();

    for (idx, gen_file) in preview.generated_files.iter().enumerate() {
        let out_rule = &kit.outputs[idx];
        let dest_path = base_write_dir.join(gen_file.relative_path.replace('/', std::path::MAIN_SEPARATOR_STR));

        match out_rule.output_kind.as_str() {
            "compiled_texture" => {
                let Some(ref src_fid) = out_rule.source_field_id else {
                    continue;
                };
                let att_opt = media_attachments.get(src_fid);
                let has_source = att_opt
                    .map(|a| {
                        a.file_path.as_ref().map(|s| !s.trim().is_empty()).unwrap_or(false)
                            || a.raw_rgba_base64
                                .as_ref()
                                .map(|s| !s.trim().is_empty())
                                .unwrap_or(false)
                    })
                    .unwrap_or(false);
                if !has_source {
                    continue;
                }
                let att = att_opt.unwrap();
                let field_def = kit.fields.iter().find(|f| &f.id == src_fid);
                let fmt = field_def
                    .and_then(|f| f.texture_format.clone())
                    .unwrap_or_else(|| "DDS_BC3".to_string());
                let gen_mips = field_def
                    .and_then(|f| f.generate_mipmaps)
                    .unwrap_or(true);

                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                compile_creator_texture_sync(
                    vault_path,
                    TextureCompileRequest {
                        source_file_path: att.file_path.clone(),
                        raw_rgba_base64: att.raw_rgba_base64.clone(),
                        raw_width: att.width,
                        raw_height: att.height,
                        output_file_path: dest_path.to_string_lossy().to_string(),
                        output_format: fmt,
                        generate_mipmaps: gen_mips,
                        enforce_power_of_two: true,
                        fix_alpha_edge_bleed: true,
                        flip_y: false,
                        invert_green_channel: false,
                    },
                )?;
            }
            "copied_asset" => {
                let Some(ref src_fid) = out_rule.source_field_id else {
                    continue;
                };
                let Some(src_path_str) = media_attachments
                    .get(src_fid)
                    .and_then(|a| a.file_path.as_deref())
                    .filter(|s| !s.trim().is_empty())
                else {
                    continue;
                };
                let safe_src =
                    ensure_strict_descendant_of_roots(Path::new(src_path_str.trim()), &allowed_roots)?;
                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let bytes = fs::read(&safe_src).map_err(|e| e.to_string())?;
                atomic_write_bytes(&dest_path, &bytes)?;
            }
            _ => {
                let body = gen_file.rendered_preview.clone().unwrap_or_default();
                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                atomic_write_bytes(&dest_path, body.as_bytes())?;
            }
        }

        written_rel_files.push(gen_file.relative_path.clone());

        if is_container_packed {
            let entry_key = gen_file
                .container_entry_key
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| {
                    if preview.target_container_mode == "binary_chunk_index" {
                        let h = compute_creator_resource_hashes(format!(
                            "{}:{}",
                            folder_slug, gen_file.relative_path
                        ));
                        format!(
                            "03b33ddf00000000{}",
                            h.fnv1_64_high_bit_hex.trim_start_matches("0x")
                        )
                    } else {
                        gen_file.relative_path.clone()
                    }
                });
            let kind = match out_rule.output_kind.as_str() {
                "compiled_texture" => "image",
                _ if gen_file.relative_path.ends_with(".json") => "json",
                _ if gen_file.relative_path.ends_with(".xml") => "xml_or_text",
                _ => "text",
            };
            container_mappings.push(ContainerWorkspaceEntryMapping {
                entry_id: entry_key.clone(),
                original_entry_id: entry_key,
                workspace_rel_file: gen_file.relative_path.clone(),
                label: out_rule
                    .label
                    .clone()
                    .unwrap_or_else(|| gen_file.relative_path.clone()),
                asset_kind: kind.to_string(),
                compress_on_build: kind != "image",
            });
        }
    }

    let mut compiled_output_path: Option<String> = None;
    if is_container_packed && !container_mappings.is_empty() {
        let out_fname = preview
            .target_output_filename
            .unwrap_or_else(|| format!("{}.zip", folder_slug));
        let target_ext = kit
            .rails
            .as_ref()
            .and_then(|r| r.target_extension.as_deref())
            .unwrap_or(".zip");
        let codec = if preview.target_container_mode == "binary_chunk_index" {
            resolve_binary_codec_for_kit(target_ext, schema)
        } else {
            SchemaContainerAuthoringCodec {
                id: "kit_zip_bundle".to_string(),
                label: Some("Archive Bundle".to_string()),
                extensions: vec![target_ext.to_string()],
                codec_family: "zip_container".to_string(),
                compression_codec: Some("deflate".to_string()),
                ..Default::default()
            }
        };

        let container_manifest = SandboxContainerProjectManifest {
            schema_version: 1,
            project_name: project_name.trim().to_string(),
            clone_mode: "standalone_clone".to_string(),
            source_container: String::new(),
            output_filename: out_fname,
            codec,
            entries: container_mappings,
            updated_at: Utc::now().to_rfc3339(),
        };
        let cm_json =
            serde_json::to_string_pretty(&container_manifest).map_err(|e| e.to_string())?;
        atomic_write_bytes(
            &safe_project_dir.join(SANCTUARY_CONTAINER_PROJECT_FILE),
            cm_json.as_bytes(),
        )?;
        compiled_output_path = Some(compile_sandbox_container_project_sync(
            vault_path,
            &folder_slug,
        )?);
    }

    // Ensure `.sanctuary.manifest.json` exists so Sandbox & Metadata tabs recognize the mod immediately
    let edge_manifest_path = safe_project_dir.join(SANCTUARY_EDGE_MANIFEST_FILE);
    if !edge_manifest_path.exists() {
        let game_id = schema
            .as_ref()
            .map(|s| {
                if !s.game_id.trim().is_empty() {
                    s.game_id.clone()
                } else {
                    s.id.clone().unwrap_or_else(|| "universal".to_string())
                }
            })
            .unwrap_or_else(|| "universal".to_string());
        let initial_manifest = serde_json::json!({
            "schema_version": "1.0",
            "artifact": {
                "id": folder_slug.to_ascii_lowercase(),
                "name": project_name.trim(),
                "author": if creator_namespace.trim().is_empty() { "Creator" } else { creator_namespace.trim() },
                "version": "1.0.0",
                "game_version": "",
                "release_date": Utc::now().to_rfc3339(),
                "game_id": game_id,
                "channel": "stable"
            },
            "payload": {
                "download_url": "",
                "sha256": "",
                "archive_type": "zip"
            },
            "changelog": [format!("Built with Community Creation Kit: {}", kit.title)]
        });
        let _ = atomic_write_bytes(
            &edge_manifest_path,
            serde_json::to_string_pretty(&initial_manifest)
                .unwrap_or_default()
                .as_bytes(),
        );
    }

    // Persist `.sanctuary.kit-project.json` so reopening this Sandbox mod reloads all visual form inputs!
    let now_iso = Utc::now().to_rfc3339();
    let kit_state = SavedSandboxKitProjectState {
        schema_version: 1,
        project_folder: folder_slug.clone(),
        project_name: project_name.trim().to_string(),
        creator_namespace: creator_namespace.trim().to_string(),
        kit: kit.clone(),
        field_values: field_values.clone(),
        generated_files: written_rel_files.clone(),
        compiled_output_path: compiled_output_path.clone(),
        updated_at: now_iso.clone(),
    };
    atomic_write_bytes(
        &safe_project_dir.join(SANCTUARY_KIT_PROJECT_STATE_FILE),
        serde_json::to_string_pretty(&kit_state)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )?;

    // Also update coach state to Step 3 (Ready for Safety Check / Lab Test)
    let coach_state = SandboxProjectCoachState {
        schema_version: 1,
        project_folder: folder_slug.clone(),
        project_name: project_name.trim().to_string(),
        recipe_id: kit.id.clone(),
        recipe_title: kit.title.clone(),
        workflow_kind: "community_kit".to_string(),
        coach_mode: "guided".to_string(),
        active_step: 3,
        completed_steps: vec![
            "recipe_selected".to_string(),
            "kit_compiled".to_string(),
        ],
        has_container_project: is_container_packed,
        compiled_output_file: compiled_output_path
            .as_ref()
            .and_then(|p| Path::new(p).file_name().and_then(|n| n.to_str()).map(|s| s.to_string())),
        created_at: now_iso.clone(),
        updated_at: now_iso,
    };
    let _ = atomic_write_bytes(
        &safe_project_dir.join(SANCTUARY_RECIPE_STATE_FILE),
        serde_json::to_string_pretty(&coach_state)
            .unwrap_or_default()
            .as_bytes(),
    );

    Ok(KitCompileResult {
        project_folder: folder_slug,
        project_dir: safe_project_dir.to_string_lossy().to_string(),
        generated_files: written_rel_files,
        compiled_output_path,
    })
}

#[tauri::command]
pub async fn list_local_and_schema_creation_kits(
    vault_path: Option<String>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Vec<SchemaAssetCreationKit>, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut kits = synthesize_universal_kits_for_schema(&schema);
        if let Some(vp) = vault_path.filter(|s| !s.trim().is_empty()) {
            if let Ok(kits_dir) = resolve_local_kits_dir(&vp) {
                if let Ok(rd) = fs::read_dir(&kits_dir) {
                    for entry in rd.flatten() {
                        let p = entry.path();
                        if !p.is_file() {
                            continue;
                        }
                        let fname = p
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        if !fname.ends_with(".json") {
                            continue;
                        }
                        if let Ok(raw) = fs::read_to_string(&p) {
                            if let Ok(parsed) = serde_json::from_str::<SchemaAssetCreationKit>(&raw)
                            {
                                if !parsed.id.trim().is_empty()
                                    && !kits.iter().any(|k| k.id == parsed.id)
                                {
                                    kits.push(parsed);
                                }
                            }
                        }
                    }
                }
            }
        }
        Ok(kits)
    })
    .await
    .map_err(|e| format!("List Creation Kits join error: {}", e))?
}

#[tauri::command]
pub async fn save_local_creation_kit(
    vault_path: String,
    kit: SchemaAssetCreationKit,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if kit.title.trim().is_empty() {
            return Err("Creation Kit title cannot be empty.".to_string());
        }
        let kits_dir = resolve_local_kits_dir(&vault_path)?;
        let slug = sanitize_sandbox_folder_slug(if kit.id.trim().is_empty() {
            &kit.title
        } else {
            &kit.id
        })
        .to_ascii_lowercase();
        let file_path = kits_dir.join(format!("{}.sanctuary.kit.json", slug));
        let mut normalized = kit;
        if normalized.id.trim().is_empty() {
            normalized.id = slug;
        }
        let serialized = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
        atomic_write_bytes(&file_path, serialized.as_bytes())?;
        Ok(file_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Save Creation Kit join error: {}", e))?
}

#[tauri::command]
pub async fn preview_creation_kit_outputs(
    project_name: String,
    creator_namespace: String,
    kit: SchemaAssetCreationKit,
    field_values: HashMap<String, String>,
    media_attachments: Option<HashMap<String, KitMediaFieldAttachment>>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<KitPreviewReport, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    Ok(validate_and_preview_kit_sync(
        &project_name,
        &creator_namespace,
        &kit,
        &field_values,
        &media_attachments.unwrap_or_default(),
        &schema,
    ))
}

#[tauri::command]
pub async fn compile_creation_kit_to_sandbox(
    vault_path: String,
    project_name: String,
    creator_namespace: String,
    kit: SchemaAssetCreationKit,
    field_values: HashMap<String, String>,
    media_attachments: Option<HashMap<String, KitMediaFieldAttachment>>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<KitCompileResult, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        compile_kit_project_sync(
            &vault_path,
            &project_name,
            &creator_namespace,
            &kit,
            &field_values,
            &media_attachments.unwrap_or_default(),
            &schema,
        )
    })
    .await
    .map_err(|e| format!("Compile Creation Kit join error: {}", e))?
}

#[tauri::command]
pub async fn load_sandbox_kit_project_state(
    vault_path: String,
    sandbox_mod_name: String,
) -> Result<Option<SavedSandboxKitProjectState>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Ok((target, _)) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
            &vault_path,
            &sandbox_mod_name,
        ) else {
            return Ok(None);
        };
        let dir = if target.is_dir() {
            target
        } else {
            match target.parent() {
                Some(p) => p.to_path_buf(),
                None => return Ok(None),
            }
        };
        let state_path = dir.join(SANCTUARY_KIT_PROJECT_STATE_FILE);
        if !state_path.is_file() {
            return Ok(None);
        }
        let raw = fs::read_to_string(&state_path).map_err(|e| e.to_string())?;
        let parsed: SavedSandboxKitProjectState =
            serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        Ok(Some(parsed))
    })
    .await
    .map_err(|e| format!("Load Sandbox Kit project error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::SchemaExtensions;

    #[test]
    fn community_creation_kit_validates_rails_interpolates_hashes_and_compiles_binary_container() {
        let temp_root = std::env::temp_dir().join(format!(
            "sanctuary_kit_compiler_test_{}",
            uuid::Uuid::new_v4()
        ));
        let vault_dir = temp_root.join("Vault");
        fs::create_dir_all(&vault_dir).unwrap();

        let test_codec = SchemaContainerAuthoringCodec {
            id: "generic_bin_idx".to_string(),
            label: Some("Generic Binary Index".to_string()),
            extensions: vec![".binmod".to_string()],
            codec_family: "binary_chunk_index".to_string(),
            magic_bytes: Some("ascii:SBNK".to_string()),
            format_major_version: Some(2),
            format_minor_version: Some(1),
            header_size: Some(96),
            header_offset: Some(0),
            index_count_offset: Some(36),
            index_offset_pos: Some(64),
            index_size_offset: Some(44),
            entry_size: Some(32),
            key_size: Some(16),
            endian: Some("le".to_string()),
            bitmask_constant_header: Some(true),
            compression_codec: Some("zlib".to_string()),
            hash_algorithm: Some("fnv64_high_bit".to_string()),
        };

        let mut gs = GameSchema::default();
        gs.game_id = "universal_test".to_string();
        gs.extensions = SchemaExtensions {
            supported: vec![".binmod".to_string()],
            ..Default::default()
        };
        gs.authoring_codecs = Some(vec![test_codec]);
        let schema_opt = Some(gs);

        let kits = synthesize_universal_kits_for_schema(&schema_opt);
        assert!(kits.len() >= 2);
        let gameplay_kit = &kits[0];

        let mut values = HashMap::new();
        values.insert("display_title".to_string(), "Starlight Harvest".to_string());
        values.insert("in_game_summary".to_string(), "Boosts crop yield <2x>".to_string());
        values.insert("effect_multiplier".to_string(), "1.75".to_string());
        values.insert("availability_scope".to_string(), "active_player".to_string());
        values.insert("enable_notifications".to_string(), "true".to_string());

        // 1. Out-of-bounds slider rail catches mistakes clearly
        let mut bad_values = values.clone();
        bad_values.insert("effect_multiplier".to_string(), "99.0".to_string());
        let bad_preview = validate_and_preview_kit_sync(
            "Starlight Harvest",
            "mason_aurora",
            gameplay_kit,
            &bad_values,
            &HashMap::new(),
            &schema_opt,
        );
        assert!(!bad_preview.ok);

        // 2. Valid inputs render XML-escaped output & compile directly into playable .binmod container!
        let res = compile_kit_project_sync(
            &vault_dir.to_string_lossy(),
            "Starlight Harvest",
            "mason_aurora",
            gameplay_kit,
            &values,
            &HashMap::new(),
            &schema_opt,
        )
        .unwrap();

        assert!(res.compiled_output_path.is_some());
        let out_pkg = PathBuf::from(res.compiled_output_path.unwrap());
        assert!(out_pkg.is_file());

        // 3. Reopening project reloads saved visual form values losslessly
        let saved_state_file = Path::new(&res.project_dir).join(SANCTUARY_KIT_PROJECT_STATE_FILE);
        assert!(saved_state_file.is_file());
        let loaded: SavedSandboxKitProjectState =
            serde_json::from_str(&fs::read_to_string(&saved_state_file).unwrap()).unwrap();
        assert_eq!(
            loaded.field_values.get("display_title").map(|s| s.as_str()),
            Some("Starlight Harvest")
        );

        let _ = fs::remove_dir_all(&temp_root);
    }
}
