use crate::commands::state_ops::*;
use crate::state::*;
use crate::utils::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const ACTIVE_BLUEPRINT_SAVE_LOCK_KV_KEY: &str = "active_blueprint_save_lock";
const BLUEPRINT_SELECTIVE_LOCKS_KV_KEY: &str = "blueprint_selective_save_locks_v1";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct ActiveBlueprintSaveLockState {
    pub active_blueprint_name: String,
    pub active_slot_id: String,
    pub docs_dir: String,
    pub targets: Vec<String>,
    pub activated_at_secs: u64,
    #[serde(default)]
    pub active_mode: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct LockedSaveClusterRecord {
    pub cluster_id: String,
    pub display_name: String,
    pub primary_name: String,
    pub target_rel: String,
    pub is_directory: bool,
    pub member_rel_paths: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct BlueprintSaveEntry {
    pub blueprint_name: String,
    pub slot_id: String,
    pub mode: String, // "selective" | "full_isolation"
    #[serde(default)]
    pub locked_clusters: Vec<LockedSaveClusterRecord>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct BlueprintSaveRegistry {
    #[serde(default)]
    pub blueprints: BTreeMap<String, BlueprintSaveEntry>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct SaveClusterEntry {
    pub cluster_id: String,
    pub display_name: String,
    pub primary_name: String,
    pub target_rel: String,
    pub is_directory: bool,
    pub member_rel_paths: Vec<String>,
    pub file_count: u64,
    pub total_bytes: u64,
    pub modified_at_secs: u64,
    pub locked_to_blueprint: Option<String>,
    pub is_currently_mounted: bool,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct BlueprintSaveLockStatus {
    pub supported: bool,
    pub locked: bool,
    pub active_blueprint_name: Option<String>,
    pub active_slot_id: Option<String>,
    pub targets: Vec<String>,
    pub slot_exists: bool,
    pub slot_file_count: u64,
    pub slot_total_bytes: u64,
    pub reason: Option<String>,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub locked_cluster_ids: Vec<String>,
    #[serde(default)]
    pub locked_cluster_count: usize,
}

fn sha256_prefix_16(input: &str) -> String {
    let hex_str = hex::encode(Sha256::digest(input.as_bytes()));
    hex_str.chars().take(16).collect()
}

pub fn compute_blueprint_slot_id(blueprint_name: &str) -> String {
    let norm = blueprint_name.trim().to_lowercase();
    sha256_prefix_16(&norm)
}

fn compute_cluster_id(target_rel: &str, is_directory: bool, primary_name: &str) -> String {
    let kind = if is_directory { "dir" } else { "file" };
    let key = format!(
        "{}|{}|{}",
        target_rel.replace('\\', "/").trim().to_lowercase(),
        kind,
        primary_name.trim().to_lowercase()
    );
    sha256_prefix_16(&key)
}

fn clean_display_name(primary_name: &str, is_directory: bool) -> String {
    if is_directory {
        return primary_name.to_string();
    }
    Path::new(primary_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| primary_name.to_string())
}

fn blueprint_saves_scope_dir(vault_path: &str, docs_dir: &Path) -> PathBuf {
    let vault_root = get_vault_root_dir(vault_path);
    let docs_norm = docs_dir
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase();
    vault_root
        .join("Backups")
        .join(".blueprint_saves")
        .join(sha256_prefix_16(&docs_norm))
}

fn unlocked_baseline_dir(scope_dir: &Path) -> PathBuf {
    scope_dir.join("_unlocked_baseline")
}

fn blueprint_slot_dir(scope_dir: &Path, slot_id: &str) -> PathBuf {
    scope_dir.join("slots").join(slot_id)
}

fn blueprint_selective_slot_dir(scope_dir: &Path, slot_id: &str) -> PathBuf {
    blueprint_slot_dir(scope_dir, slot_id).join("selective")
}

fn load_active_save_lock_state(vault_path: &str) -> Option<ActiveBlueprintSaveLockState> {
    let (raw, _) = get_vault_kv(vault_path, ACTIVE_BLUEPRINT_SAVE_LOCK_KV_KEY)?;
    serde_json::from_str::<ActiveBlueprintSaveLockState>(&raw).ok()
}

fn save_active_save_lock_state(vault_path: &str, state: &ActiveBlueprintSaveLockState) {
    if let Ok(raw) = serde_json::to_string(state) {
        set_vault_kv(vault_path, ACTIVE_BLUEPRINT_SAVE_LOCK_KV_KEY, &raw);
    }
}

fn load_save_registry(vault_path: &str) -> BlueprintSaveRegistry {
    if let Some((raw, _)) = get_vault_kv(vault_path, BLUEPRINT_SELECTIVE_LOCKS_KV_KEY) {
        if let Ok(reg) = serde_json::from_str::<BlueprintSaveRegistry>(&raw) {
            return reg;
        }
    }
    BlueprintSaveRegistry::default()
}

fn save_save_registry(vault_path: &str, reg: &BlueprintSaveRegistry) {
    if let Ok(raw) = serde_json::to_string(reg) {
        set_vault_kv(vault_path, BLUEPRINT_SELECTIVE_LOCKS_KV_KEY, &raw);
    }
}

fn count_tree_stats(dir: &Path) -> (u64, u64) {
    if !dir.exists() {
        return (0, 0);
    }
    let mut files = 0u64;
    let mut bytes = 0u64;
    for entry in walkdir::WalkDir::new(dir).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            files += 1;
            bytes = bytes.saturating_add(entry.metadata().map(|m| m.len()).unwrap_or(0));
        }
    }
    (files, bytes)
}

fn modified_secs(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn dir_stats_and_mtime(dir: &Path) -> (u64, u64, u64) {
    if !dir.exists() {
        return (0, 0, 0);
    }
    let mut files = 0u64;
    let mut bytes = 0u64;
    let mut latest = dir.metadata().ok().map(|m| modified_secs(&m)).unwrap_or(0);
    for entry in walkdir::WalkDir::new(dir).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            files += 1;
            if let Ok(m) = entry.metadata() {
                bytes = bytes.saturating_add(m.len());
                let mt = modified_secs(&m);
                if mt > latest {
                    latest = mt;
                }
            }
        }
    }
    (files, bytes, latest)
}

fn validate_target_rel_path(docs_dir: &Path, target_rel: &str) -> Result<PathBuf, String> {
    let target_path = docs_dir.join(target_rel);
    ensure_strict_descendant_of_roots(&target_path, &[docs_dir.to_path_buf()])?;
    Ok(target_path)
}

fn move_target_tree(
    src: &Path,
    dst: &Path,
    allowed_src_root: &Path,
    allowed_dst_root: &Path,
) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    ensure_strict_descendant_of_roots(src, &[allowed_src_root.to_path_buf()])?;
    ensure_strict_descendant_of_roots(dst, &[allowed_dst_root.to_path_buf()])?;

    if dst.exists() {
        if dst.is_dir() {
            std::fs::remove_dir_all(dst)
                .map_err(|e| format!("Failed replacing destination dir {:?}: {}", dst, e))?;
        } else {
            std::fs::remove_file(dst)
                .map_err(|e| format!("Failed replacing destination file {:?}: {}", dst, e))?;
        }
    }

    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating parent directory {:?}: {}", parent, e))?;
    }

    if std::fs::rename(src, dst).is_ok() {
        return Ok(());
    }

    if src.is_dir() {
        super::airgap_journal::copy_save_tree_verified(src, dst)?;
        std::fs::remove_dir_all(src)
            .map_err(|e| format!("Failed cleaning up moved source dir {:?}: {}", src, e))?;
    } else {
        std::fs::copy(src, dst)
            .map_err(|e| format!("Failed copying save file {:?} -> {:?}: {}", src, dst, e))?;
        std::fs::remove_file(src)
            .map_err(|e| format!("Failed cleaning up moved save file {:?}: {}", src, e))?;
    }
    Ok(())
}

