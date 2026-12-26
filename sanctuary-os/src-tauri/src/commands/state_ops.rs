use crate::state::*;
use crate::utils::*;
use std::fs;
use std::path::PathBuf;
use std::sync::{OnceLock, RwLock};
use std::time::SystemTime;

type ConfigCacheEntry = Option<(PathBuf, Option<SystemTime>, SolderConfig)>;
static GLOBAL_CONFIG_CACHE: OnceLock<RwLock<ConfigCacheEntry>> = OnceLock::new();

fn global_config_cache() -> &'static RwLock<ConfigCacheEntry> {
    GLOBAL_CONFIG_CACHE.get_or_init(|| RwLock::new(None))
}

#[tauri::command]
pub fn update_active_game_schema(
    schema: crate::schema::GameSchema,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    *state.active_schema.lock().unwrap_or_else(|e| e.into_inner()) = Some(schema);
    Ok(())
}

fn resolve_spoke_vault_subdir(master_root: &std::path::Path, schema_id: &str) -> std::path::PathBuf {
    let trimmed = schema_id.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("default_schema") {
        return master_root.to_path_buf();
    }
    if let Ok(entries) = fs::read_dir(master_root) {
        for entry in entries.flatten() {
            if let Ok(ft) = entry.file_type() {
                if ft.is_dir() {
                    if let Some(name) = entry.file_name().to_str() {
                        if name.eq_ignore_ascii_case(trimmed) {
                            return master_root.join(name);
                        }
                    }
                }
            }
        }
    }
    master_root.join(trimmed)
}

fn strip_spoke_suffix_from_master_vault(
    raw_master: &str,
    workspaces: &[WorkspaceConfig],
) -> String {
    let trimmed = raw_master.trim().trim_end_matches(&['/', '\\'][..]);
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("web") {
        return trimmed.to_string();
    }
    let path = std::path::Path::new(trimmed);
    if let Some(last_seg) = path.file_name().and_then(|n| n.to_str()) {
        let matches_workspace = workspaces.iter().any(|w| {
            (!w.schema_id.trim().is_empty() && w.schema_id.eq_ignore_ascii_case(last_seg))
                || (!w.id.trim().is_empty()
                    && !w.id.eq_ignore_ascii_case("default_workspace")
                    && w.id.eq_ignore_ascii_case(last_seg))
        });
        if matches_workspace {
            if let Some(parent) = path.parent() {
                let parent_str = parent.to_string_lossy().to_string();
                if !parent_str.trim().is_empty() {
                    return parent_str;
                }
            }
        }
    }
    trimmed.to_string()
}

fn normalize_solder_config(config: &mut SolderConfig, create_dirs: bool) -> bool {
    config.coalesce_legacy_docs_paths();
    let mut healed = false;

    let raw_master = config
        .vault_path
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            config
                .workspaces
                .iter()
                .find_map(|w| w.master_vault_path.clone().filter(|s| !s.trim().is_empty()))
        })
        .or_else(|| {
            config
                .workspaces
                .iter()
                .find_map(|w| (!w.vault_path.trim().is_empty()).then(|| w.vault_path.clone()))
        });

    if let Some(raw_mv) = raw_master {
        let mv_trimmed = strip_spoke_suffix_from_master_vault(&raw_mv, &config.workspaces);
        if !mv_trimmed.is_empty() && !mv_trimmed.eq_ignore_ascii_case("web") {
            if config.vault_path.as_deref() != Some(mv_trimmed.as_str()) {
                config.vault_path = Some(mv_trimmed.clone());
                healed = true;
            }
            let mv_path = std::path::PathBuf::from(&mv_trimmed);
            if create_dirs {
                let _ = std::fs::create_dir_all(mv_path.join("Data").join("Themes"));
                let _ = std::fs::create_dir_all(mv_path.join("Data").join("Lexicons"));
            }

            for ws in config.workspaces.iter_mut() {
                if ws.master_vault_path.as_deref() != Some(mv_trimmed.as_str()) {
                    ws.master_vault_path = Some(mv_trimmed.clone());
                    healed = true;
                }
                let raw_schema = ws.schema_id.trim().to_string();
                let raw_id = ws.id.trim().to_string();
                let is_placeholder_schema = raw_schema.is_empty()
                    || raw_schema.eq_ignore_ascii_case("default_schema")
                    || raw_schema.eq_ignore_ascii_case("default_workspace");
                let is_placeholder_id = raw_id.is_empty()
                    || raw_id.eq_ignore_ascii_case("default_workspace")
                    || raw_id.eq_ignore_ascii_case("default_schema");
                // Standalone Offline Sandboxes (`sandbox_*`) and External Spokes (`ext_*`)
                // MUST isolate their Vault folder by `ws.id` so they never collide with a live Spoke sharing `schema_id`!
                let target_vault_key = if ws.is_isolated_standalone() && !is_placeholder_id {
                    raw_id.as_str()
                } else if !is_placeholder_schema {
                    raw_schema.as_str()
                } else if !is_placeholder_id {
                    raw_id.as_str()
                } else {
                    ""
                };
                if !target_vault_key.is_empty() {
                    let spoke_vp = resolve_spoke_vault_subdir(&mv_path, target_vault_key)
                        .to_string_lossy()
                        .to_string();
                    if ws.vault_path != spoke_vp {
                        ws.vault_path = spoke_vp;
                        healed = true;
                    }
                }
            }
        }
    }

    healed
}

