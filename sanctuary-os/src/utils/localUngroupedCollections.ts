export const LOCAL_UNGROUP_CHANGED_EVENT = "sanctuary-local-ungroup-changed";

export function getUngroupedStorageKey(wsId?: string | null): string {
  const cleanWsId = String(wsId || "default").trim() || "default";
  return `sanctuary_${cleanWsId}_ungrouped_groups`;
}

export function getUngroupedGroupKeys(wsId?: string | null): Set<string> {
  if (typeof localStorage === "undefined") return new Set<string>();
  try {
    const raw = localStorage.getItem(getUngroupedStorageKey(wsId));
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set<string>();
    return new Set<string>(
      parsed
        .map((item) => String(item || "").trim())
        .filter(Boolean)
    );
  } catch {
    return new Set<string>();
  }
}

function persistUngroupedGroupKeys(wsId: string | null | undefined, keys: Set<string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      getUngroupedStorageKey(wsId),
      JSON.stringify(Array.from(keys).sort())
    );
  } catch {}
}

export function ungroupLocalCollectionOrFamily(
  wsId: string | null | undefined,
  groupKey: string
): void {
  const cleanKey = String(groupKey || "").trim();
  if (!cleanKey) return;
  const keys = getUngroupedGroupKeys(wsId);
  if (!keys.has(cleanKey)) {
    keys.add(cleanKey);
    persistUngroupedGroupKeys(wsId, keys);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(LOCAL_UNGROUP_CHANGED_EVENT, {
        detail: {
          wsId: String(wsId || "default").trim() || "default",
          groupKey: cleanKey,
          action: "ungroup",
        },
      })
    );
  }
}

export function regroupLocalCollectionOrFamily(
  wsId: string | null | undefined,
  groupKey: string
): void {
  const cleanKey = String(groupKey || "").trim();
  if (!cleanKey) return;
  const keys = getUngroupedGroupKeys(wsId);
  let changed = keys.delete(cleanKey);
  if (cleanKey.startsWith("family:")) {
    const baseKey = `family:${cleanKey.slice("family:".length).split("@")[0]}`;
    if (keys.delete(baseKey)) changed = true;
    for (const existing of Array.from(keys)) {
      if (
        existing.startsWith("family:") &&
        existing.slice("family:".length).split("@")[0] === baseKey.slice("family:".length)
      ) {
        keys.delete(existing);
        changed = true;
      }
    }
  }
  if (changed) {
    persistUngroupedGroupKeys(wsId, keys);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(LOCAL_UNGROUP_CHANGED_EVENT, {
        detail: {
          wsId: String(wsId || "default").trim() || "default",
          groupKey: cleanKey,
          action: "regroup",
        },
      })
    );
  }
}
