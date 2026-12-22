/**
 * Keepers Master Schema Baseline (network side).
 *
 * Reads the Hub `default` baseline (Keepers Core) and the active Spoke's live game schema, and performs the
 * Wayfinder-initiated one-click additive apply / Stage-to-Test through the existing Wayfinder-gated
 * `secure_upsert_cloud_file` (p_target "sanctuary_schemas") path used by the schema editor save.
 */
import { supabase, supabaseAuth } from "../supabase";
import { useStore, syncMasterSchemas } from "../store";
import { logArchitectAction } from "../lib/audit";
import { deepPurgeDeprecated } from "../lib/MasonValidation";
import { DEFAULT_SCHEMA_CACHE_KEY, getCachedOrBundledDefaultSchema } from "./bundledSchemas";
import { normalizeSchemaSlot, normalizeTestMinRole } from "./schemaChannel";
import {
  MASTER_SCHEMA_BASELINE_CHANGED_EVENT,
  buildBaselineAppliedSchema,
  collectBaselineMissingPaths,
  hashKeepersBaseline,
} from "./masterSchemaBaseline";

export interface KeepersBaselineSnapshot {
  schema: Record<string, any>;
  version: number;
}

export interface SpokeSchemaRow {
  id: string;
  name?: string;
  schema_data: Record<string, any>;
  version?: number;
  schema_slot?: string;
  test_min_role?: string;
}

const isPlainObject = (v: unknown): v is Record<string, any> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Hub `default` row (Keepers structural baseline). Falls back to the cached/bundled default when offline. */
export async function fetchKeepersBaseline(): Promise<KeepersBaselineSnapshot | null> {
  try {
    const { data } = await supabaseAuth
      .from("sanctuary_schemas")
      .select("schema_data, version")
      .eq("id", "default")
      .maybeSingle();
    const schema = (data as any)?.schema_data;
    if (
      isPlainObject(schema) &&
      Object.keys(schema).length > 0 &&
      String(schema.id || "default").trim().toLowerCase() === "default"
    ) {
      try {
        localStorage.setItem(DEFAULT_SCHEMA_CACHE_KEY, JSON.stringify(schema));
      } catch {}
      const version = Number((data as any)?.version || schema.schema_version || 0);
      return { schema, version };
    }
  } catch {}
  const fallback = getCachedOrBundledDefaultSchema();
  if (isPlainObject(fallback) && Object.keys(fallback).length > 0) {
    return { schema: fallback, version: Number(fallback.schema_version || 0) };
  }
  return null;
}

/** All Master Schema rows on the active Spoke (excluding the Keepers `default` baseline). */
async function fetchSpokeSchemaRows(): Promise<SpokeSchemaRow[]> {
  const { data, error } = await supabase
    .from("sanctuary_schemas")
    .select("id, name, schema_data, version, schema_slot, test_min_role");
  if (error) throw error;
  return ((data as any[]) || []).filter(
    (r) => r && String(r.id || "").trim().toLowerCase() !== "default" && isPlainObject(r.schema_data)
  );
}

/** The Spoke's live (stable) Master Schema row; falls back to the schema id hint when no row is slotted live. */
export async function fetchSpokeLiveSchemaRow(schemaIdHint?: string | null): Promise<SpokeSchemaRow | null> {
  const rows = await fetchSpokeSchemaRows();
  const hint = String(schemaIdHint || "").trim().toLowerCase();
  return (
    rows.find((r) => normalizeSchemaSlot(r.schema_slot) === "live") ||
    (hint ? rows.find((r) => String(r.id).trim().toLowerCase() === hint) : undefined) ||
    null
  );
}

async function upsertSchemaRows(rows: any[]): Promise<void> {
  const token = useStore.getState().session?.access_token;
  if (token) {
    const { error } = await supabase.rpc("secure_upsert_cloud_file", {
      p_token: token,
      p_target: "sanctuary_schemas",
      p_payload: rows.length === 1 ? rows[0] : rows,
    });
    if (error) throw error;
  } else {
    const { error } = await supabase.from("sanctuary_schemas").upsert(rows as any);
    if (error) throw error;
  }
}

