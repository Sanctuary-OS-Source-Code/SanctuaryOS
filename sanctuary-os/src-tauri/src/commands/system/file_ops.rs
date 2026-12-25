#![allow(unused_imports)]
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::Manager;

#[tauri::command]
pub async fn delete_local_file(
    path: String,
    state: tauri::State<'_, crate::AppState>,
) -> Result<String, String> {
    let active_schema = state
        .active_schema
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let p = std::path::Path::new(&path);
        if !crate::utils::is_safe_user_file_path(p) {
            return Err("Refusing to delete protected or unsafe path.".into());
        }

        let saved_coords = crate::commands::state_ops::get_saved_coordinates();
        if crate::utils::is_protected_save_or_airgap_path(p, &saved_coords, &active_schema) {
            return Err("Refusing to delete protected user save or Lab Airgap vault file.".into());
        }
        let mut allowed_roots = crate::utils::get_allowed_workspace_roots(&saved_coords);
        for user_dir in [
            dirs::download_dir(),
            dirs::desktop_dir(),
            dirs::document_dir(),
        ]
        .into_iter()
        .flatten()
        {
            allowed_roots.push(user_dir);
        }
        if allowed_roots.is_empty() {
            return Err("Refusing to delete file before workspace roots are configured.".into());
        }
        let sym_meta = std::fs::symlink_metadata(p);
        let is_link = sym_meta
            .as_ref()
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(false)
            || std::fs::read_link(p).is_ok();
        if is_link {
            if let Some(parent) = p.parent() {
                crate::utils::ensure_path_within_roots(parent, &allowed_roots)?;
            } else {
                return Err("Invalid symlink path.".into());
            }
        } else {
            crate::utils::ensure_strict_descendant_of_roots(p, &allowed_roots)?;
        }

        if p.exists() || sym_meta.is_ok() {
            let mut deleted_file_names: Vec<String> = Vec::new();
            if is_link {
                if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                    deleted_file_names.push(fname.to_string());
                }
                if crate::utils::remove_file_clearing_readonly(p).is_err() {
                    std::fs::remove_dir(p).map_err(|e| e.to_string())?;
                }
            } else if p.is_dir() {
                for entry in walkdir::WalkDir::new(p)
                    .follow_links(false)
                    .into_iter()
                    .filter_map(|e| e.ok())
                {
                    if entry.file_type().is_file() {
                        if let Some(fname) = entry.file_name().to_str() {
                            deleted_file_names.push(fname.to_string());
                        }
                    }
                }
                crate::utils::remove_dir_all_clearing_readonly(p).map_err(|e| e.to_string())?;
            } else {
                if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                    deleted_file_names.push(fname.to_string());
                }
                for companion in crate::utils::collect_companion_sibling_paths(p, &active_schema) {
                    if !crate::utils::is_protected_save_or_airgap_path(&companion, &saved_coords, &active_schema)
                        && crate::utils::ensure_strict_descendant_of_roots(&companion, &allowed_roots).is_ok()
                    {
                        if let Some(cf) = companion.file_name().and_then(|n| n.to_str()) {
                            deleted_file_names.push(cf.to_string());
                        }
                        let _ = crate::utils::remove_file_clearing_readonly(&companion);
                    }
                }
                crate::utils::remove_file_clearing_readonly(p).map_err(|e| e.to_string())?;
            }

            let mods_root = PathBuf::from(saved_coords.mods_path.trim());
            let vault_root = PathBuf::from(saved_coords.vault_path.trim());
            let live_root = PathBuf::from(saved_coords.live_path.trim());

            let mut current = p.parent().map(|d| d.to_path_buf());
            while let Some(dir) = current {
                if (!mods_root.as_os_str().is_empty() && dir == mods_root)
                    || (!vault_root.as_os_str().is_empty() && dir == vault_root)
                    || (!live_root.as_os_str().is_empty() && dir == live_root)
                {
                    break;
                }
                if let Some(dir_name) = dir.file_name().and_then(|s| s.to_str()) {
                    let lower = dir_name.to_lowercase();
                    if matches!(
                        lower.as_str(),
                        "mods" | "_mods" | "data" | "paks" | "~mods" | "plugins" | "scripts" | "mod"
                    ) {
                        break;
                    }
                }
                if std::fs::remove_dir(&dir).is_err() {
                    break;
                }
                current = dir.parent().map(|d| d.to_path_buf());
            }

            crate::utils::cleanup_live_counterparts_on_delete(p, &deleted_file_names);

            Ok("Deleted".into())
        } else {
            crate::utils::cleanup_live_counterparts_on_delete(p, &[]);
            Err("File not found".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn get_hardware_id() -> Result<String, String> {
    use sha2::{Digest, Sha256};
    match machine_uid::get() {
        Ok(uid) => {
            let trimmed = uid.trim();
            if trimmed.is_empty() {
                return Err("Empty machine UID".into());
            }
            // Domain-salted one-way SHA-256 hash so raw hardware UUIDs never leave the Rust boundary
            let mut hasher = Sha256::new();
            hasher.update(b"sanctuary-os-zero-pii-hwid-v1:");
            hasher.update(trimmed.as_bytes());
            let digest = hasher.finalize();
            let hex: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
            Ok(hex)
        }
        Err(e) => Err(format!("Failed to retrieve hardware ID: {}", e)),
    }
}

#[tauri::command(async)]
pub fn check_symlink_permissions() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::symlink_file;
        let temp_dir = std::env::temp_dir();
        let target_path = temp_dir.join("sanctuary_symlink_test_target.txt");
        let link_path = temp_dir.join("sanctuary_symlink_test_link.txt");

        let _ = std::fs::write(&target_path, "test");
        let _ = std::fs::remove_file(&link_path);

        let result = symlink_file(&target_path, &link_path);

        let _ = std::fs::remove_file(&link_path);
        let _ = std::fs::remove_file(&target_path);

        Ok(result.is_ok())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(true)
    }
}

