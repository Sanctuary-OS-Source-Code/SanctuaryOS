import { beforeEach, describe, expect, it } from "vitest";
import {
  assertServerPasskeyClearance,
  clearGatewayRateBuckets,
  clearLocalJwksCache,
  evaluateGatewayRateLimit,
  fetchAllPaginatedRows,
  verifySupabaseJwtLocally,
} from "../../supabase/functions/game-gateway/rateLimitAndAuth.ts";
import { handleDeviceLoginHandshakeActions } from "../../supabase/functions/game-gateway/deviceLoginHandshakeActions.ts";

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function jsonToB64Url(obj: unknown): string {
  return bytesToB64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

async function signEs256Jwt(
  privateKey: CryptoKey,
  header: Record<string, any>,
  claims: Record<string, any>
): Promise<string> {
  const signingInput = `${jsonToB64Url(header)}.${jsonToB64Url(claims)}`;
  const raw = new TextEncoder().encode(signingInput);
  const inputBuf = new Uint8Array(new ArrayBuffer(raw.byteLength));
  inputBuf.set(raw);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    inputBuf
  );
  return `${signingInput}.${bytesToB64Url(new Uint8Array(sig))}`;
}

describe("Edge Rate Limiting, Local JWKS JWT Verification & Fan-Out Pagination", () => {
  beforeEach(() => {
    clearGatewayRateBuckets();
    clearLocalJwksCache();
  });

  it("enforces separate read (300/min), mutation (90/min), and ceremony (30/min) rate limits", () => {
    const baseNow = 1_750_000_000_000;
    for (let i = 0; i < 30; i++) {
      const dec = evaluateGatewayRateLimit({
        ip: "203.0.113.10",
        action: "consume_staging_handshake",
        nowMs: baseNow,
      });
      expect(dec.allowed).toBe(true);
    }

    const blocked = evaluateGatewayRateLimit({
      ip: "203.0.113.10",
      action: "consume_staging_handshake",
      nowMs: baseNow + 5_000,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(55);

    // Same IP reading public spokes has an independent 300/min read quota
    const readDec = evaluateGatewayRateLimit({
      ip: "203.0.113.10",
      action: "spoke_query_batch",
      nowMs: baseNow + 5_000,
    });
    expect(readDec.allowed).toBe(true);
    expect(readDec.limit).toBe(300);

    // Window resets after 60s
    const afterWindow = evaluateGatewayRateLimit({
      ip: "203.0.113.10",
      action: "consume_staging_handshake",
      nowMs: baseNow + 60_001,
    });
    expect(afterWindow.allowed).toBe(true);
  });

  it("verifies ES256 Supabase JWTs locally via cached JWKS and rejects tampered or expired tokens", async () => {
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    );
    const pubJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const kid = "kid-jwks-test";
    let jwksFetchCount = 0;

    const mockFetch = (async () => {
      jwksFetchCount += 1;
      return new Response(
        JSON.stringify({ keys: [{ ...pubJwk, kid, alg: "ES256", use: "sig" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const nowSec = Math.floor(Date.now() / 1_000);
    const uid = "11111111-2222-4333-8444-555555555555";
    const validJwt = await signEs256Jwt(
      keyPair.privateKey,
      { alg: "ES256", typ: "JWT", kid },
      { sub: uid, aud: "authenticated", email: "citizen@sanctuaryos.net", exp: nowSec + 3600 }
    );

    const res1 = await verifySupabaseJwtLocally({
      token: validJwt,
      supabaseUrl: "https://example.supabase.co",
      fetchFn: mockFetch,
    });
    expect(res1.verified).toBe(true);
    expect(res1.user?.id).toBe(uid);
    expect(res1.shouldFallbackRemote).toBe(false);
    expect(jwksFetchCount).toBe(1);

    // Second call uses in-isolate JWKS cache without network hit
    const res2 = await verifySupabaseJwtLocally({
      token: validJwt,
      supabaseUrl: "https://example.supabase.co",
      fetchFn: mockFetch,
    });
    expect(res2.verified).toBe(true);
    expect(jwksFetchCount).toBe(1);

    // Tampered payload fails cryptographic signature verification locally without fallback
    const parts = validJwt.split(".");
    const tamperedClaims = jsonToB64Url({
      sub: "99999999-9999-4999-8999-999999999999",
      aud: "authenticated",
      exp: nowSec + 3600,
    });
    const tamperedJwt = `${parts[0]}.${tamperedClaims}.${parts[2]}`;
    const resTampered = await verifySupabaseJwtLocally({
      token: tamperedJwt,
      supabaseUrl: "https://example.supabase.co",
      fetchFn: mockFetch,
    });
    expect(resTampered.verified).toBe(false);
    expect(resTampered.shouldFallbackRemote).toBe(false);

    // Expired JWT is rejected immediately
    const expiredJwt = await signEs256Jwt(
      keyPair.privateKey,
      { alg: "ES256", typ: "JWT", kid },
      { sub: uid, aud: "authenticated", exp: nowSec - 120 }
    );
    const resExpired = await verifySupabaseJwtLocally({
      token: expiredJwt,
      supabaseUrl: "https://example.supabase.co",
      fetchFn: mockFetch,
    });
    expect(resExpired.verified).toBe(false);
  });

  it("paginates follower and citizen broadcasts cleanly past the 1,000-row PostgREST cap", async () => {
    const dataset = Array.from({ length: 2_540 }, (_, idx) => ({ id: `user-${idx}` }));
    const fetchedPages: Array<[number, number]> = [];
    const rows = await fetchAllPaginatedRows<{ id: string }>(async (from, to) => {
      fetchedPages.push([from, to]);
      return { data: dataset.slice(from, to + 1), error: null };
    }, 1_000);

    expect(rows.length).toBe(2_540);
    expect(fetchedPages).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("blocks phished password-only sessions on strictPasskeyOnly and elevated Keeper/Staff accounts", async () => {
    const mockAdminStale = {
      auth: {
        admin: {
          getUserById: async () => ({
            data: {
              user: {
                id: "11111111-2222-4333-8444-555555555555",
                user_metadata: {
                  sanctuary_security_policy: { strictPasskeyOnly: true, enforceLoginMfa: true },
                },
                app_metadata: {},
              },
            },
          }),
        },
      },
    };

    await expect(
      assertServerPasskeyClearance({
        user: {
          id: "11111111-2222-4333-8444-555555555555",
          user_metadata: {
            sanctuary_security_policy: { strictPasskeyOnly: true },
          },
          app_metadata: {},
        },
        token: "phished-jwt",
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon",
        supabaseAdmin: mockAdminStale,
        requireForElevatedRole: false,
      })
    ).rejects.toThrow(/Passkey verification is required/i);

    await expect(
      assertServerPasskeyClearance({
        user: {
          id: "11111111-2222-4333-8444-555555555555",
          app_metadata: {
            last_passkey_verified_at: new Date().toISOString(),
          },
        },
        token: "fresh-passkey-jwt",
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon",
        supabaseAdmin: mockAdminStale,
        requireForElevatedRole: true,
      })
    ).resolves.toBeUndefined();
  });

  it("rejects cross-network QR phishing and shreds handshake on wrong 2-digit number match", async () => {
    (globalThis as any).Deno = {
      env: {
        get: (k: string) => (k === "SUPABASE_SERVICE_ROLE_KEY" ? "test-hmac-secret" : ""),
      },
    };

    const storedRows = new Map<string, any>();
    const supabaseAdminStub = {
      from: () => ({
        delete: () => ({
          eq: (col1: string, val1: string) => {
            if (col1 === "id") {
              storedRows.delete(val1);
              return Promise.resolve({ error: null });
            }
            return {
              eq: () => Promise.resolve({ error: null }),
            };
          },
        }),
        insert: (row: any) => ({
          select: () => ({
            single: async () => {
              const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
              storedRows.set(id, { ...row, id });
              return { data: { id }, error: null };
            },
          }),
        }),
        select: () => ({
          eq: (_c1: string, v1: string) => ({
            eq: (_c2: string, v2: string) => ({
              order: () => ({
                limit: async () => ({
                  data: Array.from(storedRows.values()).filter((r) => r.user_token === v1),
                }),
              }),
              eq: () => ({
                maybeSingle: async () => ({
                  data: storedRows.get(v1) || null,
                }),
              }),
              maybeSingle: async () => ({
                data: Array.from(storedRows.values()).find(
                  (r) => r.id === v1 && r.user_token === v2
                ) || null,
              }),
            }),
          }),
        }),
        update: (patch: any) => ({
          eq: (_c1: string, id: string) => ({
            eq: async () => {
              const cur = storedRows.get(id);
              if (cur) storedRows.set(id, { ...cur, ...patch });
              return { error: null };
            },
          }),
        }),
      }),
    };

    const sha256Hex = async (s: string) => {
      const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
      return Array.from(new Uint8Array(d))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    };

    const lookupToken = await sha256Hex("sanctuary_device_login_v1:842917");
    const pollSecret = "a".repeat(64);
    const pollSecretHash = await sha256Hex(`sanctuary_device_poll_v1:${pollSecret}`);
    const qrSecret = "b".repeat(32);
    const qrSecretHash = await sha256Hex(`sanctuary_device_qr_v1:${qrSecret}`);
    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);

    // 1. Remote attacker on 198.51.100.42 starts a handshake
    await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.42" },
      }),
      action: "start_device_login_handshake",
      payload: {
        handshake_id: "hs-1",
        lookup_token: lookupToken,
        challenge_nonce: "c".repeat(64),
        poll_secret_hash: pollSecretHash,
        qr_secret_hash: qrSecretHash,
        public_key_jwk: pubJwk,
      },
      user: null,
      supabaseClient: {},
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });

    // 2. Victim on home Wi-Fi 203.0.113.99 scans attacker's QR -> BLOCKED by Same-Network Proximity
    await expect(
      handleDeviceLoginHandshakeActions({
        req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
          method: "POST",
          headers: { "cf-connecting-ip": "203.0.113.99" },
        }),
        action: "lookup_device_login_handshake",
        payload: { lookup_token: lookupToken, via_qr: true, qr_secret: qrSecret },
        user: { id: "11111111-2222-4333-8444-555555555555" },
        supabaseClient: {},
        supabaseAdmin: supabaseAdminStub,
        corsHeaders: {},
      })
    ).rejects.toThrow(/not on the same network/i);

    // 3. Same-subnet lookup succeeds and issues 3 choices without revealing confirm_number
    const sameNetLookupRes = await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.88" },
      }),
      action: "lookup_device_login_handshake",
      payload: { lookup_token: lookupToken, via_qr: true, qr_secret: qrSecret },
      user: { id: "11111111-2222-4333-8444-555555555555" },
      supabaseClient: {},
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });
    const lookupJson = await sameNetLookupRes!.json();
    expect(lookupJson.found).toBe(true);
    expect(lookupJson.confirm_choices).toHaveLength(3);
    expect(lookupJson.confirm_number).toBeUndefined();

    // 4. Polling WITHOUT poll_secret is rejected; WITH poll_secret reveals confirm_number
    await expect(
      handleDeviceLoginHandshakeActions({
        req: new Request("https://example.supabase.co/functions/v1/game-gateway", { method: "POST" }),
        action: "poll_device_login_handshake",
        payload: {
          row_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          lookup_token: lookupToken,
          poll_secret: "f".repeat(64),
        },
        user: null,
        supabaseClient: {},
        supabaseAdmin: supabaseAdminStub,
        corsHeaders: {},
      })
    ).rejects.toThrow(/Unauthorized handshake poll/i);

    const pollRes = await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", { method: "POST" }),
      action: "poll_device_login_handshake",
      payload: {
        row_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        lookup_token: lookupToken,
        poll_secret: pollSecret,
      },
      user: null,
      supabaseClient: {},
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });
    const pollJson = await pollRes!.json();
    expect(pollJson.status).toBe("awaiting_confirm");
    const wrongChoice = lookupJson.confirm_choices.find((c: string) => c !== pollJson.confirm_number);

    // 5. Wrong 2-digit number immediately shreds/deletes the handshake row (1-strike anti-guessing)
    const fakeAuthData = new Uint8Array(37);
    fakeAuthData[32] = 0x01;
    const fakeClientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: "a".repeat(24) })
    );
    await expect(
      handleDeviceLoginHandshakeActions({
        req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
          method: "POST",
          headers: { "cf-connecting-ip": "198.51.100.88" },
        }),
        action: "approve_device_login_handshake",
        payload: {
          row_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          lookup_token: lookupToken,
          selected_confirm_number: wrongChoice,
          webauthn_assertion: {
            id: "cred-1",
            challengeId: "11111111-2222-4333-8444-555555555555",
            authenticatorData: bytesToB64Url(fakeAuthData),
            clientDataJSON: bytesToB64Url(fakeClientData),
            signature: bytesToB64Url(new Uint8Array(64)),
          },
        },
        user: { id: "11111111-2222-4333-8444-555555555555" },
        supabaseClient: {},
        supabaseAdmin: supabaseAdminStub,
        corsHeaders: {},
      })
    ).rejects.toThrow(/Handshake cancelled to prevent phishing/i);
    expect(storedRows.size).toBe(0);
  });
});
