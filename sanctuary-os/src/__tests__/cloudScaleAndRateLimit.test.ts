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
import { verifyCoseSignature } from "../../supabase/functions/game-gateway/webauthnCbor.ts";
import { createQuotaResilientAuthStorage } from "../utils/authStorage";
import { generateCsprngShareCode } from "../lib/cryptoUtils";

function b64UrlToUint8(input: string): Uint8Array {
  const clean = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const raw = atob(clean + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function encodeCborBytes(bytes: Uint8Array): number[] {
  if (bytes.length < 24) return [0x40 | bytes.length, ...bytes];
  return [0x58, bytes.length, ...bytes];
}

function encodeCoseEc2Key(params: { alg: -35 | -36; crv: 2 | 3; x: Uint8Array; y: Uint8Array }): Uint8Array {
  // CBOR map(5): { 1: 2 (EC2), 3: alg, -1: crv, -2: x, -3: y }
  const negAlg = 0x20 | (-1 - params.alg - 1); // only valid for < 24; -35 -> -34, -36 -> -35
  const encNeg = (n: number) => {
    const absMinus1 = -1 - n;
    return absMinus1 < 24 ? [0x20 | absMinus1] : [0x38, absMinus1];
  };
  void negAlg;
  return new Uint8Array([
    0xa5,
    0x01, 0x02,
    0x03, ...encNeg(params.alg),
    0x20, params.crv,
    0x21, ...encodeCborBytes(params.x),
    0x22, ...encodeCborBytes(params.y),
  ]);
}

function p1363ToDer(sig: Uint8Array, coordBytes: number): Uint8Array {
  const trimPad = (s: Uint8Array) => {
    let i = 0;
    while (i < s.length - 1 && s[i] === 0) i++;
    const sub = s.subarray(i);
    return sub[0] & 0x80 ? new Uint8Array([0x00, ...sub]) : sub;
  };
  const r = trimPad(sig.subarray(0, coordBytes));
  const s = trimPad(sig.subarray(coordBytes, coordBytes * 2));
  const totalLen = 2 + r.length + 2 + s.length;
  const header = totalLen >= 128 ? [0x30, 0x81, totalLen] : [0x30, totalLen];
  return new Uint8Array([...header, 0x02, r.length, ...r, 0x02, s.length, ...s]);
}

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

  it("evicts rebuildable caches on QuotaExceededError so auth session persistence succeeds", () => {
    const store = new Map<string, string>([
      ["sanctuary_cached_core_lexicons_v1", "x".repeat(80_000)],
      ["sanctuary_radar_cache_sims4", "radar-blob"],
      ["sanctuary_user_pref_keep", "keep-me"],
    ]);

    const quotaStorage: Storage = {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(k: string) {
        return store.get(k) ?? null;
      },
      key(index: number) {
        return Array.from(store.keys())[index] ?? null;
      },
      removeItem(k: string) {
        store.delete(k);
      },
      setItem(k: string, v: string) {
        if (store.has("sanctuary_radar_cache_sims4")) {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        }
        store.set(k, v);
      },
    };

    const adapter = createQuotaResilientAuthStorage(quotaStorage);
    // Proactive cleanup removed oversized legacy core lexicon cache on init
    expect(store.has("sanctuary_cached_core_lexicons_v1")).toBe(false);

    adapter.setItem("sanctuary-os-auth-token", '{"access_token":"fresh-jwt"}');
    expect(store.has("sanctuary_radar_cache_sims4")).toBe(false);
    expect(store.get("sanctuary_user_pref_keep")).toBe("keep-me");
    expect(adapter.getItem("sanctuary-os-auth-token")).toBe('{"access_token":"fresh-jwt"}');
  });

  it("verifies CNSA 1.0 ES384 (P-384) and ES512 (P-521) WebAuthn COSE signatures", async () => {
    const payload = new TextEncoder().encode("sanctuary-cnsa-webauthn-assertion");
    const tampered = new TextEncoder().encode("sanctuary-cnsa-webauthn-tampered!");

    for (const spec of [
      { namedCurve: "P-384", hash: "SHA-384", alg: -35 as const, crv: 2 as const, coordBytes: 48 },
      { namedCurve: "P-521", hash: "SHA-512", alg: -36 as const, crv: 3 as const, coordBytes: 66 },
    ]) {
      const kp = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: spec.namedCurve },
        true,
        ["sign", "verify"]
      );
      const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
      const coseBytes = encodeCoseEc2Key({
        alg: spec.alg,
        crv: spec.crv,
        x: b64UrlToUint8(String(jwk.x)),
        y: b64UrlToUint8(String(jwk.y)),
      });
      const p1363Sig = new Uint8Array(
        await crypto.subtle.sign({ name: "ECDSA", hash: spec.hash }, kp.privateKey, payload)
      );
      const derSig = p1363ToDer(p1363Sig, spec.coordBytes);

      expect(await verifyCoseSignature(coseBytes, payload, derSig)).toBe(true);
      expect(await verifyCoseSignature(coseBytes, payload, p1363Sig)).toBe(true);
      expect(await verifyCoseSignature(coseBytes, tampered, derSig)).toBe(false);
    }
  });

  it("completes CNSA 1.0 ECDH P-384 + HKDF-SHA-384 + PSK hybrid cross-device sign-in and CSPRNG share codes", async () => {
    (globalThis as any).Deno = {
      env: {
        get: (k: string) => (k === "SUPABASE_SERVICE_ROLE_KEY" ? "test-hmac-secret" : ""),
      },
    };

    const shareCode = generateCsprngShareCode(6);
    expect(shareCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);

    const sha256Hex = async (s: string) => {
      const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
      return Array.from(new Uint8Array(d))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    };
    const hexToBytesLocal = (hex: string) => {
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      return out;
    };

    const challengeId = "22222222-3333-4444-8555-666666666666";
    const fakeSig = bytesToB64Url(new Uint8Array(64).fill(7));
    const expectedSigHash = await sha256Hex(`${fakeSig}:${challengeId}`);
    let storedAppMeta: Record<string, any> = {
      last_passkey_verified_at: new Date().toISOString(),
      last_passkey_sig_hash: expectedSigHash,
    };

    const storedRows = new Map<string, any>();
    const supabaseAdminStub = {
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: { id, email: "citizen@blind.sanctuaryos.net", app_metadata: storedAppMeta } },
            error: null,
          }),
          updateUserById: async (_id: string, patch: any) => {
            storedAppMeta = patch.app_metadata;
            return { error: null };
          },
          generateLink: async () => ({
            data: { properties: { hashed_token: "otp-hash-123" } },
            error: null,
          }),
        },
      },
      from: (tbl: string) => {
        if (tbl === "profiles") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { is_banned: false }, error: null }),
              }),
            }),
          };
        }
        return {
          delete: () => ({
            eq: (col1: string, val1: string) => {
              if (col1 === "id") {
                storedRows.delete(val1);
                return Promise.resolve({ error: null });
              }
              return { eq: () => Promise.resolve({ error: null }) };
            },
          }),
          insert: (row: any) => ({
            select: () => ({
              single: async () => {
                const id = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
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
                    data: Array.from(storedRows.values()).find(
                      (r) => r.id === v1 && r.user_token === v2
                    ) || null,
                  }),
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
        };
      },
    };
    const supabaseClientStub = {
      auth: {
        verifyOtp: async () => ({
          data: {
            session: {
              access_token: "minted-p384-access-jwt",
              refresh_token: "minted-p384-refresh-tok",
            },
          },
          error: null,
        }),
      },
    };

    const lookupToken = await sha256Hex("sanctuary_device_login_v1:918273");
    const pollSecret = "d".repeat(64);
    const pollSecretHash = await sha256Hex(`sanctuary_device_poll_v1:${pollSecret}`);
    const qrSecretHash = await sha256Hex(`sanctuary_device_qr_v1:${"e".repeat(32)}`);
    const challengeNonce = "a".repeat(64);

    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-384" }, false, [
      "deriveBits",
    ]);
    const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
    expect(pubJwk.crv).toBe("P-384");

    await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.10" },
      }),
      action: "start_device_login_handshake",
      payload: {
        handshake_id: "hs-p384",
        lookup_token: lookupToken,
        challenge_nonce: challengeNonce,
        poll_secret_hash: pollSecretHash,
        qr_secret_hash: qrSecretHash,
        public_key_jwk: pubJwk,
      },
      user: null,
      supabaseClient: supabaseClientStub,
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });

    await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.20" },
      }),
      action: "lookup_device_login_handshake",
      payload: { lookup_token: lookupToken },
      user: { id: "11111111-2222-4333-8444-555555555555" },
      supabaseClient: supabaseClientStub,
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });

    const awaitRes = await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", { method: "POST" }),
      action: "poll_device_login_handshake",
      payload: {
        row_id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
        lookup_token: lookupToken,
        poll_secret: pollSecret,
      },
      user: null,
      supabaseClient: supabaseClientStub,
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });
    const confirmNumber = (await awaitRes!.json()).confirm_number;

    const fakeAuthData = new Uint8Array(37);
    fakeAuthData[32] = 0x01;
    const fakeClientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: "a".repeat(24) })
    );
    await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.20" },
      }),
      action: "approve_device_login_handshake",
      payload: {
        row_id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
        lookup_token: lookupToken,
        selected_confirm_number: confirmNumber,
        webauthn_assertion: {
          id: "cred-1",
          challengeId,
          authenticatorData: bytesToB64Url(fakeAuthData),
          clientDataJSON: bytesToB64Url(fakeClientData),
          signature: fakeSig,
        },
      },
      user: { id: "11111111-2222-4333-8444-555555555555" },
      supabaseClient: supabaseClientStub,
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });

    const approvedRes = await handleDeviceLoginHandshakeActions({
      req: new Request("https://example.supabase.co/functions/v1/game-gateway", { method: "POST" }),
      action: "poll_device_login_handshake",
      payload: {
        row_id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
        lookup_token: lookupToken,
        poll_secret: pollSecret,
      },
      user: null,
      supabaseClient: supabaseClientStub,
      supabaseAdmin: supabaseAdminStub,
      corsHeaders: {},
    });
    const approvedJson = await approvedRes!.json();
    expect(approvedJson.status).toBe("approved");
    expect(approvedJson.server_public_key_jwk?.crv).toBe("P-384");
    expect(storedRows.size).toBe(0);

    // Client-side decrypt with ECDH P-384 + HKDF-SHA-384 + Symmetric PSK hybrid IKM
    const serverPubKey = await crypto.subtle.importKey(
      "jwk",
      approvedJson.server_public_key_jwk,
      { name: "ECDH", namedCurve: "P-384" },
      false,
      []
    );
    const sharedBits = await crypto.subtle.deriveBits(
      { name: "ECDH", public: serverPubKey },
      kp.privateKey,
      384
    );
    const ecdhBytes = new Uint8Array(sharedBits);
    const pollHashBytes = hexToBytesLocal(pollSecretHash);
    const lookupBytes = hexToBytesLocal(lookupToken);
    const ikm = new Uint8Array(ecdhBytes.byteLength + pollHashBytes.byteLength + lookupBytes.byteLength);
    ikm.set(ecdhBytes, 0);
    ikm.set(pollHashBytes, ecdhBytes.byteLength);
    ikm.set(lookupBytes, ecdhBytes.byteLength + pollHashBytes.byteLength);
    const hkdfKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-384",
        salt: hexToBytesLocal(challengeNonce),
        info: new TextEncoder().encode("sanctuary_device_login_ecdh_p384_v2"),
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const ptBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64UrlToUint8(approvedJson.iv) as unknown as BufferSource },
      aesKey,
      b64UrlToUint8(approvedJson.encrypted_payload) as unknown as BufferSource
    );
    const bundle = JSON.parse(new TextDecoder().decode(ptBuf));
    expect(bundle.access_token).toBe("minted-p384-access-jwt");
    expect(bundle.refresh_token).toBe("minted-p384-refresh-tok");
  });
});
