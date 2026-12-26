use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub struct AppState {
    pub active_schema: std::sync::Mutex<Option<crate::schema::GameSchema>>,
    pub is_deploying: std::sync::Arc<std::sync::atomic::AtomicBool>,
    pub last_deploy_epoch_ms: std::sync::Arc<std::sync::atomic::AtomicU64>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct WorkspaceConfig {
    pub id: String,
    pub name: String,
    pub schema_id: String,
    pub live_path: String,
    pub mods_path: String,
    #[serde(default)]
    pub docs_path: Option<String>,
    #[serde(default, rename = "user_data_path", skip_serializing)]
    pub legacy_user_data_path: Option<String>,
    pub vault_path: String,
    #[serde(default)]
    pub master_vault_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_local_sandbox: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_external_spoke: Option<bool>,
    pub engine_agency_level: Option<u32>,
    pub defcon_backup_target: Option<u32>,
    pub backup_preference: Option<u32>,
    pub engine_retention_cycles: Option<u32>,
    pub world_retention_cycles: Option<u32>,
    pub vault_capacity_gb: Option<u32>,
    pub timeline_retention_copies: Option<u32>,
    pub timeline_retention_size_mb: Option<u32>,
    #[serde(default)]
    pub ingest_file_mode: Option<String>,
    pub supabase_url: Option<String>,
    pub supabase_anon_key: Option<String>,
}

impl WorkspaceConfig {
    pub fn is_isolated_standalone(&self) -> bool {
        let lower = self.id.trim().to_ascii_lowercase();
        self.is_local_sandbox == Some(true)
            || self.is_external_spoke == Some(true)
            || lower.starts_with("sandbox_")
            || lower.starts_with("ext_")
    }

    pub fn coalesce_legacy_docs_path(&mut self) {
        let legacy = self
            .legacy_user_data_path
            .take()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if self
            .docs_path
            .as_deref()
            .map_or(true, |s| s.trim().is_empty())
        {
            self.docs_path = legacy;
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq, Eq)]
pub struct ProtocolHandlerPreferences {
    #[serde(default)]
    pub nxm: bool,
    #[serde(default)]
    pub ror2mm: bool,
    #[serde(default)]
    pub curseforge: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct SolderConfig {
    pub active_workspace_id: Option<String>,
    #[serde(default)]
    pub workspaces: Vec<WorkspaceConfig>,

    // Legacy fields for backward compatibility during migration
    #[serde(default)]
    pub live_path: Option<String>,
    #[serde(default)]
    pub mods_path: Option<String>,
    #[serde(default)]
    pub docs_path: Option<String>,
    #[serde(default, rename = "user_data_path", skip_serializing)]
    pub legacy_user_data_path: Option<String>,
    #[serde(default)]
    pub vault_path: Option<String>,
    #[serde(default)]
    pub malware_protocol_overridden: bool,
    #[serde(default)]
    pub external_protocol_handlers: Option<ProtocolHandlerPreferences>,
}

impl SolderConfig {
    pub fn coalesce_legacy_docs_paths(&mut self) {
        let legacy = self
            .legacy_user_data_path
            .take()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if self
            .docs_path
            .as_deref()
            .map_or(true, |s| s.trim().is_empty())
        {
            self.docs_path = legacy;
        }
        for ws in &mut self.workspaces {
            ws.coalesce_legacy_docs_path();
        }
    }
}

#[derive(serde::Deserialize, Debug)]
pub struct StructureNode {
    pub name: String,
    #[serde(rename = "type")]
    pub node_type: String,
    #[serde(rename = "assignedModName")]
    pub assigned_mod_name: Option<String>,
    pub children: Option<Vec<StructureNode>>,
}

#[derive(Debug, serde::Deserialize, Clone)]
pub struct DeployMod {
    pub path: String,
    #[serde(default)]
    pub allow_write: bool,
    pub target_path: Option<String>,
    pub folder_structure: Option<serde_json::Value>,
    #[serde(default)]
    pub load_order_index: Option<usize>,
    #[serde(default)]
    pub priority_tier: Option<String>,
    #[serde(default)]
    pub hidden_files: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct ModData {
    pub name: String,
    pub hash: String,
    pub status: String,
    pub color: String,
    pub is_script: bool,
    pub mtime: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_data_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grouped_files: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct CacheEntry {
    pub mtime: u64,
    pub dna_hash: String,
    #[serde(default)]
    pub explicitly_local: bool,
    #[serde(default)]
    pub quarantined: bool,
    #[serde(default)]
    pub heuristic_malware_sig: Option<String>,
    #[serde(default)]
    pub heuristic_sigs_mtime: u64,
}

pub type BunkerCache = HashMap<String, CacheEntry>;

pub struct SecurityState {
    pub malware_hashes: std::sync::Mutex<Vec<String>>,
    pub tier2_hashes: std::sync::Mutex<Vec<String>>,
    pub volatile_original_paths: std::sync::Mutex<HashMap<String, String>>,
    pub malware_protocol_overridden: std::sync::atomic::AtomicBool,
    pub startup_deep_links: std::sync::Mutex<Vec<String>>,
    pub deep_link_listener_ready: std::sync::atomic::AtomicBool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct Conflict {
    pub mod_pair: String,
    pub shared_assets: usize,
    pub severity_rank: u32,
    #[serde(default)]
    pub mod_a: String,
    #[serde(default)]
    pub mod_b: String,
    #[serde(default)]
    pub conflict_type: String,
    #[serde(default)]
    pub analyzer_id: String,
    #[serde(default)]
    pub sample_resources: Vec<String>,
    #[serde(default)]
    pub overlap_ratio: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct HeuristicSignature {
    pub id: String,
    pub signature: String,
    pub match_type: String,
    pub severity: String,
    pub source: String,
    pub enabled: bool,
    pub created_by: String,
    pub created_at: String,
    pub notes: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct QuarantineManifest {
    pub artifact_name: String,
    pub detected_hash: String,
    pub signature: String,
    pub quarantine_path: String,
    pub original_path: Option<String>,
    pub original_hash_at_import: Option<String>,
    pub original_exists: bool,
    pub original_shredded: bool,
    pub quarantined_file_shredded: bool,
    pub detected_at: String,
    #[serde(default)]
    pub source_moved: bool,
    #[serde(default)]
    pub ingest_mode: Option<String>,
    #[serde(default)]
    pub file_size_bytes: Option<u64>,
    #[serde(default)]
    pub file_extension: Option<String>,
    #[serde(default)]
    pub matched_entry: Option<String>,
    #[serde(default)]
    pub detection_type: Option<String>,
}

#[derive(Serialize)]
pub struct BackupInfo {
    pub name: String,
    pub size_mb: f64,
    pub logical_size_mb: Option<f64>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct HistoryEntry {
    pub timestamp: u64,
    pub content: String,
    #[serde(default)]
    pub pinned: Option<bool>,
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Default)]
pub struct DownloadsWatcherState {
    pub shutdown_tx: std::sync::Mutex<Option<std::sync::mpsc::Sender<()>>>,
    pub extensions: std::sync::Arc<std::sync::RwLock<std::collections::HashSet<String>>>,
}
