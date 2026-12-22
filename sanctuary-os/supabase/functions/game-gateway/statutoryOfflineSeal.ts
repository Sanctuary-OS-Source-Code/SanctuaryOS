/// <reference path="../deno.d.ts" />
/**
 * Red-Team MED-01 (Column 1): Offline-Private-Key Statutory Vault Sealing.
 *
 * Self-contained (no Supabase client / esm.sh imports) so the exact same code paths are exercised
 * by the Deno edge runtime and by Vitest.
 *
 * Envelope versions:
 *  - `enc:asym1:<eph_p256_raw>:<iv>:<ct>` — LEGACY (decrypt + legacy-seal only).
 *      P-256 ECDH-ES → HKDF-SHA-256(salt = eph_pub, info = "sanctuary-os/offline-statutory-seal/v1:" || aad)
 *      → AES-256-GCM(additionalData = aad).
 *  - `enc:asym2:<kid>:<mlkem_ct>:<eph_p384_raw>:<iv>:<ct>` — HYBRID POST-QUANTUM (preferred).
 *      ML-KEM-1024 (FIPS 203) encapsulation + P-384 ECDH-ES, combined as
 *      HKDF-SHA-384(ikm = mlkem_ss || ecdh_ss, salt = SHA-384(mlkem_ct || eph_p384_raw),
 *                   info = "sanctuary-os/statutory-vault-hybrid/v2" || aad) → AES-256-GCM(additionalData = aad).
 *      Confidentiality holds as long as EITHER ML-KEM-1024 OR P-384 ECDH remains unbroken.
 *
 * Hybrid offline key bundles (single versioned base64url string, raw JSON also accepted):
 *  - Public:  `ssv2pub.`  + b64url(JSON{ v:2, alg, kid, ek, ecdh: P-384 public JWK })
 *  - Private: `ssv2priv.` + b64url(JSON{ v:2, alg, kid, dk, ecdh: P-384 private JWK })
 *  where `kid` = b64url(SHA-384(ek || P-384 uncompressed public point)[0..16]).
 */
import { ml_kem1024 } from 'npm:@noble/post-quantum@0.8.0/ml-kem.js'

export const ASYM1_PREFIX = 'enc:asym1:'
export const ASYM2_PREFIX = 'enc:asym2:'
export const HYBRID_ALG_ID = 'ML-KEM-1024+ECDH-P-384+HKDF-SHA-384+A256GCM'
export const HYBRID_PUBLIC_BUNDLE_PREFIX = 'ssv2pub.'
export const HYBRID_PRIVATE_BUNDLE_PREFIX = 'ssv2priv.'
export const HYBRID_INFO_LABEL = 'sanctuary-os/statutory-vault-hybrid/v2'
const LEGACY_INFO_LABEL = 'sanctuary-os/offline-statutory-seal/v1:'

export const MLKEM1024_EK_BYTES = 1568
export const MLKEM1024_DK_BYTES = 3168
export const MLKEM1024_CT_BYTES = 1568
const MLKEM1024_DK_PKE_BYTES = 1536
const P384_RAW_PUB_BYTES = 97
const KID_REGEX = /^[A-Za-z0-9_-]{22}$/

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type HybridPublicBundle = {
  v: 2
  alg: string
  kid: string
  ek: string
  ecdh: { kty: 'EC'; crv: 'P-384'; x: string; y: string }
}

export type HybridPrivateBundle = {
  v: 2
  alg: string
  kid: string
  dk: string
  ecdh: { kty: 'EC'; crv: 'P-384'; x: string; y: string; d: string }
}