fn copy_target_tree(src: &Path, dst: &Path, allowed_dst_root: &Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    ensure_strict_descendant_of_roots(dst, &[allowed_dst_root.to_path_buf()])?;
    if dst.exists() {
        if dst.is_dir() {
            std::fs::remove_dir_all(dst)
                .map_err(|e| format!("Failed clearing clone dir {:?}: {}", dst, e))?;
        } else {
            std::fs::remove_file(dst)
                .map_err(|e| format!("Failed clearing clone file {:?}: {}", dst, e))?;
        }
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating clone parent {:?}: {}", parent, e))?;
    }
    if src.is_dir() {
        super::airgap_journal::copy_save_tree_verified(src, dst)?;
    } else {
        std::fs::copy(src, dst)
            .map_err(|e| format!("Failed cloning save file {:?}: {}", src, e))?;
    }
    Ok(())
}

fn ensure_swap_safe(
    vault_path: &str,
    docs_dir: &Path,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<(), String> {
    if vault_path.trim().is_empty() {
        return Err("Vault path not configured.".to_string());
    }
    if super::airgap::is_any_game_process_running(game_schema) {
        return Err("bp_save_lock_err_game_running".to_string());
    }
    if super::airgap::is_airgap_active_for_docs_with_vault(docs_dir, Some(vault_path), game_schema)
    {
        return Err("bp_save_lock_err_lab_airgap_active".to_string());
    }
    Ok(())
}

fn merge_lock_targets(
    existing: Option<&ActiveBlueprintSaveLockState>,
    discovered: &[String],
) -> Vec<String> {
    let mut merged: Vec<String> = discovered.to_vec();
    if let Some(st) = existing {
        for t in &st.targets {
            if !merged.iter().any(|x| x.eq_ignore_ascii_case(t)) {
                merged.push(t.clone());
            }
        }
    }
    merged
}

#[derive(Debug, Clone)]
struct GroupedSaveCluster {
    cluster_id: String,
    display_name: String,
    primary_name: String,
    primary_lower: String,
    primary_stem_lower: String,
    target_rel: String,
    is_directory: bool,
    member_rel_paths: Vec<String>,
    file_count: u64,
    total_bytes: u64,
    modified_at_secs: u64,
}

fn scan_clusters_in_root(root_dir: &Path, targets: &[String]) -> Vec<GroupedSaveCluster> {
    let mut out = Vec::new();
    for target_rel in targets {
        let target_norm = target_rel.replace('\\', "/").trim_matches('/').to_string();
        if target_norm.is_empty() {
            continue;
        }
        let target_dir = root_dir.join(target_rel);
        if !target_dir.exists() || !target_dir.is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&target_dir) else {
            continue;
        };

        let mut dir_entries: Vec<(String, PathBuf)> = Vec::new();
        let mut file_entries: Vec<(String, u64, u64)> = Vec::new();

        for ent in entries.flatten() {
            let fname = ent.file_name().to_string_lossy().to_string();
            if fname.starts_with('.') {
                continue;
            }
            let Ok(ft) = ent.file_type() else {
                continue;
            };
            if ft.is_dir() {
                dir_entries.push((fname, ent.path()));
            } else if ft.is_file() {
                if let Ok(meta) = ent.metadata() {
                    file_entries.push((fname, meta.len(), modified_secs(&meta)));
                }
            }
        }

        dir_entries.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
        for (dname, dpath) in dir_entries {
            let (fcount, btotal, mtime) = dir_stats_and_mtime(&dpath);
            let cluster_id = compute_cluster_id(&target_norm, true, &dname);
            out.push(GroupedSaveCluster {
                cluster_id,
                display_name: dname.clone(),
                primary_name: dname.clone(),
                primary_lower: dname.to_lowercase(),
                primary_stem_lower: dname.to_lowercase(),
                target_rel: target_norm.clone(),
                is_directory: true,
                member_rel_paths: vec![format!("{}/{}", target_norm, dname)],
                file_count: fcount,
                total_bytes: btotal,
                modified_at_secs: mtime,
            });
        }

        // Sort shortest filename first so primary save files act as roots for co-save chains
        file_entries.sort_by(|a, b| a.0.len().cmp(&b.0.len()).then(a.0.to_lowercase().cmp(&b.0.to_lowercase())));

        let mut file_groups: Vec<GroupedSaveCluster> = Vec::new();
        for (fname, fsize, fmtime) in file_entries {
            let fname_lower = fname.to_lowercase();
            let fname_stem_lower = Path::new(&fname)
                .file_stem()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_else(|| fname_lower.clone());
            let rel_path = format!("{}/{}", target_norm, fname);

            let matched_idx = file_groups.iter().position(|grp| {
                let prefix_dot = format!("{}.", grp.primary_lower);
                fname_lower.starts_with(&prefix_dot)
                    || (!grp.primary_stem_lower.is_empty()
                        && grp.primary_stem_lower == fname_stem_lower)
            });

            if let Some(idx) = matched_idx {
                let grp = &mut file_groups[idx];
                grp.member_rel_paths.push(rel_path);
                grp.file_count += 1;
                grp.total_bytes = grp.total_bytes.saturating_add(fsize);
                if fmtime > grp.modified_at_secs {
                    grp.modified_at_secs = fmtime;
                }
            } else {
                let cluster_id = compute_cluster_id(&target_norm, false, &fname);
                let display_name = clean_display_name(&fname, false);
                file_groups.push(GroupedSaveCluster {
                    cluster_id,
                    display_name,
                    primary_name: fname.clone(),
                    primary_lower: fname_lower,
                    primary_stem_lower: fname_stem_lower,
                    target_rel: target_norm.clone(),
                    is_directory: false,
                    member_rel_paths: vec![rel_path],
                    file_count: 1,
                    total_bytes: fsize,
                    modified_at_secs: fmtime,
                });
            }
        }

        out.extend(file_groups);
    }
    out
}

fn find_matching_live_members(
    docs_dir: &Path,
    rec: &LockedSaveClusterRecord,
) -> Vec<String> {
    let target_norm = rec.target_rel.replace('\\', "/").trim_matches('/').to_string();
    let target_dir = docs_dir.join(&target_norm);
    if !target_dir.exists() || !target_dir.is_dir() {
        return rec.member_rel_paths.clone();
    }
    if rec.is_directory {
        let dir_candidate = target_dir.join(&rec.primary_name);
        if dir_candidate.exists() {
            return vec![format!("{}/{}", target_norm, rec.primary_name)];
        }
        return rec.member_rel_paths.clone();
    }

    let primary_lower = rec.primary_name.to_lowercase();
    let primary_dot = format!("{}.", primary_lower);
    let primary_stem_lower = Path::new(&rec.primary_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| primary_lower.clone());

    let mut matched = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&target_dir) {
        for ent in entries.flatten() {
            let Ok(ft) = ent.file_type() else {
                continue;
            };
            if !ft.is_file() {
                continue;
            }
            let fname = ent.file_name().to_string_lossy().to_string();
            let flow = fname.to_lowercase();
            let fstem = Path::new(&fname)
                .file_stem()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_else(|| flow.clone());
            if flow == primary_lower
                || flow.starts_with(&primary_dot)
                || (!primary_stem_lower.is_empty() && fstem == primary_stem_lower)
            {
                matched.push(format!("{}/{}", target_norm, fname));
            }
        }
    }
    for old_rel in &rec.member_rel_paths {
        if !matched.iter().any(|m| m.eq_ignore_ascii_case(old_rel)) {
            if docs_dir.join(old_rel).exists() {
                matched.push(old_rel.clone());
            }
        }
    }
    if matched.is_empty() {
        rec.member_rel_paths.clone()
    } else {
        matched
    }
}

fn move_cluster_members(
    member_rel_paths: &[String],
    src_root: &Path,
    dst_root: &Path,
) -> Result<(), String> {
    for rel in member_rel_paths {
        let src = src_root.join(rel);
        if src.exists() {
            let dst = dst_root.join(rel);
            move_target_tree(&src, &dst, src_root, dst_root)?;
        }
    }
    Ok(())
}

