#[allow(unused_imports)]
use crate::commands::state_ops::*;
#[allow(unused_imports)]
use crate::state::*;
#[allow(unused_imports)]
use crate::utils::*;
#[allow(unused_imports)]
use serde::{Deserialize, Serialize};
#[allow(unused_imports)]
use std::path::{Path, PathBuf};
#[allow(unused_imports)]
use std::sync::Arc;
#[allow(unused_imports)]
use tauri::{Emitter, Manager};
#[allow(unused_imports)]
use super::{inspect_and_restore::*, snapshot_ops::*};

static SNAPSHOT_CANCEL_REQUESTED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static SNAPSHOT_ACTIVE_RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

pub(super) struct SnapshotRunGuard;

impl SnapshotRunGuard {
    pub(super) fn acquire() -> Self {
        SNAPSHOT_ACTIVE_RUNNING.store(true, std::sync::atomic::Ordering::SeqCst);
        Self
    }
}

impl Drop for SnapshotRunGuard {
    fn drop(&mut self) {
        SNAPSHOT_ACTIVE_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

pub(super) fn is_snapshot_currently_running() -> bool {
    SNAPSHOT_ACTIVE_RUNNING.load(std::sync::atomic::Ordering::SeqCst)
}

pub(super) fn reset_snapshot_cancel() {
    SNAPSHOT_CANCEL_REQUESTED.store(false, std::sync::atomic::Ordering::SeqCst);
}

pub(super) fn request_snapshot_cancel() {
    SNAPSHOT_CANCEL_REQUESTED.store(true, std::sync::atomic::Ordering::SeqCst);
}

pub(super) fn is_snapshot_cancel_requested() -> bool {
    SNAPSHOT_CANCEL_REQUESTED.load(std::sync::atomic::Ordering::Relaxed)
}

pub(super) fn copy_file_with_progress<F>(
    src: &Path,
    dest: &Path,
    src_len: u64,
    src_mtime: Option<std::time::SystemTime>,
    set_readonly: bool,
    mut on_chunk: F,
) -> std::io::Result<()>
where
    F: FnMut(u64),
{
    use std::io::{Read, Write};

    // Strict Copy-on-Write (Break-Before-Write): always unlink dest first so we never
    // overwrite a shared hardlink in-place.
    if dest.exists() {
        if let Ok(dm) = std::fs::metadata(dest) {
            if dm.permissions().readonly() {
                let mut p = dm.permissions();
                p.set_readonly(false);
                let _ = std::fs::set_permissions(dest, p);
            }
        }
        let _ = std::fs::remove_file(dest);
    }

    if is_snapshot_cancel_requested() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::Interrupted,
            "BACKUP_CANCELLED",
        ));
    }

    const STREAM_THRESHOLD: u64 = 4 * 1024 * 1024; // 4 MB
    if src_len < STREAM_THRESHOLD {
        std::fs::copy(src, dest)?;
        if let Some(mtime) = src_mtime {
            let _ = filetime::set_file_mtime(dest, filetime::FileTime::from_system_time(mtime));
        }
        if let Ok(dm) = std::fs::metadata(dest) {
            if dm.permissions().readonly() != set_readonly {
                let mut p = dm.permissions();
                p.set_readonly(set_readonly);
                let _ = std::fs::set_permissions(dest, p);
            }
        }
        on_chunk(src_len);
        return Ok(());
    }

    let mut src_file = std::fs::File::open(src)?;
    let mut dest_file = std::fs::File::create(dest)?;
    let mut buf = vec![0u8; 4 * 1024 * 1024]; // 4 MB streaming buffer
    let mut copied: u64 = 0;

    loop {
        if is_snapshot_cancel_requested() {
            drop(dest_file);
            let _ = std::fs::remove_file(dest);
            return Err(std::io::Error::new(
                std::io::ErrorKind::Interrupted,
                "BACKUP_CANCELLED",
            ));
        }
        let n = src_file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        dest_file.write_all(&buf[..n])?;
        copied += n as u64;
        on_chunk(n as u64);
    }

    if copied < src_len {
        on_chunk(src_len - copied);
    }

    let _ = dest_file.flush();
    if let Some(mtime) = src_mtime {
        let _ = dest_file.set_modified(mtime);
    }
    drop(dest_file);

    if let Some(mtime) = src_mtime {
        let _ = filetime::set_file_mtime(dest, filetime::FileTime::from_system_time(mtime));
    }

    if let Ok(dm) = std::fs::metadata(dest) {
        if dm.permissions().readonly() != set_readonly {
            let mut p = dm.permissions();
            p.set_readonly(set_readonly);
            let _ = std::fs::set_permissions(dest, p);
        }
    }

    Ok(())
}

pub(super) fn set_file_readonly_flag(path: &Path, readonly: bool) {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.permissions().readonly() != readonly {
            let mut perms = meta.permissions();
            perms.set_readonly(readonly);
            let _ = std::fs::set_permissions(path, perms);
        }
    }
}

pub(super) fn ensure_file_writable(path: &Path) {
    set_file_readonly_flag(path, false);
}

/// Checks whether two paths resolve to the exact same physical inode / NTFS MFT file index.
/// Time Capsule enforces that live mutable game/save files NEVER share a physical inode with
/// sealed snapshot files inside `.sanctuary_backups` (whereas unchanged files across two sealed
/// snapshots DO share an immutable read-only inode for 0-byte delta deduplication).
pub(crate) fn are_same_physical_inode(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(ma), Ok(mb)) = (std::fs::metadata(a), std::fs::metadata(b)) {
            return ma.dev() == mb.dev() && ma.ino() == mb.ino();
        }
        false
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };

        let (Ok(fa), Ok(fb)) = (std::fs::File::open(a), std::fs::File::open(b)) else {
            return false;
        };
        unsafe {
            let mut info_a = BY_HANDLE_FILE_INFORMATION::default();
            let mut info_b = BY_HANDLE_FILE_INFORMATION::default();
            let ha = HANDLE(fa.as_raw_handle());
            let hb = HANDLE(fb.as_raw_handle());
            if GetFileInformationByHandle(ha, &mut info_a).is_ok()
                && GetFileInformationByHandle(hb, &mut info_b).is_ok()
            {
                return info_a.dwVolumeSerialNumber == info_b.dwVolumeSerialNumber
                    && info_a.nFileIndexHigh == info_b.nFileIndexHigh
                    && info_a.nFileIndexLow == info_b.nFileIndexLow;
            }
        }
        false
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (a, b);
        false
    }
}