#[tauri::command]
pub async fn open_developer_settings() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<(), String> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            let ps_cmd = "Start-Process reg -ArgumentList 'add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock /v AllowDevelopmentWithoutDevLicense /t REG_DWORD /d 1 /f' -Verb RunAs -WindowStyle Hidden -Wait";
            let _ = std::process::Command::new("powershell")
                .creation_flags(CREATE_NO_WINDOW)
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-WindowStyle",
                    "Hidden",
                    "-Command",
                    ps_cmd,
                ])
                .status();

            if check_symlink_permissions().unwrap_or(false) {
                return Ok(());
            }

            std::process::Command::new("cmd")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["/c", "start", "ms-settings:developers"])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

fn validate_child_webview_label(label: &str) -> Result<&str, String> {
    let trimmed = label.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || trimmed.eq_ignore_ascii_case("main")
        || !trimmed.starts_with("side-browser-tab-")
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Invalid or unauthorized target webview label.".into());
    }
    Ok(trimmed)
}

#[tauri::command]
pub fn webview_eval(
    caller_webview: tauri::Webview,
    app_handle: tauri::AppHandle,
    label: String,
    script: String,
) -> Result<(), String> {
    use tauri::Manager;
    if caller_webview.label() != "main" {
        return Err("Unauthorized caller: only the main webview may invoke webview_eval.".into());
    }
    let target_label = validate_child_webview_label(&label)?;
    let trimmed_script = script.trim();
    if trimmed_script.is_empty() {
        return Err("Refusing to evaluate empty script.".into());
    }
    if trimmed_script
        .to_ascii_lowercase()
        .starts_with("javascript:")
    {
        return Err("Blocked javascript: URI scheme in webview_eval.".into());
    }
    if let Some(webview) = app_handle.get_webview(target_label) {
        webview.eval(trimmed_script).map_err(|e| e.to_string())
    } else {
        Err("Webview not found".into())
    }
}

#[tauri::command]
pub fn webview_navigate(
    caller_webview: tauri::Webview,
    app_handle: tauri::AppHandle,
    label: String,
    url: String,
) -> Result<(), String> {
    use tauri::Manager;
    if caller_webview.label() != "main" {
        return Err("Unauthorized caller: only the main webview may navigate child webviews.".into());
    }
    let target_label = validate_child_webview_label(&label)?;
    let trimmed_url = url.trim();
    if trimmed_url.is_empty() {
        return Err("Refusing to navigate to empty URL.".into());
    }
    let parsed_url = tauri::Url::parse(trimmed_url)
        .map_err(|e| format!("Invalid navigation URL: {}", e))?;
    let scheme = parsed_url.scheme();
    if scheme != "https" && scheme != "http" && trimmed_url != "about:blank" {
        return Err(format!("Blocked unsupported URL scheme '{}' in webview_navigate.", scheme));
    }
    if let Some(webview) = app_handle.get_webview(target_label) {
        webview.navigate(parsed_url).map_err(|e| e.to_string())
    } else {
        Err("Webview not found".into())
    }
}

#[tauri::command]
pub fn webview_url(
    caller_webview: tauri::Webview,
    app_handle: tauri::AppHandle,
    label: String,
) -> Result<String, String> {
    use tauri::Manager;
    if caller_webview.label() != "main" {
        return Err("Unauthorized caller: only the main webview may query child webview URLs.".into());
    }
    let target_label = validate_child_webview_label(&label)?;
    if let Some(webview) = app_handle.get_webview(target_label) {
        if let Ok(url) = webview.url() {
            Ok(url.to_string())
        } else {
            Err("URL not accessible".into())
        }
    } else {
        Err("Webview not found".into())
    }
}