pub fn list_blueprint_save_clusters_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    active_blueprint_name: Option<&str>,
) -> Vec<SaveClusterEntry> {
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if config.vault_path.trim().is_empty() || effective_docs.trim().is_empty() {
        return Vec::new();
    }
    let docs_dir = PathBuf::from(effective_docs.trim());
    let active_state = load_active_save_lock_state(&config.vault_path);
    let discovered_targets =
        super::airgap_journal::resolve_deduplicated_save_targets(&docs_dir, game_schema);
    let targets = merge_lock_targets(active_state.as_ref(), &discovered_targets);
    if targets.is_empty() {
        return Vec::new();
    }

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let baseline_dir = unlocked_baseline_dir(&scope_dir);
    let reg = load_save_registry(&config.vault_path);

    let mut ownership_map: BTreeMap<String, String> = BTreeMap::new();
    for entry in reg.blueprints.values() {
        if entry.mode == "selective" {
            for lc in &entry.locked_clusters {
                ownership_map.insert(lc.cluster_id.clone(), entry.blueprint_name.clone());
            }
        }
    }

    let mut by_id: BTreeMap<String, SaveClusterEntry> = BTreeMap::new();

    // If a full-isolation blueprint is mounted right now, general unlocked saves live in _unlocked_baseline
    let primary_unlocked_root = if active_state
        .as_ref()
        .map(|s| s.active_mode.is_empty() || s.active_mode == "full_isolation")
        .unwrap_or(false)
        && baseline_dir.exists()
    {
        baseline_dir.clone()
    } else {
        docs_dir.clone()
    };

    for g in scan_clusters_in_root(&primary_unlocked_root, &targets) {
        let locked_bp = ownership_map.get(&g.cluster_id).cloned();
        let is_mounted = primary_unlocked_root == docs_dir
            && (locked_bp.is_none()
                || active_blueprint_name
                    .map(|ab| locked_bp.as_deref() == Some(ab.trim()))
                    .unwrap_or(false));
        by_id.insert(
            g.cluster_id.clone(),
            SaveClusterEntry {
                cluster_id: g.cluster_id,
                display_name: g.display_name,
                primary_name: g.primary_name,
                target_rel: g.target_rel,
                is_directory: g.is_directory,
                member_rel_paths: g.member_rel_paths,
                file_count: g.file_count,
                total_bytes: g.total_bytes,
                modified_at_secs: g.modified_at_secs,
                locked_to_blueprint: locked_bp,
                is_currently_mounted: is_mounted,
            },
        );
    }

    // Also include parked selective clusters from standby blueprints
    for entry in reg.blueprints.values() {
        if entry.mode != "selective" {
            continue;
        }
        let sel_dir = blueprint_selective_slot_dir(&scope_dir, &entry.slot_id);
        let parked_clusters = scan_clusters_in_root(&sel_dir, &targets);
        for g in parked_clusters {
            by_id
                .entry(g.cluster_id.clone())
                .and_modify(|existing| {
                    existing.locked_to_blueprint = Some(entry.blueprint_name.clone());
                })
                .or_insert(SaveClusterEntry {
                    cluster_id: g.cluster_id,
                    display_name: g.display_name,
                    primary_name: g.primary_name,
                    target_rel: g.target_rel,
                    is_directory: g.is_directory,
                    member_rel_paths: g.member_rel_paths,
                    file_count: g.file_count,
                    total_bytes: g.total_bytes,
                    modified_at_secs: g.modified_at_secs,
                    locked_to_blueprint: Some(entry.blueprint_name.clone()),
                    is_currently_mounted: false,
                });
        }

        // Preserve metadata even if slot dir hasn't been materialized yet
        for lc in &entry.locked_clusters {
            by_id.entry(lc.cluster_id.clone()).or_insert_with(|| {
                let mut total_bytes = 0u64;
                let mut latest = 0u64;
                let mut fcount = 0u64;
                let live_exists = lc.member_rel_paths.iter().any(|r| docs_dir.join(r).exists());
                let search_root = if live_exists { &docs_dir } else { &sel_dir };
                for rel in &lc.member_rel_paths {
                    let p = search_root.join(rel);
                    if p.exists() {
                        if p.is_dir() {
                            let (fc, tb, mt) = dir_stats_and_mtime(&p);
                            fcount += fc;
                            total_bytes = total_bytes.saturating_add(tb);
                            latest = latest.max(mt);
                        } else if let Ok(m) = p.metadata() {
                            fcount += 1;
                            total_bytes = total_bytes.saturating_add(m.len());
                            latest = latest.max(modified_secs(&m));
                        }
                    }
                }
                SaveClusterEntry {
                    cluster_id: lc.cluster_id.clone(),
                    display_name: lc.display_name.clone(),
                    primary_name: lc.primary_name.clone(),
                    target_rel: lc.target_rel.clone(),
                    is_directory: lc.is_directory,
                    member_rel_paths: lc.member_rel_paths.clone(),
                    file_count: fcount.max(lc.member_rel_paths.len() as u64),
                    total_bytes,
                    modified_at_secs: latest,
                    locked_to_blueprint: Some(entry.blueprint_name.clone()),
                    is_currently_mounted: live_exists,
                }
            });
        }
    }

    let mut items: Vec<SaveClusterEntry> = by_id.into_values().collect();
    items.sort_by(|a, b| {
        b.modified_at_secs
            .cmp(&a.modified_at_secs)
            .then_with(|| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()))
    });
    items
}

pub fn get_blueprint_save_lock_status_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    blueprint_name: Option<&str>,
) -> BlueprintSaveLockStatus {
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if config.vault_path.trim().is_empty() || effective_docs.trim().is_empty() {
        return BlueprintSaveLockStatus {
            supported: false,
            locked: false,
            active_blueprint_name: None,
            active_slot_id: None,
            targets: Vec::new(),
            slot_exists: false,
            slot_file_count: 0,
            slot_total_bytes: 0,
            reason: Some("docs_or_vault_unconfigured".to_string()),
            mode: "none".to_string(),
            locked_cluster_ids: Vec::new(),
            locked_cluster_count: 0,
        };
    }

    let docs_dir = PathBuf::from(effective_docs.trim());
    let discovered_targets =
        super::airgap_journal::resolve_deduplicated_save_targets(&docs_dir, game_schema);
    let active_state = load_active_save_lock_state(&config.vault_path);
    let targets = merge_lock_targets(active_state.as_ref(), &discovered_targets);

    if targets.is_empty() {
        return BlueprintSaveLockStatus {
            supported: false,
            locked: false,
            active_blueprint_name: active_state.as_ref().map(|s| s.active_blueprint_name.clone()),
            active_slot_id: active_state.as_ref().map(|s| s.active_slot_id.clone()),
            targets: Vec::new(),
            slot_exists: false,
            slot_file_count: 0,
            slot_total_bytes: 0,
            reason: Some("schema_has_no_save_targets".to_string()),
            mode: "none".to_string(),
            locked_cluster_ids: Vec::new(),
            locked_cluster_count: 0,
        };
    }

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let reg = load_save_registry(&config.vault_path);
    let queried_slot_id = blueprint_name
        .map(compute_blueprint_slot_id)
        .or_else(|| active_state.as_ref().map(|s| s.active_slot_id.clone()));

    let reg_entry = queried_slot_id.as_ref().and_then(|sid| reg.blueprints.get(sid));
    let mode = reg_entry
        .map(|e| e.mode.clone())
        .unwrap_or_else(|| {
            if queried_slot_id
                .as_ref()
                .map(|sid| blueprint_slot_dir(&scope_dir, sid).exists())
                .unwrap_or(false)
                || active_state
                    .as_ref()
                    .and_then(|s| queried_slot_id.as_ref().map(|sid| s.active_slot_id == *sid))
                    .unwrap_or(false)
            {
                "full_isolation".to_string()
            } else {
                "none".to_string()
            }
        });

    let locked_cluster_ids: Vec<String> = reg_entry
        .map(|e| e.locked_clusters.iter().map(|c| c.cluster_id.clone()).collect())
        .unwrap_or_default();
    let locked_cluster_count = locked_cluster_ids.len();

    let (slot_exists, slot_file_count, slot_total_bytes) = if let Some(ref sid) = queried_slot_id {
        let is_currently_live = active_state
            .as_ref()
            .map(|s| s.active_slot_id == *sid)
            .unwrap_or(false);
        if mode == "selective" {
            let mut total_f = 0u64;
            let mut total_b = 0u64;
            let sel_dir = blueprint_selective_slot_dir(&scope_dir, sid);
            if let Some(entry) = reg_entry {
                for lc in &entry.locked_clusters {
                    for rel in &lc.member_rel_paths {
                        let p = if is_currently_live && docs_dir.join(rel).exists() {
                            docs_dir.join(rel)
                        } else {
                            sel_dir.join(rel)
                        };
                        if p.exists() {
                            if p.is_dir() {
                                let (f, b) = count_tree_stats(&p);
                                total_f += f;
                                total_b += b;
                            } else if let Ok(m) = p.metadata() {
                                total_f += 1;
                                total_b = total_b.saturating_add(m.len());
                            }
                        }
                    }
                }
            }
            (locked_cluster_count > 0, total_f, total_b)
        } else if is_currently_live {
            let mut total_f = 0u64;
            let mut total_b = 0u64;
            for t in &targets {
                let p = docs_dir.join(t);
                let (f, b) = count_tree_stats(&p);
                total_f += f;
                total_b += b;
            }
            (true, total_f, total_b)
        } else {
            let sdir = blueprint_slot_dir(&scope_dir, sid);
            if sdir.exists() {
                let (f, b) = count_tree_stats(&sdir);
                (true, f, b)
            } else {
                (false, 0, 0)
            }
        }
    } else {
        (false, 0, 0)
    };

    let locked = active_state.is_some()
        || mode == "full_isolation"
        || (mode == "selective" && locked_cluster_count > 0);

    BlueprintSaveLockStatus {
        supported: true,
        locked,
        active_blueprint_name: active_state.as_ref().map(|s| s.active_blueprint_name.clone()),
        active_slot_id: active_state.as_ref().map(|s| s.active_slot_id.clone()),
        targets,
        slot_exists,
        slot_file_count,
        slot_total_bytes,
        reason: None,
        mode,
        locked_cluster_ids,
        locked_cluster_count,
    }
}

