import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const memStore = new Map<string, string>();
  const storageStub = {
    getItem: (k: string) => (memStore.has(k) ? memStore.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStore.set(String(k), String(v));
    },
    removeItem: (k: string) => {
      memStore.delete(String(k));
    },
    clear: () => memStore.clear(),
  };
  if (typeof globalThis.localStorage === "undefined") {
    (globalThis as any).localStorage = storageStub;
  }
  if (typeof globalThis.sessionStorage === "undefined") {
    (globalThis as any).sessionStorage = storageStub;
  }
});

import {
  buildSpokeRepairAndUpgradeSql,
  countSpokeHealthIssues,
  formatCompactSpokeHost,
  resolveSupabaseSqlEditorUrl,
  type SpokeHealthSnapshot,
} from "../utils/spokeHealthClient";

function makeBaseHealth(overrides: Partial<SpokeHealthSnapshot> = {}): SpokeHealthSnapshot {
  return {
    ok: true,
    is_healthy: true,
    health_rpc_installed: true,
    can_auto_repair: false,
    requires_sql_upgrade: false,
    has_gateway_credential: true,
    auth_mode: "scoped_gateway_token",
    latency_ms: 42,
    schema_version: 12,
    expected_schema_version: 12,
    required_tables_total: 63,
    present_public_tables: 60,
    missing_tables: [],
    missing_columns: [],
    rls_disabled_tables: [],
    tables_without_policies: [],
    missing_table_grants: [],
    exposed_internal_tables: [],
    missing_functions: [],
    missing_storage_buckets: [],
    network_status_seeded: true,
    active_gateway_tokens: 1,
    applied_migrations: [],
    checked_at: "2026-12-16T07:50:00Z",
    ...overrides,
  };
}

describe("Spoke Database Health, Self-Repair SQL & Direct Connect Onboarding", () => {
  it("resolves Supabase SQL Editor URLs and compact hostnames cleanly", () => {
    expect(resolveSupabaseSqlEditorUrl("https://chphhvpcgcpnyvshsudh.supabase.co")).toBe(
      "https://supabase.com/dashboard/project/chphhvpcgcpnyvshsudh/sql/new"
    );
    expect(resolveSupabaseSqlEditorUrl("https://custom.domain.org")).toBeNull();
    expect(formatCompactSpokeHost("https://chphhvpcgcpnyvshsudh.supabase.co/")).toBe(
      "chphhvpcgcpnyvshsudh.supabase.co"
    );
  });

  it("generates full schema.sql bootstrap for brand-new Spokes and incremental patches for existing Spokes", () => {
    const freshPatch = buildSpokeRepairAndUpgradeSql(
      makeBaseHealth({ present_public_tables: 0, schema_version: 0 })
    );
    expect(freshPatch.mode).toBe("full_bootstrap");
    expect(freshPatch.sql).toContain("0012_spoke_database_health_and_self_repair");
    expect(freshPatch.sql).toContain("inspect_spoke_database_health");
    expect(freshPatch.sql).toContain("repair_spoke_database_health");

    const v10Patch = buildSpokeRepairAndUpgradeSql(
      makeBaseHealth({
        is_healthy: false,
        health_rpc_installed: false,
        requires_sql_upgrade: true,
        schema_version: 10,
        present_public_tables: 58,
        missing_tables: ["public.spoke_staff_applications"],
      })
    );
    expect(v10Patch.mode).toBe("incremental_upgrade");
    expect(v10Patch.sql).toContain("spoke_staff_applications");
    expect(v10Patch.sql).toContain("CREATE OR REPLACE FUNCTION public.repair_spoke_database_health()");
    expect(v10Patch.sql).toContain("SELECT public.repair_spoke_database_health();");
    expect(countSpokeHealthIssues(makeBaseHealth())).toBe(0);
    expect(
      countSpokeHealthIssues(
        makeBaseHealth({
          is_healthy: false,
          schema_version: 11,
          missing_table_grants: ["mods"],
          missing_storage_buckets: ["sanctuary_theme_images"],
        })
      )
    ).toBe(3);
  });

  it("verifies Spoke migration 0011, schema.sql v12 RPC parity, and game-gateway Direct Connect guards", async () => {
    const fsMod = "node:fs";
    const pathMod = "node:path";
    const fs: any = await import(/* @vite-ignore */ fsMod);
    const path: any = await import(/* @vite-ignore */ pathMod);
    const cwd = (globalThis as any).process.cwd();
    const osRoot = fs.existsSync(path.resolve(cwd, "src/lexicons/en-default.json"))
      ? cwd
      : path.resolve(cwd, "sanctuary-os");
    const repoRoot = path.resolve(osRoot, "..");

    const mig11 = fs.readFileSync(
      path.join(repoRoot, "migrations/spoke/0011_spoke_database_health_and_self_repair.sql"),
      "utf8"
    );
    expect(mig11).toContain("CREATE OR REPLACE FUNCTION public.inspect_spoke_database_health()");
    expect(mig11).toContain("CREATE OR REPLACE FUNCTION public.repair_spoke_database_health()");
    expect(mig11).toContain("0012_spoke_database_health_and_self_repair");
    expect(mig11).toContain("sanctuary_internal.is_verified_hub_gateway()");
    expect(mig11).toContain("REVOKE ALL ON FUNCTION public.repair_spoke_database_health() FROM PUBLIC");

    const edgeSrc = fs.readFileSync(
      path.join(osRoot, "supabase/functions/game-gateway/spokeHealthAndOnboardingActions.ts"),
      "utf8"
    );
    expect(edgeSrc).toContain("keeper_approve_partner_application");
    expect(edgeSrc).toContain("founder_complete_spoke_direct_connect");
    expect(edgeSrc).toContain("SPOKE_GATEWAY_TOKEN_REGEX.test(cleanToken)");
    expect(edgeSrc).toContain("inspect_spoke_health");
    expect(edgeSrc).toContain("repair_spoke_health");
  });
});
