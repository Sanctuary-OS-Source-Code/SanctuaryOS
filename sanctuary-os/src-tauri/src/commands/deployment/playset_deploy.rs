use crate::commands::state_ops::*;
use crate::state::*;
use crate::utils::*;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use super::airgap_journal::*;
use super::differential_vfs::{
    plan_structure_nodes_with_routes, reconcile_routed_deployment,
    reconcile_vfs_deployment_with_live_root, DeploymentPlan,
};

pub fn cleanup_routed_links(vault_path: &str) {
    if vault_path.trim().is_empty() {
        return;
    }
    let mut records_all: Vec<RoutedFileRecord> = Vec::new();
    let mut json_payloads = Vec::new();
    if let Some((raw, _)) = crate::utils::get_vault_kv(vault_path, "routed_links") {
        json_payloads.push(raw);
        crate::utils::delete_vault_kv(vault_path, "routed_links");
    }
    let manifest_file = PathBuf::from(vault_path).join(".sanctuary_routed_links.json");
    if manifest_file.exists() {
        if let Ok(content) = std::fs::read_to_string(&manifest_file) {
            json_payloads.push(content);
        }
        let _ = std::fs::remove_file(&manifest_file);
    }
    for content in json_payloads {
        if let Ok(records) = serde_json::from_str::<Vec<RoutedFileRecord>>(&content) {
            records_all.extend(records);
        }
    }

    let wal_file = PathBuf::from(vault_path).join(".sanctuary_routed_links.jsonl");
    if wal_file.exists() {
        if let Ok(wal_content) = std::fs::read_to_string(&wal_file) {
            for line in wal_content.lines() {
                if let Ok(rec) = serde_json::from_str::<RoutedFileRecord>(line.trim()) {
                    if !records_all.iter().any(|r| r.target_path == rec.target_path) {
                        records_all.push(rec);
                    }
                }
            }
        }
        let _ = std::fs::remove_file(&wal_file);
    }

    for rec in records_all {
        let target = PathBuf::from(&rec.target_path);
        if target.exists() || std::fs::symlink_metadata(&target).is_ok() {
            let _ = crate::utils::remove_file_clearing_readonly(&target);
        }
        if let Some(bak_str) = rec.backup_path {
            let bak = PathBuf::from(&bak_str);
            if bak.exists() {
                let _ = std::fs::rename(&bak, &target);
            }
        } else {
            crate::utils::restore_vanilla_backup_if_present(&target);
        }
    }
}

fn resolve_route_for_file_direct(
    source: &Path,
    rel_hint: &str,
    routes: &[crate::schema::SchemaInstallRoute],
    live_root: &Path,
    docs_root: &Path,
    mods_dir: &Path,
) -> Option<(PathBuf, PathBuf, bool, bool)> {
    if source.is_dir()
        || routes.is_empty()
        || crate::utils::is_blocked_deployable_os_executable(source)
    {
        return None;
    }
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| format!(".{}", s.to_lowercase()))
        .unwrap_or_default();
    let fname_lower = source
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_lowercase();
    let rel_norm = rel_hint.replace('\\', "/");
    let rel_trimmed = rel_norm.trim_matches('/');

    for route in routes {
        let has_ext = !route.extensions.is_empty();
        let has_names = route
            .file_names
            .as_ref()
            .map_or(false, |names| names.iter().any(|n| !n.trim().is_empty()));
        let clean_fm = route
            .folder_match
            .as_deref()
            .map(|s| s.trim().trim_matches(&['/', '\\'][..]).replace('\\', "/"))
            .filter(|s| !s.is_empty());
        let has_folder = clean_fm.is_some();

        if !has_ext && !has_names && !has_folder {
            continue;
        }

        let ext_matched = has_ext
            && route.extensions.iter().any(|re| {
                let clean = if re.starts_with('.') {
                    re.to_lowercase()
                } else {
                    format!(".{}", re.to_lowercase())
                };
                clean == ext
            });

        let file_name_matched = has_names
            && route
                .file_names
                .as_ref()
                .map(|names| {
                    names
                        .iter()
                        .any(|n| !n.trim().is_empty() && n.trim().eq_ignore_ascii_case(&fname_lower))
                })
                .unwrap_or(false);

        let mut matched_subpath: Option<String> = None;
        let folder_matched = if let Some(fm) = clean_fm {
            let segs: Vec<&str> = rel_trimmed.split('/').filter(|s| !s.is_empty()).collect();
            let fm_segs: Vec<&str> = fm.split('/').filter(|s| !s.is_empty()).collect();
            let mut found_after: Option<String> = None;
            if !fm_segs.is_empty() && segs.len() > fm_segs.len() {
                for start in 0..=(segs.len() - fm_segs.len() - 1) {
                    let window_matches = segs[start..start + fm_segs.len()]
                        .iter()
                        .zip(fm_segs.iter())
                        .all(|(a, b)| a.eq_ignore_ascii_case(b));
                    if window_matches {
                        found_after = Some(segs[start + fm_segs.len()..].join("/"));
                        break;
                    }
                }
            }
            if let Some(after) = found_after {
                matched_subpath = Some(after);
                true
            } else {
                false
            }
        } else {
            false
        };

        if (!has_ext || ext_matched)
            && (!has_names || file_name_matched)
            && (!has_folder || folder_matched)
        {
            let base_root = match route.target_root.to_lowercase().as_str() {
                "live_path" | "engine" | "game" => live_root,
                "docs_path" | "documents" | "docs" | "user_data" => docs_root,
                _ => mods_dir,
            };
            if base_root.as_os_str().is_empty() {
                continue;
            }
            let target_dir = if route.target_subdir.trim().is_empty() {
                base_root.to_path_buf()
            } else {
                crate::utils::resolve_case_insensitive_path(base_root, &route.target_subdir)
            };

            let raw_leaf = source.file_name()?.to_string_lossy().to_string();
            let rel_dest = if let Some(sub) = matched_subpath.filter(|s| !s.is_empty()) {
                sub
            } else if let Some(sep) = route
                .flatten_parent_prefix_separator
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                if !raw_leaf.contains(sep) {
                    let rel_segs: Vec<&str> =
                        rel_trimmed.split('/').filter(|s| !s.is_empty()).collect();
                    let parent_seg_opt = if rel_segs.len() >= 2 {
                        Some(rel_segs[rel_segs.len() - 2].to_string())
                    } else {
                        source
                            .parent()
                            .and_then(|p| p.file_name())
                            .and_then(|n| n.to_str())
                            .map(|s| s.to_string())
                    };
                    let should_prefix = parent_seg_opt.as_deref().map_or(false, |pseg| {
                        let p_low = pseg.to_ascii_lowercase();
                        match route.flatten_parent_prefixes.as_ref() {
                            Some(prefixes) if !prefixes.is_empty() => prefixes
                                .iter()
                                .map(|px| px.trim().to_ascii_lowercase())
                                .filter(|px| !px.is_empty())
                                .any(|px| p_low.starts_with(&px)),
                            _ => false,
                        }
                    });
                    if let (true, Some(pseg)) = (should_prefix, parent_seg_opt) {
                        format!("{}{}{}", pseg, sep, raw_leaf)
                    } else {
                        raw_leaf
                    }
                } else {
                    raw_leaf
                }
            } else {
                raw_leaf
            };
            let rel_dest_path = Path::new(&rel_dest);
            if !rel_dest_path
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
            {
                continue;
            }

            let target_file = crate::utils::resolve_case_insensitive_path(&target_dir, &rel_dest);
            let allowed_roots = [base_root.to_path_buf()];
            if crate::utils::ensure_strict_descendant_of_roots(&target_file, &allowed_roots)
                .is_err()
                || !crate::utils::is_safe_user_file_path(&target_file)
            {
                continue;
            }

            return Some((
                target_file,
                base_root.to_path_buf(),
                route.preserve_vanilla.unwrap_or(true),
                route.apply_load_order_prefix.unwrap_or(false),
            ));
        }
    }
    None
}

pub fn resolve_route_for_file(
    source: &Path,
    rel_hint: &str,
    routes: &[crate::schema::SchemaInstallRoute],
    live_root: &Path,
    docs_root: &Path,
    mods_dir: &Path,
) -> Option<(PathBuf, PathBuf, bool, bool)> {
    if let Some(direct) =
        resolve_route_for_file_direct(source, rel_hint, routes, live_root, docs_root, mods_dir)
    {
        return Some(direct);
    }

    // Universal same-stem companion config sibling routing (e.g. `Plugin.ini` / `Plugin.toml` beside `Plugin.dll` / `Plugin.asi`)
    let ext_low = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(
        ext_low.as_str(),
        "ini" | "cfg" | "toml" | "json" | "jsonc" | "xml" | "yaml" | "yml"
    ) {
        return None;
    }
    let stem_low = source
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty())?;
    let parent_dir = source.parent()?;
    let source_leaf = source.file_name()?.to_string_lossy().to_string();
    let rd = std::fs::read_dir(parent_dir).ok()?;

    for entry in rd.flatten().take(64) {
        let sib_path = entry.path();
        if sib_path == source || !sib_path.is_file() {
            continue;
        }
        let sib_stem = sib_path
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if sib_stem != stem_low {
            continue;
        }
        let sib_leaf = match sib_path.file_name().and_then(|n| n.to_str()) {
            Some(l) => l,
            None => continue,
        };
        let sib_rel_hint = match Path::new(rel_hint).parent() {
            Some(p) if !p.as_os_str().is_empty() => {
                format!("{}/{}", p.to_string_lossy().replace('\\', "/"), sib_leaf)
            }
            _ => sib_leaf.to_string(),
        };
        if let Some((sib_target, base_root, preserve_vanilla, apply_pfx)) =
            resolve_route_for_file_direct(
                &sib_path,
                &sib_rel_hint,
                routes,
                live_root,
                docs_root,
                mods_dir,
            )
        {
            if let Some(target_dir) = sib_target.parent() {
                let companion_target =
                    crate::utils::resolve_case_insensitive_path(target_dir, &source_leaf);
                let allowed_roots = [base_root.clone()];
                if crate::utils::ensure_strict_descendant_of_roots(
                    &companion_target,
                    &allowed_roots,
                )
                .is_ok()
                    && crate::utils::is_safe_user_file_path(&companion_target)
                {
                    return Some((companion_target, base_root, preserve_vanilla, apply_pfx));
                }
            }
        }
    }

    None
}

