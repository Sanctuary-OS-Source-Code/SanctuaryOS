import { describe, expect, it } from "vitest";
import spokeSchemaRaw from "../../../schema.sql?raw";
import hubSchemaRaw from "../../../schema_os.sql?raw";
import spokeMig19Raw from "../../../migrations/spoke/0019_concurrency_and_privilege_hardening.sql?raw";
import hubMig14Raw from "../../../migrations/hub/0014_concurrency_and_auth_role_hardening.sql?raw";

interface ParsedSqlFunction {
  name: string;
  args: string;
  header: string;
  body: string;
}

function stripSqlComments(sql: string): string {
  return String(sql || "")
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

function parseSqlFunctions(sql: string): ParsedSqlFunction[] {
  const clean = stripSqlComments(sql);
  const fnRegex =
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+([a-zA-Z0-9_.]+)\s*\(([\s\S]*?)\)\s*RETURNS\s+([\s\S]*?)\$([a-zA-Z0-9_]*)\$([\s\S]*?)\$\4\$/gi;
  const out: ParsedSqlFunction[] = [];
  let match: RegExpExecArray | null;
  while ((match = fnRegex.exec(clean)) !== null) {
    out.push({
      name: match[1],
      args: match[2].trim(),
      header: match[3].trim(),
      body: match[5],
    });
  }
  return out;
}

function findFunction(functions: ParsedSqlFunction[], fullName: string): ParsedSqlFunction {
  const matches = functions.filter((f) => f.name.toLowerCase() === fullName.toLowerCase());
  expect(matches.length, `Expected function ${fullName} to exist`).toBeGreaterThan(0);
  return matches[matches.length - 1];
}

describe("PostgreSQL & Supabase Security and Concurrency Invariants", () => {
  const spokeClean = stripSqlComments(spokeSchemaRaw);
  const hubClean = stripSqlComments(hubSchemaRaw);
  const spokeMig19Clean = stripSqlComments(spokeMig19Raw);
  const hubMig14Clean = stripSqlComments(hubMig14Raw);

  const spokeFunctions = parseSqlFunctions(spokeSchemaRaw);
  const hubFunctions = parseSqlFunctions(hubSchemaRaw);
  const spokeMig19Functions = parseSqlFunctions(spokeMig19Raw);
  const hubMig14Functions = parseSqlFunctions(hubMig14Raw);

  it("1. every SECURITY DEFINER function explicitly sets SET search_path and revokes PUBLIC execution", () => {
    expect(spokeFunctions.length).toBeGreaterThan(60);
    expect(hubFunctions.length).toBeGreaterThan(30);

    for (const [label, sqlClean, fns] of [
      ["schema.sql", spokeClean, spokeFunctions],
      ["schema_os.sql", hubClean, hubFunctions],
      ["migrations/spoke/0019", spokeMig19Clean, spokeMig19Functions],
      ["migrations/hub/0014", hubMig14Clean, hubMig14Functions],
    ] as const) {
      for (const fn of fns) {
        if (/SECURITY\s+DEFINER/i.test(fn.header)) {
          expect(
            /SET\s+search_path\s*=/i.test(fn.header),
            `${label}: SECURITY DEFINER function ${fn.name} must explicitly set search_path`
          ).toBe(true);
        }
        const escaped = fn.name.replace(/\./g, "\\.");
        const revokeRe = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${escaped}\\s*\\(`, "i");
        expect(
          revokeRe.test(sqlClean),
          `${label}: function ${fn.name} must explicitly REVOKE ALL ... FROM PUBLIC`
        ).toBe(true);
      }
    }
  });

  it("2. zero deprecated auth.role() usage anywhere in schema.sql, schema_os.sql, or migrations 0019 / 0014", () => {
    expect(spokeClean).not.toMatch(/\bauth\.role\s*\(\s*\)/i);
    expect(hubClean).not.toMatch(/\bauth\.role\s*\(\s*\)/i);
    expect(spokeMig19Clean).not.toMatch(/\bauth\.role\s*\(\s*\)/i);
    expect(hubMig14Clean).not.toMatch(/\bauth\.role\s*\(\s*\)/i);
  });

  it("3. zero ALTER TABLE DDL inside STABLE or IMMUTABLE functions (and inspect_spoke_database_health is pure read-only)", () => {
    for (const [label, fns] of [
      ["schema.sql", spokeFunctions],
      ["schema_os.sql", hubFunctions],
      ["migrations/spoke/0019", spokeMig19Functions],
      ["migrations/hub/0014", hubMig14Functions],
    ] as const) {
      for (const fn of fns) {
        if (/\b(STABLE|IMMUTABLE)\b/i.test(fn.header)) {
          expect(
            /\bALTER\s+TABLE\b/i.test(fn.body),
            `${label}: non-volatile function ${fn.name} must not execute ALTER TABLE DDL`
          ).toBe(false);
        }
      }
    }

    for (const fns of [spokeFunctions, spokeMig19Functions]) {
      const readiness = findFunction(fns, "public.validate_spoke_application_readiness");
      const inspect = findFunction(fns, "public.inspect_spoke_database_health");
      expect(readiness.body).not.toMatch(/\bALTER\s+TABLE\b/i);
      expect(inspect.body).not.toMatch(/\bALTER\s+TABLE\b/i);
      expect(readiness.body).toContain("content_flags.requested_tier");
      expect(inspect.body).toContain("content_flags.requested_tier");
    }
  });

  it("4. Founding Wayfinder bootstrap uses advisory lock, internal_rpc guard, duplicate-username resilience, and INSERT role clamp", () => {
    for (const fns of [spokeFunctions, spokeMig19Functions]) {
      const handleSpoke = findFunction(fns, "sanctuary_internal.handle_new_spoke_user");
      expect(handleSpoke.body).toContain("pg_advisory_xact_lock(hashtext('sanctuary_founding_wayfinder'))");
      expect(handleSpoke.body).toContain("set_config('sanctuary.internal_rpc', 'true', true)");
      expect(handleSpoke.body).toContain("set_config('sanctuary.internal_rpc', 'false', true)");
      expect(handleSpoke.body).toMatch(/WHEN\s+unique_violation\s+THEN/i);

      const protectSpoke = findFunction(fns, "sanctuary_internal.protect_spoke_profile_fields");
      expect(protectSpoke.body).toMatch(/IF\s+TG_OP\s*=\s*'INSERT'\s+THEN\s+NEW\.role\s*:=\s*'citizen';/i);
    }

    for (const fns of [hubFunctions, hubMig14Functions]) {
      const handleHub = findFunction(fns, "sanctuary_internal.handle_new_user");
      expect(handleHub.body).toMatch(/WHEN\s+unique_violation\s+THEN/i);
    }
  });

  it("5. WebAuthn completion RPCs atomically burn single-use challenges with IF NOT FOUND guard before touching credentials", () => {
    for (const [label, fns] of [
      ["schema.sql", spokeFunctions],
      ["schema_os.sql", hubFunctions],
      ["migrations/spoke/0019", spokeMig19Functions],
      ["migrations/hub/0014", hubMig14Functions],
    ] as const) {
      for (const rpcName of [
        "public.internal_complete_webauthn_authentication",
        "public.internal_complete_webauthn_registration",
      ]) {
        const fn = findFunction(fns, rpcName);
        const deleteIdx = fn.body.search(/DELETE\s+FROM\s+auth\.webauthn_challenges/i);
        const notFoundIdx = fn.body.search(/IF\s+NOT\s+FOUND\s+THEN\s+RAISE\s+EXCEPTION/i);
        const credIdx = fn.body.search(/\bauth\.webauthn_credentials\b/i);

        expect(deleteIdx, `${label}: ${rpcName} must delete challenge`).toBeGreaterThan(-1);
        expect(notFoundIdx, `${label}: ${rpcName} must raise IF NOT FOUND`).toBeGreaterThan(deleteIdx);
        expect(credIdx, `${label}: ${rpcName} must burn challenge BEFORE touching credentials`).toBeGreaterThan(
          notFoundIdx
        );
        expect(fn.body).toMatch(/expires_at\s+IS\s+NULL\s+OR\s+expires_at\s*>\s*NOW\(\)/i);
      }
    }
  });

  it("6. relink_orphaned_severed_mason_profile verifies detached Ed25519 signature over SANCTUARY-KEY-ATTEST-V1: and requires approved application", () => {
    for (const [sqlClean, fns] of [
      [spokeClean, spokeFunctions],
      [spokeMig19Clean, spokeMig19Functions],
    ] as const) {
      expect(sqlClean).toContain(
        "DROP FUNCTION IF EXISTS public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT)"
      );
      const relink = findFunction(fns, "public.relink_orphaned_severed_mason_profile");
      expect(relink.args).toContain("p_attestation_sig_b64");
      expect(relink.body).toContain("pgsodium.crypto_sign_verify_detached");
      expect(relink.body).toContain("SANCTUARY-KEY-ATTEST-V1:");
      expect(relink.body).toMatch(/ma\.status\s*=\s*'approved'/i);
      expect(relink.body).not.toMatch(/OR\s*\(\s*ma\.proof_method\s*=\s*'manifest_or_repo'/i);
    }
  });

  it("7. bulk_ingest_vault_mods enforces owns_verified_mason, batch <= 500, compliance_tier := 0, and slug/hash ownership guards", () => {
    for (const fns of [spokeFunctions, spokeMig19Functions]) {
      const bulk = findFunction(fns, "public.bulk_ingest_vault_mods");
      expect(bulk.body).toContain("jsonb_array_length(p_items) > 500");
      expect(bulk.body).toContain("sanctuary_internal.owns_verified_mason(v_mason_id)");
      expect(bulk.body).not.toContain("(v_item->>'compliance_tier')::smallint");
      expect(bulk.body).toMatch(
        /WHERE\s+COALESCE\(public\.mods\.compliance_tier,\s*0\)\s*=\s*0\s+AND\s+\(public\.mods\.mason_id\s+IS\s+NULL\s+OR\s+public\.mods\.mason_id\s*=\s*EXCLUDED\.mason_id\)/i
      );
      expect(bulk.body).toMatch(/WHERE\s+public\.mod_versions\.mod_id\s*=\s*EXCLUDED\.mod_id/i);
    }
  });

  it("8. every public table has RLS enabled, column privilege guards & tightened policies are active, and migration versions match Spoke v19 / Hub v14", () => {
    for (const [label, sqlClean] of [
      ["schema.sql", spokeClean],
      ["schema_os.sql", hubClean],
    ] as const) {
      const publicTables = Array.from(
        new Set(
          Array.from(sqlClean.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.([a-zA-Z0-9_]+)/gi)).map((m) =>
            m[1].toLowerCase()
          )
        )
      );
      expect(publicTables.length).toBeGreaterThan(25);
      for (const tbl of publicTables) {
        const directRls = new RegExp(
          `ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?public\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`,
          "i"
        ).test(sqlClean);
        const loopRls =
          sqlClean.toLowerCase().includes(`'${tbl}'`) &&
          /FOREACH[\s\S]*?ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(sqlClean);
        expect(directRls || loopRls, `${label}: public.${tbl} must have RLS enabled`).toBe(true);
      }
    }

    for (const sqlClean of [spokeClean, spokeMig19Clean]) {
      expect(sqlClean).toMatch(
        /CREATE\s+TRIGGER\s+trg_guard_citizen_ticket_columns\s+BEFORE\s+INSERT\s+OR\s+UPDATE\s+ON\s+public\.sanctuary_tickets/i
      );
      expect(sqlClean).toContain("trg_guard_spoke_mods_privileged_columns");
      expect(sqlClean).toContain("trg_guard_spoke_collections_privileged_columns");
      expect(sqlClean).toContain("trg_guard_spoke_nexus_assets_privileged_columns");
      expect(sqlClean).toContain("trg_guard_spoke_blueprints_privileged_columns");
      expect(sqlClean).toContain("trg_guard_mason_application_review_columns");
      expect(sqlClean).toContain("trg_guard_spoke_staff_application_review_columns");
      expect(sqlClean).toContain("(19, '0019_concurrency_and_privilege_hardening')");
      expect(sqlClean).toContain("pg_try_advisory_xact_lock(hashtext('sanctuary_spoke_watchdog_sweep'))");
      expect(sqlClean).toContain("pg_advisory_xact_lock(hashtext('sanctuary_flag_dna:' || v_hash))");
      expect(sqlClean).not.toMatch(
        /CREATE\s+POLICY\s+"spoke_staging_queue_update"[^;]*owner_tag\s+IS\s+NULL\s+OR/i
      );
      expect(sqlClean).not.toMatch(
        /CREATE\s+POLICY\s+"spoke_monthly_donation_ledgers_select"\s+ON\s+public\.monthly_donation_ledgers\s+FOR\s+SELECT\s+TO\s+public\s+USING\s*\(\s*true\s*\)/i
      );
    }

    for (const sqlClean of [hubClean, hubMig14Clean]) {
      expect(sqlClean).toContain("(14, '0014_concurrency_and_auth_role_hardening')");
      expect(sqlClean).toContain("'0019_concurrency_and_privilege_hardening'");
      expect(sqlClean).not.toMatch(
        /CREATE\s+POLICY\s+"hub_staging_queue_update"[^;]*owner_tag\s+IS\s+NULL\s+OR/i
      );
    }

    for (const fns of [spokeFunctions, hubFunctions, spokeMig19Functions, hubMig14Functions]) {
      const pushFn = findFunction(fns, "public.upsert_pwa_push_subscription");
      expect(pushFn.body).toContain("COALESCE(EXCLUDED.user_hash, public.pwa_push_subscriptions.user_hash)");
      expect(pushFn.body).toMatch(/IF\s+NOT\s+FOUND\s+THEN\s+RAISE\s+EXCEPTION/i);

      const secretFn = findFunction(fns, "sanctuary_internal.write_runtime_secret");
      expect(secretFn.body).toContain("pg_advisory_xact_lock(hashtext('sanctuary_vault:' || v_secret_name))");

      const credFn = findFunction(fns, "public.sanctuary_update_own_credentials");
      expect(credFn.body).toContain("pg_advisory_xact_lock(hashtext('sanctuary_blind_email:' || v_clean_email))");

      const donateFn = findFunction(fns, "public.register_partner_donation_event");
      expect(donateFn.body).toMatch(/ON\s+CONFLICT\s*\(\s*tx_hash\s*\)\s+DO\s+NOTHING/i);
      expect(donateFn.body).toContain("set_config('sanctuary.internal_rpc', 'false', true)");

      const ledgerFn = findFunction(fns, "public.record_monthly_donation_ledger");
      expect(ledgerFn.body).toContain("sha256(");
      expect(ledgerFn.body).toMatch(/ON\s+CONFLICT\s*\(\s*tx_hash\s*\)\s+DO\s+NOTHING/i);
    }
  });
});