#[tauri::command(async)]
pub fn get_global_config() -> SolderConfig {
    let path = get_config_path();
    let current_mtime = fs::metadata(&path).ok().and_then(|m| m.modified().ok());

    if let Ok(guard) = global_config_cache().read() {
        if let Some((cached_path, cached_mtime, cached_cfg)) = guard.as_ref() {
            if cached_path == &path && *cached_mtime == current_mtime {
                return cached_cfg.clone();
            }
        }
    }

    let mut resolved_cfg = SolderConfig::default();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&content) {
            if let Ok(mut config) = serde_json::from_value::<SolderConfig>(v.clone()) {
                if !config.workspaces.is_empty() {
                    let _ = normalize_solder_config(&mut config, false);
                    resolved_cfg = config;
                }
            }
            if resolved_cfg.workspaces.is_empty() {
                let live_path = v["live_path"]
                    .as_str()
                    .or(v["live_library_path"].as_str())
                    .unwrap_or("")
                    .to_string();
                let mods_path = v["mods_path"].as_str().unwrap_or("").to_string();
                let docs_path = v["docs_path"]
                    .as_str()
                    .or(v["user_data_path"].as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let vault_path = v["vault_path"].as_str().unwrap_or("").to_string();
                let schema_id = v["schema_id"]
                    .as_str()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "default_schema".to_string());

                if !live_path.is_empty() || !mods_path.is_empty() || !vault_path.is_empty() {
                    let default_workspace = WorkspaceConfig {
                        id: "default_workspace".to_string(),
                        name: "Default Game".to_string(),
                        schema_id,
                        live_path,
                        mods_path,
                        docs_path: docs_path.clone(),
                        legacy_user_data_path: None,
                        vault_path: vault_path.clone(),
                        master_vault_path: Some(vault_path.clone()),
                        is_local_sandbox: None,
                        is_external_spoke: None,
                        engine_agency_level: v["engine_agency_level"].as_u64().map(|n| n as u32),
                        defcon_backup_target: v["defcon_backup_target"].as_u64().map(|n| n as u32),
                        backup_preference: v["backup_preference"].as_u64().map(|n| n as u32),
                        engine_retention_cycles: v["engine_retention_cycles"]
                            .as_u64()
                            .map(|n| n as u32),
                        world_retention_cycles: v["world_retention_cycles"].as_u64().map(|n| n as u32),
                        vault_capacity_gb: v["vault_capacity_gb"].as_u64().map(|n| n as u32),
                        timeline_retention_copies: v["timeline_retention_copies"]
                            .as_u64()
                            .map(|n| n as u32),
                        timeline_retention_size_mb: v["timeline_retention_size_mb"]
                            .as_u64()
                            .map(|n| n as u32),
                        supabase_url: None,
                        supabase_anon_key: None,
                        ingest_file_mode: v["ingest_file_mode"].as_str().map(|s| s.to_string()),
                    };

                    resolved_cfg = SolderConfig {
                        active_workspace_id: Some("default_workspace".to_string()),
                        workspaces: vec![default_workspace],
                        live_path: None,
                        mods_path: None,
                        docs_path,
                        legacy_user_data_path: None,
                        vault_path: Some(vault_path),
                        malware_protocol_overridden: v["malware_protocol_overridden"]
                            .as_bool()
                            .unwrap_or(false),
                        external_protocol_handlers: serde_json::from_value(
                            v["external_protocol_handlers"].clone(),
                        )
                        .ok(),
                    };
                }
            }
        }
    }

    if let Ok(mut guard) = global_config_cache().write() {
        *guard = Some((path, current_mtime, resolved_cfg.clone()));
    }
    resolved_cfg
}

#[tauri::command(async)]
pub fn get_saved_coordinates() -> WorkspaceConfig {
    let global_config = get_global_config();
    let master_vault = global_config.vault_path.clone();
    let mut active_workspace = None;

    if let Some(active_id) = &global_config.active_workspace_id {
        let trimmed_id = active_id.trim();
        if !trimmed_id.is_empty() {
            let trimmed_lower = trimmed_id.to_ascii_lowercase();
            let target_is_standalone =
                trimmed_lower.starts_with("sandbox_") || trimmed_lower.starts_with("ext_");
            if let Some(workspace) = global_config
                .workspaces
                .iter()
                .find(|w| w.id.eq_ignore_ascii_case(trimmed_id))
                .or_else(|| {
                    if target_is_standalone {
                        None
                    } else {
                        global_config.workspaces.iter().find(|w| {
                            !w.is_isolated_standalone()
                                && w.schema_id.eq_ignore_ascii_case(trimmed_id)
                        })
                    }
                })
            {
                active_workspace = Some(workspace.clone());
            } else if (trimmed_id.eq_ignore_ascii_case("default_workspace")
                || trimmed_id.eq_ignore_ascii_case("default_schema"))
                && global_config.workspaces.len() == 1
            {
                if let Some(workspace) = global_config.workspaces.first() {
                    active_workspace = Some(workspace.clone());
                }
            } else {
                // Never leak another spoke's paths into an unconfigured workspace
                active_workspace = Some(WorkspaceConfig {
                    id: trimmed_id.to_string(),
                    name: trimmed_id.to_string(),
                    schema_id: trimmed_id.to_string(),
                    live_path: String::new(),
                    mods_path: String::new(),
                    docs_path: None,
                    vault_path: String::new(),
                    is_local_sandbox: trimmed_lower.starts_with("sandbox_").then_some(true),
                    is_external_spoke: trimmed_lower.starts_with("ext_").then_some(true),
                    ..WorkspaceConfig::default()
                });
            }
        }
    }

    if active_workspace.is_none() {
        if let Some(workspace) = global_config.workspaces.first() {
            active_workspace = Some(workspace.clone());
        }
    }

    if let Some(mut workspace) = active_workspace {
        if let Some(mv) = master_vault {
            if !mv.is_empty() {
                workspace.master_vault_path = Some(mv.clone());
                let mv_path = std::path::PathBuf::from(&mv);
                let vault_subdir_key = if workspace.is_isolated_standalone()
                    && !workspace.id.trim().is_empty()
                {
                    workspace.id.as_str()
                } else {
                    workspace.schema_id.as_str()
                };
                let new_path = resolve_spoke_vault_subdir(&mv_path, vault_subdir_key);
                workspace.vault_path = new_path.to_string_lossy().to_string();
            }
        }
        if workspace.master_vault_path.is_none() && !workspace.vault_path.is_empty() {
            let resolved_master = strip_spoke_suffix_from_master_vault(
                &workspace.vault_path,
                &global_config.workspaces,
            );
            workspace.master_vault_path = Some(resolved_master);
        }
        let allow_global_docs_fallback = global_config.workspaces.len() <= 1
            || workspace.id.eq_ignore_ascii_case("default_workspace")
            || workspace.schema_id.eq_ignore_ascii_case("default_schema");
        if allow_global_docs_fallback
            && workspace.docs_path.as_ref().map_or(true, |d| d.trim().is_empty())
        {
            workspace.docs_path = global_config
                .docs_path
                .as_ref()
                .map(|d| d.trim().to_string())
                .filter(|d| !d.is_empty());
        }
        return workspace;
    }

    WorkspaceConfig::default()
}

fn validate_configured_coordinate_path(raw_opt: Option<&str>, field_label: &str) -> Result<(), String> {
    let Some(raw) = raw_opt.map(|s| s.trim()).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("web")) else {
        return Ok(());
    };
    let p = std::path::Path::new(raw);
    if !p.is_absolute() {
        return Err(format!("Coordinate '{}' must be an absolute path.", field_label));
    }
    let resolved = crate::utils::resolve_canonical_target(p)?;
    if crate::utils::is_blocked_sensitive_or_system_path(&resolved) {
        return Err(format!(
            "Blocked protected system or sensitive directory for '{}'.",
            field_label
        ));
    }
    for bare_root in [
        dirs::home_dir(),
        dirs::document_dir(),
        dirs::desktop_dir(),
        dirs::download_dir(),
        dirs::picture_dir(),
        dirs::config_dir(),
        dirs::data_dir(),
        dirs::data_local_dir(),
    ]
    .into_iter()
    .flatten()
    {
        if crate::utils::path_is_within_root(&resolved, &bare_root)
            && crate::utils::path_is_within_root(&bare_root, &resolved)
        {
            return Err(format!(
                "Coordinate '{}' cannot be set to a bare OS profile directory; choose a dedicated folder.",
                field_label
            ));
        }
    }
    Ok(())
}

fn paths_overlap_or_nest(a: &std::path::Path, b: &std::path::Path) -> bool {
    crate::utils::path_is_within_root(a, b) || crate::utils::path_is_within_root(b, a)
}