pub fn route_file_if_matched(
    source: &Path,
    rel_hint: &str,
    routes: &[crate::schema::SchemaInstallRoute],
    live_root: &Path,
    docs_root: &Path,
    mods_dir: &Path,
) -> Option<RoutedFileRecord> {
    route_file_with_prefix_if_matched(source, rel_hint, routes, live_root, docs_root, mods_dir, None)
}

pub fn route_file_with_prefix_if_matched(
    source: &Path,
    rel_hint: &str,
    routes: &[crate::schema::SchemaInstallRoute],
    live_root: &Path,
    docs_root: &Path,
    mods_dir: &Path,
    prefix: Option<&str>,
) -> Option<RoutedFileRecord> {
    route_file_with_prefix_and_mode_if_matched(
        source,
        rel_hint,
        routes,
        live_root,
        docs_root,
        mods_dir,
        prefix,
        true,
        false,
    )
}

pub fn route_file_with_prefix_and_mode_if_matched(
    source: &Path,
    rel_hint: &str,
    routes: &[crate::schema::SchemaInstallRoute],
    live_root: &Path,
    docs_root: &Path,
    mods_dir: &Path,
    prefix: Option<&str>,
    allow_write: bool,
    is_mutable_config: bool,
) -> Option<RoutedFileRecord> {
    route_file_with_prefix_and_mode_inner(
        source,
        rel_hint,
        routes,
        live_root,
        docs_root,
        mods_dir,
        prefix,
        allow_write,
        is_mutable_config,
        true,
    )
}

fn route_file_with_prefix_and_mode_inner(
    source: &Path,
    rel_hint: &str,
    routes: &[crate::schema::SchemaInstallRoute],
    live_root: &Path,
    docs_root: &Path,
    mods_dir: &Path,
    prefix: Option<&str>,
    allow_write: bool,
    is_mutable_config: bool,
    check_space_on_copy: bool,
) -> Option<RoutedFileRecord> {
    let (mut target_file, _base_root, preserve_vanilla, apply_prefix) = resolve_route_for_file(
        source,
        rel_hint,
        routes,
        live_root,
        docs_root,
        mods_dir,
    )?;

    if apply_prefix {
        if let (Some(pfx), Some(fname)) = (prefix.filter(|p| !p.is_empty()), target_file.file_name().and_then(|n| n.to_str())) {
            target_file = target_file.with_file_name(format!("{}{}", pfx, fname));
        }
    }

    if let Some(parent_dir) = target_file.parent() {
        let _ = std::fs::create_dir_all(parent_dir);
    }

    let bak_path = PathBuf::from(format!(
        "{}.sanctuary_vanilla_bak",
        target_file.to_string_lossy()
    ));
    let mut recorded_bak: Option<String> = None;

    if target_file.exists() || std::fs::symlink_metadata(&target_file).is_ok() {
        let is_symlink = std::fs::read_link(&target_file).is_ok()
            || std::fs::symlink_metadata(&target_file)
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(false);

        if preserve_vanilla && !is_symlink && !bak_path.exists() {
            if std::fs::rename(&target_file, &bak_path).is_ok() {
                recorded_bak = Some(bak_path.to_string_lossy().to_string());
            } else {
                let _ = crate::utils::remove_file_clearing_readonly(&target_file);
            }
        } else {
            let _ = crate::utils::remove_file_clearing_readonly(&target_file);
            if bak_path.exists() {
                recorded_bak = Some(bak_path.to_string_lossy().to_string());
            }
        }
    } else if bak_path.exists() {
        recorded_bak = Some(bak_path.to_string_lossy().to_string());
    }

    if crate::utils::deploy_file_link_batched(
        source,
        &target_file,
        allow_write,
        is_mutable_config,
        check_space_on_copy,
    )
    .is_ok()
    {
        return Some(RoutedFileRecord {
            target_path: target_file.to_string_lossy().to_string(),
            backup_path: recorded_bak,
            source_path: source.to_string_lossy().to_string(),
        });
    }
    None
}

pub(super) fn collect_effective_hidden_set(
    source: &Path,
    payload_hidden: &[String],
) -> std::collections::HashSet<String> {
    let mut set = crate::commands::library::read_mod_hidden_sidecar(source);
    for raw in payload_hidden {
        let norm = raw
            .trim()
            .replace('\\', "/")
            .trim_matches('/')
            .to_ascii_lowercase();
        if !norm.is_empty() {
            set.insert(norm);
        }
    }
    set
}

pub(super) fn is_internal_sanctuary_or_archive_skip(
    file_name_lower: &str,
    ext_lower: &str,
    manifest_lower: &str,
    supported_exts_lower: &[String],
) -> bool {
    if file_name_lower.starts_with(".sanctuary")
        || file_name_lower.starts_with("._")
        || file_name_lower == SANCTUARY_EDGE_MANIFEST_FILE
        || file_name_lower == SANCTUARY_EDGE_OVERRIDE_FILE
        || file_name_lower == "desktop.ini"
        || file_name_lower == ".ds_store"
        || file_name_lower == "thumbs.db"
        || (!manifest_lower.is_empty() && file_name_lower == manifest_lower)
    {
        return true;
    }

    if matches!(ext_lower, "zip" | "rar" | "7z")
        && !supported_exts_lower.iter().any(|s| s == ext_lower)
    {
        return true;
    }

    false
}