fn park_all_other_selective_slots_from_docs(
    reg: &mut BlueprintSaveRegistry,
    scope_dir: &Path,
    docs_dir: &Path,
    except_slot_id: Option<&str>,
) -> Result<(), String> {
    for (sid, entry) in reg.blueprints.iter_mut() {
        if entry.mode != "selective" || Some(sid.as_str()) == except_slot_id {
            continue;
        }
        let sel_dir = blueprint_selective_slot_dir(scope_dir, sid);
        for lc in entry.locked_clusters.iter_mut() {
            let current_members = find_matching_live_members(docs_dir, lc);
            let any_live = current_members.iter().any(|r| docs_dir.join(r).exists());
            if any_live {
                lc.member_rel_paths = current_members.clone();
                std::fs::create_dir_all(&sel_dir).map_err(|e| e.to_string())?;
                move_cluster_members(&current_members, docs_dir, &sel_dir)?;
            }
        }
    }
    Ok(())
}

pub fn set_blueprint_save_locks_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    blueprint_name: &str,
    mode: &str,
    cluster_ids: &[String],
    active_blueprint_name: Option<&str>,
) -> Result<BlueprintSaveLockStatus, String> {
    let clean_name = blueprint_name.trim();
    if clean_name.is_empty() {
        return Err("Blueprint name is required for save locking.".to_string());
    }
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if effective_docs.trim().is_empty() || config.vault_path.trim().is_empty() {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }
    let docs_dir = PathBuf::from(effective_docs.trim());
    ensure_swap_safe(&config.vault_path, &docs_dir, game_schema)?;

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let slot_id = compute_blueprint_slot_id(clean_name);
    let is_target_active = active_blueprint_name
        .map(|ab| compute_blueprint_slot_id(ab) == slot_id)
        .unwrap_or(false);

    // If this blueprint was currently full_isolation and user switches to selective or none, restore baseline first!
    if let Some(active_st) = load_active_save_lock_state(&config.vault_path) {
        if active_st.active_slot_id == slot_id
            && (active_st.active_mode.is_empty() || active_st.active_mode == "full_isolation")
            && mode != "full_isolation"
        {
            let _ = restore_unlocked_baseline_if_active(&config.vault_path, &docs_dir, game_schema)?;
        }
    }

    let mut reg = load_save_registry(&config.vault_path);

    if mode == "full_isolation" {
        // Restore any previously selective clusters of this blueprint back to live docs before full isolation
        if let Some(prev_entry) = reg.blueprints.get(&slot_id) {
            if prev_entry.mode == "selective" {
                let sel_dir = blueprint_selective_slot_dir(&scope_dir, &slot_id);
                for lc in &prev_entry.locked_clusters {
                    move_cluster_members(&lc.member_rel_paths, &sel_dir, &docs_dir)?;
                }
            }
        }
        reg.blueprints.insert(
            slot_id.clone(),
            BlueprintSaveEntry {
                blueprint_name: clean_name.to_string(),
                slot_id: slot_id.clone(),
                mode: "full_isolation".to_string(),
                locked_clusters: Vec::new(),
            },
        );
        save_save_registry(&config.vault_path, &reg);

        if is_target_active {
            return activate_blueprint_save_lock_sync(config, game_schema, clean_name, false);
        }
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    // "none" or "selective" with empty list -> unlock everything cleanly for this blueprint
    if mode == "none" || cluster_ids.is_empty() {
        if let Some(prev_entry) = reg.blueprints.remove(&slot_id) {
            let sel_dir = blueprint_selective_slot_dir(&scope_dir, &slot_id);
            let active_st = load_active_save_lock_state(&config.vault_path);
            let dest_root = if active_st
                .as_ref()
                .map(|s| s.active_mode.is_empty() || s.active_mode == "full_isolation")
                .unwrap_or(false)
            {
                unlocked_baseline_dir(&scope_dir)
            } else {
                docs_dir.clone()
            };
            for lc in &prev_entry.locked_clusters {
                move_cluster_members(&lc.member_rel_paths, &sel_dir, &dest_root)?;
            }
        }
        save_save_registry(&config.vault_path, &reg);
        if let Some(active_st) = load_active_save_lock_state(&config.vault_path) {
            if active_st.active_slot_id == slot_id && active_st.active_mode == "selective" {
                delete_vault_kv(&config.vault_path, ACTIVE_BLUEPRINT_SAVE_LOCK_KV_KEY);
            }
        }
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    // Selective mode with >= 1 cluster IDs
    let all_clusters = list_blueprint_save_clusters_sync(config, game_schema, active_blueprint_name);
    for cid in cluster_ids {
        if let Some(c) = all_clusters.iter().find(|x| x.cluster_id == *cid) {
            if let Some(owner) = &c.locked_to_blueprint {
                if compute_blueprint_slot_id(owner) != slot_id {
                    return Err("bp_save_lock_err_locked_other".to_string());
                }
            }
        }
    }

    let sel_dir = blueprint_selective_slot_dir(&scope_dir, &slot_id);
    let baseline_dir = unlocked_baseline_dir(&scope_dir);
    let active_st = load_active_save_lock_state(&config.vault_path);
    let other_full_isolation = active_st
        .as_ref()
        .map(|s| (s.active_mode.is_empty() || s.active_mode == "full_isolation") && s.active_slot_id != slot_id)
        .unwrap_or(false);

    // Move deselected parked clusters from this blueprint's selective dir back to unlocked live/baseline
    if let Some(prev_entry) = reg.blueprints.get(&slot_id) {
        let dest_root = if other_full_isolation { &baseline_dir } else { &docs_dir };
        for old_lc in &prev_entry.locked_clusters {
            if !cluster_ids.contains(&old_lc.cluster_id) {
                move_cluster_members(&old_lc.member_rel_paths, &sel_dir, dest_root)?;
            }
        }
    }

    let mut new_locked_records = Vec::new();
    for cid in cluster_ids {
        let Some(cluster) = all_clusters.iter().find(|c| c.cluster_id == *cid) else {
            continue;
        };
        let rec = LockedSaveClusterRecord {
            cluster_id: cluster.cluster_id.clone(),
            display_name: cluster.display_name.clone(),
            primary_name: cluster.primary_name.clone(),
            target_rel: cluster.target_rel.clone(),
            is_directory: cluster.is_directory,
            member_rel_paths: cluster.member_rel_paths.clone(),
        };
        if is_target_active && !other_full_isolation {
            // Mount from sel_dir into docs_dir if parked
            move_cluster_members(&rec.member_rel_paths, &sel_dir, &docs_dir)?;
        } else {
            // Park from live docs (or baseline) into sel_dir so standby locked saves stay hidden!
            std::fs::create_dir_all(&sel_dir).map_err(|e| e.to_string())?;
            let src_root = if other_full_isolation && baseline_dir.exists() {
                &baseline_dir
            } else {
                &docs_dir
            };
            move_cluster_members(&rec.member_rel_paths, src_root, &sel_dir)?;
        }
        new_locked_records.push(rec);
    }

    reg.blueprints.insert(
        slot_id.clone(),
        BlueprintSaveEntry {
            blueprint_name: clean_name.to_string(),
            slot_id: slot_id.clone(),
            mode: "selective".to_string(),
            locked_clusters: new_locked_records,
        },
    );
    save_save_registry(&config.vault_path, &reg);

    if is_target_active {
        let discovered =
            super::airgap_journal::resolve_deduplicated_save_targets(&docs_dir, game_schema);
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        save_active_save_lock_state(
            &config.vault_path,
            &ActiveBlueprintSaveLockState {
                active_blueprint_name: clean_name.to_string(),
                active_slot_id: slot_id,
                docs_dir: docs_dir.to_string_lossy().to_string(),
                targets: discovered,
                activated_at_secs: now_secs,
                active_mode: "selective".to_string(),
            },
        );
    }

    Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)))
}