#[tauri::command]
pub async fn get_system_info(app_handle: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let os = std::env::consts::OS;
        let arch = std::env::consts::ARCH;
        let app_version = app_handle.package_info().version.to_string();

        let os_version: String;
        #[cfg(target_os = "windows")]
        {
            let mut win_ver = String::new();
            if let Ok(output) = std::process::Command::new("cmd")
                .args(["/c", "ver"])
                .output()
            {
                let ver_str = String::from_utf8_lossy(&output.stdout);
                let mut display_name = "Windows 10".to_string();
                if let Some(start) = ver_str.find("[Version ") {
                    if let Some(end) = ver_str[start..].find(']') {
                        let version_part = &ver_str[start + 9..start + end];
                        let parts: Vec<&str> = version_part.split('.').collect();
                        if parts.len() >= 3 {
                            if let Ok(build) = parts[2].parse::<u32>() {
                                if build >= 22000 {
                                    display_name = "Windows 11".to_string();
                                }
                            }
                        }
                        win_ver = format!("{} (Build {})", display_name, version_part);
                    } else {
                        win_ver = ver_str.trim().to_string();
                    }
                } else {
                    win_ver = ver_str.trim().to_string();
                }
            }
            os_version = win_ver;
        }
        #[cfg(target_os = "macos")]
        {
            let mut prod_name = String::new();
            let mut prod_ver = String::new();
            if let Ok(out) = std::process::Command::new("sw_vers")
                .arg("-productName")
                .output()
            {
                prod_name = String::from_utf8_lossy(&out.stdout).trim().to_string();
            }
            if let Ok(out) = std::process::Command::new("sw_vers")
                .arg("-productVersion")
                .output()
            {
                prod_ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
            }
            os_version = match (prod_name.is_empty(), prod_ver.is_empty()) {
                (false, false) => format!("{} {}", prod_name, prod_ver),
                (false, true) => prod_name,
                (true, false) => format!("macOS {}", prod_ver),
                (true, true) => "macOS".to_string(),
            };
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            let mut distro_name = String::new();
            if let Ok(os_rel) = std::fs::read_to_string("/etc/os-release") {
                for line in os_rel.lines() {
                    if let Some(val) = line.strip_prefix("PRETTY_NAME=") {
                        distro_name = val.trim().trim_matches('"').to_string();
                        break;
                    }
                }
            }
            let is_steam_deck = std::env::var("SteamDeck")
                .or_else(|_| std::env::var("STEAM_DECK"))
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false)
                || distro_name.to_lowercase().contains("steamos")
                || std::fs::read_to_string("/sys/devices/virtual/dmi/id/product_name")
                    .map(|s| {
                        let l = s.trim().to_lowercase();
                        l == "jupiter" || l == "galileo"
                    })
                    .unwrap_or(false);
            let mut kernel_ver = String::new();
            if let Ok(output) = std::process::Command::new("uname").arg("-r").output() {
                kernel_ver = String::from_utf8_lossy(&output.stdout).trim().to_string();
            }
            let base_os = match (distro_name.is_empty(), kernel_ver.is_empty()) {
                (false, false) => format!("{} (Kernel {})", distro_name, kernel_ver),
                (false, true) => distro_name,
                (true, false) => format!("{} {}", os, kernel_ver),
                (true, true) => os.to_string(),
            };
            os_version = if is_steam_deck && !base_os.to_lowercase().contains("steam deck") {
                format!("{} [Steam Deck]", base_os)
            } else {
                base_os
            };
        }

        let mut info = format!(
            "OS: {}\nArchitecture: {}\nSanctuary OS Version: {}\n",
            if os_version.is_empty() {
                os.to_string()
            } else {
                os_version.clone()
            },
            arch,
            app_version
        );

        if let Ok(log_dir) = app_handle.path().app_log_dir() {
            let log_file = log_dir.join("sanctuary-os.log");
            if log_file.exists() {
                if let Ok(content) = std::fs::read_to_string(&log_file) {
                    let chars: String = content.chars().rev().take(5000).collect();
                    let last_logs: String = chars.chars().rev().collect();
                    info.push_str("\n--- APP LOGS ---\n");
                    info.push_str(&last_logs);
                }
            }

            let panic_file = log_dir.join("panic.log");
            if panic_file.exists() {
                if let Ok(content) = std::fs::read_to_string(&panic_file) {
                    info.push_str("\n--- PANIC LOGS ---\n");
                    info.push_str(&content);
                }
            }
        }

        Ok(crate::utils::scrub_user_data_from_log(&info))
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[cfg(target_os = "windows")]
const SANCTUARY_NOTIFICATION_AUMID: &str = "sanctuary-os";

#[cfg(target_os = "windows")]
const SANCTUARY_NOTIFICATION_ICON: &[u8] = include_bytes!("../../../icons/128x128.png");

#[cfg(target_os = "windows")]
static AUMID_ICON_PATH: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();

