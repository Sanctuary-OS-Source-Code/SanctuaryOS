export type SchemaChannel = "stable" | "beta";
export type SchemaSlot = "live" | "test" | "draft";
export type SchemaTestMinRole =
  | "citizen"
  | "mason"
  | "architect"
  | "oversight"
  | "wayfinder";

export interface SchemaChannelMeta {
  preferredChannel: SchemaChannel;
  effectiveChannel: SchemaChannel;
  liveSchemaId: string | null;
  testSchemaId: string | null;
  testSchemaName: string | null;
  testSchemaVersion: number | null;
  testMinRole: SchemaTestMinRole;
  hasTestSchema: boolean;
  canRunTestSchema: boolean;
}

export const SCHEMA_CHANNEL_EVENT = "sanctuary-schema-channel-updated";
const SCHEMA_CHANNEL_STORAGE_KEY = "sanctuary_schema_channel_v1";

export const DEFAULT_SCHEMA_CHANNEL_META: SchemaChannelMeta = {
  preferredChannel: "stable",
  effectiveChannel: "stable",
  liveSchemaId: null,
  testSchemaId: null,
  testSchemaName: null,
  testSchemaVersion: null,
  testMinRole: "architect",
  hasTestSchema: false,
  canRunTestSchema: false,
};

export function normalizeTestMinRole(raw?: string | null): SchemaTestMinRole {
  const clean = String(raw || "").trim().toLowerCase();
  if (
    clean === "citizen" ||
    clean === "mason" ||
    clean === "architect" ||
    clean === "oversight" ||
    clean === "wayfinder"
  ) {
    return clean;
  }
  return "architect";
}

export function normalizeSchemaSlot(
  raw?: string | null,
  fallback: SchemaSlot = "draft"
): SchemaSlot {
  const clean = String(raw || "").trim().toLowerCase();
  if (clean === "live" || clean === "test" || clean === "draft") {
    return clean;
  }
  return fallback;
}

export function getRoleRankForSchemaTest(
  userRole?: string | null,
  osRole?: string | null,
  isVerifiedCreator?: boolean
): number {
  const cleanOs = String(osRole || "").trim().toLowerCase();
  const cleanUser = String(userRole || "").trim().toLowerCase();
  if (
    cleanOs === "keeper" ||
    cleanUser === "keeper" ||
    cleanUser === "wayfinder" ||
    cleanUser === "admin"
  ) {
    return 4;
  }
  if (cleanUser === "oversight") return 3;
  if (cleanUser === "architect" || cleanUser === "senior_architect") return 2;
  if (cleanUser === "mason" || cleanUser === "creator" || isVerifiedCreator === true) {
    return 1;
  }
  return 0;
}

export function getRequiredRankForTestMinRole(
  minRole?: string | null
): number {
  const clean = normalizeTestMinRole(minRole);
  if (clean === "wayfinder") return 4;
  if (clean === "oversight") return 3;
  if (clean === "architect") return 2;
  if (clean === "mason") return 1;
  return 0;
}

export function canUserRunTestSchema(params: {
  userRole?: string | null;
  osRole?: string | null;
  isVerifiedCreator?: boolean;
  testMinRole?: string | null;
}): boolean {
  const userRank = getRoleRankForSchemaTest(
    params.userRole,
    params.osRole,
    params.isVerifiedCreator
  );
  const reqRank = getRequiredRankForTestMinRole(params.testMinRole);
  return userRank >= reqRank;
}

function readChannelMap(): Record<string, SchemaChannel> {
  try {
    const raw = localStorage.getItem(SCHEMA_CHANNEL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

export function getWorkspaceSchemaChannel(
  ...keys: Array<string | null | undefined>
): SchemaChannel {
  const map = readChannelMap();
  for (const k of keys) {
    const clean = String(k || "").trim().toLowerCase();
    if (!clean) continue;
    const val = map[clean];
    if (val === "beta" || val === "stable") return val;
  }
  return "stable";
}

export function setWorkspaceSchemaChannel(
  workspaceId: string | null | undefined,
  channel: SchemaChannel,
  schemaId?: string | null
): SchemaChannel {
  const normalizedChannel: SchemaChannel = channel === "beta" ? "beta" : "stable";
  const map = readChannelMap();
  const keys = [workspaceId, schemaId]
    .map((k) => String(k || "").trim().toLowerCase())
    .filter(Boolean);
  for (const k of keys) {
    if (normalizedChannel === "stable") {
      delete map[k];
    } else {
      map[k] = "beta";
    }
  }
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(SCHEMA_CHANNEL_STORAGE_KEY);
    } else {
      localStorage.setItem(SCHEMA_CHANNEL_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {}
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SCHEMA_CHANNEL_EVENT, {
        detail: { channel: normalizedChannel, keys },
      })
    );
  }
  return normalizedChannel;
}

export function pickEffectiveCloudSchemaRow(
  rows: any[],
  opts: {
    normSchemaId: string;
    preferredChannel: SchemaChannel;
    userRole?: string | null;
    osRole?: string | null;
    isVerifiedCreator?: boolean;
  }
): {
  activeRow: any | null;
  liveRow: any | null;
  testRow: any | null;
  meta: SchemaChannelMeta;
} {
  const safeRows = Array.isArray(rows) ? rows.filter((r) => r && r.id) : [];
  const cleanTarget = String(opts.normSchemaId || "").trim().toLowerCase();
  const candidates =
    cleanTarget === "default"
      ? safeRows
      : safeRows.filter((r) => String(r.id).trim().toLowerCase() !== "default");

  const liveRow =
    candidates.find((r) => normalizeSchemaSlot(r.schema_slot) === "live") ||
    candidates.find((r) => String(r.id).trim().toLowerCase() === cleanTarget) ||
    candidates[0] ||
    null;

  const testRow =
    candidates.find((r) => normalizeSchemaSlot(r.schema_slot) === "test") || null;

  const testMinRole = normalizeTestMinRole(testRow?.test_min_role);
  const hasTestSchema = Boolean(testRow?.schema_data);
  const canRunTestSchema =
    hasTestSchema &&
    canUserRunTestSchema({
      userRole: opts.userRole,
      osRole: opts.osRole,
      isVerifiedCreator: opts.isVerifiedCreator,
      testMinRole,
    });

  const preferredChannel: SchemaChannel =
    opts.preferredChannel === "beta" ? "beta" : "stable";
  const effectiveChannel: SchemaChannel =
    preferredChannel === "beta" && canRunTestSchema ? "beta" : "stable";

  const activeRow =
    effectiveChannel === "beta" && testRow?.schema_data ? testRow : liveRow;

  const testSchemaData = testRow?.schema_data || null;
  return {
    activeRow,
    liveRow,
    testRow,
    meta: {
      preferredChannel,
      effectiveChannel,
      liveSchemaId: liveRow?.id ? String(liveRow.id) : null,
      testSchemaId: testRow?.id ? String(testRow.id) : null,
      testSchemaName: testRow
        ? String(
            testSchemaData?.display_name ||
              testSchemaData?.name ||
              testRow.name ||
              testRow.id
          )
        : null,
      testSchemaVersion: testRow
        ? Number(testRow.version || testSchemaData?.schema_version || 1)
        : null,
      testMinRole,
      hasTestSchema,
      canRunTestSchema,
    },
  };
}
