use crate::commands::state_ops::*;
use crate::state::*;
use crate::utils::*;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const MAX_VERSION_DESCRIPTOR_BYTES: u64 = 2 * 1024 * 1024;

#[tauri::command]
pub async fn rip_game_version(
    live_path: String,
    docs_path: Option<String>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    let effective_docs = docs_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            get_saved_coordinates()
                .docs_path
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    tauri::async_runtime::spawn_blocking(move || {
        rip_game_version_with_schema_and_docs(
            &live_path,
            effective_docs.as_deref(),
            &effective_schema,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn is_safe_relative_version_path(rel: &str) -> bool {
    let trimmed = rel.trim();
    if trimmed.is_empty() {
        return false;
    }
    let normalized = trimmed.replace('\\', "/");
    let p = Path::new(&normalized);
    if p.is_absolute() {
        return false;
    }
    p.components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

fn read_version_bytes_bounded(path: &Path) -> Option<Vec<u8>> {
    let file = fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    file.take(MAX_VERSION_DESCRIPTOR_BYTES)
        .read_to_end(&mut buf)
        .ok()?;
    Some(buf)
}

fn decode_version_texts(bytes: &[u8]) -> (String, String) {
    let lossy = String::from_utf8_lossy(bytes).into_owned();
    let printable: String = bytes
        .iter()
        .map(|&b| {
            if b >= 0x20 && b < 0x7f || b == b'\r' || b == b'\n' || b == b'\t' {
                b as char
            } else {
                ' '
            }
        })
        .collect();
    (lossy, printable)
}

fn extract_json_key_version(json_val: &serde_json::Value, key_path: &str) -> Option<String> {
    let mut current = json_val;
    for segment in key_path.split('.').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        match current {
            serde_json::Value::Object(map) => {
                current = map.get(segment)?;
            }
            serde_json::Value::Array(arr) => {
                let idx = segment.parse::<usize>().ok()?;
                current = arr.get(idx)?;
            }
            _ => return None,
        }
    }

    let raw = match current {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        _ => return None,
    };
    crate::game_logic::clean_semver_like_version(&raw)
}

fn extract_xml_or_plist_tag_version(content: &str, tag_name: &str) -> Option<String> {
    let tag = tag_name.trim();
    if tag.is_empty() {
        return None;
    }
    let escaped = regex::escape(tag);

    // 1. Plist style: <key>CFBundleShortVersionString</key> <string>1.2.3</string>
    if let Ok(re_plist) = regex::RegexBuilder::new(&format!(
        r"(?is)<key>\s*{escaped}\s*</key>\s*<string>\s*([^<]+?)\s*</string>"
    ))
    .size_limit(1 << 16)
    .build()
    {
        if let Some(cap) = re_plist.captures(content).and_then(|c| c.get(1)) {
            if let Some(ver) = crate::game_logic::clean_semver_like_version(cap.as_str()) {
                return Some(ver);
            }
        }
    }

    // 2. Standard XML element: <GameVersion>1.2.3</GameVersion>
    if let Ok(re_elem) = regex::RegexBuilder::new(&format!(
        r"(?is)<(?:[A-Za-z0-9_]+:)?{escaped}\b[^>]*>\s*([^<]+?)\s*</(?:[A-Za-z0-9_]+:)?{escaped}\s*>"
    ))
    .size_limit(1 << 16)
    .build()
    {
        if let Some(cap) = re_elem.captures(content).and_then(|c| c.get(1)) {
            if let Some(ver) = crate::game_logic::clean_semver_like_version(cap.as_str()) {
                return Some(ver);
            }
        }
    }

    // 3. XML attribute: version="1.2.3"
    if let Ok(re_attr) = regex::RegexBuilder::new(&format!(
        r#"(?i)\b{escaped}\s*=\s*["']([^"']+)["']"#
    ))
    .size_limit(1 << 16)
    .build()
    {
        if let Some(cap) = re_attr.captures(content).and_then(|c| c.get(1)) {
            if let Some(ver) = crate::game_logic::clean_semver_like_version(cap.as_str()) {
                return Some(ver);
            }
        }
    }

    None
}

fn extract_regex_version(content: &str, pattern: &str) -> Option<String> {
    let trimmed = pattern.trim();
    if trimmed.is_empty() || trimmed.len() > 256 {
        return None;
    }
    let re = regex::RegexBuilder::new(trimmed)
        .size_limit(1 << 18)
        .build()
        .ok()?;
    let caps = re.captures(content)?;
    let raw = caps
        .get(1)
        .or_else(|| caps.get(0))
        .map(|m| m.as_str())?;
    crate::game_logic::clean_semver_like_version(raw)
}

fn extract_ini_prefix_version(content: &str, prefix: &str) -> Option<String> {
    let prefix_trimmed = prefix.trim();
    if prefix_trimmed.is_empty() {
        return None;
    }
    let prefix_lower = prefix_trimmed.to_lowercase();
    for line in content.lines() {
        let trimmed_line = line.trim();
        let line_lower = trimmed_line.to_lowercase();
        if line_lower.starts_with(&prefix_lower) {
            let after_prefix = &trimmed_line[prefix_trimmed.len()..];
            let remainder = after_prefix
                .trim_start()
                .strip_prefix('=')
                .or_else(|| after_prefix.trim_start().strip_prefix(':'))
                .unwrap_or(after_prefix);
            if let Some(cleaned) = crate::game_logic::clean_semver_like_version(remainder) {
                return Some(cleaned);
            }
        }
    }
    None
}

fn extract_plain_text_version(content: &str) -> Option<String> {
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with(';') || trimmed.starts_with("//") {
            continue;
        }
        if let Some(cleaned) = crate::game_logic::clean_semver_like_version(trimmed) {
            return Some(cleaned);
        }
    }
    for token in content.split_whitespace() {
        if token.chars().any(|c| c == '.') {
            if let Some(cleaned) = crate::game_logic::clean_semver_like_version(token) {
                return Some(cleaned);
            }
        }
    }
    None
}

fn extract_version_from_text_blob(
    content: &str,
    printable_fallback: &str,
    version_ext: &crate::schema::VersionExtraction,
) -> Option<String> {
    if let Some(json_key) = version_ext
        .json_key
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(content) {
            if let Some(ver) = extract_json_key_version(&parsed, json_key) {
                return Some(ver);
            }
        }
    }

    if let Some(xml_tag) = version_ext
        .xml_tag
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        if let Some(ver) = extract_xml_or_plist_tag_version(content, xml_tag)
            .or_else(|| extract_xml_or_plist_tag_version(printable_fallback, xml_tag))
        {
            return Some(ver);
        }
    }

    if let Some(pat) = version_ext
        .regex_pattern
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        if let Some(ver) = extract_regex_version(content, pat)
            .or_else(|| extract_regex_version(printable_fallback, pat))
        {
            return Some(ver);
        }
    }

    let prefix = version_ext.line_prefix.trim();
    if !prefix.is_empty() {
        if let Some(ver) = extract_ini_prefix_version(content, prefix)
            .or_else(|| extract_ini_prefix_version(printable_fallback, prefix))
        {
            return Some(ver);
        }
    }

    let method_lower = version_ext
        .method
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .unwrap_or_default();
    let no_specific_selector = version_ext
        .json_key
        .as_deref()
        .map_or(true, |s| s.trim().is_empty())
        && version_ext
            .xml_tag
            .as_deref()
            .map_or(true, |s| s.trim().is_empty())
        && version_ext
            .regex_pattern
            .as_deref()
            .map_or(true, |s| s.trim().is_empty())
        && prefix.is_empty();

    if matches!(method_lower.as_str(), "plain_text" | "raw_file" | "text")
        || (no_specific_selector && !version_ext.relative_path.trim().is_empty())
    {
        return extract_plain_text_version(printable_fallback)
            .or_else(|| extract_plain_text_version(content));
    }

    None
}

fn try_extract_version_from_schema_descriptor(
    live_path: &str,
    root_path: &Path,
    docs_path: Option<&str>,
    version_ext: &crate::schema::VersionExtraction,
) -> Option<String> {
    let mut rel_paths: Vec<String> = Vec::new();
    if is_safe_relative_version_path(&version_ext.relative_path) {
        rel_paths.push(version_ext.relative_path.trim().replace('\\', "/"));
    }
    if let Some(fallbacks) = &version_ext.fallback_paths {
        for fb in fallbacks {
            if is_safe_relative_version_path(fb) {
                let norm = fb.trim().replace('\\', "/");
                if !rel_paths.contains(&norm) {
                    rel_paths.push(norm);
                }
            }
        }
    }
    if rel_paths.is_empty() {
        return None;
    }

    let mut base_roots: Vec<PathBuf> = Vec::new();
    if !root_path.as_os_str().is_empty() {
        base_roots.push(root_path.to_path_buf());
    }
    let live_buf = PathBuf::from(live_path.trim());
    if !live_buf.as_os_str().is_empty() && !base_roots.contains(&live_buf) {
        base_roots.push(live_buf);
    }
    if let Some(docs) = docs_path.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let docs_buf = PathBuf::from(docs);
        if !base_roots.contains(&docs_buf) {
            base_roots.push(docs_buf);
        }
    }

    let method_is_pe = version_ext
        .method
        .as_deref()
        .map_or(false, |m| m.eq_ignore_ascii_case("pe_header"));

    for rel in rel_paths {
        for root in &base_roots {
            let candidate = crate::utils::resolve_case_insensitive_path(root, &rel);
            if !candidate.exists() {
                continue;
            }

            let ext_lower = candidate
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();

            if method_is_pe || matches!(ext_lower.as_str(), "exe" | "dll" | "app") {
                if let Some((ver, is_stub)) =
                    crate::game_logic::extract_pe_file_version_detailed(&candidate)
                {
                    if !is_stub {
                        return Some(ver);
                    }
                }
            }

            if candidate.is_file() {
                if let Some(bytes) = read_version_bytes_bounded(&candidate) {
                    if let Some(ver) = try_structured_build_version_bytes(&bytes) {
                        return Some(ver);
                    }
                    let (lossy, printable) = decode_version_texts(&bytes);
                    if let Some(ver) =
                        extract_version_from_text_blob(&lossy, &printable, version_ext)
                    {
                        return Some(ver);
                    }
                }
            }
        }
    }

    None
}

fn try_structured_build_version_bytes(bytes: &[u8]) -> Option<String> {
    let val = serde_json::from_slice::<serde_json::Value>(bytes).ok()?;
    let major = val.get("MajorVersion").and_then(|v| v.as_u64())?;
    let minor = val.get("MinorVersion").and_then(|v| v.as_u64()).unwrap_or(0);
    let patch = val.get("PatchVersion").and_then(|v| v.as_u64()).unwrap_or(0);
    let changelist = val.get("Changelist").and_then(|v| v.as_u64()).unwrap_or(0);
    if major == 0 && minor == 0 && patch == 0 {
        return None;
    }
    if changelist > 0 {
        Some(format!("{}.{}.{}.{}", major, minor, patch, changelist))
    } else {
        Some(format!("{}.{}.{}", major, minor, patch))
    }
}

fn try_generic_engine_manifests_and_steam(
    root_path: &Path,
    docs_path: Option<&str>,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Option<String> {
    // 3a. Structured build-version manifests declared in schema `version_extraction.fallback_paths`
    if let Some(fallbacks) = game_schema
        .as_ref()
        .and_then(|s| s.version_extraction.as_ref())
        .and_then(|v| v.fallback_paths.as_ref())
    {
        for rel in fallbacks {
            if !is_safe_relative_version_path(rel) {
                continue;
            }
            let cand = crate::utils::resolve_case_insensitive_path(
                root_path,
                &rel.trim().replace('\\', "/"),
            );
            if cand.is_file() {
                if let Some(bytes) = read_version_bytes_bounded(&cand) {
                    if let Some(ver) = try_structured_build_version_bytes(&bytes) {
                        return Some(ver);
                    }
                }
            }
        }
    }

    // 3b. Neutral engine-agnostic JSON/text version files in engine root or user data root
    let mut scan_roots = vec![root_path.to_path_buf()];
    if let Some(docs) = docs_path.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let dp = PathBuf::from(docs);
        if !scan_roots.contains(&dp) {
            scan_roots.push(dp);
        }
    }

    let generic_json_files = ["version.json", "build_info.json"];
    let generic_json_keys = ["version", "game_version", "build_version", "versionName"];
    for base in &scan_roots {
        for fname in generic_json_files {
            let cand = base.join(fname);
            if cand.is_file() {
                if let Some(bytes) = read_version_bytes_bounded(&cand) {
                    if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                        for key in generic_json_keys {
                            if let Some(ver) = extract_json_key_version(&val, key) {
                                return Some(ver);
                            }
                        }
                    }
                }
            }
        }
    }

    let generic_text_files = ["version.txt", "GameVersion.txt", "build_version.txt"];
    for base in &scan_roots {
        for fname in generic_text_files {
            let cand = base.join(fname);
            if cand.is_file() {
                if let Some(bytes) = read_version_bytes_bounded(&cand) {
                    let (lossy, printable) = decode_version_texts(&bytes);
                    if let Some(ver) = extract_plain_text_version(&printable)
                        .or_else(|| extract_plain_text_version(&lossy))
                    {
                        return Some(ver);
                    }
                }
            }
        }
    }

    // 3c. DRM-Resilient Xbox / Microsoft Store / Game Pass XML Manifests (MicrosoftGame.config & AppxManifest.xml)
    if let Some((xbox_ver, _)) = try_extract_xbox_manifest_version(root_path) {
        return Some(xbox_ver);
    }

    // 3d. GOG Offline Manifests (goggame-*.info)
    if let Some((gog_ver, _)) = try_extract_gog_manifest_version(root_path) {
        return Some(gog_ver);
    }

    // 3e. Epic Games Launcher (.egstore / ProgramData Manifests/*.item) & Heroic (installed.json)
    if let Some((epic_ver, _, _)) = find_matching_epic_manifest(root_path, game_schema, None) {
        if !epic_ver.is_empty() {
            return Some(epic_ver);
        }
    }
    if let Some(heroic_ver) = find_matching_heroic_version(root_path, game_schema) {
        return Some(heroic_ver);
    }

    // 3f. Steamworks appmanifest_<appid>.acf buildid fallback (by schema steam_app_id OR matching installdir in ancestor steamapps/)
    if let Some(steam_meta) = find_matching_steam_appmanifest(root_path, game_schema) {
        if let Some(bid) = steam_meta.build_id {
            if !bid.is_empty() && bid != "0" {
                return Some(format!("build.{}", bid));
            }
        }
    }

    None
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default)]
pub struct PendingStorefrontUpdate {
    pub storefront: String,
    pub app_id: Option<String>,
    pub update_pending: bool,
    pub state_flags: Option<u64>,
    pub current_build_id: Option<String>,
    pub target_build_id: Option<String>,
    pub bytes_to_download: u64,
    pub bytes_downloaded: u64,
    pub staged_files_count: usize,
    pub at_risk_deployed_files: Vec<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default)]
