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
  if (typeof (globalThis as any).window === "undefined") {
    (globalThis as any).window = globalThis;
  }
  if (typeof (globalThis as any).window.addEventListener !== "function") {
    (globalThis as any).window.addEventListener = () => {};
  }
});

import {
  getRuntimeUplinkBundle,
  parseUplinkBundle,
  setRuntimeUplinkBundle,
} from "../supabase";
import {
  buildSpokeRelinkToken,
  decryptStagingPayload,
  deriveSpokeRelinkCommitmentHash,
  deriveSpokeRelinkSecret,
  encryptStagingPayload,
  parseSpokeRelinkToken,
  type StagedCloudPayload,
} from "../utils/stagingCrypto";

function toBase64Url(input: string): string {
  return btoa(input).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

describe("Sovereign Uplink Bundles & Zero-PII Staging Cryptography", () => {
  it("parses valid SANCTUARY-UPLINK:// bundles case-insensitively and rejects insecure URLs", () => {
    const rawJson = JSON.stringify({
      supabase_url: "https://partner-spoke.example.com/",
      supabase_anon_key: "sb_publishable_partner_key_123",
      app_title: "Partner Hub",
      game_id: "synth-game-1",
    });
    const uri = `sanctuary-uplink://${toBase64Url(rawJson)}`;
    const parsed = parseUplinkBundle(uri);
    expect(parsed).toEqual({
      supabase_url: "https://partner-spoke.example.com",
      supabase_anon_key: "sb_publishable_partner_key_123",
      app_title: "Partner Hub",
      game_id: "synth-game-1",
    });

    expect(setRuntimeUplinkBundle(uri)).toBe(true);
    expect(getRuntimeUplinkBundle()).toBe(uri);
    expect(setRuntimeUplinkBundle(null)).toBe(true);
    expect(getRuntimeUplinkBundle()).toBe("");

    const insecure = `SANCTUARY-UPLINK://${toBase64Url(
      JSON.stringify({ supabase_url: "http://insecure.example.com", supabase_anon_key: "abc" })
    )}`;
    expect(parseUplinkBundle(insecure)).toBeNull();
    expect(parseUplinkBundle("SANCTUARY-UPLINK://not-valid-base64!!!")).toBeNull();
  });

  it("encrypts and decrypts compressed Zero-PII staging payloads with WebCrypto AES-256-GCM", async () => {
    const userId = "11111111-2222-3333-4444-555555555555";
    const otherUserId = "99999999-8888-7777-6666-555555555555";
    localStorage.setItem(
      `sanctuary_staging_secret_v2_${userId}`,
      "secret-material-alpha-0123456789abcdef"
    );
    localStorage.setItem(
      `sanctuary_staging_secret_v2_${otherUserId}`,
      "secret-material-beta-fedcba9876543210"
    );

    const largeItems = Array.from({ length: 24 }, (_, idx) => ({
      id: `mod_${idx}`,
      name: `module_${idx}.modbin`,
      hash: `hash_${idx}_0123456789abcdef`,
      url: `https://cdn.example.com/module_${idx}.modbin`,
      load_order_index: idx,
    }));
    const payload: StagedCloudPayload = {
      mode: "blueprint",
      blueprintName: "Rig Zero",
      targetDesktopBlueprint: "Rig Zero",
      autoEquip: true,
      items: largeItems,
      stagedAt: "2026-11-18T00:00:00Z",
      sourceDevice: "vitest-runner",
    };

    const sealed = await encryptStagingPayload(payload, userId, "citizen@example.org");
    expect(sealed.encrypted_payload.length).toBeGreaterThan(20);

    const opened = await decryptStagingPayload(
      sealed.encrypted_payload,
      sealed.iv,
      sealed.salt,
      userId,
      "citizen@example.org"
    );
    expect(opened?.blueprintName).toBe("Rig Zero");
    expect(opened?.items).toHaveLength(24);
    expect(opened?.items[0].name).toBe("module_0.modbin");

    // Wrong user cannot decrypt
    const wrongUserOpen = await decryptStagingPayload(
      sealed.encrypted_payload,
      sealed.iv,
      sealed.salt,
      otherUserId,
      "other@example.org"
    );
    expect(wrongUserOpen).toBeNull();
  });

  it("derives deterministic per-Spoke isolated Relink tokens (never reusing universal keys across Spokes) and parses SRK1 bundles strictly", async () => {
    const {
      normalizeSpokeRelinkScope,
      recordSpokeRelinkLedgerEntry,
      readSpokeRelinkLedger,
    } = await import("../utils/stagingCrypto");

    const userId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const spokeProfileA = "11111111-2222-8333-9444-555555555555";
    const spokeProfileB = "66666666-7777-8888-9999-000000000000";
    const explicitSecret = "0123456789abcdef0123456789abcdef";

    // Federated Zero-PII guard: NEVER fall back to raw Hub userId when spokeProfileId is unsynced
    await expect(
      buildSpokeRelinkToken(userId, {
        spokeScope: "https://spoke-alpha.supabase.co",
        explicitSecret,
      })
    ).rejects.toThrow(/isolated profile UUID has not been synced/i);

    // Legacy v1 secret derivation still works when pairwise spokeProfileId is supplied
    const legacySecret = await deriveSpokeRelinkSecret(userId, explicitSecret);
    const legacyCommitment = await deriveSpokeRelinkCommitmentHash(userId, {
      explicitSecret,
      spokeProfileId: spokeProfileA,
    });
    expect(legacySecret).toMatch(/^[0-9a-f]{64}$/);
    expect(legacyCommitment).toMatch(/^[0-9a-f]{64}$/);
    expect(legacySecret).not.toBe(legacyCommitment);

    // Per-Spoke isolated v2 keys MUST differ across Spokes and differ from legacy v1
    const spokeASecret = await deriveSpokeRelinkSecret(userId, {
      spokeScope: "https://Spoke-Alpha.supabase.co/rest/v1/",
      explicitSecret,
    });
    const spokeASecretNorm = await deriveSpokeRelinkSecret(userId, {
      spokeScope: "https://spoke-alpha.supabase.co",
      explicitSecret,
    });
    const spokeBSecret = await deriveSpokeRelinkSecret(userId, {
      spokeScope: "https://spoke-beta.supabase.co",
      explicitSecret,
    });
    expect(spokeASecret).toBe(spokeASecretNorm);
    expect(spokeASecret).not.toBe(spokeBSecret);
    expect(spokeASecret).not.toBe(legacySecret);

    const spokeACommitment = await deriveSpokeRelinkCommitmentHash(userId, {
      spokeScope: "https://spoke-alpha.supabase.co",
      explicitSecret,
      spokeProfileId: spokeProfileA,
    });
    const spokeBCommitment = await deriveSpokeRelinkCommitmentHash(userId, {
      spokeScope: "https://spoke-beta.supabase.co",
      explicitSecret,
      spokeProfileId: spokeProfileB,
    });
    expect(spokeACommitment).not.toBe(spokeBCommitment);
    expect(normalizeSpokeRelinkScope("https://Spoke-Alpha.supabase.co/path/")).toBe(
      "https://spoke-alpha.supabase.co"
    );

    const tokenA = await buildSpokeRelinkToken(userId, {
      spokeScope: "https://spoke-alpha.supabase.co",
      explicitSecret,
      spokeProfileId: spokeProfileA,
    });
    expect(tokenA).toBe(`SRK1.${spokeProfileA}.${spokeASecret}`);
    expect(tokenA).not.toContain(userId);
    expect(parseSpokeRelinkToken(tokenA)).toEqual({
      legacyUuid: spokeProfileA,
      claimSecret: spokeASecret,
    });
    expect(parseSpokeRelinkToken("SRK1.invalid-uuid.short")).toBeNull();

    // Local Zero-PII Spoke Relink Ledger preserves disconnected Spokes without storing secrets
    recordSpokeRelinkLedgerEntry(userId, {
      scope: "https://spoke-alpha.supabase.co/rest/v1",
      label: "Alpha Community Spoke",
      workspaceId: "alpha_spoke",
      spokeProfileId: spokeProfileA,
    });
    const ledger = readSpokeRelinkLedger(userId);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].scope).toBe("https://spoke-alpha.supabase.co");
    expect(ledger[0].host).toBe("spoke-alpha.supabase.co");
    expect(ledger[0].label).toBe("Alpha Community Spoke");
    expect(JSON.stringify(ledger)).not.toContain(spokeASecret);
    expect(JSON.stringify(ledger)).not.toContain(explicitSecret);
  });

  it("enforces Zero-Tattle Scout Queue privacy with per-hash blind HMAC deduplication and zero submitter_id columns", async () => {
    const {
      computeBlindScoutDedupTag,
      sanitizeScoutWriteRow,
      stripScoutIdentityFields,
    } = await import("../../supabase/functions/game-gateway/scoutPrivacy");
    const { SPOKE_SCHEMA_SQL } = await import("../utils/directivesSync");

    const hubSecret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const wrongGuessSecret = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    const userA = "3fe881eb-6cf6-457f-b836-349b7ea28af7";
    const userB = "f0f700de-9976-47dc-8c22-cc31cb7da3d9";
    const hash1 = "aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff66660000777788889999";
    const hash2 = "99998888777700006666ffff5555eeee4444dddd3333cccc2222bbbb1111aaaa";

    // Deterministic for same (spoke, dna_hash, user) -> blocks Sybil vote stuffing
    const tagA1First = await computeBlindScoutDedupTag("spoke-alpha", hash1, userA, hubSecret);
    const tagA1Repeat = await computeBlindScoutDedupTag("SPOKE-ALPHA", hash1.toUpperCase(), userA.toUpperCase(), hubSecret);
    expect(tagA1First).toMatch(/^[0-9a-f]{64}$/);
    expect(tagA1Repeat).toBe(tagA1First);

    // Unlinkable across different artifacts submitted by the same user -> zero cross-mod correlation
    const tagA2 = await computeBlindScoutDedupTag("spoke-alpha", hash2, userA, hubSecret);
    expect(tagA2).not.toBe(tagA1First);

    // Distinct across different users on the same hash -> preserves real multi-user consensus
    const tagB1 = await computeBlindScoutDedupTag("spoke-alpha", hash1, userB, hubSecret);
    expect(tagB1).not.toBe(tagA1First);

    // Unlinkable across different Spokes & non-reversible without Keepers Core secret
    const tagOtherSpoke = await computeBlindScoutDedupTag("spoke-beta", hash1, userA, hubSecret);
    const tagWithoutHubSecret = await computeBlindScoutDedupTag("spoke-alpha", hash1, userA, wrongGuessSecret);
    expect(tagOtherSpoke).not.toBe(tagA1First);
    expect(tagWithoutHubSecret).not.toBe(tagA1First);

    // Write & read sanitizers strip submitter_id and dedup_blind_tag cleanly
    const citizenRow: Record<string, any> = {
      id: "spoofed-id",
      dna_hash: hash1,
      submitter_id: userA,
      dedup_blind_tag: "spoofed-tag",
      status: "approved",
      suggested_name: "Core Utility",
    };
    sanitizeScoutWriteRow(citizenRow, false);
    expect(citizenRow.submitter_id).toBeUndefined();
    expect(citizenRow.id).toBeUndefined();
    expect(citizenRow.dedup_blind_tag).toBeUndefined();
    expect(citizenRow.status).toBe("pending");

    const strippedRead = stripScoutIdentityFields([
      { id: "row-1", dna_hash: hash1, submitter_id: userA, dedup_blind_tag: tagA1First, suggested_name: "Core Utility" },
    ]);
    expect(strippedRead).toEqual([
      { id: "row-1", dna_hash: hash1, suggested_name: "Core Utility" },
    ]);

    // Turnkey Spoke schema drops submitter_id from public.scout_suggestions
    const createTableMatch = SPOKE_SCHEMA_SQL.match(
      /CREATE TABLE IF NOT EXISTS public\.scout_suggestions\s*\(([\s\S]*?)\);/i
    );
    expect(createTableMatch).not.toBeNull();
    expect(createTableMatch![1]).not.toMatch(/\bSubmitter_id\b/i);
    expect(createTableMatch![1]).toMatch(/\bdedup_blind_tag\b/i);
    expect(SPOKE_SCHEMA_SQL).toMatch(/ALTER TABLE IF EXISTS public\.scout_suggestions\s+DROP COLUMN IF EXISTS submitter_id/i);
  });

  it("fails closed on unmigrated Spokes missing dedup_blind_tag instead of silently dropping vote-stuffing protection", async () => {
    const { bindBlindScoutDedupToWriteRow, SCOUT_DEDUP_UNMIGRATED_CODE } = await import(
      "../../supabase/functions/game-gateway/scoutPrivacy"
    );
    const { sanitizeGatewayErrorMessage } = await import(
      "../../supabase/functions/game-gateway/corsAndSanitization"
    );
    const hubSecret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const hash = "aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff66660000777788889999";
    const user = "3fe881eb-6cf6-457f-b836-349b7ea28af7";

    const makeDb = (result: { data: any; error: any }) => {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        limit: () => chain,
        maybeSingle: async () => result,
      };
      return { from: () => chain };
    };

    const unmigratedRow: Record<string, any> = { dna_hash: hash };
    let thrown: any = null;
    try {
      await bindBlindScoutDedupToWriteRow({
        gameDb: makeDb({ data: null, error: { message: "column scout_suggestions.dedup_blind_tag does not exist" } }),
        spokeId: "spoke-legacy",
        row: unmigratedRow,
        userId: user,
        explicitSecret: hubSecret,
      });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).not.toBeNull();
    expect(String(thrown?.message)).toContain(SCOUT_DEDUP_UNMIGRATED_CODE);
    expect(unmigratedRow.dedup_blind_tag).toBeUndefined();
    // Gateway sanitizer must forward the refusal verbatim so clients can localize it
    expect(sanitizeGatewayErrorMessage(thrown)).toContain(SCOUT_DEDUP_UNMIGRATED_CODE);

    const migratedRow: Record<string, any> = { dna_hash: hash };
    const ok = await bindBlindScoutDedupToWriteRow({
      gameDb: makeDb({ data: null, error: null }),
      spokeId: "spoke-current",
      row: migratedRow,
      userId: user,
      explicitSecret: hubSecret,
    });
    expect(ok.blindTag).toMatch(/^[0-9a-f]{64}$/);
    expect(migratedRow.dedup_blind_tag).toBe(ok.blindTag);
  });

  it("preserves Spoke Relink tokens and E2EE staging decryption across client secret rotations", async () => {
    const {
      buildSpokeRelinkTokenCandidates,
      clearLocalStagingSecrets,
      collectAllCitizenStagingTokens,
      getPreviousStagingVaultSecrets,
      recordSpokeRelinkLedgerEntry,
      rotateStagingVaultSecret,
    } = await import("../utils/stagingCrypto");

    const userId = "12121212-3434-4567-8901-abcdefabcdef";
    const severedSpokePid = "77777777-8888-8999-aaaa-bbbbbbbbbbbb";
    const scopeSevered = "https://severed-spoke.supabase.co";
    const secretV1 = "secret_v1_0123456789abcdef0123456789abcdef";
    const secretV2 = "secret_v2_fedcba9876543210fedcba9876543210";

    clearLocalStagingSecrets(userId);
    localStorage.setItem(`sanctuary_staging_secret_v2_${userId}`, secretV1);

    // 1. Encrypt an E2EE staging payload and register a Spoke commitment under Secret V1
    const v1Commitment = await deriveSpokeRelinkCommitmentHash(userId, {
      spokeScope: scopeSevered,
      spokeProfileId: severedSpokePid,
    });
    const v1ExpectedToken = await buildSpokeRelinkToken(userId, {
      spokeScope: scopeSevered,
      spokeProfileId: severedSpokePid,
    });
    recordSpokeRelinkLedgerEntry(userId, {
      scope: scopeSevered,
      label: "Severed Partner Spoke",
      workspaceId: "severed_spoke",
      spokeProfileId: severedSpokePid,
      commitmentFingerprint: v1Commitment.slice(0, 16),
    });

    const stagedUnderV1 = await encryptStagingPayload(
      {
        mode: "blueprint",
        blueprintName: "Pre-Rotation Blueprint",
        autoEquip: false,
        items: [],
        stagedAt: "2026-12-25T00:00:00Z",
        sourceDevice: "vitest-runner",
      },
      userId,
      "citizen@example.org"
    );

    // 2. Rotate client vault secret to Secret V2 (simulating key rotation AFTER Spoke cut the cord)
    const rotated = await rotateStagingVaultSecret(userId, secretV2);
    expect(rotated.activeSecret).toBe(secretV2);
    expect(getPreviousStagingVaultSecrets(userId)).toContain(secretV1);

    // 3. Severed Spoke still pinned to V1 commitment fingerprint automatically resolves V1 token as primary!
    const candidates = await buildSpokeRelinkTokenCandidates(userId, {
      spokeScope: scopeSevered,
    });
    expect(candidates.matchedFingerprintToken).toBe(v1ExpectedToken);
    expect(candidates.primaryToken).toBe(v1ExpectedToken);
    expect(candidates.allTokens).toHaveLength(2);
    expect(
      await buildSpokeRelinkToken(userId, { spokeScope: scopeSevered })
    ).toBe(v1ExpectedToken);

    // 4. In-flight E2EE staging payloads sealed under V1 still decrypt seamlessly after rotation
    const decryptedAfterRotation = await decryptStagingPayload(
      stagedUnderV1.encrypted_payload,
      stagedUnderV1.iv,
      stagedUnderV1.salt,
      userId,
      "citizen@example.org"
    );
    expect(decryptedAfterRotation?.blueprintName).toBe("Pre-Rotation Blueprint");

    // 5. Account shred collector includes blind tokens for both active and rotated secrets
    const shredTokens = await collectAllCitizenStagingTokens(userId, "citizen@example.org");
    expect(shredTokens.length).toBeGreaterThanOrEqual(10);
  });

  it("migrates pairwise Spoke UUIDs seamlessly when Hub master keys rotate via SPOKE_VAULT_PREVIOUS_KEYS", async () => {
    const prevDeno = (globalThis as any).Deno;
    const envMap = new Map<string, string>();
    (globalThis as any).Deno = {
      env: {
        get: (k: string) => envMap.get(k),
      },
    };
    try {
      const {
        derivePairwiseSpokeUserId,
        derivePreviousPairwiseSpokeUserIds,
        ensurePairwiseSpokeProfileMigrated,
      } = await import("../../supabase/functions/game-gateway/pairwiseSpokeIdentity");

      const gameId = "spoke-alpha-uuid";
      const hubUid = "3fe881eb-6cf6-457f-b836-349b7ea28af7";
      const keyOld = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
      const keyNew = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

      envMap.set("SPOKE_VAULT_MASTER_KEY", keyOld);
      const oldPairwiseUid = await derivePairwiseSpokeUserId(gameId, hubUid);

      // Rotate SPOKE_VAULT_MASTER_KEY -> keyNew while keeping keyOld in SPOKE_VAULT_PREVIOUS_KEYS
      envMap.set("SPOKE_VAULT_MASTER_KEY", keyNew);
      envMap.set("SPOKE_VAULT_PREVIOUS_KEYS", keyOld);
      const newPairwiseUid = await derivePairwiseSpokeUserId(gameId, hubUid);
      expect(newPairwiseUid).not.toBe(oldPairwiseUid);

      const priorCandidates = await derivePreviousPairwiseSpokeUserIds(
        gameId,
        hubUid,
        newPairwiseUid
      );
      expect(priorCandidates).toContain(oldPairwiseUid.toLowerCase());

      const migratedPairs: Array<{ from: string; to: string }> = [];
      const mockGameDb = {
        from: () => ({
          select: () => ({
            in: async (col: string, ids: string[]) => ({
              data:
                col === "id" && ids.includes(oldPairwiseUid.toLowerCase())
                  ? [{ id: oldPairwiseUid }]
                  : [],
              error: null,
            }),
          }),
        }),
        rpc: async (fn: string, args: any) => {
          if (fn === "gateway_migrate_spoke_profile_uuid") {
            migratedPairs.push({
              from: args.p_legacy_uuid,
              to: args.p_blinded_uuid,
            });
          }
          return { data: null, error: null };
        },
      };

      await ensurePairwiseSpokeProfileMigrated({
        gameDb: mockGameDb,
        spokeGameId: gameId,
        hubUserId: hubUid,
        spokeUserId: newPairwiseUid,
      });
      expect(migratedPairs).toEqual([{ from: oldPairwiseUid, to: newPairwiseUid }]);

      // Pinning SPOKE_IDENTITY_ROOT_KEY decouples pairwise UUIDs from SPOKE_VAULT_MASTER_KEY rotations completely
      envMap.set("SPOKE_IDENTITY_ROOT_KEY", keyOld);
      const pinnedUid = await derivePairwiseSpokeUserId(gameId, hubUid);
      expect(pinnedUid).toBe(oldPairwiseUid);
    } finally {
      (globalThis as any).Deno = prevDeno;
    }
  });

  it("enforces NFKC normalization and blocks zero-width, bidi-override, and mixed-script homograph handles", async () => {
    const { validateAndNormalizeSanctuaryHandle } = await import("../utils/handleSecurity");
    const { sanitizeAndValidateGatewayHandle } = await import(
      "../../supabase/functions/game-gateway/corsAndSanitization"
    );

    // Fullwidth NFKC lookalikes collapse deterministically to canonical ASCII
    const fullwidth = validateAndNormalizeSanctuaryHandle("Ａｄｍｉｎ_01");
    expect(fullwidth).toEqual({ valid: true, normalized: "Admin_01" });
    expect(sanitizeAndValidateGatewayHandle("Ａｄｍｉｎ_01")).toBe("Admin_01");

    // Pure single-script non-Latin handles remain allowed
    expect(validateAndNormalizeSanctuaryHandle("Мастер").valid).toBe(true);

    // Mixed Latin + Cyrillic homograph ("аdmin" with Cyrillic 'а' U+0430) is rejected
    const homograph = validateAndNormalizeSanctuaryHandle("\u0430dmin");
    expect(homograph.valid).toBe(false);
    expect(homograph.reason).toBe("mixed_script_homograph");
    expect(() => sanitizeAndValidateGatewayHandle("\u0430dmin")).toThrow(/mixed-script/i);

    // Zero-width space (U+200B) and Bidi RLO override (U+202E) are rejected
    expect(validateAndNormalizeSanctuaryHandle("Mason\u200BOne").reason).toBe(
      "invisible_or_bidi"
    );
    expect(validateAndNormalizeSanctuaryHandle("Mason\u202EOne").reason).toBe(
      "invisible_or_bidi"
    );
  });

  it("tracks Global Auth Hub degraded continuity cleanly without exposing blacklisted sessions", async () => {
    const {
      isHubAuthDegraded,
      isHubNetworkOrGatewayOutageError,
      readCachedHubSessionForDegradedContinuity,
      setHubAuthDegraded,
    } = await import("../supabase");

    expect(isHubNetworkOrGatewayOutageError(new Error("TypeError: Failed to fetch"))).toBe(true);
    expect(isHubNetworkOrGatewayOutageError({ status: 503, message: "Service Unavailable" })).toBe(true);
    expect(isHubNetworkOrGatewayOutageError({ status: 401, message: "Invalid JWT" })).toBe(false);

    setHubAuthDegraded(true);
    expect(isHubAuthDegraded()).toBe(true);

    localStorage.setItem(
      "sanctuary-os-auth-token",
      JSON.stringify({
        user: { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
        access_token: "cached-jwt",
      })
    );
    localStorage.removeItem("sanctuary_blacklisted");
    const restored = readCachedHubSessionForDegradedContinuity();
    expect(restored?.user?.id).toBe("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    expect(restored?.__degraded_offline_continuity).toBe(true);

    // Blacklisted local marker refuses degraded session continuity
    localStorage.setItem("sanctuary_blacklisted", "true");
    expect(readCachedHubSessionForDegradedContinuity()).toBeNull();
    localStorage.removeItem("sanctuary_blacklisted");
    setHubAuthDegraded(false);
  });

  it("seals and unseals AES-256-GCM .sanctuary.vault.json recovery capsules (zero plaintext on disk) and rejects wrong passphrases or AAD tampering", async () => {
    const {
      sealOfflineRecoveryVault,
      unsealOfflineRecoveryVault,
      copySensitiveSecretWithAutoScrub,
    } = await import("../utils/offlineRecoveryVault");

    const rawRelinkToken =
      "SRK1.77777777-8888-8999-aaaa-bbbbbbbbbbbb.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const fallbackToken =
      "SRK1.77777777-8888-8999-aaaa-bbbbbbbbbbbb.fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    const envelope = await sealOfflineRecoveryVault(
      {
        kind: "spoke_relink_backup",
        generatedAt: "2026-12-25T17:00:00Z",
        hubSystemId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        spokes: [
          {
            scope: "https://severed-spoke.supabase.co",
            host: "severed-spoke.supabase.co",
            label: "Severed Partner Spoke",
            isArchived: true,
            primaryToken: rawRelinkToken,
            fallbackTokens: [fallbackToken],
          },
        ],
      },
      "correct-horse-battery-staple",
      100_000
    );

    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain("SRK1.");
    expect(serialized).not.toContain(rawRelinkToken);
    expect(serialized).not.toContain("severed-spoke.supabase.co");

    const opened = await unsealOfflineRecoveryVault(
      serialized,
      "correct-horse-battery-staple",
      "spoke_relink_backup"
    );
    expect(opened.kind).toBe("spoke_relink_backup");
    if (opened.kind === "spoke_relink_backup") {
      expect(opened.spokes).toHaveLength(1);
      expect(opened.spokes[0].primaryToken).toBe(rawRelinkToken);
      expect(opened.spokes[0].fallbackTokens).toEqual([fallbackToken]);
    }

    // Wrong passphrase & tampered AAD kind both reject cleanly
    await expect(
      unsealOfflineRecoveryVault(serialized, "wrong-passphrase-123", "spoke_relink_backup")
    ).rejects.toThrow(/Incorrect vault passphrase/i);

    await expect(
      unsealOfflineRecoveryVault(
        { ...envelope, kind: "emergency_recovery_kit" },
        "correct-horse-battery-staple"
      )
    ).rejects.toThrow(/Incorrect vault passphrase|tampered/i);

    // Conditional clipboard auto-scrub wipes secret only if clipboard wasn't overwritten by user
    let clipBuffer = "";
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      value: {
        ...(origNav || {}),
        clipboard: {
          writeText: async (v: string) => {
            clipBuffer = v;
          },
          readText: async () => clipBuffer,
        },
      },
      configurable: true,
    });
    try {
      await copySensitiveSecretWithAutoScrub("SOVK-SUPER-SECRET-256", 20);
      expect(clipBuffer).toBe("SOVK-SUPER-SECRET-256");
      await new Promise((r) => setTimeout(r, 45));
      expect(clipBuffer).toBe("");
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        value: origNav,
        configurable: true,
      });
    }
  });
});