fn build_cloned_cluster_names(
    primary_name: &str,
    is_directory: bool,
    member_rel_paths: &[String],
    target_rel: &str,
    docs_dir: &Path,
    scope_dir: &Path,
) -> (String, Vec<(String, String)>) {
    let target_norm = target_rel.replace('\\', "/").trim_matches('/').to_string();
    let (base_stem, ext_suffix) = if is_directory {
        (primary_name.to_string(), String::new())
    } else if let Some(dot_pos) = primary_name.find('.') {
        (primary_name[..dot_pos].to_string(), primary_name[dot_pos..].to_string())
    } else {
        (primary_name.to_string(), String::new())
    };

    let mut suffix_idx = 1usize;
    let cloned_primary = loop {
        let tag = if suffix_idx == 1 {
            "_copy".to_string()
        } else {
            format!("_copy{}", suffix_idx)
        };
        let candidate_primary = format!("{}{}{}", base_stem, tag, ext_suffix);
        let candidate_rel = format!("{}/{}", target_norm, candidate_primary);
        let exists_live = docs_dir.join(&candidate_rel).exists();
        let exists_base = unlocked_baseline_dir(scope_dir).join(&candidate_rel).exists();
        let mut exists_slot = false;
        let slots_root = scope_dir.join("slots");
        if let Ok(slots) = std::fs::read_dir(&slots_root) {
            for s in slots.flatten() {
                if s.path().join("selective").join(&candidate_rel).exists()
                    || s.path().join(&candidate_rel).exists()
                {
                    exists_slot = true;
                    break;
                }
            }
        }
        if !exists_live && !exists_base && !exists_slot {
            break candidate_primary;
        }
        suffix_idx += 1;
    };

    let mut pairs = Vec::new();
    for rel in member_rel_paths {
        let leaf = Path::new(rel)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let cloned_leaf = if leaf.eq_ignore_ascii_case(primary_name) {
            cloned_primary.clone()
        } else if is_directory {
            cloned_primary.clone()
        } else if leaf.to_lowercase().starts_with(&primary_name.to_lowercase()) {
            let tail = &leaf[primary_name.len()..];
            format!("{}{}", cloned_primary, tail)
        } else if let Some(dot_pos) = leaf.find('.') {
            let cloned_stem = if let Some(cp_dot) = cloned_primary.find('.') {
                &cloned_primary[..cp_dot]
            } else {
                cloned_primary.as_str()
            };
            format!("{}{}", cloned_stem, &leaf[dot_pos..])
        } else {
            format!("{}_copy", leaf)
        };
        pairs.push((rel.clone(), format!("{}/{}", target_norm, cloned_leaf)));
    }
    (cloned_primary, pairs)
}

pub fn clone_save_cluster_for_blueprint_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    blueprint_name: &str,
    cluster_id: &str,
    active_blueprint_name: Option<&str>,
) -> Result<BlueprintSaveLockStatus, String> {
    let clean_name = blueprint_name.trim();
    if clean_name.is_empty() {
        return Err("Blueprint name is required for cloning a save.".to_string());
    }
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if effective_docs.trim().is_empty() || config.vault_path.trim().is_empty() {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }
    let docs_dir = PathBuf::from(effective_docs.trim());
    ensure_swap_safe(&config.vault_path, &docs_dir, game_schema)?;

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let baseline_dir = unlocked_baseline_dir(&scope_dir);
    let all_clusters = list_blueprint_save_clusters_sync(config, game_schema, active_blueprint_name);
    let source = all_clusters
        .iter()
        .find(|c| c.cluster_id == cluster_id)
        .ok_or_else(|| "Selected save cluster was not found.".to_string())?;

    let mut reg = load_save_registry(&config.vault_path);
    let slot_id = compute_blueprint_slot_id(clean_name);
    let is_target_active = active_blueprint_name
        .map(|ab| compute_blueprint_slot_id(ab) == slot_id)
        .unwrap_or(false);

    // Locate where source files currently reside on disk
    let src_root = if source.member_rel_paths.iter().any(|r| docs_dir.join(r).exists()) {
        docs_dir.clone()
    } else if baseline_dir.exists() && source.member_rel_paths.iter().any(|r| baseline_dir.join(r).exists()) {
        baseline_dir.clone()
    } else if let Some(owner_bp) = &source.locked_to_blueprint {
        let owner_sel = blueprint_selective_slot_dir(&scope_dir, &compute_blueprint_slot_id(owner_bp));
        if source.member_rel_paths.iter().any(|r| owner_sel.join(r).exists()) {
            owner_sel
        } else {
            docs_dir.clone()
        }
    } else {
        docs_dir.clone()
    };

    let (cloned_primary, rel_pairs) = build_cloned_cluster_names(
        &source.primary_name,
        source.is_directory,
        &source.member_rel_paths,
        &source.target_rel,
        &docs_dir,
        &scope_dir,
    );

    let sel_dir = blueprint_selective_slot_dir(&scope_dir, &slot_id);
    let dest_root = if is_target_active {
        docs_dir.clone()
    } else {
        std::fs::create_dir_all(&sel_dir).map_err(|e| e.to_string())?;
        sel_dir
    };

    let mut cloned_member_rels = Vec::with_capacity(rel_pairs.len());
    for (src_rel, dst_rel) in rel_pairs {
        let src = src_root.join(&src_rel);
        if src.exists() {
            let dst = dest_root.join(&dst_rel);
            copy_target_tree(&src, &dst, &dest_root)?;
            cloned_member_rels.push(dst_rel);
        }
    }

    let cloned_cluster_id = compute_cluster_id(&source.target_rel, source.is_directory, &cloned_primary);
    let cloned_rec = LockedSaveClusterRecord {
        cluster_id: cloned_cluster_id,
        display_name: clean_display_name(&cloned_primary, source.is_directory),
        primary_name: cloned_primary,
        target_rel: source.target_rel.clone(),
        is_directory: source.is_directory,
        member_rel_paths: cloned_member_rels,
    };

    let entry = reg
        .blueprints
        .entry(slot_id.clone())
        .or_insert_with(|| BlueprintSaveEntry {
            blueprint_name: clean_name.to_string(),
            slot_id: slot_id.clone(),
            mode: "selective".to_string(),
            locked_clusters: Vec::new(),
        });
    entry.mode = "selective".to_string();
    entry.locked_clusters.push(cloned_rec);
    save_save_registry(&config.vault_path, &reg);

    if is_target_active {
        let discovered =
            super::airgap_journal::resolve_deduplicated_save_targets(&docs_dir, game_schema);
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        save_active_save_lock_state(
            &config.vault_path,
            &ActiveBlueprintSaveLockState {
                active_blueprint_name: clean_name.to_string(),
                active_slot_id: slot_id,
                docs_dir: docs_dir.to_string_lossy().to_string(),
                targets: discovered,
                activated_at_secs: now_secs,
                active_mode: "selective".to_string(),
            },
        );
    }

    Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)))
}