pub struct LocalRipBuildReport {
    pub game_version: String,
    pub version_source: String,
    pub build_fingerprint: String,
    pub storefront: Option<String>,
    pub depot_manifests: Vec<(String, String)>,
    pub pending_update: Option<PendingStorefrontUpdate>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct VanillaBaselineEntry {
    pub rel_path: String,
    pub size: u64,
    pub fast_digest: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct VanillaBaselineManifest {
    pub schema_version: u32,
    pub game_version: String,
    pub build_fingerprint: String,
    pub captured_at: u64,
    pub files: Vec<VanillaBaselineEntry>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default)]
pub struct VanillaBaselineReport {
    pub status: String,
    pub game_version: String,
    pub build_fingerprint: String,
    pub tracked_vanilla_files: usize,
    pub modified_vanilla_files: Vec<String>,
    pub missing_vanilla_files: Vec<String>,
    pub untracked_non_vanilla_files: Vec<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct LocalModBuildStamp {
    pub key: String,
    pub game_version: String,
    pub build_fingerprint: String,
    pub source: String,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Default)]
struct ParsedSteamAcfDetails {
    steamapps_dir: PathBuf,
    app_id: Option<String>,
    install_dir: Option<String>,
    build_id: Option<String>,
    target_build_id: Option<String>,
    state_flags: Option<u64>,
    bytes_to_download: u64,
    bytes_downloaded: u64,
    installed_depots: Vec<(String, String)>,
}

fn try_extract_xbox_manifest_version(root_path: &Path) -> Option<(String, Vec<u8>)> {
    let Ok(re_identity) = regex::RegexBuilder::new(
        r#"(?is)<Identity\b[^>]*?\bVersion\s*=\s*["']([^"']+)["']"#,
    )
    .size_limit(1 << 16)
    .build() else {
        return None;
    };

    let candidate_dirs = [root_path.to_path_buf(), root_path.join("Content")];
    let manifest_names = ["MicrosoftGame.config", "AppxManifest.xml"];

    for dir in &candidate_dirs {
        if !dir.is_dir() {
            continue;
        }
        for mname in manifest_names {
            let cand = crate::utils::resolve_case_insensitive_path(dir, mname);
            if cand.is_file() {
                if let Some(bytes) = read_version_bytes_bounded(&cand) {
                    let text = String::from_utf8_lossy(&bytes);
                    if let Some(cap) = re_identity.captures(&text).and_then(|c| c.get(1)) {
                        if let Some(cleaned) =
                            crate::game_logic::clean_semver_like_version(cap.as_str())
                        {
                            let all_zero = cleaned
                                .split(|c: char| !c.is_ascii_digit())
                                .filter(|s| !s.is_empty())
                                .all(|seg| seg.chars().all(|ch| ch == '0'));
                            if !all_zero {
                                return Some((cleaned, bytes));
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

fn try_extract_gog_manifest_version(root_path: &Path) -> Option<(String, Vec<u8>)> {
    let entries = fs::read_dir(root_path).ok()?;
    let mut info_files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| {
                        let low = s.to_ascii_lowercase();
                        low.starts_with("goggame-") && low.ends_with(".info")
                    })
                    .unwrap_or(false)
        })
        .collect();
    info_files.sort();

    for info_path in info_files {
        let Some(bytes) = read_version_bytes_bounded(&info_path) else {
            continue;
        };
        let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
            continue;
        };
        for key in ["version", "versionName"] {
            if let Some(raw) = val.get(key).and_then(|v| v.as_str()) {
                if let Some(ver) = crate::game_logic::clean_semver_like_version(raw) {
                    return Some((ver, bytes));
                }
            }
        }
        if let Some(bid_val) = val.get("buildId") {
            let bid_raw = bid_val
                .as_str()
                .map(|s| s.trim().to_string())
                .or_else(|| bid_val.as_u64().map(|n| n.to_string()))
                .unwrap_or_default();
            if !bid_raw.is_empty() && bid_raw != "0" {
                return Some((format!("build.{}", bid_raw), bytes));
            }
        }
    }
    None
}

fn find_matching_epic_manifest(
    root_path: &Path,
    game_schema: &Option<crate::schema::GameSchema>,
    override_manifests_dir: Option<&Path>,
) -> Option<(String, Option<String>, bool)> {
    let target_norm = crate::utils::normalize_path_key(root_path);
    let epic_ids: Vec<String> = game_schema
        .as_ref()
        .and_then(|s| s.epic_app_names.clone())
        .unwrap_or_default()
        .into_iter()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .collect();

    let mut manifest_dirs: Vec<PathBuf> = Vec::new();
    if let Some(ov) = override_manifests_dir {
        manifest_dirs.push(ov.to_path_buf());
    }
    let local_egstore = root_path.join(".egstore");
    if local_egstore.is_dir() {
        manifest_dirs.push(local_egstore.clone());
    }
    if let Ok(program_data) = std::env::var("PROGRAMDATA") {
        let pd_dir = Path::new(&program_data)
            .join("Epic")
            .join("EpicGamesLauncher")
            .join("Data")
            .join("Manifests");
        if pd_dir.is_dir() {
            manifest_dirs.push(pd_dir);
        }
    }

    for dir in manifest_dirs {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let is_item_or_json = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("item") || e.eq_ignore_ascii_case("mancpn"))
                .unwrap_or(false);
            if !is_item_or_json || !p.is_file() {
                continue;
            }
            let Some(bytes) = read_version_bytes_bounded(&p) else {
                continue;
            };
            let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
                continue;
            };

            let install_loc = val
                .get("InstallLocation")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let app_name = val.get("AppName").and_then(|v| v.as_str()).unwrap_or("");
            let catalog_id = val
                .get("CatalogItemId")
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let path_matches = !install_loc.trim().is_empty()
                && !target_norm.is_empty()
                && crate::utils::normalize_path_key(Path::new(install_loc.trim())) == target_norm;
            let id_matches = !epic_ids.is_empty()
                && epic_ids.iter().any(|id| {
                    id.eq_ignore_ascii_case(app_name) || id.eq_ignore_ascii_case(catalog_id)
                });
            let in_local_egstore = p.parent() == Some(local_egstore.as_path());

            if !path_matches && !id_matches && !in_local_egstore {
                continue;
            }

            let raw_ver = val
                .get("AppVersionString")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .unwrap_or("");
            let cleaned_ver = crate::game_logic::clean_semver_like_version(raw_ver)
                .or_else(|| (!raw_ver.is_empty()).then(|| raw_ver.to_string()))
                .unwrap_or_default();
            let build_ver = val
                .get("BuildVersion")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let incomplete = val
                .get("bIsIncompleteInstall")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let pending_bps = root_path.join(".egstore").join("bps").is_dir();

            if !cleaned_ver.is_empty() || build_ver.is_some() || incomplete || pending_bps {
                let effective_ver = if !cleaned_ver.is_empty() {
                    cleaned_ver
                } else {
                    build_ver
                        .as_deref()
                        .and_then(crate::game_logic::clean_semver_like_version)
                        .unwrap_or_default()
                };
                return Some((effective_ver, build_ver, incomplete || pending_bps));
            }
        }
    }
    None
}

fn find_matching_heroic_version(
    root_path: &Path,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Option<String> {
    let target_norm = crate::utils::normalize_path_key(root_path);
    let epic_ids: Vec<String> = game_schema
        .as_ref()
        .and_then(|s| s.epic_app_names.clone())
        .unwrap_or_default()
        .into_iter()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .collect();
    let home = std::env::var("HOME")
        .ok()
        .map(PathBuf::from)
        .or_else(dirs::home_dir)?;

    for heroic_json in [
        home.join(".config/heroic/legendaryConfig/legendary/installed.json"),
        home.join("Library/Application Support/heroic/legendaryConfig/legendary/installed.json"),
    ] {
        if !heroic_json.is_file() {
            continue;
        }
        let Some(bytes) = read_version_bytes_bounded(&heroic_json) else {
            continue;
        };
        let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
            continue;
        };
        let mut items: Vec<&serde_json::Value> = Vec::new();
        if let Some(obj) = val.as_object() {
            items.extend(obj.values());
        } else if let Some(arr) = val.as_array() {
            items.extend(arr.iter());
        }
        for item in items {
            let install_path = item
                .get("install_path")
                .or_else(|| item.get("InstallPath"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let app_name = item
                .get("app_name")
                .or_else(|| item.get("AppName"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let path_match = !install_path.trim().is_empty()
                && !target_norm.is_empty()
                && crate::utils::normalize_path_key(Path::new(install_path.trim())) == target_norm;
            let id_match = !epic_ids.is_empty()
                && epic_ids.iter().any(|id| id.eq_ignore_ascii_case(app_name));
            if path_match || id_match {
                if let Some(raw_ver) = item.get("version").and_then(|v| v.as_str()) {
                    if let Some(ver) = crate::game_logic::clean_semver_like_version(raw_ver) {
                        return Some(ver);
                    }
                }
            }
        }
    }
    None
}

fn parse_steam_acf_details(text: &str, steamapps_dir: &Path) -> ParsedSteamAcfDetails {
    let first_val = |key: &str| -> Option<String> {
        crate::game_logic::parse_vdf_key_values(text, key)
            .into_iter()
            .next()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    let parse_u64 = |key: &str| -> Option<u64> { first_val(key)?.parse::<u64>().ok() };

    // Extract `(depot_id, manifest_id)` pairs inside `"InstalledDepots" { "12345" { "manifest" "67890" } }`
    let mut installed_depots: Vec<(String, String)> = Vec::new();
    let lower_text = text.to_ascii_lowercase();
    if let Some(pos) = lower_text.find("\"installeddepots\"") {
        let after_key = &text[pos + "\"installeddepots\"".len()..];
        if let Some(open_rel) = after_key.find('{') {
            let block_body = &after_key[open_rel + 1..];
            let mut depth = 1i32;
            let mut end_idx = block_body.len();
            for (idx, ch) in block_body.char_indices() {
                if ch == '{' {
                    depth += 1;
                } else if ch == '}' {
                    depth -= 1;
                    if depth == 0 {
                        end_idx = idx;
                        break;
                    }
                }
            }
            let scope = &block_body[..end_idx];
            if let Ok(re_depot) = regex::RegexBuilder::new(
                r#"(?is)"(\d+)"\s*\{[^}]*?"manifest"\s+"(\d+)"[^}]*?\}"#,
            )
            .size_limit(1 << 18)
            .build()
            {
                for cap in re_depot.captures_iter(scope) {
                    if let (Some(did), Some(mid)) = (cap.get(1), cap.get(2)) {
                        installed_depots
                            .push((did.as_str().to_string(), mid.as_str().to_string()));
                    }
                }
            }
        }
    }
    installed_depots.sort();
    installed_depots.dedup();

    ParsedSteamAcfDetails {
        steamapps_dir: steamapps_dir.to_path_buf(),
        app_id: first_val("appid"),
        install_dir: first_val("installdir"),
        build_id: first_val("buildid"),
        target_build_id: first_val("TargetBuildID"),
        state_flags: parse_u64("StateFlags"),
        bytes_to_download: parse_u64("BytesToDownload").unwrap_or(0),
        bytes_downloaded: parse_u64("BytesDownloaded").unwrap_or(0),
        installed_depots,
    }
}

fn find_matching_steam_appmanifest(
    root_path: &Path,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Option<ParsedSteamAcfDetails> {
    let configured_app_id = game_schema
        .as_ref()
        .and_then(|s| s.steam_app_id.as_deref())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()));

    let root_leaf = root_path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    let mut candidate_steamapps: Vec<PathBuf> = Vec::new();
    for ancestor in root_path.ancestors().take(6) {
        if ancestor
            .file_name()
            .and_then(|n| n.to_str())
            .map_or(false, |n| n.eq_ignore_ascii_case("steamapps"))
        {
            if !candidate_steamapps.contains(&ancestor.to_path_buf()) {
                candidate_steamapps.push(ancestor.to_path_buf());
            }
        }
        let sub = ancestor.join("steamapps");
        if sub.is_dir() && !candidate_steamapps.contains(&sub) {
            candidate_steamapps.push(sub);
        }
        if let Some(app_id) = configured_app_id {
            let direct_acf = ancestor.join(format!("appmanifest_{}.acf", app_id));
            if direct_acf.is_file() && !candidate_steamapps.contains(&ancestor.to_path_buf()) {
                candidate_steamapps.push(ancestor.to_path_buf());
            }
        }
    }

    for steamapps in &candidate_steamapps {
        if let Some(app_id) = configured_app_id {
            let acf = steamapps.join(format!("appmanifest_{}.acf", app_id));
            if acf.is_file() {
                if let Some(bytes) = read_version_bytes_bounded(&acf) {
                    let text = String::from_utf8_lossy(&bytes);
                    return Some(parse_steam_acf_details(&text, steamapps));
                }
            }
        }

        if !root_leaf.is_empty() {
            if let Ok(entries) = fs::read_dir(steamapps) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    let is_acf = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .map(|s| {
                            let low = s.to_ascii_lowercase();
                            low.starts_with("appmanifest_") && low.ends_with(".acf")
                        })
                        .unwrap_or(false);
                    if !is_acf || !p.is_file() {
                        continue;
                    }
                    if let Some(bytes) = read_version_bytes_bounded(&p) {
                        let text = String::from_utf8_lossy(&bytes);
                        let parsed = parse_steam_acf_details(&text, steamapps);
                        if parsed
                            .install_dir
                            .as_deref()
                            .map_or(false, |idir| idir.eq_ignore_ascii_case(&root_leaf))
                        {
                            return Some(parsed);
                        }
                    }
                }
            }
        }
    }
    None
}

pub(crate) fn compute_fast_file_head_tail_digest(path: &Path) -> Option<(u64, String)> {
    use sha2::Digest;
    use std::io::{Seek, SeekFrom};

    let meta = fs::metadata(path).ok()?;
    let size = meta.len();
    let mut file = fs::File::open(path).ok()?;
    let mut hasher = sha2::Sha256::new();
    hasher.update(size.to_le_bytes());

    let mut head = vec![0u8; 16 * 1024];
    let n_head = file.read(&mut head).ok()?;
    hasher.update(&head[..n_head]);

    if size > 32 * 1024 {
        if file.seek(SeekFrom::End(-(16 * 1024))).is_ok() {
            let mut tail = vec![0u8; 16 * 1024];
            if let Ok(n_tail) = file.read(&mut tail) {
                hasher.update(&tail[..n_tail]);
            }
        }
    }

    let hex_full = hex::encode(hasher.finalize());
    Some((size, hex_full[..24].to_string()))
}

pub(crate) fn collect_deployed_engine_relative_map(
    root_path: &Path,
    vault_path: Option<&str>,
) -> (
    std::collections::HashSet<String>,
    std::collections::HashMap<String, Option<PathBuf>>,
) {
    let mut deployed_rel_set = std::collections::HashSet::new();
    let mut routed_rel_to_backup: std::collections::HashMap<String, Option<PathBuf>> =
        std::collections::HashMap::new();

    let Some(vp) = vault_path.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return (deployed_rel_set, routed_rel_to_backup);
    };

    let root_norm = crate::utils::normalize_path_key(root_path);
    let to_rel_lower = |abs_str: &str| -> Option<String> {
        let p = Path::new(abs_str.trim());
        if let Ok(rel) = p.strip_prefix(root_path) {
            let clean = rel
                .to_string_lossy()
                .replace('\\', "/")
                .trim_matches('/')
                .to_lowercase();
            if !clean.is_empty() {
                return Some(clean);
            }
        }
        let p_norm = crate::utils::normalize_path_key(p);
        if !root_norm.is_empty() && p_norm.starts_with(&root_norm) {
            let rest = p_norm[root_norm.len()..]
                .replace('\\', "/")
                .trim_matches('/')
                .to_lowercase();
            if !rest.is_empty() {
                return Some(rest);
            }
        }
        None
    };

    if let Some((raw, _)) = crate::utils::get_vault_kv(vp, "deployed_links") {
        if let Ok(list) = serde_json::from_str::<Vec<String>>(&raw) {
            for item in list {
                if let Some(rel) = to_rel_lower(&item) {
                    deployed_rel_set.insert(rel);
                }
            }
        }
    }

    if let Some((raw, _)) = crate::utils::get_vault_kv(vp, "routed_links") {
        if let Ok(records) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
            for rec in records {
                let target_str = rec
                    .get("target_path")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if let Some(rel) = to_rel_lower(target_str) {
                    let bak_opt = rec
                        .get("backup_path")
                        .and_then(|v| v.as_str())
                        .map(|s| PathBuf::from(s.trim()))
                        .filter(|b| b.exists())
                        .or_else(|| {
                            let fallback_bak =
                                PathBuf::from(format!("{}.sanctuary_vanilla_bak", target_str));
                            fallback_bak.exists().then_some(fallback_bak)
                        });
                    deployed_rel_set.insert(rel.clone());
                    routed_rel_to_backup.insert(rel, bak_opt);
                }
            }
        }
    }

    (deployed_rel_set, routed_rel_to_backup)
}

pub fn inspect_local_game_build_rip_sync(
    live_path: &str,
    docs_path: Option<&str>,
    vault_path: Option<&str>,
    game_schema: &Option<crate::schema::GameSchema>,
    override_epic_manifests_dir: Option<&Path>,
) -> Result<LocalRipBuildReport, String> {
    use sha2::Digest;

    let root_path = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    if root_path.as_os_str().is_empty() || !root_path.exists() {
        return Err("backend_version_string_empty".into());
    }

    let mut version_source = "unknown".to_string();
    let mut extracted_version: Option<String> = None;

    // 1. Schema descriptor
    if let Some(schema) = game_schema {
        if let Some(version_ext) = &schema.version_extraction {
            let method_none = version_ext
                .method
                .as_deref()
                .map_or(false, |m| m.eq_ignore_ascii_case("none"));
            let has_paths = is_safe_relative_version_path(&version_ext.relative_path)
                || version_ext
                    .fallback_paths
                    .as_ref()
                    .map_or(false, |fps| fps.iter().any(|p| is_safe_relative_version_path(p)));
            if !method_none && has_paths {
                if let Some(ver) = try_extract_version_from_schema_descriptor(
                    live_path,
                    &root_path,
                    docs_path,
                    version_ext,
                ) {
                    extracted_version = Some(ver);
                    version_source = "schema_descriptor".to_string();
                }
            }
        }
    }

    // 2. Primary executable PE / Mach-O Info.plist
    // When `requires_storefront_launcher` is true, `executable_names[0]` is a launcher bootstrapper
    // whose PE version reflects the launcher stub rather than the actual engine binary—prefer `executable_names[1..]`.
    let exe_path = crate::game_logic::resolve_executable_path(live_path, game_schema);
    let mut stub_fallback: Option<String> = None;
    if extracted_version.is_none() {
        let mut candidate_bins: Vec<PathBuf> = Vec::new();
        let requires_launcher = game_schema
            .as_ref()
            .and_then(|s| s.constraints.as_ref())
            .and_then(|c| c.requires_storefront_launcher)
            .unwrap_or(false);
        if requires_launcher {
            if let Some(s) = game_schema.as_ref() {
                if s.executable_names.len() > 1 {
                    for engine_exe in s.executable_names.iter().skip(1) {
                        let cand = crate::utils::resolve_case_insensitive_path(&root_path, engine_exe.trim());
                        if cand.exists() && !candidate_bins.contains(&cand) {
                            candidate_bins.push(cand);
                        }
                    }
                }
            }
        }
        if let Some(ref exe) = exe_path {
            if !candidate_bins.contains(exe) {
                candidate_bins.push(exe.clone());
            }
        }
        let live_buf = PathBuf::from(live_path.trim());
        if !live_buf.as_os_str().is_empty() && !candidate_bins.contains(&live_buf) {
            candidate_bins.push(live_buf);
        }
        if !candidate_bins.contains(&root_path) {
            candidate_bins.push(root_path.clone());
        }
        for bin_path in candidate_bins {
            if let Some((ver, is_stub)) =
                crate::game_logic::extract_pe_file_version_detailed(&bin_path)
            {
                if !is_stub {
                    extracted_version = Some(ver);
                    version_source = "executable_header".to_string();
                    break;
                }
                if stub_fallback.is_none() {
                    stub_fallback = Some(ver);
                }
            }
        }
    }

    // Gather storefront metadata (Steam / Xbox / GOG / Epic / Heroic) for DRM fallback, build fingerprinting & pending update radar
    let steam_meta = find_matching_steam_appmanifest(&root_path, game_schema);
    let xbox_meta = try_extract_xbox_manifest_version(&root_path);
    let gog_meta = try_extract_gog_manifest_version(&root_path);
    let epic_meta =
        find_matching_epic_manifest(&root_path, game_schema, override_epic_manifests_dir);

    let mut storefront: Option<String> = None;
    if steam_meta.is_some() {
        storefront = Some("steam".to_string());
    } else if xbox_meta.is_some() {
        storefront = Some("xbox".to_string());
    } else if gog_meta.is_some() {
        storefront = Some("gog".to_string());
    } else if epic_meta.is_some() {
        storefront = Some("epic".to_string());
    }

    if extracted_version.is_none() {
        if let Some((ref xver, _)) = xbox_meta {
            extracted_version = Some(xver.clone());
            version_source = "xbox_manifest".to_string();
        } else if let Some((ref gver, _)) = gog_meta {
            extracted_version = Some(gver.clone());
            version_source = "gog_manifest".to_string();
        } else if let Some((ref ever, _, _)) = epic_meta {
            if !ever.is_empty() {
                extracted_version = Some(ever.clone());
                version_source = "epic_manifest".to_string();
            }
        }
    }

    if extracted_version.is_none() {
        if let Some(ver) =
            try_generic_engine_manifests_and_steam(&root_path, docs_path, game_schema)
        {
            extracted_version = Some(ver);
            version_source = if steam_meta.is_some() {
                "steam_appmanifest".to_string()
            } else {
                "engine_manifest".to_string()
            };
        } else if let Some(stub) = stub_fallback {
            extracted_version = Some(stub);
            version_source = "executable_stub".to_string();
        }
    }

    // Compute deterministic Silent-Hotfix Build Fingerprint (`rip1:<16-hex>`)
    let mut fp_hasher = sha2::Sha256::new();
    fp_hasher.update(b"sanctuary_rip_v1:");
    let game_version = extracted_version.unwrap_or_else(|| "0.0.0".to_string());
    fp_hasher.update(game_version.as_bytes());
    fp_hasher.update(b"|");

    let mut hashed_any_signal = game_version != "0.0.0";

    if let Some(ref exe) = exe_path {
        if exe.is_file() {
            if let Some((sz, digest)) = compute_fast_file_head_tail_digest(exe) {
                fp_hasher.update(b"exe:");
                fp_hasher.update(sz.to_le_bytes());
                fp_hasher.update(digest.as_bytes());
                hashed_any_signal = true;
            }
        }
    }

    let bin_scan_dir = exe_path
        .as_ref()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| root_path.clone());
    if let Ok(entries) = fs::read_dir(&bin_scan_dir) {
        let (deployed_rel_set, _) = collect_deployed_engine_relative_map(&root_path, vault_path);
        let mut bin_files: Vec<(String, PathBuf)> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                if !p.is_file() || crate::utils::is_symlink_or_reparse_point(p) {
                    return false;
                }
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                if !matches!(
                    ext.as_str(),
                    "exe" | "dll" | "so" | "dylib" | "version" | "pck"
                ) {
                    return false;
                }
                if let Ok(rel) = p.strip_prefix(&root_path) {
                    let rel_low = rel.to_string_lossy().replace('\\', "/").to_lowercase();
                    if deployed_rel_set.contains(&rel_low) {
                        return false;
                    }
                }
                true
            })
            .filter_map(|p| {
                let name = p.file_name()?.to_str()?.to_ascii_lowercase();
                Some((name, p))
            })
            .collect();
        bin_files.sort_by(|a, b| a.0.cmp(&b.0));
        for (name, p) in bin_files.into_iter().take(16) {
            if let Some((sz, digest)) = compute_fast_file_head_tail_digest(&p) {
                fp_hasher.update(b"bin:");
                fp_hasher.update(name.as_bytes());
                fp_hasher.update(sz.to_le_bytes());
                fp_hasher.update(digest.as_bytes());
                hashed_any_signal = true;
            }
        }
    }

    if let Some((_, ref raw_bytes)) = xbox_meta {
        fp_hasher.update(b"xbox:");
        fp_hasher.update(raw_bytes);
        hashed_any_signal = true;
    }
    if let Some((_, ref raw_bytes)) = gog_meta {
        fp_hasher.update(b"gog:");
        fp_hasher.update(raw_bytes);
        hashed_any_signal = true;
    }
    if let Some((_, Some(ref bver), _)) = epic_meta {
        fp_hasher.update(b"epic_build:");
        fp_hasher.update(bver.as_bytes());
        hashed_any_signal = true;
    }

    let mut depot_manifests: Vec<(String, String)> = Vec::new();
    let mut pending_update: Option<PendingStorefrontUpdate> = None;

    if let Some(ref sm) = steam_meta {
        if let Some(ref bid) = sm.build_id {
            fp_hasher.update(b"steam_build:");
            fp_hasher.update(bid.as_bytes());
            hashed_any_signal = true;
        }
        for (did, mid) in &sm.installed_depots {
            fp_hasher.update(b"depot:");
            fp_hasher.update(did.as_bytes());
            fp_hasher.update(b"=");
            fp_hasher.update(mid.as_bytes());
            hashed_any_signal = true;
        }
        depot_manifests = sm.installed_depots.clone();

        let flags = sm.state_flags.unwrap_or(4);
        let flags_indicate_update = (flags & (2 | 256 | 512 | 1024)) != 0;
        let target_differs = sm
            .target_build_id
            .as_deref()
            .filter(|t| !t.is_empty() && *t != "0")
            .map_or(false, |t| sm.build_id.as_deref() != Some(t));
        let bytes_pending =
            sm.bytes_to_download > 0 && sm.bytes_downloaded < sm.bytes_to_download;

        let mut staged_rels: std::collections::HashSet<String> = std::collections::HashSet::new();
        if let Some(ref app_id) = sm.app_id {
            for stage_sub in ["downloading", "temp"] {
                let stage_dir = sm.steamapps_dir.join(stage_sub).join(app_id);
                if stage_dir.is_dir() {
                    for entry in walkdir::WalkDir::new(&stage_dir)
                        .max_depth(8)
                        .follow_links(false)
                        .into_iter()
                        .flatten()
                    {
                        if entry.file_type().is_file() {
                            if let Ok(rel) = entry.path().strip_prefix(&stage_dir) {
                                let clean = rel
                                    .to_string_lossy()
                                    .replace('\\', "/")
                                    .trim_matches('/')
                                    .to_lowercase();
                                if !clean.is_empty() {
                                    staged_rels.insert(clean);
                                }
                            }
                        }
                    }
                }
            }
        }

        let update_pending =
            flags_indicate_update || target_differs || bytes_pending || !staged_rels.is_empty();

        let (deployed_rel_set, routed_rel_map) =
            collect_deployed_engine_relative_map(&root_path, vault_path);
        let mut at_risk: Vec<String> = Vec::new();
        for staged in &staged_rels {
            if deployed_rel_set.contains(staged) {
                at_risk.push(staged.clone());
            }
        }
        // Even before Steam stages files to downloading/<appid>, any routed binary hook/replacement inside the engine root is at risk during an engine update
        if update_pending && at_risk.is_empty() {
            for rel in routed_rel_map.keys() {
                at_risk.push(rel.clone());
            }
        }
        at_risk.sort();
        at_risk.dedup();

        pending_update = Some(PendingStorefrontUpdate {
            storefront: "steam".to_string(),
            app_id: sm.app_id.clone(),
            update_pending,
            state_flags: sm.state_flags,
            current_build_id: sm.build_id.clone(),
            target_build_id: sm.target_build_id.clone(),
            bytes_to_download: sm.bytes_to_download,
            bytes_downloaded: sm.bytes_downloaded,
            staged_files_count: staged_rels.len(),
            at_risk_deployed_files: at_risk,
        });
    } else if let Some((_, ref bver, incomplete)) = epic_meta {
        if incomplete {
            let (_, routed_rel_map) = collect_deployed_engine_relative_map(&root_path, vault_path);
            let mut at_risk: Vec<String> = routed_rel_map.keys().cloned().collect();
            at_risk.sort();
            pending_update = Some(PendingStorefrontUpdate {
                storefront: "epic".to_string(),
                app_id: None,
                update_pending: true,
                state_flags: None,
                current_build_id: bver.clone(),
                target_build_id: None,
                bytes_to_download: 0,
                bytes_downloaded: 0,
                staged_files_count: 0,
                at_risk_deployed_files: at_risk,
            });
        }
    }

    if !hashed_any_signal {
        return Err("backend_version_string_empty".into());
    }

    let fp_hex = hex::encode(fp_hasher.finalize());
    let build_fingerprint = format!("rip1:{}", &fp_hex[..16]);

    Ok(LocalRipBuildReport {
        game_version,
        version_source,
        build_fingerprint,
        storefront,
        depot_manifests,
        pending_update,
    })
}

