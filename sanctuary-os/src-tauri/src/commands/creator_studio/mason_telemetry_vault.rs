use crate::utils::{
    atomic_write_bytes, is_safe_vault_or_workspace_root, scrub_user_data_from_log,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const TELEMETRY_VAULT_INDEX_FILE: &str = "mason_telemetry_index.v1.json";
const TELEMETRY_VAULT_RULES_FILE: &str = "mason_telemetry_purge_rules.v1.json";

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonTelemetryPurgeRules {
    pub max_storage_mb: u64,
    pub auto_purge_resolved_days: u64,
    pub auto_purge_raw_logs_days: u64,
    pub keep_knowledge_summaries_on_purge: bool,
    #[serde(default)]
    pub slim_spoke_raw_after_rig_sync: bool,
}

impl Default for MasonTelemetryPurgeRules {
    fn default() -> Self {
        Self {
            max_storage_mb: 250,
            auto_purge_resolved_days: 14,
            auto_purge_raw_logs_days: 60,
            keep_knowledge_summaries_on_purge: true,
            slim_spoke_raw_after_rig_sync: false,
        }
    }
}

impl MasonTelemetryPurgeRules {
    pub fn sanitized(&self) -> Self {
        Self {
            max_storage_mb: self.max_storage_mb.clamp(10, 10_240),
            auto_purge_resolved_days: self.auto_purge_resolved_days.clamp(1, 3650),
            auto_purge_raw_logs_days: self.auto_purge_raw_logs_days.clamp(3, 3650),
            keep_knowledge_summaries_on_purge: self.keep_knowledge_summaries_on_purge,
            slim_spoke_raw_after_rig_sync: self.slim_spoke_raw_after_rig_sync,
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonRigTelemetryCapsule {
    pub capsule_id: String,
    pub source_kind: String,
    pub source_id: String,
    pub signature_hash: String,
    pub mod_id: String,
    pub mod_name: String,
    pub mod_version: String,
    pub game_version: String,
    pub exception_headline: String,
    pub status: String,
    pub occurrence_count: u64,
    #[serde(default)]
    pub mason_resolution_note: String,
    #[serde(default)]
    pub fixed_in_version: String,
    #[serde(default)]
    pub repro_envelope: Option<serde_json::Value>,
    #[serde(default)]
    pub raw_log_text: Option<String>,
    #[serde(default)]
    pub raw_log_slimmed: bool,
    #[serde(default)]
    pub is_pinned: bool,
    #[serde(default)]
    pub byte_size: u64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonTelemetryVaultStats {
    pub total_bytes: u64,
    pub max_bytes: u64,
    pub capsule_count: usize,
    pub pinned_count: usize,
    pub slimmed_knowledge_count: usize,
    pub purged_last_run: usize,
    pub freed_bytes_last_run: u64,
    pub rules: MasonTelemetryPurgeRules,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonTelemetryVaultResponse {
    pub capsules: Vec<MasonRigTelemetryCapsule>,
    pub stats: MasonTelemetryVaultStats,
}

fn sanitize_workspace_slug(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        "global".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn resolve_telemetry_vault_dir(vault_path: &str, workspace_id: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(vault_path.trim());
    if vault_path.trim().is_empty() || !is_safe_vault_or_workspace_root(&root) {
        return Err("Refusing to access unsafe Vault path.".to_string());
    }
    let dir = root
        .join("Dev")
        .join("TelemetryVault")
        .join(sanitize_workspace_slug(workspace_id));
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create TelemetryVault dir: {}", e))?;
    Ok(dir)
}

fn load_rules_from_dir(dir: &Path) -> MasonTelemetryPurgeRules {
    let rules_path = dir.join(TELEMETRY_VAULT_RULES_FILE);
    if let Ok(bytes) = fs::read(&rules_path) {
        if let Ok(parsed) = serde_json::from_slice::<MasonTelemetryPurgeRules>(&bytes) {
            return parsed.sanitized();
        }
    }
    MasonTelemetryPurgeRules::default()
}

fn save_rules_to_dir(dir: &Path, rules: &MasonTelemetryPurgeRules) -> Result<(), String> {
    let rules_path = dir.join(TELEMETRY_VAULT_RULES_FILE);
    let clean = rules.sanitized();
    let encoded = serde_json::to_vec_pretty(&clean)
        .map_err(|e| format!("Failed to serialize purge rules: {}", e))?;
    atomic_write_bytes(&rules_path, &encoded)
}

fn load_capsules_from_dir(dir: &Path) -> Vec<MasonRigTelemetryCapsule> {
    let index_path = dir.join(TELEMETRY_VAULT_INDEX_FILE);
    if let Ok(bytes) = fs::read(&index_path) {
        if let Ok(parsed) = serde_json::from_slice::<Vec<MasonRigTelemetryCapsule>>(&bytes) {
            return parsed;
        }
    }
    Vec::new()
}

fn save_capsules_to_dir(
    dir: &Path,
    capsules: &[MasonRigTelemetryCapsule],
) -> Result<(), String> {
    let index_path = dir.join(TELEMETRY_VAULT_INDEX_FILE);
    let encoded = serde_json::to_vec_pretty(capsules)
        .map_err(|e| format!("Failed to serialize telemetry capsules: {}", e))?;
    atomic_write_bytes(&index_path, &encoded)
}

fn compute_capsule_byte_size(c: &MasonRigTelemetryCapsule) -> u64 {
    serde_json::to_vec(c)
        .map(|v| v.len() as u64)
        .unwrap_or(0)
}

fn scrub_incoming_capsule(mut c: MasonRigTelemetryCapsule) -> MasonRigTelemetryCapsule {
    c.exception_headline = scrub_user_data_from_log(&c.exception_headline)
        .chars()
        .take(240)
        .collect();
    c.mason_resolution_note = scrub_user_data_from_log(&c.mason_resolution_note)
        .chars()
        .take(4000)
        .collect();
    if let Some(raw) = c.raw_log_text.take() {
        let scrubbed = scrub_user_data_from_log(&raw);
        let capped: String = scrubbed.chars().take(65_536).collect();
        c.raw_log_text = if capped.trim().is_empty() {
            None
        } else {
            Some(capped)
        };
    }
    c.byte_size = compute_capsule_byte_size(&c);
    c
}

fn parse_epoch_secs(iso: &str, now_secs: i64) -> i64 {
    DateTime::parse_from_rfc3339(iso)
        .map(|dt| dt.timestamp())
        .unwrap_or(now_secs)
}

/// Applies age-based and SSD byte-cap purge rules:
/// - Pinned capsules (`is_pinned == true`) are NEVER purged or stripped.
/// - When `keep_knowledge_summaries_on_purge == true`, expired capsules strip
///   their heavy `raw_log_text` dump (`raw_log_slimmed = true`) while keeping
///   the <1 KB signature, repro envelope, and Mason resolution notes intact!
/// - If total storage still exceeds `max_storage_mb`, unpinned raw logs are
///   slimmed oldest-first, followed by oldest unpinned capsules without notes.
pub fn apply_purge_rules_in_place(
    capsules: &mut Vec<MasonRigTelemetryCapsule>,
    rules: &MasonTelemetryPurgeRules,
    now_secs: i64,
) -> (usize, u64) {
    let clean_rules = rules.sanitized();
    let max_bytes = clean_rules.max_storage_mb.saturating_mul(1024 * 1024);
    let resolved_cutoff =
        now_secs.saturating_sub((clean_rules.auto_purge_resolved_days as i64).saturating_mul(86_400));
    let raw_cutoff =
        now_secs.saturating_sub((clean_rules.auto_purge_raw_logs_days as i64).saturating_mul(86_400));

    let before_bytes: u64 = capsules.iter().map(compute_capsule_byte_size).sum();
    let mut touched_count: usize = 0;

    // Pass 1: Age-based retention
    let mut retained = Vec::with_capacity(capsules.len());
    for mut cap in capsules.drain(..) {
        if cap.is_pinned {
            cap.byte_size = compute_capsule_byte_size(&cap);
            retained.push(cap);
            continue;
        }

        let ts = parse_epoch_secs(&cap.updated_at, parse_epoch_secs(&cap.created_at, now_secs));
        let status_lower = cap.status.trim().to_ascii_lowercase();
        let is_resolved = matches!(
            status_lower.as_str(),
            "resolved" | "closed" | "rejected" | "fixed"
        );
        let is_age_expired = (is_resolved && ts <= resolved_cutoff) || ts <= raw_cutoff;

        if is_age_expired {
            if clean_rules.keep_knowledge_summaries_on_purge {
                if cap.raw_log_text.is_some() {
                    cap.raw_log_text = None;
                    cap.raw_log_slimmed = true;
                    touched_count += 1;
                }
                cap.byte_size = compute_capsule_byte_size(&cap);
                retained.push(cap);
            } else {
                touched_count += 1;
            }
        } else {
            cap.byte_size = compute_capsule_byte_size(&cap);
            retained.push(cap);
        }
    }

    // Sort oldest-first briefly if we need LRU byte-cap trimming
    retained.sort_by_key(|c| parse_epoch_secs(&c.updated_at, now_secs));
    let mut current_bytes: u64 = retained.iter().map(|c| c.byte_size).sum();

    // Pass 2A: Slim heavy raw_log_text on oldest unpinned items first if over SSD cap
    if current_bytes > max_bytes {
        for cap in retained.iter_mut() {
            if current_bytes <= max_bytes {
                break;
            }
            if cap.is_pinned || cap.raw_log_text.is_none() {
                continue;
            }
            let old_sz = cap.byte_size;
            cap.raw_log_text = None;
            cap.raw_log_slimmed = true;
            cap.byte_size = compute_capsule_byte_size(cap);
            current_bytes = current_bytes
                .saturating_sub(old_sz)
                .saturating_add(cap.byte_size);
            touched_count += 1;
        }
    }

    // Pass 2B: If still over SSD cap, evict oldest unpinned capsules (sparing ones with Mason notes first)
    if current_bytes > max_bytes {
        let mut final_list = Vec::with_capacity(retained.len());
        for cap in retained.into_iter() {
            if current_bytes > max_bytes
                && !cap.is_pinned
                && cap.mason_resolution_note.trim().is_empty()
            {
                current_bytes = current_bytes.saturating_sub(cap.byte_size);
                touched_count += 1;
            } else {
                final_list.push(cap);
            }
        }
        retained = final_list;
    }

    // Sort newest-first for UI consumption
    retained.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    let after_bytes: u64 = retained.iter().map(|c| c.byte_size).sum();
    *capsules = retained;

    (touched_count, before_bytes.saturating_sub(after_bytes))
}

fn build_vault_response(
    capsules: Vec<MasonRigTelemetryCapsule>,
    rules: MasonTelemetryPurgeRules,
    purged_last_run: usize,
    freed_bytes_last_run: u64,
) -> MasonTelemetryVaultResponse {
    let total_bytes: u64 = capsules.iter().map(|c| c.byte_size).sum();
    let pinned_count = capsules.iter().filter(|c| c.is_pinned).count();
    let slimmed_knowledge_count = capsules.iter().filter(|c| c.raw_log_slimmed).count();
    let capsule_count = capsules.len();
    let max_bytes = rules.max_storage_mb.saturating_mul(1024 * 1024);

    MasonTelemetryVaultResponse {
        capsules,
        stats: MasonTelemetryVaultStats {
            total_bytes,
            max_bytes,
            capsule_count,
            pinned_count,
            slimmed_knowledge_count,
            purged_last_run,
            freed_bytes_last_run,
            rules,
        },
    }
}

#[tauri::command]
pub fn get_mason_telemetry_rig_vault(
    vault_path: String,
    workspace_id: String,
) -> Result<MasonTelemetryVaultResponse, String> {
    let dir = resolve_telemetry_vault_dir(&vault_path, &workspace_id)?;
    let rules = load_rules_from_dir(&dir);
    let mut capsules = load_capsules_from_dir(&dir);
    for cap in capsules.iter_mut() {
        if cap.byte_size == 0 {
            cap.byte_size = compute_capsule_byte_size(cap);
        }
    }
    capsules.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(build_vault_response(capsules, rules, 0, 0))
}

#[tauri::command]
pub fn sync_mason_telemetry_to_rig(
    vault_path: String,
    workspace_id: String,
    incoming_capsules: Vec<MasonRigTelemetryCapsule>,
) -> Result<MasonTelemetryVaultResponse, String> {
    let dir = resolve_telemetry_vault_dir(&vault_path, &workspace_id)?;
    let rules = load_rules_from_dir(&dir);
    let existing = load_capsules_from_dir(&dir);

    let mut by_id: HashMap<String, MasonRigTelemetryCapsule> = existing
        .into_iter()
        .map(|c| (c.capsule_id.clone(), c))
        .collect();

    for raw_inc in incoming_capsules {
        let mut inc = scrub_incoming_capsule(raw_inc);
        if let Some(prev) = by_id.get(&inc.capsule_id) {
            inc.is_pinned = prev.is_pinned || inc.is_pinned;
            if inc.mason_resolution_note.trim().is_empty()
                && !prev.mason_resolution_note.trim().is_empty()
            {
                inc.mason_resolution_note = prev.mason_resolution_note.clone();
            }
            if inc.fixed_in_version.trim().is_empty() && !prev.fixed_in_version.trim().is_empty() {
                inc.fixed_in_version = prev.fixed_in_version.clone();
            }
            if inc.raw_log_text.is_none() && prev.raw_log_text.is_some() && !prev.raw_log_slimmed {
                inc.raw_log_text = prev.raw_log_text.clone();
            }
            inc.raw_log_slimmed = inc.raw_log_text.is_none()
                && (prev.raw_log_slimmed || inc.raw_log_slimmed);
        }
        inc.byte_size = compute_capsule_byte_size(&inc);
        by_id.insert(inc.capsule_id.clone(), inc);
    }

    let mut merged: Vec<MasonRigTelemetryCapsule> = by_id.into_values().collect();
    let (purged, freed) = apply_purge_rules_in_place(&mut merged, &rules, Utc::now().timestamp());
    save_capsules_to_dir(&dir, &merged)?;

    Ok(build_vault_response(merged, rules, purged, freed))
}

#[tauri::command]
pub fn configure_and_purge_mason_telemetry_rig(
    vault_path: String,
    workspace_id: String,
    rules: MasonTelemetryPurgeRules,
    run_purge_now: bool,
) -> Result<MasonTelemetryVaultResponse, String> {
    let dir = resolve_telemetry_vault_dir(&vault_path, &workspace_id)?;
    let clean_rules = rules.sanitized();
    save_rules_to_dir(&dir, &clean_rules)?;

    let mut capsules = load_capsules_from_dir(&dir);
    let (purged, freed) = if run_purge_now {
        let res = apply_purge_rules_in_place(&mut capsules, &clean_rules, Utc::now().timestamp());
        save_capsules_to_dir(&dir, &capsules)?;
        res
    } else {
        (0, 0)
    };

    Ok(build_vault_response(capsules, clean_rules, purged, freed))
}

#[tauri::command]
pub fn set_mason_telemetry_capsule_pin(
    vault_path: String,
    workspace_id: String,
    capsule_id: String,
    pinned: bool,
) -> Result<MasonTelemetryVaultResponse, String> {
    let dir = resolve_telemetry_vault_dir(&vault_path, &workspace_id)?;
    let rules = load_rules_from_dir(&dir);
    let mut capsules = load_capsules_from_dir(&dir);

    for cap in capsules.iter_mut() {
        if cap.capsule_id == capsule_id {
            cap.is_pinned = pinned;
            cap.byte_size = compute_capsule_byte_size(cap);
        }
    }
    save_capsules_to_dir(&dir, &capsules)?;
    Ok(build_vault_response(capsules, rules, 0, 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_capsule(
        id: &str,
        status: &str,
        pinned: bool,
        age_days: i64,
        log_kb: usize,
        note: &str,
    ) -> MasonRigTelemetryCapsule {
        let now = 1_800_000_000i64;
        let ts = DateTime::<Utc>::from_timestamp(now - age_days * 86_400, 0)
            .unwrap()
            .to_rfc3339();
        let mut c = MasonRigTelemetryCapsule {
            capsule_id: id.to_string(),
            source_kind: "lab_report".to_string(),
            source_id: id.to_string(),
            signature_hash: format!("sig_{}", id),
            mod_id: "00000000-0000-0000-0000-000000000001".to_string(),
            mod_name: "Sample Artifact".to_string(),
            mod_version: "2.4.0".to_string(),
            game_version: "1.129.0".to_string(),
            exception_headline: "NullReferenceException in OnTick".to_string(),
            status: status.to_string(),
            occurrence_count: 12,
            mason_resolution_note: note.to_string(),
            fixed_in_version: String::new(),
            repro_envelope: None,
            raw_log_text: Some("X".repeat(log_kb * 1024)),
            raw_log_slimmed: false,
            is_pinned: pinned,
            byte_size: 0,
            created_at: ts.clone(),
            updated_at: ts,
        };
        c.byte_size = compute_capsule_byte_size(&c);
        c
    }

    #[test]
    fn slims_expired_resolved_logs_while_preserving_knowledge_and_pinned_capsules() {
        let now = 1_800_000_000i64;
        let mut capsules = vec![
            sample_capsule("resolved_old", "resolved", false, 20, 32, "Fixed nil guard"),
            sample_capsule("pinned_old", "resolved", true, 90, 32, "Keep full crash dump"),
            sample_capsule("fresh_open", "pending", false, 2, 16, ""),
        ];
        let rules = MasonTelemetryPurgeRules {
            max_storage_mb: 250,
            auto_purge_resolved_days: 14,
            auto_purge_raw_logs_days: 60,
            keep_knowledge_summaries_on_purge: true,
            slim_spoke_raw_after_rig_sync: false,
        };

        let (touched, freed) = apply_purge_rules_in_place(&mut capsules, &rules, now);
        assert_eq!(touched, 1);
        assert!(freed > 30_000);
        assert_eq!(capsules.len(), 3);

        let slimmed = capsules.iter().find(|c| c.capsule_id == "resolved_old").unwrap();
        assert!(slimmed.raw_log_text.is_none());
        assert!(slimmed.raw_log_slimmed);
        assert_eq!(slimmed.mason_resolution_note, "Fixed nil guard");

        let pinned = capsules.iter().find(|c| c.capsule_id == "pinned_old").unwrap();
        assert!(pinned.raw_log_text.is_some());
        assert!(!pinned.raw_log_slimmed);
    }
}