pub fn activate_blueprint_save_lock_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    blueprint_name: &str,
    clone_current_if_empty: bool,
) -> Result<BlueprintSaveLockStatus, String> {
    let clean_name = blueprint_name.trim();
    if clean_name.is_empty() {
        return Err("Blueprint name is required for save locking.".to_string());
    }
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    let docs_dir = PathBuf::from(effective_docs.trim());
    if effective_docs.trim().is_empty() {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    ensure_swap_safe(&config.vault_path, &docs_dir, game_schema)?;

    let prev_state = load_active_save_lock_state(&config.vault_path);
    let discovered_targets =
        super::airgap_journal::resolve_deduplicated_save_targets(&docs_dir, game_schema);
    let targets = merge_lock_targets(prev_state.as_ref(), &discovered_targets);
    if targets.is_empty() {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let new_slot_id = compute_blueprint_slot_id(clean_name);
    let mut reg = load_save_registry(&config.vault_path);
    let target_is_selective = reg
        .blueprints
        .get(&new_slot_id)
        .map(|e| e.mode == "selective" && !e.locked_clusters.is_empty())
        .unwrap_or(false);

    if target_is_selective {
        // Ensure full-isolation baseline is restored if switching out of full_isolation
        if let Some(ref prev) = prev_state {
            if prev.active_mode.is_empty() || prev.active_mode == "full_isolation" {
                let _ = restore_unlocked_baseline_if_active(&config.vault_path, &docs_dir, game_schema)?;
            }
        }
        // Park all OTHER selective blueprints' saves out of live docs_dir
        park_all_other_selective_slots_from_docs(&mut reg, &scope_dir, &docs_dir, Some(&new_slot_id))?;

        // Mount this blueprint's selective saves into live docs_dir
        let sel_dir = blueprint_selective_slot_dir(&scope_dir, &new_slot_id);
        if let Some(entry) = reg.blueprints.get(&new_slot_id) {
            for lc in &entry.locked_clusters {
                move_cluster_members(&lc.member_rel_paths, &sel_dir, &docs_dir)?;
            }
        }
        save_save_registry(&config.vault_path, &reg);

        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        save_active_save_lock_state(
            &config.vault_path,
            &ActiveBlueprintSaveLockState {
                active_blueprint_name: clean_name.to_string(),
                active_slot_id: new_slot_id,
                docs_dir: docs_dir.to_string_lossy().to_string(),
                targets,
                activated_at_secs: now_secs,
                active_mode: "selective".to_string(),
            },
        );
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    // Full folder isolation mode
    if prev_state
        .as_ref()
        .map(|s| {
            s.active_slot_id == new_slot_id
                && (s.active_mode.is_empty() || s.active_mode == "full_isolation")
        })
        .unwrap_or(false)
    {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    // Park any active selective saves before moving baseline
    park_all_other_selective_slots_from_docs(&mut reg, &scope_dir, &docs_dir, None)?;
    save_save_registry(&config.vault_path, &reg);

    let baseline_dir = unlocked_baseline_dir(&scope_dir);
    let new_slot_dir = blueprint_slot_dir(&scope_dir, &new_slot_id);
    std::fs::create_dir_all(&scope_dir).map_err(|e| e.to_string())?;

    // 1. Park currently live save targets into either previous full-isolation slot or _unlocked_baseline
    let park_root = if let Some(ref prev) = prev_state {
        if prev.active_mode.is_empty() || prev.active_mode == "full_isolation" {
            blueprint_slot_dir(&scope_dir, &prev.active_slot_id)
        } else {
            baseline_dir.clone()
        }
    } else {
        baseline_dir.clone()
    };
    std::fs::create_dir_all(&park_root).map_err(|e| e.to_string())?;

    for target_rel in &targets {
        let live_target = validate_target_rel_path(&docs_dir, target_rel)?;
        let park_target = park_root.join(target_rel);
        if live_target.exists() {
            move_target_tree(&live_target, &park_target, &docs_dir, &park_root)?;
        }
    }

    // 2. Initialize slot if missing (either cloned from unlocked baseline or fresh isolated dir)
    if !new_slot_dir.exists() {
        std::fs::create_dir_all(&new_slot_dir).map_err(|e| e.to_string())?;
        if clone_current_if_empty {
            let source_root = if baseline_dir.exists() {
                &baseline_dir
            } else {
                &park_root
            };
            for target_rel in &targets {
                let src = source_root.join(target_rel);
                if src.exists() {
                    let dst = new_slot_dir.join(target_rel);
                    copy_target_tree(&src, &dst, &new_slot_dir)?;
                }
            }
        }
    }

    // 3. Move new slot's saves into live docs_dir (or create clean directories if brand new)
    for target_rel in &targets {
        let slot_target = new_slot_dir.join(target_rel);
        let live_target = validate_target_rel_path(&docs_dir, target_rel)?;
        if slot_target.exists() {
            move_target_tree(&slot_target, &live_target, &new_slot_dir, &docs_dir)?;
        } else {
            std::fs::create_dir_all(&live_target).map_err(|e| {
                format!("Failed creating isolated save directory {:?}: {}", live_target, e)
            })?;
        }
    }

    let now_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    save_active_save_lock_state(
        &config.vault_path,
        &ActiveBlueprintSaveLockState {
            active_blueprint_name: clean_name.to_string(),
            active_slot_id: new_slot_id,
            docs_dir: docs_dir.to_string_lossy().to_string(),
            targets,
            activated_at_secs: now_secs,
            active_mode: "full_isolation".to_string(),
        },
    );

    Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)))
}

pub fn restore_unlocked_baseline_if_active(
    vault_path: &str,
    docs_dir: &Path,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<bool, String> {
    let Some(prev) = load_active_save_lock_state(vault_path) else {
        return Ok(false);
    };
    let effective_docs_dir = if docs_dir.as_os_str().is_empty() && !prev.docs_dir.trim().is_empty() {
        PathBuf::from(prev.docs_dir.trim())
    } else {
        docs_dir.to_path_buf()
    };
    if effective_docs_dir.as_os_str().is_empty() {
        return Ok(false);
    }

    ensure_swap_safe(vault_path, &effective_docs_dir, game_schema)?;

    let scope_dir = blueprint_saves_scope_dir(vault_path, &effective_docs_dir);

    if prev.active_mode == "selective" {
        let mut reg = load_save_registry(vault_path);
        park_all_other_selective_slots_from_docs(&mut reg, &scope_dir, &effective_docs_dir, None)?;
        save_save_registry(vault_path, &reg);
        delete_vault_kv(vault_path, ACTIVE_BLUEPRINT_SAVE_LOCK_KV_KEY);
        return Ok(true);
    }

    let baseline_dir = unlocked_baseline_dir(&scope_dir);
    let prev_slot_dir = blueprint_slot_dir(&scope_dir, &prev.active_slot_id);
    std::fs::create_dir_all(&prev_slot_dir).map_err(|e| e.to_string())?;

    let discovered =
        super::airgap_journal::resolve_deduplicated_save_targets(&effective_docs_dir, game_schema);
    let targets = merge_lock_targets(Some(&prev), &discovered);

    // 1. Park active save-locked slot back to slots/<prev_slot_id>
    for target_rel in &targets {
        let live_target = validate_target_rel_path(&effective_docs_dir, target_rel)?;
        if live_target.exists() {
            let dst = prev_slot_dir.join(target_rel);
            move_target_tree(&live_target, &dst, &effective_docs_dir, &prev_slot_dir)?;
        }
    }

    // 2. Restore _unlocked_baseline back into live docs_dir
    if baseline_dir.exists() {
        for target_rel in &targets {
            let base_target = baseline_dir.join(target_rel);
            if base_target.exists() {
                let live_target = validate_target_rel_path(&effective_docs_dir, target_rel)?;
                move_target_tree(&base_target, &live_target, &baseline_dir, &effective_docs_dir)?;
            }
        }
    }

    delete_vault_kv(vault_path, ACTIVE_BLUEPRINT_SAVE_LOCK_KV_KEY);
    Ok(true)
}

pub fn clone_saves_into_blueprint_slot_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    blueprint_name: &str,
    overwrite: bool,
) -> Result<BlueprintSaveLockStatus, String> {
    let clean_name = blueprint_name.trim();
    if clean_name.is_empty() {
        return Err("Blueprint name is required for Fire Drill save clone.".to_string());
    }
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if effective_docs.trim().is_empty() || config.vault_path.trim().is_empty() {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }
    let docs_dir = PathBuf::from(effective_docs.trim());
    let active_state = load_active_save_lock_state(&config.vault_path);
    let discovered = super::airgap_journal::resolve_deduplicated_save_targets(&docs_dir, game_schema);
    let targets = merge_lock_targets(active_state.as_ref(), &discovered);
    if targets.is_empty() {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let slot_id = compute_blueprint_slot_id(clean_name);
    let dest_slot_dir = blueprint_slot_dir(&scope_dir, &slot_id);
    if dest_slot_dir.exists() && !overwrite {
        return Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)));
    }

    let baseline_dir = unlocked_baseline_dir(&scope_dir);
    let source_root = if active_state
        .as_ref()
        .map(|s| s.active_mode.is_empty() || s.active_mode == "full_isolation")
        .unwrap_or(false)
        && baseline_dir.exists()
    {
        baseline_dir
    } else {
        docs_dir.clone()
    };

    std::fs::create_dir_all(&dest_slot_dir).map_err(|e| e.to_string())?;
    for target_rel in &targets {
        let src = validate_target_rel_path(&source_root, target_rel)?;
        if src.exists() {
            let dst = dest_slot_dir.join(target_rel);
            copy_target_tree(&src, &dst, &dest_slot_dir)?;
        }
    }

    Ok(get_blueprint_save_lock_status_sync(config, game_schema, Some(clean_name)))
}