/// Attempts a kernel-level Copy-on-Write reflink clone (APFS `clonefile` on macOS,
/// Btrfs/XFS/bcachefs `FICLONE` on Linux) that allocates an independent inode sharing
/// physical extents until either side is modified in-place. Returns `false` on filesystems
/// without kernel reflink support (e.g. NTFS / ext4) so callers fall back to an isolated copy.
pub(super) fn try_cow_reflink_with_meta(
    src: &Path,
    dest: &Path,
    src_mtime: Option<std::time::SystemTime>,
    set_readonly: bool,
) -> bool {
    unlink_dest_break_cow(dest);

    let cloned = {
        #[cfg(target_os = "macos")]
        {
            use std::ffi::CString;
            use std::os::unix::ffi::OsStrExt;
            extern "C" {
                fn clonefile(
                    src: *const std::os::raw::c_char,
                    dst: *const std::os::raw::c_char,
                    flags: u32,
                ) -> std::os::raw::c_int;
            }
            if let (Ok(c_src), Ok(c_dst)) = (
                CString::new(src.as_os_str().as_bytes()),
                CString::new(dest.as_os_str().as_bytes()),
            ) {
                // CLONE_NOFOLLOW = 0x0001
                unsafe { clonefile(c_src.as_ptr(), c_dst.as_ptr(), 0x0001) == 0 }
            } else {
                false
            }
        }
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::io::AsRawFd;
            extern "C" {
                fn ioctl(fd: std::os::raw::c_int, request: std::os::raw::c_ulong, ...) -> std::os::raw::c_int;
            }
            const FICLONE: std::os::raw::c_ulong = 0x4004_9409;
            if let (Ok(src_f), Ok(dst_f)) = (std::fs::File::open(src), std::fs::File::create(dest))
            {
                let ok = unsafe { ioctl(dst_f.as_raw_fd(), FICLONE, src_f.as_raw_fd()) == 0 };
                drop(dst_f);
                if !ok {
                    let _ = std::fs::remove_file(dest);
                }
                ok
            } else {
                false
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            let _ = src;
            false
        }
    };

    if cloned {
        if let Some(mtime) = src_mtime {
            let _ = filetime::set_file_mtime(dest, filetime::FileTime::from_system_time(mtime));
        }
        set_file_readonly_flag(dest, set_readonly);
        return true;
    }

    false
}

pub(super) fn unlink_dest_break_cow(dest: &Path) {
    if let Ok(sym_meta) = std::fs::symlink_metadata(dest) {
        if sym_meta.file_type().is_symlink() {
            let _ = std::fs::remove_file(dest).or_else(|_| std::fs::remove_dir(dest));
            return;
        }
        if sym_meta.permissions().readonly() {
            let mut perms = sym_meta.permissions();
            perms.set_readonly(false);
            let _ = std::fs::set_permissions(dest, perms);
        }
        let _ = std::fs::remove_file(dest);
    }
}