pub fn validate_workspace_coordinate_isolation(ws: &WorkspaceConfig) -> Result<(), String> {
    let canon_opt = |raw: &str| -> Result<Option<std::path::PathBuf>, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("web") {
            return Ok(None);
        }
        crate::utils::resolve_canonical_target(std::path::Path::new(trimmed)).map(Some)
    };

    let vault = canon_opt(&ws.vault_path)?;
    let master_vault = match ws.master_vault_path.as_deref() {
        Some(mv) => canon_opt(mv)?,
        None => None,
    };
    let live = canon_opt(&ws.live_path)?;
    let mods = canon_opt(&ws.mods_path)?;
    let docs = match ws.docs_path.as_deref() {
        Some(dp) => canon_opt(dp)?,
        None => None,
    };

    for (v_label, v_opt) in [("vault_path", &vault), ("master_vault_path", &master_vault)] {
        if let Some(ref vp) = v_opt {
            for (other_label, other_opt) in [
                ("live_path", &live),
                ("mods_path", &mods),
                ("docs_path", &docs),
            ] {
                if let Some(ref op) = other_opt {
                    if paths_overlap_or_nest(vp, op) {
                        return Err(format!(
                            "Coordinate collision blocked: '{}' cannot equal or overlap '{}' — the isolated Vault must stay separate from live game and save directories.",
                            v_label, other_label
                        ));
                    }
                }
            }
        }
    }

    if let (Some(ref dp), Some(ref lp)) = (&docs, &live) {
        if crate::utils::path_is_within_root(dp, lp) && crate::utils::path_is_within_root(lp, dp) {
            return Err(
                "Coordinate collision blocked: 'docs_path' cannot equal 'live_path'.".to_string(),
            );
        }
    }

    Ok(())
}