function cacheSchemaLocally(id: string, slot: string, data: Record<string, any>) {
  try {
    const prefix = slot === "test" ? "sanctuary_master_schema_beta_" : slot === "live" ? "sanctuary_master_schema_" : "";
    if (!prefix) return;
    localStorage.setItem(`${prefix}${id}`, JSON.stringify(data));
    localStorage.setItem(`${prefix}${id.toLowerCase()}`, JSON.stringify(data));
  } catch {}
}

function dispatchBaselineChanged(gameId: string) {
  try {
    window.dispatchEvent(new CustomEvent(MASTER_SCHEMA_BASELINE_CHANGED_EVENT, { detail: { gameId } }));
  } catch {}
}

export interface BaselineApplyResult {
  schemaId: string;
  addedPaths: string[];
  newSchemaVersion: number;
  baselineVersion: number;
}

async function prepareBaselineMerge(schemaIdHint?: string | null) {
  const [baseline, live] = await Promise.all([fetchKeepersBaseline(), fetchSpokeLiveSchemaRow(schemaIdHint)]);
  if (!baseline) throw new Error("KEEPERS_BASELINE_UNAVAILABLE");
  if (!live) throw new Error("SPOKE_LIVE_SCHEMA_NOT_FOUND");
  const baselineHash = await hashKeepersBaseline(baseline.schema);
  const addedPaths = collectBaselineMissingPaths(baseline.schema, live.schema_data);
  const merged = buildBaselineAppliedSchema(baseline.schema, live.schema_data, {
    baselineVersion: baseline.version,
    baselineHash,
  });
  return { baseline, live, merged, addedPaths };
}

/**
 * One-click apply (Wayfinder click only): writes the additive merge onto the Spoke's live Master Schema row.
 * Existing Spoke values are never changed; id / schema_slot / test_min_role are preserved.
 */
export async function applyKeepersBaselineToLive(params: {
  gameId: string;
  schemaIdHint?: string | null;
  spokeName?: string | null;
}): Promise<BaselineApplyResult> {
  const { baseline, live, merged, addedPaths } = await prepareBaselineMerge(params.schemaIdHint);
  const fileId = String(live.id);
  const prevVersion = Number(live.version || live.schema_data?.schema_version || 0);
  const payload = {
    id: fileId,
    name: merged.display_name || merged.manifest_name || live.name || params.spokeName || fileId,
    schema_data: merged,
    version: merged.schema_version || 1,
    schema_slot: normalizeSchemaSlot(live.schema_slot, "live"),
    test_min_role: normalizeTestMinRole(live.test_min_role),
    updated_at: new Date().toISOString(),
  };
  await upsertSchemaRows([payload]);
  cacheSchemaLocally(fileId, payload.schema_slot, merged);

  await logArchitectAction(
    "Applied Keepers Baseline",
    "sanctuary_schemas",
    payload.name,
    `Keepers Master Schema baseline v${baseline.version} (${addedPaths.length} keys added)`,
    "Wayfinder Operations",
    false,
    {
      version: { from: prevVersion, to: payload.version },
      keepers_baseline_version: { to: baseline.version },
      added_paths: addedPaths,
    } as any
  );

  await syncMasterSchemas(params.schemaIdHint || fileId);
  dispatchBaselineChanged(params.gameId);
  return { schemaId: fileId, addedPaths, newSchemaVersion: payload.version, baselineVersion: baseline.version };
}

/**
 * Stage to Test: writes the merged result into the Test (Beta) slot as a clone of the live schema, mirroring the
 * schema-editor "Clone Live as Test" promote flow (any previous Test schema is moved back to Draft).
 */