pub(super) fn seal_snapshot_parallel_cow(
    app: &tauri::AppHandle,
    files_to_backup: &[PathBuf],
    source_root: &Path,
    backup_path: &Path,
    previous_backup: &Option<PathBuf>,
    action_label: &str,
    allow_live_pointer_links: bool,
    source_substitutions: &std::collections::HashMap<String, PathBuf>,
) -> (
    u64,
    u64,
    std::collections::HashSet<String>,
    Vec<String>,
    Vec<String>,
) {
    use rayon::prelude::*;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    let prefix_lower = source_root.to_string_lossy().to_lowercase();
    let _ = allow_live_pointer_links;
    let same_fs_prev_link = previous_backup
        .as_ref()
        .map(|prev| crate::utils::are_paths_on_same_filesystem(prev, backup_path))
        .unwrap_or(false);

    struct FileJob {
        src_path: PathBuf,
        stripped: PathBuf,
        rel_norm: String,
        dest_path: PathBuf,
    }

    struct ClassifiedJob {
        src_path: PathBuf,
        rel_norm: String,
        dest_path: PathBuf,
        prev_file: Option<PathBuf>,
        src_len: u64,
        src_mtime: Option<std::time::SystemTime>,
        existed_in_prev: bool,
        unchanged_from_prev: bool,
        expects_physical_copy: bool,
    }

    let mut current_rel_set = std::collections::HashSet::with_capacity(files_to_backup.len());
    let mut unique_dirs = std::collections::HashSet::new();
    let mut jobs = Vec::with_capacity(files_to_backup.len());

    for file_path in files_to_backup {
        let stripped = if let Ok(rel) = file_path.strip_prefix(source_root) {
            rel.to_path_buf()
        } else {
            let full_str = file_path.to_string_lossy();
            let path_lower = full_str.to_lowercase();
            if path_lower.starts_with(&prefix_lower) {
                let stripped_str = &full_str[prefix_lower.len()..];
                let stripped_str = stripped_str.trim_start_matches(|c| c == '/' || c == '\\');
                PathBuf::from(stripped_str)
            } else {
                PathBuf::from(file_path.file_name().unwrap_or_default())
            }
        };

        let rel_norm = stripped.to_string_lossy().replace('\\', "/");
        if rel_norm.is_empty() || rel_norm.split('/').any(|part| part.starts_with('.')) {
            continue;
        }
        let rel_lower = rel_norm.to_lowercase();
        if !current_rel_set.insert(rel_norm.clone()) {
            continue;
        }

        let effective_src = source_substitutions
            .get(&rel_lower)
            .cloned()
            .unwrap_or_else(|| file_path.clone());

        let dest_path = backup_path.join(&stripped);
        if let Some(parent) = dest_path.parent() {
            unique_dirs.insert(parent.to_path_buf());
        }

        jobs.push(FileJob {
            src_path: effective_src,
            stripped,
            rel_norm,
            dest_path,
        });
    }

    let total = jobs.len();

    // Pre-create all unique destination directories once up front
    for dir in unique_dirs {
        let _ = std::fs::create_dir_all(&dir);
    }

    // Fast parallel metadata pre-pass (~15-30ms) to compute delta math vs previous snapshot
    // and classify pointer hardlinks vs physical byte copies.
    let total_size_atomic = AtomicU64::new(0);
    let planned_copy_bytes_atomic = AtomicU64::new(0);

    let classified_jobs: Vec<ClassifiedJob> = jobs
        .into_par_iter()
        .map(|job| {
            let src_meta = job.src_path.metadata().ok();
            let src_len = src_meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let src_mtime = src_meta.as_ref().and_then(|m| m.modified().ok());
            total_size_atomic.fetch_add(src_len, Ordering::Relaxed);

            let mut existed_in_prev = false;
            let mut unchanged_from_prev = false;
            let mut prev_file_opt = None;

            if let Some(prev) = previous_backup {
                let prev_file = prev.join(&job.stripped);
                if let Ok(prev_meta) = prev_file.metadata() {
                    if prev_meta.is_file() {
                        existed_in_prev = true;
                        // Only link to prev_file if it is unchanged AND does not dangerously share
                        // a writable inode with the live mutable source file.
                        if src_len == prev_meta.len()
                            && src_mtime == prev_meta.modified().ok()
                            && !are_same_physical_inode(&job.src_path, &prev_file)
                        {
                            unchanged_from_prev = true;
                        }
                    }
                }
                prev_file_opt = Some(prev_file);
            }

            let expects_physical_copy = !(unchanged_from_prev && same_fs_prev_link);
            if expects_physical_copy {
                planned_copy_bytes_atomic.fetch_add(src_len, Ordering::Relaxed);
            }

            ClassifiedJob {
                src_path: job.src_path,
                rel_norm: job.rel_norm,
                dest_path: job.dest_path,
                prev_file: prev_file_opt,
                src_len,
                src_mtime,
                existed_in_prev,
                unchanged_from_prev,
                expects_physical_copy,
            }
        })
        .collect();

    const FILE_OP_WEIGHT: u64 = 128 * 1024; // 128 KB baseline weight per file operation
    let planned_copy_bytes = planned_copy_bytes_atomic.load(Ordering::Relaxed);
    let total_work = ((total as u64).saturating_mul(FILE_OP_WEIGHT))
        .saturating_add(planned_copy_bytes)
        .max(1);

    let (mut heavy_copy_jobs, regular_jobs): (Vec<ClassifiedJob>, Vec<ClassifiedJob>) =
        classified_jobs
            .into_iter()
            .partition(|j| j.expects_physical_copy && j.src_len >= 4 * 1024 * 1024);

    heavy_copy_jobs.sort_by(|a, b| b.src_len.cmp(&a.src_len));

    let diff_size_atomic = AtomicU64::new(0);
    let done_atomic = AtomicUsize::new(0);
    let work_done_atomic = AtomicU64::new(0);
    let last_emit = std::sync::Mutex::new(std::time::Instant::now());
    let added_mutex = std::sync::Mutex::new(Vec::new());
    let updated_mutex = std::sync::Mutex::new(Vec::new());

    let emit_progress = |current_file: &str, force: bool| {
        let should_emit = if force {
            true
        } else if let Ok(mut guard) = last_emit.try_lock() {
            if guard.elapsed() > std::time::Duration::from_millis(40) {
                *guard = std::time::Instant::now();
                true
            } else {
                false
            }
        } else {
            false
        };

        if should_emit {
            let done = done_atomic.load(Ordering::Relaxed);
            let work_done = work_done_atomic.load(Ordering::Relaxed).min(total_work);
            let work_ratio = (work_done as f64 / total_work as f64).clamp(0.0, 1.0);
            let current_pct = if total > 0 {
                ((work_ratio * 99.0).round() as usize).clamp(1, 99)
            } else {
                0
            };
            let display_files_done = if planned_copy_bytes > 0 && done < total {
                ((work_ratio * total as f64).floor() as usize).clamp(done.min(1), total.saturating_sub(1))
            } else {
                done
            };
            let _ = app.emit(
                "backup-progress",
                serde_json::json!({
                    "current": current_pct,
                    "total": 100,
                    "files_done": display_files_done,
                    "files_total": total,
                    "current_file": current_file,
                    "action": action_label
                }),
            );
        }
    };

    let process_job = |job: &ClassifiedJob| {
        if is_snapshot_cancel_requested() {
            return;
        }
        // Record delta math against previous snapshot regardless of whether written via hardlink pointer or byte copy
        if !job.unchanged_from_prev {
            diff_size_atomic.fetch_add(job.src_len, Ordering::Relaxed);
            if previous_backup.is_some() {
                if job.existed_in_prev {
                    if let Ok(mut u) = updated_mutex.lock() {
                        u.push(job.rel_norm.clone());
                    }
                } else if let Ok(mut a) = added_mutex.lock() {
                    a.push(job.rel_norm.clone());
                }
            }
        }

        let mut linked = false;

        if job.dest_path.exists() {
            unlink_dest_break_cow(&job.dest_path);
        }

        // 1. Snapshot-to-Snapshot Deduplication (0 extra bytes):
        // Unchanged files hardlink strictly from `prev_file` inside `.sanctuary_backups`
        // (both read-only, completely isolated from live mutable game/save paths).
        if job.unchanged_from_prev && same_fs_prev_link {
            if let Some(ref prev_file) = job.prev_file {
                set_file_readonly_flag(prev_file, true);
                if std::fs::hard_link(prev_file, &job.dest_path).is_ok() {
                    linked = true;
                }
            }
        }

        // 2. Kernel CoW Reflink (APFS / Btrfs / XFS):
        // Instant 0-byte clone with an independent inode that automatically breaks sharing on write.
        if !linked
            && !crate::utils::is_symlink_or_reparse_point(&job.src_path)
            && try_cow_reflink_with_meta(&job.src_path, &job.dest_path, job.src_mtime, true)
        {
            linked = true;
            if job.expects_physical_copy {
                work_done_atomic.fetch_add(job.src_len, Ordering::Relaxed);
            }
        }

        // 3. Isolated Read-Only Snapshot Copy (NTFS / ext4 baseline & changed delta files):
        // Never share a live mutable inode with `.sanctuary_backups` so in-place launcher/game
        // writes can NEVER mutate historical backups.
        if !linked {
            let copy_res = copy_file_with_progress(
                &job.src_path,
                &job.dest_path,
                job.src_len,
                job.src_mtime,
                true,
                |chunk_bytes| {
                    if job.expects_physical_copy {
                        work_done_atomic.fetch_add(chunk_bytes, Ordering::Relaxed);
                    }
                    emit_progress(&job.rel_norm, false);
                },
            );
            if copy_res.is_err() && job.expects_physical_copy {
                work_done_atomic.fetch_add(job.src_len, Ordering::Relaxed);
            }
        }

        work_done_atomic.fetch_add(FILE_OP_WEIGHT, Ordering::Relaxed);
        let done = done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
        emit_progress(&job.rel_norm, done == 1 || done == total);
    };

    rayon::join(
        || {
            heavy_copy_jobs
                .par_iter()
                .with_max_len(1)
                .for_each(process_job);
        },
        || {
            regular_jobs.par_iter().for_each(process_job);
        },
    );

    let added_paths = added_mutex.into_inner().unwrap_or_default();
    let updated_paths = updated_mutex.into_inner().unwrap_or_default();

    (
        total_size_atomic.load(Ordering::Relaxed),
        diff_size_atomic.load(Ordering::Relaxed),
        current_rel_set,
        added_paths,
        updated_paths,
    )
}

