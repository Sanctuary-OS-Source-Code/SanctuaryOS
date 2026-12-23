//! Red-Team CRIT-01: Scoped filesystem bridge for the `main` webview.
//!
//! The `@tauri-apps/plugin-fs` capability previously granted drive-wide (`C:/**`–`Z:/**`, `$HOME/**`) read/write/delete
//! scopes directly to JavaScript, making every Rust path guard bypassable from any XSS or compromised dependency.
//! These commands replace that grant: every operation is canonicalized and contained by `ensure_path_within_roots`
//! against the ACTIVE workspace roots (`get_allowed_config_roots`: Vault, Mods, Game Root, Documents/User Data, and
//! the Master Vault `Data` / `Templates` / `Backups` / `Dev` / `Quarantine` / `Screenshots` lanes), plus a single
//! narrow app-data allowance for per-workspace `{Blueprint}` ledgers. Sanctuary's own config directory, OS/system
//! paths, and credential dot-directories are always refused.
//!
//! Files the Citizen explicitly picks through the native open/save dialog are NOT served here; the dialog plugin
//! grants those individual paths to the fs-plugin runtime scope, which the frontend shim falls back to.

use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

#[derive(serde::Serialize)]
pub struct ScopedDirEntry {
    pub name: String,
    #[serde(rename = "isDirectory")]
    pub is_directory: bool,
    #[serde(rename = "isFile")]
    pub is_file: bool,
    #[serde(rename = "isSymlink")]
    pub is_symlink: bool,
}

/// Per-workspace `{Blueprint}` ledger filenames the frontend persists directly inside `appDataDir()`.
fn is_allowed_app_data_ledger_name(name: &str) -> bool {
    let Some(inner) = name
        .strip_prefix("sanctuary_")
        .and_then(|rest| rest.strip_suffix("_playsets.json"))
    else {
        return false;
    };
    !inner.is_empty()
        && inner.len() <= 128
        && inner
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
        && !inner.contains("..")
}

fn canonical_or_raw(p: &Path) -> PathBuf {
    crate::utils::resolve_canonical_target(p).unwrap_or_else(|_| p.to_path_buf())
}

/// Sanctuary's own configuration / secret directories that the webview must never touch through this bridge.
fn protected_app_dirs() -> Vec<PathBuf> {
    let mut out = Vec::new();
    for base in [dirs::config_dir(), dirs::data_dir(), dirs::data_local_dir()]
        .into_iter()
        .flatten()
    {
        for leaf in ["sanctuary-os", "SanctuaryOS"] {
            out.push(canonical_or_raw(&base.join(leaf)));
        }
    }
    out
}

fn is_within(child: &Path, root: &Path) -> bool {
    let c = child.to_string_lossy().replace('\\', "/").to_lowercase();
    let r = root
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase();
    !r.is_empty() && (c == r || c.starts_with(&format!("{}/", r)))
}

/// Resolves and authorizes `raw` for a scoped fs operation. `allow_app_data_root` permits the bare app-data
/// directory itself (existence check / mkdir) in addition to ledger files directly inside it.
fn authorize_scoped_path(
    app: &tauri::AppHandle,
    raw: &str,
    allow_app_data_root: bool,
) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Blocked: empty or malformed path.".into());
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err("Blocked: relative paths are not permitted.".into());
    }
    let resolved = crate::utils::resolve_canonical_target(&target)?;

    // Narrow app-data allowance: ONLY `sanctuary_<workspace>_playsets.json` directly inside `appDataDir()`.
    // Checked BEFORE `is_blocked_sensitive_or_system_path` because on Windows `appDataDir()` is
    // `%APPDATA%\sanctuary-os`, which is identical to `dirs::config_dir().join("sanctuary-os")` and would
    // otherwise be blocked as Sanctuary's config root.
    if let Ok(app_data) = app.path().app_data_dir() {
        let app_data_canon = canonical_or_raw(&app_data);
        if allow_app_data_root && is_within(&resolved, &app_data_canon) && is_within(&app_data_canon, &resolved) {
            return Ok(resolved);
        }
        if let (Some(parent), Some(name)) = (resolved.parent(), resolved.file_name()) {
            if is_within(parent, &app_data_canon)
                && is_within(&app_data_canon, parent)
                && is_allowed_app_data_ledger_name(&name.to_string_lossy())
            {
                return Ok(resolved);
            }
        }
    }

    if crate::utils::is_blocked_sensitive_or_system_path(&resolved) {
        return Err("Blocked: protected system or sensitive path.".into());
    }

    for protected in protected_app_dirs() {
        if is_within(&resolved, &protected) {
            return Err("Blocked: Sanctuary OS configuration directory is not webview-accessible.".into());
        }
    }

    let coords = crate::commands::state_ops::get_saved_coordinates();
    let roots = crate::utils::get_allowed_config_roots(&coords);
    if roots.is_empty() {
        return Err("Blocked: no configured workspace roots.".into());
    }
    crate::utils::ensure_path_within_roots(&resolved, &roots)
}

