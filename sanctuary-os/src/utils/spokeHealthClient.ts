import spokeSchemaRaw from "../../../schema.sql?raw";
import spokeMigV9Raw from "../../../migrations/spoke/0008_compliance_tiers_1_to_6_fcl_statutory_reorder.sql?raw";
import spokeMigV10Raw from "../../../migrations/spoke/0009_verified_mason_applications.sql?raw";
import spokeMigV11Raw from "../../../migrations/spoke/0010_spoke_staff_applications_and_recruiting.sql?raw";
import spokeMigV12Raw from "../../../migrations/spoke/0011_spoke_database_health_and_self_repair.sql?raw";
import { supabaseAuth, SANCTUARY_CONFIG, getActiveGameClient } from "../supabase";

export const EXPECTED_SPOKE_SCHEMA_VERSION = 12;

export interface SpokeHealthSnapshot {
  ok: boolean;
  is_healthy: boolean;
  health_rpc_installed: boolean;
  can_auto_repair: boolean;
  requires_sql_upgrade: boolean;
  has_gateway_credential: boolean;
  auth_mode: string;
  latency_ms: number;
  schema_version: number;
  expected_schema_version: number;
  required_tables_total: number;
  present_public_tables: number;
  missing_tables: string[];
  missing_columns: string[];
  rls_disabled_tables: string[];
  tables_without_policies: string[];
  missing_table_grants: string[];
  exposed_internal_tables: string[];
  missing_functions: string[];
  missing_storage_buckets: string[];
  network_status_seeded: boolean;
  active_gateway_tokens: number;
  applied_migrations: Array<{ version: number; name: string; applied_at?: string }>;
  checked_at: string;
}

export function resolveSupabaseSqlEditorUrl(supabaseUrl?: string | null): string | null {
  const clean = String(supabaseUrl || "").trim();
  const match = clean.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co(?:\/|$)/i);
  if (!match?.[1]) return null;
  return `https://supabase.com/dashboard/project/${match[1]}/sql/new`;
}

export function formatCompactSpokeHost(supabaseUrl?: string | null): string {
  const clean = String(supabaseUrl || "").trim();
  if (!clean) return "";
  try {
    return new URL(clean).hostname;
  } catch {
    return clean.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }
}

export function getFullSpokeBootstrapSql(): string {
  return spokeSchemaRaw;
}

export function buildSpokeRepairAndUpgradeSql(health?: SpokeHealthSnapshot | null): {
  mode: "full_bootstrap" | "incremental_upgrade";
  sql: string;
  includedSteps: string[];
} {
  if (!health || health.present_public_tables < 15) {
    return {
      mode: "full_bootstrap",
      sql: spokeSchemaRaw,
      includedSteps: ["schema.sql (v1–v12 Full Spoke Bootstrap + Token Mint)"],
    };
  }

  const ver = Number(health.schema_version || 0);
  const chunks: string[] = [];
  const steps: string[] = [];

  if (ver > 0 && ver < 9) {
    chunks.push(spokeMigV9Raw);
    steps.push("v9 Compliance Tiers Reorder");
  }
  if (ver < 10 || health.missing_tables.includes("public.mason_applications")) {
    chunks.push(spokeMigV10Raw);
    steps.push("v10 Verified Mason Applications");
  }
  if (ver < 11 || health.missing_tables.includes("public.spoke_staff_applications")) {
    chunks.push(spokeMigV11Raw);
    steps.push("v11 Spoke Staff Applications & Recruiting");
  }
  if (ver < 12 || !health.health_rpc_installed || health.missing_functions.length > 0) {
    chunks.push(spokeMigV12Raw);
    steps.push("v12 Database Health & Self-Repair RPCs");
  }

  // If unexpected core baseline tables or policies are missing, fall back to full idempotent schema.sql
  const autoRepairableTables = new Set([
    "public.counter_shards",
    "public.user_encrypted_keyrings",
    "public.donation_event_nonces",
    "public.monthly_donation_ledgers",
    "public.mason_applications",
    "public.spoke_staff_applications",
  ]);
  const hasNonAdditiveMissing =
    health.tables_without_policies.length > 0 ||
    health.missing_tables.some((tbl) => !autoRepairableTables.has(tbl));

  if (hasNonAdditiveMissing) {
    return {
      mode: "full_bootstrap",
      sql: spokeSchemaRaw,
      includedSteps: ["schema.sql (Idempotent Full Schema & Policy Reconciliation)"],
    };
  }

  chunks.push("SELECT public.repair_spoke_database_health();");
  steps.push("Execute Self-Repair & Reload Schema Cache");

  return {
    mode: "incremental_upgrade",
    sql: chunks.join("\n\n"),
    includedSteps: steps,
  };
}

export function countSpokeHealthIssues(health?: SpokeHealthSnapshot | null): number {
  if (!health) return 0;
  let total =
    (health.missing_tables?.length || 0) +
    (health.missing_columns?.length || 0) +
    (health.rls_disabled_tables?.length || 0) +
    (health.tables_without_policies?.length || 0) +
    (health.missing_table_grants?.length || 0) +
    (health.exposed_internal_tables?.length || 0) +
    (health.missing_functions?.length || 0) +
    (health.missing_storage_buckets?.length || 0);
  if (!health.network_status_seeded) total += 1;
  if (!health.has_gateway_credential) total += 1;
  if (health.schema_version < health.expected_schema_version) total += 1;
  return total;
}