pub(super) struct LaneBoundaryRules {
    /// Relative paths inside `lane_root` that belong strictly to OTHER lanes (e.g. `Mods`, `Vault`,
    /// `Saves` inside `Engine_Core`, or `Engine` subdirs inside `World_State`).
    /// Excluded during backup/diff AND skipped/protected during restore so lanes never cross-contaminate.
    pub excluded_other_lane_rels: Vec<String>,
    /// Relative paths protected from pruning during restore (`excluded_other_lane_rels` + additive save dirs + deployed links).
    pub protected_restore_rels: Vec<String>,
    /// Lowercased relative paths or filenames of transient caches to exclude from snapshots.
    pub cache_and_log_excludes: Vec<String>,
    /// Schema-declared exception log matchers (`exact` / `starts_with` / `ends_with`) excluded from snapshots.
    pub exception_log_matchers: Vec<crate::schema::LogMatcher>,
    /// Lowercased relative paths of Sanctuary-deployed mod links inside `lane_root`.
    pub deployed_rel_set: std::collections::HashSet<String>,
    /// Lowercased relative paths of Sanctuary-routed files mapped to optional `.sanctuary_vanilla_bak` paths.
    pub routed_rel_to_backup: std::collections::HashMap<String, Option<PathBuf>>,
    /// Normalized `vault_root` prefix used to detect symlinks pointing into the Vault.
    pub vault_root_norm: String,
    /// True when `World_State` shares the exact same root directory as `Engine_Core` (`docs_root == engine_root`)
    /// and a wildcard `"."` world target is used, preventing engine binaries from leaking into `World_State`.
    pub filter_engine_binaries_from_shared_root: bool,
}

fn rel_subpath_if_strict_child(parent: &Path, child: &Path) -> Option<String> {
    let p_norm = crate::utils::normalize_path_key(parent);
    let c_norm = crate::utils::normalize_path_key(child);
    if p_norm.is_empty() || c_norm.len() <= p_norm.len() || !c_norm.starts_with(&p_norm) {
        return None;
    }
    let boundary = c_norm.as_bytes().get(p_norm.len()).copied();
    if boundary != Some(b'/') && boundary != Some(b'\\') {
        return None;
    }
    let rel = c_norm[p_norm.len()..]
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    if rel.is_empty() {
        None
    } else {
        Some(rel)
    }
}

fn push_unique_rel(vec: &mut Vec<String>, candidate: &str) {
    let clean = candidate.replace('\\', "/").trim_matches('/').to_string();
    if clean.is_empty() || clean == "." || clean == "*" {
        return;
    }
    if !vec.iter().any(|existing| existing.eq_ignore_ascii_case(&clean)) {
        vec.push(clean);
    }
}

fn is_same_or_ancestor_of_any(candidate_rel: &str, explicit_targets: &[String]) -> bool {
    let cand = candidate_rel.replace('\\', "/");
    let cand = cand.trim_matches('/');
    if cand.is_empty() {
        return false;
    }
    explicit_targets.iter().any(|t| {
        let tc = t.replace('\\', "/");
        let tc = tc.trim_matches('/');
        !tc.is_empty()
            && (cand.eq_ignore_ascii_case(tc)
                || (tc.len() > cand.len()
                    && tc[..cand.len()].eq_ignore_ascii_case(cand)
                    && tc.as_bytes().get(cand.len()) == Some(&b'/')))
    })
}