function b64UrlEncode(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64UrlDecode(input: string): Uint8Array {
  const clean = String(input || '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/=+$/, '')
  const pad = (4 - (clean.length % 4)) % 4
  const bin = atob(clean + '='.repeat(pad))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

function decodeBundleJson(raw: unknown, prefix: string): Record<string, any> | null {
  if (!raw) return null
  if (typeof raw === 'object') return raw as Record<string, any>
  const text = String(raw).trim()
  try {
    if (text.startsWith(prefix)) {
      return JSON.parse(decoder.decode(b64UrlDecode(text.slice(prefix.length))))
    }
    if (text.startsWith('{')) return JSON.parse(text)
  } catch {
    return null
  }
  return null
}

function encodeBundle(obj: Record<string, any>, prefix: string): string {
  return `${prefix}${b64UrlEncode(encoder.encode(JSON.stringify(obj)))}`
}

async function p384RawFromJwk(jwk: { x: string; y: string }): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-384', x: jwk.x, y: jwk.y, ext: true },
    { name: 'ECDH', namedCurve: 'P-384' },
    true,
    []
  )
  return new Uint8Array(await crypto.subtle.exportKey('raw', key))
}

export async function computeHybridKid(ek: Uint8Array, p384RawPub: Uint8Array): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-384', concatBytes(ek, p384RawPub) as BufferSource)
  )
  return b64UrlEncode(digest.slice(0, 16))
}

/** Parses + strictly validates a hybrid public bundle (rejects any private parameters). */
export async function parseHybridPublicBundle(raw: unknown): Promise<HybridPublicBundle | null> {
  const obj = decodeBundleJson(raw, HYBRID_PUBLIC_BUNDLE_PREFIX)
  if (!obj || obj.v !== 2 || obj.dk || obj.ecdh?.d) return null
  if (obj.ecdh?.kty !== 'EC' || obj.ecdh?.crv !== 'P-384' || !obj.ecdh?.x || !obj.ecdh?.y) return null
  try {
    const ek = b64UrlDecode(String(obj.ek || ''))
    if (ek.length !== MLKEM1024_EK_BYTES) return null
    const raw384 = await p384RawFromJwk(obj.ecdh)
    const kid = await computeHybridKid(ek, raw384)
    if (obj.kid && obj.kid !== kid) return null
    return {
      v: 2,
      alg: HYBRID_ALG_ID,
      kid,
      ek: b64UrlEncode(ek),
      ecdh: { kty: 'EC', crv: 'P-384', x: String(obj.ecdh.x), y: String(obj.ecdh.y) },
    }
  } catch {
    return null
  }
}

export async function parseHybridPrivateBundle(raw: unknown): Promise<HybridPrivateBundle | null> {
  const obj = decodeBundleJson(raw, HYBRID_PRIVATE_BUNDLE_PREFIX)
  if (!obj || obj.v !== 2 || !obj.dk) return null
  if (obj.ecdh?.kty !== 'EC' || obj.ecdh?.crv !== 'P-384' || !obj.ecdh?.d) return null
  try {
    const dk = b64UrlDecode(String(obj.dk))
    if (dk.length !== MLKEM1024_DK_BYTES) return null
    const ek = dk.slice(MLKEM1024_DK_PKE_BYTES, MLKEM1024_DK_PKE_BYTES + MLKEM1024_EK_BYTES)
    const kid = await computeHybridKid(ek, await p384RawFromJwk(obj.ecdh))
    if (obj.kid && obj.kid !== kid) return null
    return {
      v: 2,
      alg: HYBRID_ALG_ID,
      kid,
      dk: b64UrlEncode(dk),
      ecdh: {
        kty: 'EC',
        crv: 'P-384',
        x: String(obj.ecdh.x),
        y: String(obj.ecdh.y),
        d: String(obj.ecdh.d),
      },
    }
  } catch {
    return null
  }
}

export function serializeHybridPublicBundle(bundle: HybridPublicBundle): string {
  return encodeBundle(bundle, HYBRID_PUBLIC_BUNDLE_PREFIX)
}

export function serializeHybridPrivateBundle(bundle: HybridPrivateBundle): string {
  return encodeBundle(bundle, HYBRID_PRIVATE_BUNDLE_PREFIX)
}

