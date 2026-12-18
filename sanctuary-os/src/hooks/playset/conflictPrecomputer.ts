import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../../store";
import { isDesktop } from "../../utils/envUtils";
import {
  buildUnifiedRadarBuckets,
  parseConflictPairNames,
  RADAR_CACHE_SCHEMA_VERSION,
} from "../../utils/conflictEngine";

export { parseConflictPairNames };

const inFlightPromiseByScope = new Map<string, Promise<any>>();
const lastAttemptByScope = new Map<string, number>();
const radarMemoryCacheByScope = new Map<string, any>();

export function computeBlueprintModsFingerprint(targetMods?: any[]): string {
  if (!Array.isArray(targetMods) || targetMods.length === 0) return "0:";
  const normalized = targetMods
    .map((m: any) =>
      String(typeof m === "string" ? m : m?.name || m?.path || "")
        .trim()
        .toLowerCase()
        .replace(/\\/g, "/")
    )
    .filter(Boolean)
    .sort();
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    const s = normalized[i];
    for (let j = 0; j < s.length; j++) {
      hash ^= s.charCodeAt(j);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 59;
    hash = Math.imul(hash, 16777619);
  }
  return `${normalized.length}:${(hash >>> 0).toString(16)}`;
}

export interface HydratedRadarScopeSnapshot {
  hasSnapshot: boolean;
  isFresh: boolean;
  fatal: any[];
  tuning: any[];
  clone: any[];
  soft: any[];
  packages: number;
  totalClashes: number;
}

export function readPersistedBlueprintRadarSnapshot(
  scopeName: string,
  ignoredPairs: string[] = [],
  targetMods?: any[]
): HydratedRadarScopeSnapshot {
  const empty: HydratedRadarScopeSnapshot = {
    hasSnapshot: false,
    isFresh: false,
    fatal: [],
    tuning: [],
    clone: [],
    soft: [],
    packages: 0,
    totalClashes: 0,
  };
  if (!scopeName) return empty;

  try {
    let parsed = radarMemoryCacheByScope.get(scopeName);
    if (!parsed) {
      const raw = localStorage.getItem(`sanctuary_radar_cache_${scopeName}`);
      if (!raw) return empty;
      parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        radarMemoryCacheByScope.set(scopeName, parsed);
      }
    }
    if (!parsed || typeof parsed !== "object") return empty;

    const ignoredSet = new Set(Array.isArray(ignoredPairs) ? ignoredPairs : []);
    const rawFatal = Array.isArray(parsed.fatal) ? parsed.fatal : [];
    const rawTuning = Array.isArray(parsed.tuning) ? parsed.tuning : [];
    const rawClone = Array.isArray(parsed.clone) ? parsed.clone : [];
    const rawSoft = Array.isArray(parsed.soft) ? parsed.soft : [];

    const fatal = rawFatal.filter((c: any) => !ignoredSet.has(c?.mod_pair));
    const tuning = rawTuning.filter((c: any) => !ignoredSet.has(c?.mod_pair));
    const clone = rawClone.filter((c: any) => !ignoredSet.has(c?.mod_pair));
    const soft = rawSoft.filter((c: any) => !ignoredSet.has(c?.mod_pair));
    const totalClashes = fatal.length + tuning.length + clone.length;

    const schemaMatches = parsed.schemaVersion === RADAR_CACHE_SCHEMA_VERSION;
    const expectedFp = Array.isArray(targetMods)
      ? computeBlueprintModsFingerprint(targetMods)
      : null;
    const fingerprintMatches =
      !expectedFp || !parsed.modsFingerprint || parsed.modsFingerprint === expectedFp;

    return {
      hasSnapshot: true,
      isFresh: Boolean(schemaMatches && fingerprintMatches),
      fatal,
      tuning,
      clone,
      soft,
      packages: Number(parsed.packages || 0),
      totalClashes,
    };
  } catch {
    return empty;
  }
}

export function isBlueprintRadarScanInFlight(scopeName: string): boolean {
  return Boolean(scopeName && inFlightPromiseByScope.has(scopeName));
}

export function hasFreshBlueprintRadarCache(
  scopeName: string,
  targetMods?: any[]
): boolean {
  return readPersistedBlueprintRadarSnapshot(scopeName, [], targetMods).isFresh;
}

