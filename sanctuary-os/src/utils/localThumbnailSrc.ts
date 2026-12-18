import { convertFileSrc } from "@tauri-apps/api/core";
import { isDesktop } from "./envUtils";

/**
 * Resolves either a remote HTTPS/data/blob/public-asset URL or a local `.sanctuary_thumbs/*`
 * disk thumbnail path into a browser-renderable `src` URI (via Tauri's `assetProtocol` on Desktop).
 */
export function resolveSanctuaryImageSrc(
  rawSrc?: string | null
): string | undefined {
  if (!rawSrc || typeof rawSrc !== "string") return undefined;
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed === "null" || trimmed === "undefined") {
    return undefined;
  }
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("asset:") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return trimmed;
  }

  // Local absolute filesystem path (Windows `C:/...` or `C:\...`, macOS `/Users/...` or `/Volumes/...`, Linux `/home/...` or `/mnt/...` or `/run/...`)
  const isWindowsDrivePath = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const isUnixLocalFsPath =
    /^\/(?:Users|Volumes|home|mnt|media|run|var|tmp|opt)\//.test(trimmed) ||
    trimmed.includes("/.sanctuary_thumbs/");

  if (isWindowsDrivePath || isUnixLocalFsPath) {
    if (!isDesktop()) return undefined;
    try {
      return convertFileSrc(trimmed);
    } catch {
      return undefined;
    }
  }

  return trimmed;
}
