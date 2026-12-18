use super::archive_packager::{
    base64_encode_bytes, has_parent_dir_component, url_encode_component, EdgePushConfig,
};
use super::types::{
    get_http_client, get_large_transfer_http_client, parse_bounded_json,
    read_bounded_response_bytes, validate_safe_https_url, validate_safe_https_url_syntax,
    EdgeManifest, EDGE_USER_AGENT,
};
use crate::utils::{
    atomic_write_bytes, ensure_path_within_roots, ensure_strict_descendant_of_roots,
    get_vault_mods_lane, get_vault_root_dir, is_mods_dir, is_safe_vault_or_workspace_root,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SandboxPreflightIssue {
    pub code: String,
    pub severity: String, // "error" | "warning"
    pub rel_path: String,
    pub detail: String,
    pub auto_fixable: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SandboxReleasePreflightReport {
    pub ok: bool,
    pub resolved_dir: String,
    pub total_files: usize,
    pub module_files: usize,
    pub junk_files: usize,
    pub over_depth_files: usize,
    pub bytehound_clean: bool,
    pub signing_key_fingerprint: String,
    pub signing_pubkey_b64: String,
    pub issues: Vec<SandboxPreflightIssue>,
}

fn is_os_junk_filename(name_lower: &str) -> bool {
    matches!(name_lower, ".ds_store" | "thumbs.db" | "desktop.ini")
        || name_lower.starts_with("._")
}

pub(crate) fn resolve_sandbox_or_vault_mod_dir(
    vault_path: &str,
    sandbox_mod_name: &str,
) -> Result<(PathBuf, bool), String> {
    let vault_root = get_vault_root_dir(vault_path);
    if !is_safe_vault_or_workspace_root(&vault_root) {
        return Err("Refusing to inspect unsafe Vault path.".to_string());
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
    let _ = fs::create_dir_all(&dev_lane);
    let allowed_roots = vec![dev_lane.clone(), mods_lane.clone(), vault_root];

    let raw_input = Path::new(sandbox_mod_name.trim());
    if has_parent_dir_component(raw_input) {
        return Err("Invalid sandbox mod path: parent traversal ('..') is forbidden.".to_string());
    }

    let mut target = dev_lane.join(raw_input);
    let mut is_from_mods = false;
    if !target.exists() {
        let direct = PathBuf::from(sandbox_mod_name.trim());
        if direct.is_absolute() && direct.exists() {
            let checked = ensure_strict_descendant_of_roots(&direct, &allowed_roots)?;
            if let Ok(canon_mods) = ensure_path_within_roots(&mods_lane, &allowed_roots) {
                if crate::utils::path_is_within_root(&checked, &canon_mods) {
                    is_from_mods = true;
                }
            }
            target = checked;
        } else {
            let vault_cand = mods_lane.join(raw_input);
            if vault_cand.exists() {
                target = ensure_strict_descendant_of_roots(&vault_cand, &allowed_roots)?;
                is_from_mods = true;
            }
        }
    } else {
        target = ensure_strict_descendant_of_roots(&target, &allowed_roots)?;
    }

    if !target.exists() {
        return Err("Target Sandbox artifact folder or file was not found on disk.".to_string());
    }
    Ok((target, is_from_mods))
}

fn compute_allowed_max_depth(
    schema: &Option<crate::schema::GameSchema>,
    ext_with_dot_lower: &str,
) -> Option<u32> {
    let Some(ref gs) = schema else {
        return None;
    };
    let Some(ref constraints) = gs.constraints else {
        return None;
    };
    if let Some(ref by_ext) = constraints.max_depth_by_extension {
        if let Some(&d) = by_ext.get(ext_with_dot_lower) {
            return Some(d);
        }
        let no_dot = ext_with_dot_lower.trim_start_matches('.');
        if let Some(&d) = by_ext.get(no_dot) {
            return Some(d);
        }
    }
    constraints.max_folder_depth
}

fn collect_all_files_under(root: &Path) -> Vec<PathBuf> {
    if root.is_file() {
        return vec![root.to_path_buf()];
    }
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if let Ok(entries) = fs::read_dir(&dir) {
            let mut sorted: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
            sorted.sort();
            for p in sorted {
                if let Ok(ft) = fs::symlink_metadata(&p).map(|m| m.file_type()) {
                    if ft.is_symlink() {
                        continue;
                    }
                    if ft.is_dir() {
                        let dname_low = p
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        if dname_low.starts_with(".sanctuary") || dname_low == ".git" {
                            continue;
                        }
                        stack.push(p);
                    } else if ft.is_file() {
                        out.push(p);
                    }
                }
            }
        }
    }
    out.sort();
    out
}

#[tauri::command]
pub async fn inspect_sandbox_release_preflight(
    vault_path: String,
    sandbox_mod_name: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<SandboxReleasePreflightReport, String> {
    let game_schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        inspect_preflight_sync(&vault_path, &sandbox_mod_name, &game_schema)
    })
    .await
    .map_err(|e| format!("Preflight task join error: {}", e))?
}

pub(crate) fn inspect_preflight_sync(
    vault_path: &str,
    sandbox_mod_name: &str,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<SandboxReleasePreflightReport, String> {
    let (target_path, _) = resolve_sandbox_or_vault_mod_dir(vault_path, sandbox_mod_name)?;
    let key_info = super::manifest_signing::get_mason_signing_key_info()?;

    let heuristic_sigs =
        crate::commands::game_info::get_heuristic_signatures(vault_path.to_string())
            .unwrap_or_default();
    let compiled_sigs = crate::utils::CompiledSignatures::new(&heuristic_sigs);
    let supported_exts = crate::game_logic::get_supported_extensions(game_schema);

    let files = collect_all_files_under(&target_path);
    let mut total_files = 0usize;
    let mut module_files = 0usize;
    let mut junk_files = 0usize;
    let mut over_depth_files = 0usize;
    let mut bytehound_clean = true;
    let mut issues = Vec::new();

    for f in &files {
        let fname = f
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        let fname_low = fname.to_ascii_lowercase();
        if fname_low.starts_with(".sanctuary") || fname_low.contains(".tmp.") {
            continue;
        }
        let rel_str = if target_path.is_dir() {
            f.strip_prefix(&target_path)
                .unwrap_or(f)
                .to_string_lossy()
                .replace('\\', "/")
        } else {
            fname.to_string()
        };

        if is_os_junk_filename(&fname_low) || rel_str.contains("__MACOSX/") {
            junk_files += 1;
            issues.push(SandboxPreflightIssue {
                code: "OS_JUNK_FILE".to_string(),
                severity: "warning".to_string(),
                rel_path: rel_str,
                detail: "OS metadata junk file detected; safe to clean before packaging.".to_string(),
                auto_fixable: true,
            });
            continue;
        }

        // Skip previously exported release zips sitting in the sandbox folder
        if fname_low.ends_with(".zip") && target_path.is_dir() {
            continue;
        }

        total_files += 1;

        if let Some(threat) = crate::utils::check_heuristic_malware_detailed(f, &compiled_sigs) {
            bytehound_clean = false;
            issues.push(SandboxPreflightIssue {
                code: "BYTEHOUND_THREAT".to_string(),
                severity: "error".to_string(),
                rel_path: rel_str.clone(),
                detail: format!("Bytecode Hound flagged pattern: {}", threat.signature),
                auto_fixable: false,
            });
        }

        let ext_low = f
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{}", e.to_ascii_lowercase()))
            .unwrap_or_default();

        let is_mod_ext = supported_exts.is_empty()
            || supported_exts.iter().any(|se| se.eq_ignore_ascii_case(&ext_low))
            || crate::game_logic::is_script_extension(game_schema, &ext_low);
        if is_mod_ext {
            module_files += 1;
        }

        if target_path.is_dir() {
            let subfolder_depth = rel_str.matches('/').count() as u32;
            // Inside a mod folder itself, depth 0 = root of mod folder (1 level inside Game Mods/)
            // Compare relative nesting depth inside the package against schema max_folder_depth
            if let Some(max_d) = compute_allowed_max_depth(game_schema, &ext_low) {
                if subfolder_depth > max_d {
                    over_depth_files += 1;
                    issues.push(SandboxPreflightIssue {
                        code: "EXCEEDS_SCHEMA_DEPTH".to_string(),
                        severity: "warning".to_string(),
                        rel_path: rel_str,
                        detail: format!(
                            "Subfolder depth ({}) exceeds schema maximum ({}) for {}",
                            subfolder_depth,
                            max_d,
                            if ext_low.is_empty() { "file" } else { &ext_low }
                        ),
                        auto_fixable: true,
                    });
                }
            }
        }
    }

    if total_files == 0 {
        issues.push(SandboxPreflightIssue {
            code: "NO_EXPORTABLE_FILES".to_string(),
            severity: "error".to_string(),
            rel_path: String::new(),
            detail: "No exportable files were found in this Sandbox directory.".to_string(),
            auto_fixable: false,
        });
    }

    let has_blocking_error = issues.iter().any(|i| i.severity == "error");

    Ok(SandboxReleasePreflightReport {
        ok: !has_blocking_error && bytehound_clean && total_files > 0,
        resolved_dir: target_path.to_string_lossy().to_string(),
        total_files,
        module_files,
        junk_files,
        over_depth_files,
        bytehound_clean,
        signing_key_fingerprint: key_info.key_fingerprint,
        signing_pubkey_b64: key_info.public_key_b64,
        issues,
    })
}

#[tauri::command]
pub async fn autofix_sandbox_release_preflight(
    vault_path: String,
    sandbox_mod_name: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<SandboxReleasePreflightReport, String> {
    let game_schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        autofix_preflight_sync(&vault_path, &sandbox_mod_name, &game_schema)
    })
    .await
    .map_err(|e| format!("Autofix task join error: {}", e))?
}

pub(crate) fn autofix_preflight_sync(
    vault_path: &str,
    sandbox_mod_name: &str,
    game_schema: &Option<crate::schema::GameSchema>,
) -> Result<SandboxReleasePreflightReport, String> {
    let (target_path, is_from_mods) =
        resolve_sandbox_or_vault_mod_dir(vault_path, sandbox_mod_name)?;
    if is_from_mods {
        return Err(
            "Auto-Fix only modifies projects staged inside Dev/Sandbox (leaving Your Vault untouched)."
                .to_string(),
        );
    }

    if target_path.is_dir() {
        let macosx_dir = target_path.join("__MACOSX");
        if macosx_dir.is_dir() {
            let _ = fs::remove_dir_all(&macosx_dir);
        }

        let files = collect_all_files_under(&target_path);
        for f in files {
            let fname = f
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let fname_low = fname.to_ascii_lowercase();
            if is_os_junk_filename(&fname_low) {
                let _ = fs::remove_file(&f);
                continue;
            }
            if fname_low.starts_with(".sanctuary") || fname_low.ends_with(".zip") {
                continue;
            }

            let rel_str = f
                .strip_prefix(&target_path)
                .unwrap_or(&f)
                .to_string_lossy()
                .replace('\\', "/");
            let subfolder_depth = rel_str.matches('/').count() as u32;
            let ext_low = f
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e.to_ascii_lowercase()))
                .unwrap_or_default();

            if let Some(max_d) = compute_allowed_max_depth(game_schema, &ext_low) {
                if subfolder_depth > max_d {
                    let parts: Vec<&str> = rel_str.split('/').collect();
                    let clamped_dir = if max_d == 0 || parts.len() <= 1 {
                        target_path.clone()
                    } else {
                        let mut d = target_path.clone();
                        for seg in parts.iter().take(max_d as usize) {
                            d = d.join(seg);
                        }
                        d
                    };
                    let _ = fs::create_dir_all(&clamped_dir);
                    let mut dest = clamped_dir.join(&fname);
                    if dest != f {
                        if dest.exists() {
                            let stem = Path::new(&fname)
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or("module");
                            dest = clamped_dir.join(format!("{}_flat{}", stem, ext_low));
                        }
                        let _ = fs::rename(&f, &dest);
                    }
                }
            }
        }
    }

    inspect_preflight_sync(vault_path, sandbox_mod_name, game_schema)
}

