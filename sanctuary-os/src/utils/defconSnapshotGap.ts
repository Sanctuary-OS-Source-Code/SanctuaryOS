import { useEffect, useState } from "react";

/**
 * DEFCON Pre-Patch Snapshot Gap Ledger (Post-Dev.21 Audit §3.4)
 *
 * DEFCON 1 Shield intentionally stops prompting once a player skips an alert or runs Lone Wolf mode. That keeps
 * alert fatigue low, but it also means a storefront launcher can update the game before any pre-patch Engine
 * Core snapshot exists. This ledger records that "unprotected build" state persistently (per workspace) so the
 * {Backups} view can show a standing "No Pre-Patch Snapshot" indicator until a snapshot is indexed — without
 * ever re-prompting or nagging.
 */

export type DefconSnapshotGapReason = "lone_wolf" | "dismissed";

export interface DefconSnapshotGap {
  version: string;
  buildFingerprint: string;
  reason: DefconSnapshotGapReason;
  recordedAt: number;
}

export const DEFCON_SNAPSHOT_GAP_EVENT = "sanctuary-defcon-snapshot-gap-changed";

const gapKey = (wsScope: string) => `sanctuary_defcon_snapshot_gap_${wsScope}`;

export function normalizeDefconWorkspaceScope(rawWorkspaceId?: string | null): string {
  const cleaned = String(rawWorkspaceId || "").trim().toLowerCase();
  if (!cleaned || cleaned === "default_workspace" || cleaned === "default_schema") {
    return "";
  }
  return cleaned;
}

export function readDefconSnapshotGap(wsScope: string): DefconSnapshotGap | null {
  if (!wsScope || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(gapKey(wsScope));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const reason: DefconSnapshotGapReason = parsed.reason === "lone_wolf" ? "lone_wolf" : "dismissed";
    return {
      version: String(parsed.version || ""),
      buildFingerprint: String(parsed.buildFingerprint || ""),
      reason,
      recordedAt: Number(parsed.recordedAt || 0),
    };
  } catch {
    return null;
  }
}

const emitChange = (wsScope: string) => {
  try {
    window.dispatchEvent(new CustomEvent(DEFCON_SNAPSHOT_GAP_EVENT, { detail: { wsScope } }));
  } catch {
    // Non-browser runtime
  }
};

export function recordDefconSnapshotGap(
  wsScope: string,
  gap: Omit<DefconSnapshotGap, "recordedAt">
): void {
  if (!wsScope) return;
  const entry: DefconSnapshotGap = { ...gap, recordedAt: Date.now() };
  try {
    localStorage.setItem(gapKey(wsScope), JSON.stringify(entry));
  } catch {
    return;
  }
  emitChange(wsScope);
}

export function clearDefconSnapshotGap(wsScope: string): void {
  if (!wsScope) return;
  try {
    if (localStorage.getItem(gapKey(wsScope)) === null) return;
    localStorage.removeItem(gapKey(wsScope));
  } catch {
    return;
  }
  emitChange(wsScope);
}

/** Live subscription to the gap ledger for a workspace (re-reads on change events and cross-tab storage). */
export function useDefconSnapshotGap(rawWorkspaceId?: string | null): DefconSnapshotGap | null {
  const wsScope = normalizeDefconWorkspaceScope(rawWorkspaceId);
  const [gap, setGap] = useState<DefconSnapshotGap | null>(() => readDefconSnapshotGap(wsScope));

  useEffect(() => {
    setGap(readDefconSnapshotGap(wsScope));
    if (!wsScope) return;
    const refresh = () => setGap(readDefconSnapshotGap(wsScope));
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === gapKey(wsScope)) refresh();
    };
    window.addEventListener(DEFCON_SNAPSHOT_GAP_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DEFCON_SNAPSHOT_GAP_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [wsScope]);

  return gap;
}
