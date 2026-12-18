use crate::commands::state_ops::*;
use crate::utils::*;
use std::path::{Path, PathBuf};

#[tauri::command]
pub async fn mark_explicitly_local(vault_path: String, file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = open_db_conn(&vault_path)?;
        let conn = db
            .lock()
            .map_err(|_| "Database lock poisoned.".to_string())?;
        let rows = conn
            .execute(
                "UPDATE cache SET explicitly_local = 1 WHERE path = ?1",
                rusqlite::params![file_path],
            )
            .map_err(|e| e.to_string())?;
        if rows > 0 {
            Ok(())
        } else {
            Err("File not found in cache".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn generate_full_dna_hash(file_path: PathBuf) -> String {
    tauri::async_runtime::spawn_blocking(move || {
        if !crate::utils::is_safe_user_file_path(&file_path) {
            return "0".into();
        }
        calculate_hash(&file_path).unwrap_or_else(|_| "0".into())
    })
    .await
    .unwrap_or_else(|_| "0".into())
}

fn cleanup_empty_vault_parents(start_file: &Path, stop_at_mods: &Path, stop_at_root: &Path) {
    let mut current_dir = start_file.parent().map(|p| p.to_path_buf());
    while let Some(dir) = current_dir {
        if dir == stop_at_mods
            || dir == stop_at_root
            || !crate::utils::path_is_within_root(&dir, stop_at_mods)
        {
            break;
        }
        if std::fs::remove_dir(&dir).is_err() {
            break;
        }
        current_dir = dir.parent().map(|p| p.to_path_buf());
    }
}

#[tauri::command]
pub async fn resolve_dna_match(
    path: String,
    existing_name: String,
    action: String,
    move_original: Option<bool>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = get_saved_coordinates();
        if cfg.vault_path.trim().is_empty() {
            return Err("Vault path not configured.".into());
        }
        let vault_root = crate::utils::get_vault_root_dir(&cfg.vault_path);
        let vault_mods = crate::utils::get_vault_mods_lane(&cfg.vault_path);
        let allowed_vault_roots = vec![vault_root.clone(), vault_mods.clone()];

        let source = Path::new(&path);
        if !crate::utils::is_safe_user_file_path(source) {
            return Err("Blocked: unsafe source path.".into());
        }
        let is_tmp_conflict = source
            .extension()
            .map_or(false, |ext| ext.to_string_lossy() == "tmp_sanctuary_conflict");
        if is_tmp_conflict {
            crate::utils::ensure_strict_descendant_of_roots(source, &allowed_vault_roots)?;
        }

        let mut resolved_existing = existing_name.clone();
        if resolved_existing.is_empty() {
            resolved_existing = path.replace(".tmp_sanctuary_conflict", "");
        }
        let existing = Path::new(&resolved_existing);

        let is_external_source = crate::utils::ensure_path_within_roots(source, &allowed_vault_roots).is_err();
        let should_move_original = is_external_source
            && move_original.unwrap_or_else(|| {
                cfg.ingest_file_mode
                    .as_deref()
                    .map(|m| m.eq_ignore_ascii_case("move"))
                    .unwrap_or(false)
            });

        if action == "replace" {
            crate::utils::ensure_strict_descendant_of_roots(existing, &allowed_vault_roots)?;

            let s_canon = crate::utils::resolve_canonical_target(source)
                .unwrap_or_else(|_| source.to_path_buf());
            let e_canon = crate::utils::resolve_canonical_target(existing)
                .unwrap_or_else(|_| existing.to_path_buf());

            if source.exists() && s_canon != e_canon {
                if let Some(parent) = existing.parent() {
                    let _ = std::fs::create_dir_all(parent);
                    let mut source_file_name = source
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string();
                    if source_file_name.ends_with(".tmp_sanctuary_conflict") {
                        source_file_name = source_file_name.replace(".tmp_sanctuary_conflict", "");
                    }
                    if !crate::utils::is_safe_single_filename(&source_file_name) {
                        return Err("Blocked: invalid target filename.".into());
                    }
                    let new_target = parent.join(&source_file_name);
                    crate::utils::ensure_strict_descendant_of_roots(
                        &new_target,
                        &allowed_vault_roots,
                    )?;

                    let is_setting_ext = new_target
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| {
                            matches!(
                                e.to_lowercase().as_str(),
                                "cfg" | "ini" | "json" | "txt" | "xml" | "toml" | "yaml" | "yml" | "log"
                            )
                        })
                        .unwrap_or(false);

                    if !is_setting_ext && existing.exists() {
                        let _ = crate::utils::archive_mod_binary_version(
                            &cfg.vault_path,
                            existing,
                            None,
                            None,
                            None,
                        );
                    }

                    let n_canon = crate::utils::resolve_canonical_target(&new_target)
                        .unwrap_or_else(|_| new_target.clone());

                    if s_canon != n_canon && new_target.exists() {
                        let _ = std::fs::remove_file(&new_target);
                    }

                    let copy_result = if s_canon == n_canon {
                        Ok(0)
                    } else {
                        std::fs::copy(source, &new_target)
                    };

                    match copy_result {
                        Ok(_) => {
                            let now = filetime::FileTime::now();
                            let _ = filetime::set_file_times(&new_target, now, now);

                            if !is_setting_ext {
                                let _ = crate::utils::archive_mod_binary_version(
                                    &cfg.vault_path,
                                    &new_target,
                                    None,
                                    None,
                                    None,
                                );
                            }

                            let n_canon_final = crate::utils::resolve_canonical_target(&new_target)
                                .unwrap_or_else(|_| new_target.clone());
                            if e_canon != n_canon_final && existing.exists() {
                                let _ = std::fs::remove_file(existing);
                            }

                            if is_tmp_conflict {
                                let _ = std::fs::remove_file(source);
                                cleanup_empty_vault_parents(source, &vault_mods, &vault_root);
                            } else if should_move_original
                                && s_canon != n_canon_final
                                && crate::utils::is_safe_user_file_path(source)
                            {
                                let _ = std::fs::remove_file(source);
                            }
                        }
                        Err(e) => {
                            return Err(format!("FAILED_TO_COPY: {}", e));
                        }
                    }
                }
            }
        } else if action == "discard" || action == "ignore" {
            if is_tmp_conflict {
                let _ = std::fs::remove_file(source);
                cleanup_empty_vault_parents(source, &vault_mods, &vault_root);
            } else if should_move_original
                && action == "discard"
                && crate::utils::is_safe_user_file_path(source)
            {
                let _ = std::fs::remove_file(source);
            }
        }

        Ok("Resolved".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn slim_mod_entry_thumbnails(
    obj: &mut serde_json::Map<String, serde_json::Value>,
    thumbs_dir: Option<&Path>,
    dedup_map: &mut std::collections::HashMap<u64, String>,
) -> bool {
    use std::hash::{Hash, Hasher};
    let mut changed = false;

    let pick_str = |m: &serde_json::Map<String, serde_json::Value>, k: &str| -> Option<String> {
        m.get(k)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "null")
            .map(str::to_string)
    };

    let cand = pick_str(obj, "image_url")
        .or_else(|| pick_str(obj, "imageUrl"))
        .or_else(|| pick_str(obj, "preview_data_url"));

    if obj.remove("preview_data_url").is_some() {
        changed = true;
    }
    if obj.remove("imageUrl").is_some() {
        changed = true;
    }

    if let Some(raw_img) = cand {
        if raw_img.starts_with("data:image/") {
            if let Some(td) = thumbs_dir {
                let mut h = std::collections::hash_map::DefaultHasher::new();
                raw_img.hash(&mut h);
                let sig = h.finish();
                let resolved_path = if let Some(existing) = dedup_map.get(&sig) {
                    Some(existing.clone())
                } else if let Some(written) =
                    crate::commands::library::decode_image_data_url_to_disk_path(
                        td, &raw_img,
                    )
                {
                    dedup_map.insert(sig, written.clone());
                    Some(written)
                } else {
                    None
                };

                if let Some(disk_p) = resolved_path {
                    obj.insert("image_url".to_string(), serde_json::Value::String(disk_p));
                } else {
                    obj.remove("image_url");
                }
                changed = true;
            }
        } else if obj.get("image_url").and_then(|v| v.as_str()) != Some(raw_img.as_str()) {
            obj.insert("image_url".to_string(), serde_json::Value::String(raw_img));
            changed = true;
        }
    }

    if let Some(serde_json::Value::Array(flavors)) = obj.get_mut("flavors") {
        for fl in flavors.iter_mut() {
            if let Some(fl_obj) = fl.as_object_mut() {
                if slim_mod_entry_thumbnails(fl_obj, thumbs_dir, dedup_map) {
                    changed = true;
                }
            }
        }
    }

    changed
}

///Migrates inline `data:image/...;base64,...` thumbnails and duplicate `preview_data_url` / `imageUrl`
///fields out of `master_registry_cache` into `.sanctuary_thumbs/<sha256>.png` files on disk, shrinking
///75+ MB JSON payloads down to ~1.7 MB so WebView2 never allocates 1+ GB of Base64 strings in V8.
pub fn slim_master_cache_json_payload(vault_path: &str, raw_json: &str) -> Option<String> {
    if !raw_json.contains("data:image/")
        && !raw_json.contains("\"preview_data_url\"")
        && !raw_json.contains("\"imageUrl\"")
    {
        return None;
    }
    let mut parsed: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let arr = parsed.as_array_mut()?;
    let thumbs_dir =
        crate::commands::library::resolve_vault_thumbs_dir(
            vault_path,
        );
    let mut dedup_map = std::collections::HashMap::<u64, String>::new();
    let mut any_changed = false;
    for item in arr.iter_mut() {
        if let Some(obj) = item.as_object_mut() {
            if slim_mod_entry_thumbnails(obj, thumbs_dir.as_deref(), &mut dedup_map) {
                any_changed = true;
            }
        }
    }
    if !any_changed {
        return None;
    }
    serde_json::to_string(&parsed).ok()
}

fn schedule_sqlite_bloat_compaction(vault_path: String) {
    static COMPACTED_VAULTS: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashSet<String>>,
    > = std::sync::OnceLock::new();
    let guard_set =
        COMPACTED_VAULTS.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()));
    if let Ok(mut g) = guard_set.lock() {
        if !g.insert(vault_path.clone()) {
            return;
        }
    }
    std::thread::spawn(move || {
        // Wait until initial startup queries settle before checkpointing WAL & vacuuming freed pages
        std::thread::sleep(std::time::Duration::from_secs(4));
        if let Ok(db) = crate::utils::open_db_conn(&vault_path) {
            if let Ok(conn) = db.lock() {
                let _ = conn.execute("DELETE FROM radar_analyzer_cache", []);
                let _ = conn.execute(
                    "DELETE FROM preview_thumbnails WHERE data_url LIKE 'data:image/%'",
                    [],
                );
                let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
            }
        }
    });
}

#[tauri::command]
pub async fn save_master_cache(vault_path: String, content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let payload = slim_master_cache_json_payload(&vault_path, &content).unwrap_or(content);
        crate::utils::set_vault_kv(&vault_path, "master_registry_cache", &payload);
        if let Ok(db) = crate::utils::open_db_conn(&vault_path) {
            if let Ok(conn) = db.lock() {
                let _ = conn.execute_batch("PRAGMA wal_checkpoint(PASSIVE);");
            }
        }
        Ok("Saved".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn load_master_cache(vault_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some((raw, _)) = crate::utils::get_vault_kv(&vault_path, "master_registry_cache") {
            if !raw.trim().is_empty() {
                if let Some(slimmed) = slim_master_cache_json_payload(&vault_path, &raw) {
                    crate::utils::set_vault_kv(&vault_path, "master_registry_cache", &slimmed);
                    schedule_sqlite_bloat_compaction(vault_path);
                    return Ok(slimmed);
                }
                // Also compact if `.sanctuary_cache.db` or `.wal` on disk still exceeds 120 MB from prior runs
                let db_path = crate::utils::get_cache_path(&vault_path);
                let wal_path = PathBuf::from(format!("{}-wal", db_path.to_string_lossy()));
                let total_bytes = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0)
                    + std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
                if total_bytes > 120 * 1024 * 1024 {
                    schedule_sqlite_bloat_compaction(vault_path);
                }
                return Ok(raw);
            }
        }
        Ok("[]".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn purge_vault_artifacts(vault_path: String, filenames: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if vault_path.trim().is_empty() {
            return Err("Vault path not configured.".into());
        }
        let mut deleted = 0;
        let vault_root = crate::utils::get_vault_root_dir(&vault_path);
        let vault_mods_lane = crate::utils::get_vault_mods_lane(&vault_path);
        let allowed_roots = vec![vault_root.clone(), vault_mods_lane.clone()];

        for filename in filenames {
            let trimmed_rel = filename.trim().trim_start_matches(&['/', '\\'][..]);
            if trimmed_rel.is_empty() {
                continue;
            }
            let rel_path = std::path::Path::new(trimmed_rel);
            if !rel_path
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
            {
                continue;
            }
            let candidates = [
                vault_root.join(rel_path),
                vault_mods_lane.join(rel_path),
            ];
            for path in candidates {
                if crate::utils::ensure_strict_descendant_of_roots(&path, &allowed_roots).is_err()
                    || !crate::utils::is_safe_user_file_path(&path)
                {
                    continue;
                }
                if path.exists() || std::fs::symlink_metadata(&path).is_ok() {
                    let mut deleted_names = Vec::new();
                    if path.is_dir() {
                        for entry in walkdir::WalkDir::new(&path)
                            .into_iter()
                            .filter_map(|e| e.ok())
                        {
                            if entry.file_type().is_file() {
                                if let Some(fname) = entry.file_name().to_str() {
                                    deleted_names.push(fname.to_string());
                                }
                            }
                        }
                        let _ = crate::utils::remove_dir_all_clearing_readonly(&path);
                    } else {
                        if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
                            deleted_names.push(fname.to_string());
                        }
                        let _ = crate::utils::remove_file_clearing_readonly(&path);
                    }

                    cleanup_empty_vault_parents(&path, &vault_mods_lane, &vault_root);

                    crate::utils::cleanup_live_counterparts_on_delete(&path, &deleted_names);
                    deleted += 1;
                }
            }
        }
        Ok(format!("Purged {} artifacts.", deleted))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_archived_mod_versions(
    vault_path: String,
) -> Result<Vec<crate::utils::ArchivedModVersion>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let mut results = Vec::new();
        for entries in index.into_values() {
            for entry in entries {
                if !entry.backup_rel_path.is_empty() {
                    let full = backups_mods
                        .join(entry.backup_rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
                    if full.exists() {
                        results.push(entry);
                    }
                }
            }
        }
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct ModVersionPoolItem {
    pub rel_path: String,
    pub dna_hash: String,
    pub backup_rel_path: String,
    pub mod_version: String,
    pub compatible_versions: Vec<String>,
    pub recorded_at: u64,
    pub size_bytes: u64,
    pub is_active: bool,
    #[serde(default)]
    pub is_pinned: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct ModVersionPoolStatus {
    pub enabled: bool,
    pub total_bytes: u64,
    pub reclaimable_bytes: u64,
    pub total_versions: usize,
    pub older_versions: usize,
    pub items: Vec<ModVersionPoolItem>,
}

fn cleanup_empty_backup_parents(file_path: &Path, backups_mods_root: &Path) {
    let mut cur = file_path.parent().map(|p| p.to_path_buf());
    while let Some(dir) = cur {
        if dir == backups_mods_root
            || !crate::utils::path_is_within_root(&dir, backups_mods_root)
        {
            break;
        }
        if std::fs::remove_dir(&dir).is_err() {
            break;
        }
        cur = dir.parent().map(|p| p.to_path_buf());
    }
}

#[tauri::command]
pub async fn get_mod_version_pool_status(
    vault_path: String,
) -> Result<ModVersionPoolStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let enabled = crate::utils::is_mod_version_archiving_enabled(&vault_path);
        let index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let mods_lane = crate::utils::get_vault_mods_lane(&vault_path);
        let cache = load_cache(&vault_path);
        let pinned_map = crate::utils::load_pinned_mod_versions(&vault_path);

        let mut total_bytes: u64 = 0;
        let mut reclaimable_bytes: u64 = 0;
        let mut total_versions: usize = 0;
        let mut older_versions: usize = 0;
        let mut raw_items: Vec<ModVersionPoolItem> = Vec::new();

        for entries in index.into_values() {
            if entries.is_empty() {
                continue;
            }
            let rel_norm = &entries[0].rel_path;
            let active_full = mods_lane.join(rel_norm.replace('/', std::path::MAIN_SEPARATOR_STR));
            let active_full_str = active_full.to_string_lossy().to_string();
            let active_hash = if let Some(c) = cache.get(&active_full_str) {
                if !c.dna_hash.is_empty() && active_full.exists() {
                    c.dna_hash.to_lowercase()
                } else if active_full.exists() {
                    calculate_hash(&active_full).unwrap_or_default().to_lowercase()
                } else {
                    String::new()
                }
            } else if active_full.exists() {
                calculate_hash(&active_full).unwrap_or_default().to_lowercase()
            } else {
                String::new()
            };

            for entry in entries.into_iter().rev() {
                if entry.backup_rel_path.is_empty() {
                    continue;
                }
                let full = backups_mods
                    .join(entry.backup_rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
                if !full.exists() {
                    continue;
                }
                let size_bytes = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
                let is_active =
                    !active_hash.is_empty() && entry.dna_hash.eq_ignore_ascii_case(&active_hash);
                let is_pinned = crate::utils::is_mod_version_pinned(&pinned_map, &entry.rel_path);
                raw_items.push(ModVersionPoolItem {
                    rel_path: entry.rel_path,
                    dna_hash: entry.dna_hash,
                    backup_rel_path: entry.backup_rel_path,
                    mod_version: entry.mod_version,
                    compatible_versions: entry.compatible_versions,
                    recorded_at: entry.recorded_at,
                    size_bytes,
                    is_active,
                    is_pinned,
                });
            }
        }

        // Consolidate by normalized Vault-relative path + dna_hash so identical leaf names in different mod folders stay isolated
        let mut by_rel_key: std::collections::HashMap<String, Vec<ModVersionPoolItem>> =
            std::collections::HashMap::new();
        for item in raw_items {
            let rel_key = crate::utils::normalize_mod_version_key(&item.rel_path);
            let group = by_rel_key.entry(rel_key).or_default();
            if let Some(existing) = group
                .iter_mut()
                .find(|x| x.dna_hash.eq_ignore_ascii_case(&item.dna_hash))
            {
                if item.is_active && !existing.is_active {
                    existing.is_active = true;
                    existing.rel_path = item.rel_path;
                }
                if existing.mod_version.is_empty() && !item.mod_version.is_empty() {
                    existing.mod_version = item.mod_version;
                }
                for cv in item.compatible_versions {
                    if !existing
                        .compatible_versions
                        .iter()
                        .any(|c| c.eq_ignore_ascii_case(&cv))
                    {
                        existing.compatible_versions.push(cv);
                    }
                }
                if item.recorded_at > existing.recorded_at {
                    existing.recorded_at = item.recorded_at;
                }
            } else {
                group.push(item);
            }
        }

        let mut items: Vec<ModVersionPoolItem> = Vec::new();
        for (_, mut group) in by_rel_key {
            // Sort newest first; prefer items with known compatible_versions when breaking ties
            group.sort_by(|a, b| {
                let a_has_meta = !a.compatible_versions.is_empty() || !a.mod_version.is_empty();
                let b_has_meta = !b.compatible_versions.is_empty() || !b.mod_version.is_empty();
                b.recorded_at
                    .cmp(&a.recorded_at)
                    .then_with(|| b_has_meta.cmp(&a_has_meta))
                    .then_with(|| b.is_active.cmp(&a.is_active))
            });

            // Enforce at most one active version per binary filename
            let mut found_active = false;
            for v in group.iter_mut() {
                if v.is_active {
                    if !found_active {
                        found_active = true;
                    } else {
                        v.is_active = false;
                    }
                }
            }

            for v in group {
                total_bytes += v.size_bytes;
                total_versions += 1;
                if !v.is_active {
                    reclaimable_bytes += v.size_bytes;
                    older_versions += 1;
                }
                items.push(v);
            }
        }

        items.sort_by(|a, b| {
            a.rel_path
                .to_lowercase()
                .cmp(&b.rel_path.to_lowercase())
                .then_with(|| b.recorded_at.cmp(&a.recorded_at))
                .then_with(|| b.is_active.cmp(&a.is_active))
        });

        Ok(ModVersionPoolStatus {
            enabled,
            total_bytes,
            reclaimable_bytes,
            total_versions,
            older_versions,
            items,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_mod_version_archiving_enabled(
    vault_path: String,
    enabled: bool,
) -> Result<bool, String> {
    crate::utils::set_vault_kv(
        &vault_path,
        "archive_mod_versions",
        if enabled { "true" } else { "false" },
    );
    Ok(enabled)
}

#[tauri::command]
pub async fn delete_archived_mod_version(
    vault_path: String,
    rel_path: String,
    dna_hash: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let key = crate::utils::normalize_mod_version_key(&rel_path);
        let mut changed = false;

        for (k, entries) in index.iter_mut() {
            let k_norm = crate::utils::normalize_mod_version_key(k);
            let same_target = k_norm == key
                || (!key.contains('/') && !k_norm.contains('/') && k_norm == key);
            if same_target {
                entries.retain(|entry| {
                    if entry.dna_hash.eq_ignore_ascii_case(&dna_hash) {
                        if !entry.backup_rel_path.is_empty() {
                            let full = backups_mods.join(
                                entry
                                    .backup_rel_path
                                    .replace('/', std::path::MAIN_SEPARATOR_STR),
                            );
                            if full.exists()
                                && crate::utils::ensure_strict_descendant_of_roots(
                                    &full,
                                    &[backups_mods.clone()],
                                )
                                .is_ok()
                            {
                                let _ = std::fs::remove_file(&full);
                                cleanup_empty_backup_parents(&full, &backups_mods);
                            }
                        }
                        changed = true;
                        false
                    } else {
                        true
                    }
                });
            }
        }

        if changed {
            index.retain(|_, v| !v.is_empty());
            crate::utils::save_mod_versions_index(&vault_path, &index);
        }

        Ok("Deleted".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn prune_archived_mod_versions(
    vault_path: String,
    keep_active_only: bool,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let mods_lane = crate::utils::get_vault_mods_lane(&vault_path);
        let cache = load_cache(&vault_path);
        let mut removed_count: usize = 0;

        for entries in index.values_mut() {
            if entries.is_empty() {
                continue;
            }
            let rel_norm = entries[0].rel_path.clone();
            let active_full = mods_lane.join(rel_norm.replace('/', std::path::MAIN_SEPARATOR_STR));
            let active_full_str = active_full.to_string_lossy().to_string();
            let active_hash = if keep_active_only {
                if let Some(c) = cache.get(&active_full_str) {
                    if !c.dna_hash.is_empty() && active_full.exists() {
                        c.dna_hash.to_lowercase()
                    } else if active_full.exists() {
                        calculate_hash(&active_full).unwrap_or_default().to_lowercase()
                    } else {
                        String::new()
                    }
                } else if active_full.exists() {
                    calculate_hash(&active_full).unwrap_or_default().to_lowercase()
                } else {
                    String::new()
                }
            } else {
                String::new()
            };

            entries.retain(|entry| {
                let keep = keep_active_only
                    && !active_hash.is_empty()
                    && entry.dna_hash.eq_ignore_ascii_case(&active_hash);
                if !keep {
                    if !entry.backup_rel_path.is_empty() {
                        let full = backups_mods.join(
                            entry
                                .backup_rel_path
                                .replace('/', std::path::MAIN_SEPARATOR_STR),
                        );
                        if full.exists()
                            && crate::utils::ensure_strict_descendant_of_roots(
                                &full,
                                &[backups_mods.clone()],
                            )
                            .is_ok()
                        {
                            let _ = std::fs::remove_file(&full);
                            cleanup_empty_backup_parents(&full, &backups_mods);
                        }
                    }
                    removed_count += 1;
                }
                keep
            });
        }

        index.retain(|_, v| !v.is_empty());
        crate::utils::save_mod_versions_index(&vault_path, &index);

        Ok(removed_count)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn resolve_archived_version_entry<'a>(
    index: &'a std::collections::HashMap<String, Vec<crate::utils::ArchivedModVersion>>,
    rel_key: &str,
    dna_hash: &str,
) -> Option<&'a crate::utils::ArchivedModVersion> {
    if let Some(found) = index
        .get(rel_key)
        .and_then(|entries| entries.iter().find(|e| e.dna_hash.eq_ignore_ascii_case(dna_hash)))
    {
        return Some(found);
    }
    if !rel_key.is_empty() && !rel_key.contains('/') {
        return index.values().flat_map(|v| v.iter()).find(|e| {
            let e_norm = crate::utils::normalize_mod_version_key(&e.rel_path);
            let e_file = Path::new(&e_norm)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            e_file == rel_key && e.dna_hash.eq_ignore_ascii_case(dna_hash)
        });
    }
    None
}

fn materialize_single_archived_mod_version(
    mods_lane: &Path,
    backups_mods: &Path,
    target_rel_path: &str,
    target_entry: &crate::utils::ArchivedModVersion,
    cache: &mut crate::state::BunkerCache,
    pinned_map: &mut std::collections::HashMap<String, String>,
) -> Result<bool, String> {
    let b_full = backups_mods.join(
        target_entry
            .backup_rel_path
            .replace('/', std::path::MAIN_SEPARATOR_STR),
    );
    if !b_full.exists() {
        return Err("Archived binary missing on disk.".into());
    }
    crate::utils::ensure_strict_descendant_of_roots(&b_full, &[backups_mods.to_path_buf()])?;

    let effective_rel = if target_rel_path.trim().is_empty() {
        target_entry.rel_path.replace('\\', "/")
    } else {
        target_rel_path.replace('\\', "/")
    };
    let active_full = mods_lane.join(effective_rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    crate::utils::ensure_strict_descendant_of_roots(&active_full, &[mods_lane.to_path_buf()])?;

    let _ = std::fs::create_dir_all(mods_lane);
    if let Some(ap) = active_full.parent() {
        let _ = std::fs::create_dir_all(ap);
    }
    if active_full.exists() {
        let _ = crate::utils::remove_file_clearing_readonly(&active_full);
    }
    std::fs::hard_link(&b_full, &active_full)
        .or_else(|_| crate::utils::create_symlink_file(&b_full, &active_full))
        .or_else(|_| std::fs::copy(&b_full, &active_full).map(|_| ()))
        .map_err(|e| e.to_string())?;

    let active_full_str = active_full.to_string_lossy().to_string();
    let mtime = std::fs::metadata(&active_full)
        .and_then(|m| m.modified())
        .unwrap_or(std::time::SystemTime::UNIX_EPOCH)
        .duration_since(std::time::SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Some(c) = cache.get_mut(&active_full_str) {
        c.dna_hash = target_entry.dna_hash.clone();
        c.mtime = mtime;
    } else {
        cache.insert(
            active_full_str,
            crate::state::CacheEntry {
                mtime,
                dna_hash: target_entry.dna_hash.clone(),
                explicitly_local: false,
                quarantined: false,
                heuristic_malware_sig: None,
                heuristic_sigs_mtime: 0,
            },
        );
    }

    let pin_key = crate::utils::normalize_mod_version_key(&effective_rel);
    if !pin_key.is_empty() {
        pinned_map.insert(pin_key, target_entry.dna_hash.to_lowercase());
    }
    Ok(true)
}

#[tauri::command]
pub async fn activate_archived_mod_version(
    vault_path: String,
    rel_path: String,
    dna_hash: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let mods_lane = crate::utils::get_vault_mods_lane(&vault_path);
        let key = crate::utils::normalize_mod_version_key(&rel_path);

        let target_entry = resolve_archived_version_entry(&index, &key, &dna_hash)
            .ok_or_else(|| "Target version hash not found.".to_string())?;

        let mut cache = load_cache(&vault_path);
        let mut pinned_map = crate::utils::load_pinned_mod_versions(&vault_path);
        materialize_single_archived_mod_version(
            &mods_lane,
            &backups_mods,
            &target_entry.rel_path,
            target_entry,
            &mut cache,
            &mut pinned_map,
        )?;
        save_cache(&vault_path, &cache);
        crate::utils::save_pinned_mod_versions(&vault_path, &pinned_map);

        Ok("Activated".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct ModVersionBatchTarget {
    pub rel_path: String,
    pub dna_hash: String,
}

#[tauri::command]
pub async fn activate_archived_mod_versions_batch(
    vault_path: String,
    targets: Vec<ModVersionBatchTarget>,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let mods_lane = crate::utils::get_vault_mods_lane(&vault_path);
        let mut cache = load_cache(&vault_path);
        let mut pinned_map = crate::utils::load_pinned_mod_versions(&vault_path);
        let mut activated_count = 0usize;

        for target in targets {
            let key = crate::utils::normalize_mod_version_key(&target.rel_path);
            let Some(target_entry) = resolve_archived_version_entry(&index, &key, &target.dna_hash)
            else {
                continue;
            };
            if materialize_single_archived_mod_version(
                &mods_lane,
                &backups_mods,
                &target_entry.rel_path,
                target_entry,
                &mut cache,
                &mut pinned_map,
            )
            .unwrap_or(false)
            {
                activated_count += 1;
            }
        }

        save_cache(&vault_path, &cache);
        crate::utils::save_pinned_mod_versions(&vault_path, &pinned_map);

        Ok(activated_count)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn reset_mod_versions_to_auto(
    vault_path: String,
    rel_paths: Option<Vec<String>>,
    target_game_version: String,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = crate::utils::load_mod_versions_index(&vault_path);
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_path);
        let mods_lane = crate::utils::get_vault_mods_lane(&vault_path);
        let mut cache = load_cache(&vault_path);
        let mut pinned_map = crate::utils::load_pinned_mod_versions(&vault_path);

        let target_keys: std::collections::HashSet<String> = match rel_paths {
            Some(paths) if !paths.is_empty() => paths
                .into_iter()
                .map(|p| crate::utils::normalize_mod_version_key(&p))
                .filter(|k| !k.is_empty())
                .collect(),
            _ => std::collections::HashSet::new(),
        };

        if target_keys.is_empty() {
            pinned_map.clear();
        } else {
            for k in &target_keys {
                pinned_map.remove(k);
                if !k.contains('/') {
                    let leaf = Path::new(k)
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_lowercase();
                    if !leaf.is_empty() {
                        pinned_map.remove(&leaf);
                    }
                }
            }
        }
        crate::utils::save_pinned_mod_versions(&vault_path, &pinned_map);

        let clean_target = target_game_version
            .trim()
            .trim_start_matches(|c: char| c == 'v' || c == 'V' || c == '.')
            .trim();

        // Consolidate candidates by normalized Vault-relative path
        let mut by_rel_key: std::collections::HashMap<
            String,
            Vec<crate::utils::ArchivedModVersion>,
        > = std::collections::HashMap::new();
        let mut rel_paths_by_key: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::new();

        for entries in index.values() {
            if entries.is_empty() {
                continue;
            }
            let first_rel = entries[0].rel_path.replace('\\', "/");
            let rel_key = crate::utils::normalize_mod_version_key(&first_rel);
            if rel_key.is_empty() {
                continue;
            }
            if !target_keys.is_empty() && !target_keys.contains(&rel_key) {
                continue;
            }
            let rel_list = rel_paths_by_key.entry(rel_key.clone()).or_default();
            if !rel_list.iter().any(|p| p.eq_ignore_ascii_case(&first_rel)) {
                rel_list.push(first_rel);
            }
            let group = by_rel_key.entry(rel_key).or_default();
            for entry in entries.iter().rev() {
                if entry.backup_rel_path.is_empty() {
                    continue;
                }
                let b_full = backups_mods.join(
                    entry
                        .backup_rel_path
                        .replace('/', std::path::MAIN_SEPARATOR_STR),
                );
                if !b_full.exists() {
                    continue;
                }
                if let Some(existing) = group
                    .iter_mut()
                    .find(|x| x.dna_hash.eq_ignore_ascii_case(&entry.dna_hash))
                {
                    if entry.recorded_at > existing.recorded_at {
                        existing.recorded_at = entry.recorded_at;
                    }
                    for cv in &entry.compatible_versions {
                        if !existing
                            .compatible_versions
                            .iter()
                            .any(|c| c.eq_ignore_ascii_case(cv))
                        {
                            existing.compatible_versions.push(cv.clone());
                        }
                    }
                } else {
                    group.push(entry.clone());
                }
            }
        }

        let mut synced_count = 0usize;
        for (rel_key, mut group) in by_rel_key {
            if group.is_empty() {
                continue;
            }
            // Sort newest first
            group.sort_by(|a, b| b.recorded_at.cmp(&a.recorded_at));

            // Pick best auto-swap candidate:
            // 1. Newest with explicit compatible_versions matching clean_target
            // 2. Newest compatible (including Any/All/untagged)
            // 3. Newest overall
            let winner = if !clean_target.is_empty() && !clean_target.eq_ignore_ascii_case("unknown")
            {
                group
                    .iter()
                    .find(|c| {
                        !c.compatible_versions.is_empty()
                            && crate::utils::is_game_version_compatible(
                                &c.compatible_versions,
                                clean_target,
                            )
                    })
                    .or_else(|| {
                        group.iter().find(|c| {
                            c.compatible_versions.is_empty()
                                || crate::utils::is_game_version_compatible(
                                    &c.compatible_versions,
                                    clean_target,
                                )
                        })
                    })
                    .or_else(|| group.first())
            } else {
                group.first()
            };

            let Some(winner) = winner else {
                continue;
            };
            let b_full = backups_mods.join(
                winner
                    .backup_rel_path
                    .replace('/', std::path::MAIN_SEPARATOR_STR),
            );
            if !b_full.exists()
                || crate::utils::ensure_strict_descendant_of_roots(&b_full, &[backups_mods.clone()])
                    .is_err()
            {
                continue;
            }

            let target_rels = rel_paths_by_key
                .get(&rel_key)
                .cloned()
                .unwrap_or_else(|| vec![winner.rel_path.replace('\\', "/")]);
            let _ = std::fs::create_dir_all(&mods_lane);
            let mut any_updated = false;

            for rel_target in target_rels {
                let active_full =
                    mods_lane.join(rel_target.replace('/', std::path::MAIN_SEPARATOR_STR));
                if crate::utils::ensure_strict_descendant_of_roots(&active_full, &[mods_lane.clone()])
                    .is_err()
                {
                    continue;
                }
                let active_full_str = active_full.to_string_lossy().to_string();
                let current_hash = if let Some(c) = cache.get(&active_full_str) {
                    if !c.dna_hash.is_empty() && active_full.exists() {
                        c.dna_hash.to_lowercase()
                    } else if active_full.exists() {
                        calculate_hash(&active_full).unwrap_or_default().to_lowercase()
                    } else {
                        String::new()
                    }
                } else {
                    String::new()
                };

                if !current_hash.is_empty()
                    && current_hash.eq_ignore_ascii_case(&winner.dna_hash)
                    && active_full.exists()
                {
                    any_updated = true;
                    continue;
                }

                if let Some(ap) = active_full.parent() {
                    let _ = std::fs::create_dir_all(ap);
                }
                if active_full.exists() {
                    let _ = std::fs::remove_file(&active_full);
                }
                if std::fs::hard_link(&b_full, &active_full)
                    .or_else(|_| crate::utils::create_symlink_file(&b_full, &active_full))
                    .or_else(|_| std::fs::copy(&b_full, &active_full).map(|_| ()))
                    .is_ok()
                {
                    any_updated = true;
                    let mtime = std::fs::metadata(&active_full)
                        .and_then(|m| m.modified())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH)
                        .duration_since(std::time::SystemTime::UNIX_EPOCH)
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    if let Some(c) = cache.get_mut(&active_full_str) {
                        c.dna_hash = winner.dna_hash.clone();
                        c.mtime = mtime;
                    } else {
                        cache.insert(
                            active_full_str,
                            crate::state::CacheEntry {
                                mtime,
                                dna_hash: winner.dna_hash.clone(),
                                explicitly_local: false,
                                quarantined: false,
                                heuristic_malware_sig: None,
                                heuristic_sigs_mtime: 0,
                            },
                        );
                    }
                }
            }

            if any_updated {
                synced_count += 1;
            }
        }

        save_cache(&vault_path, &cache);
        Ok(synced_count)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sync_mod_versions_to_game(
    vault_path: String,
    target_game_version: String,
    version_metadata: Vec<crate::utils::ArchivedModVersion>,
) -> Result<Vec<crate::utils::ArchivedModVersion>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(crate::utils::sync_vault_mod_versions_for_game(
            &vault_path,
            &target_game_version,
            &version_metadata,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct OrphanedModArchiveCandidate {
    pub rel_path: String,
    pub dna_hash: String,
    pub mod_version: String,
    pub compatible_versions: Vec<String>,
    pub size_bytes: u64,
    pub recorded_at: u64,
    pub reason: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct OrphanedModArchiveScanReport {
    pub candidates: Vec<OrphanedModArchiveCandidate>,
    pub total_reclaimable_bytes: u64,
    pub surviving_game_versions: Vec<String>,
    pub live_game_version: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PurgeSelectedModArchiveItem {
    pub rel_path: String,
    pub dna_hash: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PurgeSelectedModArchivesResult {
    pub purged_count: usize,
    pub reclaimed_bytes: u64,
}

fn normalize_version_token(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(|c: char| c == 'v' || c == 'V' || c == '=' || c == '>')
        .trim()
        .to_lowercase()
}

fn version_matches_surviving(compat_tag: &str, surviving_versions: &[String]) -> bool {
    let req = normalize_version_token(compat_tag);
    if req.is_empty() {
        return true;
    }
    for sv in surviving_versions {
        let sv_norm = normalize_version_token(sv);
        if sv_norm.is_empty() {
            continue;
        }
        if req == sv_norm
            || sv_norm.starts_with(&format!("{}.", req))
            || req.starts_with(&format!("{}.", sv_norm))
        {
            return true;
        }
    }
    false
}

fn collect_surviving_engine_backup_versions(vault_path: &str) -> Vec<String> {
    let vault_root = crate::utils::get_vault_root_dir(vault_path);
    let backups_dir = vault_root.join("Backups");
    let mut versions: Vec<String> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&backups_dir) {
        for entry in entries.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix("Engine_Core--") {
                if let Some(ver) = rest.split("--").next() {
                    let norm = normalize_version_token(ver);
                    if !norm.is_empty() && !versions.contains(&norm) {
                        versions.push(norm);
                    }
                }
            }
        }
    }
    versions
}

fn collect_json_sha256_hashes(val: &serde_json::Value, out: &mut std::collections::HashSet<String>) {
    match val {
        serde_json::Value::String(s) => {
            let clean = s.trim().to_lowercase();
            if clean.len() == 64 && clean.chars().all(|c| c.is_ascii_hexdigit()) {
                out.insert(clean);
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_json_sha256_hashes(item, out);
            }
        }
        serde_json::Value::Object(map) => {
            for v in map.values() {
                collect_json_sha256_hashes(v, out);
            }
        }
        _ => {}
    }
}

fn collect_blueprint_protected_hashes(vault_path: &str) -> std::collections::HashSet<String> {
    let vault_root = crate::utils::get_vault_root_dir(vault_path);
    let bp_dir = vault_root.join("Blueprints");
    let mut out = std::collections::HashSet::new();
    if let Ok(entries) = std::fs::read_dir(&bp_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("json"))
                    .unwrap_or(false)
            {
                if let Ok(raw) = std::fs::read_to_string(&p) {
                    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                        collect_json_sha256_hashes(&parsed, &mut out);
                    }
                }
            }
        }
    }
    out
}

pub fn scan_orphaned_mod_archives_sync(
    vault_path: &str,
    live_game_version: &str,
    protected_hashes: &[String],
    extra_retained_game_versions: &[String],
) -> OrphanedModArchiveScanReport {
    let clean_live = normalize_version_token(live_game_version);
    let mut surviving = collect_surviving_engine_backup_versions(vault_path);
    if !clean_live.is_empty() && !surviving.contains(&clean_live) {
        surviving.push(clean_live.clone());
    }
    for v in extra_retained_game_versions {
        let norm = normalize_version_token(v);
        if !norm.is_empty() && !surviving.contains(&norm) {
            surviving.push(norm);
        }
    }

    let index = crate::utils::load_mod_versions_index(vault_path);
    let backups_mods = crate::utils::get_vault_backups_mods_dir(vault_path);
    let mods_lane = crate::utils::get_vault_mods_lane(vault_path);
    let cache = load_cache(vault_path);
    let pins = crate::utils::load_pinned_mod_versions(vault_path);

    let mut protected_set = collect_blueprint_protected_hashes(vault_path);
    for h in protected_hashes {
        let clean = h.trim().to_lowercase();
        if !clean.is_empty() {
            protected_set.insert(clean);
        }
    }

    let mut candidates: Vec<OrphanedModArchiveCandidate> = Vec::new();
    let mut total_reclaimable_bytes = 0u64;

    for entries in index.values() {
        for entry in entries {
            let entry_hash = entry.dna_hash.trim().to_lowercase();
            if entry_hash.is_empty() || entry.backup_rel_path.trim().is_empty() {
                continue;
            }
            if entry.compatible_versions.is_empty() {
                continue;
            }
            if protected_set.contains(&entry_hash) {
                continue;
            }

            let key = crate::utils::normalize_mod_version_key(&entry.rel_path);
            let leaf_key = Path::new(&key)
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let is_pinned_hash = pins
                .get(&key)
                .or_else(|| pins.get(&leaf_key))
                .map(|p| p.eq_ignore_ascii_case(&entry_hash))
                .unwrap_or(false);
            if is_pinned_hash {
                continue;
            }

            let active_full = mods_lane.join(entry.rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
            let active_full_str = active_full.to_string_lossy().to_string();
            let active_hash = if active_full.exists() {
                cache
                    .get(&active_full_str)
                    .map(|c| c.dna_hash.trim().to_lowercase())
                    .filter(|h| !h.is_empty())
                    .unwrap_or_else(|| {
                        calculate_hash(&active_full)
                            .unwrap_or_default()
                            .to_lowercase()
                    })
            } else {
                String::new()
            };
            if !active_hash.is_empty() && active_hash == entry_hash {
                continue;
            }

            let has_surviving_compat = entry
                .compatible_versions
                .iter()
                .any(|ver| version_matches_surviving(ver, &surviving));
            if has_surviving_compat {
                continue;
            }

            let full = backups_mods.join(
                entry
                    .backup_rel_path
                    .replace('/', std::path::MAIN_SEPARATOR_STR),
            );
            if !full.exists()
                || crate::utils::ensure_strict_descendant_of_roots(&full, &[backups_mods.clone()])
                    .is_err()
            {
                continue;
            }
            let size_bytes = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
            total_reclaimable_bytes = total_reclaimable_bytes.saturating_add(size_bytes);
            candidates.push(OrphanedModArchiveCandidate {
                rel_path: entry.rel_path.clone(),
                dna_hash: entry.dna_hash.clone(),
                mod_version: entry.mod_version.clone(),
                compatible_versions: entry.compatible_versions.clone(),
                size_bytes,
                recorded_at: entry.recorded_at,
                reason: "no_surviving_game_backup".to_string(),
            });
        }
    }

    candidates.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    OrphanedModArchiveScanReport {
        candidates,
        total_reclaimable_bytes,
        surviving_game_versions: surviving,
        live_game_version: clean_live,
    }
}

pub fn purge_selected_mod_archives_sync(
    vault_path: &str,
    items: &[PurgeSelectedModArchiveItem],
) -> Result<PurgeSelectedModArchivesResult, String> {
    if items.is_empty() || vault_path.trim().is_empty() {
        return Ok(PurgeSelectedModArchivesResult {
            purged_count: 0,
            reclaimed_bytes: 0,
        });
    }

    let selected: std::collections::HashSet<(String, String)> = items
        .iter()
        .map(|i| {
            (
                crate::utils::normalize_mod_version_key(&i.rel_path),
                i.dna_hash.trim().to_lowercase(),
            )
        })
        .collect();

    let mut index = crate::utils::load_mod_versions_index(vault_path);
    let backups_mods = crate::utils::get_vault_backups_mods_dir(vault_path);
    let mods_lane = crate::utils::get_vault_mods_lane(vault_path);
    let cache = load_cache(vault_path);

    let mut purged_count = 0usize;
    let mut reclaimed_bytes = 0u64;
    let mut changed = false;

    for (k, entries) in index.iter_mut() {
        let k_norm = crate::utils::normalize_mod_version_key(k);
        entries.retain(|entry| {
            let e_key = crate::utils::normalize_mod_version_key(&entry.rel_path);
            let e_hash = entry.dna_hash.trim().to_lowercase();
            let matches_selection = selected.contains(&(e_key.clone(), e_hash.clone()))
                || selected.contains(&(k_norm.clone(), e_hash.clone()));
            if !matches_selection {
                return true;
            }

            let active_full =
                mods_lane.join(entry.rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
            let active_full_str = active_full.to_string_lossy().to_string();
            let active_hash = if active_full.exists() {
                cache
                    .get(&active_full_str)
                    .map(|c| c.dna_hash.trim().to_lowercase())
                    .filter(|h| !h.is_empty())
                    .unwrap_or_else(|| {
                        calculate_hash(&active_full)
                            .unwrap_or_default()
                            .to_lowercase()
                    })
            } else {
                String::new()
            };
            if !active_hash.is_empty() && active_hash == e_hash {
                return true;
            }

            if !entry.backup_rel_path.trim().is_empty() {
                let full = backups_mods.join(
                    entry
                        .backup_rel_path
                        .replace('/', std::path::MAIN_SEPARATOR_STR),
                );
                if full.exists()
                    && crate::utils::ensure_strict_descendant_of_roots(
                        &full,
                        &[backups_mods.clone()],
                    )
                    .is_ok()
                {
                    let len = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
                    if std::fs::remove_file(&full).is_ok() {
                        cleanup_empty_backup_parents(&full, &backups_mods);
                        reclaimed_bytes = reclaimed_bytes.saturating_add(len);
                    }
                }
            }

            purged_count += 1;
            changed = true;
            false
        });
    }

    index.retain(|_, v| !v.is_empty());
    if changed {
        crate::utils::save_mod_versions_index(vault_path, &index);
    }

    Ok(PurgeSelectedModArchivesResult {
        purged_count,
        reclaimed_bytes,
    })
}

#[tauri::command]
pub async fn scan_orphaned_mod_archives(
    vault_path: String,
    live_game_version: Option<String>,
    protected_hashes: Option<Vec<String>>,
    extra_retained_game_versions: Option<Vec<String>>,
) -> Result<OrphanedModArchiveScanReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(scan_orphaned_mod_archives_sync(
            &vault_path,
            live_game_version.as_deref().unwrap_or(""),
            protected_hashes.as_deref().unwrap_or(&[]),
            extra_retained_game_versions.as_deref().unwrap_or(&[]),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn purge_selected_mod_archives(
    vault_path: String,
    items: Vec<PurgeSelectedModArchiveItem>,
) -> Result<PurgeSelectedModArchivesResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        purge_selected_mod_archives_sync(&vault_path, &items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_and_purge_orphaned_mod_archives_preserves_protected_and_deletes_selected_only() {
        let base = std::env::temp_dir().join(format!("sanctuary_orphan_pool_{}", uuid::Uuid::new_v4()));
        let vault_root = base.join("Vault");
        let vault_str = vault_root.to_string_lossy().to_string();
        let mods_dir = vault_root.join("Mods");
        let backups_mods = crate::utils::get_vault_backups_mods_dir(&vault_str);
        let surviving_backup = vault_root.join("Backups").join("Engine_Core--1.2.0--2026-12-01");
        let blueprints_dir = vault_root.join("Blueprints");
        std::fs::create_dir_all(&mods_dir).unwrap();
        std::fs::create_dir_all(&backups_mods).unwrap();
        std::fs::create_dir_all(&surviving_backup).unwrap();
        std::fs::create_dir_all(&blueprints_dir).unwrap();

        let make_archive = |rel: &str, hash: &str, compat: Vec<&str>, content: &[u8]| {
            let b_rel = format!("{}/{}", &hash[..12], Path::new(rel).file_name().unwrap().to_string_lossy());
            let full = backups_mods.join(b_rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(&full, content).unwrap();
            crate::utils::ArchivedModVersion {
                rel_path: rel.to_string(),
                dna_hash: hash.to_string(),
                backup_rel_path: b_rel,
                mod_version: "1.0".to_string(),
                compatible_versions: compat.into_iter().map(|s| s.to_string()).collect(),
                recorded_at: 100,
            }
        };

        let hash_orphan = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let hash_compat_backup = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        let hash_untagged = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
        let hash_bp_protected = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";

        std::fs::write(
            blueprints_dir.join("test_bp.json"),
            serde_json::json!({ "mods": [{ "dna_hash": hash_bp_protected }] }).to_string(),
        )
        .unwrap();

        let mut idx = std::collections::HashMap::new();
        idx.insert(
            "helper.archive".to_string(),
            vec![
                make_archive("helper.archive", hash_orphan, vec!["1.0.0"], b"ORPHAN_BYTES"),
                make_archive("helper.archive", hash_compat_backup, vec!["1.2.0"], b"SURVIVING_BACKUP_BYTES"),
                make_archive("helper.archive", hash_untagged, vec![], b"UNTAGGED_BYTES"),
                make_archive("helper.archive", hash_bp_protected, vec!["1.0.0"], b"BLUEPRINT_BYTES"),
            ],
        );
        crate::utils::save_mod_versions_index(&vault_str, &idx);

        // Scan dry-run: only hash_orphan should appear
        let report = scan_orphaned_mod_archives_sync(&vault_str, "1.3.0", &[], &[]);
        assert_eq!(report.candidates.len(), 1);
        assert_eq!(report.candidates[0].dna_hash, hash_orphan);

        // Selecting nothing purges zero files
        let zero_res = purge_selected_mod_archives_sync(&vault_str, &[]).unwrap();
        assert_eq!(zero_res.purged_count, 0);

        // Selecting the orphan removes only the orphan
        let purge_res = purge_selected_mod_archives_sync(
            &vault_str,
            &[PurgeSelectedModArchiveItem {
                rel_path: "helper.archive".to_string(),
                dna_hash: hash_orphan.to_string(),
            }],
        )
        .unwrap();
        assert_eq!(purge_res.purged_count, 1);
        assert_eq!(purge_res.reclaimed_bytes, b"ORPHAN_BYTES".len() as u64);

        let after_idx = crate::utils::load_mod_versions_index(&vault_str);
        assert_eq!(after_idx.get("helper.archive").unwrap().len(), 3);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn slim_master_cache_migrates_6x_base64_thumbnails_to_single_disk_file() {
        let base = std::env::temp_dir().join(format!(
            "sanctuary_slim_master_cache_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&base).unwrap();
        let vault_str = base.to_string_lossy().to_string();

        // 45-byte synthetic PNG payload (> 24-byte minimum)
        let png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
        let data_url = format!("data:image/png;base64,{}", png_b64);

        let bloated = serde_json::json!([
            {
                "name": "SuiteParent",
                "isVirtual": true,
                "image_url": data_url,
                "imageUrl": data_url,
                "preview_data_url": data_url,
                "flavors": [
                    {
                        "name": "ModuleA.bin",
                        "image_url": data_url,
                        "imageUrl": data_url,
                        "preview_data_url": data_url
                    }
                ]
            }
        ])
        .to_string();

        let slimmed = slim_master_cache_json_payload(&vault_str, &bloated)
            .expect("Expected bloated Base64 payload to be slimmed");
        assert!(!slimmed.contains("data:image/"));
        assert!(!slimmed.contains("\"preview_data_url\""));
        assert!(!slimmed.contains("\"imageUrl\""));

        let parsed: serde_json::Value = serde_json::from_str(&slimmed).unwrap();
        let disk_path = parsed[0]["image_url"].as_str().unwrap();
        let flavor_path = parsed[0]["flavors"][0]["image_url"].as_str().unwrap();
        assert_eq!(disk_path, flavor_path);
        assert!(std::path::Path::new(disk_path).is_file());

        // Second pass on already-slimmed JSON returns None in O(N) fast-path
        assert!(slim_master_cache_json_payload(&vault_str, &slimmed).is_none());

        let _ = std::fs::remove_dir_all(&base);
    }
}

