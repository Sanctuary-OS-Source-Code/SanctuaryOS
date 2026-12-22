/**
 * Static Edge ↔ Spoke Metadata Drift Reconciler (Post-Dev.21 Audit §2.3)
 *
 * Metadata-Only Sync and Mason Workshop edits keep the Spoke database row and the remote Static Edge
 * manifest in lockstep, but a creator can still hand-edit the hosted manifest out-of-band (e.g. directly on a
 * Git host or object storage bucket). This helper deterministically compares the LAST POLLED remote manifest
 * (cached locally by the Static Edge poller) against the Spoke catalog row and reports which human-facing fields
 * diverge, so the Workshop can surface a "Metadata Drift" chip and steer the creator to a Metadata-Only Sync.
 *
 * Game-agnostic: compares only universal manifest fields; empty/unset values on either side never count as drift.
 */

export type EdgeMetadataDriftField =
  | "name"
  | "version"
  | "description"
  | "image_url"
  | "status"
  | "compatible_versions";

export interface EdgeMetadataDriftReport {
  fields: EdgeMetadataDriftField[];
  /** Which side carries the newer revision timestamp, when both sides expose one. */
  newerSide: "edge" | "spoke" | null;
}

const normText = (v: unknown): string =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const normVersion = (v: unknown): string => normText(v).replace(/^v/, "");

const normList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => normVersion(x))
    .filter(Boolean)
    .sort();

const toEpochMs = (v: unknown): number => {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(String(v));
  return Number.isFinite(n) ? n : 0;
};

export function detectEdgeManifestMetadataDrift(
  manifest: any,
  cloudMod: any
): EdgeMetadataDriftReport {
  const empty: EdgeMetadataDriftReport = { fields: [], newerSide: null };
  const art = manifest?.artifact;
  if (!art || typeof art !== "object" || !cloudMod || typeof cloudMod !== "object") return empty;

  const fields: EdgeMetadataDriftField[] = [];
  const cmp = (field: EdgeMetadataDriftField, edgeVal: string, spokeVal: string) => {
    if (edgeVal && spokeVal && edgeVal !== spokeVal) fields.push(field);
  };

  cmp("name", normText(art.name), normText(cloudMod.name));
  cmp("version", normVersion(art.version), normVersion(cloudMod.latest_version));
  cmp("description", normText(art.description), normText(cloudMod.description));
  cmp("image_url", normText(art.image_url), normText(cloudMod.image_url));
  cmp("status", normText(art.status), normText(cloudMod.status));

  const edgeCompat = normList(
    Array.isArray(art.compatible_versions)
      ? art.compatible_versions
      : art.game_version
        ? [art.game_version]
        : []
  );
  const spokeCompat = normList(cloudMod.compatible_versions);
  if (edgeCompat.length > 0 && spokeCompat.length > 0 && edgeCompat.join("|") !== spokeCompat.join("|")) {
    fields.push("compatible_versions");
  }

  const edgeTs = toEpochMs(art.updated_at ?? manifest?.updated_at ?? manifest?.generated_at);
  const spokeTs = toEpochMs(cloudMod.updated_at);
  const newerSide: EdgeMetadataDriftReport["newerSide"] =
    fields.length > 0 && edgeTs > 0 && spokeTs > 0 && edgeTs !== spokeTs
      ? edgeTs > spokeTs
        ? "edge"
        : "spoke"
      : null;

  return { fields, newerSide };
}
