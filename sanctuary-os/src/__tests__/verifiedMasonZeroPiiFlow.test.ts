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
  buildManifestVerificationSnippet,
  computeStandaloneMasonChallengeToken,
  normalizeMasonHandle,
} from "../utils/masonVerificationClient";
import { getMasonProofStatusMeta } from "../side-panels/MasonVerificationApplicationSidePanel";
import {
  normalizeSpokeIdentityTab,
  partitionSpokeIdentities,
} from "../hub-components/SpokeIdentityTierViews";

describe("Zero-PII Verified Mason Application & Cryptographic Ownership Pipeline", () => {
  it("generates deterministic snc_vfy_ challenge tokens isolated per Spoke, Citizen, and normalized handle", async () => {
    expect(normalizeMasonHandle("  Studio   Alpha  ")).toBe("studio alpha");

    const tokA1 = await computeStandaloneMasonChallengeToken(
      "spoke-1",
      "11111111-1111-1111-1111-111111111111",
      "Studio Alpha"
    );
    const tokA2 = await computeStandaloneMasonChallengeToken(
      "spoke-1",
      "11111111-1111-1111-1111-111111111111",
      "  studio   ALPHA "
    );
    const tokDifferentUser = await computeStandaloneMasonChallengeToken(
      "spoke-1",
      "22222222-2222-2222-2222-222222222222",
      "Studio Alpha"
    );
    const tokDifferentSpoke = await computeStandaloneMasonChallengeToken(
      "spoke-2",
      "11111111-1111-1111-1111-111111111111",
      "Studio Alpha"
    );

    expect(tokA1).toMatch(/^snc_vfy_[0-9a-f]{24}$/);
    expect(tokA1).toBe(tokA2);
    expect(tokA1).not.toBe(tokDifferentUser);
    expect(tokA1).not.toBe(tokDifferentSpoke);
    expect(buildManifestVerificationSnippet(tokA1)).toBe(
      `"sanctuary_verification": "${tokA1}"`
    );
  });

  it("maps all 5 Zero-PII proof verification states to semantic status badges", () => {
    const t = (_k: string, f?: string) => f || _k;
    expect(getMasonProofStatusMeta("verified", t).textColorClass).toContain("--success");
    expect(getMasonProofStatusMeta("dna_bound", t).textColorClass).toContain("--accent");
    expect(getMasonProofStatusMeta("unreachable", t).textColorClass).toContain("--warning");
    expect(getMasonProofStatusMeta("not_found", t).textColorClass).toContain("--danger");
    expect(getMasonProofStatusMeta("unchecked", t).textColorClass).toContain("--subtext");
  });

  it("enforces Zero-PII schema invariants, claim_unlinked proof guards, and Architect exclusion in SQL & gateway", async () => {
    const fsMod = "node:fs";
    const pathMod = "node:path";
    const fs: any = await import(/* @vite-ignore */ fsMod);
    const path: any = await import(/* @vite-ignore */ pathMod);
    const cwd = (globalThis as any).process.cwd();
    const osRoot = fs.existsSync(path.resolve(cwd, "src/lexicons/en-default.json"))
      ? cwd
      : path.resolve(cwd, "sanctuary-os");
    const repoRoot = path.resolve(osRoot, "..");

    const migrationSql = fs.readFileSync(
      path.join(repoRoot, "migrations/spoke/0009_verified_mason_applications.sql"),
      "utf8"
    );
    const masterSchemaSql = fs.readFileSync(path.join(repoRoot, "schema.sql"), "utf8");
    const gatewayActions = fs.readFileSync(
      path.join(osRoot, "supabase/functions/game-gateway/masonVerificationActions.ts"),
      "utf8"
    );

    for (const sql of [migrationSql, masterSchemaSql]) {
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.mason_applications");
      expect(sql).toContain("application_mode <> 'claim_unlinked' OR proof_method <> 'sandbox_dna'");
      expect(sql).toContain("idx_mason_applications_one_pending_per_profile");
      expect(sql).toContain("is_spoke_oversight_or_wayfinder()");
      expect(sql).toContain("0010_verified_mason_applications");
    }

    // Extract mason_applications table block and confirm zero PII columns exist
    const tableBlockMatch = migrationSql.match(
      /CREATE TABLE IF NOT EXISTS public\.mason_applications\s*\(([\s\S]*?)\);/
    );
    expect(tableBlockMatch).not.toBeNull();
    const colsText = tableBlockMatch![1].toLowerCase();
    expect(colsText).not.toContain("email");
    expect(colsText).not.toContain("legal_name");
    expect(colsText).not.toContain("real_name");
    expect(colsText).not.toContain("ip_address");
    expect(colsText).not.toContain("phone");

    // Confirm SSRF private-host guard & non-downgrade staff role promotion in Edge handler
    expect(gatewayActions).toContain("isBlockedPrivateOrReservedHost");
    expect(gatewayActions).toContain("Self-approval is prohibited");
    expect(gatewayActions).toContain("currentApplicantRole === 'citizen'");
  });

  it("partitions Spoke Identity Matrix tiers cleanly with zero staff/Mason bleed into Citizens and enforces Wayfinder-only Oversight/Wayfinder tabs", () => {
    expect(normalizeSpokeIdentityTab("verified_masons", false)).toBe("masons");
    expect(normalizeSpokeIdentityTab("linker", false)).toBe("masons");
    expect(normalizeSpokeIdentityTab("architect", false)).toBe("architects");
    // Oversight viewers cannot open Wayfinder-only Oversight/Wayfinders identity tabs
    expect(normalizeSpokeIdentityTab("oversight", false)).toBe("overview");
    expect(normalizeSpokeIdentityTab("wayfinders", false)).toBe("overview");
    expect(normalizeSpokeIdentityTab("oversight", true)).toBe("oversight");
    expect(normalizeSpokeIdentityTab("wayfinders", true)).toBe("wayfinders");

    const buckets = partitionSpokeIdentities({
      rawProfiles: [
        { id: "c1", username: "pure_citizen", role: "citizen", is_banned: false },
        { id: "c_ban", username: "banned_citizen", role: "citizen", is_banned: true },
        { id: "m_prof", username: "verified_creator", role: "mason", is_banned: false },
        { id: "m_ban_prof", username: "banned_creator", role: "mason", is_comm_banned: true },
        { id: "arch1", username: "arch_user", role: "architect", is_banned: false },
        { id: "ov1", username: "ov_user", role: "oversight", is_banned: false },
        { id: "wf1", username: "wf_user", role: "wayfinder", is_banned: false },
      ],
      masons: [
        { id: "m1", name: "Creator One", profile_id: "m_prof", is_verified: true },
        { id: "m2", name: "Unlinked Catalog Author", profile_id: null, is_verified: false },
        { id: "m3", name: "Banned Creator", profile_id: "m_ban_prof", is_verified: true },
        { id: "m4", name: "Seeded Unclaimed Catalog Author", profile_id: null, is_verified: true },
      ],
      masonApps: [
        {
          id: "ma1",
          applicant_profile_id: "c1",
          applicant_username: "pure_citizen",
          application_mode: "new_creator",
          target_mason_id: null,
          requested_mason_name: "NewCreator",
          proof_method: "manifest_or_repo",
          challenge_token: "snc_vfy_1234567890abcdef12345678",
          proof_url: "https://example.org/manifest.json",
          portfolio_url: null,
          artifact_name: null,
          artifact_dna_hash: null,
          creator_summary: null,
          passkey_verified: true,
          age_covenant_attested: true,
          tier_policy_attested: true,
          proof_check_status: "verified",
          proof_check_detail: null,
          proof_checked_at: null,
          status: "pending",
          reviewed_by: null,
          reviewed_at: null,
          review_notes: null,
          approved_mason_id: null,
          created_at: "2026-12-15T00:00:00Z",
          updated_at: "2026-12-15T00:00:00Z",
        },
      ],
      staffApps: [
        {
          id: "sa_arch",
          applicant_profile_id: "m_prof",
          applicant_username: "verified_creator",
          target_role: "architect",
          preferred_scopes: ["catalog", "support"],
          availability: "Part-Time",
          experience_summary: "Experienced conflict matrix curator.",
          portfolio_url: null,
          standing_snapshot: { is_verified_mason: true },
          passkey_verified: true,
          age_covenant_attested: true,
          confidentiality_attested: true,
          status: "pending",
          approved_scopes: null,
          reviewed_by: null,
          reviewed_at: null,
          review_notes: null,
          created_at: "2026-12-15T00:00:00Z",
          updated_at: "2026-12-15T00:00:00Z",
        },
        {
          id: "sa_ov",
          applicant_profile_id: "arch1",
          applicant_username: "arch_user",
          target_role: "oversight",
          preferred_scopes: ["compliance", "malware"],
          availability: "Core Team",
          experience_summary: "Active Architect ready for compliance oversight.",
          portfolio_url: null,
          standing_snapshot: { current_spoke_role: "architect" },
          passkey_verified: true,
          age_covenant_attested: true,
          confidentiality_attested: true,
          status: "pending",
          approved_scopes: null,
          reviewed_by: null,
          reviewed_at: null,
          review_notes: null,
          created_at: "2026-12-15T00:00:00Z",
          updated_at: "2026-12-15T00:00:00Z",
        },
      ],
    });

    expect(buckets.pureActiveCitizens.map((p) => p.id)).toEqual(["c1"]);
    expect(buckets.bannedProfiles.map((p) => p.id)).toEqual(["c_ban"]);
    expect(buckets.activeVerifiedMasons.map((m) => m.id)).toEqual(["m1"]);
    expect(buckets.activeUnlinkedMasons.map((m) => m.id)).toEqual(["m2", "m4"]);
    expect(buckets.bannedMasons.map((m) => m.id)).toEqual(["m3"]);
    expect(buckets.currentArchitects.map((p) => p.id)).toEqual(["arch1"]);
    expect(buckets.currentOversight.map((p) => p.id)).toEqual(["ov1"]);
    expect(buckets.currentWayfinders.map((p) => p.id)).toEqual(["wf1"]);
    expect(buckets.pendingMasonApps).toHaveLength(1);
    expect(buckets.pendingArchitectApps).toHaveLength(1);
    expect(buckets.pendingOversightApps).toHaveLength(1);
  });

  it("enforces Zero-PII Spoke Staff Application schema, Wayfinder recruiting flags, and Wayfinder-exclusive Oversight vetting", async () => {
    const fsMod = "node:fs";
    const pathMod = "node:path";
    const fs: any = await import(/* @vite-ignore */ fsMod);
    const path: any = await import(/* @vite-ignore */ pathMod);
    const cwd = (globalThis as any).process.cwd();
    const osRoot = fs.existsSync(path.resolve(cwd, "src/lexicons/en-default.json"))
      ? cwd
      : path.resolve(cwd, "sanctuary-os");
    const repoRoot = path.resolve(osRoot, "..");

    const staffMigSql = fs.readFileSync(
      path.join(repoRoot, "migrations/spoke/0010_spoke_staff_applications_and_recruiting.sql"),
      "utf8"
    );
    const staffGateway = fs.readFileSync(
      path.join(osRoot, "supabase/functions/game-gateway/spokeStaffApplicationActions.ts"),
      "utf8"
    );

    expect(staffMigSql).toContain("accepting_architect_applications");
    expect(staffMigSql).toContain("accepting_oversight_applications");
    expect(staffMigSql).toContain("CREATE TABLE IF NOT EXISTS public.spoke_staff_applications");
    expect(staffMigSql).toContain("0011_spoke_staff_applications_and_recruiting");

    const tableMatch = staffMigSql.match(
      /CREATE TABLE IF NOT EXISTS public\.spoke_staff_applications\s*\(([\s\S]*?)\);/
    );
    expect(tableMatch).not.toBeNull();
    const cols = tableMatch![1].toLowerCase();
    expect(cols).not.toContain("email");
    expect(cols).not.toContain("legal_name");
    expect(cols).not.toContain("real_name");
    expect(cols).not.toContain("phone");
    expect(cols).not.toContain("ip_address");

    expect(staffGateway).toContain("Only Wayfinders can review Oversight applications");
    expect(staffGateway).toContain("Only Wayfinders can open or close Spoke Staff recruiting");
  });
});