/** Generates a fresh hybrid offline keypair (Keeper UI via `src/lib/statutoryHybridVaultKeys.ts`, and tests). */
export async function generateHybridOfflineKeyBundle(): Promise<{
  publicBundle: HybridPublicBundle
  privateBundle: HybridPrivateBundle
}> {
  const { publicKey, secretKey } = ml_kem1024.keygen()
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-384' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const kid = await computeHybridKid(publicKey, rawPub)
  return {
    publicBundle: {
      v: 2,
      alg: HYBRID_ALG_ID,
      kid,
      ek: b64UrlEncode(publicKey),
      ecdh: { kty: 'EC', crv: 'P-384', x: String(privJwk.x), y: String(privJwk.y) },
    },
    privateBundle: {
      v: 2,
      alg: HYBRID_ALG_ID,
      kid,
      dk: b64UrlEncode(secretKey),
      ecdh: {
        kty: 'EC',
        crv: 'P-384',
        x: String(privJwk.x),
        y: String(privJwk.y),
        d: String(privJwk.d),
      },
    },
  }
}

async function deriveHybridAesKey(params: {
  mlkemSharedSecret: Uint8Array
  ecdhSharedSecret: Uint8Array
  mlkemCipherText: Uint8Array
  ephemeralRawPub: Uint8Array
  aadContext: string
  usage: 'encrypt' | 'decrypt'
}): Promise<CryptoKey> {
  const ikm = concatBytes(params.mlkemSharedSecret, params.ecdhSharedSecret)
  const salt = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-384',
      concatBytes(params.mlkemCipherText, params.ephemeralRawPub) as BufferSource
    )
  )
  const info = concatBytes(encoder.encode(HYBRID_INFO_LABEL), encoder.encode(params.aadContext))
  const hkdfBase = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, [
    'deriveKey',
  ])
  ikm.fill(0)
  return await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-384', salt: salt as BufferSource, info: info as BufferSource },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    [params.usage]
  )
}

/** Seals `payloadObj` into an `enc:asym2:` hybrid post-quantum envelope bound to `aadContext`. */
export async function sealAsym2WithHybridPublicBundle(
  payloadObj: Record<string, any>,
  aadContext: string,
  publicBundleRaw: unknown
): Promise<string> {
  const bundle = await parseHybridPublicBundle(publicBundleRaw)
  if (!bundle) throw new Error('Invalid hybrid offline public key bundle')
  const ek = b64UrlDecode(bundle.ek)
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(ek)

  const recipientPub = await crypto.subtle.importKey(
    'jwk',
    { ...bundle.ecdh, ext: true },
    { name: 'ECDH', namedCurve: 'P-384' },
    false,
    []
  )
  const eph = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-384' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair
  const ecdhBits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: recipientPub }, eph.privateKey, 384)
  )
  const ephRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))

  const aesKey = await deriveHybridAesKey({
    mlkemSharedSecret: sharedSecret,
    ecdhSharedSecret: ecdhBits,
    mlkemCipherText: cipherText,
    ephemeralRawPub: ephRaw,
    aadContext,
    usage: 'encrypt',
  })
  sharedSecret.fill(0)
  ecdhBits.fill(0)

  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(aadContext) as BufferSource },
      aesKey,
      encoder.encode(JSON.stringify(payloadObj)) as BufferSource
    )
  )
  return `${ASYM2_PREFIX}${bundle.kid}:${b64UrlEncode(cipherText)}:${b64UrlEncode(ephRaw)}:${b64UrlEncode(
    iv
  )}:${b64UrlEncode(ct)}`
}