#[tauri::command(async)]
pub fn scoped_fs_exists(app: tauri::AppHandle, path: String) -> Result<bool, String> {
    match authorize_scoped_path(&app, &path, true) {
        Ok(p) => Ok(p.exists()),
        Err(e) => Err(e),
    }
}

#[tauri::command(async)]
pub fn scoped_fs_read_text(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let p = authorize_scoped_path(&app, &path, false)?;
    fs::read_to_string(&p).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn scoped_fs_read_bytes(app: tauri::AppHandle, path: String) -> Result<Vec<u8>, String> {
    let p = authorize_scoped_path(&app, &path, false)?;
    fs::read(&p).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn scoped_fs_write_text(app: tauri::AppHandle, path: String, contents: String) -> Result<(), String> {
    let p = authorize_scoped_path(&app, &path, false)?;
    if p.is_dir() {
        return Err("Blocked: target is a directory.".into());
    }
    crate::utils::atomic_write_bytes(&p, contents.as_bytes())
}

#[tauri::command(async)]
pub fn scoped_fs_write_bytes(app: tauri::AppHandle, path: String, contents: Vec<u8>) -> Result<(), String> {
    let p = authorize_scoped_path(&app, &path, false)?;
    if p.is_dir() {
        return Err("Blocked: target is a directory.".into());
    }
    crate::utils::atomic_write_bytes(&p, &contents)
}

#[tauri::command(async)]
pub fn scoped_fs_mkdir(app: tauri::AppHandle, path: String, recursive: Option<bool>) -> Result<(), String> {
    let p = authorize_scoped_path(&app, &path, true)?;
    if recursive.unwrap_or(false) {
        fs::create_dir_all(&p).map_err(|e| e.to_string())
    } else {
        fs::create_dir(&p).map_err(|e| e.to_string())
    }
}

#[tauri::command(async)]
pub fn scoped_fs_remove(app: tauri::AppHandle, path: String, recursive: Option<bool>) -> Result<(), String> {
    let p = authorize_scoped_path(&app, &path, false)?;
    // Never delete a workspace root itself (Vault, Game Root, Documents, Master Vault lanes).
    let is_app_ledger = p
        .file_name()
        .map_or(false, |n| is_allowed_app_data_ledger_name(&n.to_string_lossy()));
    if !is_app_ledger {
        let coords = crate::commands::state_ops::get_saved_coordinates();
        let roots = crate::utils::get_allowed_config_roots(&coords);
        crate::utils::ensure_strict_descendant_of_roots(&p, &roots)?;
    }
    let meta = fs::symlink_metadata(&p).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        if recursive.unwrap_or(false) {
            fs::remove_dir_all(&p).map_err(|e| e.to_string())
        } else {
            fs::remove_dir(&p).map_err(|e| e.to_string())
        }
    } else {
        fs::remove_file(&p).map_err(|e| e.to_string())
    }
}

#[tauri::command(async)]
pub fn scoped_fs_read_dir(app: tauri::AppHandle, path: String) -> Result<Vec<ScopedDirEntry>, String> {
    let p = authorize_scoped_path(&app, &path, false)?;
    let mut out = Vec::new();
    for entry in fs::read_dir(&p).map_err(|e| e.to_string())? {
        let Ok(entry) = entry else { continue };
        let Ok(ft) = entry.file_type() else { continue };
        out.push(ScopedDirEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            is_directory: ft.is_dir(),
            is_file: ft.is_file(),
            is_symlink: ft.is_symlink(),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::is_allowed_app_data_ledger_name;

    #[test]
    fn app_data_ledger_name_allowlist() {
        assert!(is_allowed_app_data_ledger_name("sanctuary_ws-01_playsets.json"));
        assert!(!is_allowed_app_data_ledger_name("sanctuary_config.json"));
        assert!(!is_allowed_app_data_ledger_name("sanctuary__playsets.json"));
        assert!(!is_allowed_app_data_ledger_name("sanctuary_../x_playsets.json"));
        assert!(!is_allowed_app_data_ledger_name("sanctuary_a/b_playsets.json"));
    }
}