impl LaneBoundaryRules {
    pub(super) fn compute(
        is_engine_lane: bool,
        lane_root: &Path,
        engine_root: &Path,
        docs_root: &Path,
        config: &WorkspaceConfig,
        game_schema: &Option<crate::schema::GameSchema>,
    ) -> Self {
        let mut excluded_other_lane_rels: Vec<String> = Vec::new();
        let mut protected_restore_rels: Vec<String> = Vec::new();
        let mut cache_and_log_excludes: Vec<String> = Vec::new();
        let mut exception_log_matchers: Vec<crate::schema::LogMatcher> = Vec::new();

        let vault_root = if !config.vault_path.trim().is_empty() {
            Some(crate::utils::get_vault_root_dir(&config.vault_path))
        } else {
            None
        };
        let vault_root_norm = vault_root
            .as_ref()
            .map(|v| crate::utils::normalize_path_key(v))
            .unwrap_or_default();

        // 1. Always isolate Vault directory if nested inside `lane_root`
        if let Some(ref vr) = vault_root {
            if let Some(rel_v) = rel_subpath_if_strict_child(lane_root, vr) {
                push_unique_rel(&mut excluded_other_lane_rels, &rel_v);
            }
        }

        // Collect explicit non-wildcard targets declared in schema
        let mut explicit_engine_rels: Vec<String> = Vec::new();
        let mut explicit_world_rels: Vec<String> = Vec::new();
        let mut world_has_root_wildcard = false;

        if let Some(schema) = game_schema {
            if let Some(ref tc) = schema.time_capsule {
                for t in &tc.engine_state_targets {
                    let expanded = crate::game_logic::expand_env_vars(&t.path);
                    let clean = expanded.replace('\\', "/").trim_matches('/').to_string();
                    if !clean.is_empty() && clean != "." && clean != "*" {
                        push_unique_rel(&mut explicit_engine_rels, &clean);
                    }
                }
                for t in &tc.world_state_targets {
                    let expanded = crate::game_logic::expand_env_vars(&t.path);
                    let clean = expanded.replace('\\', "/").trim_matches('/').to_string();
                    if clean.is_empty() || clean == "." || clean == "*" {
                        world_has_root_wildcard = true;
                    } else {
                        push_unique_rel(&mut explicit_world_rels, &clean);
                    }
                }
            }

            // Caches & exception logs
            if let Some(ref caches) = schema.extensions.cache_files {
                for c in caches {
                    let clean = c.replace('\\', "/").trim_matches('/').to_lowercase();
                    if !clean.is_empty() && !cache_and_log_excludes.contains(&clean) {
                        cache_and_log_excludes.push(clean);
                    }
                }
            }
            if let Some(ref logs) = schema.exception_logs {
                exception_log_matchers.extend(logs.iter().cloned());
            }
            if let Some(ref log_dirs) = schema.log_subdirs {
                for ld in log_dirs {
                    push_unique_rel(&mut excluded_other_lane_rels, ld);
                }
            }
        }

        let (deployed_rel_set, routed_rel_to_backup) =
            crate::commands::game_info::collect_deployed_engine_relative_map(
                lane_root,
                if config.vault_path.trim().is_empty() {
                    None
                } else {
                    Some(config.vault_path.as_str())
                },
            );

        let lane_norm = crate::utils::normalize_path_key(lane_root);
        let engine_norm = crate::utils::normalize_path_key(engine_root);
        let docs_norm = crate::utils::normalize_path_key(docs_root);
        let shares_engine_and_docs_root =
            !engine_norm.is_empty() && engine_norm == docs_norm && lane_norm == engine_norm;

        if is_engine_lane {
            // 2A. Engine_Core: Exclude dedicated `mods_path` unless `mods_path` IS an explicit
            // shared engine+mod directory (such as Bethesda `Data/`, where `deployed_rel_set`
            // and Vault symlink checks separate vanilla masters from deployed mod plugins).
            if !config.mods_path.trim().is_empty() {
                let mods_p = PathBuf::from(config.mods_path.trim());
                if let Some(rel_mod) = rel_subpath_if_strict_child(lane_root, &mods_p) {
                    if !is_same_or_ancestor_of_any(&rel_mod, &explicit_engine_rels) {
                        push_unique_rel(&mut excluded_other_lane_rels, &rel_mod);
                    } else {
                        // Shared folder (e.g. `Data/`): do not exclude vanilla files,
                        // but protect deployed mod files inside it during restore.
                    }
                }
            }

            // Exclude dedicated mod `install_routes` targeting `game` root that are NOT engine_state_targets
            if let Some(schema) = game_schema {
                if let Some(ref routes) = schema.install_routes {
                    for route in routes {
                        if route.target_root.trim().eq_ignore_ascii_case("game") {
                            let sub = route.target_subdir.replace('\\', "/");
                            let sub = sub.trim_matches('/');
                            if !sub.is_empty()
                                && sub != "."
                                && !is_same_or_ancestor_of_any(sub, &explicit_engine_rels)
                            {
                                push_unique_rel(&mut protected_restore_rels, sub);
                            }
                        }
                    }
                }
            }

            // Exclude & protect World_State / Save targets if `docs_root` is equal to or nested inside `engine_root`!
            if !docs_norm.is_empty() {
                if let Some(rel_docs) = rel_subpath_if_strict_child(lane_root, docs_root) {
                    // Entire user-data root is a strict subfolder of `engine_root` (e.g. `<Game>/UserData`)
                    if !is_same_or_ancestor_of_any(&rel_docs, &explicit_engine_rels) {
                        push_unique_rel(&mut excluded_other_lane_rels, &rel_docs);
                    }
                }
                // Also check individual `world_state_targets` and `save_airgap_targets` resolved under `docs_root`
                for w_rel in &explicit_world_rels {
                    let abs_w = crate::utils::resolve_case_insensitive_path(docs_root, w_rel);
                    if let Some(rel_in_engine) = rel_subpath_if_strict_child(lane_root, &abs_w) {
                        if !is_same_or_ancestor_of_any(&rel_in_engine, &explicit_engine_rels) {
                            push_unique_rel(&mut excluded_other_lane_rels, &rel_in_engine);
                        }
                    }
                }
                let save_rels = crate::commands::deployment::resolve_deduplicated_save_targets(
                    docs_root,
                    game_schema,
                );
                for s_rel in save_rels {
                    let abs_s = crate::utils::resolve_case_insensitive_path(docs_root, &s_rel);
                    if let Some(rel_in_engine) = rel_subpath_if_strict_child(lane_root, &abs_s) {
                        if !is_same_or_ancestor_of_any(&rel_in_engine, &explicit_engine_rels) {
                            push_unique_rel(&mut excluded_other_lane_rels, &rel_in_engine);
                        }
                    }
                }
            }
        } else {
            // 2B. World_State: Exclude `mods_path` and `install_routes` mod folders inside `docs_root`
            if !config.mods_path.trim().is_empty() {
                let mods_p = PathBuf::from(config.mods_path.trim());
                if let Some(rel_mod) = rel_subpath_if_strict_child(lane_root, &mods_p) {
                    if !is_same_or_ancestor_of_any(&rel_mod, &explicit_world_rels) {
                        push_unique_rel(&mut excluded_other_lane_rels, &rel_mod);
                    }
                }
            }
            if let Some(schema) = game_schema {
                if let Some(ref routes) = schema.install_routes {
                    for route in routes {
                        let tr = route.target_root.trim();
                        let matches_lane = tr.eq_ignore_ascii_case("docs")
                            || (shares_engine_and_docs_root && tr.eq_ignore_ascii_case("game"));
                        if matches_lane {
                            let sub = route.target_subdir.replace('\\', "/");
                            let sub = sub.trim_matches('/');
                            if !sub.is_empty()
                                && sub != "."
                                && !is_same_or_ancestor_of_any(sub, &explicit_world_rels)
                            {
                                push_unique_rel(&mut excluded_other_lane_rels, sub);
                            }
                        }
                    }
                }
            }

            // Exclude `engine_root` if nested inside `docs_root`, or `explicit_engine_rels` + DLC folders if `docs_root == engine_root`
            if !engine_norm.is_empty() {
                if let Some(rel_eng) = rel_subpath_if_strict_child(lane_root, engine_root) {
                    if !is_same_or_ancestor_of_any(&rel_eng, &explicit_world_rels) {
                        push_unique_rel(&mut excluded_other_lane_rels, &rel_eng);
                    }
                } else if shares_engine_and_docs_root {
                    for e_rel in &explicit_engine_rels {
                        if !is_same_or_ancestor_of_any(e_rel, &explicit_world_rels) {
                            push_unique_rel(&mut excluded_other_lane_rels, e_rel);
                        }
                    }
                    if let Some(schema) = game_schema {
                        if let Some(ref dlc_subs) = schema.dlc_subdirs {
                            for sub in dlc_subs {
                                if !is_same_or_ancestor_of_any(sub, &explicit_world_rels) {
                                    push_unique_rel(&mut excluded_other_lane_rels, sub);
                                }
                            }
                        }
                    }
                }
            }

            // Additive save protection on World_State restore
            let save_rels = crate::commands::deployment::resolve_deduplicated_save_targets(
                lane_root,
                game_schema,
            );
            for s_rel in save_rels {
                push_unique_rel(&mut protected_restore_rels, &s_rel);
            }
        }

        for ex in &excluded_other_lane_rels {
            push_unique_rel(&mut protected_restore_rels, ex);
        }
        for dep in &deployed_rel_set {
            push_unique_rel(&mut protected_restore_rels, dep);
        }

        Self {
            excluded_other_lane_rels,
            protected_restore_rels,
            cache_and_log_excludes,
            exception_log_matchers,
            deployed_rel_set,
            routed_rel_to_backup,
            vault_root_norm,
            filter_engine_binaries_from_shared_root: !is_engine_lane
                && shares_engine_and_docs_root
                && world_has_root_wildcard,
        }
    }

