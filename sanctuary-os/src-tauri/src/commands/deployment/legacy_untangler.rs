use crate::commands::state_ops::get_saved_coordinates;
use crate::schema::GameSchema;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Standard Windows DirectX / Win32 proxy injection DLLs used universally across native hook loaders
/// (Ultimate ASI Loader, BepInEx/Doorstop, ReShade, SpecialK, UE4SS, REFramework, etc.).
pub const UNIVERSAL_OS_PROXY_LOADER_DLLS: &[&str] = &[
    "dinput8.dll",
    "xinput1_4.dll",
    "xinput1_3.dll",
    "xinput9_1_0.dll",
    "dxgi.dll",
    "d3d9.dll",
    "d3d11.dll",
    "d3d12.dll",
    "opengl32.dll",
    "version.dll",
    "winhttp.dll",
    "winmm.dll",
    "dsound.dll",
    "dwmapi.dll",
    "dbghelp.dll",
];

const UNIVERSAL_INJECTOR_SIDECARS: &[&str] = &[
    "reshade.ini",
    "reshade.log",
    "reshadepreset.ini",
    "doorstop_config.ini",
    ".doorstop_version",
    "asiloader.log",
    "dinput8.log",
];

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LegacyHookFinding {
    pub rel_path: String,
    pub category: String, // "proxy_loader" | "framework" | "root_plugin" | "routed_script" | "injector_sidecar"
    pub size_bytes: u64,
    pub is_framework: bool,
    pub companion_sidecars: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LegacyConflictFinding {
    pub id: String,
    pub severity: String, // "critical" | "warning"
    pub kind: String,     // "duplicate_proxy_loaders" | "duplicate_pool_adjusters"
    pub files: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ShadowArchiveFinding {
    pub rel_path: String,
    pub status: String, // "stale_patch_mismatch" | "redundant_identical_clone" | "modified_monolithic_shadow"
    pub shadow_size_bytes: u64,
    pub vanilla_size_bytes: u64,
    pub shadow_mtime_secs: u64,
    pub vanilla_mtime_secs: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ImportableLegacyModUnit {
    pub unit_id: String,
    pub display_name: String,
    pub unit_kind: String, // "routed_pack" | "routed_script" | "root_plugin" | "loose_override"
    pub file_count: usize,
    pub total_bytes: u64,
    pub source_rel_paths: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ParkedLegacyCapsuleSummary {
    pub capsule_id: String,
    pub created_at_secs: u64,
    pub parked_file_count: usize,
    pub rescued_mod_count: usize,
    pub total_bytes: u64,
    pub mode: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct LegacyInstallInspectionReport {
    pub is_clean_vanilla: bool,
    pub live_root: String,
    pub mods_dir: String,
    pub untracked_root_hooks: Vec<LegacyHookFinding>,
    pub duplicate_loader_conflicts: Vec<LegacyConflictFinding>,
    pub stale_shadow_archives: Vec<ShadowArchiveFinding>,
    pub importable_mod_units: Vec<ImportableLegacyModUnit>,
    pub parked_capsules: Vec<ParkedLegacyCapsuleSummary>,
    pub foreign_file_count: usize,
    pub reclaimable_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LegacyUntangleExecutionReport {
    pub capsule_id: String,
    pub capsule_dir: String,
    pub rescued_mod_units: Vec<String>,
    pub rescued_file_count: usize,
    pub parked_file_count: usize,
    pub reclaimed_bytes: u64,
    pub baseline_captured: bool,
    pub is_now_clean_vanilla: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct UntangledParkedFileEntry {
    pub original_root: String, // "live_root" | "mods_dir"
    pub original_rel_path: String,
    pub capsule_rel_path: String,
    pub size_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct UntangleCapsuleManifest {
    pub capsule_id: String,
    pub created_at_secs: u64,
    pub mode: String,
    pub live_root: String,
    pub mods_dir: String,
    pub rescued_mods: Vec<String>,
    pub parked_files: Vec<UntangledParkedFileEntry>,
    pub total_bytes: u64,
}

fn file_mtime_secs(path: &Path) -> u64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn sanitize_vault_unit_folder_name(raw: &str) -> String {
    let trimmed = raw.trim();
    let cleaned: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '(' | ')') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let collapsed = cleaned.trim().trim_matches('.').trim();
    if collapsed.is_empty() {
        "Legacy_Imported_Mod".to_string()
    } else {
        crate::utils::truncate_utf8_to_bytes(collapsed, 96).to_string()
    }
}

fn move_file_cross_volume_safe(src: &Path, dst: &Path) -> Result<u64, String> {
    let bytes = fs::metadata(src).map(|m| m.len()).unwrap_or(0);
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating target folder {:?}: {}", parent, e))?;
    }
    if fs::rename(src, dst).is_ok() {
        return Ok(bytes);
    }
    fs::copy(src, dst)
        .map_err(|e| format!("Failed copying {:?} -> {:?}: {}", src, dst, e))?;
    let _ = crate::utils::remove_file_clearing_readonly(src);
    Ok(bytes)
}

fn prune_empty_descendant_dirs(dir: &Path, stop_root: &Path) {
    if !dir.is_dir() || crate::utils::paths_equal_platform(dir, stop_root) {
        return;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() && !crate::utils::is_symlink_or_reparse_point(&p) {
                prune_empty_descendant_dirs(&p, stop_root);
            }
        }
    }
    let is_empty = fs::read_dir(dir)
        .map(|mut rd| rd.next().is_none())
        .unwrap_or(false);
    if is_empty && !crate::utils::paths_equal_platform(dir, stop_root) {
        let _ = fs::remove_dir(dir);
    }
}

/// Infers the effective `mods_dir` for untangling/baseline checks using either an explicit `mods_path`
/// or the trailing relative subdirectory declared in `schema.paths.default_mod_dir_*` under `live_root`.
pub fn resolve_effective_mods_dir_for_untangle(
    live_root: &Path,
    explicit_mods_path: Option<&str>,
    game_schema: &Option<GameSchema>,
) -> Option<PathBuf> {
    if let Some(mp) = explicit_mods_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(mp);
        if !p.as_os_str().is_empty() {
            return Some(p);
        }
    }
    let schema = game_schema.as_ref()?;
    if live_root.as_os_str().is_empty() {
        return None;
    }
    let live_leaf = live_root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();

    let mut folder_anchors: Vec<String> = schema
        .install_folder_names
        .iter()
        .flatten()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if !live_leaf.is_empty() && !folder_anchors.contains(&live_leaf) {
        folder_anchors.push(live_leaf);
    }

    for default_dir in [
        &schema.paths.default_mod_dir_windows,
        &schema.paths.default_mod_dir_linux,
        &schema.paths.default_mod_dir_mac,
    ] {
        let norm = default_dir.trim().replace('\\', "/");
        if norm.is_empty() {
            continue;
        }
        let norm_low = norm.to_ascii_lowercase();
        for anchor in &folder_anchors {
            let token = format!("/{}/", anchor);
            if let Some(idx) = norm_low.find(&token) {
                let suffix = norm[idx + token.len()..].trim_matches('/');
                if !suffix.is_empty() && !suffix.contains("..") {
                    return Some(crate::utils::resolve_case_insensitive_path(
                        live_root, suffix,
                    ));
                }
            }
        }
    }
    None
}

/// Determines whether a `mods_dir` located inside `live_root` is a dedicated mod-only directory
/// (e.g., `<live_root>/mods`, `<live_root>/lml`, `<live_root>/BepInEx/plugins`) versus a genuine
/// vanilla base-game data folder (`schema.dlc_subdirs` or `time_capsule.engine_state_targets`).
pub fn is_dedicated_non_vanilla_mods_subdir(
    live_root: &Path,
    mods_dir: &Path,
    game_schema: &Option<GameSchema>,
) -> Option<String> {
    if live_root.as_os_str().is_empty()
        || mods_dir.as_os_str().is_empty()
        || crate::utils::paths_equal_platform(live_root, mods_dir)
    {
        return None;
    }
    let live_norm = crate::utils::normalize_path_key(live_root);
    let mods_norm = crate::utils::normalize_path_key(mods_dir);
    let prefix = format!("{}/", live_norm.trim_end_matches('/'));
    let rel_low = mods_norm.strip_prefix(&prefix)?.trim_matches('/').to_string();
    if rel_low.is_empty() {
        return None;
    }

    if let Some(schema) = game_schema.as_ref() {
        // If `rel_low` is itself a declared vanilla DLC container root (e.g. `Data` in Creation Engine),
        // it contains real vanilla game archives and must NOT be blanket-treated as foreign.
        if let Some(dlc_subs) = &schema.dlc_subdirs {
            for sub in dlc_subs {
                let clean = sub
                    .trim()
                    .replace('\\', "/")
                    .trim_matches('/')
                    .to_ascii_lowercase();
                if clean == rel_low {
                    return None;
                }
            }
        }
        if let Some(tc) = &schema.time_capsule {
            for target in &tc.engine_state_targets {
                let clean = target
                    .path
                    .trim()
                    .replace('\\', "/")
                    .trim_matches('/')
                    .to_ascii_lowercase();
                if clean == rel_low || clean.starts_with(&format!("{}/", rel_low)) {
                    return None;
                }
            }
        }
    }

    Some(rel_low)
}

struct SchemaForeignClassifier {
    dedicated_mods_rel_low: Option<String>,
    exe_subdir_low: String,
    engine_exe_stems_low: HashSet<String>,
    framework_exact_rels_low: HashSet<String>,
    framework_dedicated_subdirs_low: HashSet<String>,
    framework_leaf_names_low: HashSet<String>,
    root_hook_file_names_low: HashSet<String>,
    root_hook_non_dll_exts_low: HashSet<String>,
    schema_mod_or_hook_exts_low: HashSet<String>,
    routed_dedicated_subdirs: Vec<(String, HashSet<String>, Option<String>)>, // (subdir_low, exts_low, folder_match)
}

impl SchemaForeignClassifier {
    fn build(
        live_root: &Path,
        mods_dir: Option<&Path>,
        game_schema: &Option<GameSchema>,
    ) -> Self {
        let dedicated_mods_rel_low =
            mods_dir.and_then(|md| is_dedicated_non_vanilla_mods_subdir(live_root, md, game_schema));

        let exe_subdir_low = game_schema
            .as_ref()
            .and_then(|s| s.paths.executable_subdir.as_deref())
            .map(|s| s.trim().replace('\\', "/").trim_matches('/').to_ascii_lowercase())
            .unwrap_or_default();

        let mut engine_exe_stems_low = HashSet::new();
        let mut framework_exact_rels_low = HashSet::new();
        let mut framework_dedicated_subdirs_low = HashSet::new();
        let mut framework_leaf_names_low = HashSet::new();
        let mut root_hook_file_names_low = HashSet::new();
        let mut root_hook_non_dll_exts_low = HashSet::new();
        let mut schema_mod_or_hook_exts_low: HashSet<String> =
            ["dll", "asi", "so", "dylib", "ini", "cfg", "toml", "log"]
                .into_iter()
                .map(String::from)
                .collect();
        let mut routed_dedicated_subdirs = Vec::new();

        let mut vanilla_protected_subdirs_low = HashSet::new();
        if !exe_subdir_low.is_empty() {
            vanilla_protected_subdirs_low.insert(exe_subdir_low.clone());
        }

        if let Some(schema) = game_schema.as_ref() {
            for ext_list in [
                Some(&schema.extensions.supported),
                schema.extensions.vault_visible.as_ref(),
                schema.extensions.config_extensions.as_ref(),
                schema.extensions.script_extensions.as_ref(),
                schema.extensions.archive_containers.as_ref(),
            ]
            .into_iter()
            .flatten()
            {
                for ext in ext_list {
                    let clean = ext.trim().trim_start_matches('.').to_ascii_lowercase();
                    if !clean.is_empty() {
                        schema_mod_or_hook_exts_low.insert(clean);
                    }
                }
            }
            for exe in &schema.executable_names {
                let clean = exe.trim().to_ascii_lowercase();
                if let Some(stem) = Path::new(&clean).file_stem().and_then(|s| s.to_str()) {
                    if !stem.is_empty() {
                        engine_exe_stems_low.insert(stem.to_string());
                    }
                }
            }
            if let Some(dlc_subs) = &schema.dlc_subdirs {
                for sub in dlc_subs {
                    let clean = sub
                        .trim()
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_ascii_lowercase();
                    if !clean.is_empty() {
                        vanilla_protected_subdirs_low.insert(clean);
                    }
                }
            }
            if let Some(tc) = &schema.time_capsule {
                for t in &tc.engine_state_targets {
                    let clean = t
                        .path
                        .trim()
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_ascii_lowercase();
                    if !clean.is_empty() {
                        if let Some(first_seg) = clean.split('/').next() {
                            vanilla_protected_subdirs_low.insert(first_seg.to_string());
                        }
                        vanilla_protected_subdirs_low.insert(clean);
                    }
                }
            }

            if let Some(fws) = &schema.required_frameworks {
                for fw in fws {
                    for dp in &fw.detect_any_paths {
                        let clean = dp
                            .trim()
                            .replace('\\', "/")
                            .trim_matches('/')
                            .to_ascii_lowercase();
                        if clean.is_empty() {
                            continue;
                        }
                        framework_exact_rels_low.insert(clean.clone());
                        if let Some(leaf) = Path::new(&clean).file_name().and_then(|n| n.to_str()) {
                            framework_leaf_names_low.insert(leaf.to_string());
                        }
                        if let Some((first_dir, _rest)) = clean.split_once('/') {
                            if !first_dir.is_empty()
                                && !vanilla_protected_subdirs_low.contains(first_dir)
                            {
                                framework_dedicated_subdirs_low.insert(first_dir.to_string());
                            }
                        }
                    }
                }
            }

            if let Some(routes) = &schema.install_routes {
                for route in routes {
                    if !matches!(
                        route.target_root.trim().to_ascii_lowercase().as_str(),
                        "live_path" | "engine" | "game"
                    ) {
                        continue;
                    }
                    let sub_low = route
                        .target_subdir
                        .trim()
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_ascii_lowercase();
                    let exts_low: HashSet<String> = route
                        .extensions
                        .iter()
                        .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
                        .filter(|e| !e.is_empty())
                        .collect();
                    for e in &exts_low {
                        schema_mod_or_hook_exts_low.insert(e.clone());
                    }

                    if sub_low.is_empty() || sub_low == exe_subdir_low {
                        if let Some(names) = &route.file_names {
                            for n in names {
                                let nl = n.trim().to_ascii_lowercase();
                                if !nl.is_empty() {
                                    root_hook_file_names_low.insert(nl);
                                }
                            }
                        }
                        // Only non-generic plugin hook extensions (never bare `.dll`/`.so`/`.dylib`/`.exe` without `file_names`)
                        // are blanket-matched at root so vanilla engine libraries (`bink2w64.dll`, `steam_api64.dll`, etc.) stay protected.
                        let has_explicit_names = route
                            .file_names
                            .as_ref()
                            .map_or(false, |v| v.iter().any(|s| !s.trim().is_empty()));
                        if !has_explicit_names {
                            for e in &exts_low {
                                if !matches!(
                                    e.as_str(),
                                    "dll" | "so" | "dylib" | "exe" | "ini" | "xml" | "json" | "txt" | "cfg"
                                ) {
                                    root_hook_non_dll_exts_low.insert(e.clone());
                                }
                            }
                        }
                    } else if !vanilla_protected_subdirs_low.contains(&sub_low) {
                        routed_dedicated_subdirs.push((
                            sub_low,
                            exts_low,
                            route.folder_match.clone(),
                        ));
                    }
                }
            }
        }

        Self {
            dedicated_mods_rel_low,
            exe_subdir_low,
            engine_exe_stems_low,
            framework_exact_rels_low,
            framework_dedicated_subdirs_low,
            framework_leaf_names_low,
            root_hook_file_names_low,
            root_hook_non_dll_exts_low,
            schema_mod_or_hook_exts_low,
            routed_dedicated_subdirs,
        }
    }

    fn is_in_binary_root(&self, rel_norm_low: &str) -> bool {
        if !rel_norm_low.contains('/') {
            return true;
        }
        if !self.exe_subdir_low.is_empty() {
            if let Some(rest) = rel_norm_low.strip_prefix(&format!("{}/", self.exe_subdir_low)) {
                return !rest.contains('/');
            }
        }
        false
    }

    fn is_recognized_mod_or_shadow_file(&self, sub_rel_low: &str, full_path: &Path, live_root: &Path) -> bool {
        let ext = full_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !ext.is_empty() && self.schema_mod_or_hook_exts_low.contains(&ext) {
            return true;
        }
        if !sub_rel_low.is_empty() && !live_root.as_os_str().is_empty() {
            let vanilla_counterpart =
                crate::utils::resolve_case_insensitive_path(live_root, sub_rel_low);
            if vanilla_counterpart.is_file()
                && !crate::utils::paths_equal_platform(full_path, &vanilla_counterpart)
            {
                return true;
            }
        }
        false
    }

    fn classify_primary(
        &self,
        rel_norm_low: &str,
        full_path: &Path,
        live_root: &Path,
    ) -> Option<&'static str> {
        if let Some(ref mods_rel) = self.dedicated_mods_rel_low {
            let pfx = format!("{}/", mods_rel);
            if let Some(sub_rel) = rel_norm_low.strip_prefix(&pfx) {
                if self.is_recognized_mod_or_shadow_file(sub_rel, full_path, live_root) {
                    return Some("dedicated_mods_subdir");
                }
            }
        }

        if rel_norm_low.starts_with("reshade-shaders/") {
            return Some("injector_sidecar");
        }
        if let Some(sub_rel) = rel_norm_low
            .strip_prefix("bepinex/")
            .or_else(|| rel_norm_low.strip_prefix("melonloader/"))
        {
            if self.is_recognized_mod_or_shadow_file(sub_rel, full_path, live_root) {
                return Some("injector_sidecar");
            }
        }

        if self.framework_exact_rels_low.contains(rel_norm_low) {
            return Some("framework");
        }

        for fw_sub in &self.framework_dedicated_subdirs_low {
            let pfx = format!("{}/", fw_sub);
            if let Some(sub_rel) = rel_norm_low.strip_prefix(&pfx) {
                if self.is_recognized_mod_or_shadow_file(sub_rel, full_path, live_root) {
                    return Some("framework");
                }
            }
        }

        for (sub_low, exts_low, _) in &self.routed_dedicated_subdirs {
            if rel_norm_low.starts_with(&format!("{}/", sub_low)) {
                if exts_low.is_empty() {
                    return Some("routed_script");
                }
                let ext = full_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                if exts_low.contains(&ext)
                    || matches!(ext.as_str(), "ini" | "cfg" | "toml" | "json" | "xml" | "log")
                {
                    return Some("routed_script");
                }
            }
        }

        if self.is_in_binary_root(rel_norm_low) {
            let leaf = Path::new(rel_norm_low)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(rel_norm_low);
            let ext = Path::new(leaf)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or_default();

            if UNIVERSAL_OS_PROXY_LOADER_DLLS.contains(&leaf) {
                return Some("proxy_loader");
            }
            if UNIVERSAL_INJECTOR_SIDECARS.contains(&leaf) {
                return Some("injector_sidecar");
            }
            if self.framework_leaf_names_low.contains(leaf) {
                return Some("framework");
            }
            if self.root_hook_file_names_low.contains(leaf) {
                return Some("framework");
            }
            if leaf.starts_with("scripthook")
                && matches!(ext, "dll" | "asi" | "ini" | "log" | "xml")
            {
                return Some("framework");
            }
            if leaf.starts_with("reshade") && matches!(ext, "dll" | "ini" | "log") {
                return Some("injector_sidecar");
            }
            if ext == "asi" || self.root_hook_non_dll_exts_low.contains(ext) {
                return Some("root_plugin");
            }
        }

        None
    }
}

/// Returns `true` when `rel_norm_low` inside `live_root` is a foreign non-vanilla mod, native hook,
/// OS proxy injection DLL, injector sidecar, or dedicated mod-shadow file that MUST NEVER be recorded
/// into `vanilla_baseline_manifest` on an already-modded install.
pub fn is_foreign_non_vanilla_engine_path(
    rel_norm_low: &str,
    full_path: &Path,
    live_root: &Path,
    mods_dir: Option<&Path>,
    game_schema: &Option<GameSchema>,
) -> bool {
    let classifier = SchemaForeignClassifier::build(live_root, mods_dir, game_schema);
    if classifier
        .classify_primary(rel_norm_low, full_path, live_root)
        .is_some()
    {
        return true;
    }

    // Companion `.ini` / `.cfg` / `.toml` / `.log` sidecar sitting next to a detected foreign root hook
    if classifier.is_in_binary_root(rel_norm_low) {
        let leaf = Path::new(rel_norm_low)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(rel_norm_low);
        let ext = Path::new(leaf)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default();
        if matches!(ext, "ini" | "cfg" | "toml" | "log") {
            if let Some(stem) = Path::new(leaf).file_stem().and_then(|s| s.to_str()) {
                let clean_stem = stem.trim_end_matches(".asi");
                if !clean_stem.is_empty()
                    && !classifier.engine_exe_stems_low.contains(clean_stem)
                {
                    if let Some(parent) = full_path.parent() {
                        if let Ok(rd) = fs::read_dir(parent) {
                            for sib in rd.flatten().take(128) {
                                let sp = sib.path();
                                if sp == full_path || !sp.is_file() {
                                    continue;
                                }
                                let s_leaf = sib.file_name().to_string_lossy().to_ascii_lowercase();
                                let s_stem = Path::new(&s_leaf)
                                    .file_stem()
                                    .and_then(|s| s.to_str())
                                    .unwrap_or_default();
                                if s_stem == clean_stem {
                                    let sib_rel = sp
                                        .strip_prefix(live_root)
                                        .map(|r| {
                                            r.to_string_lossy()
                                                .replace('\\', "/")
                                                .to_ascii_lowercase()
                                        })
                                        .unwrap_or(s_leaf);
                                    if classifier
                                        .classify_primary(&sib_rel, &sp, live_root)
                                        .is_some()
                                    {
                                        return true;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    false
}

pub fn list_parked_legacy_capsules(vault_path: &str) -> Vec<ParkedLegacyCapsuleSummary> {
    if vault_path.trim().is_empty() {
        return Vec::new();
    }
    let capsules_root = crate::utils::get_vault_backups_lane(vault_path).join("_Legacy_Untangled");
    if !capsules_root.is_dir() {
        return Vec::new();
    }
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(&capsules_root) {
        for entry in rd.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let manifest_path = p.join("untangle_manifest.json");
            if let Ok(raw) = fs::read_to_string(&manifest_path) {
                if let Ok(m) = serde_json::from_str::<UntangleCapsuleManifest>(&raw) {
                    out.push(ParkedLegacyCapsuleSummary {
                        capsule_id: m.capsule_id,
                        created_at_secs: m.created_at_secs,
                        parked_file_count: m.parked_files.len(),
                        rescued_mod_count: m.rescued_mods.len(),
                        total_bytes: m.total_bytes,
                        mode: m.mode,
                    });
                }
            }
        }
    }
    out.sort_by(|a, b| b.created_at_secs.cmp(&a.created_at_secs));
    out
}

pub fn inspect_legacy_game_install_sync(
    live_path: &str,
    mods_path: Option<&str>,
    vault_path: Option<&str>,
    game_schema: &Option<GameSchema>,
) -> Result<LegacyInstallInspectionReport, String> {
    let live_root = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    if live_root.as_os_str().is_empty() || !live_root.is_dir() {
        return Ok(LegacyInstallInspectionReport {
            is_clean_vanilla: true,
            ..Default::default()
        });
    }

    let eff_mods_dir =
        resolve_effective_mods_dir_for_untangle(&live_root, mods_path, game_schema);
    let classifier =
        SchemaForeignClassifier::build(&live_root, eff_mods_dir.as_deref(), game_schema);
    let (deployed_rel_set, routed_rel_map) =
        crate::commands::game_info::collect_deployed_engine_relative_map(&live_root, vault_path);

    let mut untracked_root_hooks: Vec<LegacyHookFinding> = Vec::new();
    let mut proxy_loaders_found: Vec<String> = Vec::new();
    let mut heap_adjusters_found: Vec<String> = Vec::new();
    let mut packfile_adjusters_found: Vec<String> = Vec::new();
    let mut foreign_files_seen: BTreeSet<String> = BTreeSet::new();
    let mut reclaimable_bytes: u64 = 0;

    // 1. Scan binary root (& executable_subdir) for untracked proxy DLLs, frameworks, plugins & sidecars
    let mut bin_dirs: Vec<PathBuf> = vec![live_root.clone()];
    if !classifier.exe_subdir_low.is_empty() {
        let sub = crate::utils::resolve_case_insensitive_path(&live_root, &classifier.exe_subdir_low);
        if sub.is_dir() && !crate::utils::paths_equal_platform(&sub, &live_root) {
            bin_dirs.push(sub);
        }
    }

    let mut root_hook_stems_to_idx: HashMap<(PathBuf, String), usize> = HashMap::new();
    let mut pending_root_candidates: Vec<(PathBuf, PathBuf, String)> = Vec::new();

    for bdir in &bin_dirs {
        let Ok(rd) = fs::read_dir(bdir) else {
            continue;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if crate::utils::is_symlink_or_reparse_point(&p) || !p.is_file() {
                continue;
            }
            let Ok(rel) = p.strip_prefix(&live_root) else {
                continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            let rel_low = rel_str.to_ascii_lowercase();
            if rel_low.starts_with(".sanctuary_")
                || rel_low.ends_with(".sanctuary_vanilla_bak")
                || deployed_rel_set.contains(&rel_low)
                || routed_rel_map.contains_key(&rel_low)
            {
                continue;
            }

            if let Some(cat) = classifier.classify_primary(&rel_low, &p, &live_root) {
                let size_bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                let leaf_low = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if cat == "proxy_loader" {
                    proxy_loaders_found.push(rel_str.clone());
                }
                if leaf_low.contains("heapadjuster") || leaf_low.contains("heaplimit") {
                    heap_adjusters_found.push(rel_str.clone());
                }
                if leaf_low.contains("packfilelimit") {
                    packfile_adjusters_found.push(rel_str.clone());
                }
                let is_framework = matches!(cat, "proxy_loader" | "framework");
                let idx = untracked_root_hooks.len();
                if let Some(stem) = Path::new(&leaf_low).file_stem().and_then(|s| s.to_str()) {
                    if !stem.is_empty() && !classifier.engine_exe_stems_low.contains(stem) {
                        root_hook_stems_to_idx.insert((bdir.clone(), stem.to_string()), idx);
                    }
                }
                foreign_files_seen.insert(rel_low);
                reclaimable_bytes = reclaimable_bytes.saturating_add(size_bytes);
                untracked_root_hooks.push(LegacyHookFinding {
                    rel_path: rel_str,
                    category: cat.to_string(),
                    size_bytes,
                    is_framework,
                    companion_sidecars: Vec::new(),
                });
            } else {
                pending_root_candidates.push((bdir.clone(), p, rel_str));
            }
        }
    }

    // Attach companion `.ini`/`.cfg`/`.toml`/`.log` sidecars to their owning root hook
    for (bdir, p, rel_str) in pending_root_candidates {
        let leaf_low = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let ext_low = Path::new(&leaf_low)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default();
        if !matches!(ext_low, "ini" | "cfg" | "toml" | "log") {
            continue;
        }
        let stem = Path::new(&leaf_low)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .trim_end_matches(".asi")
            .to_string();
        if let Some(&owner_idx) = root_hook_stems_to_idx.get(&(bdir, stem)) {
            let sz = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            reclaimable_bytes = reclaimable_bytes.saturating_add(sz);
            untracked_root_hooks[owner_idx].size_bytes =
                untracked_root_hooks[owner_idx].size_bytes.saturating_add(sz);
            untracked_root_hooks[owner_idx]
                .companion_sidecars
                .push(rel_str.clone());
            foreign_files_seen.insert(rel_str.to_ascii_lowercase());
        }
    }

    let mut duplicate_loader_conflicts = Vec::new();
    if proxy_loaders_found.len() > 1 {
        proxy_loaders_found.sort();
        duplicate_loader_conflicts.push(LegacyConflictFinding {
            id: "duplicate_proxy_loaders".to_string(),
            severity: "critical".to_string(),
            kind: "duplicate_proxy_loaders".to_string(),
            files: proxy_loaders_found,
        });
    }
    if heap_adjusters_found.len() > 1 {
        heap_adjusters_found.sort();
        duplicate_loader_conflicts.push(LegacyConflictFinding {
            id: "duplicate_heap_adjusters".to_string(),
            severity: "warning".to_string(),
            kind: "duplicate_pool_adjusters".to_string(),
            files: heap_adjusters_found,
        });
    }
    if packfile_adjusters_found.len() > 1 {
        packfile_adjusters_found.sort();
        duplicate_loader_conflicts.push(LegacyConflictFinding {
            id: "duplicate_packfile_adjusters".to_string(),
            severity: "warning".to_string(),
            kind: "duplicate_pool_adjusters".to_string(),
            files: packfile_adjusters_found,
        });
    }

    // 2. Build importable standalone mod units from root plugins & dedicated routed script folders
    let mut importable_mod_units: Vec<ImportableLegacyModUnit> = Vec::new();
    for hook in &untracked_root_hooks {
        if hook.category == "root_plugin" {
            let stem = Path::new(&hook.rel_path)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&hook.rel_path);
            let mut src_rels = vec![hook.rel_path.clone()];
            for sc in &hook.companion_sidecars {
                if !sc.to_ascii_lowercase().ends_with(".log") {
                    src_rels.push(sc.clone());
                }
            }
            importable_mod_units.push(ImportableLegacyModUnit {
                unit_id: format!("root_plugin::{}", stem.to_ascii_lowercase()),
                display_name: sanitize_vault_unit_folder_name(stem),
                unit_kind: "root_plugin".to_string(),
                file_count: src_rels.len(),
                total_bytes: hook.size_bytes,
                source_rel_paths: src_rels,
            });
        }
    }

    // Scan dedicated `install_routes` subdirectories under `live_root` (e.g. `scripts/`, `lml/stream/`, `BepInEx/plugins/`)
    for (sub_low, _exts_low, _fm) in &classifier.routed_dedicated_subdirs {
        let sub_dir = crate::utils::resolve_case_insensitive_path(&live_root, sub_low);
        if !sub_dir.is_dir() || crate::utils::is_symlink_or_reparse_point(&sub_dir) {
            continue;
        }
        // Group top-level folders or stem-grouped root files inside `sub_dir`
        let mut grouped_units: BTreeMap<String, (Vec<String>, u64)> = BTreeMap::new();
        let Ok(rd) = fs::read_dir(&sub_dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let ep = entry.path();
            if crate::utils::is_symlink_or_reparse_point(&ep) {
                continue;
            }
            if ep.is_dir() {
                let unit_key = entry.file_name().to_string_lossy().to_string();
                for w in walkdir::WalkDir::new(&ep)
                    .max_depth(6)
                    .follow_links(false)
                    .into_iter()
                    .flatten()
                {
                    let wp = w.path();
                    if crate::utils::is_symlink_or_reparse_point(wp) || !wp.is_file() {
                        continue;
                    }
                    if let Ok(rel) = wp.strip_prefix(&live_root) {
                        let rel_s = rel.to_string_lossy().replace('\\', "/");
                        let rel_l = rel_s.to_ascii_lowercase();
                        if deployed_rel_set.contains(&rel_l) || routed_rel_map.contains_key(&rel_l) {
                            continue;
                        }
                        let sz = fs::metadata(wp).map(|m| m.len()).unwrap_or(0);
                        foreign_files_seen.insert(rel_l);
                        reclaimable_bytes = reclaimable_bytes.saturating_add(sz);
                        let bucket = grouped_units.entry(unit_key.clone()).or_default();
                        bucket.0.push(rel_s);
                        bucket.1 = bucket.1.saturating_add(sz);
                    }
                }
            } else if ep.is_file() {
                let fname = entry.file_name().to_string_lossy().to_string();
                if fname.to_ascii_lowercase().ends_with(".log") || fname.starts_with(".sanctuary") {
                    if let Ok(rel) = ep.strip_prefix(&live_root) {
                        let rel_l = rel.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
                        if !deployed_rel_set.contains(&rel_l) && !routed_rel_map.contains_key(&rel_l) {
                            let sz = fs::metadata(&ep).map(|m| m.len()).unwrap_or(0);
                            foreign_files_seen.insert(rel_l);
                            reclaimable_bytes = reclaimable_bytes.saturating_add(sz);
                        }
                    }
                    continue;
                }
                let stem = Path::new(&fname)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&fname)
                    .to_string();
                if let Ok(rel) = ep.strip_prefix(&live_root) {
                    let rel_s = rel.to_string_lossy().replace('\\', "/");
                    let rel_l = rel_s.to_ascii_lowercase();
                    if deployed_rel_set.contains(&rel_l) || routed_rel_map.contains_key(&rel_l) {
                        continue;
                    }
                    let sz = fs::metadata(&ep).map(|m| m.len()).unwrap_or(0);
                    foreign_files_seen.insert(rel_l);
                    reclaimable_bytes = reclaimable_bytes.saturating_add(sz);
                    let bucket = grouped_units.entry(stem).or_default();
                    bucket.0.push(rel_s);
                    bucket.1 = bucket.1.saturating_add(sz);
                }
            }
        }

        for (unit_name, (files, total_bytes)) in grouped_units {
            if files.is_empty() {
                continue;
            }
            importable_mod_units.push(ImportableLegacyModUnit {
                unit_id: format!("routed::{}::{}", sub_low, unit_name.to_ascii_lowercase()),
                display_name: sanitize_vault_unit_folder_name(&unit_name),
                unit_kind: "routed_script".to_string(),
                file_count: files.len(),
                total_bytes,
                source_rel_paths: files,
            });
        }
    }

    // 3. Scan dedicated `mods_dir` shadow tree (e.g. `<live_root>/mods` or external shadow dir)
    //    for stale/redundant vanilla shadow archives vs. standalone custom add-on packs!
    let mut stale_shadow_archives: Vec<ShadowArchiveFinding> = Vec::new();
    let mods_dir_display = eff_mods_dir
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    if let Some(ref mdir) = eff_mods_dir {
        let is_non_vanilla_mods_tree =
            !crate::utils::paths_equal_platform(mdir, &live_root)
                && (!crate::utils::path_is_within_root(mdir, &live_root)
                    || classifier.dedicated_mods_rel_low.is_some());

        if is_non_vanilla_mods_tree && mdir.is_dir() && !crate::utils::is_symlink_or_reparse_point(mdir) {
            // Identify `mods_path`-targeted `install_routes` subdirs (e.g. `update/x64/dlcpacks`) so custom non-vanilla packs can be rescued!
            let mods_route_subdirs: Vec<(String, String)> = game_schema
                .as_ref()
                .and_then(|s| s.install_routes.as_ref())
                .into_iter()
                .flatten()
                .filter(|r| {
                    !matches!(
                        r.target_root.trim().to_ascii_lowercase().as_str(),
                        "live_path" | "engine" | "game" | "docs_path" | "documents" | "docs" | "user_data"
                    )
                })
                .filter_map(|r| {
                    let sub = r
                        .target_subdir
                        .trim()
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_ascii_lowercase();
                    if sub.is_empty() {
                        None
                    } else {
                        let fm = r
                            .folder_match
                            .as_deref()
                            .map(|s| s.trim().trim_matches(&['/', '\\'][..]).to_string())
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| {
                                sub.rsplit('/').next().unwrap_or(&sub).to_string()
                            });
                        Some((sub, fm))
                    }
                })
                .collect();

            let mut custom_pack_buckets: BTreeMap<String, (String, Vec<String>, u64)> =
                BTreeMap::new();

            let mut it = walkdir::WalkDir::new(mdir)
                .max_depth(10)
                .follow_links(false)
                .into_iter();
            while let Some(Ok(entry)) = it.next() {
                let p = entry.path();
                if p == mdir {
                    continue;
                }
                if crate::utils::is_symlink_or_reparse_point(p) {
                    if entry.file_type().is_dir() {
                        it.skip_current_dir();
                    }
                    continue;
                }
                if !entry.file_type().is_file() {
                    continue;
                }
                let fname_low = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if fname_low.starts_with(".sanctuary")
                    || fname_low == "desktop.ini"
                    || fname_low == "thumbs.db"
                    || fname_low == ".ds_store"
                {
                    continue;
                }
                let Ok(rel_in_mods) = p.strip_prefix(mdir) else {
                    continue;
                };
                let rel_mods_str = rel_in_mods.to_string_lossy().replace('\\', "/");
                let rel_mods_low = rel_mods_str.to_ascii_lowercase();

                let display_rel = if let Ok(rel_live) = p.strip_prefix(&live_root) {
                    rel_live.to_string_lossy().replace('\\', "/")
                } else {
                    format!("mods/{}", rel_mods_str)
                };
                let display_rel_low = display_rel.to_ascii_lowercase();
                if deployed_rel_set.contains(&display_rel_low)
                    || routed_rel_map.contains_key(&display_rel_low)
                {
                    continue;
                }

                let shadow_size = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                foreign_files_seen.insert(display_rel_low);
                reclaimable_bytes = reclaimable_bytes.saturating_add(shadow_size);

                // Check if this file shadows an actual vanilla file at `<live_root>/<rel_in_mods>`!
                let vanilla_counterpart =
                    crate::utils::resolve_case_insensitive_path(&live_root, &rel_mods_str);
                if vanilla_counterpart.is_file()
                    && !crate::utils::paths_equal_platform(p, &vanilla_counterpart)
                {
                    let vanilla_size = fs::metadata(&vanilla_counterpart)
                        .map(|m| m.len())
                        .unwrap_or(0);
                    let shadow_mtime = file_mtime_secs(p);
                    let vanilla_mtime = file_mtime_secs(&vanilla_counterpart);

                    let identical = shadow_size == vanilla_size
                        && match (
                            crate::commands::game_info::compute_fast_file_head_tail_digest(p),
                            crate::commands::game_info::compute_fast_file_head_tail_digest(
                                &vanilla_counterpart,
                            ),
                        ) {
                            (Some(a), Some(b)) => a == b,
                            _ => false,
                        };

                    let status = if identical {
                        "redundant_identical_clone"
                    } else {
                        let size_delta = (vanilla_size as f64 - shadow_size as f64).abs();
                        let pct_diff = if vanilla_size > 0 {
                            size_delta / (vanilla_size as f64)
                        } else {
                            0.0
                        };
                        if (vanilla_mtime > 0
                            && shadow_mtime > 0
                            && vanilla_mtime > shadow_mtime.saturating_add(60))
                            || pct_diff > 0.01
                        {
                            "stale_patch_mismatch"
                        } else {
                            "modified_monolithic_shadow"
                        }
                    };

                    stale_shadow_archives.push(ShadowArchiveFinding {
                        rel_path: display_rel,
                        status: status.to_string(),
                        shadow_size_bytes: shadow_size,
                        vanilla_size_bytes: vanilla_size,
                        shadow_mtime_secs: shadow_mtime,
                        vanilla_mtime_secs: vanilla_mtime,
                    });
                    continue;
                }

                // Otherwise it does NOT exist in vanilla `live_root` -> check if it belongs to a custom add-on pack!
                for (route_sub_low, folder_anchor) in &mods_route_subdirs {
                    let pfx = format!("{}/", route_sub_low);
                    if let Some(after) = rel_mods_low.strip_prefix(&pfx) {
                        if let Some(pack_folder_low) = after.split('/').next() {
                            if !pack_folder_low.is_empty() {
                                // Verify `<live_root>/<route_sub>/<pack_folder>` is NOT an official vanilla DLC folder
                                let vanilla_dlc_dir = crate::utils::resolve_case_insensitive_path(
                                    &live_root,
                                    &format!("{}/{}", route_sub_low, pack_folder_low),
                                );
                                if !vanilla_dlc_dir.exists() {
                                    // Preserve original-case pack folder name
                                    let orig_after = &rel_mods_str[pfx.len()..];
                                    let orig_pack =
                                        orig_after.split('/').next().unwrap_or(pack_folder_low);
                                    let entry_bucket = custom_pack_buckets
                                        .entry(pack_folder_low.to_string())
                                        .or_insert_with(|| {
                                            (
                                                format!("{}::{}", orig_pack, folder_anchor),
                                                Vec::new(),
                                                0,
                                            )
                                        });
                                    entry_bucket.1.push(display_rel.clone());
                                    entry_bucket.2 = entry_bucket.2.saturating_add(shadow_size);
                                }
                            }
                        }
                    }
                }
            }

            for (pack_key, (orig_and_anchor, files, bytes)) in custom_pack_buckets {
                let (orig_pack, _anchor) = orig_and_anchor
                    .split_once("::")
                    .unwrap_or((&pack_key, "addons"));
                importable_mod_units.push(ImportableLegacyModUnit {
                    unit_id: format!("addon_pack::{}", pack_key),
                    display_name: sanitize_vault_unit_folder_name(orig_pack),
                    unit_kind: "routed_pack".to_string(),
                    file_count: files.len(),
                    total_bytes: bytes,
                    source_rel_paths: files,
                });
            }
        }
    }

    stale_shadow_archives.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "stale_patch_mismatch" => 0,
            "redundant_identical_clone" => 1,
            _ => 2,
        };
        rank(&a.status)
            .cmp(&rank(&b.status))
            .then_with(|| b.shadow_size_bytes.cmp(&a.shadow_size_bytes))
    });

    let parked_capsules = vault_path
        .map(list_parked_legacy_capsules)
        .unwrap_or_default();

    let foreign_file_count = foreign_files_seen.len();
    let is_clean_vanilla = untracked_root_hooks.is_empty()
        && duplicate_loader_conflicts.is_empty()
        && stale_shadow_archives.is_empty()
        && importable_mod_units.is_empty()
        && foreign_file_count == 0;

    Ok(LegacyInstallInspectionReport {
        is_clean_vanilla,
        live_root: live_root.to_string_lossy().to_string(),
        mods_dir: mods_dir_display,
        untracked_root_hooks,
        duplicate_loader_conflicts,
        stale_shadow_archives,
        importable_mod_units,
        parked_capsules,
        foreign_file_count,
        reclaimable_bytes,
    })
}

pub fn untangle_legacy_game_install_sync(
    mode: &str,
    keep_frameworks: bool,
    live_path: &str,
    mods_path: Option<&str>,
    vault_path: &str,
    docs_path: Option<&str>,
    game_schema: &Option<GameSchema>,
) -> Result<LegacyUntangleExecutionReport, String> {
    if vault_path.trim().is_empty() {
        return Err("Configure a Sanctuary Vault folder before untangling legacy game files.".into());
    }
    let live_root = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    if live_root.as_os_str().is_empty() || !live_root.is_dir() {
        return Err("Game installation directory could not be resolved.".into());
    }
    if !crate::utils::is_safe_workspace_target_dir(&live_root) {
        return Err("Refusing to untangle an unsafe system or top-level OS directory.".into());
    }

    let inspection = inspect_legacy_game_install_sync(
        live_path,
        mods_path,
        Some(vault_path),
        game_schema,
    )?;

    let eff_mods_dir =
        resolve_effective_mods_dir_for_untangle(&live_root, mods_path, game_schema);
    let classifier =
        SchemaForeignClassifier::build(&live_root, eff_mods_dir.as_deref(), game_schema);
    let (deployed_rel_set, routed_rel_map) =
        crate::commands::game_info::collect_deployed_engine_relative_map(
            &live_root,
            Some(vault_path),
        );

    let now_secs = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let capsule_id = format!("Legacy_Cleanse_{}", now_secs);
    let capsule_dir = crate::utils::get_vault_backups_lane(vault_path)
        .join("_Legacy_Untangled")
        .join(&capsule_id);
    fs::create_dir_all(&capsule_dir)
        .map_err(|e| format!("Failed creating untangle capsule directory: {}", e))?;

    let vault_mods_lane = crate::utils::get_vault_mods_lane(vault_path);
    fs::create_dir_all(&vault_mods_lane)
        .map_err(|e| format!("Failed creating Vault Mods directory: {}", e))?;

    let do_import = mode.trim().eq_ignore_ascii_case("import_and_park");
    let mut rescued_mod_units: Vec<String> = Vec::new();
    let mut rescued_file_count: usize = 0;
    let mut rescued_abs_paths: HashSet<String> = HashSet::new();
    let mut reclaimed_bytes: u64 = 0;

    // Step 1: Rescue standalone importable mod units into `{Vault}/Mods/<UnitFolder>/` when `mode == "import_and_park"`
    if do_import {
        for unit in &inspection.importable_mod_units {
            let mut unit_folder_name = sanitize_vault_unit_folder_name(&unit.display_name);
            let mut collision_idx = 2usize;
            while vault_mods_lane.join(&unit_folder_name).exists() {
                unit_folder_name = format!(
                    "{}_{}",
                    sanitize_vault_unit_folder_name(&unit.display_name),
                    collision_idx
                );
                collision_idx += 1;
            }
            let dest_unit_root = vault_mods_lane.join(&unit_folder_name);
            let mut moved_in_unit = 0usize;

            for src_rel in &unit.source_rel_paths {
                let src_abs = if let Some(ref mdir) = eff_mods_dir {
                    if !crate::utils::path_is_within_root(mdir, &live_root)
                        && src_rel.starts_with("mods/")
                    {
                        crate::utils::resolve_case_insensitive_path(mdir, &src_rel[5..])
                    } else {
                        crate::utils::resolve_case_insensitive_path(&live_root, src_rel)
                    }
                } else {
                    crate::utils::resolve_case_insensitive_path(&live_root, src_rel)
                };

                if !src_abs.is_file() || crate::utils::is_symlink_or_reparse_point(&src_abs) {
                    continue;
                }

                // Preserve route-anchor folder hierarchy so Sanctuary's `install_routes` symlinks it right back into place!
                let dest_inside_unit = match unit.unit_kind.as_str() {
                    "routed_pack" => {
                        // Strip leading `<mods_rel>/update/x64/` up to the route's `folder_match` segment (e.g. `dlcpacks/<pack>/dlc.rpf`)
                        let norm = src_rel.replace('\\', "/");
                        let segs: Vec<&str> = norm.split('/').filter(|s| !s.is_empty()).collect();
                        let anchor_pos = segs.iter().position(|seg| {
                            game_schema
                                .as_ref()
                                .and_then(|s| s.install_routes.as_ref())
                                .map_or(false, |routes| {
                                    routes.iter().any(|r| {
                                        r.folder_match
                                            .as_deref()
                                            .map_or(false, |fm| fm.trim().eq_ignore_ascii_case(seg))
                                    })
                                })
                        });
                        if let Some(idx) = anchor_pos {
                            dest_unit_root.join(segs[idx..].join("/"))
                        } else {
                            dest_unit_root.join(
                                src_abs
                                    .file_name()
                                    .unwrap_or_default(),
                            )
                        }
                    }
                    "routed_script" => {
                        // Keep `<route_subdir>/<subpath>` (e.g. `scripts/MyMod.dll`) so `folder_match: "scripts"` matches!
                        dest_unit_root.join(src_rel.replace('/', std::path::MAIN_SEPARATOR_STR))
                    }
                    _ => dest_unit_root.join(src_abs.file_name().unwrap_or_default()),
                };

                if let Ok(bytes) = move_file_cross_volume_safe(&src_abs, &dest_inside_unit) {
                    reclaimed_bytes = reclaimed_bytes.saturating_add(bytes);
                    rescued_file_count += 1;
                    moved_in_unit += 1;
                    rescued_abs_paths.insert(crate::utils::normalize_path_key(&src_abs));
                }
            }

            if moved_in_unit > 0 {
                rescued_mod_units.push(unit_folder_name);
            }
        }
    }

    // Step 2: Park all remaining foreign root hooks, sidecars, and dedicated `mods_dir` shadow files into `capsule_dir`
    let mut parked_files: Vec<UntangledParkedFileEntry> = Vec::new();
    let framework_keep_rels: HashSet<String> = if keep_frameworks {
        inspection
            .untracked_root_hooks
            .iter()
            .filter(|h| h.is_framework)
            .flat_map(|h| {
                let mut v = vec![h.rel_path.to_ascii_lowercase()];
                for sc in &h.companion_sidecars {
                    v.push(sc.to_ascii_lowercase());
                }
                v
            })
            .collect()
    } else {
        HashSet::new()
    };

    // 2a. Walk `live_root` up to depth 10 and park any remaining foreign non-vanilla files
    let mut it = walkdir::WalkDir::new(&live_root)
        .max_depth(10)
        .follow_links(false)
        .into_iter();
    while let Some(Ok(entry)) = it.next() {
        let p = entry.path();
        if p == live_root {
            continue;
        }
        if crate::utils::is_symlink_or_reparse_point(p) {
            if entry.file_type().is_dir() {
                it.skip_current_dir();
            }
            continue;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        if rescued_abs_paths.contains(&crate::utils::normalize_path_key(p)) {
            continue;
        }
        let Ok(rel) = p.strip_prefix(&live_root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let rel_low = rel_str.to_ascii_lowercase();
        if rel_low.starts_with(".sanctuary_")
            || rel_low.ends_with(".sanctuary_vanilla_bak")
            || deployed_rel_set.contains(&rel_low)
            || routed_rel_map.contains_key(&rel_low)
            || framework_keep_rels.contains(&rel_low)
        {
            continue;
        }

        let is_listed_hook_or_sidecar = inspection.untracked_root_hooks.iter().any(|h| {
            h.rel_path.eq_ignore_ascii_case(&rel_str)
                || h.companion_sidecars
                    .iter()
                    .any(|sc| sc.eq_ignore_ascii_case(&rel_str))
        });

        if is_listed_hook_or_sidecar
            || is_foreign_non_vanilla_engine_path(
                &rel_low,
                p,
                &live_root,
                eff_mods_dir.as_deref(),
                game_schema,
            )
        {
            let cap_rel = format!("live_root/{}", rel_str);
            let cap_dest = capsule_dir.join(cap_rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            let bytes = move_file_cross_volume_safe(p, &cap_dest)?;
            reclaimed_bytes = reclaimed_bytes.saturating_add(bytes);
            parked_files.push(UntangledParkedFileEntry {
                original_root: "live_root".to_string(),
                original_rel_path: rel_str,
                capsule_rel_path: cap_rel,
                size_bytes: bytes,
            });
        }
    }

    // 2b. If `eff_mods_dir` sits outside `live_root` and is non-vanilla, park remaining non-symlink files when requested
    if let Some(ref mdir) = eff_mods_dir {
        if mdir.is_dir()
            && !crate::utils::path_is_within_root(mdir, &live_root)
            && !crate::utils::is_symlink_or_reparse_point(mdir)
            && crate::utils::is_safe_workspace_target_dir(mdir)
        {
            for entry in walkdir::WalkDir::new(mdir)
                .max_depth(10)
                .follow_links(false)
                .into_iter()
                .flatten()
            {
                let p = entry.path();
                if p == mdir || crate::utils::is_symlink_or_reparse_point(p) || !p.is_file() {
                    continue;
                }
                if rescued_abs_paths.contains(&crate::utils::normalize_path_key(p)) {
                    continue;
                }
                let fname_low = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if fname_low.starts_with(".sanctuary") {
                    continue;
                }
                let Ok(rel) = p.strip_prefix(mdir) else {
                    continue;
                };
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let cap_rel = format!("mods_dir/{}", rel_str);
                let cap_dest =
                    capsule_dir.join(cap_rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                let bytes = move_file_cross_volume_safe(p, &cap_dest)?;
                reclaimed_bytes = reclaimed_bytes.saturating_add(bytes);
                parked_files.push(UntangledParkedFileEntry {
                    original_root: "mods_dir".to_string(),
                    original_rel_path: rel_str,
                    capsule_rel_path: cap_rel,
                    size_bytes: bytes,
                });
            }
        }
    }

    // Prune empty leftover mod subdirectories inside `live_root` (`mods/`, `scripts/`, `lml/`, etc.)
    if let Some(ref mods_rel) = classifier.dedicated_mods_rel_low {
        let msub = crate::utils::resolve_case_insensitive_path(&live_root, mods_rel);
        if msub.is_dir() {
            prune_empty_descendant_dirs(&msub, &live_root);
        }
    }
    for (sub_low, _, _) in &classifier.routed_dedicated_subdirs {
        let rsub = crate::utils::resolve_case_insensitive_path(&live_root, sub_low);
        if rsub.is_dir() {
            prune_empty_descendant_dirs(&rsub, &live_root);
        }
    }
    for fw_sub in &classifier.framework_dedicated_subdirs_low {
        let fsub = crate::utils::resolve_case_insensitive_path(&live_root, fw_sub);
        if fsub.is_dir() {
            prune_empty_descendant_dirs(&fsub, &live_root);
        }
    }

    // Write `untangle_manifest.json` so 1-click Restore can undo parked files anytime
    let manifest = UntangleCapsuleManifest {
        capsule_id: capsule_id.clone(),
        created_at_secs: now_secs,
        mode: mode.to_string(),
        live_root: live_root.to_string_lossy().to_string(),
        mods_dir: eff_mods_dir
            .as_ref()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        rescued_mods: rescued_mod_units.clone(),
        parked_files: parked_files.clone(),
        total_bytes: reclaimed_bytes,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| format!("Failed serializing untangle manifest: {}", e))?;
    crate::utils::atomic_write_bytes(&capsule_dir.join("untangle_manifest.json"), &manifest_bytes)
        .map_err(|e| format!("Failed saving untangle manifest: {}", e))?;

    // Recapture Clean Vanilla Baseline now that foreign clutter & stale shadow archives are out of `live_root`!
    let baseline_captured = crate::commands::game_info::capture_or_verify_vanilla_baseline_sync(
        live_path,
        vault_path,
        docs_path,
        game_schema,
        true,
    )
    .is_ok();

    let post_check = inspect_legacy_game_install_sync(
        live_path,
        mods_path,
        Some(vault_path),
        game_schema,
    )?;

    Ok(LegacyUntangleExecutionReport {
        capsule_id,
        capsule_dir: capsule_dir.to_string_lossy().to_string(),
        rescued_mod_units,
        rescued_file_count,
        parked_file_count: parked_files.len(),
        reclaimed_bytes,
        baseline_captured,
        is_now_clean_vanilla: post_check.is_clean_vanilla,
    })
}

pub fn restore_untangled_legacy_capsule_sync(
    capsule_id: &str,
    live_path: &str,
    mods_path: Option<&str>,
    vault_path: &str,
    game_schema: &Option<GameSchema>,
) -> Result<usize, String> {
    if vault_path.trim().is_empty() {
        return Err("Missing Sanctuary Vault path.".into());
    }
    let clean_id = capsule_id.trim();
    if clean_id.is_empty()
        || clean_id.contains("..")
        || clean_id.contains('/')
        || clean_id.contains('\\')
    {
        return Err("Invalid legacy capsule identifier.".into());
    }
    let capsule_dir = crate::utils::get_vault_backups_lane(vault_path)
        .join("_Legacy_Untangled")
        .join(clean_id);
    let manifest_path = capsule_dir.join("untangle_manifest.json");
    if !manifest_path.is_file() {
        return Err("Legacy untangle capsule manifest not found.".into());
    }
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed reading untangle manifest: {}", e))?;
    let manifest: UntangleCapsuleManifest = serde_json::from_str(&raw)
        .map_err(|e| format!("Corrupt untangle manifest: {}", e))?;

    let live_root = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    if live_root.as_os_str().is_empty()
        || !live_root.is_dir()
        || !crate::utils::is_safe_workspace_target_dir(&live_root)
    {
        return Err("Target game directory is missing or unsafe.".into());
    }
    let eff_mods_dir =
        resolve_effective_mods_dir_for_untangle(&live_root, mods_path, game_schema)
            .unwrap_or_else(|| PathBuf::from(&manifest.mods_dir));

    let mut restored_count = 0usize;
    for item in &manifest.parked_files {
        if item.original_rel_path.contains("..") || item.capsule_rel_path.contains("..") {
            continue;
        }
        let src = capsule_dir.join(
            item.capsule_rel_path
                .replace('/', std::path::MAIN_SEPARATOR_STR),
        );
        if !src.is_file() {
            continue;
        }
        let base_root = if item.original_root == "mods_dir" && !eff_mods_dir.as_os_str().is_empty()
        {
            &eff_mods_dir
        } else {
            &live_root
        };
        let dst = base_root.join(
            item.original_rel_path
                .replace('/', std::path::MAIN_SEPARATOR_STR),
        );
        let allowed = [base_root.clone()];
        if crate::utils::ensure_strict_descendant_of_roots(&dst, &allowed).is_err() {
            continue;
        }
        if move_file_cross_volume_safe(&src, &dst).is_ok() {
            restored_count += 1;
        }
    }

    let _ = fs::remove_dir_all(&capsule_dir);
    Ok(restored_count)
}

#[tauri::command]
pub async fn inspect_legacy_game_install(
    live_path: Option<String>,
    mods_path: Option<String>,
    vault_path: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<LegacyInstallInspectionReport, String> {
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
            .or_else(|| {
                let s = saved.mods_path.trim().to_string();
                (!s.is_empty()).then_some(s)
            });
        let vp = vault_path
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                let s = saved.vault_path.trim().to_string();
                (!s.is_empty()).then_some(s)
            });
        inspect_legacy_game_install_sync(&lp, mp.as_deref(), vp.as_deref(), &game_schema)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn untangle_legacy_game_install(
    mode: String,
    keep_frameworks: Option<bool>,
    live_path: Option<String>,
    mods_path: Option<String>,
    vault_path: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<LegacyUntangleExecutionReport, String> {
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
            .or_else(|| {
                let s = saved.mods_path.trim().to_string();
                (!s.is_empty()).then_some(s)
            });
        let vp = vault_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.vault_path.clone());
        untangle_legacy_game_install_sync(
            &mode,
            keep_frameworks.unwrap_or(false),
            &lp,
            mp.as_deref(),
            &vp,
            saved.docs_path.as_deref(),
            &game_schema,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_untangled_legacy_capsule(
    capsule_id: String,
    live_path: Option<String>,
    mods_path: Option<String>,
    vault_path: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<usize, String> {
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
            .or_else(|| {
                let s = saved.mods_path.trim().to_string();
                (!s.is_empty()).then_some(s)
            });
        let vp = vault_path
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| saved.vault_path.clone());
        restore_untangled_legacy_capsule_sync(
            &capsule_id,
            &lp,
            mp.as_deref(),
            &vp,
            &game_schema,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_synthetic_container_schema() -> Option<GameSchema> {
        let schema: GameSchema = serde_json::from_value(serde_json::json!({
            "id": "synthetic_packed_engine",
            "game_id": "synthetic_packed_engine",
            "display_name": "Synthetic Packed Engine",
            "install_folder_names": ["SyntheticGame"],
            "executable_names": ["LauncherStub.exe", "EngineMain.exe"],
            "paths": {
                "executable_subdir": "",
                "default_mod_dir_windows": "C:/Games/SyntheticGame/mods"
            },
            "extensions": {
                "supported": [".modarc", ".asi", ".dll", ".ini", ".tex"]
            },
            "dlc_subdirs": ["update/x64/addonpacks"],
            "time_capsule": {
                "engine_state_targets": [
                    { "name": "Core Update", "path": "update/core_patch.modarc" }
                ]
            },
            "required_frameworks": [
                {
                    "id": "native_loader",
                    "label": "Native Hook Loader",
                    "required_when_extensions": [".asi"],
                    "detect_any_paths": ["dinput8.dll", "ScriptBridge.dll"]
                },
                {
                    "id": "loose_vfs",
                    "label": "Loose VFS",
                    "required_when_extensions": [".tex"],
                    "detect_any_paths": ["vfs.asi", "lml/vfs_core.dll"]
                }
            ],
            "install_routes": [
                {
                    "id": "root_loaders",
                    "extensions": [".dll"],
                    "file_names": ["dinput8.dll", "ScriptBridge.dll"],
                    "target_root": "live_path",
                    "target_subdir": ""
                },
                {
                    "id": "root_plugins",
                    "extensions": [".asi"],
                    "target_root": "live_path",
                    "target_subdir": ""
                },
                {
                    "id": "managed_scripts",
                    "extensions": [".dll", ".ini"],
                    "folder_match": "scripts",
                    "target_root": "live_path",
                    "target_subdir": "scripts"
                },
                {
                    "id": "custom_addon_packs",
                    "extensions": [".modarc"],
                    "folder_match": "addonpacks",
                    "target_root": "mods_path",
                    "target_subdir": "update/x64/addonpacks"
                }
            ]
        }))
        .unwrap();
        Some(schema)
    }

    #[test]
    fn dirty_legacy_install_never_contaminates_vanilla_baseline_and_untangles_cleanly() {
        let temp_base = std::env::temp_dir().join(format!(
            "sanctuary_untangler_test_{}",
            uuid::Uuid::new_v4()
        ));
        let live_root = temp_base.join("SyntheticGame");
        let mods_dir = live_root.join("mods");
        let vault_root = temp_base.join("Vault");
        fs::create_dir_all(&live_root).unwrap();
        fs::create_dir_all(&vault_root).unwrap();

        let schema = build_synthetic_container_schema();

        // 1. Seed genuine vanilla game files (including vanilla engine DLLs that MUST NOT be touched!)
        fs::write(live_root.join("EngineMain.exe"), b"VANILLA_EXE_V2").unwrap();
        fs::write(live_root.join("bink2w64.dll"), b"VANILLA_VIDEO_CODEC").unwrap();
        fs::write(live_root.join("steam_api64.dll"), b"VANILLA_STEAM_API").unwrap();
        fs::create_dir_all(live_root.join("update/x64/addonpacks/official_dlc_01")).unwrap();
        let vanilla_patch = vec![0xABu8; 40_000];
        fs::write(live_root.join("update/core_patch.modarc"), &vanilla_patch).unwrap();
        fs::write(
            live_root.join("update/x64/addonpacks/official_dlc_01/dlc.modarc"),
            b"OFFICIAL_DLC",
        )
        .unwrap();

        // 2. Seed dirty legacy clutter: duplicate proxy loaders, duplicate heap adjusters, standalone plugin + sidecar,
        //    standalone script, stale mismatched shadow archive, AND a rescuable custom add-on vehicle pack!
        fs::write(live_root.join("dinput8.dll"), b"OLD_LOADER_2015").unwrap();
        fs::write(live_root.join("XInput1_4.dll"), b"NEW_LOADER_2025").unwrap();
        fs::write(live_root.join("d3d12.dll"), b"RESHADE_WRAPPER").unwrap();
        fs::write(live_root.join("HeapAdjuster.asi"), b"HEAP_A").unwrap();
        fs::write(live_root.join("HeapAdjuster.ini"), b"HEAP=1024").unwrap();
        fs::write(live_root.join("Engine.HeapAdjuster.asi"), b"HEAP_B").unwrap();
        fs::write(live_root.join("WeatherOverhaul.asi"), b"WEATHER_PLUGIN").unwrap();
        fs::write(live_root.join("WeatherOverhaul.ini"), b"RAIN=true").unwrap();

        fs::create_dir_all(live_root.join("scripts")).unwrap();
        fs::write(live_root.join("scripts/PatrolCallouts.dll"), b"CALLOUT_DLL").unwrap();
        fs::write(live_root.join("scripts/PatrolCallouts.ini"), b"CALLOUT_INI").unwrap();

        // Stale mismatched shadow archive (`20 KB` vs vanilla `40 KB` -> >1% size mismatch -> `stale_patch_mismatch`)
        fs::create_dir_all(mods_dir.join("update/x64/addonpacks/custom_cruiser")).unwrap();
        fs::write(
            mods_dir.join("update/core_patch.modarc"),
            vec![0xCDu8; 20_000],
        )
        .unwrap();
        // Rescuable custom add-on pack (not present in vanilla `update/x64/addonpacks`)
        fs::write(
            mods_dir.join("update/x64/addonpacks/custom_cruiser/dlc.modarc"),
            b"CUSTOM_CRUISER_PACK",
        )
        .unwrap();

        // 3. First-mount Vanilla Baseline capture on this ALREADY-DIRTY folder MUST NOT record any foreign hooks or `mods/*`!
        let _ = crate::commands::game_info::capture_or_verify_vanilla_baseline_sync(
            live_root.to_str().unwrap(),
            vault_root.to_str().unwrap(),
            None,
            &schema,
            true,
        )
        .unwrap();
        let baseline_set =
            crate::commands::game_info::load_vanilla_baseline_rel_set(vault_root.to_str().unwrap())
                .unwrap();
        assert!(baseline_set.contains("enginemain.exe"));
        assert!(baseline_set.contains("bink2w64.dll"));
        assert!(baseline_set.contains("steam_api64.dll"));
        assert!(baseline_set.contains("update/core_patch.modarc"));
        assert!(!baseline_set.contains("dinput8.dll"));
        assert!(!baseline_set.contains("xinput1_4.dll"));
        assert!(!baseline_set.contains("weatheroverhaul.asi"));
        assert!(!baseline_set.iter().any(|p| p.starts_with("mods/")));
        assert!(!baseline_set.iter().any(|p| p.starts_with("scripts/")));

        // 4. Inspect legacy install -> catches duplicate proxy loaders, duplicate heap adjusters, stale shadow archive, and custom add-on pack
        let report = inspect_legacy_game_install_sync(
            live_root.to_str().unwrap(),
            Some(mods_dir.to_str().unwrap()),
            Some(vault_root.to_str().unwrap()),
            &schema,
        )
        .unwrap();
        assert!(!report.is_clean_vanilla);
        assert!(report
            .duplicate_loader_conflicts
            .iter()
            .any(|c| c.id == "duplicate_proxy_loaders"));
        assert!(report
            .duplicate_loader_conflicts
            .iter()
            .any(|c| c.id == "duplicate_heap_adjusters"));
        assert_eq!(report.stale_shadow_archives.len(), 1);
        assert_eq!(
            report.stale_shadow_archives[0].status,
            "stale_patch_mismatch"
        );
        assert!(report
            .importable_mod_units
            .iter()
            .any(|u| u.display_name == "custom_cruiser" && u.unit_kind == "routed_pack"));
        assert!(report
            .importable_mod_units
            .iter()
            .any(|u| u.display_name == "PatrolCallouts" && u.unit_kind == "routed_script"));

        // 5. Run 1-click Untangle (`import_and_park`) -> rescues mods into `Vault/Mods/`, parks stale shadow archive & duplicate loaders!
        let exec = untangle_legacy_game_install_sync(
            "import_and_park",
            false,
            live_root.to_str().unwrap(),
            Some(mods_dir.to_str().unwrap()),
            vault_root.to_str().unwrap(),
            None,
            &schema,
        )
        .unwrap();
        assert!(exec.is_now_clean_vanilla);
        assert!(exec.rescued_mod_units.contains(&"custom_cruiser".to_string()));
        assert!(exec.rescued_mod_units.contains(&"PatrolCallouts".to_string()));

        // Verify rescued Vault folder structure matches `install_routes` (`addonpacks/custom_cruiser/dlc.modarc` & `scripts/PatrolCallouts.dll`)
        let vault_mods = crate::utils::get_vault_mods_lane(vault_root.to_str().unwrap());
        assert!(vault_mods
            .join("custom_cruiser/addonpacks/custom_cruiser/dlc.modarc")
            .is_file());
        assert!(vault_mods
            .join("PatrolCallouts/scripts/PatrolCallouts.dll")
            .is_file());
        assert!(vault_mods
            .join("WeatherOverhaul/WeatherOverhaul.asi")
            .is_file());
        assert!(vault_mods
            .join("WeatherOverhaul/WeatherOverhaul.ini")
            .is_file());

        // Verify vanilla engine DLLs & archives are 100% untouched while dirty clutter is gone!
        assert!(live_root.join("EngineMain.exe").is_file());
        assert!(live_root.join("bink2w64.dll").is_file());
        assert!(live_root.join("steam_api64.dll").is_file());
        assert!(live_root.join("update/core_patch.modarc").is_file());
        assert!(!live_root.join("dinput8.dll").exists());
        assert!(!live_root.join("XInput1_4.dll").exists());
        assert!(!mods_dir.join("update/core_patch.modarc").exists());

        // 6. Test 1-click Undo Restore of parked capsule (`dinput8.dll`, `XInput1_4.dll`, stale shadow archive return cleanly)
        let restored = restore_untangled_legacy_capsule_sync(
            &exec.capsule_id,
            live_root.to_str().unwrap(),
            Some(mods_dir.to_str().unwrap()),
            vault_root.to_str().unwrap(),
            &schema,
        )
        .unwrap();
        assert!(restored >= 4);
        assert!(live_root.join("dinput8.dll").is_file());
        assert!(mods_dir.join("update/core_patch.modarc").is_file());

        let _ = fs::remove_dir_all(&temp_base);
    }
}