pub(super) struct DeployGuard {
    pub(super) flag: std::sync::Arc<std::sync::atomic::AtomicBool>,
    pub(super) last_deploy_epoch_ms: std::sync::Arc<std::sync::atomic::AtomicU64>,
}
impl Drop for DeployGuard {
    fn drop(&mut self) {
        self.last_deploy_epoch_ms.store(
            crate::utils::current_epoch_ms(),
            std::sync::atomic::Ordering::SeqCst,
        );
        self.flag.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn deploy_playset_bulk(
    mods: Vec<DeployMod>,
    mods_path: String,
    vault_path: String,
    profile_id: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    let game_schema = state.active_schema.lock().unwrap_or_else(|e| e.into_inner()).clone();

    let is_deploying = state.inner().is_deploying.clone();
    let last_deploy_epoch_ms = state.inner().last_deploy_epoch_ms.clone();
    if is_deploying
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::SeqCst,
        )
        .is_err()
    {
        return Err("Deployment or scan already in progress.".into());
    }
    let guard = DeployGuard {
        flag: is_deploying,
        last_deploy_epoch_ms,
    };

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;

        let mods_dir = PathBuf::from(&mods_path);
        let vault_dir = PathBuf::from(&vault_path);

        let vault_mods_lane = if crate::utils::is_mods_dir(&vault_dir) {
            vault_dir.clone()
        } else {
            vault_dir.join("Mods")
        };

        if !mods_dir.exists() {
            return Err("Mods folder missing.".into());
        }

        let pre_coords = get_saved_coordinates();
        let pre_live_root =
            crate::game_logic::resolve_game_engine_root(&pre_coords.live_path, &game_schema);
        let pre_docs_root = PathBuf::from(crate::utils::resolve_effective_docs_path(
            &pre_coords,
            &game_schema,
        ));
        let _ = super::runtime_capture_and_ini::capture_runtime_outputs_to_vault(
            &vault_path,
            &mods_dir,
            &pre_live_root,
            &pre_docs_root,
            &game_schema,
            false,
        );

        crate::game_logic::generate_manifest_if_needed(&game_schema, &mods_dir);

        let mut vault_rel_index: std::collections::HashMap<String, PathBuf> =
            std::collections::HashMap::new();
        let mut vault_unique_leaf_index: std::collections::HashMap<String, Option<PathBuf>> =
            std::collections::HashMap::new();
        let priority_folders = crate::game_logic::get_priority_folders(&game_schema);
        let load_strategy = crate::game_logic::get_load_order_strategy(&game_schema);
        let install_routes = crate::game_logic::get_install_routes(&game_schema);
        let config_exts = crate::game_logic::get_config_extensions(&game_schema);
        let editable_exts = crate::game_logic::get_editable_config_extensions(&game_schema);
        let preserve_aux = crate::game_logic::should_preserve_auxiliary_assets(&game_schema);
        let supported_exts_lower: Vec<String> =
            crate::game_logic::get_supported_extensions(&game_schema)
                .into_iter()
                .map(|e| e.trim_start_matches('.').to_lowercase())
                .collect();
        let manifest_lower = crate::game_logic::resolve_manifest_filename(&game_schema)
            .unwrap_or_default()
            .to_lowercase();

        crate::utils::deduplicate_vault_root_configs(&vault_mods_lane, &config_exts, &game_schema);
        let saved_coords = get_saved_coordinates();
        if let Ok(live_ver) = crate::commands::game_info::rip_game_version_with_schema(
            &saved_coords.live_path,
            &game_schema,
        ) {
            let _ = crate::utils::sync_vault_mod_versions_for_game(&vault_path, &live_ver, &[]);
        }
        let live_root =
            crate::game_logic::resolve_game_engine_root(&saved_coords.live_path, &game_schema);
        let docs_root = PathBuf::from(crate::utils::resolve_effective_docs_path(
            &saved_coords,
            &game_schema,
        ));
        if !vault_path.trim().is_empty()
            && !live_root.as_os_str().is_empty()
            && live_root.is_dir()
            && crate::commands::game_info::load_vanilla_baseline_rel_set(&vault_path).is_none()
        {
            let docs_opt = (!docs_root.as_os_str().is_empty())
                .then(|| docs_root.to_string_lossy().to_string());
            let _ = crate::commands::game_info::capture_or_verify_vanilla_baseline_sync(
                &live_root.to_string_lossy(),
                &vault_path,
                docs_opt.as_deref(),
                &game_schema,
                false,
            );
        }
        let _ = super::workshop_and_hooks::activate_profile_isolated_dirs(
            &game_schema,
            &vault_path,
            profile_id.as_deref(),
            &live_root,
            &docs_root,
            &mods_dir,
        );
        let shared_with_vanilla = crate::utils::dir_looks_like_shared_game_folder(
            &mods_dir,
            &saved_coords.live_path,
            &game_schema,
        );
        let manifest_include_exts: Vec<String> = game_schema
            .as_ref()
            .and_then(|s| s.load_order.as_ref())
            .and_then(|lo| lo.manifest_targets.as_ref())
            .map(|targets| {
                targets
                    .iter()
                    .flat_map(|t| t.include_extensions.iter())
                    .map(|e| {
                        let c = e.trim().to_ascii_lowercase();
                        if c.starts_with('.') { c } else { format!(".{}", c) }
                    })
                    .filter(|e| e.len() > 1)
                    .collect()
            })
            .unwrap_or_default();

        let vault_deploy_journal = (!vault_path.trim().is_empty())
            .then(|| PathBuf::from(&vault_path).join(".sanctuary_deploy_journal.jsonl"));
        let mods_deploy_journal = mods_dir.join(".sanctuary_deploy_journal.jsonl");
        let routed_wal_path = (!vault_path.trim().is_empty())
            .then(|| PathBuf::from(&vault_path).join(".sanctuary_routed_links.jsonl"));

        fn populate_vault_index(
            base_dir: &Path,
            dir: &Path,
            rel_index: &mut std::collections::HashMap<String, PathBuf>,
            unique_leaf_index: &mut std::collections::HashMap<String, Option<PathBuf>>,
        ) {
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        populate_vault_index(base_dir, &path, rel_index, unique_leaf_index);
                    } else if path.is_file() {
                        if let Ok(rel) = path.strip_prefix(base_dir) {
                            let rel_lower =
                                rel.to_string_lossy().replace('\\', "/").to_lowercase();
                            if !rel_lower.is_empty() {
                                rel_index.insert(rel_lower, path.clone());
                            }
                        }
                        if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
                            let leaf_lower = file_name.to_lowercase();
                            let is_root_file = path.parent() == Some(base_dir);
                            match unique_leaf_index.get_mut(&leaf_lower) {
                                None => {
                                    unique_leaf_index.insert(leaf_lower, Some(path.clone()));
                                }
                                Some(slot) => {
                                    if is_root_file {
                                        *slot = Some(path.clone());
                                    } else if let Some(existing) = slot.as_ref() {
                                        if existing != &path
                                            && existing.parent() != Some(base_dir)
                                        {
                                            *slot = None;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        for f in priority_folders.iter().rev() {
            let dir_path = if f.is_empty() {
                vault_mods_lane.clone()
            } else {
                vault_mods_lane.join(f)
            };
            populate_vault_index(
                &dir_path,
                &dir_path,
                &mut vault_rel_index,
                &mut vault_unique_leaf_index,
            );
        }

        // Phase 1: Sort DeployMods deterministically by (tier_priority, load_order_index)
        let mut sorted_mods = mods;
        let lo_cfg_ref = game_schema.as_ref().and_then(|s| s.load_order.as_ref());
        let lower_wins = lo_cfg_ref
            .and_then(|l| l.direction.as_deref())
            .map_or(false, |d| d.trim().eq_ignore_ascii_case("lower_wins"));
        sorted_mods.sort_by(|a, b| {
            let pa = crate::load_order_engine::resolve_tier_priority(&game_schema, a.priority_tier.as_deref());
            let pb = crate::load_order_engine::resolve_tier_priority(&game_schema, b.priority_tier.as_deref());
            let ord = pa.cmp(&pb).then_with(|| a.load_order_index.unwrap_or(0).cmp(&b.load_order_index.unwrap_or(0)));
            if lower_wins { ord.reverse() } else { ord }
        });

        let asset_last_wins = !lo_cfg_ref
            .and_then(|l| l.asset_overwrite_order.as_deref())
            .map_or(false, |o| o.trim().eq_ignore_ascii_case("first_wins"));

        // Hoist disk-space preflight once per deployment target root instead of refreshing Disks per file
        let mut checked_space_roots: Vec<PathBuf> = Vec::new();
        for probe_root in [&mods_dir, &live_root, &docs_root] {
            if probe_root.as_os_str().is_empty() || !probe_root.exists() {
                continue;
            }
            if !checked_space_roots.iter().any(|existing| existing == probe_root) {
                let _ = crate::utils::check_available_disk_space(probe_root, 0)?;
                checked_space_roots.push(probe_root.clone());
            }
        }

        let mut deployment_plan = DeploymentPlan::default();
        let mut active_mod_sources: Vec<PathBuf> = Vec::new();
        let mut ordered_deploy_entries: Vec<crate::load_order_engine::OrderedDeployEntry> =
            Vec::new();
        let mods_allowed_roots = [mods_dir.clone()];

        let try_plan_route = |plan: &mut DeploymentPlan,
                              source: &Path,
                              rel_hint: &str,
                              prefix: Option<&str>,
                              allow_write: bool,
                              is_mutable_cfg: bool|
         -> bool {
            let Some((mut target_file, _base_root, preserve_vanilla, apply_prefix)) =
                resolve_route_for_file(
                    source,
                    rel_hint,
                    &install_routes,
                    &live_root,
                    &docs_root,
                    &mods_dir,
                )
            else {
                return false;
            };
            if apply_prefix {
                if let (Some(pfx), Some(fname)) = (
                    prefix.filter(|p| !p.is_empty()),
                    target_file.file_name().and_then(|n| n.to_str()),
                ) {
                    target_file = target_file.with_file_name(format!("{}{}", pfx, fname));
                }
            }
            plan.record_route(
                source.to_path_buf(),
                target_file,
                preserve_vanilla,
                allow_write,
                is_mutable_cfg,
                asset_last_wins,
            );
            true
        };

        // Phase 2: Build deterministic VFS + Routed DeploymentPlan in sorted load order
        let count: usize = sorted_mods
            .into_iter()
            .enumerate()
            .map(|(sorted_idx, m)| {
                let mod_allow_write = m.allow_write;
                let folders_to_check: Vec<&str> =
                    priority_folders.iter().map(|s| s.as_str()).collect();
                let lo_cfg_opt = game_schema.as_ref().and_then(|s| s.load_order.as_ref());
                let tier_prio = crate::load_order_engine::resolve_tier_priority(
                    &game_schema,
                    m.priority_tier.as_deref(),
                );
                let order_idx = m.load_order_index.unwrap_or(sorted_idx);
                let computed_prefix = if load_strategy == "numeric_prefix" {
                    Some(crate::load_order_engine::compute_load_order_prefix(
                        order_idx,
                        lo_cfg_opt,
                        tier_prio,
                    ))
                } else {
                    None
                };

                if let Some(structure_val) = &m.folder_structure {
                    if let Ok(nodes) =
                        serde_json::from_value::<Vec<StructureNode>>(structure_val.clone())
                    {
                        if !nodes.is_empty() {
                            let planned = plan_structure_nodes_with_routes(
                                &mut deployment_plan,
                                &game_schema,
                                &nodes,
                                &mods_dir,
                                &mods_dir,
                                &live_root,
                                &docs_root,
                                &vault_mods_lane,
                                &folders_to_check,
                                mod_allow_write,
                                asset_last_wins,
                                Some(&mut active_mod_sources),
                            );
                            if planned > 0 {
                                return planned;
                            }
                        }
                    }
                }

                let mut search_name = Path::new(&m.path);
                let mut detected_tier_folder: Option<String> = m
                    .priority_tier
                    .clone()
                    .filter(|s| !s.is_empty() && s != "default");

                loop {
                    let mut stripped_any = false;
                    for pf in &priority_folders {
                        if !pf.is_empty() {
                            if let Ok(stripped) = search_name.strip_prefix(pf) {
                                if detected_tier_folder.is_none() {
                                    detected_tier_folder =
                                        Some(pf.trim_start_matches('!').to_string());
                                }
                                search_name = stripped;
                                stripped_any = true;
                                break;
                            }
                        }
                    }
                    if !stripped_any {
                        break;
                    }
                }

                let mut source = vault_mods_lane.join(search_name);
                let mut found = false;
                let search_comp_count = search_name.components().count();

                if search_comp_count == 1 {
                    if let Some(file_name_str) = search_name.to_str() {
                        let file_lower = file_name_str.to_lowercase();
                        if let Some(p) = vault_rel_index
                            .get(&file_lower)
                            .or_else(|| {
                                vault_unique_leaf_index
                                    .get(&file_lower)
                                    .and_then(|o| o.as_ref())
                            })
                        {
                            source = p.clone();
                            found = true;
                        } else {
                            let stem_lower = search_name
                                .file_stem()
                                .and_then(|n| n.to_str())
                                .unwrap_or("")
                                .to_lowercase();
                            for ext in &supported_exts_lower {
                                let test_name = format!("{}.{}", stem_lower, ext);
                                if let Some(p) = vault_rel_index
                                    .get(&test_name)
                                    .or_else(|| {
                                        vault_unique_leaf_index
                                            .get(&test_name)
                                            .and_then(|o| o.as_ref())
                                    })
                                {
                                    source = p.clone();
                                    found = true;
                                    break;
                                }
                            }
                        }
                    }
                } else {
                    let search_rel_lower = search_name
                        .to_string_lossy()
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_lowercase();
                    if let Some(p) = vault_rel_index.get(&search_rel_lower) {
                        source = p.clone();
                        found = true;
                    }
                }

                if !found {
                    for f in &folders_to_check {
                        let base_test = if f.is_empty() {
                            vault_mods_lane.join(search_name)
                        } else {
                            vault_mods_lane.join(f).join(search_name)
                        };

                        if base_test.is_file() || base_test.is_dir() {
                            source = base_test;
                            found = true;
                            break;
                        } else {
                            for ext in &supported_exts_lower {
                                if base_test.with_extension(ext).is_file() {
                                    source = base_test.with_extension(ext);
                                    found = true;
                                    break;
                                }
                            }
                            if found {
                                break;
                            }
                        }
                    }
                }

                if !found && search_comp_count == 1 {
                    if let Some(file_name_only) = search_name.file_name() {
                        let file_lower = file_name_only.to_string_lossy().to_lowercase();
                        if let Some(Some(p)) = vault_unique_leaf_index.get(&file_lower) {
                            source = p.clone();
                            found = true;
                            search_name = Path::new(file_name_only);
                        } else {
                            let flat_test = vault_mods_lane.join(file_name_only);
                            if flat_test.is_file() {
                                source = flat_test;
                                found = true;
                                search_name = Path::new(file_name_only);
                            } else {
                                for ext in &supported_exts_lower {
                                    if flat_test.with_extension(ext).is_file() {
                                        source = flat_test.with_extension(ext);
                                        found = true;
                                        search_name = Path::new(file_name_only);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }

                if !found || Path::new(&m.path).components().count() == 0 {
                    return 0;
                }
                if !active_mod_sources.contains(&source) {
                    active_mod_sources.push(source.clone());
                }

                if !source.is_dir() {
                    let fname_lower = source
                        .file_name()
                        .map(|n| n.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    let ext_lower = source
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.to_lowercase())
                        .unwrap_or_default();
                    if is_internal_sanctuary_or_archive_skip(
                        &fname_lower,
                        &ext_lower,
                        &manifest_lower,
                        &supported_exts_lower,
                    ) {
                        return 0;
                    }

                    let is_mutable_cfg =
                        config_exts.contains(&ext_lower) || editable_exts.contains(&ext_lower);
                    if try_plan_route(
                        &mut deployment_plan,
                        &source,
                        &m.path,
                        computed_prefix.as_deref(),
                        mod_allow_write,
                        is_mutable_cfg,
                    ) {
                        let fname = source
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or_default()
                            .to_string();
                        let stem = source
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or(&fname)
                            .to_string();
                        ordered_deploy_entries.push(crate::load_order_engine::OrderedDeployEntry {
                            rel_path: m
                                .target_path
                                .clone()
                                .unwrap_or_else(|| fname.clone())
                                .replace('\\', "/"),
                            file_name: fname,
                            stem,
                            metadata: crate::load_order_engine::extract_metadata_for_path(
                                &source,
                                &game_schema,
                            ),
                            tier_folder: detected_tier_folder.clone(),
                            tier_priority: tier_prio,
                            deployed_path: None,
                        });
                        return 1;
                    }
                }

                let mut rel_target_path = if let Some(ref t_path) = m.target_path {
                    PathBuf::from(t_path)
                } else {
                    search_name.to_path_buf()
                };

                if load_strategy == "folder_priority" {
                    if let Some(ref tier_folder) = detected_tier_folder {
                        if !tier_folder.is_empty() {
                            if let Some(ref t_path) = m.target_path {
                                let mut clean_t = Path::new(t_path);
                                loop {
                                    let mut stripped_any = false;
                                    for pf in &priority_folders {
                                        if !pf.is_empty() {
                                            if let Ok(stripped) = clean_t.strip_prefix(pf) {
                                                clean_t = stripped;
                                                stripped_any = true;
                                                break;
                                            }
                                        }
                                    }
                                    if !stripped_any {
                                        break;
                                    }
                                }
                                rel_target_path = PathBuf::from(tier_folder).join(clean_t);
                            } else {
                                rel_target_path = PathBuf::from(tier_folder).join(search_name);
                            }
                        }
                    }
                } else if let Some(ref formatted_prefix) = computed_prefix {
                    if let Some(fname) = rel_target_path.file_name().and_then(|n| n.to_str()) {
                        rel_target_path =
                            rel_target_path.with_file_name(format!("{}{}", formatted_prefix, fname));
                    }
                }
                if !source.is_dir() {
                    let ext_lower = source
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    if let Some(ext_limit) =
                        crate::commands::library::resolve_max_depth_for_extension(
                            &game_schema,
                            &ext_lower,
                        )
                    {
                        rel_target_path = crate::commands::library::clamp_relative_path_depth(
                            &rel_target_path,
                            Some(ext_limit),
                        );
                    }
                }

                let target = if rel_target_path.as_os_str().is_empty() {
                    mods_dir.clone()
                } else {
                    crate::utils::resolve_case_insensitive_path(
                        &mods_dir,
                        &rel_target_path.to_string_lossy(),
                    )
                };

                let target_boundary_ok = if source.is_dir() {
                    crate::utils::ensure_path_within_roots(&target, &mods_allowed_roots).is_ok()
                } else {
                    crate::utils::ensure_strict_descendant_of_roots(&target, &mods_allowed_roots)
                        .is_ok()
                };
                if !target_boundary_ok {
                    return 0;
                }

                // Directory-rooted mod unit: plan full nested tree preserving relative subpaths
                if source.is_dir() {
                    let hidden_set = collect_effective_hidden_set(&source, &m.hidden_files);
                    let mut dir_planned = 0usize;
                    let mut collected_plugin_entries = false;
                    for entry in walkdir::WalkDir::new(&source)
                        .into_iter()
                        .filter_map(|e| e.ok())
                    {
                        if !entry.file_type().is_file() {
                            continue;
                        }
                        let file_path = entry.path();
                        let Ok(rel_in_mod) = file_path.strip_prefix(&source) else {
                            continue;
                        };
                        let rel_in_mod_low = rel_in_mod
                            .to_string_lossy()
                            .replace('\\', "/")
                            .trim_matches('/')
                            .to_ascii_lowercase();
                        if hidden_set.contains(&rel_in_mod_low) {
                            continue;
                        }
                        let fname_lower = entry.file_name().to_string_lossy().to_lowercase();
                        let ext_lower = file_path
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.to_lowercase())
                            .unwrap_or_default();
                        if is_internal_sanctuary_or_archive_skip(
                            &fname_lower,
                            &ext_lower,
                            &manifest_lower,
                            &supported_exts_lower,
                        ) {
                            continue;
                        }

                        let rel_route_hint = format!(
                            "{}/{}",
                            m.path.trim_matches('/'),
                            rel_in_mod.to_string_lossy().replace('\\', "/")
                        );
                        let is_mutable_cfg =
                            config_exts.contains(&ext_lower) || editable_exts.contains(&ext_lower);
                        if try_plan_route(
                            &mut deployment_plan,
                            file_path,
                            &rel_route_hint,
                            computed_prefix.as_deref(),
                            mod_allow_write,
                            is_mutable_cfg,
                        ) {
                            dir_planned += 1;
                            continue;
                        }

                        let mut dest_rel_in_mods = target
                            .join(rel_in_mod)
                            .strip_prefix(&mods_dir)
                            .unwrap_or(rel_in_mod)
                            .to_path_buf();
                        if let Some(ext_limit) =
                            crate::commands::library::resolve_max_depth_for_extension(
                                &game_schema,
                                &ext_lower,
                            )
                        {
                            dest_rel_in_mods = crate::commands::library::clamp_relative_path_depth(
                                &dest_rel_in_mods,
                                Some(ext_limit),
                            );
                        }
                        let dest = crate::utils::resolve_case_insensitive_path(
                            &mods_dir,
                            &dest_rel_in_mods.to_string_lossy(),
                        );
                        if crate::utils::ensure_strict_descendant_of_roots(
                            &dest,
                            &mods_allowed_roots,
                        )
                        .is_err()
                        {
                            continue;
                        }
                        deployment_plan.record_vfs_file(
                            file_path.to_path_buf(),
                            dest.clone(),
                            mod_allow_write,
                            is_mutable_cfg,
                            asset_last_wins,
                            &mods_dir,
                        );
                        dir_planned += 1;
                        if !manifest_include_exts.is_empty()
                            && manifest_include_exts
                                .iter()
                                .any(|ie| fname_lower.ends_with(ie))
                        {
                            let fname = dest
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or_default()
                                .to_string();
                            let stem = dest
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or(&fname)
                                .to_string();
                            let d_rel = dest
                                .strip_prefix(&mods_dir)
                                .map(|r| r.to_string_lossy().replace('\\', "/"))
                                .unwrap_or_else(|_| fname.clone());
                            ordered_deploy_entries.push(
                                crate::load_order_engine::OrderedDeployEntry {
                                    rel_path: d_rel,
                                    file_name: fname,
                                    stem,
                                    metadata: crate::load_order_engine::extract_metadata_for_path(
                                        file_path,
                                        &game_schema,
                                    ),
                                    tier_folder: detected_tier_folder.clone(),
                                    tier_priority: tier_prio,
                                    deployed_path: Some(dest),
                                },
                            );
                            collected_plugin_entries = true;
                        }
                    }
                    if dir_planned > 0 && !collected_plugin_entries {
                        let d_name = source
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or_default()
                            .to_string();
                        let d_rel = target
                            .strip_prefix(&mods_dir)
                            .map(|r| r.to_string_lossy().replace('\\', "/"))
                            .unwrap_or_else(|_| d_name.clone());
                        ordered_deploy_entries.push(crate::load_order_engine::OrderedDeployEntry {
                            rel_path: d_rel,
                            file_name: d_name.clone(),
                            stem: d_name,
                            metadata: crate::load_order_engine::extract_metadata_for_path(
                                &source,
                                &game_schema,
                            ),
                            tier_folder: detected_tier_folder.clone(),
                            tier_priority: tier_prio,
                            deployed_path: Some(target),
                        });
                    }
                    return usize::from(dir_planned > 0);
                }

                let ext_lower_single = source
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                let is_mutable_single = config_exts.contains(&ext_lower_single)
                    || editable_exts.contains(&ext_lower_single);
                deployment_plan.record_vfs_file(
                    source.clone(),
                    target.clone(),
                    mod_allow_write,
                    is_mutable_single,
                    asset_last_wins,
                    &mods_dir,
                );

                let fname = target
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or_default()
                    .to_string();
                let stem = target
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&fname)
                    .to_string();
                let d_rel = target
                    .strip_prefix(&mods_dir)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| fname.clone());
                ordered_deploy_entries.push(crate::load_order_engine::OrderedDeployEntry {
                    rel_path: d_rel,
                    file_name: fname,
                    stem,
                    metadata: crate::load_order_engine::extract_metadata_for_path(
                        &source,
                        &game_schema,
                    ),
                    tier_folder: detected_tier_folder.clone(),
                    tier_priority: tier_prio,
                    deployed_path: Some(target.clone()),
                });

                // Schema-configured twin extensions only (zero game-specific fallbacks)
                if let Some(ext) = source.extension().and_then(|e| e.to_str()) {
                    let ext_clean = ext.trim_start_matches('.').to_lowercase();
                    let mut twin_exts: Vec<String> = Vec::new();
                    if let Some(ref s) = game_schema {
                        if let Some(ref groups) = s.extensions.twin_extensions {
                            for group in groups {
                                let cleaned_group: Vec<String> = group
                                    .iter()
                                    .map(|g| g.trim_start_matches('.').to_lowercase())
                                    .filter(|g| !g.is_empty())
                                    .collect();
                                if cleaned_group.contains(&ext_clean) {
                                    for sibling in cleaned_group {
                                        if sibling != ext_clean && !twin_exts.contains(&sibling) {
                                            twin_exts.push(sibling);
                                        }
                                    }
                                }
                            }
                        }
                    }

                    for other_ext in twin_exts {
                        let twin_source = source.with_extension(&other_ext);
                        if twin_source.exists() {
                            let twin_target = target.with_extension(&other_ext);
                            deployment_plan.record_vfs_file(
                                twin_source,
                                twin_target,
                                mod_allow_write,
                                false,
                                asset_last_wins,
                                &mods_dir,
                            );
                        }
                    }
                }

                // Schema-configured multi-file artifact group siblings (e.g. shared hex-stem bundles)
                for sib_source in
                    crate::commands::library::expand_artifact_group_siblings(&source, &game_schema)
                {
                    if let Some(sib_name) = sib_source.file_name() {
                        let sib_ext_lower = sib_source
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.to_ascii_lowercase())
                            .unwrap_or_default();
                        let sib_mutable = config_exts.contains(&sib_ext_lower)
                            || editable_exts.contains(&sib_ext_lower);
                        let mod_parent_prefix = Path::new(&m.path)
                            .parent()
                            .map(|p| p.to_string_lossy().replace('\\', "/"))
                            .unwrap_or_default();
                        let sib_rel_hint = if mod_parent_prefix.trim_matches('/').is_empty() {
                            sib_name.to_string_lossy().to_string()
                        } else {
                            format!(
                                "{}/{}",
                                mod_parent_prefix.trim_matches('/'),
                                sib_name.to_string_lossy()
                            )
                        };
                        if try_plan_route(
                            &mut deployment_plan,
                            &sib_source,
                            &sib_rel_hint,
                            computed_prefix.as_deref(),
                            mod_allow_write,
                            sib_mutable,
                        ) {
                            continue;
                        }
                        if let Some(target_parent) = target.parent() {
                            let sib_target = target_parent.join(sib_name);
                            if !deployment_plan.contains_vfs_target(&sib_target)
                                && crate::utils::ensure_strict_descendant_of_roots(
                                    &sib_target,
                                    &mods_allowed_roots,
                                )
                                .is_ok()
                            {
                                deployment_plan.record_vfs_file(
                                    sib_source,
                                    sib_target,
                                    mod_allow_write,
                                    sib_mutable,
                                    false,
                                    &mods_dir,
                                );
                            }
                        }
                    }
                }

                // Preserve companion configs AND full nested auxiliary asset subtrees inside mod folders
                if let Some(source_parent) = source.parent() {
                    if let Some(target_parent) = target.parent() {
                        let mut is_top_level = source_parent == vault_mods_lane.as_path();
                        for f in &folders_to_check {
                            if !f.is_empty() {
                                let f_path = vault_mods_lane.join(f);
                                if source_parent == f_path.as_path() {
                                    is_top_level = true;
                                    break;
                                }
                            }
                        }
                        if !is_top_level {
                            let max_aux_depth = if preserve_aux { 16 } else { 1 };
                            for entry in walkdir::WalkDir::new(source_parent)
                                .max_depth(max_aux_depth)
                                .into_iter()
                                .filter_map(|e| e.ok())
                            {
                                if !entry.file_type().is_file() {
                                    continue;
                                }
                                let path = entry.path();
                                if path == source {
                                    continue;
                                }
                                let Ok(rel_sub) = path.strip_prefix(source_parent) else {
                                    continue;
                                };
                                let fname_lower =
                                    entry.file_name().to_string_lossy().to_lowercase();
                                let ext_lower = path
                                    .extension()
                                    .and_then(|e| e.to_str())
                                    .map(|e| e.to_lowercase())
                                    .unwrap_or_default();
                                if is_internal_sanctuary_or_archive_skip(
                                    &fname_lower,
                                    &ext_lower,
                                    &manifest_lower,
                                    &supported_exts_lower,
                                ) {
                                    continue;
                                }

                                // Do not auto-pull disabled primary mod modules unless they are configs or auxiliary assets
                                if !preserve_aux && !config_exts.contains(&ext_lower) {
                                    continue;
                                }

                                let rel_sub_str = rel_sub.to_string_lossy().replace('\\', "/");
                                let is_mutable_cfg = config_exts.contains(&ext_lower)
                                    || editable_exts.contains(&ext_lower);
                                if try_plan_route(
                                    &mut deployment_plan,
                                    path,
                                    &rel_sub_str,
                                    None,
                                    mod_allow_write,
                                    is_mutable_cfg,
                                ) {
                                    continue;
                                }

                                // Skip sibling primary mod binaries in the same folder that were NOT in the active playset,
                                // while deploying all auxiliary assets (.dds, .nif, .pex, .wem, .json, configs, subfolders, etc.)
                                let is_separate_primary_mod_binary =
                                    !supported_exts_lower.is_empty()
                                        && supported_exts_lower.contains(&ext_lower)
                                        && !config_exts.contains(&ext_lower);
                                if is_separate_primary_mod_binary {
                                    continue;
                                }

                                let dest = crate::utils::resolve_case_insensitive_path(
                                    target_parent,
                                    &rel_sub.to_string_lossy(),
                                );
                                if crate::utils::ensure_strict_descendant_of_roots(
                                    &dest,
                                    &mods_allowed_roots,
                                )
                                .is_err()
                                {
                                    continue;
                                }
                                deployment_plan.record_vfs_file(
                                    path.to_path_buf(),
                                    dest,
                                    mod_allow_write,
                                    is_mutable_cfg,
                                    asset_last_wins,
                                    &mods_dir,
                                );
                            }
                        }
                    }
                }

                1
            })
            .sum();

        if let Ok(entries) = std::fs::read_dir(&vault_mods_lane) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
                        let fname_lower = file_name.to_lowercase();
                        let ext_lower = path
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.to_lowercase())
                            .unwrap_or_default();
                        if file_name.starts_with('.')
                            || is_internal_sanctuary_or_archive_skip(
                                &fname_lower,
                                &ext_lower,
                                &manifest_lower,
                                &supported_exts_lower,
                            )
                        {
                            continue;
                        }
                        if config_exts.contains(&ext_lower) {
                            let dest = mods_dir.join(file_name);
                            let vanilla_blocking = shared_with_vanilla
                                && (dest.exists() || std::fs::symlink_metadata(&dest).is_ok())
                                && !crate::utils::is_symlink_or_reparse_point(&dest);
                            if !deployment_plan.contains_vfs_filename(file_name)
                                && !deployment_plan.contains_vfs_target(&dest)
                                && !vanilla_blocking
                            {
                                deployment_plan.record_vfs_file(
                                    path,
                                    dest,
                                    false,
                                    true,
                                    false,
                                    &mods_dir,
                                );
                            }
                        }
                    }
                }
            }
        }

        let _compiled_structured_merges =
            super::structured_merge::compile_structured_merges_into_plan(
                &game_schema,
                &vault_path,
                profile_id.as_deref(),
                &active_mod_sources,
                &mods_dir,
                &live_root,
                &docs_root,
                &mut deployment_plan,
            );

        // Phase 3: Differential reconciliation across Routed + VFS targets using single buffered WAL handles + Rayon
        let _routed_records = reconcile_routed_deployment(
            &vault_path,
            &deployment_plan,
            routed_wal_path.as_deref(),
        );
        let mut deployed_links = reconcile_vfs_deployment_with_live_root(
            &mods_dir,
            &vault_path,
            &vault_mods_lane,
            &game_schema,
            shared_with_vanilla,
            (!live_root.as_os_str().is_empty()).then_some(live_root.as_path()),
            &deployment_plan,
        );

        let written_manifests = crate::load_order_engine::apply_load_order_outputs(
            &game_schema,
            &mods_dir,
            &docs_root,
            &live_root,
            &ordered_deploy_entries,
        );
        let mut deployed_keys: HashSet<String> = deployed_links
            .iter()
            .map(|p| crate::utils::normalize_path_key(Path::new(p)))
            .collect();
        for wp in written_manifests {
            if wp.starts_with(&mods_dir) {
                let k = crate::utils::normalize_path_key(&wp);
                if deployed_keys.insert(k) {
                    deployed_links.push(wp.to_string_lossy().to_string());
                }
            }
        }

        if deployed_links.is_empty() {
            let _ = std::fs::remove_file(mods_dir.join(".sanctuary_deployed_links.json"));
            crate::utils::delete_vault_kv(&vault_path, "deployed_links");
        } else if let Ok(json) = serde_json::to_string_pretty(&deployed_links) {
            let _ = crate::utils::atomic_write_bytes(
                &mods_dir.join(".sanctuary_deployed_links.json"),
                json.as_bytes(),
            );
            crate::utils::set_vault_kv(&vault_path, "deployed_links", &json);
        }
        let _ = super::runtime_capture_and_ini::apply_schema_ini_mutations(
            &game_schema,
            &vault_path,
            &mods_dir,
            &docs_root,
            &live_root,
        );
        let _ = super::runtime_capture_and_ini::record_runtime_capture_baseline(
            &vault_path,
            &mods_dir,
            &live_root,
            &docs_root,
            &game_schema,
        );
        super::workshop_and_hooks::run_post_deploy_hooks_with_vault(
            &game_schema,
            &vault_path,
            &live_root,
            &docs_root,
            &mods_dir,
            false,
        )?;
        let _ = std::fs::remove_file(&mods_deploy_journal);
        if let Some(ref vj) = vault_deploy_journal {
            let _ = std::fs::remove_file(vj);
        }
        if let Some(ref rw) = routed_wal_path {
            let _ = std::fs::remove_file(rw);
        }

        // Offline Mod-to-Build Mapping: record active deployed artifacts against the current local RIP build fingerprint
        if !vault_path.trim().is_empty()
            && !live_root.as_os_str().is_empty()
            && !ordered_deploy_entries.is_empty()
        {
            let docs_opt = (!docs_root.as_os_str().is_empty())
                .then(|| docs_root.to_string_lossy().to_string());
            if let Ok(rip) = crate::commands::game_info::inspect_local_game_build_rip_sync(
                &live_root.to_string_lossy(),
                docs_opt.as_deref(),
                Some(&vault_path),
                &game_schema,
                None,
            ) {
                let update_in_flight = rip
                    .pending_update
                    .as_ref()
                    .map_or(false, |u| u.update_pending);
                if !update_in_flight {
                    let mut stamp_keys: Vec<String> =
                        Vec::with_capacity(ordered_deploy_entries.len() * 2);
                    for entry in &ordered_deploy_entries {
                        if !entry.rel_path.trim().is_empty() {
                            stamp_keys.push(entry.rel_path.clone());
                        }
                        if !entry.file_name.trim().is_empty() {
                            stamp_keys.push(entry.file_name.clone());
                        }
                    }
                    let _ = crate::commands::game_info::stamp_local_mod_build_compat_sync(
                        &vault_path,
                        &stamp_keys,
                        &rip.game_version,
                        &rip.build_fingerprint,
                        "deployed_clean",
                    );
                }
            }
        }

        Ok(count.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn wipe_symlinks_sync(game_schema: &Option<crate::schema::GameSchema>) -> Result<String, String> {
    let config = get_saved_coordinates();
    let target_mods_path = if !config.mods_path.trim().is_empty() {
        &config.mods_path
    } else {
        &config.live_path
    };
    let mods_dir = std::path::PathBuf::from(target_mods_path);
    let live_root =
        crate::game_logic::resolve_game_engine_root(&config.live_path, game_schema);
    let docs_root = PathBuf::from(crate::utils::resolve_effective_docs_path(
        &config,
        game_schema,
    ));
    if mods_dir.exists() {
        let _ = super::runtime_capture_and_ini::capture_runtime_outputs_to_vault(
            &config.vault_path,
            &mods_dir,
            &live_root,
            &docs_root,
            game_schema,
            false,
        );
    }
    cleanup_routed_links(&config.vault_path);
    let _ = super::workshop_and_hooks::deactivate_profile_isolated_dirs(&config.vault_path);
    if !mods_dir.exists() {
        let _ = super::runtime_capture_and_ini::revert_schema_ini_mutations(&config.vault_path);
        let _ = super::workshop_and_hooks::run_post_deploy_hooks_with_vault(
            game_schema,
            &config.vault_path,
            &live_root,
            &docs_root,
            &mods_dir,
            true,
        );
        let _ = super::blueprint_saves::restore_unlocked_baseline_if_active(
            &config.vault_path,
            &docs_root,
            game_schema,
        );
        return Ok("No Mods folder".into());
    }
    let before_entries = std::fs::read_dir(&mods_dir)
        .map(|it| it.filter_map(Result::ok).count())
        .unwrap_or(0);
    crate::utils::safe_wipe_mods_dir_with_vault(&mods_dir, Some(&config.vault_path), game_schema);
    let _ = super::runtime_capture_and_ini::revert_schema_ini_mutations(&config.vault_path);
    let _ = super::workshop_and_hooks::run_post_deploy_hooks_with_vault(
        game_schema,
        &config.vault_path,
        &live_root,
        &docs_root,
        &mods_dir,
        true,
    );
    let _ = super::blueprint_saves::restore_unlocked_baseline_if_active(
        &config.vault_path,
        &docs_root,
        game_schema,
    );
    let after_entries = std::fs::read_dir(&mods_dir)
        .map(|it| it.filter_map(Result::ok).count())
        .unwrap_or(0);
    let cleaned = before_entries.saturating_sub(after_entries);
    Ok(format!("{} active links severed.", cleaned))
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct PureVanillaDisarmReport {
    pub online_safe: bool,
    pub anticheat_detected: bool,
    pub anticheat_provider: Option<String>,
    pub remaining_dirty_root_hooks: Vec<String>,
    pub message: String,
}

pub fn disarm_to_pure_vanilla_sync(
    live_path: &str,
    mods_path: &str,
    vault_path: &str,
    docs_path: Option<&str>,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<PureVanillaDisarmReport, String> {
    let live_root = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    let mods_dir = if !mods_path.trim().is_empty() {
        PathBuf::from(mods_path)
    } else {
        live_root.clone()
    };
    let docs_root = docs_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_default();

    if mods_dir.exists() && !vault_path.trim().is_empty() {
        let _ = super::runtime_capture_and_ini::capture_runtime_outputs_to_vault(
            vault_path,
            &mods_dir,
            &live_root,
            &docs_root,
            game_schema,
            false,
        );
    }

    cleanup_routed_links(vault_path);
    let _ = super::workshop_and_hooks::deactivate_profile_isolated_dirs(vault_path);
    if mods_dir.exists() {
        crate::utils::safe_wipe_mods_dir_with_vault_and_live(
            &mods_dir,
            (!vault_path.trim().is_empty()).then_some(vault_path),
            (!live_path.trim().is_empty()).then_some(live_path),
            game_schema,
        );
    }
    let _ = super::runtime_capture_and_ini::revert_schema_ini_mutations(vault_path);
    if !docs_root.as_os_str().is_empty() && !vault_path.trim().is_empty() {
        let _ = super::blueprint_saves::restore_unlocked_baseline_if_active(
            vault_path,
            &docs_root,
            game_schema,
        );
    }

    let ac = super::launcher::inspect_anticheat_preflight_sync(
        live_path,
        mods_path,
        vault_path,
        game_schema,
    );
    Ok(PureVanillaDisarmReport {
        online_safe: ac.online_safe,
        anticheat_detected: ac.anticheat_detected,
        anticheat_provider: ac.provider,
        remaining_dirty_root_hooks: ac.dirty_root_hooks.clone(),
        message: if ac.online_safe {
            "Pure vanilla state verified — zero native root hooks active.".to_string()
        } else {
            format!(
                "Sanctuary links removed, but {} manually placed foreign hook(s) remain in game root.",
                ac.dirty_root_hooks.len()
            )
        },
    })
}

#[tauri::command]
pub async fn disarm_to_pure_vanilla(
    live_path: Option<String>,
    mods_path: Option<String>,
    vault_path: Option<String>,
    docs_path: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<PureVanillaDisarmReport, String> {
    let game_schema = state
        .active_schema
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = get_saved_coordinates();
        let lp = live_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.live_path.clone());
        let mp = mods_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.mods_path.clone());
        let vp = vault_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.vault_path.clone());
        let dp = docs_path
            .filter(|s| !s.trim().is_empty())
            .or_else(|| saved.docs_path.clone());
        disarm_to_pure_vanilla_sync(&lp, &mp, &vp, dp.as_deref(), &game_schema)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default)]
pub struct DryRunDeploymentReport {
    pub vfs_links_to_create: Vec<String>,
    pub routed_targets: Vec<String>,
    pub vanilla_files_to_backup: Vec<String>,
    pub native_code_hooks: Vec<String>,
    pub structured_merges_to_compile: Vec<String>,
    pub blocked_executables: Vec<String>,
}

/// Pure read-only deployment dry-run evaluator (zero filesystem mutations).
pub fn preview_deployment_dry_run_sync(
    mods: &[DeployMod],
    mods_path: &str,
    vault_path: &str,
    live_path: &str,
    docs_path: Option<&str>,
    game_schema: &Option<crate::schema::GameSchema>,
) -> DryRunDeploymentReport {
    let mut report = DryRunDeploymentReport::default();
    let mods_dir = PathBuf::from(mods_path);
    let vault_dir = PathBuf::from(vault_path);
    let vault_mods_lane = if crate::utils::is_mods_dir(&vault_dir) {
        vault_dir
    } else {
        vault_dir.join("Mods")
    };
    let live_root = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    let docs_root = docs_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_default();

    let priority_folders = crate::game_logic::get_priority_folders(game_schema);
    let install_routes = crate::game_logic::get_install_routes(game_schema);
    let supported_exts_lower: Vec<String> =
        crate::game_logic::get_supported_extensions(game_schema)
            .into_iter()
            .map(|e| e.trim_start_matches('.').to_lowercase())
            .collect();
    let manifest_lower = crate::game_logic::resolve_manifest_filename(game_schema)
        .unwrap_or_default()
        .to_lowercase();
    let lo_cfg_ref = game_schema.as_ref().and_then(|s| s.load_order.as_ref());
    let lower_wins = lo_cfg_ref
        .and_then(|l| l.direction.as_deref())
        .map_or(false, |d| d.trim().eq_ignore_ascii_case("lower_wins"));
    let asset_last_wins = !lo_cfg_ref
        .and_then(|l| l.asset_overwrite_order.as_deref())
        .map_or(false, |o| o.trim().eq_ignore_ascii_case("first_wins"));

    let mut sorted_mods = mods.to_vec();
    sorted_mods.sort_by(|a, b| {
        let pa =
            crate::load_order_engine::resolve_tier_priority(game_schema, a.priority_tier.as_deref());
        let pb =
            crate::load_order_engine::resolve_tier_priority(game_schema, b.priority_tier.as_deref());
        let ord = pa.cmp(&pb).then_with(|| {
            a.load_order_index
                .unwrap_or(0)
                .cmp(&b.load_order_index.unwrap_or(0))
        });
        if lower_wins {
            ord.reverse()
        } else {
            ord
        }
    });

    let mut plan = DeploymentPlan::default();
    let mut active_mod_sources: Vec<PathBuf> = Vec::new();
    let mut vanilla_backups_set = std::collections::BTreeSet::<String>::new();
    let mut native_hooks_set = std::collections::BTreeSet::<String>::new();
    let mut blocked_exes_set = std::collections::BTreeSet::<String>::new();

    for m in &sorted_mods {
        let rel_cand = Path::new(m.path.trim());
        if rel_cand.as_os_str().is_empty() {
            continue;
        }
        let mut resolved_src: Option<PathBuf> = None;
        for pf in &priority_folders {
            let cand = if pf.is_empty() {
                vault_mods_lane.join(rel_cand)
            } else {
                vault_mods_lane.join(pf).join(rel_cand)
            };
            if cand.exists() {
                resolved_src = Some(cand);
                break;
            }
        }
        let Some(source) = resolved_src else {
            continue;
        };
        if !active_mod_sources.contains(&source) {
            active_mod_sources.push(source.clone());
        }

        let files_to_eval: Vec<(PathBuf, PathBuf)> = if source.is_dir() {
            let hidden = collect_effective_hidden_set(&source, &m.hidden_files);
            walkdir::WalkDir::new(&source)
                .follow_links(false)
                .into_iter()
                .filter_map(|e| e.ok())
                .filter(|e| e.file_type().is_file())
                .filter_map(|e| {
                    let p = e.path().to_path_buf();
                    let rel = p.strip_prefix(&source).ok()?.to_path_buf();
                    let rel_low = rel
                        .to_string_lossy()
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_ascii_lowercase();
                    (!hidden.contains(&rel_low)).then_some((p, rel))
                })
                .collect()
        } else {
            let leaf = source
                .file_name()
                .map(PathBuf::from)
                .unwrap_or_else(|| rel_cand.to_path_buf());
            vec![(source.clone(), leaf)]
        };

        for (file_path, rel_in_mod) in files_to_eval {
            let fname_low = file_path
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let ext_low = file_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_lowercase())
                .unwrap_or_default();
            if is_internal_sanctuary_or_archive_skip(
                &fname_low,
                &ext_low,
                &manifest_lower,
                &supported_exts_lower,
            ) {
                continue;
            }
            if crate::utils::is_blocked_deployable_os_executable(&file_path) {
                blocked_exes_set.insert(rel_in_mod.to_string_lossy().replace('\\', "/"));
                continue;
            }

            let rel_hint = if source.is_dir() {
                format!(
                    "{}/{}",
                    m.path.trim_matches('/'),
                    rel_in_mod.to_string_lossy().replace('\\', "/")
                )
            } else {
                m.path.clone()
            };

            if let Some((target_file, _base_root, preserve_vanilla, _)) = resolve_route_for_file(
                &file_path,
                &rel_hint,
                &install_routes,
                &live_root,
                &docs_root,
                &mods_dir,
            ) {
                if preserve_vanilla
                    && target_file.is_file()
                    && !crate::utils::is_symlink_or_reparse_point(&target_file)
                {
                    vanilla_backups_set.insert(target_file.to_string_lossy().replace('\\', "/"));
                }
                if crate::utils::is_native_code_hook_extension(&target_file) {
                    native_hooks_set.insert(target_file.to_string_lossy().replace('\\', "/"));
                }
                plan.record_route(
                    file_path,
                    target_file,
                    preserve_vanilla,
                    m.allow_write,
                    false,
                    asset_last_wins,
                );
                continue;
            }

            if !mods_dir.as_os_str().is_empty() {
                let target_rel = if source.is_dir() {
                    let base = m
                        .target_path
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .map(PathBuf::from)
                        .unwrap_or_else(|| rel_cand.to_path_buf());
                    base.join(&rel_in_mod)
                } else {
                    m.target_path
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .map(PathBuf::from)
                        .unwrap_or_else(|| rel_in_mod.clone())
                };
                let dest = mods_dir.join(target_rel);
                if crate::utils::is_native_code_hook_extension(&dest) {
                    native_hooks_set.insert(dest.to_string_lossy().replace('\\', "/"));
                }
                plan.record_vfs_file(
                    file_path,
                    dest,
                    m.allow_write,
                    false,
                    asset_last_wins,
                    &mods_dir,
                );
            }
        }
    }

    report.vfs_links_to_create = plan
        .vfs_ops
        .iter()
        .flatten()
        .map(|op| op.dest().to_string_lossy().replace('\\', "/"))
        .collect();
    report.routed_targets = plan
        .routes
        .iter()
        .flatten()
        .map(|op| op.target_file.to_string_lossy().replace('\\', "/"))
        .collect();
    report.vanilla_files_to_backup = vanilla_backups_set.into_iter().collect();
    report.native_code_hooks = native_hooks_set.into_iter().collect();
    report.structured_merges_to_compile =
        super::structured_merge::preview_planned_structured_merges(game_schema, &active_mod_sources);
    report.blocked_executables = blocked_exes_set.into_iter().collect();
    report
}

#[tauri::command]
pub async fn preview_deployment_dry_run(
    mods: Vec<DeployMod>,
    mods_path: Option<String>,
    vault_path: Option<String>,
    live_path: Option<String>,
    docs_path: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<DryRunDeploymentReport, String> {
    let game_schema = state
        .active_schema
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = get_saved_coordinates();
        let mp = mods_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.mods_path.clone());
        let vp = vault_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.vault_path.clone());
        let lp = live_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.live_path.clone());
        let dp = docs_path
            .filter(|s| !s.trim().is_empty())
            .or_else(|| saved.docs_path.clone());
        Ok(preview_deployment_dry_run_sync(
            &mods,
            &mp,
            &vp,
            &lp,
            dp.as_deref(),
            &game_schema,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn wipe_symlinks(state: tauri::State<'_, AppState>) -> Result<String, String> {
    let game_schema = state
        .active_schema
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    tauri::async_runtime::spawn_blocking(move || wipe_symlinks_sync(&game_schema))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_install_routes_logical_and_matching() {
        let tmp = std::env::temp_dir().join("sanctuary_install_route_and_test");
        let _ = std::fs::remove_dir_all(&tmp);
        let _ = std::fs::create_dir_all(&tmp);
        let live_root = tmp.join("live");
        let docs_root = tmp.join("docs");
        let mods_dir = live_root.join("Data");
        let src_dir = tmp.join("vault");
        let _ = std::fs::create_dir_all(&mods_dir);
        let _ = std::fs::create_dir_all(&docs_root);
        let _ = std::fs::create_dir_all(src_dir.join("SKSE/Plugins"));
        let _ = std::fs::create_dir_all(src_dir.join("Root"));

        let skse_dll = src_dir.join("SKSE/Plugins/po3_Tweaks.dll");
        let root_d3d = src_dir.join("d3d11.dll");
        let dwrite_dll = src_dir.join("DWrite.dll");
        let other_dll = src_dir.join("RandomPlugin.dll");
        let _ = std::fs::write(&skse_dll, b"mz");
        let _ = std::fs::write(&root_d3d, b"mz");
        let _ = std::fs::write(&dwrite_dll, b"mz");
        let _ = std::fs::write(&other_dll, b"mz");

        let routes = vec![
            crate::schema::SchemaInstallRoute {
                id: "skse_plugins".into(),
                extensions: vec![".dll".into(), ".ini".into()],
                folder_match: Some("SKSE/Plugins".into()),
                target_root: "mods_path".into(),
                target_subdir: "SKSE/Plugins".into(),
                preserve_vanilla: Some(true),
                ..Default::default()
            },
            crate::schema::SchemaInstallRoute {
                id: "named_loader".into(),
                extensions: vec![".dll".into()],
                file_names: Some(vec!["DWrite.dll".into()]),
                target_root: "live_path".into(),
                target_subdir: "bin".into(),
                preserve_vanilla: Some(true),
                ..Default::default()
            },
        ];

        // 1. SKSE plugin inside SKSE/Plugins matches extension + folder_match
        let m1 = resolve_route_for_file(
            &skse_dll,
            "MyMod/SKSE/Plugins/po3_Tweaks.dll",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        );
        assert!(m1.is_some());
        assert!(m1.unwrap().0.ends_with(Path::new("SKSE").join("Plugins").join("po3_Tweaks.dll")));

        // 2. Root d3d11.dll must NOT be hijacked by skse_plugins or named_loader
        let m2 = resolve_route_for_file(
            &root_d3d,
            "d3d11.dll",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        );
        assert!(m2.is_none());

        // 3. Exact file_names + ext matches DWrite.dll, ignores RandomPlugin.dll
        let m3 = resolve_route_for_file(
            &dwrite_dll,
            "DWrite.dll",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        );
        assert!(m3.is_some());
        assert!(m3.unwrap().0.ends_with(Path::new("bin").join("DWrite.dll")));

        let m4 = resolve_route_for_file(
            &other_dll,
            "RandomPlugin.dll",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        );
        assert!(m4.is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_selective_file_masking_hidden_files() {
        let tmp = std::env::temp_dir().join(format!(
            "sanctuary_hidden_mask_test_{}",
            uuid::Uuid::new_v4()
        ));
        let mod_src = tmp.join("Mods").join("VisualPack");
        std::fs::create_dir_all(mod_src.join("textures")).unwrap();
        std::fs::write(mod_src.join("textures/keep.dds"), b"dds1").unwrap();
        std::fs::write(mod_src.join("textures/mask_sidecar.dds"), b"dds2").unwrap();
        std::fs::write(mod_src.join("textures/mask_payload.dds"), b"dds3").unwrap();
        std::fs::write(
            mod_src.join(".sanctuary_hidden.json"),
            br#"["Textures\\mask_sidecar.dds"]"#,
        )
        .unwrap();

        let hidden = collect_effective_hidden_set(
            &mod_src,
            &["/textures/mask_payload.dds".to_string()],
        );
        assert!(hidden.contains("textures/mask_sidecar.dds"));
        assert!(hidden.contains("textures/mask_payload.dds"));
        assert!(!hidden.contains("textures/keep.dds"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_dry_run_preview_and_engine_preflight_zero_disk_mutation() {
        let tmp = std::env::temp_dir().join(format!(
            "sanctuary_dry_run_and_preflight_{}",
            uuid::Uuid::new_v4()
        ));
        let vault_dir = tmp.join("Vault");
        let vault_mods = vault_dir.join("Mods");
        let live_root = tmp.join("GameRoot");
        let mods_dir = live_root.join("mods");
        let docs_dir = tmp.join("Docs");

        std::fs::create_dir_all(vault_mods.join("ModAlpha/common/data")).unwrap();
        std::fs::create_dir_all(vault_mods.join("ModBeta/common/data")).unwrap();
        std::fs::create_dir_all(&mods_dir).unwrap();
        std::fs::create_dir_all(&docs_dir).unwrap();

        // Seed vanilla file in live_root that route would preserve
        std::fs::write(live_root.join("hook_loader.dll"), b"VANILLA_LOADER").unwrap();

        // Seed two mods touching the same structured XML + one routed native hook + one blocked .exe
        std::fs::write(
            vault_mods.join("ModAlpha/common/data/addon_catalog.xml"),
            b"<Catalog><Paths><Item>a</Item></Paths></Catalog>",
        )
        .unwrap();
        std::fs::write(
            vault_mods.join("ModAlpha/hook_loader.dll"),
            b"MOD_HOOK_DLL",
        )
        .unwrap();
        std::fs::write(
            vault_mods.join("ModAlpha/malicious_dropper.exe"),
            b"MZ_BLOCKED",
        )
        .unwrap();
        std::fs::write(
            vault_mods.join("ModBeta/common/data/addon_catalog.xml"),
            b"<Catalog><Paths><Item>b</Item></Paths></Catalog>",
        )
        .unwrap();

        let schema: Option<crate::schema::GameSchema> = Some(
            serde_json::from_value(serde_json::json!({
                "id": "dry_run_engine",
                "game_id": "dry_run_engine",
                "display_name": "Dry Run Engine",
                "extensions": { "supported": [".xml", ".dll"] },
                "install_routes": [{
                    "id": "root_hooks",
                    "extensions": [".dll"],
                    "file_names": ["hook_loader.dll"],
                    "target_root": "live_path",
                    "target_subdir": "",
                    "preserve_vanilla": true
                }],
                "required_frameworks": [{
                    "id": "core_hook_fw",
                    "label": "Core Hook Framework",
                    "required_when_extensions": [".dll"],
                    "detect_any_paths": ["missing_framework_loader.dll"]
                }],
                "deployment": {
                    "structured_merges": [{
                        "id": "catalog_merge",
                        "target_root": "mods_path",
                        "target_rel_path": "common/data/addon_catalog.xml",
                        "format": "xml_append_unique",
                        "collection_tag": "Paths"
                    }]
                }
            }))
            .unwrap(),
        );

        let mods_payload = vec![
            DeployMod {
                path: "ModAlpha".to_string(),
                target_path: None,
                priority_tier: None,
                load_order_index: Some(0),
                allow_write: false,
                folder_structure: None,
                hidden_files: Vec::new(),
            },
            DeployMod {
                path: "ModBeta".to_string(),
                target_path: None,
                priority_tier: None,
                load_order_index: Some(1),
                allow_write: false,
                folder_structure: None,
                hidden_files: Vec::new(),
            },
        ];

        let dry = preview_deployment_dry_run_sync(
            &mods_payload,
            &mods_dir.to_string_lossy(),
            &vault_dir.to_string_lossy(),
            &live_root.to_string_lossy(),
            Some(&docs_dir.to_string_lossy()),
            &schema,
        );
        assert_eq!(dry.blocked_executables, vec!["malicious_dropper.exe".to_string()]);
        assert_eq!(dry.routed_targets.len(), 1);
        assert_eq!(dry.vanilla_files_to_backup.len(), 1);
        assert_eq!(dry.native_code_hooks.len(), 1);
        assert_eq!(
            dry.structured_merges_to_compile,
            vec!["common/data/addon_catalog.xml".to_string()]
        );
        // Zero filesystem mutations during dry-run!
        assert_eq!(std::fs::read(live_root.join("hook_loader.dll")).unwrap(), b"VANILLA_LOADER");
        assert!(!mods_dir.join("ModAlpha").exists());

        let preflight = super::super::launcher::inspect_workspace_engine_preflight_sync(
            &live_root.to_string_lossy(),
            &mods_dir.to_string_lossy(),
            &vault_dir.to_string_lossy(),
            &schema,
        );
        assert_eq!(preflight.missing_required_frameworks, 1);
        assert!(!preflight.frameworks[0].installed);
        assert!(preflight.frameworks[0].required_by_active_mods);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_flatten_parent_prefix_and_companion_config_sibling_routing() {
        let tmp = std::env::temp_dir().join(format!(
            "sanctuary_loose_vfs_route_test_{}",
            uuid::Uuid::new_v4()
        ));
        let live_root = tmp.join("GameRoot");
        let docs_root = tmp.join("DocsRoot");
        let mods_dir = live_root.join("mods");
        let vault_mod_a = tmp.join("Vault/Mods/UniformPack/mp_m_freemode_01_pack");
        let vault_mod_b = tmp.join("Vault/Mods/PropPack/Files");
        let vault_mod_c = tmp.join("Vault/Mods/WeatherPlugin");
        std::fs::create_dir_all(&live_root).unwrap();
        std::fs::create_dir_all(&docs_root).unwrap();
        std::fs::create_dir_all(&mods_dir).unwrap();
        std::fs::create_dir_all(&vault_mod_a).unwrap();
        std::fs::create_dir_all(&vault_mod_b).unwrap();
        std::fs::create_dir_all(&vault_mod_c).unwrap();

        let ped_tex = vault_mod_a.join("jbib_diff_001_a_uni.tex");
        let prop_mdl = vault_mod_b.join("prop_med_kit.mdl");
        let hook_bin = vault_mod_c.join("WeatherOverhaul.asi");
        let hook_cfg = vault_mod_c.join("WeatherOverhaul.ini");
        std::fs::write(&ped_tex, b"TEX").unwrap();
        std::fs::write(&prop_mdl, b"MDL").unwrap();
        std::fs::write(&hook_bin, b"ASI").unwrap();
        std::fs::write(&hook_cfg, b"INI").unwrap();

        let routes: Vec<crate::schema::SchemaInstallRoute> = serde_json::from_value(serde_json::json!([
            {
                "id": "root_plugins",
                "extensions": [".asi"],
                "folder_match": "",
                "target_root": "live_path",
                "target_subdir": "",
                "preserve_vanilla": true
            },
            {
                "id": "loose_stream",
                "extensions": [".tex", ".mdl"],
                "folder_match": "",
                "target_root": "live_path",
                "target_subdir": "lml/stream",
                "preserve_vanilla": true,
                "flatten_parent_prefix_separator": "^",
                "flatten_parent_prefixes": ["mp_m_", "mp_f_"]
            }
        ]))
        .unwrap();

        // 1. Dictionary subfolder `mp_m_freemode_01_pack/jbib_diff_001_a_uni.tex` flattens with `^`
        let (dest_ped, _, _, _) = resolve_route_for_file(
            &ped_tex,
            "mp_m_freemode_01_pack/jbib_diff_001_a_uni.tex",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        )
        .expect("ped dictionary asset should route to lml/stream");
        assert_eq!(
            dest_ped,
            live_root
                .join("lml/stream")
                .join("mp_m_freemode_01_pack^jbib_diff_001_a_uni.tex")
        );

        // 2. Non-dictionary subfolder `Files/prop_med_kit.mdl` routes cleanly without unwanted prefix
        let (dest_prop, _, _, _) = resolve_route_for_file(
            &prop_mdl,
            "Files/prop_med_kit.mdl",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        )
        .expect("loose model asset should route to lml/stream");
        assert_eq!(
            dest_prop,
            live_root.join("lml/stream").join("prop_med_kit.mdl")
        );

        // 3. Companion `.ini` sitting next to `.asi` routes automatically into `<live_root>/WeatherOverhaul.ini`
        let (dest_cfg, _, _, _) = resolve_route_for_file(
            &hook_cfg,
            "WeatherOverhaul.ini",
            &routes,
            &live_root,
            &docs_root,
            &mods_dir,
        )
        .expect("same-stem companion config should follow sibling hook binary");
        assert_eq!(dest_cfg, live_root.join("WeatherOverhaul.ini"));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}