/// Ensures `HKCU\Software\Classes\AppUserModelId\sanctuary-os` is registered for the current user
/// with the "Sanctuary OS" display name and icon so Windows Toast notifications show
/// "Sanctuary OS" instead of "Windows PowerShell" in both dev and portable/release modes.
pub fn ensure_windows_aumid_registered() {
    #[cfg(target_os = "windows")]
    {
        let _ = AUMID_ICON_PATH.get_or_init(|| {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            let app_dir = dirs::data_local_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join("sanctuary-os");
            let _ = std::fs::create_dir_all(&app_dir);

            let icon_path = app_dir.join("sanctuary-notification-icon.png");
            let should_write = match std::fs::metadata(&icon_path) {
                Ok(meta) => meta.len() != SANCTUARY_NOTIFICATION_ICON.len() as u64,
                Err(_) => true,
            };
            if should_write {
                let _ = std::fs::write(&icon_path, SANCTUARY_NOTIFICATION_ICON);
            }

            let reg_key = format!(
                r"HKCU\Software\Classes\AppUserModelId\{}",
                SANCTUARY_NOTIFICATION_AUMID
            );

            let _ = std::process::Command::new("reg")
                .args([
                    "add",
                    &reg_key,
                    "/v",
                    "DisplayName",
                    "/t",
                    "REG_SZ",
                    "/d",
                    "Sanctuary OS",
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            if let Some(icon_str) = icon_path.to_str() {
                let _ = std::process::Command::new("reg")
                    .args([
                        "add",
                        &reg_key,
                        "/v",
                        "IconUri",
                        "/t",
                        "REG_SZ",
                        "/d",
                        icon_str,
                        "/f",
                    ])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
            }

            let _ = std::process::Command::new("reg")
                .args([
                    "add",
                    &reg_key,
                    "/v",
                    "IconBackgroundColor",
                    "/t",
                    "REG_SZ",
                    "/d",
                    "00000000",
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            Some(icon_path)
        });
    }
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn resolve_protocol_target_executable() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        for env_key in ["SANCTUARY_REAL_APPIMAGE", "APPIMAGE"] {
            if let Ok(val) = std::env::var(env_key) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    let p = PathBuf::from(trimmed);
                    if p.exists() {
                        return Some(p);
                    }
                }
            }
        }
    }
    let exe = std::env::current_exe().ok()?;
    let in_cargo_deps = exe
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map_or(false, |n| n.eq_ignore_ascii_case("deps"));
    if in_cargo_deps || !exe.exists() {
        return None;
    }
    Some(exe)
}

#[cfg(target_os = "windows")]
fn register_windows_url_scheme(scheme: &str, label: &str, exe_str: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let base_key = format!(r"HKCU\Software\Classes\{}", scheme);
    let url_desc = format!("URL:{}", label);
    let default_icon_val = format!("\"{}\",0", exe_str);
    let command_val = format!("\"{}\" \"%1\"", exe_str);

    // Skip spawning 5 `reg add` child processes when the current executable & marker are already registered
    let cmd_matches = std::process::Command::new("reg")
        .args(["query", &format!(r"{}\shell\open\command", base_key), "/ve"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| {
            o.status.success()
                && String::from_utf8_lossy(&o.stdout)
                    .to_ascii_lowercase()
                    .contains(&command_val.to_ascii_lowercase())
        })
        .unwrap_or(false);
    let owned_matches = cmd_matches
        && std::process::Command::new("reg")
            .args(["query", &base_key, "/v", "SanctuaryOwned"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).contains("1"))
            .unwrap_or(false);
    if cmd_matches && owned_matches {
        return;
    }

    let _ = std::process::Command::new("reg")
        .args(["add", &base_key, "/ve", "/t", "REG_SZ", "/d", &url_desc, "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let _ = std::process::Command::new("reg")
        .args(["add", &base_key, "/v", "URL Protocol", "/t", "REG_SZ", "/d", "", "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let _ = std::process::Command::new("reg")
        .args(["add", &base_key, "/v", "SanctuaryOwned", "/t", "REG_SZ", "/d", "1", "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let _ = std::process::Command::new("reg")
        .args([
            "add",
            &format!(r"{}\DefaultIcon", base_key),
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &default_icon_val,
            "/f",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let _ = std::process::Command::new("reg")
        .args([
            "add",
            &format!(r"{}\shell\open\command", base_key),
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &command_val,
            "/f",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

#[cfg(target_os = "windows")]
fn unregister_windows_url_scheme_if_owned(scheme: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let base_key = format!(r"HKCU\Software\Classes\{}", scheme);
    let owned_out = std::process::Command::new("reg")
        .args(["query", &base_key, "/v", "SanctuaryOwned"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let mut is_owned = owned_out
        .as_ref()
        .map(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).contains("1"))
        .unwrap_or(false);

    if !is_owned {
        if let Ok(cmd_out) = std::process::Command::new("reg")
            .args(["query", &format!(r"{}\shell\open\command", base_key), "/ve"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if cmd_out.status.success() {
                let text = String::from_utf8_lossy(&cmd_out.stdout).to_lowercase();
                if text.contains("sanctuaryos") || text.contains("sanctuary-os") {
                    is_owned = true;
                }
            }
        }
    }

    if is_owned {
        let _ = std::process::Command::new("reg")
            .args(["delete", &base_key, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

#[cfg(target_os = "linux")]
pub fn sync_linux_desktop_integration(
    prefs: &crate::state::ProtocolHandlerPreferences,
    install_icons: bool,
) {
    use std::os::unix::fs::PermissionsExt;

    let home = match std::env::var("HOME") {
        Ok(h) if !h.trim().is_empty() => h,
        _ => return,
    };
    let Some(exe_pb) = resolve_protocol_target_executable() else {
        return;
    };
    let exec_path = exe_pb.to_string_lossy().to_string();
    let primary_icon_path = format!(
        "{}/.local/share/icons/hicolor/256x256/apps/sanctuary-os.png",
        home
    );

    if install_icons {
        let icon_bytes = include_bytes!("../../../icons/128x128@2x.png");
        let app_icon_dirs = [
            format!("{}/.local/share/icons/hicolor/256x256/apps", home),
            format!("{}/.local/share/icons/hicolor/128x128/apps", home),
            format!("{}/.local/share/icons/breeze/apps/64", home),
            format!("{}/.local/share/icons/breeze-dark/apps/64", home),
            format!("{}/.local/share/pixmaps", home),
        ];
        let mime_icon_dirs = [
            format!("{}/.local/share/icons/hicolor/256x256/mimetypes", home),
            format!("{}/.local/share/icons/hicolor/128x128/mimetypes", home),
            format!("{}/.local/share/icons/breeze/mimetypes/64", home),
            format!("{}/.local/share/icons/breeze-dark/mimetypes/64", home),
        ];

        for dir in &app_icon_dirs {
            let _ = std::fs::create_dir_all(dir);
            let _ = std::fs::write(format!("{}/sanctuary-os.png", dir), icon_bytes);
            let _ = std::fs::write(format!("{}/SanctuaryOS.png", dir), icon_bytes);
        }
        for dir in &mime_icon_dirs {
            let _ = std::fs::create_dir_all(dir);
            let _ = std::fs::write(format!("{}/sanctuary-os.png", dir), icon_bytes);
            let _ = std::fs::write(
                format!("{}/application-x-sanctuary-appimage.png", dir),
                icon_bytes,
            );
        }

        // Register high-priority XDG MIME rule so KDE Dolphin / Plasma displays the Sanctuary OS crest
        // directly on Sanctuary*.AppImage files in ~/Downloads and ~/Desktop instead of the generic .AppImage gear icon
        let mime_base_dir = format!("{}/.local/share/mime", home);
        let mime_pkg_dir = format!("{}/packages", mime_base_dir);
        let _ = std::fs::create_dir_all(&mime_pkg_dir);
        let mime_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-sanctuary-appimage">
    <sub-class-of type="application/vnd.appimage"/>
    <sub-class-of type="application/x-iso9660-appimage"/>
    <sub-class-of type="application/x-executable"/>
    <comment>Sanctuary OS AppImage</comment>
    <icon name="sanctuary-os"/>
    <generic-icon name="sanctuary-os"/>
    <glob pattern="Sanctuary*.AppImage" weight="80"/>
    <glob pattern="sanctuary*.AppImage" weight="80"/>
    <glob pattern="*SanctuaryOS*.AppImage" weight="80"/>
    <glob pattern="Sanctuary*.appimage" weight="80"/>
    <glob pattern="sanctuary*.appimage" weight="80"/>
  </mime-type>
</mime-info>
"#;
        let _ = std::fs::write(format!("{}/sanctuary-os.xml", mime_pkg_dir), mime_xml);
        let _ = std::process::Command::new("update-mime-database")
            .arg(&mime_base_dir)
            .output();

        if let Ok(meta) = std::fs::metadata(&exec_path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = std::fs::set_permissions(&exec_path, perms);
        }
        let icon_file_uri = format!("file://{}", primary_icon_path);
        let _ = std::process::Command::new("gio")
            .args(["set", &exec_path, "metadata::custom-icon", &icon_file_uri])
            .output();
        let _ = std::process::Command::new("gio")
            .args(["set", &exec_path, "metadata::trusted", "true"])
            .output();
    }

    let mut scheme_mimes = vec![
        "x-scheme-handler/sanctuary".to_string(),
        "x-scheme-handler/sanctuary-uplink".to_string(),
    ];
    if prefs.nxm {
        scheme_mimes.push("x-scheme-handler/nxm".to_string());
    }
    if prefs.ror2mm {
        scheme_mimes.push("x-scheme-handler/ror2mm".to_string());
    }
    if prefs.curseforge {
        scheme_mimes.push("x-scheme-handler/curseforge".to_string());
    }
    let mime_type_line = format!("{};", scheme_mimes.join(";"));

    // Note: Do NOT include TryExec= here because KDE's KDesktopFile::tryExec() does not support spaces
    // in filenames (e.g. "Sanctuary OS_0.6.0_amd64.AppImage") and falls back to a broken gear icon.
    let desktop_entry = format!(
        "[Desktop Entry]\nVersion=1.0\nType=Application\nName=Sanctuary OS\nComment=Sovereign Mod & Blueprint Operating System\nExec=\"{}\" %U\nIcon={}\nTerminal=false\nCategories=Game;Utility;\nMimeType={}\nStartupWMClass=SanctuaryOS\nStartupNotify=true\nX-KDE-SubstituteUID=false\n",
        exec_path, primary_icon_path, mime_type_line
    );

    let apps_dir = format!("{}/.local/share/applications", home);
    let _ = std::fs::create_dir_all(&apps_dir);
    let app_desktop_path = format!("{}/sanctuary-os.desktop", apps_dir);
    if std::fs::write(&app_desktop_path, &desktop_entry).is_ok() {
        if let Ok(meta) = std::fs::metadata(&app_desktop_path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = std::fs::set_permissions(&app_desktop_path, perms);
        }
    }

    if install_icons {
        let icon_file_uri = format!("file://{}", primary_icon_path);
        let user_desktop_dir = format!("{}/Desktop", home);
        if std::path::Path::new(&user_desktop_dir).is_dir() {
            let desktop_shortcut = format!("{}/Sanctuary OS.desktop", user_desktop_dir);
            if std::fs::write(&desktop_shortcut, &desktop_entry).is_ok() {
                if let Ok(meta) = std::fs::metadata(&desktop_shortcut) {
                    let mut perms = meta.permissions();
                    perms.set_mode(0o755);
                    let _ = std::fs::set_permissions(&desktop_shortcut, perms);
                }
                let _ = std::process::Command::new("gio")
                    .args(["set", &desktop_shortcut, "metadata::trusted", "true"])
                    .output();
                let _ = std::process::Command::new("gio")
                    .args([
                        "set",
                        &desktop_shortcut,
                        "metadata::custom-icon",
                        &icon_file_uri,
                    ])
                    .output();
            }
        }
    }

    let _ = std::process::Command::new("update-desktop-database")
        .arg(&apps_dir)
        .output();
    for mime in &scheme_mimes {
        let _ = std::process::Command::new("xdg-mime")
            .args(["default", "sanctuary-os.desktop", mime])
            .output();
    }
    if install_icons {
        let _ = std::process::Command::new("kbuildsycoca5")
            .arg("--noincremental")
            .output();
        let _ = std::process::Command::new("kbuildsycoca6")
            .arg("--noincremental")
            .output();
    }
}

pub fn sync_os_url_protocol_handlers(prefs: &crate::state::ProtocolHandlerPreferences) {
    #[cfg(target_os = "windows")]
    {
        let Some(exe) = resolve_protocol_target_executable() else {
            return;
        };
        let Some(exe_str) = exe.to_str() else {
            return;
        };
        register_windows_url_scheme("sanctuary", "Sanctuary OS Protocol", exe_str);
        register_windows_url_scheme("sanctuary-uplink", "Sanctuary OS Spoke Uplink", exe_str);

        for (scheme, label, enabled) in [
            ("nxm", "Sanctuary External Mod Link (NXM)", prefs.nxm),
            (
                "ror2mm",
                "Sanctuary External Mod Link (Thunderstore)",
                prefs.ror2mm,
            ),
            (
                "curseforge",
                "Sanctuary External Mod Link (CurseForge)",
                prefs.curseforge,
            ),
        ] {
            if enabled {
                register_windows_url_scheme(scheme, label, exe_str);
            } else {
                unregister_windows_url_scheme_if_owned(scheme);
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        sync_linux_desktop_integration(prefs, false);
    }
    #[cfg(target_os = "macos")]
    {
        // macOS URL schemes are declared statically in Info.plist CFBundleURLTypes.
        let _ = prefs;
    }
}

#[tauri::command(async)]
pub fn send_sanctuary_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let _ = &app;
        ensure_windows_aumid_registered();
        let toast_result = tauri_winrt_notification::Toast::new(SANCTUARY_NOTIFICATION_AUMID)
            .title(&title)
            .text1(&body)
            .show();

        if let Err(err) = toast_result {
            // Fallback to PowerShell App ID only if custom AUMID toast fails
            tauri_winrt_notification::Toast::new(
                tauri_winrt_notification::Toast::POWERSHELL_APP_ID,
            )
            .title(&title)
            .text1(&body)
            .show()
            .map_err(|fallback_err| format!("{:?} (fallback: {:?})", err, fallback_err))?;
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        use tauri_plugin_notification::NotificationExt;
        app.notification()
            .builder()
            .title(&title)
            .body(&body)
            .show()
            .map_err(|e| e.to_string())
    }
}


#[derive(Serialize, Deserialize, Clone)]
pub struct LocalDirectiveSnapshot {
    pub slug: String,
    pub file_path: String,
    pub content: String,
    pub modified_epoch_ms: u64,
}

#[cfg(debug_assertions)]
fn resolve_directive_file_path(slug: &str) -> Result<PathBuf, String> {
    let filename = match slug {
        "citizen_guide" => "Citizen Guide.md",
        "phase_roadmap" => "Phase Roadmap.md",
        "forking_guide" => "Sanctuary OS Forking & Architecture Guide.md",
        "master_architecture" => "Master Architecture & Feature Document.md",
        "master_protocols" => "Master Protocol List.md",
        "open_web_preservation" => "Docs/open_web_and_preservation_stance.md",
        "why_switch" => "Docs/public_comparison_page_why_switch_to_sanctuary_os.md",
        "zero_reinstall_migration" => "Docs/zero_reinstall_player_creator_migration_guide.md",
        "competitor_comparison" => "Docs/modding_ecosystem_competitor_comparison.md",
        "technical_deep_dive" => "Docs/technical_deep_dive_formats_malware_cloud_traps.md",
        "partner_spoke_pitch" => "Docs/executive_partner_spoke_pitch_matrix.md",
        "dmca_ownership_sop" => "Docs/dmca_and_ownership_dispute_sop.md",
        "moderation_appeals_sop" => "Docs/moderation_appeals_and_remediation_sop.md",
        "verified_mason_spoke_sop" => "Docs/verified_mason_and_spoke_governance_sop.md",
        "spoke_migration_trademark" => "Docs/spoke_schema_migration_and_trademark_policy.md",
        "compliance_protocol" => "Compliance Protocol.md",
        "partners_agreement" => "Partners Agreement.md",
        "eula" => "EULA.md",
        "privacy" => "Privacy Policy.md",
        "terms" => "Terms of Service.md",
        "release_notes_public" => "Release Notes (Community Blog).md",
        "release_notes_dev" => "Release Notes (Dev).md",
        "changelog_running" => "changelog (running).md",
        "changelog_dev" => "changelog.md",
        _ => return Err(format!("Unknown directive slug: {}", slug)),
    };

    for prefix in ["../../", "../", "./"] {
        let candidate = PathBuf::from(format!("{}{}", prefix, filename));
        if candidate.exists() {
            return Ok(candidate);
        }
    }
    Ok(PathBuf::from(format!("../../{}", filename)))
}

#[tauri::command(async)]
pub fn read_local_directives() -> Result<Vec<LocalDirectiveSnapshot>, String> {
    #[cfg(not(debug_assertions))]
    {
        return Err("Local directive editing is disabled in production builds.".into());
    }
    #[cfg(debug_assertions)]
    {
    let slugs = [
        "citizen_guide",
        "phase_roadmap",
        "forking_guide",
        "master_architecture",
        "master_protocols",
        "open_web_preservation",
        "why_switch",
        "zero_reinstall_migration",
        "competitor_comparison",
        "technical_deep_dive",
        "partner_spoke_pitch",
        "dmca_ownership_sop",
        "moderation_appeals_sop",
        "verified_mason_spoke_sop",
        "spoke_migration_trademark",
        "compliance_protocol",
        "partners_agreement",
        "eula",
        "privacy",
        "terms",
        "release_notes_public",
        "release_notes_dev",
        "changelog_running",
        "changelog_dev",
    ];
    let mut results = Vec::new();
    for slug in slugs {
        let path = resolve_directive_file_path(slug)?;
        if path.exists() {
            let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
            let modified_epoch_ms = std::fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            results.push(LocalDirectiveSnapshot {
                slug: slug.to_string(),
                file_path: path.to_string_lossy().to_string(),
                content,
                modified_epoch_ms,
            });
        }
    }
    Ok(results)
    }
}

#[tauri::command(async)]
pub fn write_local_directive(slug: String, content: String) -> Result<u64, String> {
    #[cfg(not(debug_assertions))]
    {
        let _ = (slug, content);
        return Err("Local directive editing is disabled in production builds.".into());
    }
    #[cfg(debug_assertions)]
    {
    let path = resolve_directive_file_path(&slug)?;
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    let modified_epoch_ms = std::fs::metadata(&path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(modified_epoch_ms)
    }
}


#[cfg(target_os = "windows")]
fn sanitize_screenshot_segment(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().replace(' ', "_");
    if trimmed.is_empty() {
        "Sanctuary".to_string()
    } else {
        trimmed
    }
}

pub fn resolve_screenshots_base_dir() -> PathBuf {
    let coords = crate::commands::state_ops::get_saved_coordinates();
    if !coords.vault_path.trim().is_empty() {
        return PathBuf::from(coords.vault_path.trim()).join("Screenshots");
    }
    dirs::desktop_dir()
        .or_else(dirs::picture_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("Sanctuary_Screenshots")
}

#[tauri::command(async)]
pub fn get_screenshots_root_dir() -> Result<String, String> {
    let base = resolve_screenshots_base_dir();
    let _ = std::fs::create_dir_all(&base);
    Ok(base.to_string_lossy().to_string())
}

#[tauri::command(async)]
pub fn open_screenshots_dir() -> Result<String, String> {
    let base = resolve_screenshots_base_dir();
    let _ = std::fs::create_dir_all(&base);
    let path_str = base.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(path_str)
}

#[tauri::command(async)]
pub fn open_folder(path: String) -> Result<(), String> {
    let raw_p = PathBuf::from(path.trim());
    if !raw_p.exists() {
        return Err("Path does not exist".into());
    }
    let resolved_p = crate::utils::resolve_canonical_target(&raw_p)?;
    if crate::utils::is_blocked_sensitive_or_system_path(&resolved_p) {
        return Err("Blocked: Refusing to open protected system directory.".into());
    }
    let coords = crate::commands::state_ops::get_saved_coordinates();
    let mut allowed_roots = crate::utils::get_allowed_config_roots(&coords);
    let screenshots_dir = resolve_screenshots_base_dir();
    if !screenshots_dir.as_os_str().is_empty() {
        allowed_roots.push(screenshots_dir);
    }
    if !allowed_roots.is_empty() {
        crate::utils::ensure_path_within_roots(&resolved_p, &allowed_roots)?;
    }

    let p = resolved_p;
    #[cfg(target_os = "windows")]
    {
        if p.is_file() {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", p.to_string_lossy()))
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("explorer")
                .arg(&p)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        let inside_app_bundle = p.ancestors().any(|anc| {
            anc.extension()
                .and_then(|e| e.to_str())
                .map_or(false, |e| e.eq_ignore_ascii_case("app"))
        });
        if p.is_file() || inside_app_bundle {
            std::process::Command::new("open")
                .arg("-R")
                .arg(&p)
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("open")
                .arg(&p)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir_to_open = if p.is_file() {
            p.parent().unwrap_or(&p).to_path_buf()
        } else {
            p
        };
        std::process::Command::new("xdg-open")
            .arg(&dir_to_open)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

#[cfg(target_os = "windows")]
fn write_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let mut crc_input = Vec::with_capacity(4 + data.len());
    crc_input.extend_from_slice(chunk_type);
    crc_input.extend_from_slice(data);
    let crc = crc32_ieee(&crc_input);
    out.extend_from_slice(&crc.to_be_bytes());
}

#[cfg(target_os = "windows")]
fn encode_bgra_to_png(width: u32, height: u32, bgra: &[u8]) -> Result<Vec<u8>, String> {
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    let row_bytes = (width as usize) * 4;
    let mut raw_scanlines = Vec::with_capacity((row_bytes + 1) * (height as usize));

    for y in 0..(height as usize) {
        raw_scanlines.push(0u8);
        let row_start = y * row_bytes;
        let row = &bgra[row_start..row_start + row_bytes];
        for px in row.chunks_exact(4) {
            raw_scanlines.push(px[2]);
            raw_scanlines.push(px[1]);
            raw_scanlines.push(px[0]);
            raw_scanlines.push(255u8);
        }
    }

    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(&raw_scanlines)
        .map_err(|e| format!("PNG compression failed: {}", e))?;
    let compressed = encoder
        .finish()
        .map_err(|e| format!("PNG stream finish failed: {}", e))?;

    let mut png = Vec::with_capacity(64 + compressed.len());
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8);
    ihdr.push(6);
    ihdr.push(0);
    ihdr.push(0);
    ihdr.push(0);
    write_png_chunk(&mut png, b"IHDR", &ihdr);
    write_png_chunk(&mut png, b"IDAT", &compressed);
    write_png_chunk(&mut png, b"IEND", &[]);

    Ok(png)
}

#[tauri::command]
pub async fn capture_window_screenshot(
    app_handle: tauri::AppHandle,
    theme_folder: String,
    file_name: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        #[cfg(target_os = "windows")]
        {
            #[repr(C)]
            struct WinRect {
                left: i32,
                top: i32,
                right: i32,
                bottom: i32,
            }

            #[repr(C)]
            struct BitmapInfoHeader {
                bi_size: u32,
                bi_width: i32,
                bi_height: i32,
                bi_planes: u16,
                bi_bit_count: u16,
                bi_compression: u32,
                bi_size_image: u32,
                bi_x_pels_per_meter: i32,
                bi_y_pels_per_meter: i32,
                bi_clr_used: u32,
                bi_clr_important: u32,
            }

            #[link(name = "user32")]
            extern "system" {
                fn GetClientRect(hwnd: isize, lprect: *mut WinRect) -> i32;
                fn GetDC(hwnd: isize) -> isize;
                fn ReleaseDC(hwnd: isize, hdc: isize) -> i32;
                fn PrintWindow(hwnd: isize, hdc_blt: isize, n_flags: u32) -> i32;
            }

            #[link(name = "gdi32")]
            extern "system" {
                fn CreateCompatibleDC(hdc: isize) -> isize;
                fn DeleteDC(hdc: isize) -> i32;
                fn CreateDIBSection(
                    hdc: isize,
                    pbmi: *const BitmapInfoHeader,
                    usage: u32,
                    ppv_bits: *mut *mut u8,
                    h_section: isize,
                    offset: u32,
                ) -> isize;
                fn SelectObject(hdc: isize, h: isize) -> isize;
                fn DeleteObject(ho: isize) -> i32;
            }

            let hwnd_raw = if let Some(win) = app_handle.get_window("main") {
                win.hwnd().map_err(|e| e.to_string())?
            } else if let Some(wv_win) = app_handle.get_webview_window("main") {
                wv_win.hwnd().map_err(|e| e.to_string())?
            } else if let Some((_, win)) = app_handle.windows().into_iter().next() {
                win.hwnd().map_err(|e| e.to_string())?
            } else {
                return Err("Main application window not found.".to_string());
            };
            let hwnd = hwnd_raw.0 as isize;

            unsafe {
                let mut rect = WinRect {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                };
                if GetClientRect(hwnd, &mut rect) == 0 {
                    return Err("GetClientRect failed for main window.".into());
                }
                let width = (rect.right - rect.left).max(1);
                let height = (rect.bottom - rect.top).max(1);

                let hdc_win = GetDC(hwnd);
                if hdc_win == 0 {
                    return Err("GetDC failed for main window.".into());
                }

                let hdc_mem = CreateCompatibleDC(hdc_win);
                if hdc_mem == 0 {
                    ReleaseDC(hwnd, hdc_win);
                    return Err("CreateCompatibleDC failed.".into());
                }

                let bmi = BitmapInfoHeader {
                    bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                    bi_width: width,
                    bi_height: -height,
                    bi_planes: 1,
                    bi_bit_count: 32,
                    bi_compression: 0,
                    bi_size_image: (width * height * 4) as u32,
                    bi_x_pels_per_meter: 0,
                    bi_y_pels_per_meter: 0,
                    bi_clr_used: 0,
                    bi_clr_important: 0,
                };

                let mut bits_ptr: *mut u8 = std::ptr::null_mut();
                let hbitmap = CreateDIBSection(hdc_mem, &bmi, 0, &mut bits_ptr, 0, 0);
                if hbitmap == 0 || bits_ptr.is_null() {
                    DeleteDC(hdc_mem);
                    ReleaseDC(hwnd, hdc_win);
                    return Err("CreateDIBSection failed.".into());
                }

                let old_obj = SelectObject(hdc_mem, hbitmap);
                let rendered = PrintWindow(hwnd, hdc_mem, 2);
                if rendered == 0 {
                    let _ = PrintWindow(hwnd, hdc_mem, 0);
                }

                let byte_len = (width as usize) * (height as usize) * 4;
                let pixel_slice = std::slice::from_raw_parts(bits_ptr, byte_len);
                let png_bytes = encode_bgra_to_png(width as u32, height as u32, pixel_slice);

                SelectObject(hdc_mem, old_obj);
                DeleteObject(hbitmap);
                DeleteDC(hdc_mem);
                ReleaseDC(hwnd, hdc_win);

                let png_data = png_bytes?;
                let safe_theme = sanitize_screenshot_segment(&theme_folder);
                let safe_file = sanitize_screenshot_segment(&file_name);
                let out_dir = resolve_screenshots_base_dir().join(&safe_theme);
                std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
                let out_file = out_dir.join(format!("{}.png", safe_file));
                crate::utils::atomic_write_bytes(&out_file, &png_data)?;

                Ok(out_file.to_string_lossy().to_string())
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (app_handle, theme_folder, file_name);
            Err("Native window capture is only supported on Windows.".into())
        }
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

