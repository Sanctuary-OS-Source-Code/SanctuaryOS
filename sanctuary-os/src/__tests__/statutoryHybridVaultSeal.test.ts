import { describe, expect, it } from "vitest";
import {
  ASYM2_PREFIX,
  MLKEM1024_CT_BYTES,
  assertNoOfflinePrivateKeyInPayload,
  generateHybridOfflineKeyBundle,
  isOfflineAsymEnvelope,
  openAsym1WithLegacyP256Jwk,
  openOfflineSealedEnvelope,
  parseHybridPrivateBundle,
  parseHybridPublicBundle,
  sealAsym1WithLegacyP256Jwk,
  sealAsym2WithHybridPublicBundle,
  sealWithConfiguredOfflineKeys,
  serializeHybridPrivateBundle,
  serializeHybridPublicBundle,
} from "../../supabase/functions/game-gateway/statutoryOfflineSeal.ts";
import {
  detectOfflinePrivateKeyFormat,
  generateHybridOfflineKeyMaterial,
  unsealStatutoryEnvelopeLocally,
} from "../lib/statutoryHybridVaultKeys";

const PAYLOAD = { full_legal_name: "Test Claimant", email: "claimant@example.test", n: 42 };
const AAD = "dmca:11111111-2222-4333-8444-555555555555";

function b64UrlToBytes(input: string): Uint8Array {
  const clean = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const raw = atob(clean + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

describe("MED-01 statutory vault hybrid post-quantum seal (enc:asym2)", () => {
  it("round-trips ML-KEM-1024 + P-384 hybrid envelopes with serialized bundles", async () => {
    const { publicBundle, privateBundle } = await generateHybridOfflineKeyBundle();
    const pubStr = serializeHybridPublicBundle(publicBundle);
    const privStr = serializeHybridPrivateBundle(privateBundle);

    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, pubStr);
    expect(sealed.startsWith(ASYM2_PREFIX)).toBe(true);
    expect(isOfflineAsymEnvelope(sealed)).toBe(true);

    const parts = sealed.split(":");
    expect(parts).toHaveLength(7);
    expect(parts[2]).toBe(publicBundle.kid);
    expect(b64UrlToBytes(parts[3]).length).toBe(MLKEM1024_CT_BYTES);
    expect(b64UrlToBytes(parts[4]).length).toBe(97); // uncompressed P-384 point

    expect(await openOfflineSealedEnvelope(sealed, AAD, privStr)).toEqual(PAYLOAD);
    // Raw JSON / object private bundles are also accepted.
    expect(await openOfflineSealedEnvelope(sealed, AAD, JSON.stringify(privateBundle))).toEqual(PAYLOAD);
    expect(await openOfflineSealedEnvelope(sealed, AAD, privateBundle)).toEqual(PAYLOAD);
  });

  it("produces fresh randomized envelopes per seal", async () => {
    const { publicBundle } = await generateHybridOfflineKeyBundle();
    const a = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, publicBundle);
    const b = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, publicBundle);
    expect(a).not.toBe(b);
  });

  it("fails closed with the wrong hybrid private key", async () => {
    const recipient = await generateHybridOfflineKeyBundle();
    const attacker = await generateHybridOfflineKeyBundle();
    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, recipient.publicBundle);
    expect(await openOfflineSealedEnvelope(sealed, AAD, attacker.privateBundle)).toBeNull();

    // Even if an attacker forges the kid to match, decapsulation/ECDH mismatch still fails AES-GCM.
    const forgedKid = sealed.replace(`:${recipient.publicBundle.kid}:`, `:${attacker.privateBundle.kid}:`);
    expect(await openOfflineSealedEnvelope(forgedKid, AAD, attacker.privateBundle)).toBeNull();
  });

  it("fails closed when only ONE hybrid component key is correct", async () => {
    const recipient = await generateHybridOfflineKeyBundle();
    const other = await generateHybridOfflineKeyBundle();
    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, recipient.publicBundle);
    // Correct ML-KEM dk but wrong P-384 key: recomputed kid no longer matches the envelope → rejected.
    const mixed = { ...recipient.privateBundle, ecdh: other.privateBundle.ecdh, kid: undefined };
    expect(await openOfflineSealedEnvelope(sealed, AAD, mixed)).toBeNull();
  });

  it("fails closed on AAD context mismatch (envelope transplanted to another record)", async () => {
    const { publicBundle, privateBundle } = await generateHybridOfflineKeyBundle();
    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, publicBundle);
    expect(
      await openOfflineSealedEnvelope(sealed, "dmca:99999999-2222-4333-8444-555555555555", privateBundle)
    ).toBeNull();
    expect(await openOfflineSealedEnvelope(sealed, "report_act:" + AAD.slice(5), privateBundle)).toBeNull();
  });

  it("fails closed on ciphertext / KEM ciphertext tampering", async () => {
    const { publicBundle, privateBundle } = await generateHybridOfflineKeyBundle();
    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, publicBundle);
    const parts = sealed.split(":");
    const flip = (b64: string) => {
      const bytes = b64UrlToBytes(b64);
      bytes[5] ^= 0x01;
      let bin = "";
      for (const x of bytes) bin += String.fromCharCode(x);
      return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };
    const tamperedKem = [...parts.slice(0, 3), flip(parts[3]), ...parts.slice(4)].join(":");
    const tamperedCt = [...parts.slice(0, 6), flip(parts[6])].join(":");
    expect(await openOfflineSealedEnvelope(tamperedKem, AAD, privateBundle)).toBeNull();
    expect(await openOfflineSealedEnvelope(tamperedCt, AAD, privateBundle)).toBeNull();
  });

  it("rejects public bundles that leak private parameters or have malformed keys", async () => {
    const { publicBundle, privateBundle } = await generateHybridOfflineKeyBundle();
    expect(await parseHybridPublicBundle({ ...publicBundle, ecdh: privateBundle.ecdh })).toBeNull();
    expect(await parseHybridPublicBundle({ ...publicBundle, dk: privateBundle.dk })).toBeNull();
    expect(await parseHybridPublicBundle({ ...publicBundle, ek: publicBundle.ek.slice(0, 40) })).toBeNull();
    expect(await parseHybridPublicBundle({ ...publicBundle, kid: "AAAAAAAAAAAAAAAAAAAAAA" })).toBeNull();
    await expect(sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, "not-a-bundle")).rejects.toThrow();
  });

  it("Keeper UI keygen (src/lib) is wire-compatible with the edge-function sealer", async () => {
    const material = await generateHybridOfflineKeyMaterial();
    expect(material.publicBundle.startsWith("ssv2pub.")).toBe(true);
    expect(material.privateBundle.startsWith("ssv2priv.")).toBe(true);
    expect(detectOfflinePrivateKeyFormat(material.privateBundle)).toBe("hybrid");

    const parsedPub = await parseHybridPublicBundle(material.publicBundle);
    const parsedPriv = await parseHybridPrivateBundle(material.privateBundle);
    expect(parsedPub?.kid).toBe(material.kid);
    expect(parsedPriv?.kid).toBe(material.kid);

    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, "report_act:abc", material.publicBundle);
    expect(await openOfflineSealedEnvelope(sealed, "report_act:abc", material.privateBundle)).toEqual(PAYLOAD);
  });
});

