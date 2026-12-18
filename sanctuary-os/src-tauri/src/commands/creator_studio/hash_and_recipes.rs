use crate::schema::{GameSchema, SchemaCreatorRecipe, SchemaRecipeStarterFile};
use crate::utils::{
    atomic_write_bytes, ensure_strict_descendant_of_roots, get_vault_mods_lane,
    get_vault_root_dir, is_mods_dir, is_safe_vault_or_workspace_root,
};
use chrono::Utc;
use crc32fast::Hasher as Crc32Hasher;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const SANCTUARY_RECIPE_STATE_FILE: &str = ".sanctuary.recipe-state.json";

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CreatorResourceHashBundle {
    pub input: String,
    pub normalized_lower: String,
    pub fnv1_32_hex: String,
    pub fnv1a_32_hex: String,
    pub fnv1_64_hex: String,
    pub fnv1_64_high_bit_hex: String,
    pub fnv1a_64_hex: String,
    pub joaat_32_hex: String,
    pub crc32_hex: String,
    pub sha256_prefix16: String,
    pub fnv1_64_high_bit_dec: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct SandboxProjectCoachState {
    pub schema_version: u32,
    pub project_folder: String,
    pub project_name: String,
    pub recipe_id: String,
    pub recipe_title: String,
    pub workflow_kind: String,
    pub coach_mode: String, // "guided" | "pro"
    pub active_step: u32,
    pub completed_steps: Vec<String>,
    pub has_container_project: bool,
    pub compiled_output_file: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

pub fn fnv1_32_ascii_lower(input: &str) -> u32 {
    let mut hash: u32 = 0x811c_9dc5;
    for b in input.bytes() {
        hash = hash.wrapping_mul(0x0100_0193);
        hash ^= b.to_ascii_lowercase() as u32;
    }
    hash
}

pub fn fnv1a_32_ascii_lower(input: &str) -> u32 {
    let mut hash: u32 = 0x811c_9dc5;
    for b in input.bytes() {
        hash ^= b.to_ascii_lowercase() as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    hash
}

pub fn fnv1_64_ascii_lower(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in input.bytes() {
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        hash ^= b.to_ascii_lowercase() as u64;
    }
    hash
}

pub fn fnv1a_64_ascii_lower(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in input.bytes() {
        hash ^= b.to_ascii_lowercase() as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

pub fn joaat_32_ascii_lower(input: &str) -> u32 {
    let mut hash: u32 = 0;
    for b in input.bytes() {
        hash = hash.wrapping_add(b.to_ascii_lowercase() as u32);
        hash = hash.wrapping_add(hash << 10);
        hash ^= hash >> 6;
    }
    hash = hash.wrapping_add(hash << 3);
    hash ^= hash >> 11;
    hash.wrapping_add(hash << 15)
}

#[tauri::command]
pub fn compute_creator_resource_hashes(input: String) -> CreatorResourceHashBundle {
    let trimmed = input.trim().to_string();
    let lower = trimmed.to_ascii_lowercase();
    let fnv32 = fnv1_32_ascii_lower(&trimmed);
    let fnv32a = fnv1a_32_ascii_lower(&trimmed);
    let fnv64 = fnv1_64_ascii_lower(&trimmed);
    let fnv64_hi = fnv64 | 0x8000_0000_0000_0000;
    let fnv64a = fnv1a_64_ascii_lower(&trimmed);
    let joaat = joaat_32_ascii_lower(&trimmed);

    let mut crc = Crc32Hasher::new();
    crc.update(lower.as_bytes());
    let crc_val = crc.finalize();

    let sha_hex: String = Sha256::digest(lower.as_bytes())
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect();

    CreatorResourceHashBundle {
        input: trimmed,
        normalized_lower: lower,
        fnv1_32_hex: format!("0x{:08x}", fnv32),
        fnv1a_32_hex: format!("0x{:08x}", fnv32a),
        fnv1_64_hex: format!("0x{:016x}", fnv64),
        fnv1_64_high_bit_hex: format!("0x{:016x}", fnv64_hi),
        fnv1a_64_hex: format!("0x{:016x}", fnv64a),
        joaat_32_hex: format!("0x{:08x}", joaat),
        crc32_hex: format!("0x{:08x}", crc_val),
        sha256_prefix16: sha_hex.chars().take(16).collect(),
        fnv1_64_high_bit_dec: fnv64_hi.to_string(),
    }
}

pub(crate) fn sanitize_sandbox_folder_slug(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let collapsed = cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("_")
        .trim_matches('_')
        .to_string();
    if collapsed.is_empty() {
        "New_Creator_Artifact".to_string()
    } else {
        collapsed.chars().take(72).collect()
    }
}

pub(crate) fn resolve_dev_sandbox_root(vault_path: &str) -> Result<(PathBuf, Vec<PathBuf>), String> {
    let vault_root = get_vault_root_dir(vault_path);
    if !is_safe_vault_or_workspace_root(&vault_root) {
        return Err("Refusing to write to unsafe Vault path.".to_string());
    }
    let vault_dir = PathBuf::from(vault_path);
    let dev_lane = if is_mods_dir(&vault_dir) {
        vault_dir
            .parent()
            .unwrap_or(&vault_dir)
            .join("Dev")
            .join("Sandbox")
    } else {
        vault_dir.join("Dev").join("Sandbox")
    };
    let mods_lane = get_vault_mods_lane(vault_path);
    fs::create_dir_all(&dev_lane)
        .map_err(|e| format!("Failed creating Dev/Sandbox directory: {}", e))?;
    Ok((dev_lane.clone(), vec![dev_lane, mods_lane, vault_root]))
}

pub(crate) fn synthesize_universal_recipes_for_schema(
    schema: &Option<GameSchema>,
) -> Vec<SchemaCreatorRecipe> {
    if let Some(custom) = schema
        .as_ref()
        .and_then(|s| s.creator_recipes.as_ref())
        .filter(|r| !r.is_empty())
    {
        return custom.clone();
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

    let config_ext = schema
        .as_ref()
        .and_then(|s| {
            s.extensions
                .config_extensions
                .as_ref()
                .and_then(|c| c.first().cloned())
        })
        .unwrap_or_else(|| ".json".to_string());

    let script_ext = schema
        .as_ref()
        .and_then(|s| {
            s.extensions
                .script_extensions
                .as_ref()
                .and_then(|c| c.first().cloned())
        });

    let mut recipes = vec![
        SchemaCreatorRecipe {
            id: "clone_vanilla_asset".to_string(),
            title: "Clone & Customize a Vanilla Asset".to_string(),
            title_lexicon_key: Some("recipe_clone_vanilla_title".to_string()),
            description: "Browse the read-only Clean Vanilla Baseline, clone any item with its linked dependency graph, auto-salt collision-free IDs, and compile in 1 click.".to_string(),
            desc_lexicon_key: Some("recipe_clone_vanilla_desc".to_string()),
            icon: Some("file_copy".to_string()),
            difficulty: Some("beginner".to_string()),
            workflow_kind: "vanilla_clone".to_string(),
            target_extension: Some(primary_ext.clone()),
            scaffold_folders: vec![],
            starter_files: vec![],
            coach_steps: vec![
                "Open Virtual Archive Explorer and pick a base item to clone.".to_string(),
                "Edit extracted tuning, text, or image assets and click Compile Container.".to_string(),
                "Run Pre-Flight Doctor to verify folder depth and Bytecode Hound cleanliness.".to_string(),
                "Test inside isolated Homestead Lab.".to_string(),
                "Sign with your Ed25519 Lineage Key and push to your hosts.".to_string(),
            ],
        },
        SchemaCreatorRecipe {
            id: "gameplay_data_tuning".to_string(),
            title: "Tweak Gameplay Rules & Data Tables".to_string(),
            title_lexicon_key: Some("recipe_data_tuning_title".to_string()),
            description: "Scaffold a clean data/config project with editable structured tuning files and automatic Workbench configuration support.".to_string(),
            desc_lexicon_key: Some("recipe_data_tuning_desc".to_string()),
            icon: Some("tune".to_string()),
            difficulty: Some("beginner".to_string()),
            workflow_kind: "data_override".to_string(),
            target_extension: Some(config_ext.clone()),
            scaffold_folders: vec![],
            starter_files: vec![SchemaRecipeStarterFile {
                relative_path: format!("settings{}", if config_ext.starts_with('.') { config_ext.clone() } else { format!(".{}", config_ext) }),
                content_template: "{\n  \"enabled\": true,\n  \"multiplier\": 1.0,\n  \"notes\": \"Edited in Sanctuary OS Creator Studio\"\n}\n".to_string(),
            }],
            coach_steps: vec![
                "Customize your gameplay parameters in the Studio IDE or Clone an override from Vanilla.".to_string(),
                "Configure optional dependencies or exclusive Highlander slots.".to_string(),
                "Run Pre-Flight Doctor.".to_string(),
                "Verify in Homestead Lab.".to_string(),
                "Sign and publish your release.".to_string(),
            ],
        },
        SchemaCreatorRecipe {
            id: "texture_or_swatch_pack".to_string(),
            title: "Create a Visual Swatch or Texture Pack".to_string(),
            title_lexicon_key: Some("recipe_texture_swatch_title".to_string()),
            description: "Clone an existing visual asset or stage custom textures, thumbnails, and variant swatches into a conflict-free package.".to_string(),
            desc_lexicon_key: Some("recipe_texture_swatch_desc".to_string()),
            icon: Some("palette".to_string()),
            difficulty: Some("beginner".to_string()),
            workflow_kind: "texture_swatch".to_string(),
            target_extension: Some(primary_ext.clone()),
            scaffold_folders: vec![],
            starter_files: vec![],
            coach_steps: vec![
                "Clone a vanilla texture/swatch record or drop your custom asset files into the project.".to_string(),
                "Compile into your target container and preview.".to_string(),
                "Verify zero errors in Pre-Flight Doctor.".to_string(),
                "Preview in-game via Homestead Lab.".to_string(),
                "Sign and push to your release hosts.".to_string(),
            ],
        },
        SchemaCreatorRecipe {
            id: "translation_or_string_pack".to_string(),
            title: "Build a Localization / String-Table Pack".to_string(),
            title_lexicon_key: Some("recipe_translation_title".to_string()),
            description: "Author localized string overrides with built-in FNV-32 / FNV-64 / CRC32 key hashing and link your parent dependency.".to_string(),
            desc_lexicon_key: Some("recipe_translation_desc".to_string()),
            icon: Some("translate".to_string()),
            difficulty: Some("beginner".to_string()),
            workflow_kind: "translation".to_string(),
            target_extension: Some(".json".to_string()),
            scaffold_folders: vec![],
            starter_files: vec![SchemaRecipeStarterFile {
                relative_path: "strings_en.json".to_string(),
                content_template: "{\n  \"locale\": \"en\",\n  \"entries\": [\n    {\n      \"key\": \"example.greeting\",\n      \"key_hash\": \"0x8000000000000001\",\n      \"text\": \"Hello from Sanctuary OS!\"\n    }\n  ]\n}\n".to_string(),
            }],
            coach_steps: vec![
                "Add or clone string entries and generate key hashes if required.".to_string(),
                "Link the target base {Mod} under Dependencies if translating another creator's work.".to_string(),
                "Run Pre-Flight Doctor.".to_string(),
                "Verify text rendering in Homestead Lab.".to_string(),
                "Sign and publish.".to_string(),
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
        let (starter_rel_path, starter_template) = if ext_low == ".lua" {
            (
                "src/main.lua".to_string(),
                "-- {{PROJECT_NAME}} — Created by {{AUTHOR}} in Sanctuary OS\n-- Step 1: Write your logic below and click Save.\n\nlocal M = {}\n\nfunction M.init()\n  return true\nend\n\nreturn M\n".to_string(),
            )
        } else if ext_low == ".js" || ext_low == ".mjs" {
            (
                "src/main.js".to_string(),
                "// {{PROJECT_NAME}} — Created by {{AUTHOR}} in Sanctuary OS\n// Step 1: Write your logic below and click Save.\n\nexport function init() {\n  return true;\n}\n".to_string(),
            )
        } else {
            (
                "src/main_module.py".to_string(),
                "\"\"\"{{PROJECT_NAME}} — Created by {{AUTHOR}} in Sanctuary OS\"\"\"\n\n# 1. Write your functions or event hooks below and click Save.\n# 2. Click 'Build Script Package' on your project card to bundle this code into your playable script file.\n\ndef on_module_ready():\n    return True\n".to_string(),
            )
        };

        recipes.push(SchemaCreatorRecipe {
            id: "script_or_logic_module".to_string(),
            title: "Build a Script or Logic Module".to_string(),
            title_lexicon_key: Some("recipe_script_module_title".to_string()),
            description: "Start with a clean starter script file and 1-click Script Package Builder that automatically follows your game's folder depth rules.".to_string(),
            desc_lexicon_key: Some("recipe_script_module_desc".to_string()),
            icon: Some("terminal".to_string()),
            difficulty: Some("intermediate".to_string()),
            workflow_kind: "script_scaffold".to_string(),
            target_extension: Some(dot_ext),
            scaffold_folders: vec!["src".to_string()],
            starter_files: vec![SchemaRecipeStarterFile {
                relative_path: starter_rel_path,
                content_template: starter_template,
            }],
            coach_steps: vec![
                "Click Edit Code on your starter script below, write your logic, and click Build Script Package.".to_string(),
                "Optionally attach any companion tuning or visual files in Files & Folders.".to_string(),
                "Run Safety Check (Pre-Flight Doctor) to verify folder depth and script cleanliness.".to_string(),
                "Test your script in-game inside isolated {Lab}.".to_string(),
                "Sign with your Creator Key and publish.".to_string(),
            ],
        });
    }

    recipes
}

#[tauri::command]
pub fn list_guided_creator_recipes(
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Vec<SchemaCreatorRecipe>, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    Ok(synthesize_universal_recipes_for_schema(&schema))
}

#[tauri::command]
pub async fn scaffold_guided_creator_recipe(
    vault_path: String,
    recipe_id: String,
    project_name: String,
    author_name: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<SandboxProjectCoachState, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let recipes = synthesize_universal_recipes_for_schema(&schema);
        let chosen = recipes
            .iter()
            .find(|r| r.id == recipe_id)
            .cloned()
            .unwrap_or_else(|| recipes[0].clone());

        let (dev_lane, allowed_roots) = resolve_dev_sandbox_root(&vault_path)?;
        let folder_slug = sanitize_sandbox_folder_slug(&project_name);
        let project_dir = dev_lane.join(&folder_slug);
        fs::create_dir_all(&project_dir)
            .map_err(|e| format!("Failed creating project folder: {}", e))?;
        let safe_project_dir = ensure_strict_descendant_of_roots(&project_dir, &allowed_roots)?;

        let ws_dir = safe_project_dir.join(".sanctuary_workspace");
        fs::create_dir_all(&ws_dir).map_err(|e| e.to_string())?;

        for sub in &chosen.scaffold_folders {
            let rel = Path::new(sub.trim());
            if !sub.trim().is_empty()
                && !rel.is_absolute()
                && !rel.components().any(|c| matches!(c, Component::ParentDir))
            {
                let sub_target = if sub.trim() == "src" {
                    ws_dir.join(rel)
                } else {
                    safe_project_dir.join(rel)
                };
                let _ = fs::create_dir_all(&sub_target);
            }
        }

        for sf in &chosen.starter_files {
            let rel = Path::new(sf.relative_path.trim());
            if sf.relative_path.trim().is_empty()
                || rel.is_absolute()
                || rel.components().any(|c| matches!(c, Component::ParentDir))
            {
                continue;
            }
            let target_file = if sf.relative_path.starts_with("src/") {
                ws_dir.join(rel)
            } else {
                safe_project_dir.join(rel)
            };
            if !target_file.exists() {
                if let Some(p) = target_file.parent() {
                    let _ = fs::create_dir_all(p);
                }
                let rendered = sf
                    .content_template
                    .replace("{{PROJECT_NAME}}", project_name.trim())
                    .replace("{{AUTHOR}}", author_name.trim());
                atomic_write_bytes(&target_file, rendered.as_bytes())?;
            }
        }

        // Always ensure at least a clean starter metadata/readme or placeholder exists so Sandbox lists the folder immediately
        let starter_meta_path = safe_project_dir.join(crate::utils::SANCTUARY_EDGE_MANIFEST_FILE);
        if !starter_meta_path.exists() {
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
                    "name": if project_name.trim().is_empty() { &folder_slug } else { project_name.trim() },
                    "author": if author_name.trim().is_empty() { "Creator" } else { author_name.trim() },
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
                "changelog": ["Initial Release"]
            });
            let _ = atomic_write_bytes(
                &starter_meta_path,
                serde_json::to_string_pretty(&initial_manifest)
                    .unwrap_or_default()
                    .as_bytes(),
            );
        }

        // If this is a packaged script bundle (e.g. a ZIP-based script archive extension rather than raw .py/.lua/.js),
        // auto-generate `.sanctuary.container-project.json` and build the initial script package so 1-Click Build works out of the box!
        let mut compiled_output_file: Option<String> = None;
        if chosen.workflow_kind == "script_scaffold" {
            if let Some(ref target_ext) = chosen.target_extension {
                let ext_low = target_ext.trim().to_ascii_lowercase();
                let is_raw_script = matches!(
                    ext_low.as_str(),
                    ".py" | ".lua" | ".js" | ".mjs" | ".cjs" | ".cs"
                );
                if !is_raw_script && !ext_low.is_empty() {
                    let dot_ext = if ext_low.starts_with('.') {
                        target_ext.trim().to_string()
                    } else {
                        format!(".{}", target_ext.trim())
                    };
                    let out_fname = format!("{}{}", folder_slug, dot_ext);
                    let mut script_entries = Vec::new();
                    for sf in &chosen.starter_files {
                        let clean_rel = sf.relative_path.trim().replace('\\', "/");
                        if clean_rel.starts_with("src/") {
                            let leaf = clean_rel.trim_start_matches("src/").to_string();
                            let archive_member =
                                format!("{}/{}", folder_slug.to_ascii_lowercase(), leaf);
                            script_entries.push(
                                super::container_compiler::ContainerWorkspaceEntryMapping {
                                    entry_id: archive_member.clone(),
                                    original_entry_id: archive_member,
                                    workspace_rel_file: clean_rel,
                                    label: leaf,
                                    asset_kind: "text".to_string(),
                                    compress_on_build: true,
                                },
                            );
                        }
                    }
                    if !script_entries.is_empty() {
                        let container_manifest =
                            super::container_compiler::SandboxContainerProjectManifest {
                                schema_version: 1,
                                project_name: if project_name.trim().is_empty() {
                                    folder_slug.clone()
                                } else {
                                    project_name.trim().to_string()
                                },
                                clone_mode: "standalone_clone".to_string(),
                                source_container: String::new(),
                                output_filename: out_fname.clone(),
                                codec: crate::schema::SchemaContainerAuthoringCodec {
                                    id: "script_bundle_zip".to_string(),
                                    label: Some("Script Bundle Archive".to_string()),
                                    extensions: vec![dot_ext],
                                    codec_family: "zip_container".to_string(),
                                    compression_codec: Some("deflate".to_string()),
                                    ..Default::default()
                                },
                                entries: script_entries,
                                updated_at: Utc::now().to_rfc3339(),
                            };
                        let cm_path = safe_project_dir
                            .join(super::container_compiler::SANCTUARY_CONTAINER_PROJECT_FILE);
                        if !cm_path.exists() {
                            if let Ok(cm_json) = serde_json::to_string_pretty(&container_manifest) {
                                let _ = atomic_write_bytes(&cm_path, cm_json.as_bytes());
                            }
                        }
                        if super::container_compiler::compile_sandbox_container_project_sync(
                            &vault_path,
                            &folder_slug,
                        )
                        .is_ok()
                        {
                            compiled_output_file = Some(out_fname);
                        }
                    }
                }
            }
        }

        let initial_step = if chosen.workflow_kind == "vanilla_clone" {
            1
        } else {
            2
        };

        let now_iso = Utc::now().to_rfc3339();
        let coach_state = SandboxProjectCoachState {
            schema_version: 1,
            project_folder: folder_slug,
            project_name: if project_name.trim().is_empty() {
                chosen.title.clone()
            } else {
                project_name.trim().to_string()
            },
            recipe_id: chosen.id,
            recipe_title: chosen.title,
            workflow_kind: chosen.workflow_kind,
            coach_mode: "guided".to_string(),
            active_step: initial_step,
            completed_steps: vec!["recipe_selected".to_string()],
            has_container_project: safe_project_dir
                .join(".sanctuary.container-project.json")
                .is_file(),
            compiled_output_file,
            created_at: now_iso.clone(),
            updated_at: now_iso,
        };

        let state_path = safe_project_dir.join(SANCTUARY_RECIPE_STATE_FILE);
        let serialized = serde_json::to_string_pretty(&coach_state)
            .map_err(|e| format!("Failed serializing coach state: {}", e))?;
        atomic_write_bytes(&state_path, serialized.as_bytes())?;

        Ok(coach_state)
    })
    .await
    .map_err(|e| format!("Recipe scaffold join error: {}", e))?
}

#[tauri::command]
pub async fn get_sandbox_project_coach_state(
    vault_path: String,
    sandbox_mod_name: String,
) -> Result<Option<SandboxProjectCoachState>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Ok((target, _)) =
            crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(&vault_path, &sandbox_mod_name)
        else {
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
        let state_file = dir.join(SANCTUARY_RECIPE_STATE_FILE);
        let has_container_proj = dir.join(".sanctuary.container-project.json").is_file();
        if state_file.is_file() {
            let raw = fs::read_to_string(&state_file).unwrap_or_default();
            if let Ok(mut parsed) = serde_json::from_str::<SandboxProjectCoachState>(&raw) {
                parsed.has_container_project = has_container_proj;
                return Ok(Some(parsed));
            }
        }
        if has_container_proj {
            return Ok(Some(SandboxProjectCoachState {
                schema_version: 1,
                project_folder: dir
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Project")
                    .to_string(),
                project_name: dir
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Project")
                    .to_string(),
                recipe_id: "clone_vanilla_asset".to_string(),
                recipe_title: "Cloned Container Project".to_string(),
                workflow_kind: "vanilla_clone".to_string(),
                coach_mode: "guided".to_string(),
                active_step: 2,
                completed_steps: vec!["recipe_selected".to_string(), "base_cloned".to_string()],
                has_container_project: true,
                compiled_output_file: None,
                created_at: Utc::now().to_rfc3339(),
                updated_at: Utc::now().to_rfc3339(),
            }));
        }
        Ok(None)
    })
    .await
    .map_err(|e| format!("Coach state task error: {}", e))?
}

#[tauri::command]
pub async fn update_sandbox_project_coach_state(
    vault_path: String,
    sandbox_mod_name: String,
    coach_mode: Option<String>,
    active_step: Option<u32>,
    mark_completed_step: Option<String>,
) -> Result<Option<SandboxProjectCoachState>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, is_from_mods) =
            crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(&vault_path, &sandbox_mod_name)?;
        if is_from_mods || !target.is_dir() {
            return Ok(None);
        }
        let state_file = target.join(SANCTUARY_RECIPE_STATE_FILE);
        let mut current = if state_file.is_file() {
            fs::read_to_string(&state_file)
                .ok()
                .and_then(|r| serde_json::from_str::<SandboxProjectCoachState>(&r).ok())
                .unwrap_or_default()
        } else {
            SandboxProjectCoachState {
                schema_version: 1,
                project_folder: target
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Project")
                    .to_string(),
                project_name: target
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Project")
                    .to_string(),
                recipe_id: "custom_project".to_string(),
                recipe_title: "Guided Sandbox Project".to_string(),
                workflow_kind: "custom".to_string(),
                coach_mode: "guided".to_string(),
                active_step: 1,
                completed_steps: Vec::new(),
                has_container_project: target.join(".sanctuary.container-project.json").is_file(),
                compiled_output_file: None,
                created_at: Utc::now().to_rfc3339(),
                updated_at: Utc::now().to_rfc3339(),
            }
        };

        if let Some(mode) = coach_mode {
            current.coach_mode = if mode.eq_ignore_ascii_case("pro") {
                "pro".to_string()
            } else {
                "guided".to_string()
            };
        }
        if let Some(step) = active_step {
            current.active_step = step.clamp(1, 5);
        }
        if let Some(done) = mark_completed_step {
            let trimmed = done.trim();
            if !trimmed.is_empty() && !current.completed_steps.iter().any(|s| s == trimmed) {
                current.completed_steps.push(trimmed.to_string());
            }
        }
        current.has_container_project = target.join(".sanctuary.container-project.json").is_file();
        current.updated_at = Utc::now().to_rfc3339();

        let serialized = serde_json::to_string_pretty(&current)
            .map_err(|e| format!("Failed serializing coach state: {}", e))?;
        atomic_write_bytes(&state_file, serialized.as_bytes())?;
        Ok(Some(current))
    })
    .await
    .map_err(|e| format!("Update coach state task error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_deterministic_fnv_joaat_and_crc_resource_hashes() {
        let h = compute_creator_resource_hashes("SanctuaryCreator:MyCustomChair_01".to_string());
        assert!(h.fnv1_32_hex.starts_with("0x") && h.fnv1_32_hex.len() == 10);
        assert!(h.fnv1_64_high_bit_hex.starts_with("0x") && h.fnv1_64_high_bit_hex.len() == 18);
        // Case-insensitive parity for game resource hashing
        let h_upper =
            compute_creator_resource_hashes("SANCTUARYCREATOR:MYCUSTOMCHAIR_01".to_string());
        assert_eq!(h.fnv1_64_high_bit_hex, h_upper.fnv1_64_high_bit_hex);
        assert_eq!(h.joaat_32_hex, h_upper.joaat_32_hex);
        assert_eq!(h.crc32_hex, h_upper.crc32_hex);
    }

    #[test]
    fn accepts_active_configured_vault_and_live_workspace_roots() {
        let saved = crate::commands::state_ops::get_saved_coordinates();
        if !saved.vault_path.trim().is_empty() && !saved.vault_path.trim().eq_ignore_ascii_case("web") {
            let vroot = get_vault_root_dir(&saved.vault_path);
            assert!(
                is_safe_vault_or_workspace_root(&vroot),
                "Active configured vault_path {:?} must be accepted by is_safe_vault_or_workspace_root",
                vroot
            );
        }
        if !saved.live_path.trim().is_empty() {
            let ldir = PathBuf::from(saved.live_path.trim());
            if ldir.exists() {
                assert!(
                    is_safe_vault_or_workspace_root(&ldir),
                    "Active configured live_path {:?} must be accepted by is_safe_vault_or_workspace_root",
                    ldir
                );
            }
        }
    }
}
