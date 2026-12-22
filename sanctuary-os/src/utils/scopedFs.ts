/**
 * Scoped Filesystem Shim (Red-Team CRIT-01)
 *
 * Drop-in replacement for the subset of `@tauri-apps/plugin-fs` the frontend uses. Every call is routed through the
 * Rust `scoped_fs_*` commands, which canonicalize the path and contain it to the ACTIVE workspace roots (Vault, Mods,
 * Game Root, Documents/User Data, Master Vault Data/Templates/Backups/Dev lanes) via `ensure_path_within_roots`.
 *
 * The fs plugin capability no longer carries any drive-wide static scope. The ONLY plugin fallback is for files the
 * Citizen explicitly picked through the native open/save dialog (the dialog plugin grants those exact paths to the
 * plugin's runtime scope); directory creation, listing, and deletion never fall back.
 */
import { invoke } from "@tauri-apps/api/core";
import * as pluginFs from "@tauri-apps/plugin-fs";

export interface ScopedDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
  isSymlink: boolean;
}

const SCOPE_REFUSAL_RX =
  /^Blocked:|escapes allowed workspace|No allowed roots|Allowed root directories|Refusing operation|symlink\/junction|unresolvable symlink/i;

function isScopeRefusal(err: unknown): boolean {
  const msg = typeof err === "string" ? err : String((err as any)?.message ?? err ?? "");
  return SCOPE_REFUSAL_RX.test(msg);
}

function toPathString(path: string | URL): string {
  return path instanceof URL ? decodeURIComponent(path.pathname) : String(path);
}

export async function exists(path: string | URL): Promise<boolean> {
  const p = toPathString(path);
  try {
    return await invoke<boolean>("scoped_fs_exists", { path: p });
  } catch (err) {
    if (!isScopeRefusal(err)) throw err;
    try {
      return await pluginFs.exists(p);
    } catch {
      return false;
    }
  }
}

export async function readTextFile(path: string | URL): Promise<string> {
  const p = toPathString(path);
  try {
    return await invoke<string>("scoped_fs_read_text", { path: p });
  } catch (err) {
    if (!isScopeRefusal(err)) throw err;
    return await pluginFs.readTextFile(p);
  }
}

export async function readFile(path: string | URL): Promise<Uint8Array> {
  const p = toPathString(path);
  try {
    const bytes = await invoke<number[] | Uint8Array>("scoped_fs_read_bytes", { path: p });
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  } catch (err) {
    if (!isScopeRefusal(err)) throw err;
    return await pluginFs.readFile(p);
  }
}

export async function writeTextFile(path: string | URL, contents: string): Promise<void> {
  const p = toPathString(path);
  try {
    await invoke("scoped_fs_write_text", { path: p, contents: String(contents ?? "") });
  } catch (err) {
    if (!isScopeRefusal(err)) throw err;
    await pluginFs.writeTextFile(p, String(contents ?? ""));
  }
}

export async function writeFile(path: string | URL, data: Uint8Array | ArrayBuffer): Promise<void> {
  const p = toPathString(path);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  try {
    await invoke("scoped_fs_write_bytes", { path: p, contents: Array.from(bytes) });
  } catch (err) {
    if (!isScopeRefusal(err)) throw err;
    await pluginFs.writeFile(p, bytes);
  }
}

export async function mkdir(path: string | URL, options?: { recursive?: boolean }): Promise<void> {
  await invoke("scoped_fs_mkdir", { path: toPathString(path), recursive: Boolean(options?.recursive) });
}

export async function remove(path: string | URL, options?: { recursive?: boolean }): Promise<void> {
  await invoke("scoped_fs_remove", { path: toPathString(path), recursive: Boolean(options?.recursive) });
}

export async function readDir(path: string | URL): Promise<ScopedDirEntry[]> {
  return await invoke<ScopedDirEntry[]>("scoped_fs_read_dir", { path: toPathString(path) });
}