/** Opens an `enc:asym2:` envelope with a hybrid private bundle. Returns null on ANY failure. */
export async function openAsym2WithHybridPrivateBundle(
  sealed: string,
  aadContext: string,
  privateBundleRaw: unknown
): Promise<Record<string, any> | null> {
  if (!sealed || !sealed.startsWith(ASYM2_PREFIX)) return null
  const parts = sealed.split(':')
  if (parts.length !== 7) return null
  const [, , kid, kemCtB64, ephB64, ivB64, ctB64] = parts
  if (!KID_REGEX.test(kid)) return null
  try {
    const bundle = await parseHybridPrivateBundle(privateBundleRaw)
    if (!bundle || bundle.kid !== kid) return null
    const kemCt = b64UrlDecode(kemCtB64)
    const ephRaw = b64UrlDecode(ephB64)
    if (kemCt.length !== MLKEM1024_CT_BYTES || ephRaw.length !== P384_RAW_PUB_BYTES) return null

    const mlkemSs = ml_kem1024.decapsulate(kemCt, b64UrlDecode(bundle.dk))
    const privKey = await crypto.subtle.importKey(
      'jwk',
      { ...bundle.ecdh, ext: true },
      { name: 'ECDH', namedCurve: 'P-384' },
      false,
      ['deriveBits']
    )
    const ephPub = await crypto.subtle.importKey(
      'raw',
      ephRaw as BufferSource,
      { name: 'ECDH', namedCurve: 'P-384' },
      false,
      []
    )
    const ecdhBits = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'ECDH', public: ephPub }, privKey, 384)
    )
    const aesKey = await deriveHybridAesKey({
      mlkemSharedSecret: mlkemSs,
      ecdhSharedSecret: ecdhBits,
      mlkemCipherText: kemCt,
      ephemeralRawPub: ephRaw,
      aadContext,
      usage: 'decrypt',
    })
    mlkemSs.fill(0)
    ecdhBits.fill(0)
    const pt = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: b64UrlDecode(ivB64) as BufferSource,
        additionalData: encoder.encode(aadContext) as BufferSource,
      },
      aesKey,
      b64UrlDecode(ctB64) as BufferSource
    )
    return JSON.parse(decoder.decode(pt))
  } catch {
    return null
  }
}

async function deriveLegacyAsym1AesKey(
  sharedBits: ArrayBuffer,
  ephemRaw: Uint8Array,
  aadContext: string,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
  return await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: ephemRaw as BufferSource,
      info: encoder.encode(`${LEGACY_INFO_LABEL}${aadContext}`) as BufferSource,
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  )
}

/** LEGACY `enc:asym1:` seal (P-256). Only used while no hybrid public bundle is configured. */
export async function sealAsym1WithLegacyP256Jwk(
  payloadObj: Record<string, any>,
  aadContext: string,
  recipientJwkRaw: Record<string, any> | string
): Promise<string> {
  const recipientJwk = typeof recipientJwkRaw === 'string' ? JSON.parse(recipientJwkRaw) : recipientJwkRaw
  const recipientPubKey = await crypto.subtle.importKey(
    'jwk',
    recipientJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const ephemeralPair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: recipientPubKey },
    ephemeralPair.privateKey,
    256
  )
  const ephemRawPub = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeralPair.publicKey))
  const aesKey = await deriveLegacyAsym1AesKey(sharedBits, ephemRawPub, aadContext, 'encrypt')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(aadContext) as BufferSource },
    aesKey,
    encoder.encode(JSON.stringify(payloadObj)) as BufferSource
  )
  return `${ASYM1_PREFIX}${b64UrlEncode(ephemRawPub)}:${b64UrlEncode(iv)}:${b64UrlEncode(
    new Uint8Array(ctBuf)
  )}`
}

/** LEGACY `enc:asym1:` open (decrypt-only back-compat with P-256 private JWKs). */
export async function openAsym1WithLegacyP256Jwk(
  sealed: string,
  aadContext: string,
  privateJwkRaw: unknown
): Promise<Record<string, any> | null> {
  if (!sealed || !sealed.startsWith(ASYM1_PREFIX) || !privateJwkRaw) return null
  const parts = sealed.split(':')
  if (parts.length !== 5) return null
  const [, , ephemPubB64, ivB64, ctB64] = parts
  try {
    const privJwk =
      typeof privateJwkRaw === 'string' ? JSON.parse(privateJwkRaw.trim()) : (privateJwkRaw as JsonWebKey)
    if (privJwk?.crv !== 'P-256') return null
    const privKey = await crypto.subtle.importKey(
      'jwk',
      privJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    )
    const ephemRaw = b64UrlDecode(ephemPubB64)
    const ephemPubKey = await crypto.subtle.importKey(
      'raw',
      ephemRaw as BufferSource,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    )
    const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemPubKey }, privKey, 256)
    const aesKey = await deriveLegacyAsym1AesKey(sharedBits, ephemRaw, aadContext, 'decrypt')
    const pt = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: b64UrlDecode(ivB64) as BufferSource,
        additionalData: encoder.encode(aadContext) as BufferSource,
      },
      aesKey,
      b64UrlDecode(ctB64) as BufferSource
    )
    return JSON.parse(decoder.decode(pt))
  } catch {
    return null
  }
}

