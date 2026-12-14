import { beforeEach, describe, expect, it, vi } from "vitest";

const memoryStorage = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: mockLocalStorage,
    configurable: true,
  });
  return store;
});

import {
  sanitizeRoleScopesForRole,
  hasStaffScope,
  canAccessOversightTab,
  canAccessArchitectTab,
  resolveEffectiveLaunchStage,
  isGameVisibleToClient,
} from "../utils/roleScopes";
import {
  isTicketSpecialist,
  routeSpokeTicketsForRole,
} from "../utils/hubCommandCache";
import {
  computeExternalWorkspaceId,
  listExternalWorkspaces,
  parseExternalUplinkBundle,
  removeExternalWorkspace,
  upsertExternalWorkspaceFromBundle,
  getExternalHostname,
} from "../utils/externalWorkspaces";
import {
  findMatchingWorkspaceEntry,
  healAndMatchLocalWorkspaces,
} from "../utils/workspaceConfigMatch";
import { deriveExternalSovereignCredentials } from "../utils/passkey/externalSovereignAuth";
import {
  canUserRunTestSchema,
  getWorkspaceSchemaChannel,
  pickEffectiveCloudSchemaRow,
  setWorkspaceSchemaChannel,
} from "../utils/schemaChannel";
import {
  getTicketLatestActivityMs,
  sortTicketsLatestUpdated,
} from "../components/universal/SupportTicketCard";

function encodeUplinkBundle(payload: Record<string, any>): string {
  return `SANCTUARY-UPLINK://${btoa(JSON.stringify(payload))}`;
}

describe("Granular Role Scopes & Launch Stages", () => {
  it("sanitizes role scopes strictly to permitted values for oversight and architect", () => {
    expect(sanitizeRoleScopesForRole("oversight", ["malware", "invalid", "COMPLIANCE", "malware"])).toEqual([
      "malware",
      "compliance",
    ]);
    expect(sanitizeRoleScopesForRole("architect", ["catalog", "dmca", "support"])).toEqual([
      "catalog",
      "support",
    ]);
    expect(sanitizeRoleScopesForRole("wayfinder", ["malware"])).toBeNull();
    expect(sanitizeRoleScopesForRole("citizen", ["support"])).toBeNull();
  });

  it("gates Oversight and Architect tabs when scoped, while allowing null scopes full access", () => {
    // null role_scopes => unrestricted legacy full suite access
    expect(hasStaffScope("oversight", null, "malware")).toBe(true);
    expect(canAccessOversightTab("oversight", null, "compliance")).toBe(true);
    expect(canAccessOversightTab("oversight", null, "sanctuary_tickets")).toBe(true);

    // Scoped oversight with malware only
    expect(canAccessOversightTab("oversight", ["malware"], "command_center")).toBe(true);
    expect(canAccessOversightTab("oversight", ["malware"], "malware_oversight")).toBe(true);
    expect(canAccessOversightTab("oversight", ["malware"], "compliance")).toBe(false);
    expect(canAccessOversightTab("oversight", ["malware"], "sanctuary_tickets")).toBe(false);

    // Scoped architect with support only
    expect(canAccessArchitectTab("architect", ["support"], "support_tickets")).toBe(true);
    expect(canAccessArchitectTab("architect", ["support"], "registry")).toBe(false);
    expect(canAccessArchitectTab("senior_architect", ["catalog"], "queue")).toBe(true);
  });

  it("enforces launch_stage visibility semantics across client views", () => {
    expect(resolveEffectiveLaunchStage({ is_active: true })).toBe("live");
    expect(resolveEffectiveLaunchStage({ is_active: false })).toBe("hidden");
    expect(resolveEffectiveLaunchStage({ is_keepers_only: true, launch_stage: "live" })).toBe(
      "keepers_only"
    );
    expect(resolveEffectiveLaunchStage({ is_active: true, launch_stage: "staff_testing" })).toBe(
      "staff_testing"
    );

    expect(isGameVisibleToClient({ is_active: true, is_keepers_only: true }, false)).toBe(false);
    expect(isGameVisibleToClient({ is_active: true, is_keepers_only: true }, true)).toBe(true);
    expect(isGameVisibleToClient({ is_active: true, launch_stage: "staff_testing" }, false)).toBe(
      true
    );
    expect(isGameVisibleToClient({ is_active: false, launch_stage: "hidden" }, true)).toBe(false);
  });
});