export async function inspectSpokeDatabaseHealth(params: {
  gameId?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  spokeGatewayToken?: string;
}): Promise<SpokeHealthSnapshot> {
  if (SANCTUARY_CONFIG.mode === "standalone") {
    const startMs = Date.now();
    const client = getActiveGameClient();
    const { data, error } = await client.rpc("inspect_spoke_database_health");
    if (error) throw new Error(error.message);
    return {
      ok: true,
      is_healthy: Boolean(data?.is_healthy),
      health_rpc_installed: true,
      can_auto_repair: Boolean(data?.can_auto_repair),
      requires_sql_upgrade: Boolean(data?.requires_sql_upgrade),
      has_gateway_credential: true,
      auth_mode: "standalone_direct",
      latency_ms: Date.now() - startMs,
      schema_version: Number(data?.schema_version || EXPECTED_SPOKE_SCHEMA_VERSION),
      expected_schema_version: Number(
        data?.expected_schema_version || EXPECTED_SPOKE_SCHEMA_VERSION
      ),
      required_tables_total: Number(data?.required_tables_total || 63),
      present_public_tables: Number(data?.present_public_tables || 60),
      missing_tables: data?.missing_tables || [],
      missing_columns: data?.missing_columns || [],
      rls_disabled_tables: data?.rls_disabled_tables || [],
      tables_without_policies: data?.tables_without_policies || [],
      missing_table_grants: data?.missing_table_grants || [],
      exposed_internal_tables: data?.exposed_internal_tables || [],
      missing_functions: data?.missing_functions || [],
      missing_storage_buckets: data?.missing_storage_buckets || [],
      network_status_seeded: Boolean(data?.network_status_seeded),
      active_gateway_tokens: Number(data?.active_gateway_tokens || 1),
      applied_migrations: data?.applied_migrations || [],
      checked_at: String(data?.checked_at || new Date().toISOString()),
    };
  }

  const res: any = await supabaseAuth.functions.invoke("game-gateway", {
    body: {
      action: "inspect_spoke_health",
      game_id: params.gameId || undefined,
      payload: {
        game_id: params.gameId || undefined,
        supabase_url: params.supabaseUrl || undefined,
        supabase_anon_key: params.supabaseAnonKey || undefined,
        spoke_gateway_token: params.spokeGatewayToken || undefined,
      },
    },
  });
  const errMsg = res?.error?.message || res?.data?.error;
  if (errMsg) throw new Error(errMsg);
  if (!res?.data?.health) throw new Error("Empty health response from gateway");
  return res.data.health as SpokeHealthSnapshot;
}

export async function repairSpokeDatabaseHealth(params: {
  gameId: string;
  spokeGatewayToken?: string;
}): Promise<{
  success: boolean;
  health_rpc_installed?: boolean;
  repairs_applied: string[];
  health: SpokeHealthSnapshot;
  error?: string;
}> {
  if (SANCTUARY_CONFIG.mode === "standalone") {
    const client = getActiveGameClient();
    const { data, error } = await client.rpc("repair_spoke_database_health");
    if (error) throw new Error(error.message);
    const health = await inspectSpokeDatabaseHealth({});
    return {
      success: true,
      health_rpc_installed: true,
      repairs_applied: Array.isArray(data?.repairs_applied) ? data.repairs_applied : [],
      health,
    };
  }

  const res: any = await supabaseAuth.functions.invoke("game-gateway", {
    body: {
      action: "repair_spoke_health",
      game_id: params.gameId,
      payload: {
        game_id: params.gameId,
        spoke_gateway_token: params.spokeGatewayToken || undefined,
      },
    },
  });
  if (res?.error) throw new Error(res.error.message);
  if (res?.data?.error && res?.data?.health_rpc_installed !== false) {
    throw new Error(res.data.error);
  }
  return {
    success: Boolean(res?.data?.success),
    health_rpc_installed: res?.data?.health_rpc_installed,
    repairs_applied: Array.isArray(res?.data?.repairs_applied) ? res.data.repairs_applied : [],
    health: res?.data?.health,
    error: res?.data?.error,
  };
}

export async function approvePartnerSpokeApplication(params: {
  ticketId: string;
  gameName: string;
  schemaId: string;
  founderIdentifier?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  keeperNote?: string;
}) {
  const res: any = await supabaseAuth.functions.invoke("game-gateway", {
    body: {
      action: "keeper_approve_partner_application",
      payload: {
        ticket_id: params.ticketId,
        game_name: params.gameName,
        schema_id: params.schemaId,
        founder_identifier: params.founderIdentifier || "",
        supabase_url: params.supabaseUrl || "",
        supabase_anon_key: params.supabaseAnonKey || "",
        keeper_note: params.keeperNote || "",
      },
    },
  });
  const errMsg = res?.error?.message || res?.data?.error;
  if (errMsg) throw new Error(errMsg);
  return res.data;
}

export async function completeFounderSpokeDirectConnect(params: {
  ticketId?: string;
  gameId: string;
  gameName?: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  spokeGatewayToken: string;
}) {
  const res: any = await supabaseAuth.functions.invoke("game-gateway", {
    body: {
      action: "founder_complete_spoke_direct_connect",
      game_id: params.gameId,
      payload: {
        ticket_id: params.ticketId || undefined,
        game_id: params.gameId,
        game_name: params.gameName || undefined,
        supabase_url: params.supabaseUrl,
        supabase_anon_key: params.supabaseAnonKey,
        spoke_gateway_token: params.spokeGatewayToken,
      },
    },
  });
  if (res?.error) throw new Error(res.error.message);
  if (res?.data?.error && res?.data?.schema_ready !== false) {
    throw new Error(res.data.error);
  }
  return res.data;
}
