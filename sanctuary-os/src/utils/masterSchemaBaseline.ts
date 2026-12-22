/**
 * Keepers Master Schema Baseline (pure, client side, no network).
 *
 * Keepers Core owns the SHAPE of every Spoke Master Schema (which keys/sections exist) via the Hub `default`
 * `sanctuary_schemas` row. Each Partner Spoke owns the VALUES inside its own game schema row. This module detects when a
 * Spoke's live schema is missing structure the Keepers baseline defines, and builds the additive one-click merge:
 * missing keys are added from the baseline, existing Spoke values are never changed or removed.
 *
 * Detection rules (never compares updated_at or whole-JSON hashes):
 *  1. Key-set drift — any key path present in the Hub baseline but absent from the Spoke schema.
 *  2. Stamp — `_meta_keepers_baseline_version` missing or lower than the Hub baseline version.
 */
import { deepAddMissing, deepCompare } from "../lib/MasonValidation";

export const KEEPERS_BASELINE_VERSION_META_KEY = "_meta_keepers_baseline_version";
export const KEEPERS_BASELINE_HASH_META_KEY = "_meta_keepers_baseline_hash";
export const KEEPERS_BASELINE_APPLIED_AT_META_KEY = "_meta_keepers_baseline_applied_at";

/**
 * Root keys the Spoke keeps in dedicated tables or that are Spoke-identity only; stripped from the merged payload
 * exactly like the Wayfinder schema editor save path.
 */
export const BASELINE_STRIPPED_ROOT_KEYS = [
  "name",
  "archive_containers",
  "dlc_catalog",
  "mod_categories",
  "taxonomy",
] as const;

/** Window event any surface can dispatch to open the Master Schema update side panel. */
export const OPEN_MASTER_SCHEMA_UPDATE_EVENT = "sanctuary-open-master-schema-update";
/** Window event dispatched after a baseline apply / stage so tiles, cards and panels refresh. */
export const MASTER_SCHEMA_BASELINE_CHANGED_EVENT = "sanctuary-master-schema-baseline-changed";