export async function stageKeepersBaselineToTest(params: {
  gameId: string;
  schemaIdHint?: string | null;
}): Promise<BaselineApplyResult> {
  const { baseline, live, merged, addedPaths } = await prepareBaselineMerge(params.schemaIdHint);
  const rows = await fetchSpokeSchemaRows();
  const liveId = String(live.id).trim().toLowerCase();
  const existingIds = new Set(rows.map((r) => String(r.id).trim().toLowerCase()));
  let cloneId = `${liveId}_beta`;
  let suffix = 2;
  while (existingIds.has(cloneId)) {
    cloneId = `${liveId}_beta_${suffix}`;
    suffix++;
  }
  const activeTest = rows.find((r) => normalizeSchemaSlot(r.schema_slot) === "test");
  const minRole = normalizeTestMinRole(activeTest?.test_min_role || live.test_min_role);
  const liveTitle = merged.display_name || live.name || liveId;
  const nowIso = new Date().toISOString();
  const staged: Record<string, any> = { ...merged, id: cloneId, display_name: `${liveTitle} (Beta)` };

  const upserts: any[] = [];
  if (activeTest && String(activeTest.id).trim().toLowerCase() !== liveId) {
    upserts.push({
      id: String(activeTest.id).trim().toLowerCase(),
      name: activeTest.name || activeTest.id,
      schema_data: activeTest.schema_data || {},
      version: activeTest.version || 1,
      schema_slot: "draft",
      test_min_role: minRole,
      updated_at: nowIso,
    });
  }
  upserts.push({
    id: cloneId,
    name: `${liveTitle} (Beta)`,
    schema_data: staged,
    version: staged.schema_version || 1,
    schema_slot: "test",
    test_min_role: minRole,
    updated_at: nowIso,
  });
  await upsertSchemaRows(upserts);
  cacheSchemaLocally(cloneId, "test", staged);

  await logArchitectAction(
    "Staged Keepers Baseline to Test",
    "sanctuary_schemas",
    `${liveTitle} (Beta)`,
    `Keepers Master Schema baseline v${baseline.version} (${addedPaths.length} keys added)`,
    "Wayfinder Operations",
    false,
    { test_schema: cloneId, keepers_baseline_version: { to: baseline.version }, added_paths: addedPaths } as any
  );

  await syncMasterSchemas(params.schemaIdHint || liveId);
  dispatchBaselineChanged(params.gameId);
  return { schemaId: cloneId, addedPaths, newSchemaVersion: staged.schema_version, baselineVersion: baseline.version };
}

/** Optional, separate from the one-click: removes keys the Keepers baseline no longer defines from the live schema. */
export async function cleanUpDeprecatedSchemaKeys(params: {
  gameId: string;
  schemaIdHint?: string | null;
}): Promise<{ schemaId: string; newSchemaVersion: number }> {
  const [baseline, live] = await Promise.all([fetchKeepersBaseline(), fetchSpokeLiveSchemaRow(params.schemaIdHint)]);
  if (!baseline) throw new Error("KEEPERS_BASELINE_UNAVAILABLE");
  if (!live) throw new Error("SPOKE_LIVE_SCHEMA_NOT_FOUND");
  const purged = deepPurgeDeprecated(baseline.schema, JSON.parse(JSON.stringify(live.schema_data)), false);
  purged.schema_version = (typeof purged.schema_version === "number" ? purged.schema_version : 0) + 1;
  const fileId = String(live.id);
  const payload = {
    id: fileId,
    name: purged.display_name || purged.manifest_name || live.name || fileId,
    schema_data: purged,
    version: purged.schema_version,
    schema_slot: normalizeSchemaSlot(live.schema_slot, "live"),
    test_min_role: normalizeTestMinRole(live.test_min_role),
    updated_at: new Date().toISOString(),
  };
  await upsertSchemaRows([payload]);
  cacheSchemaLocally(fileId, payload.schema_slot, purged);
  await logArchitectAction(
    "Cleaned Up Deprecated Schema Keys",
    "sanctuary_schemas",
    payload.name,
    `Removed keys no longer defined by Keepers Master Schema baseline v${baseline.version}`,
    "Wayfinder Operations",
    false,
    { version: { from: Number(live.version || 0), to: payload.version } } as any
  );
  await syncMasterSchemas(params.schemaIdHint || fileId);
  dispatchBaselineChanged(params.gameId);
  return { schemaId: fileId, newSchemaVersion: payload.version };
}
