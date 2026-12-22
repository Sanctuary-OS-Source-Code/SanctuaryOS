import { useCallback, useEffect, useState } from "react";
import { supabaseAuth } from "../supabase";
import { inspectSpokeDatabaseHealth } from "../utils/spokeHealthClient";
import {
  LATEST_SPOKE_SCHEMA_VERSION,
  SPOKE_SCHEMA_BASELINE_VERSION,
  SPOKE_SCHEMA_RELEASES,
  SPOKE_SCHEMA_RELEASES_CHANGED_EVENT,
  SPOKE_SCHEMA_VERSION_CHANGED_EVENT,
  mergeHubSpokeReleases,
  pendingSpokeSchemaReleases,
  resolveSpokeSchemaUpdateTimeline,
  type SpokeSchemaReleaseInfo,
  type SpokeSchemaUpdateTimeline,
} from "../utils/spokeSchemaReleases";

const CACHE_TTL_MS = 5 * 60 * 1000;
const versionCache = new Map<string, { version: number; at: number }>();
let releasesCache: { releases: SpokeSchemaReleaseInfo[]; at: number } | null = null;

async function fetchLiveSpokeReleases(force = false): Promise<SpokeSchemaReleaseInfo[]> {
  if (!force && releasesCache && Date.now() - releasesCache.at < CACHE_TTL_MS) {
    return releasesCache.releases;
  }
  try {
    const { data, error } = await supabaseAuth
      .from("spoke_schema_releases")
      .select("*")
      .eq("is_active", true)
      .order("version", { ascending: true });
    if (!error && Array.isArray(data) && data.length > 0) {
      const merged = mergeHubSpokeReleases(data, SPOKE_SCHEMA_RELEASES);
      releasesCache = { releases: merged, at: Date.now() };
      return merged;
    }
  } catch {
    // Table may not be migrated yet — silently fall back to bundled registry.
  }
  releasesCache = { releases: SPOKE_SCHEMA_RELEASES, at: Date.now() };
  return SPOKE_SCHEMA_RELEASES;
}

export interface SpokeSchemaUpdateStatus {
  currentVersion: number | null;
  latestVersion: number;
  releases: SpokeSchemaReleaseInfo[];
  pending: SpokeSchemaReleaseInfo[];
  timeline: SpokeSchemaUpdateTimeline;
  loading: boolean;
  error: string | null;
  refresh: (force?: boolean) => Promise<void>;
}

/**
 * Resolves the active Spoke's applied schema version (via the gateway health probe, cached 5 min) and derives which
 * published releases are pending (merged with live Keepers Core `spoke_schema_releases` metadata). Read-only: it never
 * modifies the Spoke database.
 */
export function useSpokeSchemaUpdateStatus(gameId?: string | null, enabled = true): SpokeSchemaUpdateStatus {
  const cleanId = String(gameId || "").trim();
  const cached = cleanId ? versionCache.get(cleanId) : undefined;
  const [currentVersion, setCurrentVersion] = useState<number | null>(cached?.version ?? null);
  const [releases, setReleases] = useState<SpokeSchemaReleaseInfo[]>(
    releasesCache?.releases ?? SPOKE_SCHEMA_RELEASES
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (force = false) => {
      if (!enabled || !cleanId) return;
      const liveReleasesPromise = fetchLiveSpokeReleases(force);
      const hit = versionCache.get(cleanId);
      if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) {
        setCurrentVersion(hit.version);
        const liveReleases = await liveReleasesPromise;
        setReleases(liveReleases);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const [snap, liveReleases] = await Promise.all([
          inspectSpokeDatabaseHealth({ gameId: cleanId }),
          liveReleasesPromise,
        ]);
        setReleases(liveReleases);
        const ver = Number(snap?.schema_version || 0);
        if (ver > 0) {
          versionCache.set(cleanId, { version: ver, at: Date.now() });
          setCurrentVersion(ver);
        }
      } catch (err: any) {
        setError(String(err?.message || err || ""));
      } finally {
        setLoading(false);
      }
    },
    [cleanId, enabled]
  );

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  useEffect(() => {
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      if (detail.gameId && String(detail.gameId) !== cleanId) return;
      if (typeof detail.version === "number" && detail.version > 0 && cleanId) {
        versionCache.set(cleanId, { version: detail.version, at: Date.now() });
        setCurrentVersion(detail.version);
      } else {
        void refresh(true);
      }
    };
    const onReleasesChanged = () => {
      releasesCache = null;
      void fetchLiveSpokeReleases(true).then(setReleases);
    };
    window.addEventListener(SPOKE_SCHEMA_VERSION_CHANGED_EVENT, onChanged);
    window.addEventListener(SPOKE_SCHEMA_RELEASES_CHANGED_EVENT, onReleasesChanged);
    return () => {
      window.removeEventListener(SPOKE_SCHEMA_VERSION_CHANGED_EVENT, onChanged);
      window.removeEventListener(SPOKE_SCHEMA_RELEASES_CHANGED_EVENT, onReleasesChanged);
    };
  }, [cleanId, refresh]);

  const ver = currentVersion ?? 0;
  const latestVersion = releases.reduce(
    (max, r) => Math.max(max, r.version),
    Math.max(LATEST_SPOKE_SCHEMA_VERSION, SPOKE_SCHEMA_BASELINE_VERSION)
  );
  return {
    currentVersion,
    latestVersion,
    releases,
    pending: pendingSpokeSchemaReleases(ver, releases),
    timeline: resolveSpokeSchemaUpdateTimeline(ver, Date.now(), releases),
    loading,
    error,
    refresh,
  };
}