describe("MED-01 legacy enc:asym1 decrypt-only back-compat", () => {
  async function legacyP256Pair() {
    const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
    return {
      pub: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y },
      priv: JSON.stringify({ kty: "EC", crv: "P-256", x: priv.x, y: priv.y, d: priv.d }),
    };
  }

  it("still opens legacy asym1 envelopes with legacy P-256 private JWKs", async () => {
    const { pub, priv } = await legacyP256Pair();
    const sealed = await sealAsym1WithLegacyP256Jwk(PAYLOAD, AAD, pub);
    expect(sealed.startsWith("enc:asym1:")).toBe(true);
    expect(sealed.split(":")).toHaveLength(5);
    expect(isOfflineAsymEnvelope(sealed)).toBe(true);
    expect(detectOfflinePrivateKeyFormat(priv)).toBe("legacy_p256");
    expect(await openOfflineSealedEnvelope(sealed, AAD, priv)).toEqual(PAYLOAD);
    expect(await openAsym1WithLegacyP256Jwk(sealed, AAD, JSON.parse(priv))).toEqual(PAYLOAD);
  });

  it("legacy asym1 opens independently of hand-rolled reference (format stability)", async () => {
    // Reference re-implementation of the original asym1 sealer to pin the on-disk format.
    const { pub, priv } = await legacyP256Pair();
    const enc = new TextEncoder();
    const recipient = await crypto.subtle.importKey("jwk", pub, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const eph = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: recipient }, eph.privateKey, 256);
    const ephRaw = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
    const base = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: ephRaw,
        info: enc.encode(`sanctuary-os/offline-statutory-seal/v1:${AAD}`),
      },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"]
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: enc.encode(AAD) },
        key,
        enc.encode(JSON.stringify(PAYLOAD))
      )
    );
    const b64 = (b: Uint8Array) => {
      let s = "";
      for (const x of b) s += String.fromCharCode(x);
      return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };
    const sealed = `enc:asym1:${b64(ephRaw)}:${b64(iv)}:${b64(ct)}`;
    expect(await openOfflineSealedEnvelope(sealed, AAD, priv)).toEqual(PAYLOAD);
  });

  it("does not cross-open: hybrid bundle cannot open asym1, P-256 JWK cannot open asym2", async () => {
    const legacy = await legacyP256Pair();
    const hybrid = await generateHybridOfflineKeyBundle();
    const s1 = await sealAsym1WithLegacyP256Jwk(PAYLOAD, AAD, legacy.pub);
    const s2 = await sealAsym2WithHybridPublicBundle(PAYLOAD, AAD, hybrid.publicBundle);
    expect(await openOfflineSealedEnvelope(s1, AAD, hybrid.privateBundle)).toBeNull();
    expect(await openOfflineSealedEnvelope(s2, AAD, legacy.priv)).toBeNull();
    expect(await openOfflineSealedEnvelope(s1, "dmca:other", legacy.priv)).toBeNull();
  });
});