pub fn rename_blueprint_save_slot_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    old_name: &str,
    new_name: &str,
) -> Result<(), String> {
    let old_id = compute_blueprint_slot_id(old_name);
    let new_id = compute_blueprint_slot_id(new_name);
    if old_id == new_id || config.vault_path.trim().is_empty() {
        return Ok(());
    }
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if effective_docs.trim().is_empty() {
        return Ok(());
    }
    let docs_dir = PathBuf::from(effective_docs.trim());
    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let slots_root = scope_dir.join("slots");
    let old_slot = blueprint_slot_dir(&scope_dir, &old_id);
    let new_slot = blueprint_slot_dir(&scope_dir, &new_id);

    if old_slot.exists() {
        move_target_tree(&old_slot, &new_slot, &slots_root, &slots_root)?;
    }

    let mut reg = load_save_registry(&config.vault_path);
    if let Some(mut entry) = reg.blueprints.remove(&old_id) {
        entry.blueprint_name = new_name.trim().to_string();
        entry.slot_id = new_id.clone();
        reg.blueprints.insert(new_id.clone(), entry);
        save_save_registry(&config.vault_path, &reg);
    }

    if let Some(mut st) = load_active_save_lock_state(&config.vault_path) {
        if st.active_slot_id == old_id {
            st.active_slot_id = new_id;
            st.active_blueprint_name = new_name.trim().to_string();
            save_active_save_lock_state(&config.vault_path, &st);
        }
    }
    Ok(())
}