    pub(super) fn is_symlink_into_vault(&self, file_path: &Path) -> bool {
        if !crate::utils::is_symlink_or_reparse_point(file_path) {
            return false;
        }
        if self.vault_root_norm.is_empty() {
            return true;
        }
        if let Ok(link_target) = std::fs::read_link(file_path) {
            let resolved = if link_target.is_absolute() {
                link_target
            } else if let Some(p) = file_path.parent() {
                p.join(link_target)
            } else {
                link_target
            };
            let target_norm = crate::utils::normalize_path_key(&resolved);
            if target_norm.starts_with(&self.vault_root_norm) {
                return true;
            }
        }
        false
    }

    pub(super) fn should_exclude_file(&self, file_path: &Path, rel_low: &str) -> bool {
        if rel_low.is_empty()
            || rel_low.ends_with(".sanctuary_vanilla_bak")
            || rel_low.split('/').any(|part| part.starts_with('.'))
            || is_rel_under_protected_dir(rel_low, &self.excluded_other_lane_rels)
        {
            return true;
        }
        let fname_low = file_path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        if self
            .cache_and_log_excludes
            .iter()
            .any(|cf| rel_low == *cf || fname_low == *cf)
        {
            return true;
        }
        if !fname_low.is_empty()
            && self.exception_log_matchers.iter().any(|m| {
                let has_any = m.exact.is_some() || m.starts_with.is_some() || m.ends_with.is_some();
                if !has_any {
                    return false;
                }
                let exact_ok = m
                    .exact
                    .as_ref()
                    .map_or(true, |ex| fname_low == ex.trim().to_lowercase());
                let sw_ok = m
                    .starts_with
                    .as_ref()
                    .map_or(true, |sw| fname_low.starts_with(&sw.trim().to_lowercase()));
                let ew_ok = m
                    .ends_with
                    .as_ref()
                    .map_or(true, |ew| fname_low.ends_with(&ew.trim().to_lowercase()));
                exact_ok && sw_ok && ew_ok
            })
        {
            return true;
        }
        if self.filter_engine_binaries_from_shared_root {
            if let Some(ext) = file_path.extension().and_then(|e| e.to_str()) {
                let ext_low = ext.to_ascii_lowercase();
                if matches!(
                    ext_low.as_str(),
                    "exe" | "dll" | "so" | "dylib" | "pdb" | "pak" | "bsa" | "ba2" | "pck" | "rpf"
                ) {
                    return true;
                }
            }
        }
        false
    }
}

pub(super) fn prune_extraneous_target_entries(
    arc_dir: &Path,
    target_dir: &Path,
    rel_prefix: &str,
    protected_dirs: &[String],
) {
    if !target_dir.exists() {
        return;
    }
    if let Ok(entries) = std::fs::read_dir(target_dir) {
        for e in entries.flatten() {
            let file_name = e.file_name();
            let fname_str = file_name.to_string_lossy();
            if fname_str.starts_with('.') || fname_str.ends_with(".sanctuary_vanilla_bak") {
                continue;
            }
            let child_rel = if rel_prefix.is_empty() {
                fname_str.to_string()
            } else {
                format!("{}/{}", rel_prefix.trim_matches('/'), fname_str)
            };
            if is_rel_under_protected_dir(&child_rel, protected_dirs) {
                continue;
            }
            let arc_path = arc_dir.join(&file_name);
            let target_path = e.path();
            if crate::utils::is_symlink_or_reparse_point(&target_path) && !arc_path.exists() {
                continue;
            }
            if !arc_path.exists() {
                if target_path.is_dir() {
                    let _ = crate::utils::remove_backup_dir_cow_safe(&target_path);
                } else {
                    unlink_dest_break_cow(&target_path);
                }
            } else if target_path.is_dir() && arc_path.is_dir() {
                prune_extraneous_target_entries(&arc_path, &target_path, &child_rel, protected_dirs);
            }
        }
    }
}