pub(crate) fn normalize_release_git_tag(raw_version: &str) -> String {
    let clean: String = raw_version
        .trim()
        .trim_start_matches(|c| c == 'v' || c == 'V')
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+') {
                c
            } else {
                '-'
            }
        })
        .collect();
    if clean.is_empty() {
        "v1.0.0".to_string()
    } else {
        format!("v{}", clean)
    }
}

pub(crate) fn resolve_sibling_binary_http_url(
    endpoint_or_manifest_url: &str,
    zip_filename: &str,
) -> Result<String, String> {
    let trimmed = endpoint_or_manifest_url.trim();
    validate_safe_https_url_syntax(trimmed)?;
    if trimmed.ends_with('/') {
        Ok(format!("{}{}", trimmed, url_encode_component(zip_filename)))
    } else if let Some((base, _leaf)) = trimmed.rsplit_once('/') {
        if base == "https:/" || base == "http:/" {
            return Err("Custom HTTP endpoint must include a target path.".to_string());
        }
        Ok(format!("{}/{}", base, url_encode_component(zip_filename)))
    } else {
        Err("Unable to derive binary upload URL from custom endpoint.".to_string())
    }
}

/// Uploads the compiled deterministic `.zip` archive (and optional detached `.sanctuary.manifest.sig`)
/// to any supported binary host (`s3_r2`, `github_repo` Releases, `gitlab` Generic Packages / Codeberg-Gitea Releases,
/// `custom_http` WebDAV/PUT, or `local_folder`) and returns the public download URL when applicable.
pub(crate) async fn upload_binary_release_to_host(
    cfg: &EdgePushConfig,
    manifest: &EdgeManifest,
    zip_path: &Path,
    zip_filename: &str,
    sig_bytes: Option<&[u8]>,
    current_manifest_url: &str,
) -> Result<Option<String>, String> {
    let provider = cfg.provider.trim().to_ascii_lowercase();
    if provider.is_empty() || provider == "manual" || provider == "none" || provider == "github_gist" || provider == "neocities" {
        return Ok(None);
    }

    match provider.as_str() {
        "s3_r2" => {
            let remote_manifest_key = if cfg.remote_path.trim().is_empty() {
                format!("{}/{}", manifest.artifact.id, crate::utils::SANCTUARY_EDGE_MANIFEST_FILE)
            } else {
                cfg.remote_path.trim().trim_start_matches('/').to_string()
            };
            let dl_url = super::s3_sigv4::upload_release_zip_to_s3_r2(
                cfg,
                zip_path,
                &remote_manifest_key,
                zip_filename,
            )
            .await?;
            if let Some(sig) = sig_bytes {
                let sig_name = format!("{}.sig", zip_filename);
                let _ = super::s3_sigv4::upload_auxiliary_bytes_to_s3_r2(
                    cfg,
                    &remote_manifest_key,
                    &sig_name,
                    "application/json",
                    sig.to_vec(),
                )
                .await;
            }
            Ok(Some(dl_url))
        }

        "github_repo" => {
            let token = cfg.token.trim();
            if token.is_empty() {
                return Err("GitHub Personal Access Token is required for GitHub Releases binary upload.".to_string());
            }
            let mut repo_slug = cfg
                .repo_or_project
                .trim()
                .trim_start_matches("https://github.com/")
                .trim_start_matches("http://github.com/")
                .trim_end_matches(".git")
                .trim_matches('/')
                .to_string();
            if repo_slug.is_empty() && current_manifest_url.contains("raw.githubusercontent.com/") {
                if let Some(after) = current_manifest_url.split("raw.githubusercontent.com/").nth(1) {
                    let parts: Vec<&str> = after.split('/').collect();
                    if parts.len() >= 2 {
                        repo_slug = format!("{}/{}", parts[0], parts[1]);
                    }
                }
            }
            if !repo_slug.contains('/') {
                return Err("GitHub Repository must be formatted as 'owner/repo'.".to_string());
            }

            let tag = normalize_release_git_tag(&manifest.artifact.version);
            let client = get_http_client();
            let tag_api = format!(
                "https://api.github.com/repos/{}/releases/tags/{}",
                repo_slug,
                url_encode_component(&tag)
            );

            let mut release_val: Option<serde_json::Value> = None;
            if let Ok(get_resp) = client
                .get(&tag_api)
                .header("Authorization", format!("Bearer {}", token))
                .header("User-Agent", EDGE_USER_AGENT)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
            {
                if get_resp.status().is_success() {
                    if let Ok(bytes) = read_bounded_response_bytes(get_resp).await {
                        release_val = parse_bounded_json(&bytes).ok();
                    }
                }
            }

            if release_val.is_none() {
                let create_api = format!("https://api.github.com/repos/{}/releases", repo_slug);
                let notes = if manifest.changelog.is_empty() {
                    format!("Sanctuary OS signed release {} {}", manifest.artifact.name, tag)
                } else {
                    manifest.changelog.join("\n- ")
                };
                let create_body = serde_json::json!({
                    "tag_name": tag,
                    "name": format!("{} {}", manifest.artifact.name, tag),
                    "body": notes,
                    "draft": false,
                    "prerelease": !manifest.artifact.channel.eq_ignore_ascii_case("stable"),
                });
                let post_resp = client
                    .post(&create_api)
                    .header("Authorization", format!("Bearer {}", token))
                    .header("User-Agent", EDGE_USER_AGENT)
                    .header("Accept", "application/vnd.github+json")
                    .json(&create_body)
                    .send()
                    .await
                    .map_err(|e| format!("GitHub Release creation failed: {}", e))?;
                if !post_resp.status().is_success() {
                    let st = post_resp.status();
                    let err_txt = post_resp.text().await.unwrap_or_default();
                    return Err(format!("GitHub Release creation failed ({}): {}", st, err_txt));
                }
                let bytes = read_bounded_response_bytes(post_resp).await?;
                release_val = Some(parse_bounded_json(&bytes)?);
            }

            let rel = release_val.ok_or_else(|| "Missing GitHub Release metadata.".to_string())?;
            let release_id = rel
                .get("id")
                .and_then(|v| v.as_u64())
                .ok_or_else(|| "GitHub Release response missing numeric id.".to_string())?;

            let sig_asset_name = format!("{}.sig", zip_filename);
            if let Some(assets) = rel.get("assets").and_then(|a| a.as_array()) {
                for asset in assets {
                    let aname = asset.get("name").and_then(|n| n.as_str()).unwrap_or("");
                    if aname.eq_ignore_ascii_case(zip_filename)
                        || aname.eq_ignore_ascii_case(&sig_asset_name)
                    {
                        if let Some(aid) = asset.get("id").and_then(|v| v.as_u64()) {
                            let del_url = format!(
                                "https://api.github.com/repos/{}/releases/assets/{}",
                                repo_slug, aid
                            );
                            let _ = client
                                .delete(&del_url)
                                .header("Authorization", format!("Bearer {}", token))
                                .header("User-Agent", EDGE_USER_AGENT)
                                .header("Accept", "application/vnd.github+json")
                                .send()
                                .await;
                        }
                    }
                }
            }

            let zip_bytes = fs::read(zip_path)
                .map_err(|e| format!("Failed reading release zip {:?}: {}", zip_path, e))?;
            let upload_client = get_large_transfer_http_client();
            let upload_url = format!(
                "https://uploads.github.com/repos/{}/releases/{}/assets?name={}",
                repo_slug,
                release_id,
                url_encode_component(zip_filename)
            );
            let up_resp = upload_client
                .post(&upload_url)
                .header("Authorization", format!("Bearer {}", token))
                .header("User-Agent", EDGE_USER_AGENT)
                .header("Accept", "application/vnd.github+json")
                .header("Content-Type", "application/zip")
                .body(zip_bytes)
                .send()
                .await
                .map_err(|e| format!("GitHub Release asset upload failed: {}", e))?;
            if !up_resp.status().is_success() {
                let st = up_resp.status();
                let err_txt = up_resp.text().await.unwrap_or_default();
                return Err(format!("GitHub Release asset upload failed ({}): {}", st, err_txt));
            }
            let up_bytes = read_bounded_response_bytes(up_resp).await?;
            let up_json = parse_bounded_json(&up_bytes)?;
            let browser_dl = up_json
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    format!(
                        "https://github.com/{}/releases/download/{}/{}",
                        repo_slug,
                        url_encode_component(&tag),
                        url_encode_component(zip_filename)
                    )
                });

            if let Some(sig) = sig_bytes {
                let sig_upload_url = format!(
                    "https://uploads.github.com/repos/{}/releases/{}/assets?name={}",
                    repo_slug,
                    release_id,
                    url_encode_component(&sig_asset_name)
                );
                let _ = upload_client
                    .post(&sig_upload_url)
                    .header("Authorization", format!("Bearer {}", token))
                    .header("User-Agent", EDGE_USER_AGENT)
                    .header("Accept", "application/vnd.github+json")
                    .header("Content-Type", "application/json")
                    .body(sig.to_vec())
                    .send()
                    .await;
            }

            Ok(Some(browser_dl))
        }

        "gitlab" => {
            let token = cfg.token.trim();
            if token.is_empty() {
                return Err("Access Token is required for GitLab / Codeberg binary upload.".to_string());
            }
            let base_host = if cfg.custom_endpoint.trim().is_empty() {
                if current_manifest_url.contains("codeberg.org") {
                    "https://codeberg.org".to_string()
                } else {
                    "https://gitlab.com".to_string()
                }
            } else {
                let ep = cfg.custom_endpoint.trim().trim_end_matches('/').to_string();
                validate_safe_https_url(&ep).await?;
                ep
            };
            let project_slug = cfg
                .repo_or_project
                .trim()
                .trim_start_matches(&base_host)
                .trim_end_matches(".git")
                .trim_matches('/')
                .to_string();
            if !project_slug.contains('/') {
                return Err("Project path must be formatted as 'owner/repo'.".to_string());
            }

            let zip_bytes = fs::read(zip_path)
                .map_err(|e| format!("Failed reading release zip {:?}: {}", zip_path, e))?;
            let tag = normalize_release_git_tag(&manifest.artifact.version);
            let upload_client = get_large_transfer_http_client();

            if base_host.contains("codeberg.org") || base_host.contains("gitea") {
                let client = get_http_client();
                let tag_api = format!(
                    "{}/api/v1/repos/{}/releases/tags/{}",
                    base_host,
                    project_slug,
                    url_encode_component(&tag)
                );
                let mut rel_val: Option<serde_json::Value> = None;
                if let Ok(get_resp) = client
                    .get(&tag_api)
                    .header("Authorization", format!("token {}", token))
                    .header("User-Agent", EDGE_USER_AGENT)
                    .send()
                    .await
                {
                    if get_resp.status().is_success() {
                        if let Ok(bytes) = read_bounded_response_bytes(get_resp).await {
                            rel_val = parse_bounded_json(&bytes).ok();
                        }
                    }
                }
                if rel_val.is_none() {
                    let create_api = format!("{}/api/v1/repos/{}/releases", base_host, project_slug);
                    let create_body = serde_json::json!({
                        "tag_name": tag,
                        "name": format!("{} {}", manifest.artifact.name, tag),
                        "body": manifest.changelog.join("\n"),
                        "draft": false,
                        "prerelease": !manifest.artifact.channel.eq_ignore_ascii_case("stable"),
                    });
                    let post_resp = client
                        .post(&create_api)
                        .header("Authorization", format!("token {}", token))
                        .header("User-Agent", EDGE_USER_AGENT)
                        .json(&create_body)
                        .send()
                        .await
                        .map_err(|e| format!("Codeberg/Gitea release creation failed: {}", e))?;
                    if !post_resp.status().is_success() {
                        let st = post_resp.status();
                        let err_txt = post_resp.text().await.unwrap_or_default();
                        return Err(format!("Codeberg/Gitea release creation failed ({}): {}", st, err_txt));
                    }
                    let bytes = read_bounded_response_bytes(post_resp).await?;
                    rel_val = Some(parse_bounded_json(&bytes)?);
                }

                let rel = rel_val.ok_or_else(|| "Missing Codeberg/Gitea release object.".to_string())?;
                let rel_id = rel
                    .get("id")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| "Codeberg/Gitea release missing numeric id.".to_string())?;

                if let Some(assets) = rel.get("assets").and_then(|a| a.as_array()) {
                    for asset in assets {
                        let aname = asset.get("name").and_then(|n| n.as_str()).unwrap_or("");
                        if aname.eq_ignore_ascii_case(zip_filename) {
                            if let Some(aid) = asset.get("id").and_then(|v| v.as_u64()) {
                                let del_url = format!(
                                    "{}/api/v1/repos/{}/releases/{}/assets/{}",
                                    base_host, project_slug, rel_id, aid
                                );
                                let _ = client
                                    .delete(&del_url)
                                    .header("Authorization", format!("token {}", token))
                                    .header("User-Agent", EDGE_USER_AGENT)
                                    .send()
                                    .await;
                            }
                        }
                    }
                }

                let boundary = "----SanctuaryOSGiteaReleaseBoundary987654";
                let mut multipart = Vec::with_capacity(zip_bytes.len() + 512);
                multipart.extend_from_slice(
                    format!(
                        "--{}\r\nContent-Disposition: form-data; name=\"attachment\"; filename=\"{}\"\r\nContent-Type: application/zip\r\n\r\n",
                        boundary, zip_filename
                    )
                    .as_bytes(),
                );
                multipart.extend_from_slice(&zip_bytes);
                multipart.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

                let asset_api = format!(
                    "{}/api/v1/repos/{}/releases/{}/assets?name={}",
                    base_host,
                    project_slug,
                    rel_id,
                    url_encode_component(zip_filename)
                );
                let up_resp = upload_client
                    .post(&asset_api)
                    .header("Authorization", format!("token {}", token))
                    .header("User-Agent", EDGE_USER_AGENT)
                    .header(
                        "Content-Type",
                        format!("multipart/form-data; boundary={}", boundary),
                    )
                    .body(multipart)
                    .send()
                    .await
                    .map_err(|e| format!("Codeberg/Gitea binary asset upload failed: {}", e))?;
                if !up_resp.status().is_success() {
                    let st = up_resp.status();
                    let err_txt = up_resp.text().await.unwrap_or_default();
                    return Err(format!("Codeberg/Gitea asset upload failed ({}): {}", st, err_txt));
                }
                let up_bytes = read_bounded_response_bytes(up_resp).await?;
                let up_json = parse_bounded_json(&up_bytes)?;
                let dl = up_json
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| {
                        format!(
                            "{}/{}/releases/download/{}/{}",
                            base_host,
                            project_slug,
                            url_encode_component(&tag),
                            url_encode_component(zip_filename)
                        )
                    });
                Ok(Some(dl))
            } else {
                // GitLab Generic Package Registry (`PUT /api/v4/projects/:id/packages/generic/:package_name/:package_version/:file_name`)
                let enc_proj = url_encode_component(&project_slug);
                let safe_pkg: String = manifest
                    .artifact
                    .id
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                            c
                        } else {
                            '-'
                        }
                    })
                    .collect();
                let pkg_name = if safe_pkg.trim_matches('-').is_empty() {
                    "sanctuary-artifact".to_string()
                } else {
                    safe_pkg
                };
                let clean_ver = tag.trim_start_matches('v');
                let pkg_url = format!(
                    "{}/api/v4/projects/{}/packages/generic/{}/{}/{}",
                    base_host,
                    enc_proj,
                    url_encode_component(&pkg_name),
                    url_encode_component(clean_ver),
                    url_encode_component(zip_filename)
                );
                let up_resp = upload_client
                    .put(&pkg_url)
                    .header("PRIVATE-TOKEN", token)
                    .header("User-Agent", EDGE_USER_AGENT)
                    .header("Content-Type", "application/zip")
                    .body(zip_bytes)
                    .send()
                    .await
                    .map_err(|e| format!("GitLab Generic Package upload failed: {}", e))?;
                if !up_resp.status().is_success() {
                    let st = up_resp.status();
                    let err_txt = up_resp.text().await.unwrap_or_default();
                    return Err(format!("GitLab Generic Package upload failed ({}): {}", st, err_txt));
                }
                if let Some(sig) = sig_bytes {
                    let sig_url = format!("{}.sig", pkg_url);
                    let _ = upload_client
                        .put(&sig_url)
                        .header("PRIVATE-TOKEN", token)
                        .header("User-Agent", EDGE_USER_AGENT)
                        .header("Content-Type", "application/json")
                        .body(sig.to_vec())
                        .send()
                        .await;
                }
                Ok(Some(pkg_url))
            }
        }

        "custom_http" => {
            let base_ep = if !cfg.custom_endpoint.trim().is_empty() {
                cfg.custom_endpoint.trim()
            } else {
                current_manifest_url.trim()
            };
            if base_ep.is_empty() {
                return Err("Custom HTTP / WebDAV URL is required for binary upload.".to_string());
            }
            let target_zip_url = resolve_sibling_binary_http_url(base_ep, zip_filename)?;
            validate_safe_https_url(&target_zip_url).await?;
            let zip_bytes = fs::read(zip_path)
                .map_err(|e| format!("Failed reading release zip {:?}: {}", zip_path, e))?;
            let mut req = get_large_transfer_http_client()
                .put(&target_zip_url)
                .header("Content-Type", "application/zip")
                .header("User-Agent", EDGE_USER_AGENT);
            let token = cfg.token.trim();
            if !token.is_empty() {
                let auth_header = if token.contains(':') {
                    format!("Basic {}", base64_encode_bytes(token.as_bytes()))
                } else {
                    format!("Bearer {}", token)
                };
                req = req.header("Authorization", auth_header);
            }
            let resp = req
                .body(zip_bytes)
                .send()
                .await
                .map_err(|e| format!("WebDAV / HTTP PUT binary upload failed: {}", e))?;
            if !resp.status().is_success() {
                let st = resp.status();
                let err_txt = resp.text().await.unwrap_or_default();
                return Err(format!("WebDAV / HTTP PUT binary upload failed ({}): {}", st, err_txt));
            }
            Ok(Some(target_zip_url))
        }

        "local_folder" => {
            if cfg.local_folder_path.trim().is_empty() {
                return Ok(None);
            }
            let local_root_str = cfg.local_folder_path.trim().to_string();
            let rel_remote = cfg.remote_path.trim().trim_start_matches('/').to_string();
            let zip_src = zip_path.to_path_buf();
            let zip_fname = zip_filename.to_string();
            let sig_owned = sig_bytes.map(|b| b.to_vec());

            tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
                let dest_root = PathBuf::from(&local_root_str);
                if !dest_root.is_absolute() || !is_safe_vault_or_workspace_root(&dest_root) {
                    return Err("Refusing to write binary release to unsafe local synced folder.".to_string());
                }
                let mut allowed_user_roots: Vec<PathBuf> = [
                    dirs::home_dir(),
                    dirs::document_dir(),
                    dirs::desktop_dir(),
                    dirs::download_dir(),
                ]
                .into_iter()
                .flatten()
                .collect();
                let saved = crate::commands::state_ops::get_saved_coordinates();
                if !saved.vault_path.trim().is_empty() {
                    allowed_user_roots.push(get_vault_root_dir(&saved.vault_path));
                }
                let canon_dest_root = ensure_path_within_roots(&dest_root, &allowed_user_roots)?;

                let sub_dir = if let Some((dir_prefix, _)) = rel_remote.rsplit_once('/') {
                    let rel_p = Path::new(dir_prefix);
                    if rel_p.is_absolute()
                        || has_parent_dir_component(rel_p)
                        || rel_p
                            .components()
                            .any(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
                    {
                        return Err("Invalid relative directory for Local Folder binary copy.".to_string());
                    }
                    canon_dest_root.join(rel_p)
                } else {
                    canon_dest_root.clone()
                };
                fs::create_dir_all(&sub_dir).map_err(|e| e.to_string())?;
                let candidate_zip = sub_dir.join(&zip_fname);
                let safe_dest_zip = ensure_strict_descendant_of_roots(
                    &candidate_zip,
                    std::slice::from_ref(&canon_dest_root),
                )?;
                let zip_bytes = fs::read(&zip_src).map_err(|e| e.to_string())?;
                atomic_write_bytes(&safe_dest_zip, &zip_bytes)?;
                if let Some(sig) = sig_owned {
                    let sig_dest = sub_dir.join(format!("{}.sig", zip_fname));
                    if let Ok(safe_sig) = ensure_strict_descendant_of_roots(
                        &sig_dest,
                        std::slice::from_ref(&canon_dest_root),
                    ) {
                        let _ = atomic_write_bytes(&safe_sig, &sig);
                    }
                }
                Ok(())
            })
            .await
            .map_err(|e| format!("Local binary copy task error: {}", e))??;

            if !cfg.public_base_url.trim().is_empty() {
                let base = cfg.public_base_url.trim().trim_end_matches('/');
                validate_safe_https_url_syntax(base)?;
                Ok(Some(format!("{}/{}", base, url_encode_component(zip_filename))))
            } else {
                Ok(None)
            }
        }

        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_release_git_tags_and_sibling_webdav_urls() {
        assert_eq!(normalize_release_git_tag("1.2.0"), "v1.2.0");
        assert_eq!(normalize_release_git_tag("v2.0.0-beta.1"), "v2.0.0-beta.1");
        assert_eq!(normalize_release_git_tag("  "), "v1.0.0");

        let url = resolve_sibling_binary_http_url(
            "https://cdn.example.org/mods/.sanctuary.catalog.json",
            "MyMod_v1.2.0.zip",
        )
        .unwrap();
        assert_eq!(url, "https://cdn.example.org/mods/MyMod_v1.2.0.zip");
    }
}