export function isOfflineAsymEnvelope(sealed: unknown): boolean {
  const s = String(sealed || '')
  return s.startsWith(ASYM1_PREFIX) || s.startsWith(ASYM2_PREFIX)
}

/**
 * Red-Team MED-01 seal policy (pure; wired to secrets/audit by `statutoryHelpers.trySealWithOfflinePublicKey`):
 *  - hybrid public bundle configured  → `enc:asym2:` or THROW (never downgrade); `onHybridFailure` fires first.
 *  - only legacy P-256 JWK configured → `enc:asym1:` (null on failure, caller may use its server-key path).
 *  - nothing configured                → null.
 */
export async function sealWithConfiguredOfflineKeys(params: {
  payloadObj: Record<string, any>
  aadContext: string
  hybridPublicBundleRaw?: string | null
  legacyPublicJwkRaw?: string | null
  onHybridFailure?: (err: unknown) => Promise<void> | void
}): Promise<string | null> {
  const { payloadObj, aadContext, onHybridFailure } = params
  const hybridRaw = String(params.hybridPublicBundleRaw || '').trim()
  if (hybridRaw) {
    try {
      return await sealAsym2WithHybridPublicBundle(payloadObj, aadContext, hybridRaw)
    } catch (err) {
      try {
        await onHybridFailure?.(err)
      } catch {
        // Alerting is best-effort; the seal still fails closed below.
      }
      throw new Error(
        'Statutory vault sealing failed: the configured hybrid post-quantum offline public key could not seal this record. Keepers Core has been alerted; re-activate a valid hybrid key.'
      )
    }
  }
  const legacyRaw = String(params.legacyPublicJwkRaw || '').trim()
  if (!legacyRaw || !legacyRaw.startsWith('{')) return null
  try {
    return await sealAsym1WithLegacyP256Jwk(payloadObj, aadContext, legacyRaw)
  } catch (err) {
    console.warn('Offline public-key seal fallback warning:', err)
    return null
  }
}

/** Payload keys that would carry a Keeper's offline private key to the edge function (now forbidden). */
export const FORBIDDEN_OFFLINE_PRIVATE_KEY_FIELDS = [
  'offline_private_key_bundle',
  'offline_private_key_jwk',
] as const

/**
 * Red-Team MED-01: offline statutory private keys must never be posted to the gateway. Statutory
 * envelopes (`enc:asym1:` / `enc:asym2:`) are released sealed and unsealed locally in the Keeper's browser.
 */
export function assertNoOfflinePrivateKeyInPayload(payload: any) {
  if (!payload || typeof payload !== 'object') return
  for (const field of FORBIDDEN_OFFLINE_PRIVATE_KEY_FIELDS) {
    const v = payload[field]
    if (v !== undefined && v !== null && v !== '') {
      throw new Error(
        'Offline statutory private keys are no longer accepted by the gateway. Update Sanctuary OS: sealed statutory envelopes are now unsealed locally in your browser, and the private key never leaves your device.'
      )
    }
  }
}

/**
 * Version-dispatching open: `enc:asym2:` requires a hybrid private bundle; `enc:asym1:` requires a
 * legacy P-256 private JWK. Mismatched key material simply yields null.
 */
export async function openOfflineSealedEnvelope(
  sealed: string,
  aadContext: string,
  privateKeyMaterial: unknown
): Promise<Record<string, any> | null> {
  if (!sealed || !privateKeyMaterial) return null
  if (sealed.startsWith(ASYM2_PREFIX)) {
    return await openAsym2WithHybridPrivateBundle(sealed, aadContext, privateKeyMaterial)
  }
  if (sealed.startsWith(ASYM1_PREFIX)) {
    return await openAsym1WithLegacyP256Jwk(sealed, aadContext, privateKeyMaterial)
  }
  return null
}
