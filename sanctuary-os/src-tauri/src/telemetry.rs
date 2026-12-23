use sysinfo::{Disks, System};

#[derive(serde::Serialize)]
pub struct SystemTelemetry {
    pub logical_cores: usize,
    pub physical_cores: usize,
    pub total_memory: u64,
    pub total_swap: u64,
    pub host_os: String,
    pub disk_total: u64,
    pub disk_used: u64,
}

#[tauri::command]
pub async fn fetch_system_telemetry() -> Result<SystemTelemetry, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let sys_mutex = SYS.get_or_init(|| {
            let mut s = sysinfo::System::new();
            s.refresh_cpu_usage();
            s.refresh_memory();
            Mutex::new(s)
        });

        let mut sys = sys_mutex
            .lock()
            .map_err(|_| "Failed to lock system mutex")?;
        sys.refresh_memory();
        sys.refresh_cpu_usage();

        let disks = Disks::new_with_refreshed_list();
        let mut disk_total: u64 = 0;
        let mut disk_used: u64 = 0;
        let mut seen_mounts = std::collections::HashSet::new();

        for disk in disks.list() {
            let total = disk.total_space();
            if total == 0 || disk.is_removable() {
                continue;
            }
            let mount_key = disk.mount_point().to_string_lossy().to_lowercase();
            let dev_key = disk.name().to_string_lossy().to_lowercase();
            let dedup_key = if !dev_key.is_empty() { dev_key } else { mount_key };
            if !seen_mounts.insert(dedup_key) {
                continue;
            }
            disk_total = disk_total.saturating_add(total);
            disk_used = disk_used.saturating_add(total.saturating_sub(disk.available_space()));
        }

        Ok(SystemTelemetry {
            logical_cores: sys.cpus().len(),
            physical_cores: sysinfo::System::physical_core_count().unwrap_or(0),
            total_memory: sys.total_memory(),
            total_swap: sys.total_swap(),
            host_os: System::long_os_version().unwrap_or_else(|| "Unknown".to_string()),
            disk_total,
            disk_used,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_directory_size(path: String, exclude_dirs: Option<Vec<String>>) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = std::path::PathBuf::from(path.trim());
        if p.as_os_str().is_empty() || !p.exists() {
            return Ok(0);
        }
        let coords = crate::commands::state_ops::get_saved_coordinates();
        let allowed_roots = crate::utils::get_allowed_config_roots(&coords);
        if allowed_roots.is_empty() {
            return Err("Blocked: No configured workspace roots to measure directory size.".into());
        }
        let canon = crate::utils::ensure_path_within_roots(&p, &allowed_roots)?;

        let excluded_lower: std::collections::HashSet<String> = exclude_dirs
            .unwrap_or_default()
            .into_iter()
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty())
            .collect();

        let mut total_size: u64 = 0;
        let mut engine_core_seen = false;

        let mut walker = walkdir::WalkDir::new(&canon).follow_links(false).into_iter();
        while let Some(Ok(entry)) = walker.next() {
            let name = entry.file_name().to_string_lossy();

            if entry.depth() > 0 && entry.file_type().is_dir() {
                if excluded_lower.contains(&name.to_lowercase()) {
                    walker.skip_current_dir();
                    continue;
                }
                // Cheap hardlink deduplication: only count the first Engine_Core we see
                if name.starts_with("Engine_Core") {
                    if engine_core_seen {
                        walker.skip_current_dir();
                        continue;
                    }
                    engine_core_seen = true;
                }
            }

            if entry.file_type().is_file() {
                if let Ok(metadata) = entry.metadata() {
                    total_size = total_size.saturating_add(metadata.len());
                }
            }
        }
        Ok(total_size)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
pub struct AppFootprint {
    pub memory_used: u64,
    pub memory_private: u64,
    pub cpu_usage: f32,
    pub disk_read: u64,
    pub disk_written: u64,
}

#[cfg(target_os = "windows")]
fn get_private_usage() -> u64 {
    use std::mem::size_of;
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX};
    use windows::Win32::System::Threading::GetCurrentProcess;

    unsafe {
        let process = GetCurrentProcess();
        let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
        let cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;

        if GetProcessMemoryInfo(process, &mut counters as *mut _ as *mut _, cb).is_ok() {
            counters.PrivateUsage as u64
        } else {
            0
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn get_private_usage() -> u64 {
    0
}

use std::sync::{Mutex, OnceLock};

static SYS: OnceLock<Mutex<sysinfo::System>> = OnceLock::new();

#[tauri::command]
pub async fn fetch_app_footprint() -> Result<AppFootprint, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let pid = sysinfo::get_current_pid().map_err(|e| e.to_string())?;

        let sys_mutex = SYS.get_or_init(|| Mutex::new(sysinfo::System::new()));

        let mut sys = sys_mutex
            .lock()
            .map_err(|_| "Failed to lock system mutex")?;
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);

        if let Some(process) = sys.process(pid) {
            let disk_usage = process.disk_usage();
            Ok(AppFootprint {
                memory_used: process.memory(),
                memory_private: get_private_usage(),
                cpu_usage: process.cpu_usage(),
                disk_read: disk_usage.read_bytes,
                disk_written: disk_usage.written_bytes,
            })
        } else {
            Err("Process not found".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