describe("Support Ticket Specialist Routing & Non-Destructive Escalation", () => {
  it("routes tickets to claimer AND assigned specialists without losing original claimer", () => {
    const tkEscalated: any = {
      id: "tk-1",
      status: "ESCALATED",
      assigned_to: "support-arch-uuid",
      specialist_ids: ["malware-spec-uuid"],
      escalated_scope: "malware",
      metadata: {
        claimed_by: "support-arch-uuid",
        escalated_to_role: "oversight",
      },
    };

    expect(isTicketSpecialist(tkEscalated, "malware-spec-uuid")).toBe(true);
    expect(isTicketSpecialist(tkEscalated, "other-uuid")).toBe(false);

    const emptyLookup = {
      masonByModId: {},
      tierByModId: {},
      modIdByHash: {},
      modNameById: {},
    };

    // Support Architect who originally claimed the ticket STILL sees it as claimer even after escalation!
    const archView = routeSpokeTicketsForRole(
      [tkEscalated],
      [],
      emptyLookup,
      "architect",
      "support-arch-uuid",
      ["support"]
    );
    expect(archView.map((t: any) => t.id)).toContain("tk-1");

    // Uninvolved Support Architects do NOT see a ticket escalated above Architect tier
    const otherArchView = routeSpokeTicketsForRole(
      [tkEscalated],
      [],
      emptyLookup,
      "architect",
      "uninvolved-arch-uuid",
      ["support"]
    );
    expect(otherArchView.map((t: any) => t.id)).not.toContain("tk-1");

    // Malware Oversight sees it because escalated_scope matches malware, while Compliance Oversight does not
    const malwareOversightView = routeSpokeTicketsForRole(
      [tkEscalated],
      [],
      emptyLookup,
      "oversight",
      "oversight-1",
      ["malware"]
    );
    const complianceOversightView = routeSpokeTicketsForRole(
      [tkEscalated],
      [],
      emptyLookup,
      "oversight",
      "oversight-2",
      ["compliance"]
    );
    expect(malwareOversightView.map((t: any) => t.id)).toContain("tk-1");
    expect(complianceOversightView.map((t: any) => t.id)).not.toContain("tk-1");
  });
});