#[tauri::command]
pub async fn inspect_local_game_build_rip(
    live_path: String,
    docs_path: Option<String>,
    vault_path: Option<String>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<LocalRipBuildReport, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    let saved = get_saved_coordinates();
    let effective_docs = docs_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            saved
                .docs_path
                .clone()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    let effective_vault = vault_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let trimmed = saved.vault_path.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        });

    tauri::async_runtime::spawn_blocking(move || {
        inspect_local_game_build_rip_sync(
            &live_path,
            effective_docs.as_deref(),
            effective_vault.as_deref(),
            &effective_schema,
            None,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn load_vanilla_baseline_rel_set(
    vault_path: &str,
) -> Option<std::collections::HashSet<String>> {
    if vault_path.trim().is_empty() {
        return None;
    }
    let (raw, _) = crate::utils::get_vault_kv(vault_path, "vanilla_baseline_manifest")?;
    let manifest = serde_json::from_str::<VanillaBaselineManifest>(&raw).ok()?;
    let mut set = std::collections::HashSet::with_capacity(manifest.files.len());
    for entry in manifest.files {
        set.insert(entry.rel_path.to_lowercase());
    }
    Some(set)
}

/// Projects `vanilla_baseline_manifest` (whose entries are relative to `live_root`) into relative
/// paths inside `target_dir` so shared subdirectories like `<live_root>/Data` or `<live_root>/mods`
/// match their exact vanilla files instead of only matching `<live_root>` root-relative keys.
pub fn load_vanilla_baseline_rel_set_for_dir(
    vault_path: &str,
    target_dir: &Path,
    live_root: &Path,
) -> Option<std::collections::HashSet<String>> {
    let root_set = load_vanilla_baseline_rel_set(vault_path)?;
    let target_norm = crate::utils::normalize_path_key(target_dir);
    let live_norm = crate::utils::normalize_path_key(live_root);
    if target_norm.is_empty() || live_norm.is_empty() || target_norm == live_norm {
        return Some(root_set);
    }
    let prefix = format!("{}/", live_norm.trim_end_matches('/'));
    if let Some(sub_rel) = target_norm.strip_prefix(&prefix) {
        let sub_prefix = format!("{}/", sub_rel.trim_matches('/'));
        let mut projected = std::collections::HashSet::new();
        for entry in &root_set {
            if let Some(stripped) = entry.strip_prefix(&sub_prefix) {
                let clean = stripped.trim_matches('/');
                if !clean.is_empty() {
                    projected.insert(clean.to_string());
                }
            }
        }
        return Some(projected);
    }
    Some(root_set)
}

/// Verifies whether `candidate` is a genuine, unmodified vanilla file inside `live_root`
/// matching both byte size and head/tail SHA-256 digest in `vanilla_baseline_manifest`
/// (and is NOT a symlink/reparse point).
pub fn is_verified_vanilla_baseline_file_in_live_root(
    vault_path: &str,
    live_root: &Path,
    candidate: &Path,
) -> bool {
    if vault_path.trim().is_empty()
        || live_root.as_os_str().is_empty()
        || !candidate.is_file()
        || crate::utils::is_symlink_or_reparse_point(candidate)
    {
        return false;
    }
    let Some((raw, _)) = crate::utils::get_vault_kv(vault_path, "vanilla_baseline_manifest") else {
        return false;
    };
    let Ok(manifest) = serde_json::from_str::<VanillaBaselineManifest>(&raw) else {
        return false;
    };
    let cand_norm = crate::utils::normalize_path_key(candidate);
    let live_norm = crate::utils::normalize_path_key(live_root);
    let prefix = format!("{}/", live_norm.trim_end_matches('/'));
    let Some(rel_low) = cand_norm.strip_prefix(&prefix) else {
        return false;
    };
    let Some(expected) = manifest
        .files
        .iter()
        .find(|f| f.rel_path.eq_ignore_ascii_case(rel_low))
    else {
        return false;
    };
    let Some((actual_size, actual_digest)) = compute_fast_file_head_tail_digest(candidate) else {
        return false;
    };
    actual_size == expected.size && actual_digest == expected.fast_digest
}

pub fn capture_or_verify_vanilla_baseline_sync(
    live_path: &str,
    vault_path: &str,
    docs_path: Option<&str>,
    game_schema: &Option<crate::schema::GameSchema>,
    force_recapture: bool,
) -> Result<VanillaBaselineReport, String> {
    if vault_path.trim().is_empty() {
        return Err("Missing Vault path for Clean Vanilla Baseline.".into());
    }
    let root_path = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    if root_path.as_os_str().is_empty() || !root_path.is_dir() {
        return Err("Game root directory not found for Clean Vanilla Baseline.".into());
    }

    let rip = inspect_local_game_build_rip_sync(
        live_path,
        docs_path,
        Some(vault_path),
        game_schema,
        None,
    )
    .unwrap_or_else(|_| LocalRipBuildReport {
        game_version: "0.0.0".to_string(),
        version_source: "baseline_scan".to_string(),
        build_fingerprint: "rip1:0000000000000000".to_string(),
        ..Default::default()
    });

    let (deployed_rel_set, routed_rel_to_backup) =
        collect_deployed_engine_relative_map(&root_path, Some(vault_path));
    let manifest_leaf = crate::game_logic::resolve_manifest_leaf_lower(game_schema);
    let eff_mods_dir = crate::commands::deployment::resolve_effective_mods_dir_for_untangle(
        &root_path,
        None,
        game_schema,
    );
    let existing_manifest = (!force_recapture)
        .then(|| crate::utils::get_vault_kv(vault_path, "vanilla_baseline_manifest"))
        .flatten()
        .and_then(|(raw, _)| serde_json::from_str::<VanillaBaselineManifest>(&raw).ok());
    let is_capturing_new_baseline = existing_manifest
        .as_ref()
        .map_or(true, |m| m.build_fingerprint != rip.build_fingerprint);

    let mut current_disk_entries: std::collections::BTreeMap<String, (u64, String)> =
        std::collections::BTreeMap::new();
    const MAX_BASELINE_FILES: usize = 15_000;

    let mut it = walkdir::WalkDir::new(&root_path)
        .max_depth(8)
        .follow_links(false)
        .into_iter();
    while let Some(entry_res) = it.next() {
        if current_disk_entries.len() >= MAX_BASELINE_FILES {
            break;
        }
        let Ok(entry) = entry_res else {
            continue;
        };
        let path = entry.path();
        if path == root_path {
            continue;
        }
        let is_reparse = crate::utils::is_symlink_or_reparse_point(path);
        if is_reparse {
            if entry.file_type().is_dir() {
                it.skip_current_dir();
            }
            continue;
        }
        let fname_low = entry.file_name().to_string_lossy().to_lowercase();
        if fname_low.starts_with(".sanctuary_")
            || fname_low.ends_with(".sanctuary_vanilla_bak")
            || fname_low == "desktop.ini"
            || fname_low == "thumbs.db"
            || fname_low == ".ds_store"
        {
            if entry.file_type().is_dir() {
                it.skip_current_dir();
            }
            continue;
        }
        if !manifest_leaf.is_empty() && fname_low == manifest_leaf {
            continue;
        }
        if entry.file_type().is_dir() {
            continue;
        }

        let Ok(rel) = path.strip_prefix(&root_path) else {
            continue;
        };
        let rel_norm = rel
            .to_string_lossy()
            .replace('\\', "/")
            .trim_matches('/')
            .to_lowercase();
        if rel_norm.is_empty() {
            continue;
        }

        if let Some(bak_opt) = routed_rel_to_backup.get(&rel_norm) {
            // If Sanctuary replaced a vanilla file via install_routes and preserved `.sanctuary_vanilla_bak`, hash the original vanilla backup!
            if let Some(bak_path) = bak_opt {
                if let Some(sig) = compute_fast_file_head_tail_digest(bak_path) {
                    current_disk_entries.insert(rel_norm, sig);
                }
            }
            continue;
        }
        if deployed_rel_set.contains(&rel_norm) {
            continue;
        }
        // Never record pre-existing foreign root hooks, OS proxy DLLs, frameworks, or dedicated mod-shadow trees
        // into `vanilla_baseline_manifest` when capturing a baseline on an already-modded installation.
        if is_capturing_new_baseline
            && crate::commands::deployment::is_foreign_non_vanilla_engine_path(
                &rel_norm,
                path,
                &root_path,
                eff_mods_dir.as_deref(),
                game_schema,
            )
        {
            continue;
        }

        if let Some(sig) = compute_fast_file_head_tail_digest(path) {
            current_disk_entries.insert(rel_norm, sig);
        }
    }

    if let Some(existing) = existing_manifest {
        if existing.build_fingerprint == rip.build_fingerprint {
            let mut baseline_map: std::collections::HashMap<String, (u64, String)> =
                std::collections::HashMap::with_capacity(existing.files.len());
            for f in &existing.files {
                baseline_map.insert(f.rel_path.to_lowercase(), (f.size, f.fast_digest.clone()));
            }

            let mut modified_vanilla_files = Vec::new();
            let mut missing_vanilla_files = Vec::new();
            let mut untracked_non_vanilla_files = Vec::new();

            for (rel, (b_size, b_dig)) in &baseline_map {
                match current_disk_entries.get(rel) {
                    Some((c_size, c_dig)) => {
                        if c_size != b_size || c_dig != b_dig {
                            modified_vanilla_files.push(rel.clone());
                        }
                    }
                    None => missing_vanilla_files.push(rel.clone()),
                }
            }
            for rel in current_disk_entries.keys() {
                if !baseline_map.contains_key(rel) {
                    untracked_non_vanilla_files.push(rel.clone());
                }
            }

            let status = if modified_vanilla_files.is_empty()
                && missing_vanilla_files.is_empty()
                && untracked_non_vanilla_files.is_empty()
            {
                "verified_clean"
            } else {
                "drift_detected"
            };

            return Ok(VanillaBaselineReport {
                status: status.to_string(),
                game_version: existing.game_version,
                build_fingerprint: existing.build_fingerprint,
                tracked_vanilla_files: existing.files.len(),
                modified_vanilla_files,
                missing_vanilla_files,
                untracked_non_vanilla_files,
            });
        }
    }

    let files: Vec<VanillaBaselineEntry> = current_disk_entries
        .into_iter()
        .map(|(rel_path, (size, fast_digest))| VanillaBaselineEntry {
            rel_path,
            size,
            fast_digest,
        })
        .collect();
    let count = files.len();
    let manifest = VanillaBaselineManifest {
        schema_version: 1,
        game_version: rip.game_version.clone(),
        build_fingerprint: rip.build_fingerprint.clone(),
        captured_at: crate::utils::current_epoch_ms(),
        files,
    };
    if let Ok(json) = serde_json::to_string(&manifest) {
        crate::utils::set_vault_kv(vault_path, "vanilla_baseline_manifest", &json);
    }

    Ok(VanillaBaselineReport {
        status: "captured".to_string(),
        game_version: rip.game_version,
        build_fingerprint: rip.build_fingerprint,
        tracked_vanilla_files: count,
        modified_vanilla_files: Vec::new(),
        missing_vanilla_files: Vec::new(),
        untracked_non_vanilla_files: Vec::new(),
    })
}

#[tauri::command]
pub async fn capture_or_verify_vanilla_baseline(
    live_path: String,
    vault_path: String,
    docs_path: Option<String>,
    force_recapture: Option<bool>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<VanillaBaselineReport, String> {
    let effective_schema = game_schema.or_else(|| {
        state
            .active_schema
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    });
    let force = force_recapture.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        capture_or_verify_vanilla_baseline_sync(
            &live_path,
            &vault_path,
            docs_path.as_deref(),
            &effective_schema,
            force,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn stamp_local_mod_build_compat_sync(
    vault_path: &str,
    keys: &[String],
    game_version: &str,
    build_fingerprint: &str,
    source: &str,
) -> usize {
    let vp = vault_path.trim();
    let ver = game_version.trim();
    if vp.is_empty() || ver.is_empty() || ver == "0.0.0" || keys.is_empty() {
        return 0;
    }
    let mut ledger: std::collections::HashMap<String, LocalModBuildStamp> =
        crate::utils::get_vault_kv(vp, "local_mod_build_ledger")
            .and_then(|(raw, _)| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

    let now_ms = crate::utils::current_epoch_ms();
    let mut stamped = 0usize;
    for raw_key in keys {
        let k = raw_key.trim().replace('\\', "/").to_lowercase();
        if k.is_empty() {
            continue;
        }
        ledger.insert(
            k.clone(),
            LocalModBuildStamp {
                key: k,
                game_version: ver.to_string(),
                build_fingerprint: build_fingerprint.trim().to_string(),
                source: source.trim().to_string(),
                updated_at: now_ms,
            },
        );
        stamped += 1;
    }

    if stamped > 0 {
        if let Ok(json) = serde_json::to_string(&ledger) {
            crate::utils::set_vault_kv(vp, "local_mod_build_ledger", &json);
        }
    }
    stamped
}

#[tauri::command]
pub async fn stamp_local_mod_build_compat(
    vault_path: String,
    keys: Vec<String>,
    game_version: String,
    build_fingerprint: Option<String>,
    source: Option<String>,
) -> Result<usize, String> {
    let fp = build_fingerprint.unwrap_or_default();
    let src = source.unwrap_or_else(|| "blueprint_lock".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        Ok(stamp_local_mod_build_compat_sync(
            &vault_path,
            &keys,
            &game_version,
            &fp,
            &src,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_local_mod_build_ledger(
    vault_path: String,
) -> Result<std::collections::HashMap<String, LocalModBuildStamp>, String> {
    if vault_path.trim().is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let ledger: std::collections::HashMap<String, LocalModBuildStamp> =
            crate::utils::get_vault_kv(&vault_path, "local_mod_build_ledger")
                .and_then(|(raw, _)| serde_json::from_str(&raw).ok())
                .unwrap_or_default();
        Ok(ledger)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn rip_game_version_with_schema(
    live_path: &str,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<String, String> {
    rip_game_version_with_schema_and_docs(live_path, None, game_schema)
}

pub fn rip_game_version_with_schema_and_docs(
    live_path: &str,
    docs_path: Option<&str>,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<String, String> {
    let root_path = crate::game_logic::resolve_game_engine_root(live_path, game_schema);

    // Tier 1: Authoritative Schema Descriptor (runs BEFORE executable probing when configured,
    // so wrapper executables with generic 1.0.0.0 never shadow configured ini/json/xml/regex/text descriptors)
    if let Some(schema) = game_schema {
        if let Some(version_ext) = &schema.version_extraction {
            let method_none = version_ext
                .method
                .as_deref()
                .map_or(false, |m| m.eq_ignore_ascii_case("none"));
            let has_paths = is_safe_relative_version_path(&version_ext.relative_path)
                || version_ext
                    .fallback_paths
                    .as_ref()
                    .map_or(false, |fps| fps.iter().any(|p| is_safe_relative_version_path(p)));
            if !method_none && has_paths {
                if let Some(ver) = try_extract_version_from_schema_descriptor(
                    live_path,
                    &root_path,
                    docs_path,
                    version_ext,
                ) {
                    return Ok(ver);
                }
            }
        }
    }

    // Tier 2: Executable PE VersionInfo (Fixed + StringFileInfo) / macOS Info.plist
    let mut stub_fallback: Option<String> = None;
    let exe_path = crate::game_logic::resolve_executable_path(live_path, game_schema);
    let mut candidate_bins: Vec<PathBuf> = Vec::new();
    if let Some(exe) = exe_path {
        candidate_bins.push(exe);
    }
    let live_buf = PathBuf::from(live_path.trim());
    if !live_buf.as_os_str().is_empty() && !candidate_bins.contains(&live_buf) {
        candidate_bins.push(live_buf);
    }
    if !root_path.as_os_str().is_empty() && !candidate_bins.contains(&root_path) {
        candidate_bins.push(root_path.clone());
    }

    for bin_path in candidate_bins {
        if let Some((ver, is_stub)) =
            crate::game_logic::extract_pe_file_version_detailed(&bin_path)
        {
            if !is_stub {
                return Ok(ver);
            }
            if stub_fallback.is_none() {
                stub_fallback = Some(ver);
            }
        }
    }

    // Tier 3: Engine-Agnostic Structural Fallbacks (Unreal Build.version, generic manifests, Steamworks appmanifest)
    if let Some(ver) = try_generic_engine_manifests_and_steam(&root_path, docs_path, game_schema) {
        return Ok(ver);
    }

    // Tier 4: Generic stub version (e.g. 1.0.0.0) if no richer source succeeded
    if let Some(stub) = stub_fallback {
        return Ok(stub);
    }

    Err("backend_version_string_empty".into())
}

fn push_unique_pack(installed_packs: &mut Vec<String>, code: &str) {
    let clean = code.trim().to_uppercase();
    if !clean.is_empty() && !installed_packs.contains(&clean) {
        installed_packs.push(clean);
    }
}

fn collect_json_dlc_tokens(
    val: &serde_json::Value,
    known_lookup: &crate::game_logic::DlcKnownLookup,
    installed_packs: &mut Vec<String>,
    depth: usize,
) {
    if depth > 6 {
        return;
    }

    match val {
        serde_json::Value::String(s) => {
            if let Some(matched) = known_lookup.match_manifest_token(s) {
                push_unique_pack(installed_packs, &matched);
            }
        }
        serde_json::Value::Number(n) => {
            if let Some(matched) = known_lookup.match_manifest_token(&n.to_string()) {
                push_unique_pack(installed_packs, &matched);
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr.iter().take(256) {
                collect_json_dlc_tokens(item, known_lookup, installed_packs, depth + 1);
            }
        }
        serde_json::Value::Object(map) => {
            for (k, v) in map.iter().take(256) {
                if let Some(matched) = known_lookup.match_manifest_token(k) {
                    push_unique_pack(installed_packs, &matched);
                }
                collect_json_dlc_tokens(v, known_lookup, installed_packs, depth + 1);
            }
        }
        _ => {}
    }
}

fn collect_delimited_manifest_dlc_tokens(
    text: &str,
    known_lookup: &crate::game_logic::DlcKnownLookup,
    installed_packs: &mut Vec<String>,
) {
    let mut token = String::new();
    let flush_token = |tok: &mut String, packs: &mut Vec<String>| {
        if tok.len() >= 2 && tok.len() <= 64 {
            if let Some(matched) = known_lookup.match_manifest_token(tok) {
                push_unique_pack(packs, &matched);
            }
        }
        tok.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            if token.len() <= 64 {
                token.push(ch);
            }
        } else if !token.is_empty() {
            flush_token(&mut token, installed_packs);
        }
    }
    if !token.is_empty() {
        flush_token(&mut token, installed_packs);
    }
}

pub(crate) fn scan_installed_dlc_sync(
    live_path: &str,
    game_schema: &Option<crate::schema::GameSchema>,
    known_dlc_ids: Option<&[String]>,
) -> Vec<String> {
    let mut installed_packs: Vec<String> = Vec::new();

    let root = crate::game_logic::resolve_game_engine_root(live_path, game_schema);
    let live_path_buf = PathBuf::from(live_path.trim());
    let known_lookup = crate::game_logic::DlcKnownLookup::build(game_schema, known_dlc_ids);
    let has_prefixes = crate::game_logic::has_dlc_folder_prefixes(game_schema);
    let base_engine_stems = crate::game_logic::collect_base_engine_stems(game_schema, &root);

    let is_base_engine_stem = |stem: &str| -> bool {
        let upper = stem.trim().to_uppercase();
        if upper.is_empty() {
            return true;
        }
        if base_engine_stems.contains(&upper) {
            return true;
        }
        let compact = crate::game_logic::normalize_dlc_token(&upper);
        !compact.is_empty() && base_engine_stems.contains(&compact)
    };

    let mut dirs_to_scan = Vec::new();
    if !root.as_os_str().is_empty() && root.is_dir() {
        dirs_to_scan.push(root.clone());
    } else if !live_path_buf.as_os_str().is_empty() && live_path_buf.is_dir() {
        dirs_to_scan.push(live_path_buf.clone());
    }

    let mut dlc_subdir_container_names = std::collections::HashSet::new();
    if let Some(schema) = game_schema {
        if let Some(subs) = &schema.dlc_subdirs {
            for sub in subs {
                let trimmed = sub.trim();
                if trimmed.is_empty() || trimmed == "." {
                    continue;
                }
                if let Some(first_seg) = trimmed
                    .replace('\\', "/")
                    .trim_matches('/')
                    .split('/')
                    .next()
                    .filter(|s| !s.is_empty())
                {
                    dlc_subdir_container_names.insert(first_seg.to_uppercase());
                }
                for base in [&root, &live_path_buf] {
                    if base.as_os_str().is_empty() || !base.is_dir() {
                        continue;
                    }
                    let resolved = crate::utils::resolve_case_insensitive_path(base, trimmed);
                    if resolved.is_dir() && !dirs_to_scan.contains(&resolved) {
                        dirs_to_scan.push(resolved);
                    }
                }
            }
        }
    }

    let dlc_exts: Vec<String> = game_schema
        .as_ref()
        .and_then(|s| s.dlc_file_extensions.as_ref())
        .map(|list| {
            list.iter()
                .map(|e| e.trim().trim_start_matches('.').to_lowercase())
                .filter(|e| !e.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let non_dlc_binary_or_meta_exts = ["exe", "dll", "so", "dylib", "app", "info", "acf", "log", "pdb"];

    for dir in &dirs_to_scan {
        let is_root_dir = dir == &root || dir == &live_path_buf;
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let raw_name = entry.file_name().to_string_lossy().to_string();
            let trimmed_name = raw_name.trim();
            if trimmed_name.is_empty()
                || trimmed_name.starts_with('.')
                || trimmed_name.eq_ignore_ascii_case("__Installer")
            {
                continue;
            }

            if p.is_dir() {
                if let Some(matched) = known_lookup.match_name_or_stem(trimmed_name) {
                    push_unique_pack(&mut installed_packs, &matched);
                } else {
                    let name_up = trimmed_name.to_uppercase();
                    let is_container_subdir =
                        is_root_dir && dlc_subdir_container_names.contains(&name_up);
                    if !is_container_subdir
                        && crate::game_logic::is_dlc_folder(game_schema, &name_up)
                    {
                        push_unique_pack(&mut installed_packs, &name_up);
                    }
                }
            } else if p.is_file() {
                let stem = p
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .map(str::trim)
                    .unwrap_or("");
                if stem.is_empty() || stem.starts_with('.') {
                    continue;
                }
                let ext_low = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.trim().to_ascii_lowercase())
                    .unwrap_or_default();
                let matches_dlc_ext = !dlc_exts.is_empty() && dlc_exts.contains(&ext_low);

                if matches_dlc_ext {
                    if let Some(matched) = known_lookup.match_name_or_stem(stem) {
                        push_unique_pack(&mut installed_packs, &matched);
                    } else if has_prefixes {
                        let stem_up = stem.to_uppercase();
                        if crate::game_logic::is_dlc_folder(game_schema, &stem_up) {
                            push_unique_pack(&mut installed_packs, &stem_up);
                        }
                    } else if known_lookup.is_empty() && !is_base_engine_stem(stem) {
                        push_unique_pack(&mut installed_packs, stem);
                    }
                } else if !known_lookup.is_empty()
                    && !non_dlc_binary_or_meta_exts.contains(&ext_low.as_str())
                    && !is_base_engine_stem(stem)
                {
                    if let Some(matched) = known_lookup.match_name_or_stem(stem) {
                        push_unique_pack(&mut installed_packs, &matched);
                    }
                }
            }
        }
    }

    // Storefront & local entitlement manifest matching against known_dlc_ids (100% generic token matching)
    if !known_lookup.is_empty() {
        // 1. GOG goggame-*.info manifests adjacent to or inside root
        for base in [&root, &live_path_buf] {
            if base.as_os_str().is_empty() || !base.is_dir() {
                continue;
            }
            if let Ok(entries) = fs::read_dir(base) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    let is_gog_info = p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|s| {
                                let low = s.to_ascii_lowercase();
                                low.starts_with("goggame-") && low.ends_with(".info")
                            })
                            .unwrap_or(false);
                    if !is_gog_info {
                        continue;
                    }
                    if let Some(bytes) = read_version_bytes_bounded(&p) {
                        if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            collect_json_dlc_tokens(
                                &val,
                                &known_lookup,
                                &mut installed_packs,
                                0,
                            );
                        }
                    }
                }
            }
        }

        // 2. Steam ../../appmanifest_<steam_app_id>.acf InstalledDepots & DLC sections
        if let Some(steam_meta) = find_matching_steam_appmanifest(&root, game_schema) {
            for (depot_id, _) in &steam_meta.installed_depots {
                if let Some(matched) = known_lookup.match_manifest_token(depot_id) {
                    push_unique_pack(&mut installed_packs, &matched);
                }
            }
            if let Some(ref app_id) = steam_meta.app_id {
                let acf_path = steam_meta
                    .steamapps_dir
                    .join(format!("appmanifest_{}.acf", app_id));
                if let Some(bytes) = read_version_bytes_bounded(&acf_path) {
                    let text = String::from_utf8_lossy(&bytes);
                    let lower = text.to_ascii_lowercase();
                    for section_key in ["\"installeddepots\"", "\"mounteddlc\"", "\"optionaldlc\""]
                    {
                        if let Some(pos) = lower.find(section_key) {
                            let after = &text[pos + section_key.len()..];
                            if let Some(open_idx) = after.find('{') {
                                let body = &after[open_idx + 1..];
                                let mut depth = 1i32;
                                let mut end_idx = body.len();
                                for (idx, ch) in body.char_indices() {
                                    if ch == '{' {
                                        depth += 1;
                                    } else if ch == '}' {
                                        depth -= 1;
                                        if depth == 0 {
                                            end_idx = idx;
                                            break;
                                        }
                                    }
                                }
                                collect_delimited_manifest_dlc_tokens(
                                    &body[..end_idx],
                                    &known_lookup,
                                    &mut installed_packs,
                                );
                            }
                        }
                    }
                }
            }
        }

        // 3. Local entitlement / installer manifests inside __Installer
        let mut scanned_installer_roots = Vec::new();
        for base in [&root, &live_path_buf] {
            if base.as_os_str().is_empty() || !base.is_dir() {
                continue;
            }
            let installer_dir = crate::utils::resolve_case_insensitive_path(base, "__Installer");
            if installer_dir.is_dir() && !scanned_installer_roots.contains(&installer_dir) {
                scanned_installer_roots.push(installer_dir);
            }
        }
        let mut files_inspected = 0usize;
        for inst_dir in scanned_installer_roots {
            for entry in walkdir::WalkDir::new(&inst_dir)
                .max_depth(4)
                .follow_links(false)
                .into_iter()
                .flatten()
            {
                if entry.depth() == 0 {
                    continue;
                }
                let p = entry.path();
                if entry.file_type().is_dir() {
                    let dname = entry.file_name().to_string_lossy();
                    if let Some(matched) = known_lookup.match_name_or_stem(&dname) {
                        push_unique_pack(&mut installed_packs, &matched);
                    }
                    continue;
                }
                if !entry.file_type().is_file() || files_inspected >= 32 {
                    continue;
                }
                let ext_low = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                if !matches!(
                    ext_low.as_str(),
                    "xml" | "json" | "plist" | "manifest" | "info"
                ) {
                    continue;
                }
                files_inspected += 1;
                if let Some(bytes) = read_version_bytes_bounded(p) {
                    if ext_low == "json" || ext_low == "info" {
                        if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            collect_json_dlc_tokens(
                                &val,
                                &known_lookup,
                                &mut installed_packs,
                                0,
                            );
                            continue;
                        }
                    }
                    let text = String::from_utf8_lossy(&bytes);
                    collect_delimited_manifest_dlc_tokens(
                        &text,
                        &known_lookup,
                        &mut installed_packs,
                    );
                }
            }
        }
    }

    installed_packs.sort();
    installed_packs.dedup();
    installed_packs
}

#[tauri::command]
pub async fn scan_installed_dlc(
    live_path: String,
    known_dlc_ids: Option<Vec<String>>,
    game_schema: Option<crate::schema::GameSchema>,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let state_schema = state
        .active_schema
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let effective_schema = match (&state_schema, &game_schema) {
        (Some(s), Some(passed)) => {
            let state_lacks_dlc_config = s.dlc_folder_prefixes.is_none()
                && s.dlc_file_extensions.is_none()
                && s.dlc_subdirs.is_none()
                && s.dlc_catalog.is_none()
                && (passed.dlc_folder_prefixes.is_some()
                    || passed.dlc_file_extensions.is_some()
                    || passed.dlc_subdirs.is_some()
                    || passed.dlc_catalog.is_some());
            let state_is_placeholder = s.game_id.trim().is_empty()
                || (s.game_id == "default_schema" && passed.game_id != "default_schema");
            if state_is_placeholder || state_lacks_dlc_config {
                Some(passed.clone())
            } else {
                Some(s.clone())
            }
        }
        (Some(s), None) => Some(s.clone()),
        (None, Some(passed)) => Some(passed.clone()),
        (None, None) => None,
    };

    tauri::async_runtime::spawn_blocking(move || {
        Ok(scan_installed_dlc_sync(
            &live_path,
            &effective_schema,
            known_dlc_ids.as_deref(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn sanitize_heuristic_signatures(sigs: Vec<HeuristicSignature>) -> (Vec<HeuristicSignature>, bool) {
    let mut changed = false;
    let mut sanitized = Vec::with_capacity(sigs.len());

    for mut sig in sigs {
        let mt = sig.match_type.trim().to_lowercase();
        let id_lower = sig.id.trim().to_lowercase();
        let sig_lower = sig.signature.trim().to_lowercase();
        let is_content = mt == "file_content_contains" || mt.is_empty() || mt.starts_with("content");

        if is_content {
            if sig_lower == "iwr + iex" || id_lower == "powershell_iwr_iex_cradle" {
                changed = true;
                continue;
            }
            if sig_lower == "downloadstring( + iex" {
                sig.signature = "DownloadString( + Invoke-Expression".to_string();
                changed = true;
            }

            let updated_lower = sig.signature.trim().to_lowercase();
            let parts: Vec<&str> = updated_lower
                .split(" + ")
                .flat_map(|p| p.split(" && "))
                .map(|p| p.trim())
                .filter(|p| !p.is_empty())
                .collect();

            let has_tiny_clause = parts.iter().any(|p| p.len() < 4);
            let single_too_short = parts.len() == 1 && parts[0].len() < 6;
            let all_short_weak_compound = !parts.is_empty()
                && parts.iter().all(|p| p.len() < 6)
                && parts.iter().map(|p| p.len()).sum::<usize>() < 9;

            if parts.is_empty() || has_tiny_clause || single_too_short || all_short_weak_compound {
                changed = true;
                continue;
            }
        }

        sanitized.push(sig);
    }

    (sanitized, changed)
}

#[tauri::command(async)]
pub fn get_heuristic_signatures(vault_path: String) -> Result<Vec<HeuristicSignature>, String> {
    if let Some((content, _)) = crate::utils::get_vault_kv(&vault_path, "malware_signatures") {
        if let Ok(sigs) = serde_json::from_str::<Vec<HeuristicSignature>>(&content) {
            let (sanitized, changed) = sanitize_heuristic_signatures(sigs);
            if !sanitized.is_empty() {
                if changed {
                    if let Ok(updated) = serde_json::to_string_pretty(&sanitized) {
                        crate::utils::set_vault_kv(&vault_path, "malware_signatures", &updated);
                    }
                }
                return Ok(sanitized);
            }
        }
    }

    let now_str = chrono::Local::now().to_rfc3339();
    let default_specs = [
        (
            "discord_com_api_webhooks",
            "discord.com/api/webhooks",
            "file_content_contains",
            "Unauthorized Discord webhook exfiltration.",
        ),
        (
            "discordapp_com_api_webhooks",
            "discordapp.com/api/webhooks",
            "file_content_contains",
            "Legacy Discord webhook exfiltration.",
        ),
        (
            "telegram_bot_exfil",
            "api.telegram.org/bot + /send",
            "file_content_contains",
            "Telegram Bot API credential exfiltration.",
        ),
        (
            "discord_token_leveldb",
            "Local Storage\\leveldb",
            "file_content_contains",
            "Discord/Browser Local Storage LevelDB token harvesting.",
        ),
        (
            "browser_login_data_stealer",
            "User Data\\Default\\Login Data",
            "file_content_contains",
            "Chromium browser SQLite password vault access.",
        ),
        (
            "powershell_encoded_dropper",
            "powershell -enc",
            "file_content_contains",
            "Encoded PowerShell dropper payload.",
        ),
        (
            "powershell_hidden_window",
            "powershell -w hidden",
            "file_content_contains",
            "Hidden PowerShell execution.",
        ),
        (
            "powershell_webclient_downloadstring",
            "Net.WebClient + DownloadString(",
            "file_content_contains",
            "Compound: .NET WebClient instantiated to download remote payload.",
        ),
        (
            "powershell_downloadstring_invoke",
            "DownloadString( + Invoke-Expression",
            "file_content_contains",
            "Compound: .NET WebClient DownloadString piped to Invoke-Expression.",
        ),
        (
            "mshta_remote_dropper",
            "mshta + http",
            "file_content_contains",
            "Compound: Remote HTA execution via mshta.",
        ),
        (
            "regsvr32_scrobj_squiblydoo",
            "regsvr32 + scrobj.dll",
            "file_content_contains",
            "Compound: Regsvr32 remote scriptlet proxy execution.",
        ),
        (
            "subprocess_popen_powershell",
            "subprocess.Popen( + powershell",
            "file_content_contains",
            "Compound: Spawns PowerShell via subprocess.Popen.",
        ),
        (
            "os_system_powershell",
            "os.system( + powershell",
            "file_content_contains",
            "Compound: Executes PowerShell via os.system.",
        ),
        (
            "os_system_cmd_dropper",
            "os.system( + cmd.exe /c",
            "file_content_contains",
            "Compound: Executes command-prompt chain via os.system.",
        ),
        (
            "b64decode_exec_chain",
            "base64.b64decode( + exec(",
            "file_content_contains",
            "Compound: Base64 payload decode and dynamic exec.",
        ),
        (
            "import_os_system_obfuscated",
            "__import__('os') + system(",
            "file_content_contains",
            "Compound: Obfuscated __import__('os') with system().",
        ),
        ("grabber_py", "grabber.py", "file_name_exact", ""),
        ("stealer_exe", "stealer.exe", "file_name_exact", ""),
        ("_vbs", ".vbs", "file_extension", "VBScript executable payload inside mod archive."),
        ("_vbe", ".vbe", "file_extension", "Encoded VBScript executable payload inside mod archive."),
        ("_hta", ".hta", "file_extension", "HTML Application executable payload inside mod archive."),
        ("_scr", ".scr", "file_extension", "Screensaver executable binary inside mod archive."),
        ("_pif", ".pif", "file_extension", "Program Information File executable dropper inside mod archive."),
        ("_cpl", ".cpl", "file_extension", "Windows Control Panel DLL executable dropper inside mod archive."),
        ("_jse", ".jse", "file_extension", "Encoded JScript executable payload inside mod archive."),
        ("_wsf", ".wsf", "file_extension", "Windows Script File executable payload inside mod archive."),
    ];

    let defaults: Vec<HeuristicSignature> = default_specs
        .into_iter()
        .map(|(id, signature, match_type, notes)| HeuristicSignature {
            id: id.into(),
            signature: signature.into(),
            match_type: match_type.into(),
            severity: "malware".into(),
            source: "system".into(),
            enabled: true,
            created_by: "system".into(),
            created_at: now_str.clone(),
            notes: notes.into(),
        })
        .collect();

    let _ = save_heuristic_signatures(vault_path, defaults.clone());

    Ok(defaults)
}

#[tauri::command(async)]
pub fn save_heuristic_signatures(
    vault_path: String,
    signatures: Vec<HeuristicSignature>,
) -> Result<(), String> {
    let (clean_sigs, _) = sanitize_heuristic_signatures(signatures);
    if let Some((existing_str, _)) = crate::utils::get_vault_kv(&vault_path, "malware_signatures") {
        if let Ok(existing_sigs) = serde_json::from_str::<Vec<HeuristicSignature>>(&existing_str) {
            if existing_sigs.len() == clean_sigs.len()
                && compute_signatures_version(&existing_sigs)
                    == compute_signatures_version(&clean_sigs)
            {
                return Ok(());
            }
        }
    }
    if let Ok(content) = serde_json::to_string_pretty(&clean_sigs) {
        crate::utils::set_vault_kv(&vault_path, "malware_signatures", &content);
        return Ok(());
    }
    Err("Failed to save heuristic signatures".into())
}

static LAST_WORKBENCH_SAVE_MS: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, u64>>,
> = std::sync::OnceLock::new();

fn normalize_history_path_key(path: &str) -> String {
    path.trim().replace('\\', "/").to_lowercase()
}

pub fn mark_workbench_save(path: &str) {
    let now_ms = crate::utils::current_epoch_ms();
    let map_mutex =
        LAST_WORKBENCH_SAVE_MS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(mut map) = map_mutex.lock() {
        map.insert(normalize_history_path_key(path), now_ms);
        if let Some(fname) = std::path::Path::new(path).file_name().and_then(|n| n.to_str()) {
            map.insert(fname.to_lowercase(), now_ms);
        }
    }
}

pub fn was_recently_saved_by_workbench(path: &str, window_ms: u64) -> bool {
    let now_ms = crate::utils::current_epoch_ms();
    let map_mutex =
        LAST_WORKBENCH_SAVE_MS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(map) = map_mutex.lock() {
        let key = normalize_history_path_key(path);
        if let Some(&saved_ms) = map.get(&key) {
            if now_ms.saturating_sub(saved_ms) < window_ms {
                return true;
            }
        }
        if let Some(fname) = std::path::Path::new(path).file_name().and_then(|n| n.to_str()) {
            if let Some(&saved_ms) = map.get(&fname.to_lowercase()) {
                if now_ms.saturating_sub(saved_ms) < window_ms {
                    return true;
                }
            }
        }
    }
    false
}

fn sha256_path_key_hex(input: &str) -> String {
    use sha2::Digest;
    hex::encode(sha2::Sha256::digest(input.as_bytes()))
}

fn get_file_history_dir(app: &tauri::AppHandle, path: &str) -> Option<PathBuf> {
    use tauri::Manager;
    let app_dir = app.path().app_data_dir().ok()?;
    let path_hash = sha256_path_key_hex(path);
    Some(app_dir.join("file_history").join(path_hash))
}

fn get_candidate_history_dirs(app: &tauri::AppHandle, path: &str) -> Vec<PathBuf> {
    use tauri::Manager;
    let Ok(app_dir) = app.path().app_data_dir() else {
        return Vec::new();
    };
    let base = app_dir.join("file_history");
    let mut dirs = Vec::new();
    let mut push_unique = |hash_input: &str| {
        let h = sha256_path_key_hex(hash_input);
        let p = base.join(h);
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    };
    push_unique(path);
    push_unique(&path.replace('/', "\\"));
    push_unique(&path.replace('\\', "/"));
    push_unique(&normalize_history_path_key(path));
    dirs
}

fn enforce_file_history_retention(
    file_history_dir: &std::path::Path,
    max_copies: usize,
    max_size_bytes: u64,
) {
    use std::time::SystemTime;
    if let Ok(entries) = std::fs::read_dir(file_history_dir) {
        let mut all_files = Vec::new();
        for p in entries
            .flatten()
            .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("json"))
        {
            let path = p.path();
            let is_pinned = std::fs::read_to_string(&path)
                .ok()
                .and_then(|content| serde_json::from_str::<HistoryEntry>(&content).ok())
                .map(|h| h.pinned.unwrap_or(false))
                .unwrap_or(false);

            let size = path.metadata().map(|m| m.len()).unwrap_or(0);
            let modified = path
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            all_files.push((path, is_pinned, size, modified));
        }

        all_files.sort_by_key(|f| f.3);

        let mut unpinned_count = all_files.iter().filter(|f| !f.1).count();
        let mut unpinned_size: u64 = all_files.iter().filter(|f| !f.1).map(|f| f.2).sum();

        for (path, is_pinned, size, _) in all_files {
            if unpinned_count <= max_copies && unpinned_size <= max_size_bytes {
                break;
            }
            if !is_pinned && std::fs::remove_file(&path).is_ok() {
                unpinned_count = unpinned_count.saturating_sub(1);
                unpinned_size = unpinned_size.saturating_sub(size);
            }
        }
    }
}

pub fn record_in_game_config_snapshot(
    app: &tauri::AppHandle,
    path: &str,
    prior_content: Option<&str>,
    new_content: &str,
) -> Option<u64> {
    use std::time::{SystemTime, UNIX_EPOCH};
    use tauri::Emitter;

    if new_content.trim().is_empty() {
        return None;
    }

    let config = get_saved_coordinates();
    let max_copies = config.timeline_retention_copies.unwrap_or(50) as usize;
    let max_size_bytes = config.timeline_retention_size_mb.unwrap_or(100) as u64 * 1024 * 1024;
    if max_copies == 0 {
        return None;
    }

    let existing_history = get_file_history(app.clone(), path.to_string()).unwrap_or_default();
    if let Some(latest) = existing_history.iter().max_by_key(|h| h.timestamp) {
        if latest.content == new_content {
            return None;
        }
    }

    let file_history_dir = get_file_history_dir(app, path)?;
    std::fs::create_dir_all(&file_history_dir).unwrap_or_default();

    let mut timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    if let Some(max_existing_ts) = existing_history.iter().map(|h| h.timestamp).max() {
        if timestamp <= max_existing_ts {
            timestamp = max_existing_ts + 1;
        }
    }

    // If no snapshots exist yet and we have the pre-game baseline content, record it first so the user can diff against it
    if existing_history.is_empty() {
        if let Some(prior) = prior_content {
            if !prior.trim().is_empty() && prior != new_content {
                let baseline_ts = timestamp.saturating_sub(1);
                let baseline_file = file_history_dir.join(format!("{}.json", baseline_ts));
                let baseline_entry = HistoryEntry {
                    timestamp: baseline_ts,
                    content: prior.to_string(),
                    pinned: Some(false),
                    name: Some("[Pre-Game Baseline]".to_string()),
                };
                if let Ok(json) = serde_json::to_string(&baseline_entry) {
                    let _ = std::fs::write(&baseline_file, json);
                }
            }
        }
    }

    let history_file = file_history_dir.join(format!("{}.json", timestamp));
    let entry = HistoryEntry {
        timestamp,
        content: new_content.to_string(),
        pinned: Some(false),
        name: Some("[In-Game Engine Edit]".to_string()),
    };

    if let Ok(json) = serde_json::to_string(&entry) {
        let _ = std::fs::write(&history_file, json);
    }

    enforce_file_history_retention(&file_history_dir, max_copies, max_size_bytes);

    let file_name = std::path::Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();

    let _ = app.emit(
        "workbench_config_intercepted",
        serde_json::json!({
            "path": path,
            "file_name": file_name,
            "timestamp": timestamp,
            "source": "in_game",
        }),
    );

    Some(timestamp)
}

fn update_history_entry<F>(
    app: &tauri::AppHandle,
    path: &str,
    timestamp: u64,
    mut mutate: F,
    err_msg: &str,
) -> Result<(), String>
where
    F: FnMut(&mut HistoryEntry),
{
    for file_history_dir in get_candidate_history_dirs(app, path) {
        let history_file = file_history_dir.join(format!("{}.json", timestamp));
        if let Ok(content) = std::fs::read_to_string(&history_file) {
            if let Ok(mut h) = serde_json::from_str::<HistoryEntry>(&content) {
                mutate(&mut h);
                if let Ok(json) = serde_json::to_string(&h) {
                    if std::fs::write(&history_file, json).is_ok() {
                        return Ok(());
                    }
                }
            }
        }
    }
    Err(err_msg.into())
}

#[tauri::command(async)]
pub fn save_file_with_history(
    app: tauri::AppHandle,
    path: String,
    content: String,
) -> Result<String, String> {
    use std::time::{SystemTime, UNIX_EPOCH};

    let target = std::path::Path::new(&path);
    if !crate::utils::is_safe_user_file_path(target) {
        return Err("Blocked: Refusing to write to protected system path.".into());
    }
    let config = get_saved_coordinates();
    let allowed = crate::utils::get_allowed_config_roots(&config);
    if allowed.is_empty() {
        return Err("Blocked: No configured workspace roots to validate file write.".into());
    }
    crate::utils::ensure_strict_descendant_of_roots(target, &allowed)?;

    let prior_disk_content = std::fs::read_to_string(target).ok();
    mark_workbench_save(&path);
    crate::utils::atomic_write_bytes(target, content.as_bytes())
        .map_err(|e| format!("Failed to save file: {}", e))?;

    if let Some(file_history_dir) = get_file_history_dir(&app, &path) {
        let config = get_saved_coordinates();
        let max_copies = config.timeline_retention_copies.unwrap_or(50) as usize;
        let max_size_bytes = config.timeline_retention_size_mb.unwrap_or(100) as u64 * 1024 * 1024;

        if max_copies == 0 {
            return Ok("Saved without history".into());
        }

        let existing_history = get_file_history(app.clone(), path.clone()).unwrap_or_default();
        std::fs::create_dir_all(&file_history_dir).unwrap_or_default();

        let mut timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        if let Some(max_existing_ts) = existing_history.iter().map(|h| h.timestamp).max() {
            if timestamp <= max_existing_ts {
                timestamp = max_existing_ts + 1;
            }
        }

        if existing_history.is_empty() {
            if let Some(prior) = prior_disk_content.as_deref() {
                if !prior.trim().is_empty() && prior != content {
                    let baseline_ts = timestamp.saturating_sub(1);
                    let baseline_file = file_history_dir.join(format!("{}.json", baseline_ts));
                    let baseline_entry = HistoryEntry {
                        timestamp: baseline_ts,
                        content: prior.to_string(),
                        pinned: Some(false),
                        name: Some("[Pre-Game Baseline]".to_string()),
                    };
                    if let Ok(json) = serde_json::to_string(&baseline_entry) {
                        let _ = std::fs::write(&baseline_file, json);
                    }
                }
            }
        }

        let history_file = file_history_dir.join(format!("{}.json", timestamp));
        let entry = HistoryEntry {
            timestamp,
            content,
            pinned: Some(false),
            name: None,
        };

        if let Ok(json) = serde_json::to_string(&entry) {
            let _ = std::fs::write(&history_file, json);
        }

        enforce_file_history_retention(&file_history_dir, max_copies, max_size_bytes);
    }

    Ok("Saved successfully".into())
}

#[tauri::command(async)]
pub fn save_file_silently(path: String, content: String) -> Result<String, String> {
    let target = std::path::Path::new(&path);
    if !crate::utils::is_safe_user_file_path(target) {
        return Err("Blocked: Refusing to write to protected system path.".into());
    }
    let config = get_saved_coordinates();
    let allowed = crate::utils::get_allowed_config_roots(&config);
    if allowed.is_empty() {
        return Err("Blocked: No configured workspace roots to validate file write.".into());
    }
    crate::utils::ensure_strict_descendant_of_roots(target, &allowed)?;
    mark_workbench_save(&path);
    crate::utils::atomic_write_bytes(target, content.as_bytes())
        .map_err(|e| format!("Failed to save file: {}", e))?;
    Ok("Saved successfully".into())
}

#[tauri::command(async)]
pub fn get_file_history(app: tauri::AppHandle, path: String) -> Result<Vec<HistoryEntry>, String> {
    let mut history = Vec::new();
    let mut seen_timestamps = std::collections::HashSet::new();

    for file_history_dir in get_candidate_history_dirs(&app, &path) {
        if file_history_dir.exists() {
            if let Ok(entries) = std::fs::read_dir(file_history_dir) {
                for entry in entries.flatten() {
                    if let Ok(content) = std::fs::read_to_string(entry.path()) {
                        if let Ok(h) = serde_json::from_str::<HistoryEntry>(&content) {
                            if seen_timestamps.insert(h.timestamp) {
                                history.push(h);
                            }
                        }
                    }
                }
            }
        }
    }

    history.sort_by(|a, b| {
        let a_pinned = a.pinned.unwrap_or(false);
        let b_pinned = b.pinned.unwrap_or(false);
        if a_pinned != b_pinned {
            b_pinned.cmp(&a_pinned)
        } else {
            b.timestamp.cmp(&a.timestamp)
        }
    });
    Ok(history)
}

#[tauri::command(async)]
pub fn toggle_pin_version(
    app: tauri::AppHandle,
    path: String,
    timestamp: u64,
    pinned: bool,
) -> Result<(), String> {
    update_history_entry(
        &app,
        &path,
        timestamp,
        |h| h.pinned = Some(pinned),
        "Failed to update pin status",
    )
}

#[tauri::command(async)]
pub fn delete_version(app: tauri::AppHandle, path: String, timestamp: u64) -> Result<(), String> {
    let mut deleted = false;
    for file_history_dir in get_candidate_history_dirs(&app, &path) {
        let history_file = file_history_dir.join(format!("{}.json", timestamp));
        if history_file.exists() {
            if std::fs::remove_file(history_file).is_ok() {
                deleted = true;
            }
        }
    }
    if deleted {
        Ok(())
    } else {
        Err("Failed to delete version".into())
    }
}

#[tauri::command(async)]
pub fn rename_version(
    app: tauri::AppHandle,
    path: String,
    timestamp: u64,
    name: String,
) -> Result<(), String> {
    update_history_entry(
        &app,
        &path,
        timestamp,
        |h| h.name = Some(name.clone()),
        "Failed to rename version",
    )
}

#[tauri::command]
pub async fn rename_file_with_history(
    app: tauri::AppHandle,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let old_target = std::path::Path::new(&old_path);
        let new_target = std::path::Path::new(&new_path);
        if !crate::utils::is_safe_user_file_path(old_target)
            || !crate::utils::is_safe_user_file_path(new_target)
        {
            return Err("Blocked: Refusing to rename protected system path.".into());
        }
        let config = get_saved_coordinates();
        let allowed = crate::utils::get_allowed_config_roots(&config);
        if allowed.is_empty() {
            return Err("Blocked: No configured workspace roots to validate rename.".into());
        }
        let resolved_old = crate::utils::ensure_strict_descendant_of_roots(old_target, &allowed)?;
        crate::utils::ensure_strict_descendant_of_roots(new_target, &allowed)?;

        let new_leaf = new_target
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "Invalid destination filename.".to_string())?;
        if !crate::utils::is_safe_single_node_component(new_leaf) {
            return Err("Invalid destination filename.".into());
        }
        if new_target.exists()
            && resolved_old
                != crate::utils::resolve_canonical_target(new_target)
                    .unwrap_or_else(|_| new_target.to_path_buf())
        {
            return Err("Destination file already exists.".into());
        }
        if let Some(parent) = new_target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        fs::rename(&resolved_old, new_target)
            .map_err(|e| format!("Failed to rename file: {}", e))?;

        if let (Some(old_hist), Some(new_hist)) = (
            get_file_history_dir(&app, &old_path),
            get_file_history_dir(&app, &new_path),
        ) {
            if old_hist.exists() && old_hist != new_hist && !new_hist.exists() {
                if let Some(parent) = new_hist.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                let _ = fs::rename(&old_hist, &new_hist);
            }
        }

        Ok(new_target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod version_ripper_tests {
    use super::*;

    struct TempTestDir(PathBuf);
    impl TempTestDir {
        fn new(suffix: &str) -> Self {
            let p = std::env::temp_dir().join(format!(
                "sanctuary_ver_test_{}_{}",
                suffix,
                uuid::Uuid::new_v4()
            ));
            let _ = fs::create_dir_all(&p);
            Self(p)
        }
    }
    impl Drop for TempTestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn base_schema_with_ver(ve: crate::schema::VersionExtraction) -> crate::schema::GameSchema {
        let mut schema = crate::schema::GameSchema::default();
        schema.version_extraction = Some(ve);
        schema
    }

    #[test]
    fn test_ini_and_json_key_priority() {
        let tmp = TempTestDir::new("ini_json");
        let cfg_path = tmp.0.join("engine.ini");
        fs::write(&cfg_path, "[Build]\nEngineVersion = 2.14.9\n").unwrap();

        let schema_ini = Some(base_schema_with_ver(crate::schema::VersionExtraction {
            method: Some("ini_key".into()),
            relative_path: "engine.ini".into(),
            line_prefix: "EngineVersion".into(),
            ..Default::default()
        }));
        let res_ini = rip_game_version_with_schema_and_docs(
            &tmp.0.to_string_lossy(),
            None,
            &schema_ini,
        )
        .unwrap();
        assert_eq!(res_ini, "2.14.9");

        let json_path = tmp.0.join("manifest.json");
        fs::write(&json_path, r#"{"meta":{"gameVersion":"v4.7.210-rc1"}}"#).unwrap();
        let schema_json = Some(base_schema_with_ver(crate::schema::VersionExtraction {
            method: Some("json_key".into()),
            relative_path: "manifest.json".into(),
            json_key: Some("meta.gameVersion".into()),
            ..Default::default()
        }));
        let res_json = rip_game_version_with_schema_and_docs(
            &tmp.0.to_string_lossy(),
            None,
            &schema_json,
        )
        .unwrap();
        assert_eq!(res_json, "4.7.210-rc1");
    }

    #[test]
    fn test_binary_prefixed_docs_version_and_fallbacks() {
        let game_dir = TempTestDir::new("bin_game");
        let docs_dir = TempTestDir::new("bin_docs");
        let ver_bin = docs_dir.0.join("EngineVersion.dat");
        // Length-prefixed UTF-8 string preceded by arbitrary non-UTF8 header bytes
        let mut payload = vec![0xFFu8, 0x00, 0x11, 0x80];
        payload.extend_from_slice(b"1.108.329.1020");
        fs::write(&ver_bin, payload).unwrap();

        let schema = Some(base_schema_with_ver(crate::schema::VersionExtraction {
            method: Some("plain_text".into()),
            relative_path: "missing_primary.txt".into(),
            fallback_paths: Some(vec!["EngineVersion.dat".into()]),
            ..Default::default()
        }));

        let res = rip_game_version_with_schema_and_docs(
            &game_dir.0.to_string_lossy(),
            Some(&docs_dir.0.to_string_lossy()),
            &schema,
        )
        .unwrap();
        assert_eq!(res, "1.108.329.1020");
    }

    #[test]
    fn test_xml_tag_and_regex_extraction() {
        let tmp = TempTestDir::new("xml_regex");
        fs::write(
            tmp.0.join("BuildInfo.xml"),
            "<Root><AppVersion>3.6.18</AppVersion></Root>",
        )
        .unwrap();
        fs::write(
            tmp.0.join("revision.log"),
            "Initializing Runtime Rev: build 9.12.4-hotfix (win64)",
        )
        .unwrap();

        let schema_xml = Some(base_schema_with_ver(crate::schema::VersionExtraction {
            method: Some("xml_tag".into()),
            relative_path: "BuildInfo.xml".into(),
            xml_tag: Some("AppVersion".into()),
            ..Default::default()
        }));
        assert_eq!(
            rip_game_version_with_schema_and_docs(&tmp.0.to_string_lossy(), None, &schema_xml)
                .unwrap(),
            "3.6.18"
        );

        let schema_re = Some(base_schema_with_ver(crate::schema::VersionExtraction {
            method: Some("regex".into()),
            relative_path: "revision.log".into(),
            regex_pattern: Some(r"build\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9]+)?)".into()),
            ..Default::default()
        }));
        assert_eq!(
            rip_game_version_with_schema_and_docs(&tmp.0.to_string_lossy(), None, &schema_re)
                .unwrap(),
            "9.12.4-hotfix"
        );
    }

    #[test]
    fn test_unreal_and_steam_appmanifest_fallbacks() {
        let unreal_dir = TempTestDir::new("unreal");
        fs::create_dir_all(unreal_dir.0.join("Engine").join("Build")).unwrap();
        fs::write(
            unreal_dir.0.join("Engine").join("Build").join("Build.version"),
            r#"{"MajorVersion":5,"MinorVersion":4,"PatchVersion":2,"Changelist":33043543}"#,
        )
        .unwrap();
        // Zero hardcoded engine paths when no schema declares fallback_paths
        assert!(rip_game_version_with_schema_and_docs(
            &unreal_dir.0.to_string_lossy(),
            None,
            &None,
        )
        .is_err());

        let unreal_schema = Some(base_schema_with_ver(crate::schema::VersionExtraction {
            fallback_paths: Some(vec!["Engine/Build/Build.version".into()]),
            ..Default::default()
        }));
        let res_unreal = rip_game_version_with_schema_and_docs(
            &unreal_dir.0.to_string_lossy(),
            None,
            &unreal_schema,
        )
        .unwrap();
        assert_eq!(res_unreal, "5.4.2.33043543");

        let steam_root = TempTestDir::new("steamapps");
        let steamapps = steam_root.0.join("steamapps");
        let game_dir = steamapps.join("common").join("SampleGame");
        fs::create_dir_all(&game_dir).unwrap();
        fs::write(
            steamapps.join("appmanifest_1091500.acf"),
            "\"AppState\"\n{\n\t\"appid\"\t\t\"1091500\"\n\t\"buildid\"\t\t\"16842109\"\n}\n",
        )
        .unwrap();
        let mut steam_schema = crate::schema::GameSchema::default();
        steam_schema.steam_app_id = Some("1091500".into());
        let res_steam = rip_game_version_with_schema_and_docs(
            &game_dir.to_string_lossy(),
            None,
            &Some(steam_schema),
        )
        .unwrap();
        assert_eq!(res_steam, "build.16842109");
    }

    #[test]
    fn test_offline_rip_drm_xbox_gog_epic_silent_hotfix_and_pending_update_radar() {
        // 1. Xbox / Game Pass DRM-wrapped binary (unreadable non-PE dummy exe) falls back to MicrosoftGame.config / AppxManifest.xml
        let xbox_dir = TempTestDir::new("xbox_drm");
        fs::write(xbox_dir.0.join("GameRoot.exe"), b"\x00\xFE\xED\xFAencrypted_drm_blob").unwrap();
        fs::write(
            xbox_dir.0.join("MicrosoftGame.config"),
            r#"<?xml version="1.0" encoding="utf-8"?><Game configVersion="1"><Identity Name="Studio.Sample" Publisher="CN=Studio" Version="1.42.880.2" /></Game>"#,
        )
        .unwrap();
        let mut xbox_schema = crate::schema::GameSchema::default();
        xbox_schema.executable_names = vec!["GameRoot.exe".into()];
        let xbox_ver = rip_game_version_with_schema_and_docs(
            &xbox_dir.0.to_string_lossy(),
            None,
            &Some(xbox_schema.clone()),
        )
        .unwrap();
        assert_eq!(xbox_ver, "1.42.880.2");

        // 2. GOG offline manifest fallback + Silent Hotfix Build Fingerprint change without version bump
        let gog_dir = TempTestDir::new("gog_hotfix");
        let gog_dll = gog_dir.0.join("EngineCore.dll");
        fs::write(&gog_dll, b"engine_binary_v1_payload_bytes").unwrap();
        fs::write(
            gog_dir.0.join("goggame-1984001.info"),
            r#"{"gameId":"1984001","version":"2.3.0","buildId":"5519201"}"#,
        )
        .unwrap();
        let rep_before = inspect_local_game_build_rip_sync(
            &gog_dir.0.to_string_lossy(),
            None,
            None,
            &None,
            None,
        )
        .unwrap();
        assert_eq!(rep_before.game_version, "2.3.0");
        assert_eq!(rep_before.storefront.as_deref(), Some("gog"));
        assert!(rep_before.build_fingerprint.starts_with("rip1:"));

        // Simulate a silent hotfix modifying EngineCore.dll while version string stays "2.3.0"
        fs::write(&gog_dll, b"engine_binary_v1_hotfix_patched_bytes_new").unwrap();
        let rep_after = inspect_local_game_build_rip_sync(
            &gog_dir.0.to_string_lossy(),
            None,
            None,
            &None,
            None,
        )
        .unwrap();
        assert_eq!(rep_after.game_version, "2.3.0");
        assert_ne!(rep_before.build_fingerprint, rep_after.build_fingerprint);

        // 3. Offline Pending Steam Update + Pre-Breakage Staged File Warning (matched by installdir with zero hardcoded AppID!)
        let steam_root = TempTestDir::new("steam_pending");
        let vault_dir = TempTestDir::new("steam_vault");
        let steamapps = steam_root.0.join("steamapps");
        let game_dir = steamapps.join("common").join("ModularEngine");
        fs::create_dir_all(game_dir.join("bin")).unwrap();
        fs::write(game_dir.join("bin").join("GameApp.exe"), b"vanilla_exe_bytes").unwrap();
        fs::write(game_dir.join("version.txt"), "1.9.0\n").unwrap();

        // Simulate a deployed Sanctuary route hook at `bin/dxgi.dll`
        let routed_hook = game_dir.join("bin").join("dxgi.dll");
        fs::write(&routed_hook, b"mod_hook_dll").unwrap();
        let routed_json = serde_json::json!([{
            "target_path": routed_hook.to_string_lossy(),
            "backup_path": serde_json::Value::Null,
            "source_path": vault_dir.0.join("Mods/Hook/dxgi.dll").to_string_lossy()
        }]);
        crate::utils::set_vault_kv(
            &vault_dir.0.to_string_lossy(),
            "routed_links",
            &routed_json.to_string(),
        );

        // Stage incoming Steam update (`StateFlags = "6"` = Installed + Update Required) touching `bin/dxgi.dll`
        let stage_file = steamapps
            .join("downloading")
            .join("777000")
            .join("bin")
            .join("dxgi.dll");
        fs::create_dir_all(stage_file.parent().unwrap()).unwrap();
        fs::write(&stage_file, b"incoming_steam_patch_dll").unwrap();
        fs::write(
            steamapps.join("appmanifest_777000.acf"),
            "\"AppState\"\n{\n\t\"appid\"\t\t\"777000\"\n\t\"installdir\"\t\t\"ModularEngine\"\n\t\"StateFlags\"\t\t\"6\"\n\t\"buildid\"\t\t\"1001\"\n\t\"TargetBuildID\"\t\t\"1002\"\n\t\"BytesToDownload\"\t\t\"40960\"\n\t\"BytesDownloaded\"\t\t\"10240\"\n\t\"InstalledDepots\"\n\t{\n\t\t\"777001\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"8899001122\"\n\t\t}\n\t}\n}\n",
        )
        .unwrap();

        let steam_rep = inspect_local_game_build_rip_sync(
            &game_dir.to_string_lossy(),
            None,
            Some(&vault_dir.0.to_string_lossy()),
            &None,
            None,
        )
        .unwrap();
        assert_eq!(steam_rep.game_version, "1.9.0");
        assert_eq!(
            steam_rep.depot_manifests,
            vec![("777001".to_string(), "8899001122".to_string())]
        );
        let pending = steam_rep.pending_update.expect("Expected pending update");
        assert!(pending.update_pending);
        assert_eq!(pending.at_risk_deployed_files, vec!["bin/dxgi.dll".to_string()]);

        // 4. Clean Vanilla File Baseline Capture & Drift Verification (excluding deployed mod hook!)
        let base_captured = capture_or_verify_vanilla_baseline_sync(
            &game_dir.to_string_lossy(),
            &vault_dir.0.to_string_lossy(),
            None,
            &None,
            false,
        )
        .unwrap();
        assert_eq!(base_captured.status, "captured");
        assert_eq!(base_captured.tracked_vanilla_files, 2); // GameApp.exe + version.txt (routed dxgi.dll excluded!)

        let base_clean = capture_or_verify_vanilla_baseline_sync(
            &game_dir.to_string_lossy(),
            &vault_dir.0.to_string_lossy(),
            None,
            &None,
            false,
        )
        .unwrap();
        assert_eq!(base_clean.status, "verified_clean");

        // Drop an external tool output file and corrupt a vanilla file -> detected 100% offline
        fs::write(game_dir.join("bin").join("ExternalPatcherOut.bin"), b"generated").unwrap();
        let base_drift = capture_or_verify_vanilla_baseline_sync(
            &game_dir.to_string_lossy(),
            &vault_dir.0.to_string_lossy(),
            None,
            &None,
            false,
        )
        .unwrap();
        assert_eq!(base_drift.status, "drift_detected");
        assert_eq!(
            base_drift.untracked_non_vanilla_files,
            vec!["bin/externalpatcherout.bin".to_string()]
        );
    }

    #[test]
    fn test_universal_schema_driven_dlc_scanner() {
        // 1. Extension-based DLC modules in dlc_subdirs without dlc_folder_prefixes
        let ext_root = TempTestDir::new("dlc_ext_only");
        let content_dir = ext_root.0.join("Modules");
        fs::create_dir_all(&content_dir).unwrap();
        fs::write(content_dir.join("CoreEngine.modpack"), b"base").unwrap();
        fs::write(content_dir.join("Northlands.modpack"), b"dlc1").unwrap();
        fs::write(content_dir.join("Sunken Isles.modpack"), b"dlc2").unwrap();

        let mut ext_schema = crate::schema::GameSchema::default();
        ext_schema.game_id = "modular_sample".into();
        ext_schema.executable_names = vec!["CoreEngine.exe".into()];
        ext_schema.dlc_subdirs = Some(vec!["Modules".into()]);
        ext_schema.dlc_file_extensions = Some(vec![".modpack".into()]);

        // With empty known_dlc_ids: excludes base engine stem CoreEngine, detects Northlands & Sunken Isles
        let detected_no_known =
            scan_installed_dlc_sync(&ext_root.0.to_string_lossy(), &Some(ext_schema.clone()), None);
        assert_eq!(
            detected_no_known,
            vec!["NORTHLANDS".to_string(), "SUNKEN ISLES".to_string()]
        );

        // With known_dlc_ids: matches case-insensitively and across stripped spaces/underscores
        let known = vec!["NORTHLANDS".to_string(), "SUNKEN_ISLES".to_string()];
        let detected_with_known = scan_installed_dlc_sync(
            &ext_root.0.to_string_lossy(),
            &Some(ext_schema),
            Some(&known),
        );
        assert_eq!(
            detected_with_known,
            vec!["NORTHLANDS".to_string(), "SUNKEN_ISLES".to_string()]
        );

        // 2. Storefront manifests (GOG goggame-*.info, Steam InstalledDepots, __Installer XML) + direct folder match
        let store_env = TempTestDir::new("dlc_storefronts");
        let steamapps = store_env.0.join("steamapps");
        let game_dir = steamapps.join("common").join("SampleTitle");
        fs::create_dir_all(game_dir.join("Addons").join("expansion-alpha")).unwrap();
        fs::create_dir_all(game_dir.join("__Installer")).unwrap();
        fs::write(
            game_dir.join("goggame-990011.info"),
            r#"{"gameId":"990011","rootGameId":"990000"}"#,
        )
        .unwrap();
        fs::write(
            steamapps.join("appmanifest_880000.acf"),
            "\"AppState\"\n{\n\t\"appid\"\t\t\"880000\"\n\t\"installdir\"\t\t\"SampleTitle\"\n\t\"InstalledDepots\"\n\t{\n\t\t\"880055\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"123456\"\n\t\t}\n\t}\n}\n",
        )
        .unwrap();
        fs::write(
            game_dir.join("__Installer").join("entitlements.xml"),
            "<Entitlements><Pack id=\"PACK_OMEGA\" /></Entitlements>",
        )
        .unwrap();

        let mut store_schema = crate::schema::GameSchema::default();
        store_schema.dlc_subdirs = Some(vec!["Addons".into()]);
        let store_known = vec![
            "EXPANSION_ALPHA".to_string(),
            "990011".to_string(),
            "880055".to_string(),
            "PACK_OMEGA".to_string(),
            "UNINSTALLED_PACK".to_string(),
        ];
        let store_detected = scan_installed_dlc_sync(
            &game_dir.to_string_lossy(),
            &Some(store_schema),
            Some(&store_known),
        );
        assert_eq!(
            store_detected,
            vec![
                "880055".to_string(),
                "990011".to_string(),
                "EXPANSION_ALPHA".to_string(),
                "PACK_OMEGA".to_string(),
            ]
        );
    }
}