export function ensureBlueprintRadarCacheFresh(
  scopeName: string,
  targetMods?: any[]
): void {
  if (!scopeName || !isDesktop()) return;
  if (hasFreshBlueprintRadarCache(scopeName, targetMods)) return;
  if (inFlightPromiseByScope.has(scopeName)) return;
  const now = Date.now();
  const prevAttempt = lastAttemptByScope.get(scopeName) || 0;
  if (now - prevAttempt < 5000) return;

  lastAttemptByScope.set(scopeName, now);
  void precomputeBlueprintConflicts(scopeName, targetMods);
}

export async function precomputeBlueprintConflicts(
  scopeName: string,
  targetMods?: any[],
  vaultPathOverride?: string
): Promise<{
  schemaVersion: number;
  fatal: any[];
  tuning: any[];
  clone: any[];
  soft: any[];
  packages: number;
  totalClashes: number;
  timestamp: number;
} | null> {
  if (!scopeName) return null;
  const existingPromise = inFlightPromiseByScope.get(scopeName);
  if (existingPromise) {
    return existingPromise;
  }

  const runPromise = (async () => {
    try {
      let vaultPath = vaultPathOverride;
      let config: any = null;
      if (!vaultPath) {
        config = await invoke("get_saved_coordinates");
        vaultPath = config?.vault_path;
      }
      const state = useStore.getState();
      const sets = state.playSets || [];
      const set = sets.find((s: any) => s.name === scopeName);
      const rawMods = targetMods || set?.mods || [];
      const mappedTargets = rawMods
        .map((m: any) => (typeof m === "string" ? m : m?.name || m?.path || ""))
        .filter(Boolean);
      const targetFiles = set ? mappedTargets : null;

      const targetPath =
        state.modsPath ||
        config?.mods_path ||
        config?.live_path ||
        vaultPath ||
        "";
      if (!targetPath) return null;

      const report = await invoke<any>("run_conflict_radar", {
        modsPath: targetPath,
        targetFiles,
        hiddenOverrides: set?.hiddenFiles || null,
        gameSchema: state.activeGameSchema,
      });

      let logicalHits: any[] | null = null;
      if (
        report?.installed_mods &&
        navigator.onLine &&
        localStorage.getItem("sanctuary_local_only") !== "true"
      ) {
        try {
          const { supabase } = await import("../../supabase");
          const { data: hitList, error: dbError } = await supabase
            .from("logical_conflicts")
            .select(`
              *,
              mod_a_rel:mods!logical_conflicts_mod_a_id_fkey(name),
              mod_b_rel:mods!logical_conflicts_mod_b_id_fkey(name)
            `);
          if (hitList && !dbError) {
            logicalHits = hitList;
          }
        } catch { }
      }

      const { fatal, tuning, clone, soft } = buildUnifiedRadarBuckets({
        rawConflicts: report?.conflicts || [],
        installedMods: report?.installed_mods || [],
        logicalHits,
        vaultModList: state.modList || [],
        activeGameSchema: state.activeGameSchema,
      });

      const actionableClashes = fatal.length + tuning.length + clone.length;

      const payload = {
        schemaVersion: RADAR_CACHE_SCHEMA_VERSION,
        modsFingerprint: computeBlueprintModsFingerprint(rawMods),
        fatal,
        tuning,
        clone,
        soft,
        packages: report?.total_packages || 0,
        totalClashes: actionableClashes,
        timestamp: Date.now(),
      };

      radarMemoryCacheByScope.set(scopeName, payload);

      try {
        const ignored: string[] = JSON.parse(
          localStorage.getItem("sanctuary_ignored_conflicts") || "[]"
        );
        localStorage.setItem(
          `sanctuary_radar_cache_${scopeName}`,
          JSON.stringify(payload)
        );
        localStorage.setItem(
          `radar_stats_${scopeName}`,
          JSON.stringify({
            fatal: fatal.filter((c) => !ignored.includes(c.mod_pair)).length,
            tuning: tuning.filter((c) => !ignored.includes(c.mod_pair)).length,
            clone: clone.filter((c) => !ignored.includes(c.mod_pair)).length,
            soft: soft.filter((c) => !ignored.includes(c.mod_pair)).length,
          })
        );
        window.dispatchEvent(
          new CustomEvent("sanctuary-radar-cache-updated", {
            detail: { scope: scopeName, payload },
          })
        );
      } catch { }

      return payload;
    } catch (e) {
      console.warn("Failed to precompute blueprint conflicts:", e);
      return null;
    } finally {
      inFlightPromiseByScope.delete(scopeName);
    }
  })();

  inFlightPromiseByScope.set(scopeName, runPromise);
  return runPromise;
}