fn validate_solder_config_paths(config: &SolderConfig) -> Result<(), String> {
    validate_configured_coordinate_path(config.vault_path.as_deref(), "vault_path")?;
    validate_configured_coordinate_path(config.live_path.as_deref(), "live_path")?;
    validate_configured_coordinate_path(config.mods_path.as_deref(), "mods_path")?;
    validate_configured_coordinate_path(config.docs_path.as_deref(), "docs_path")?;
    for ws in &config.workspaces {
        validate_configured_coordinate_path(Some(ws.vault_path.as_str()), "workspace.vault_path")?;
        validate_configured_coordinate_path(ws.master_vault_path.as_deref(), "workspace.master_vault_path")?;
        validate_configured_coordinate_path(Some(ws.live_path.as_str()), "workspace.live_path")?;
        validate_configured_coordinate_path(Some(ws.mods_path.as_str()), "workspace.mods_path")?;
        validate_configured_coordinate_path(ws.docs_path.as_deref(), "workspace.docs_path")?;
        validate_workspace_coordinate_isolation(ws)?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_malware_protocol_override(state: tauri::State<'_, SecurityState>) -> bool {
    state
        .malware_protocol_overridden
        .load(std::sync::atomic::Ordering::SeqCst)
}

#[tauri::command]
pub async fn set_malware_protocol_override(
    enabled: bool,
    state: tauri::State<'_, SecurityState>,
) -> Result<bool, String> {
    state
        .malware_protocol_overridden
        .store(enabled, std::sync::atomic::Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || {
        let config_path = get_config_path();
        let mut cfg = get_global_config();
        cfg.malware_protocol_overridden = enabled;

        let mut json_val = fs::read_to_string(&config_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .filter(|v| v.is_object())
            .unwrap_or_else(|| serde_json::to_value(&cfg).unwrap_or_else(|_| serde_json::json!({})));
        if let Some(obj) = json_val.as_object_mut() {
            obj.insert(
                "malware_protocol_overridden".to_string(),
                serde_json::Value::Bool(enabled),
            );
        }
        let json = serde_json::to_string_pretty(&json_val).map_err(|e| e.to_string())?;
        if let Ok(mut guard) = global_config_cache().write() {
            *guard = None;
        }
        crate::utils::atomic_write_bytes(&config_path, json.as_bytes())?;
        let new_mtime = fs::metadata(&config_path).ok().and_then(|m| m.modified().ok());
        if let Ok(mut guard) = global_config_cache().write() {
            *guard = Some((config_path, new_mtime, cfg));
        }
        Ok(enabled)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn get_protocol_handler_preferences() -> ProtocolHandlerPreferences {
    get_global_config()
        .external_protocol_handlers
        .unwrap_or_default()
}

#[tauri::command(async)]
pub fn set_protocol_handler_preferences(
    prefs: ProtocolHandlerPreferences,
) -> Result<ProtocolHandlerPreferences, String> {
    let config_path = get_config_path();
    let mut cfg = get_global_config();
    cfg.external_protocol_handlers = Some(prefs.clone());

    let mut json_val = fs::read_to_string(&config_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| serde_json::to_value(&cfg).unwrap_or_else(|_| serde_json::json!({})));
    if let Some(obj) = json_val.as_object_mut() {
        obj.insert(
            "external_protocol_handlers".to_string(),
            serde_json::to_value(&prefs).map_err(|e| e.to_string())?,
        );
    }
    let json = serde_json::to_string_pretty(&json_val).map_err(|e| e.to_string())?;
    if let Ok(mut guard) = global_config_cache().write() {
        *guard = None;
    }
    crate::utils::atomic_write_bytes(&config_path, json.as_bytes())?;
    let new_mtime = fs::metadata(&config_path).ok().and_then(|m| m.modified().ok());
    if let Ok(mut guard) = global_config_cache().write() {
        *guard = Some((config_path, new_mtime, cfg));
    }
    crate::commands::system::sync_os_url_protocol_handlers(&prefs);
    Ok(prefs)
}

#[tauri::command]
pub fn consume_startup_deep_links(state: tauri::State<'_, SecurityState>) -> Vec<String> {
    state
        .deep_link_listener_ready
        .store(true, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut guard) = state.startup_deep_links.lock() {
        std::mem::take(&mut *guard)
    } else {
        Vec::new()
    }
}

#[tauri::command(async)]
pub fn save_coordinates(mut config: SolderConfig) -> Result<String, String> {
    config.coalesce_legacy_docs_paths();
    if config.external_protocol_handlers.is_none() {
        config.external_protocol_handlers = get_global_config().external_protocol_handlers;
    }
    validate_solder_config_paths(&config)?;
    normalize_solder_config(&mut config, true);
    validate_solder_config_paths(&config)?;
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;

    let config_path = get_config_path();
    if let Ok(mut guard) = global_config_cache().write() {
        *guard = None;
    }
    for ws in &config.workspaces {
        for raw_dir in [ws.mods_path.trim(), ws.vault_path.trim()] {
            if raw_dir.is_empty() || raw_dir.eq_ignore_ascii_case("web") {
                continue;
            }
            let p = std::path::Path::new(raw_dir);
            if !p.exists() && p.parent().map_or(false, |par| par.is_dir()) {
                let _ = fs::create_dir_all(p);
            }
        }
    }
    crate::utils::atomic_write_bytes(&config_path, json.as_bytes())?;
    let new_mtime = fs::metadata(&config_path).ok().and_then(|m| m.modified().ok());
    if let Ok(mut guard) = global_config_cache().write() {
        *guard = Some((config_path, new_mtime, config.clone()));
    }

    // Enforce backup storage capacity cap asynchronously whenever workspace settings are saved
    let workspaces_for_cap = config.workspaces.clone();
    std::thread::spawn(move || {
        for ws in &workspaces_for_cap {
            if ws.vault_capacity_gb.unwrap_or(0) > 0 {
                crate::utils::enforce_workspace_backup_capacity(ws);
            }
        }
    });

    Ok("backend_locked".into())
}

#[tauri::command]
pub async fn auto_detect_paths(
    state: tauri::State<'_, AppState>,
    live_path_hint: Option<String>,
) -> Result<serde_json::Value, String> {
    let game_schema = state
        .active_schema
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();

    tauri::async_runtime::spawn_blocking(move || {
        let mut live_path = String::new();
        let mut mods_path = String::new();
        let mut docs_path = String::new();
        let mut vault_path = String::new();
        let mut detected_source = String::new();
        let mut mods_will_create = false;

        let hint_clean = live_path_hint
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let steam_resolution =
            crate::game_logic::resolve_steam_app_and_proton_prefix(&game_schema, hint_clean.as_deref());
        let mut discovered_proton_user = steam_resolution
            .as_ref()
            .and_then(|r| r.compatdata_pfx_user_dir.clone());
        let mut discovered_app_id = steam_resolution.as_ref().map(|r| r.app_id.clone());

        if let Some(ref hint) = hint_clean {
            let hint_path = std::path::Path::new(hint);
            if hint_path.exists() {
                let engine_root = crate::game_logic::resolve_game_engine_root(hint, &game_schema);
                live_path = if engine_root.is_dir() {
                    engine_root.to_string_lossy().to_string()
                } else {
                    hint.clone()
                };
                detected_source = "manual_anchor".to_string();
                if discovered_proton_user.is_none() {
                    discovered_proton_user =
                        crate::game_logic::extract_proton_user_dir_from_path(&live_path);
                }
            }
        }

        if live_path.is_empty() {
            if let Some(hit) = crate::storefront_discovery::discover_game_install(&game_schema) {
                let raw_hit = hit.install_dir.to_string_lossy().to_string();
                let engine_root =
                    crate::game_logic::resolve_game_engine_root(&raw_hit, &game_schema);
                live_path = if engine_root.is_dir() {
                    engine_root.to_string_lossy().to_string()
                } else {
                    raw_hit
                };
                detected_source = hit.source;
                if discovered_proton_user.is_none() {
                    discovered_proton_user = hit.proton_user_dir;
                }
                if discovered_app_id.is_none() {
                    discovered_app_id = hit.app_id;
                }
            }
        }

        let mut search_paths = if let Some(schema) = &game_schema {
            if cfg!(target_os = "linux") {
                let mut list = schema.paths.auto_scan_paths_linux.clone();
                for wp in &schema.paths.auto_scan_paths_windows {
                    if !list.contains(wp) {
                        list.push(wp.clone());
                    }
                }
                list
            } else if cfg!(target_os = "macos") {
                let mut list = schema.paths.auto_scan_paths_mac.clone();
                for wp in &schema.paths.auto_scan_paths_windows {
                    if !list.contains(wp) {
                        list.push(wp.clone());
                    }
                }
                list
            } else {
                schema.paths.auto_scan_paths_windows.clone()
            }
        } else {
            vec![]
        };

        if let Some(ref res) = steam_resolution {
            if let Some(ref install_dir) = res.install_dir {
                let install_str = install_dir.to_string_lossy().to_string();
                if !search_paths.contains(&install_str) {
                    search_paths.insert(0, install_str);
                }
            }
        }

        // Expand Steam library roots from libraryfolders.vdf for any steamapps/common/<Folder> targets
        let steam_libs = crate::game_logic::discover_steam_libraries();
        if !steam_libs.is_empty() {
            let mut extra_steam_paths = Vec::new();
            for raw_p in &search_paths {
                let norm = raw_p.replace('\\', "/");
                if let Some(idx) = norm.to_lowercase().find("steamapps/common/") {
                    let rel_after_common = &norm[idx + "steamapps/common/".len()..];
                    if !rel_after_common.is_empty() {
                        for lib in &steam_libs {
                            let candidate = lib
                                .join("steamapps")
                                .join("common")
                                .join(rel_after_common)
                                .to_string_lossy()
                                .to_string();
                            if !search_paths.contains(&candidate)
                                && !extra_steam_paths.contains(&candidate)
                            {
                                extra_steam_paths.push(candidate);
                            }
                        }
                    }
                }
            }
            search_paths.extend(extra_steam_paths);
        }

        if cfg!(target_os = "macos") {
            if let Some(schema) = &game_schema {
                if let Ok(volumes) = std::fs::read_dir("/Volumes") {
                    for vol in volumes.flatten() {
                        let vol_path = vol.path();
                        if vol_path.is_dir() {
                            for exe_name in &schema.executable_names {
                                if exe_name.ends_with(".app") {
                                    let candidate =
                                        vol_path.join(exe_name).to_string_lossy().to_string();
                                    if !search_paths.contains(&candidate) {
                                        search_paths.push(candidate);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if live_path.is_empty() {
            for raw_p in search_paths {
                let expanded_p =
                    crate::game_logic::expand_schema_path_for_os(&raw_p, &game_schema, None);
                let p_path = std::path::Path::new(&expanded_p);
                if p_path.exists() {
                    let has_exe = game_schema
                        .as_ref()
                        .map(|s| {
                            s.executable_names.is_empty()
                                || crate::game_logic::resolve_executable_path(&expanded_p, &game_schema)
                                    .is_some()
                        })
                        .unwrap_or(true);
                    if has_exe {
                        let engine_root =
                            crate::game_logic::resolve_game_engine_root(&expanded_p, &game_schema);
                        live_path = if engine_root.is_dir() {
                            engine_root.to_string_lossy().to_string()
                        } else {
                            expanded_p
                        };
                        detected_source = "schema_scan".to_string();
                        break;
                    }
                }
            }
        }

        if hint_clean.is_none() {
            if let Some(default_mods) = crate::game_logic::get_default_mods_folder(&game_schema) {
                if default_mods.exists() {
                    mods_path = default_mods.to_string_lossy().to_string();
                }
            }
        }

        let default_mod_raw = game_schema
            .as_ref()
            .map(|s| crate::game_logic::select_os_default_mod_dir(&s.paths).to_string())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_default();

        if mods_path.is_empty() && !default_mod_raw.is_empty() {
            let expanded_mod = crate::game_logic::expand_schema_path_for_os(
                &default_mod_raw,
                &game_schema,
                if live_path.is_empty() {
                    None
                } else {
                    Some(&live_path)
                },
            );

            // If live_path is anchored (Steam/GOG/Epic/Manual) and default_mod_dir points under a game install folder,
            // derive mods_path relative to the discovered engine_root even if Mods/ does not exist yet!
            if !live_path.is_empty() {
                let engine_root =
                    crate::game_logic::resolve_game_engine_root(&live_path, &game_schema);
                let norm_raw = default_mod_raw.replace('\\', "/");
                if norm_raw == "." {
                    mods_path = engine_root.to_string_lossy().to_string();
                } else if !norm_raw.contains('%') && !norm_raw.starts_with("~/") {
                    if let Some(idx) = norm_raw.to_lowercase().find("steamapps/common/") {
                        let after_common = &norm_raw[idx + "steamapps/common/".len()..];
                        if let Some(slash_idx) = after_common.find('/') {
                            let rel_under_game = &after_common[slash_idx + 1..];
                            let derived = engine_root.join(rel_under_game);
                            if derived.exists() || engine_root.is_dir() {
                                mods_will_create = !derived.exists();
                                mods_path = derived.to_string_lossy().to_string();
                            }
                        }
                    } else if let Some(ref s) = game_schema {
                        let folder_match = s
                            .install_folder_names
                            .as_ref()
                            .and_then(|v| v.iter().find_map(|f| {
                                let pat = format!("/{}/", f.to_lowercase());
                                norm_raw.to_lowercase().find(&pat).map(|pos| pos + pat.len())
                            }));
                        if let Some(start_idx) = folder_match {
                            let rel_under_game = &norm_raw[start_idx..];
                            if !rel_under_game.is_empty() {
                                let derived = engine_root.join(rel_under_game);
                                if derived.exists() || engine_root.is_dir() {
                                    mods_will_create = !derived.exists();
                                    mods_path = derived.to_string_lossy().to_string();
                                }
                            }
                        }
                    }
                }
            }

            let exp_path = std::path::Path::new(&expanded_mod);
            if mods_path.is_empty() && exp_path.is_absolute() && exp_path.exists() {
                mods_path = exp_path.to_string_lossy().to_string();
            } else if mods_path.is_empty() && cfg!(target_os = "linux") {
                if let Some(ref pfx_user) = discovered_proton_user {
                    let norm_mod = default_mod_raw.replace('\\', "/");
                    let rel_mod = if let Some(idx) = norm_mod.to_lowercase().find("documents/") {
                        norm_mod[idx..].to_string()
                    } else if norm_mod.to_lowercase().contains("%localappdata%/") {
                        let tail = norm_mod
                            .split('/')
                            .skip_while(|seg| !seg.to_lowercase().contains("%localappdata%"))
                            .skip(1)
                            .collect::<Vec<_>>()
                            .join("/");
                        format!("AppData/Local/{}", tail)
                    } else {
                        format!("Documents/{}", norm_mod.trim_start_matches('/'))
                    };
                    let candidate = pfx_user.join(&rel_mod);
                    if candidate.exists() || candidate.parent().map_or(false, |p| p.is_dir()) {
                        mods_will_create = !candidate.exists();
                        mods_path = candidate.to_string_lossy().to_string();
                    }
                }
            }
            if mods_path.is_empty() {
                if exp_path.is_absolute()
                    && exp_path.parent().map_or(false, |par| par.is_dir())
                {
                    mods_will_create = !exp_path.exists();
                    mods_path = exp_path.to_string_lossy().to_string();
                } else if let Ok(profile) =
                    std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME"))
                {
                    let docs = std::path::Path::new(&profile);
                    let user_mods = docs.join(&expanded_mod);
                    if user_mods.exists()
                        || user_mods.parent().map_or(false, |par| par.is_dir())
                    {
                        mods_will_create = !user_mods.exists();
                        mods_path = user_mods.to_string_lossy().to_string();
                    }
                }
            }
            if mods_path.is_empty() && !live_path.is_empty() {
                let engine_root =
                    crate::game_logic::resolve_game_engine_root(&live_path, &game_schema);
                let engine_mods = engine_root.join(&expanded_mod);
                if engine_mods.exists()
                    || engine_mods.parent().map_or(false, |par| par.is_dir())
                {
                    mods_will_create = !engine_mods.exists();
                    mods_path = engine_mods.to_string_lossy().to_string();
                }
            }
        }

        if let Some(schema) = &game_schema {
            if let Some(raw_user_data) = crate::game_logic::select_os_user_data_dir(&schema.paths) {
                let expanded_ud = crate::game_logic::expand_schema_path_for_os(
                    raw_user_data,
                    &game_schema,
                    if !live_path.is_empty() {
                        Some(&live_path)
                    } else if !mods_path.is_empty() {
                        Some(&mods_path)
                    } else {
                        None
                    },
                );
                let mut ud_path = std::path::PathBuf::from(&expanded_ud);
                if ud_path.is_relative() {
                    if let Some(home) = std::env::var("USERPROFILE")
                        .or_else(|_| std::env::var("HOME"))
                        .ok()
                        .map(std::path::PathBuf::from)
                        .or_else(dirs::home_dir)
                    {
                        ud_path = home.join(ud_path);
                    }
                }
                if ud_path.exists() {
                    docs_path = ud_path.to_string_lossy().to_string();
                } else if cfg!(target_os = "linux") {
                    if let Some(ref pfx_user) = discovered_proton_user {
                        let norm_ud = raw_user_data.replace('\\', "/");
                        if let Some(idx) = norm_ud.to_lowercase().find("documents/") {
                            let cand = pfx_user.join(&norm_ud[idx..]);
                            if cand.exists() {
                                docs_path = cand.to_string_lossy().to_string();
                            }
                        }
                    }
                }
            }
        }

        // Populate a default Vault path if none is configured yet
        let global_cfg = get_global_config();
        let schema_folder = game_schema
            .as_ref()
            .and_then(|s| {
                let gid = s.game_id.trim();
                if !gid.is_empty() && gid != "default_schema" {
                    Some(gid.to_string())
                } else {
                    s.id.clone()
                        .filter(|id| !id.trim().is_empty() && id != "default_schema")
                }
            })
            .or_else(|| global_cfg.active_workspace_id.clone())
            .unwrap_or_else(|| "default_workspace".to_string());

        if let Some(ref master_vault) = global_cfg.vault_path {
            let cleaned =
                strip_spoke_suffix_from_master_vault(master_vault, &global_cfg.workspaces);
            if !cleaned.is_empty() {
                vault_path = cleaned;
            }
        }
        if vault_path.is_empty() {
            if let Some(existing_ws) = global_cfg.workspaces.iter().find(|w| {
                w.id.eq_ignore_ascii_case(&schema_folder)
                    || w.schema_id.eq_ignore_ascii_case(&schema_folder)
            }) {
                if let Some(ref mv) = existing_ws.master_vault_path {
                    let cleaned = strip_spoke_suffix_from_master_vault(mv, &global_cfg.workspaces);
                    if !cleaned.is_empty() {
                        vault_path = cleaned;
                    }
                }
                if vault_path.is_empty() && !existing_ws.vault_path.trim().is_empty() {
                    vault_path = strip_spoke_suffix_from_master_vault(
                        &existing_ws.vault_path,
                        &global_cfg.workspaces,
                    );
                }
            }
        }
        if vault_path.is_empty() {
            vault_path = crate::commands::system::recommended_safe_vault_root();
        }

        let steam_app_id = discovered_app_id
            .or_else(|| crate::game_logic::default_steam_app_id(&game_schema))
            .unwrap_or_default();
        let proton_prefix = discovered_proton_user
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();

        Ok(serde_json::json!({
            "live_path": live_path,
            "mods_path": mods_path,
            "docs_path": docs_path,
            "vault_path": vault_path,
            "master_vault_path": vault_path,
            "steam_app_id": steam_app_id,
            "proton_prefix": proton_prefix,
            "detected_source": detected_source,
            "mods_will_create": mods_will_create
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn sanitize_sandbox_folder_slug(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch.to_ascii_lowercase());
        } else if ch == ' ' || ch == '.' {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "sandbox_rig".to_string()
    } else if trimmed.starts_with("sandbox_") {
        trimmed
    } else {
        format!("sandbox_{}", trimmed)
    }
}

fn sanitize_relative_schema_subpath(raw: &str) -> Option<PathBuf> {
    let clean = raw
        .trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    if clean.is_empty() {
        return None;
    }
    let mut out = PathBuf::new();
    for seg in clean.split('/').filter(|s| !s.trim().is_empty()) {
        if seg == "." || seg == ".." || seg.contains(':') {
            return None;
        }
        let wildcard_replaced = if seg == "*" || seg.contains('*') {
            "Profile_01"
        } else {
            seg.trim()
        };
        if !crate::utils::is_safe_single_node_component(wildcard_replaced) {
            return None;
        }
        out.push(wildcard_replaced);
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

pub fn provision_local_sandbox_mock_rig_sync(
    workspace_id: &str,
    schema: &crate::schema::GameSchema,
    master_vault_hint: Option<&str>,
) -> Result<serde_json::Value, String> {
    let safe_ws_id = sanitize_sandbox_folder_slug(workspace_id);
    let global_cfg = get_global_config();

    let raw_mv = master_vault_hint
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("web"))
        .map(str::to_string)
        .or_else(|| {
            global_cfg
                .vault_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("web"))
                .map(str::to_string)
        })
        .unwrap_or_else(crate::commands::system::recommended_safe_vault_root);

    let cleaned_mv = strip_spoke_suffix_from_master_vault(&raw_mv, &global_cfg.workspaces);
    let mv_path = PathBuf::from(if cleaned_mv.is_empty() { &raw_mv } else { &cleaned_mv });
    fs::create_dir_all(&mv_path).map_err(|e| format!("Failed to create Master Vault root: {}", e))?;

    let vault_path = resolve_spoke_vault_subdir(&mv_path, &safe_ws_id);
    fs::create_dir_all(vault_path.join("Mods"))
        .map_err(|e| format!("Failed to create isolated Sandbox Vault: {}", e))?;

    // Place mock game/mods/user-data folders in a sibling `Sanctuary_Mock_Rigs/<safe_ws_id>` directory
    // on the exact same physical volume as `mv_path` so 0-byte hardlinks/symlinks work natively
    // while strictly honoring `validate_workspace_coordinate_isolation` (zero overlap with Vault).
    let rig_parent_base = mv_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Unable to resolve safe parent directory for Mock Sandbox Rig.".to_string())?;

    let rig_root = rig_parent_base.join("Sanctuary_Mock_Rigs").join(&safe_ws_id);
    let live_dir = rig_root.join("MockGame");
    let docs_dir = rig_root.join("MockUserData");
    let samples_dir = rig_root.join("Sample_Test_Files");
    fs::create_dir_all(&live_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&docs_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&samples_dir).map_err(|e| e.to_string())?;

    // 1. Mock engine binary + version marker derived from GameSchema
    let exe_parent = schema
        .paths
        .executable_subdir
        .as_deref()
        .and_then(sanitize_relative_schema_subpath)
        .map(|sub| live_dir.join(sub))
        .unwrap_or_else(|| live_dir.clone());
    fs::create_dir_all(&exe_parent).map_err(|e| e.to_string())?;
    let exe_leaf = schema
        .executable_names
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty() && crate::utils::is_safe_single_node_component(s))
        .unwrap_or("MockEngine.bin");
    let mock_exe_path = exe_parent.join(exe_leaf);
    if !mock_exe_path.exists() {
        let _ = fs::write(&mock_exe_path, b"SANCTUARY_MOCK_ENGINE_BINARY_V1\n");
    }
    let version_marker = live_dir.join("version.txt");
    if !version_marker.exists() {
        let _ = fs::write(&version_marker, b"1.0.0\n");
    }

    // 2. Anti-Cheat & Required Framework markers from GameSchema so preflight shields work live
    if let Some(ref ac) = schema.anticheat_guard {
        if let Some(first_detect) = ac
            .detect_paths
            .iter()
            .filter_map(|p| sanitize_relative_schema_subpath(p))
            .next()
        {
            let target = live_dir.join(first_detect);
            if target.extension().is_some() {
                if let Some(par) = target.parent() {
                    let _ = fs::create_dir_all(par);
                }
                if !target.exists() {
                    let _ = fs::write(&target, b"MOCK_ANTICHEAT_MARKER");
                }
            } else {
                let _ = fs::create_dir_all(&target);
            }
        }
    }
    if let Some(ref fws) = schema.required_frameworks {
        for fw in fws {
            if let Some(first_fw_path) = fw
                .detect_any_paths
                .iter()
                .filter_map(|p| sanitize_relative_schema_subpath(p))
                .next()
            {
                let target = live_dir.join(first_fw_path);
                if let Some(par) = target.parent() {
                    let _ = fs::create_dir_all(par);
                }
                if !target.exists() {
                    let _ = fs::write(&target, b"MOCK_REQUIRED_FRAMEWORK_MARKER");
                }
            }
        }
    }

    // 3. Resolve Active Mods directory (shared-with-vanilla subfolder vs dedicated MockMods)
    let shared_with_vanilla = schema
        .constraints
        .as_ref()
        .and_then(|c| c.mods_dir_is_shared_with_vanilla)
        .unwrap_or(false);
    let mods_dir = if shared_with_vanilla {
        let leaf = schema
            .paths
            .default_mod_dir_windows
            .replace('\\', "/")
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .map(str::trim)
            .filter(|s| {
                !s.is_empty()
                    && !s.contains('%')
                    && !s.contains(':')
                    && crate::utils::is_safe_single_node_component(s)
                    && !schema
                        .install_folder_names
                        .as_ref()
                        .map_or(false, |names| names.iter().any(|n| n.eq_ignore_ascii_case(s)))
            })
            .map(PathBuf::from);
        match leaf {
            Some(sub) => live_dir.join(sub),
            None => live_dir.clone(),
        }
    } else {
        rig_root.join("MockMods")
    };
    fs::create_dir_all(&mods_dir).map_err(|e| e.to_string())?;

    // 4. Seed vanilla structured-merge base files when `preserve_vanilla_base` is enabled
    if let Some(merges) = schema
        .deployment
        .as_ref()
        .and_then(|d| d.structured_merges.as_ref())
    {
        for rule in merges {
            if let Some(rel_sub) = sanitize_relative_schema_subpath(&rule.target_rel_path) {
                let root_dir = match rule.target_root.trim().to_ascii_lowercase().as_str() {
                    "live_path" | "game" | "engine" => &live_dir,
                    "docs_path" | "documents" | "user_data" => &docs_dir,
                    _ => &mods_dir,
                };
                let target_file = root_dir.join(&rel_sub);
                if let Some(par) = target_file.parent() {
                    let _ = fs::create_dir_all(par);
                }
                if !target_file.exists() {
                    let fmt = rule.format.trim().to_ascii_lowercase();
                    let base_content = if fmt.starts_with("xml") {
                        let tag = rule
                            .collection_tag
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or("Items");
                        format!(
                            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Root>\n  <{}>\n    <Item>vanilla_base_entry</Item>\n  </{}>\n</Root>\n",
                            tag, tag
                        )
                    } else if fmt.starts_with("json") {
                        "{\n  \"vanilla_base\": true\n}\n".to_string()
                    } else {
                        "[Vanilla]\nBaseEntry=1\n".to_string()
                    };
                    let _ = fs::write(&target_file, base_content.as_bytes());
                }
            }
        }
    }

    // 5. Seed Save Airgap / Time Capsule world-state targets inside MockUserData
    if let Some(ref tc) = schema.time_capsule {
        let mut seeded_any = false;
        if let Some(ref airgap_targets) = tc.save_airgap_targets {
            for raw_t in airgap_targets {
                if let Some(sub) = sanitize_relative_schema_subpath(raw_t) {
                    let save_dir = docs_dir.join(sub);
                    let _ = fs::create_dir_all(&save_dir);
                    let baseline_save = save_dir.join("BaselineSave_01.sav");
                    if !baseline_save.exists() {
                        let _ = fs::write(&baseline_save, b"SANCTUARY_MOCK_BASELINE_SAVE_SLOT");
                    }
                    seeded_any = true;
                }
            }
        }
        if !seeded_any {
            for wt in &tc.world_state_targets {
                if let Some(sub) = sanitize_relative_schema_subpath(&wt.path) {
                    let save_dir = docs_dir.join(sub);
                    let _ = fs::create_dir_all(&save_dir);
                    let baseline_save = save_dir.join("BaselineSave_01.sav");
                    if !baseline_save.exists() {
                        let _ = fs::write(&baseline_save, b"SANCTUARY_MOCK_BASELINE_SAVE_SLOT");
                    }
                }
            }
        }
    }

    // 6. Generate ready-to-drop sample mod files derived dynamically from `schema`
    let primary_ext = schema
        .extensions
        .supported
        .iter()
        .map(|s| s.trim())
        .find(|s| {
            !s.is_empty()
                && !crate::utils::is_blocked_deployable_os_executable(std::path::Path::new(&format!(
                    "sample{}",
                    if s.starts_with('.') {
                        s.to_string()
                    } else {
                        format!(".{}", s)
                    }
                )))
        })
        .map(|s| {
            if s.starts_with('.') {
                s.to_string()
            } else {
                format!(".{}", s)
            }
        })
        .unwrap_or_else(|| ".dat".to_string());

    let sample_mod_a = samples_dir.join(format!("01_Sample_Core_Overhaul{}", primary_ext));
    if !sample_mod_a.exists() {
        let _ = fs::write(&sample_mod_a, b"SANCTUARY_SAMPLE_MOD_ALPHA_PAYLOAD");
    }
    let sample_mod_b = samples_dir.join(format!("02_Sample_Gameplay_Tweak{}", primary_ext));
    if !sample_mod_b.exists() {
        let _ = fs::write(&sample_mod_b, b"SANCTUARY_SAMPLE_MOD_BETA_PAYLOAD");
    }

    if let Some(first_route) = schema
        .install_routes
        .as_ref()
        .and_then(|routes| routes.iter().find(|r| !r.extensions.is_empty()))
    {
        if let Some(r_ext_raw) = first_route.extensions.first() {
            let r_ext = if r_ext_raw.starts_with('.') {
                r_ext_raw.clone()
            } else {
                format!(".{}", r_ext_raw)
            };
            if !crate::utils::is_blocked_deployable_os_executable(std::path::Path::new(&format!(
                "route{}",
                r_ext
            ))) {
                let route_sample_dir = if let Some(fm) = first_route
                    .folder_match
                    .as_deref()
                    .and_then(sanitize_relative_schema_subpath)
                {
                    let nested = samples_dir.join("03_MultiRoot_Route_Sample").join(fm);
                    let _ = fs::create_dir_all(&nested);
                    nested
                } else {
                    samples_dir.clone()
                };
                let route_sample = route_sample_dir.join(format!("03_Routed_Addon{}", r_ext));
                if !route_sample.exists() {
                    let _ = fs::write(&route_sample, b"SANCTUARY_SAMPLE_ROUTED_ADDON");
                }
            }
        }
    }

    let guide_txt = format!(
        "SANCTUARY OS — OFFLINE SANDBOX QUICK TEST GUIDE ({title})\r\n\
===================================================================\r\n\r\n\
Everything in this folder is 100% isolated from your real games!\r\n\r\n\
Mock Coordinates Configured Automatically:\r\n\
  - Mock Game Root   : {live}\r\n\
  - Active Mods Root : {mods}\r\n\
  - User Saves/Data  : {docs}\r\n\
  - Isolated Vault   : {vault}\r\n\r\n\
How to Test Right Now (30 Seconds):\r\n\
  1. Drag the sample files from this folder directly onto Sanctuary OS.\r\n\
  2. Open 'Blueprints', toggle the imported items ON, and click 'Equip' (or 'Deploy').\r\n\
  3. Open 'System Telemetry' (top-right health badge) to inspect Engine Preflight,\r\n\
     Anti-Cheat Interlock / 1-Click Disarm to Pure Vanilla, and Symlink status.\r\n\
  4. Open 'Conflict Radar' or 'Time Capsule' to test sweeps and instant snapshots.\r\n",
        title = if schema.display_name.trim().is_empty() {
            &safe_ws_id
        } else {
            schema.display_name.trim()
        },
        live = live_dir.to_string_lossy(),
        mods = mods_dir.to_string_lossy(),
        docs = docs_dir.to_string_lossy(),
        vault = vault_path.to_string_lossy(),
    );
    let _ = fs::write(samples_dir.join("HOW_TO_TEST.txt"), guide_txt.as_bytes());

    // 7. Capture Clean Vanilla Baseline immediately so Disarm & Shared-Root guards are armed
    let _ = crate::commands::game_info::capture_or_verify_vanilla_baseline_sync(
        &live_dir.to_string_lossy(),
        &vault_path.to_string_lossy(),
        None,
        &Some(schema.clone()),
        false,
    );

    Ok(serde_json::json!({
        "master_vault_path": mv_path.to_string_lossy().to_string(),
        "vault_path": vault_path.to_string_lossy().to_string(),
        "live_path": live_dir.to_string_lossy().to_string(),
        "mods_path": mods_dir.to_string_lossy().to_string(),
        "docs_path": docs_dir.to_string_lossy().to_string(),
        "sample_files_dir": samples_dir.to_string_lossy().to_string(),
        "rig_root": rig_root.to_string_lossy().to_string(),
    }))
}

#[tauri::command(async)]
pub fn provision_local_sandbox_mock_rig(
    workspace_id: String,
    schema: crate::schema::GameSchema,
    master_vault_hint: Option<String>,
) -> Result<serde_json::Value, String> {
    provision_local_sandbox_mock_rig_sync(&workspace_id, &schema, master_vault_hint.as_deref())
}

#[tauri::command(async)]
pub fn launch_windows_sandbox_smoke_lab(offline: Option<bool>) -> Result<String, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = offline;
        Err("Windows Sandbox (.wsb) is only available on Windows 10/11 Pro, Enterprise, or Education.".to_string())
    }
    #[cfg(target_os = "windows")]
    {
        let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        let wsb_exe = PathBuf::from(&sys_root)
            .join("System32")
            .join("WindowsSandbox.exe");
        if !wsb_exe.is_file() {
            return Err(
                "Windows Sandbox is not enabled yet on this PC. Press Win + R, run 'optionalfeatures.exe', check 'Windows Sandbox', click OK, and restart Windows once.".to_string(),
            );
        }

        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("scripts/sandbox/launch-windows-sandbox.ps1"));
            candidates.push(cwd.join("../scripts/sandbox/launch-windows-sandbox.ps1"));
            candidates.push(cwd.join("sanctuary-os/scripts/sandbox/launch-windows-sandbox.ps1"));
        }
        let compile_manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        candidates.push(compile_manifest_dir.join("../scripts/sandbox/launch-windows-sandbox.ps1"));

        let script_path = candidates
            .into_iter()
            .find(|p| p.is_file())
            .ok_or_else(|| {
                "Could not locate 'scripts/sandbox/launch-windows-sandbox.ps1' in the workspace.".to_string()
            })?;

        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &script_path.to_string_lossy(),
        ]);
        if let Ok(curr_exe) = std::env::current_exe() {
            if curr_exe.is_file() {
                cmd.arg("-BinaryOrInstallerPath");
                cmd.arg(curr_exe.to_string_lossy().to_string());
            }
        }
        if offline == Some(true) {
            cmd.arg("-Offline");
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to launch Windows Sandbox script: {}", e))?;

        Ok(script_path.to_string_lossy().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_solder_config_deserializes_both_docs_path_and_user_data_path_and_isolates_sandboxes() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_state_ops_test_{}",
            uuid::Uuid::new_v4()
        ));
        let master_vault = base.join("MasterVault");
        let live_game = base.join("LiveGame");
        let live_mods = base.join("LiveMods");
        let live_docs = base.join("LiveDocs");
        fs::create_dir_all(&master_vault).unwrap();
        fs::create_dir_all(&live_game).unwrap();
        fs::create_dir_all(&live_mods).unwrap();
        fs::create_dir_all(&live_docs).unwrap();

        let payload = serde_json::json!({
            "active_workspace_id": "sandbox_engine_a",
            "vault_path": master_vault.to_string_lossy(),
            "docs_path": live_docs.to_string_lossy(),
            "user_data_path": live_docs.to_string_lossy(),
            "workspaces": [
                {
                    "id": "engine_a",
                    "name": "Live Engine A",
                    "schema_id": "engine_a",
                    "live_path": live_game.to_string_lossy(),
                    "mods_path": live_mods.to_string_lossy(),
                    "docs_path": live_docs.to_string_lossy(),
                    "user_data_path": live_docs.to_string_lossy(),
                    "vault_path": master_vault.join("engine_a").to_string_lossy()
                },
                {
                    "id": "sandbox_engine_a",
                    "name": "Engine A (Sandbox)",
                    "schema_id": "engine_a",
                    "is_local_sandbox": true,
                    "live_path": "",
                    "mods_path": "",
                    "user_data_path": live_docs.to_string_lossy(),
                    "vault_path": ""
                }
            ]
        });

        let mut cfg: SolderConfig =
            serde_json::from_value(payload).expect("must accept both docs_path and user_data_path");
        normalize_solder_config(&mut cfg, false);

        assert_eq!(
            cfg.workspaces[0].docs_path.as_deref(),
            Some(live_docs.to_string_lossy().as_ref())
        );
        assert_eq!(
            cfg.workspaces[1].docs_path.as_deref(),
            Some(live_docs.to_string_lossy().as_ref())
        );
        // Live spoke keeps <MasterVault>/engine_a while Offline Sandbox stays isolated at <MasterVault>/sandbox_engine_a!
        assert_eq!(
            PathBuf::from(&cfg.workspaces[0].vault_path),
            master_vault.join("engine_a")
        );
        assert_eq!(
            PathBuf::from(&cfg.workspaces[1].vault_path),
            master_vault.join("sandbox_engine_a")
        );

        // Also verify mock rig provisioning produces isolated, valid coordinates
        let synth_schema: crate::schema::GameSchema = serde_json::from_value(serde_json::json!({
            "schema_version": 1,
            "game_id": "engine_a",
            "display_name": "Synthetic Engine A",
            "executable_names": ["EngineA.bin"],
            "extensions": { "supported": [".modpkg"] },
            "constraints": { "mods_dir_is_shared_with_vanilla": false },
            "time_capsule": { "save_airgap_targets": ["Profiles/*"] }
        }))
        .unwrap();

        let rig = provision_local_sandbox_mock_rig_sync(
            "sandbox_engine_a",
            &synth_schema,
            Some(&master_vault.to_string_lossy()),
        )
        .expect("mock rig provisioning must succeed");

        let ws_rig = WorkspaceConfig {
            id: "sandbox_engine_a".into(),
            name: "Synthetic Engine A (Sandbox)".into(),
            schema_id: "engine_a".into(),
            live_path: rig["live_path"].as_str().unwrap().into(),
            mods_path: rig["mods_path"].as_str().unwrap().into(),
            docs_path: Some(rig["docs_path"].as_str().unwrap().into()),
            vault_path: rig["vault_path"].as_str().unwrap().into(),
            master_vault_path: Some(rig["master_vault_path"].as_str().unwrap().into()),
            is_local_sandbox: Some(true),
            ..WorkspaceConfig::default()
        };
        validate_workspace_coordinate_isolation(&ws_rig)
            .expect("mock rig coordinates must strictly pass Vault isolation");
        assert!(PathBuf::from(rig["sample_files_dir"].as_str().unwrap())
            .join("HOW_TO_TEST.txt")
            .is_file());

        let _ = crate::utils::remove_dir_all_clearing_readonly(&base);
    }
}