pub fn delete_blueprint_save_slot_sync(
    config: &WorkspaceConfig,
    game_schema: &Option<crate::schema::GameSchema>,
    blueprint_name: &str,
) -> Result<(), String> {
    if config.vault_path.trim().is_empty() {
        return Ok(());
    }
    let effective_docs = resolve_effective_docs_path(config, game_schema);
    if effective_docs.trim().is_empty() {
        return Ok(());
    }
    let docs_dir = PathBuf::from(effective_docs.trim());
    let slot_id = compute_blueprint_slot_id(blueprint_name);

    if let Some(st) = load_active_save_lock_state(&config.vault_path) {
        if st.active_slot_id == slot_id {
            let _ = restore_unlocked_baseline_if_active(&config.vault_path, &docs_dir, game_schema)?;
        }
    }

    let scope_dir = blueprint_saves_scope_dir(&config.vault_path, &docs_dir);
    let mut reg = load_save_registry(&config.vault_path);
    if let Some(entry) = reg.blueprints.remove(&slot_id) {
        if entry.mode == "selective" {
            let sel_dir = blueprint_selective_slot_dir(&scope_dir, &slot_id);
            for lc in &entry.locked_clusters {
                move_cluster_members(&lc.member_rel_paths, &sel_dir, &docs_dir)?;
            }
        }
        save_save_registry(&config.vault_path, &reg);
    }

    let slots_root = scope_dir.join("slots");
    let slot_dir = blueprint_slot_dir(&scope_dir, &slot_id);
    if slot_dir.exists() {
        ensure_strict_descendant_of_roots(&slot_dir, &[slots_root])?;
        std::fs::remove_dir_all(&slot_dir)
            .map_err(|e| format!("Failed removing deleted blueprint save slot: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn get_blueprint_save_lock_status(
    blueprint_name: Option<String>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<BlueprintSaveLockStatus, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        Ok(get_blueprint_save_lock_status_sync(
            &config,
            &effective_schema,
            blueprint_name.as_deref(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_blueprint_save_clusters(
    active_blueprint_name: Option<String>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<SaveClusterEntry>, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        Ok(list_blueprint_save_clusters_sync(
            &config,
            &effective_schema,
            active_blueprint_name.as_deref(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_blueprint_save_locks(
    blueprint_name: String,
    mode: String,
    cluster_ids: Vec<String>,
    active_blueprint_name: Option<String>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<BlueprintSaveLockStatus, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        set_blueprint_save_locks_sync(
            &config,
            &effective_schema,
            &blueprint_name,
            &mode,
            &cluster_ids,
            active_blueprint_name.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clone_save_cluster_for_blueprint(
    blueprint_name: String,
    cluster_id: String,
    active_blueprint_name: Option<String>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<BlueprintSaveLockStatus, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        clone_save_cluster_for_blueprint_sync(
            &config,
            &effective_schema,
            &blueprint_name,
            &cluster_id,
            active_blueprint_name.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn activate_blueprint_save_lock(
    blueprint_name: String,
    clone_current_if_empty: Option<bool>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<BlueprintSaveLockStatus, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        activate_blueprint_save_lock_sync(
            &config,
            &effective_schema,
            &blueprint_name,
            clone_current_if_empty.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn deactivate_blueprint_save_lock(
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<bool, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        let docs_dir = PathBuf::from(resolve_effective_docs_path(&config, &effective_schema));
        restore_unlocked_baseline_if_active(&config.vault_path, &docs_dir, &effective_schema)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clone_saves_into_blueprint_slot(
    blueprint_name: String,
    overwrite: Option<bool>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<BlueprintSaveLockStatus, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        clone_saves_into_blueprint_slot_sync(
            &config,
            &effective_schema,
            &blueprint_name,
            overwrite.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rename_blueprint_save_slot(
    old_name: String,
    new_name: String,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        rename_blueprint_save_slot_sync(&config, &effective_schema, &old_name, &new_name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_blueprint_save_slot(
    blueprint_name: String,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    tauri::async_runtime::spawn_blocking(move || {
        let config = get_saved_coordinates();
        delete_blueprint_save_slot_sync(&config, &effective_schema, &blueprint_name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_schema_with_saves() -> Option<crate::schema::GameSchema> {
        Some(
            serde_json::from_value(serde_json::json!({
                "id": "generic_save_test",
                "game_id": "generic_save_test",
                "time_capsule": {
                    "save_airgap_targets": ["Saves", "Profiles"]
                }
            }))
            .unwrap(),
        )
    }

    #[test]
    fn blueprint_save_lock_returns_unsupported_without_schema_save_targets() {
        let base = std::env::temp_dir().join(format!("sanctuary_bp_nosaves_{}", uuid::Uuid::new_v4()));
        let vault = base.join("Vault");
        let docs = base.join("UserData");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::create_dir_all(&docs).unwrap();

        let cfg = WorkspaceConfig {
            vault_path: vault.to_string_lossy().to_string(),
            docs_path: Some(docs.to_string_lossy().to_string()),
            ..Default::default()
        };
        let empty_schema: Option<crate::schema::GameSchema> = Some(
            serde_json::from_value(serde_json::json!({
                "id": "no_saves",
                "game_id": "no_saves"
            }))
            .unwrap(),
        );
        let status = get_blueprint_save_lock_status_sync(&cfg, &empty_schema, Some("Main"));
        assert!(!status.supported);
        assert!(!status.locked);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn blueprint_save_lock_isolates_swaps_clones_and_restores_baseline() {
        let base = std::env::temp_dir().join(format!("sanctuary_bp_lock_{}", uuid::Uuid::new_v4()));
        let vault = base.join("Vault");
        let docs = base.join("UserData");
        std::fs::create_dir_all(docs.join("Saves")).unwrap();
        std::fs::write(docs.join("Saves").join("citizen_main.sav"), b"BASELINE_SAVE").unwrap();

        let schema = test_schema_with_saves();
        let cfg = WorkspaceConfig {
            vault_path: vault.to_string_lossy().to_string(),
            docs_path: Some(docs.to_string_lossy().to_string()),
            ..Default::default()
        };

        // 1. Activate lock for Blueprint A with empty isolated slot
        let st = activate_blueprint_save_lock_sync(&cfg, &schema, "Alpha Playthrough", false).unwrap();
        assert!(st.supported);
        assert!(st.locked);
        assert_eq!(st.active_blueprint_name.as_deref(), Some("Alpha Playthrough"));
        assert!(!docs.join("Saves").join("citizen_main.sav").exists());

        // Write save while playing Alpha Playthrough
        std::fs::write(docs.join("Saves").join("alpha_only.sav"), b"ALPHA_PROGRESS").unwrap();

        // 2. Fire Drill Clone preserves Citizen's unlocked baseline while locked to Alpha!
        let fire_drill_st = clone_saves_into_blueprint_slot_sync(&cfg, &schema, "Fire Drill Clone", true).unwrap();
        assert!(fire_drill_st.slot_exists);
        assert_eq!(fire_drill_st.slot_file_count, 1);

        // 3. Switch to Fire Drill Clone — gets BASELINE_SAVE, parks alpha_only.sav cleanly
        activate_blueprint_save_lock_sync(&cfg, &schema, "Fire Drill Clone", false).unwrap();
        assert_eq!(
            std::fs::read(docs.join("Saves").join("citizen_main.sav")).unwrap(),
            b"BASELINE_SAVE"
        );
        assert!(!docs.join("Saves").join("alpha_only.sav").exists());

        // 4. Rename Fire Drill Clone slot
        rename_blueprint_save_slot_sync(&cfg, &schema, "Fire Drill Clone", "Fire Drill Renamed").unwrap();
        let renamed_st = get_blueprint_save_lock_status_sync(&cfg, &schema, None);
        assert_eq!(renamed_st.active_blueprint_name.as_deref(), Some("Fire Drill Renamed"));

        // 5. Restore unlocked baseline (wipe/unequip)
        let restored = restore_unlocked_baseline_if_active(&cfg.vault_path, &docs, &schema).unwrap();
        assert!(restored);
        assert_eq!(
            std::fs::read(docs.join("Saves").join("citizen_main.sav")).unwrap(),
            b"BASELINE_SAVE"
        );
        assert!(load_active_save_lock_state(&cfg.vault_path).is_none());

        // 6. Re-equipping Alpha Playthrough brings back alpha_only.sav
        activate_blueprint_save_lock_sync(&cfg, &schema, "Alpha Playthrough", false).unwrap();
        assert_eq!(
            std::fs::read(docs.join("Saves").join("alpha_only.sav")).unwrap(),
            b"ALPHA_PROGRESS"
        );

        // 7. Deleting active slot restores baseline and removes slot directory
        delete_blueprint_save_slot_sync(&cfg, &schema, "Alpha Playthrough").unwrap();
        assert!(docs.join("Saves").join("citizen_main.sav").exists());
        assert!(!docs.join("Saves").join("alpha_only.sav").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn selective_save_locking_clusters_cosaves_vaults_standby_and_clones() {
        let base = std::env::temp_dir().join(format!("sanctuary_bp_sel_{}", uuid::Uuid::new_v4()));
        let vault = base.join("Vault");
        let docs = base.join("UserData");
        let saves_dir = docs.join("Saves");
        std::fs::create_dir_all(&saves_dir).unwrap();
        std::fs::create_dir_all(saves_dir.join("CampaignFolder")).unwrap();
        std::fs::write(saves_dir.join("CampaignFolder").join("world.dat"), b"FOLDER_WORLD").unwrap();

        // Co-save cluster 1: primary + chained backup + companion extension
        std::fs::write(saves_dir.join("slot_alpha.dat"), b"ALPHA_PRIMARY").unwrap();
        std::fs::write(saves_dir.join("slot_alpha.dat.bak0"), b"ALPHA_BAK").unwrap();
        std::fs::write(saves_dir.join("slot_alpha.meta"), b"ALPHA_META").unwrap();

        // General unlocked save that stays visible regardless of blueprint state
        std::fs::write(saves_dir.join("vanilla_freeplay.dat"), b"VANILLA_FREE").unwrap();

        let schema = test_schema_with_saves();
        let cfg = WorkspaceConfig {
            vault_path: vault.to_string_lossy().to_string(),
            docs_path: Some(docs.to_string_lossy().to_string()),
            ..Default::default()
        };

        let clusters = list_blueprint_save_clusters_sync(&cfg, &schema, None);
        assert_eq!(clusters.len(), 3);
        let alpha_cluster = clusters.iter().find(|c| c.primary_name == "slot_alpha.dat").unwrap();
        assert_eq!(alpha_cluster.file_count, 3);
        assert_eq!(alpha_cluster.member_rel_paths.len(), 3);

        // Lock slot_alpha strictly to standby "AlphaModpack" while "Vanilla" is active
        let st = set_blueprint_save_locks_sync(
            &cfg,
            &schema,
            "AlphaModpack",
            "selective",
            &[alpha_cluster.cluster_id.clone()],
            Some("Vanilla"),
        )
        .unwrap();
        assert_eq!(st.mode, "selective");
        assert_eq!(st.locked_cluster_count, 1);

        // slot_alpha is vaulted on standby; vanilla_freeplay remains mounted live!
        assert!(!saves_dir.join("slot_alpha.dat").exists());
        assert!(!saves_dir.join("slot_alpha.dat.bak0").exists());
        assert!(!saves_dir.join("slot_alpha.meta").exists());
        assert!(saves_dir.join("vanilla_freeplay.dat").exists());

        // Equipping AlphaModpack mounts slot_alpha + co-saves back into Saves!
        activate_blueprint_save_lock_sync(&cfg, &schema, "AlphaModpack", false).unwrap();
        assert!(saves_dir.join("slot_alpha.dat").exists());
        assert!(saves_dir.join("slot_alpha.meta").exists());
        assert!(saves_dir.join("vanilla_freeplay.dat").exists());

        // Clone CampaignFolder specifically for AlphaModpack (while active) without touching original
        let folder_cluster = clusters.iter().find(|c| c.is_directory && c.primary_name == "CampaignFolder").unwrap();
        let cloned_st = clone_save_cluster_for_blueprint_sync(
            &cfg,
            &schema,
            "AlphaModpack",
            &folder_cluster.cluster_id,
            Some("AlphaModpack"),
        )
        .unwrap();
        assert_eq!(cloned_st.locked_cluster_count, 2);
        assert!(saves_dir.join("CampaignFolder").join("world.dat").exists());
        assert!(saves_dir.join("CampaignFolder_copy").join("world.dat").exists());

        // Deactivating (wipe symlinks / unequip) parks AlphaModpack's 2 selective saves & keeps vanilla + original folder
        let restored = restore_unlocked_baseline_if_active(&cfg.vault_path, &docs, &schema).unwrap();
        assert!(restored);
        assert!(!saves_dir.join("slot_alpha.dat").exists());
        assert!(!saves_dir.join("CampaignFolder_copy").exists());
        assert!(saves_dir.join("vanilla_freeplay.dat").exists());
        assert!(saves_dir.join("CampaignFolder").exists());

        let _ = std::fs::remove_dir_all(&base);
    }
}
