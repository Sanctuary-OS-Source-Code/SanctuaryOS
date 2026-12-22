import { useCallback, useEffect, useState } from "react";
import { fetchKeepersBaseline, fetchSpokeLiveSchemaRow } from "../utils/masterSchemaBaselineClient";
import {
  MASTER_SCHEMA_BASELINE_CHANGED_EVENT,
  computeMasterSchemaBaselineDrift,
  type MasterSchemaBaselineDrift,
} from "../utils/masterSchemaBaseline";

const CACHE_TTL_MS = 5 * 60 * 1000;
const driftCache = new Map<string, { drift: MasterSchemaBaselineDrift; at: number }>();

export interface MasterSchemaBaselineStatus {
  baselineVersion: number;
  appliedBaselineVersion: number | null;
  missingPaths: string[];
  deprecatedCount: number;
  stampBehind: boolean;
  updateAvailable: boolean;
  loading: boolean;
  error: string | null;
  refresh: (force?: boolean) => Promise<void>;
}

/**
 * Compares the active Spoke's live Master Schema against the Keepers `default` baseline on the Hub (cached 5 min).
 * Read-only: it never modifies either database.
 */
export function useMasterSchemaBaselineStatus(
  gameId?: string | null,
  schemaIdHint?: string | null,
  enabled = true
): MasterSchemaBaselineStatus {
  const cleanId = String(gameId || "").trim();
  const cached = cleanId ? driftCache.get(cleanId) : undefined;
  const [drift, setDrift] = useState<MasterSchemaBaselineDrift | null>(cached?.drift ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (force = false) => {
      if (!enabled || !cleanId) return;
      const hit = driftCache.get(cleanId);
      if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) {
        setDrift(hit.drift);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const [baseline, live] = await Promise.all([
          fetchKeepersBaseline(),
          fetchSpokeLiveSchemaRow(schemaIdHint),
        ]);
        if (baseline && live) {
          const next = computeMasterSchemaBaselineDrift(baseline.schema, baseline.version, live.schema_data);
          driftCache.set(cleanId, { drift: next, at: Date.now() });
          setDrift(next);
        }
      } catch (err: any) {
        setError(String(err?.message || err || ""));
      } finally {
        setLoading(false);
      }
    },
    [cleanId, schemaIdHint, enabled]
  );

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  useEffect(() => {
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      if (detail.gameId && String(detail.gameId) !== cleanId) return;
      void refresh(true);
    };
    window.addEventListener(MASTER_SCHEMA_BASELINE_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MASTER_SCHEMA_BASELINE_CHANGED_EVENT, onChanged);
  }, [cleanId, refresh]);

  return {
    baselineVersion: drift?.baselineVersion ?? 0,
    appliedBaselineVersion: drift?.appliedBaselineVersion ?? null,
    missingPaths: drift?.missingPaths ?? [],
    deprecatedCount: drift?.deprecatedCount ?? 0,
    stampBehind: drift?.stampBehind ?? false,
    updateAvailable: drift?.updateAvailable ?? false,
    loading,
    error,
    refresh,
  };
}