pub(super) fn is_rel_under_protected_dir(rel_norm: &str, protected_dirs: &[String]) -> bool {
    let clean_rel = rel_norm.replace('\\', "/");
    let clean_rel = clean_rel.trim_matches('/');
    protected_dirs.iter().any(|pd| {
        let clean_pd = pd.replace('\\', "/").trim_matches('/').to_string();
        if clean_pd == "*" || clean_pd == "." {
            return true;
        }
        !clean_pd.is_empty()
            && (clean_rel.eq_ignore_ascii_case(&clean_pd)
                || (clean_rel.len() > clean_pd.len()
                    && clean_rel[..clean_pd.len()].eq_ignore_ascii_case(&clean_pd)
                    && clean_rel.as_bytes().get(clean_pd.len()) == Some(&b'/')))
    })
}

pub(super) fn restore_snapshot_parallel_cow(
    app: Option<&tauri::AppHandle>,
    arc: &Path,
    target: &Path,
    action_label: &str,
    protected_additive_dirs: &[String],
    excluded_other_lane_dirs: &[String],
    substituted_dirs: &[(String, PathBuf)],
    active_routed_backups: &std::collections::HashMap<String, Option<PathBuf>>,
    prefer_pointer_swap: bool,
) -> Result<usize, String> {
    use rayon::prelude::*;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    if !target.exists() {
        std::fs::create_dir_all(target).map_err(|e| e.to_string())?;
    }

    let _ = prefer_pointer_swap;

    // Remove any stray internal snapshot metadata files that an older restore may have copied into target
    for internal_meta in [".size_bytes.txt", ".diff_size_bytes.txt", ".delta_manifest.json"] {
        let stray = target.join(internal_meta);
        if stray.is_file() {
            unlink_dest_break_cow(&stray);
        }
    }

    // Prune extraneous files/folders inside each top-level directory present in the snapshot,
    // EXCEPT protected directories (`save_airgap_targets`, `mods_path`, active Vault symlinks),
    // which are ALWAYS preserved additively so restoring/swapping never deletes saves or mods!
    if let Ok(entries) = std::fs::read_dir(arc) {
        for e in entries.flatten() {
            let file_name = e.file_name();
            let fname_str = file_name.to_string_lossy().to_string();
            if fname_str.starts_with('.') {
                continue;
            }
            if is_rel_under_protected_dir(&fname_str, protected_additive_dirs) {
                continue;
            }
            let arc_sub = e.path();
            let target_sub = target.join(&file_name);
            if arc_sub.is_dir() {
                prune_extraneous_target_entries(
                    &arc_sub,
                    &target_sub,
                    &fname_str,
                    protected_additive_dirs,
                );
            }
        }
    }

    struct RawRestoreItem {
        arc_path: PathBuf,
        target_path: PathBuf,
        rel_norm: String,
        src_len: u64,
        src_mtime: Option<std::time::SystemTime>,
    }

    struct ClassifiedRestoreJob {
        arc_path: PathBuf,
        target_path: PathBuf,
        rel_norm: String,
        src_len: u64,
        src_mtime: Option<std::time::SystemTime>,
        needs_update: bool,
        expects_physical_copy: bool,
        needs_writable_fix: bool,
    }

    let mut raw_items = Vec::new();
    let mut unique_dirs = std::collections::HashSet::new();
    let substituted_rel_names: Vec<String> =
        substituted_dirs.iter().map(|(rel, _)| rel.clone()).collect();

    for entry in walkdir::WalkDir::new(arc).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let arc_path = entry.path().to_path_buf();
        let Ok(rel) = arc_path.strip_prefix(arc) else {
            continue;
        };
        let rel_norm = rel.to_string_lossy().replace('\\', "/");
        if rel_norm.split('/').any(|part| part.starts_with('.')) {
            continue;
        }
        // Never allow a snapshot to overwrite files belonging to another intertwined lane (e.g. Saves or Mods inside Engine root)
        if is_rel_under_protected_dir(&rel_norm, excluded_other_lane_dirs) {
            continue;
        }
        if is_rel_under_protected_dir(&rel_norm, &substituted_rel_names) {
            continue;
        }

        let rel_low = rel_norm.trim_matches('/').to_lowercase();
        let raw_target_path = target.join(rel);
        // If an active Sanctuary routed mod symlink currently occupies `raw_target_path` and has a
        // `.sanctuary_vanilla_bak` slot, write the restored vanilla file into the backup slot so the
        // user's deployed mod symlink remains unbroken AND unequipping restores this exact version!
        let target_path = if let Some(Some(bak_path)) = active_routed_backups.get(&rel_low) {
            if crate::utils::is_symlink_or_reparse_point(&raw_target_path) {
                bak_path.clone()
            } else {
                raw_target_path
            }
        } else {
            let fallback_bak = PathBuf::from(format!(
                "{}.sanctuary_vanilla_bak",
                raw_target_path.to_string_lossy()
            ));
            if crate::utils::is_symlink_or_reparse_point(&raw_target_path) && fallback_bak.exists() {
                fallback_bak
            } else {
                raw_target_path
            }
        };
        if let Some(parent) = target_path.parent() {
            unique_dirs.insert(parent.to_path_buf());
        }

        let meta = entry.metadata().ok();
        let src_len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let src_mtime = meta.as_ref().and_then(|m| m.modified().ok());

        raw_items.push(RawRestoreItem {
            arc_path,
            target_path,
            rel_norm,
            src_len,
            src_mtime,
        });
    }

    for (sub_rel, sub_src_dir) in substituted_dirs {
        let dest_sub_root = crate::utils::resolve_case_insensitive_path(target, sub_rel);
        for entry in walkdir::WalkDir::new(sub_src_dir)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let arc_path = entry.path().to_path_buf();
            let Ok(inner_rel) = arc_path.strip_prefix(sub_src_dir) else {
                continue;
            };
            let inner_norm = inner_rel.to_string_lossy().replace('\\', "/");
            if inner_norm.split('/').any(|part| part.starts_with('.')) {
                continue;
            }
            let rel_norm = format!("{}/{}", sub_rel.trim_matches('/'), inner_norm);
            let target_path = dest_sub_root.join(inner_rel);
            if let Some(parent) = target_path.parent() {
                unique_dirs.insert(parent.to_path_buf());
            }
            let meta = entry.metadata().ok();
            let src_len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let src_mtime = meta.as_ref().and_then(|m| m.modified().ok());

            raw_items.push(RawRestoreItem {
                arc_path,
                target_path,
                rel_norm,
                src_len,
                src_mtime,
            });
        }
    }

    for dir in unique_dirs {
        let _ = std::fs::create_dir_all(&dir);
    }

    let total = raw_items.len();
    let planned_copy_bytes_atomic = AtomicU64::new(0);

    let classified_jobs: Vec<ClassifiedRestoreJob> = raw_items
        .into_par_iter()
        .map(|item| {
            let mut needs_update = true;
            let mut needs_writable_fix = false;

            if !crate::utils::is_symlink_or_reparse_point(&item.target_path) {
                if let Ok(target_meta) = item.target_path.metadata() {
                    // Only skip unchanged files if they do NOT share an inode with the backup
                    // (automatically healing any legacy hardlinked snapshot into a true decoupled CoW file).
                    if target_meta.is_file()
                        && item.src_len == target_meta.len()
                        && item.src_mtime == target_meta.modified().ok()
                        && !are_same_physical_inode(&item.arc_path, &item.target_path)
                    {
                        needs_update = false;
                        if target_meta.permissions().readonly() {
                            needs_writable_fix = true;
                        }
                    }
                }
            }

            let expects_physical_copy = needs_update;
            if expects_physical_copy {
                planned_copy_bytes_atomic.fetch_add(item.src_len, Ordering::Relaxed);
            }

            ClassifiedRestoreJob {
                arc_path: item.arc_path,
                target_path: item.target_path,
                rel_norm: item.rel_norm,
                src_len: item.src_len,
                src_mtime: item.src_mtime,
                needs_update,
                expects_physical_copy,
                needs_writable_fix,
            }
        })
        .collect();

    const FILE_OP_WEIGHT: u64 = 128 * 1024;
    let planned_copy_bytes = planned_copy_bytes_atomic.load(Ordering::Relaxed);
    let total_work = ((total as u64).saturating_mul(FILE_OP_WEIGHT))
        .saturating_add(planned_copy_bytes)
        .max(1);

    let (mut heavy_copy_jobs, regular_jobs): (
        Vec<ClassifiedRestoreJob>,
        Vec<ClassifiedRestoreJob>,
    ) = classified_jobs
        .into_iter()
        .partition(|j| j.expects_physical_copy && j.src_len >= 4 * 1024 * 1024);

    heavy_copy_jobs.sort_by(|a, b| b.src_len.cmp(&a.src_len));

    let done_atomic = AtomicUsize::new(0);
    let work_done_atomic = AtomicU64::new(0);
    let last_emit = std::sync::Mutex::new(std::time::Instant::now());

    let emit_progress = |current_file: &str, force: bool| {
        let should_emit = if force {
            true
        } else if let Ok(mut guard) = last_emit.try_lock() {
            if guard.elapsed() > std::time::Duration::from_millis(40) {
                *guard = std::time::Instant::now();
                true
            } else {
                false
            }
        } else {
            false
        };

        if should_emit {
            let done = done_atomic.load(Ordering::Relaxed);
            let work_done = work_done_atomic.load(Ordering::Relaxed).min(total_work);
            let work_ratio = (work_done as f64 / total_work as f64).clamp(0.0, 1.0);
            let current_pct = if total > 0 {
                ((work_ratio * 99.0).round() as usize).clamp(1, 99)
            } else {
                0
            };
            let display_files_done = if planned_copy_bytes > 0 && done < total {
                ((work_ratio * total as f64).floor() as usize).clamp(done.min(1), total.saturating_sub(1))
            } else {
                done
            };
            if let Some(app_handle) = app {
                let _ = app_handle.emit(
                    "backup-progress",
                    serde_json::json!({
                        "current": current_pct,
                        "total": 100,
                        "files_done": display_files_done,
                        "files_total": total,
                        "current_file": current_file,
                        "action": action_label
                    }),
                );
            }
        }
    };

    let process_job = |job: &ClassifiedRestoreJob| {
        // Ensure the backup source remains locked read-only inside `.sanctuary_backups`
        set_file_readonly_flag(&job.arc_path, true);

        if job.needs_update {
            // Strict Break-Before-Write Copy-on-Write restore:
            // Unlink destination first, then clone via kernel CoW reflink (if supported) or
            // decoupled writable copy so live game/launcher writes can NEVER mutate the backup.
            let mut cloned = false;
            if try_cow_reflink_with_meta(&job.arc_path, &job.target_path, job.src_mtime, false) {
                cloned = true;
                if job.expects_physical_copy {
                    work_done_atomic.fetch_add(job.src_len, Ordering::Relaxed);
                }
            }

            if !cloned {
                let res = copy_file_with_progress(
                    &job.arc_path,
                    &job.target_path,
                    job.src_len,
                    job.src_mtime,
                    false,
                    |chunk_bytes| {
                        if job.expects_physical_copy {
                            work_done_atomic.fetch_add(chunk_bytes, Ordering::Relaxed);
                        }
                        emit_progress(&job.rel_norm, false);
                    },
                );
                if res.is_err() && job.expects_physical_copy {
                    work_done_atomic.fetch_add(job.src_len, Ordering::Relaxed);
                }
            }
        } else if job.needs_writable_fix {
            ensure_file_writable(&job.target_path);
        }

        work_done_atomic.fetch_add(FILE_OP_WEIGHT, Ordering::Relaxed);
        let done = done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
        emit_progress(&job.rel_norm, done == 1 || done == total);
    };

    rayon::join(
        || {
            heavy_copy_jobs
                .par_iter()
                .with_max_len(1)
                .for_each(process_job);
        },
        || {
            regular_jobs.par_iter().for_each(process_job);
        },
    );

    Ok(total)
}