describe("External Standalone Workspaces Isolation & HKDF Credentials", () => {
  beforeEach(() => {
    memoryStorage.clear();
    vi.restoreAllMocks();
  });

  it("assigns deterministic ext_ IDs and never merges external workspaces with Hub rows", () => {
    const bundle = encodeUplinkBundle({
      name: "Severed Community",
      schema_id: "sims4",
      supabase_url: "https://ext-community.supabase.co/",
      supabase_anon_key: "anon-key-123",
    });

    const parsed = parseExternalUplinkBundle(bundle);
    expect(parsed).not.toBeNull();
    expect(getExternalHostname(parsed!.supabase_url)).toBe("ext-community.supabase.co");

    const record = upsertExternalWorkspaceFromBundle(bundle, { confirmProvenance: true });
    expect(record).not.toBeNull();
    expect(record!.id).toMatch(/^ext_[0-9a-f]{12}$/);
    expect(record!.id).toBe(
      computeExternalWorkspaceId("https://ext-community.supabase.co", "sims4")
    );
    expect(listExternalWorkspaces()).toHaveLength(1);

    const hubGames = [{ id: "hub-game-uuid", schema_id: "sims4", name: "The Sims 4" }];
    const localWithExt = [
      { id: record!.id, schema_id: "sims4", name: "Severed Community", is_external_spoke: true },
      { id: "sims4", schema_id: "sims4", name: "The Sims 4" },
    ];

    // Hub lookup skips ext_* workspaces even when schema_id matches "sims4"
    const hubMatch = findMatchingWorkspaceEntry(hubGames[0], localWithExt);
    expect(hubMatch?.id).toBe("sims4");

    // External lookup matches ONLY by exact ext_* id
    const extMatch = findMatchingWorkspaceEntry(record!.id, localWithExt);
    expect(extMatch?.id).toBe(record!.id);

    // Healing preserves external workspace untouched
    const { healedWorkspaces } = healAndMatchLocalWorkspaces(hubGames, [
      { id: record!.id, schema_id: "sims4", name: "Custom Ext Name", is_external_spoke: true },
    ]);
    expect(healedWorkspaces[0].id).toBe(record!.id);
    expect(healedWorkspaces[0].is_external_spoke).toBe(true);

    expect(removeExternalWorkspace(record!.id)).toBe(true);
    expect(listExternalWorkspaces()).toHaveLength(0);
  });

  it("derives distinct origin-bound HKDF-SHA-384 credentials per external Spoke", async () => {
    const credsA1 = await deriveExternalSovereignCredentials(
      "https://spoke-alpha.supabase.co",
      "Citizen@Example.COM",
      "CorrectHorseBatteryStaple!"
    );
    const credsA2 = await deriveExternalSovereignCredentials(
      "https://spoke-alpha.supabase.co/rest/v1",
      "citizen@example.com",
      "CorrectHorseBatteryStaple!"
    );
    const credsB = await deriveExternalSovereignCredentials(
      "https://spoke-beta.supabase.co",
      "citizen@example.com",
      "CorrectHorseBatteryStaple!"
    );

    expect(credsA1.blindedEmail).toMatch(/^zk-ext-[0-9a-f]{32}@blind\.sanctuary\.local$/);
    expect(credsA1.derivedPassword.startsWith("Zk1!")).toBe(true);
    // Same canonical origin & normalized email -> deterministic match
    expect(credsA1).toEqual(credsA2);
    // Different origin -> strictly decoupled email and password
    expect(credsA1.blindedEmail).not.toBe(credsB.blindedEmail);
    expect(credsA1.derivedPassword).not.toBe(credsB.derivedPassword);

    await expect(
      deriveExternalSovereignCredentials("http://insecure-remote.example.com", "a@b.com", "pw")
    ).rejects.toThrow();
  });

  it("enforces test_min_role eligibility and selects Live (Stable) vs Test (Beta) cloud schema channels", () => {
    // 1. Role matrix checks across all 5 test_min_role levels
    expect(canUserRunTestSchema({ userRole: "citizen", testMinRole: "citizen" })).toBe(true);
    expect(canUserRunTestSchema({ userRole: "citizen", testMinRole: "architect" })).toBe(false);
    expect(canUserRunTestSchema({ userRole: "mason", testMinRole: "mason" })).toBe(true);
    expect(canUserRunTestSchema({ userRole: "mason", testMinRole: "architect" })).toBe(false);
    expect(canUserRunTestSchema({ userRole: "architect", testMinRole: "architect" })).toBe(true);
    expect(canUserRunTestSchema({ userRole: "senior_architect", testMinRole: "architect" })).toBe(true);
    expect(canUserRunTestSchema({ userRole: "architect", testMinRole: "oversight" })).toBe(false);
    expect(canUserRunTestSchema({ userRole: "oversight", testMinRole: "oversight" })).toBe(true);
    expect(canUserRunTestSchema({ userRole: "oversight", testMinRole: "wayfinder" })).toBe(false);
    expect(canUserRunTestSchema({ userRole: "wayfinder", testMinRole: "wayfinder" })).toBe(true);
    expect(canUserRunTestSchema({ userRole: "citizen", osRole: "keeper", testMinRole: "wayfinder" })).toBe(true);

    const rows = [
      {
        id: "sims4",
        name: "The Sims 4",
        version: 19,
        schema_slot: "live",
        test_min_role: "architect",
        schema_data: { id: "sims4", schema_version: 19 },
      },
      {
        id: "sims4_beta",
        name: "The Sims 4 (Beta)",
        version: 20,
        schema_slot: "test",
        test_min_role: "architect",
        schema_data: { id: "sims4_beta", schema_version: 20 },
      },
    ];

    // 2. Authorized architect requesting Beta receives Test schema
    const architectBeta = pickEffectiveCloudSchemaRow(rows, {
      normSchemaId: "sims4",
      preferredChannel: "beta",
      userRole: "architect",
    });
    expect(architectBeta.meta.effectiveChannel).toBe("beta");
    expect(architectBeta.meta.hasTestSchema).toBe(true);
    expect(architectBeta.meta.canRunTestSchema).toBe(true);
    expect(architectBeta.activeRow?.id).toBe("sims4_beta");

    // 3. Unauthorized citizen requesting Beta falls back safely to Live (Stable)
    const citizenBetaAttempt = pickEffectiveCloudSchemaRow(rows, {
      normSchemaId: "sims4",
      preferredChannel: "beta",
      userRole: "citizen",
    });
    expect(citizenBetaAttempt.meta.effectiveChannel).toBe("stable");
    expect(citizenBetaAttempt.meta.canRunTestSchema).toBe(false);
    expect(citizenBetaAttempt.activeRow?.id).toBe("sims4");

    // 4. Authorized architect staying on Stable receives Live
    const architectStable = pickEffectiveCloudSchemaRow(rows, {
      normSchemaId: "sims4",
      preferredChannel: "stable",
      userRole: "architect",
    });
    expect(architectStable.meta.effectiveChannel).toBe("stable");
    expect(architectStable.activeRow?.id).toBe("sims4");

    // 5. Missing Test row falls back cleanly to Live
    const noTestRows = [rows[0]];
    const missingTest = pickEffectiveCloudSchemaRow(noTestRows, {
      normSchemaId: "sims4",
      preferredChannel: "beta",
      userRole: "wayfinder",
    });
    expect(missingTest.meta.hasTestSchema).toBe(false);
    expect(missingTest.meta.effectiveChannel).toBe("stable");
    expect(missingTest.activeRow?.id).toBe("sims4");

    // 6. Per-workspace channel persistence
    expect(getWorkspaceSchemaChannel("ext_demo12345678")).toBe("stable");
    setWorkspaceSchemaChannel("ext_demo12345678", "beta", "sandbox_engine");
    expect(getWorkspaceSchemaChannel("ext_demo12345678")).toBe("beta");
    expect(getWorkspaceSchemaChannel("SANDBOX_ENGINE")).toBe("beta");
    expect(getWorkspaceSchemaChannel("unrelated_ws")).toBe("stable");
    setWorkspaceSchemaChannel("ext_demo12345678", "stable", "sandbox_engine");
    expect(getWorkspaceSchemaChannel("ext_demo12345678")).toBe("stable");
  });

  it("orders support tickets by latest update or reply timestamp descending for top-5 summaries", () => {
    const sampleTickets = [
      { id: "old_created", created_at: "2026-10-01T10:00:00Z" },
      {
        id: "old_with_recent_reply",
        created_at: "2026-09-01T10:00:00Z",
        metadata: { replies: [{ created_at: "2026-12-09T18:00:00Z" }] },
      },
      {
        id: "updated_most_recent",
        created_at: "2026-08-01T10:00:00Z",
        updated_at: "2026-12-09T20:00:00Z",
      },
      { id: "mid_created", created_at: "2026-11-15T10:00:00Z" },
      { id: "second_newest", created_at: "2026-12-08T10:00:00Z" },
      { id: "oldest", created_at: "2026-07-01T10:00:00Z" },
    ];

    expect(getTicketLatestActivityMs(sampleTickets[1])).toBe(
      new Date("2026-12-09T18:00:00Z").getTime()
    );
    const orderedIds = sortTicketsLatestUpdated(sampleTickets).map((tk) => tk.id);
    expect(orderedIds.slice(0, 5)).toEqual([
      "updated_most_recent",
      "old_with_recent_reply",
      "second_newest",
      "mid_created",
      "old_created",
    ]);
  });
});
