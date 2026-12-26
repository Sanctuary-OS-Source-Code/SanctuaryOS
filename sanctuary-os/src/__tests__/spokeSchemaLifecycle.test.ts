import { describe, expect, it, vi } from "vitest";

vi.mock("../../supabase/functions/game-gateway/cryptoEnvelope.ts", () => ({
  UUID_REGEX: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  createSpokeClient: vi.fn(),
}));
vi.mock("../../supabase/functions/game-gateway/spokeAccessAndOwnership.ts", () => ({
  resolveGameWithServiceKey: vi.fn(),
}));
vi.mock("../../supabase/functions/game-gateway/spokeInfractionActions.ts", () => ({
  notifySpokeWayfindersBestEffort: vi.fn(async () => {}),
}));

describe("Spoke schema update lifecycle (self-service, sovereign)", () => {
  it("treats a lagging Spoke as 'update available' first, then Warning, then Strike after the grace windows", async () => {
    const { resolveSchemaEscalation, LATEST_SPOKE_SCHEMA_VERSION } = await import(
      "../../supabase/functions/game-gateway/spokeSchemaReleases"
    );
    const day = 86_400_000;
    const v18Published = Date.parse("2026-12-21T00:00:00Z");

    expect(LATEST_SPOKE_SCHEMA_VERSION).toBeGreaterThanOrEqual(19);
    // Up to date: nothing owed
    expect(resolveSchemaEscalation(LATEST_SPOKE_SCHEMA_VERSION, v18Published + 400 * day).stage).toBe("none");
    // Freshly published security release: no escalation yet (just an available update)
    expect(resolveSchemaEscalation(17, v18Published + 1 * day).stage).toBe("none");
    // v18 security grace: Warning at 14 days, Strike at 30 days
    const warn = resolveSchemaEscalation(17, v18Published + 15 * day);
    expect(warn.stage).toBe("warning");
    expect(warn.release?.version).toBe(18);
    const strike = resolveSchemaEscalation(17, v18Published + 31 * day);
    expect(strike.stage).toBe("strike");
    expect(strike.release?.version).toBe(18);

    const v19Published = Date.parse("2026-12-25T00:00:00Z");
    expect(resolveSchemaEscalation(18, v19Published + 1 * day).stage).toBe("none");
    const warn19 = resolveSchemaEscalation(18, v19Published + 15 * day);
    expect(warn19.stage).toBe("warning");
    expect(warn19.release?.version).toBe(19);
    const strike19 = resolveSchemaEscalation(18, v19Published + 31 * day);
    expect(strike19.stage).toBe("strike");
    expect(strike19.release?.version).toBe(19);
  });

  it("client timeline + SQL builder only include releases the Spoke is missing", async () => {
    const {
      buildPendingSpokeSchemaUpdateSql,
      pendingSpokeSchemaReleases,
      resolveSpokeSchemaUpdateTimeline,
      LATEST_SPOKE_SCHEMA_VERSION,
    } = await import("../utils/spokeSchemaReleases");

    expect(pendingSpokeSchemaReleases(LATEST_SPOKE_SCHEMA_VERSION)).toEqual([]);
    expect(buildPendingSpokeSchemaUpdateSql(LATEST_SPOKE_SCHEMA_VERSION)).toBe("");
    expect(resolveSpokeSchemaUpdateTimeline(LATEST_SPOKE_SCHEMA_VERSION).urgency).toBe("current");
    // Unknown version (probe failed) never claims an update
    expect(pendingSpokeSchemaReleases(0)).toEqual([]);

    const pendingFrom16 = pendingSpokeSchemaReleases(16).map((r) => r.version);
    expect(pendingFrom16).toEqual([17, 18, 19]);
    const sql16 = buildPendingSpokeSchemaUpdateSql(16);
    expect(sql16.indexOf("Spoke schema v17")).toBeGreaterThan(-1);
    expect(sql16.indexOf("Spoke schema v18")).toBeGreaterThan(sql16.indexOf("Spoke schema v17"));
    expect(sql16.indexOf("Spoke schema v19")).toBeGreaterThan(sql16.indexOf("Spoke schema v18"));
    expect(sql16.trim().endsWith("SELECT public.repair_spoke_database_health();")).toBe(true);

    const sql17 = buildPendingSpokeSchemaUpdateSql(17);
    expect(sql17).not.toContain("Spoke schema v17");
    expect(sql17).toContain("Spoke schema v18");
    expect(sql17).toContain("Spoke schema v19");

    const tl = resolveSpokeSchemaUpdateTimeline(16, Date.parse("2026-12-22T00:00:00Z"));
    expect(tl.urgency).toBe("available");
    expect(tl.hasSecurityRelease).toBe(true);
    expect(tl.warningDueAt).not.toBeNull();
    expect(tl.strikeDueAt!.getTime()).toBeGreaterThan(tl.warningDueAt!.getTime());
  });

  it("v18 migration re-publishes the corrected health inspector (no false column-grant drift)", async () => {
    const { SPOKE_SCHEMA_RELEASES } = await import("../utils/spokeSchemaReleases");
    const v18 = SPOKE_SCHEMA_RELEASES.find((r) => r.version === 18)!;
    expect(v18.sql).toMatch(/CREATE OR REPLACE FUNCTION public\.inspect_spoke_database_health\(\)/);
    expect(v18.sql).toMatch(/has_column_privilege\('anon', 'public\.profiles', 'id', 'SELECT'\)/);
    expect(v18.sql).toMatch(/has_any_column_privilege/);
  });

  it("aborts a Strike and auto-resolves open Warnings when the pre-strike receipt check confirms the release is already applied", async () => {
    const { reconcileSpokeSchemaInfractions } = await import(
      "../../supabase/functions/game-gateway/spokeSchemaLifecycle"
    );
    const inserted: any[] = [];
    const updatedInfractions: any[] = [];
    const updatedGames: any[] = [];
    const openWarning = {
      id: "inf-1",
      severity: "warning",
      status: "open",
      metadata: { target_schema_version: 18 },
    };

    const mockAdmin = {
      from: (table: string) => {
        if (table === "spoke_schema_releases") {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === "spoke_compliance_infractions") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  neq: async () => ({ data: [openWarning], error: null }),
                }),
              }),
            }),
            update: (patch: any) => ({
              eq: async (_col: string, id: string) => {
                updatedInfractions.push({ id, ...patch });
                return { error: null };
              },
            }),
            insert: (row: any) => {
              inserted.push(row);
              return { select: () => ({ maybeSingle: async () => ({ data: { id: "new" }, error: null }) }) };
            },
          };
        }
        if (table === "sanctuary_games") {
          return {
            update: (patch: any) => ({
              eq: async (_col: string, id: string) => {
                updatedGames.push({ id, ...patch });
                return { error: null };
              },
            }),
          };
        }
        return {};
      },
    };

    const v18Published = Date.parse("2026-12-21T00:00:00Z");
    const res = await reconcileSpokeSchemaInfractions({
      supabaseAdmin: mockAdmin,
      spokeId: "11111111-1111-4111-8111-111111111111",
      spokeName: "Test Spoke",
      currentVersion: 17, // stale cached version past 30-day Strike threshold
      nowMs: v18Published + 35 * 86_400_000,
      verifyReceiptBeforeStrike: async (targetVersion) => ({
        applied: targetVersion >= 18,
        observedVersion: 19,
        source: "live_spoke_migrations",
      }),
    });

    expect(res.issued).toBeNull();
    expect(res.resolved).toBe(1);
    expect(inserted).toHaveLength(0);
    expect(updatedInfractions[0]?.status).toBe("resolved");
    expect(updatedGames[0]?.spoke_schema_version).toBe(19);
  });
});