const isPlainObject = (v: unknown): v is Record<string, any> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Deterministic JSON with object keys sorted at every depth (arrays keep their order). */
export function canonicalStringify(value: unknown): string {
  const normalize = (v: any): any => {
    if (Array.isArray(v)) return v.map(normalize);
    if (isPlainObject(v)) {
      const out: Record<string, any> = {};
      for (const k of Object.keys(v).sort()) {
        if (typeof v[k] === "undefined") continue;
        out[k] = normalize(v[k]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(normalize(value)) ?? "null";
}

/** SHA-256 hex of the canonical-sorted baseline (WebCrypto; available in browsers, Tauri and Node 18+). */
export async function hashKeepersBaseline(baseline: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalStringify(baseline));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function stripRootKeys(obj: Record<string, any>): Record<string, any> {
  const out = { ...obj };
  for (const k of BASELINE_STRIPPED_ROOT_KEYS) delete out[k];
  return out;
}

/** Additive merge: Keepers baseline shape + every existing Spoke value untouched. */
export function mergeKeepersBaselineShape(
  baseline: Record<string, any>,
  spokeLive: Record<string, any>
): Record<string, any> {
  const base = isPlainObject(baseline) ? baseline : {};
  const live = isPlainObject(spokeLive) ? spokeLive : {};
  return stripRootKeys(deepAddMissing(base, live, false));
}

/**
 * Key paths the additive merge would add (the first absent key on each branch; new sub-trees are not expanded).
 * Derived from the merge itself so the "What's being added" list is exactly what the one-click apply writes.
 */
export function collectBaselineMissingPaths(
  baseline: Record<string, any>,
  spokeLive: Record<string, any>
): string[] {
  const live = isPlainObject(spokeLive) ? spokeLive : {};
  const merged = mergeKeepersBaselineShape(baseline, live);
  const paths: string[] = [];
  const walk = (m: any, s: any, prefix: string) => {
    if (!isPlainObject(m)) return;
    for (const k of Object.keys(m)) {
      if (k.startsWith("_meta")) continue;
      const path = prefix ? `${prefix}.${k}` : k;
      const sHas = isPlainObject(s) && k in s && typeof s[k] !== "undefined";
      if (!sHas || (s[k] === null && m[k] !== null)) {
        paths.push(path);
        continue;
      }
      if (isPlainObject(m[k]) && isPlainObject(s[k])) walk(m[k], s[k], path);
    }
  };
  walk(merged, live, "");
  return paths.sort();
}

export interface BaselineMissingSection {
  section: string;
  paths: string[];
}

/** Groups missing paths by their top-level section, preserving a stable alphabetical order. */
export function groupBaselineMissingPaths(paths: string[]): BaselineMissingSection[] {
  const map = new Map<string, string[]>();
  for (const p of paths) {
    const section = p.split(".")[0];
    if (!map.has(section)) map.set(section, []);
    map.get(section)!.push(p);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([section, list]) => ({ section, paths: list }));
}

export function readAppliedBaselineVersion(spokeLive: Record<string, any> | null | undefined): number | null {
  const raw = Number(spokeLive?.[KEEPERS_BASELINE_VERSION_META_KEY]);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

export interface MasterSchemaBaselineDrift {
  baselineVersion: number;
  appliedBaselineVersion: number | null;
  missingPaths: string[];
  deprecatedCount: number;
  /** True when the stamp is missing or older than the Hub baseline version. */
  stampBehind: boolean;
  updateAvailable: boolean;
}

export function computeMasterSchemaBaselineDrift(
  baseline: Record<string, any> | null | undefined,
  baselineVersion: number,
  spokeLive: Record<string, any> | null | undefined
): MasterSchemaBaselineDrift {
  const base = isPlainObject(baseline) ? baseline : null;
  const live = isPlainObject(spokeLive) ? spokeLive : null;
  const version = Number.isFinite(baselineVersion) && baselineVersion > 0 ? baselineVersion : 0;
  if (!base || !live || Object.keys(base).length === 0) {
    return {
      baselineVersion: version,
      appliedBaselineVersion: live ? readAppliedBaselineVersion(live) : null,
      missingPaths: [],
      deprecatedCount: 0,
      stampBehind: false,
      updateAvailable: false,
    };
  }
  const missingPaths = collectBaselineMissingPaths(base, live);
  const deprecatedCount = deepCompare(base, live, false).deprecated || 0;
  const applied = readAppliedBaselineVersion(live);
  const stampBehind = version > 0 && (applied == null || applied < version);
  return {
    baselineVersion: version,
    appliedBaselineVersion: applied,
    missingPaths,
    deprecatedCount,
    stampBehind,
    updateAvailable: missingPaths.length > 0 || stampBehind,
  };
}

export interface BuildBaselineApplyOptions {
  baselineVersion: number;
  baselineHash: string;
  appliedAt?: string;
}

/**
 * Builds the schema_data written by the one-click apply: additive merge, stripped Spoke-table keys, bumped
 * schema_version, and Keepers baseline stamps. Never mutates its inputs.
 */
export function buildBaselineAppliedSchema(
  baseline: Record<string, any>,
  spokeLive: Record<string, any>,
  opts: BuildBaselineApplyOptions
): Record<string, any> {
  const merged = mergeKeepersBaselineShape(
    JSON.parse(JSON.stringify(baseline || {})),
    JSON.parse(JSON.stringify(spokeLive || {}))
  );
  const prevVersion = typeof merged.schema_version === "number" ? merged.schema_version : 0;
  merged.schema_version = prevVersion + 1;
  merged[KEEPERS_BASELINE_VERSION_META_KEY] = opts.baselineVersion;
  merged[KEEPERS_BASELINE_HASH_META_KEY] = opts.baselineHash;
  merged[KEEPERS_BASELINE_APPLIED_AT_META_KEY] = opts.appliedAt || new Date().toISOString();
  return merged;
}