describe("MED-01 seal policy: no silent downgrade once a hybrid key is configured", () => {
  async function legacyPubJwkString() {
    const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
    return JSON.stringify({ kty: "EC", crv: "P-256", x: pub.x, y: pub.y });
  }

  it("prefers asym2 when a hybrid key is configured (even with a legacy key present)", async () => {
    const hybrid = await generateHybridOfflineKeyMaterial();
    const sealed = await sealWithConfiguredOfflineKeys({
      payloadObj: PAYLOAD,
      aadContext: AAD,
      hybridPublicBundleRaw: hybrid.publicBundle,
      legacyPublicJwkRaw: await legacyPubJwkString(),
    });
    expect(sealed?.startsWith("enc:asym2:")).toBe(true);
  });

  it("fails CLOSED and fires the alert hook when the configured hybrid key is broken", async () => {
    const alerts: unknown[] = [];
    await expect(
      sealWithConfiguredOfflineKeys({
        payloadObj: PAYLOAD,
        aadContext: AAD,
        hybridPublicBundleRaw: "ssv2pub.corrupted",
        legacyPublicJwkRaw: await legacyPubJwkString(),
        onHybridFailure: (err) => {
          alerts.push(err);
        },
      })
    ).rejects.toThrow(/hybrid post-quantum/i);
    expect(alerts).toHaveLength(1);
  });

  it("still fails closed even if the alert hook itself throws", async () => {
    await expect(
      sealWithConfiguredOfflineKeys({
        payloadObj: PAYLOAD,
        aadContext: AAD,
        hybridPublicBundleRaw: "{\"v\":2}",
        onHybridFailure: () => {
          throw new Error("audit sink down");
        },
      })
    ).rejects.toThrow(/hybrid post-quantum/i);
  });

  it("uses legacy asym1 ONLY when no hybrid key is configured; null when nothing is configured", async () => {
    const sealed = await sealWithConfiguredOfflineKeys({
      payloadObj: PAYLOAD,
      aadContext: AAD,
      hybridPublicBundleRaw: "",
      legacyPublicJwkRaw: await legacyPubJwkString(),
    });
    expect(sealed?.startsWith("enc:asym1:")).toBe(true);
    expect(
      await sealWithConfiguredOfflineKeys({ payloadObj: PAYLOAD, aadContext: AAD })
    ).toBeNull();
  });
});

describe("MED-01 client-side unseal: private keys never reach the gateway", () => {
  it("rejects gateway payloads carrying offline private key material", () => {
    expect(() => assertNoOfflinePrivateKeyInPayload({ offline_private_key_jwk: "{}" })).toThrow(
      /no longer accepted/i
    );
    expect(() =>
      assertNoOfflinePrivateKeyInPayload({ offline_private_key_bundle: "ssv2priv.abc" })
    ).toThrow(/unsealed locally/i);
    expect(() => assertNoOfflinePrivateKeyInPayload({ notice_id: "x" })).not.toThrow();
    expect(() => assertNoOfflinePrivateKeyInPayload(null)).not.toThrow();
  });

  it("unseals released envelopes locally using the CLIENT-computed AAD context", async () => {
    const hybrid = await generateHybridOfflineKeyMaterial();
    const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const sealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, `report_act:${id}`, hybrid.publicBundle);

    expect(
      await unsealStatutoryEnvelopeLocally({
        sealedEnvelope: sealed,
        expectedAadContext: `report_act:${id}`,
        serverAadContext: `report_act:${id}`,
        privateKeyMaterial: `  ${hybrid.privateBundle}\n`,
      })
    ).toEqual(PAYLOAD);

    // A server claiming a different AAD (envelope swap) is refused before decryption.
    expect(
      await unsealStatutoryEnvelopeLocally({
        sealedEnvelope: sealed,
        expectedAadContext: `report_act:${id}`,
        serverAadContext: "report_act:other",
        privateKeyMaterial: hybrid.privateBundle,
      })
    ).toBeNull();

    // An envelope sealed for another record fails AES-GCM even if the server echoes our AAD.
    const otherSealed = await sealAsym2WithHybridPublicBundle(PAYLOAD, "report_act:other", hybrid.publicBundle);
    expect(
      await unsealStatutoryEnvelopeLocally({
        sealedEnvelope: otherSealed,
        expectedAadContext: `report_act:${id}`,
        serverAadContext: `report_act:${id}`,
        privateKeyMaterial: hybrid.privateBundle,
      })
    ).toBeNull();

    // Server-keyed (non-offline) envelopes are not handled client-side.
    expect(
      await unsealStatutoryEnvelopeLocally({
        sealedEnvelope: "enc:dmca1:k:iv:ct",
        expectedAadContext: "dmca:x",
        privateKeyMaterial: hybrid.privateBundle,
      })
    ).toBeNull();
  });
});
