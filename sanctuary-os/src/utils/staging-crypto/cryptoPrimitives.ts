import {
  supabase,
  supabaseAuth,
  getCachedSpokeProfileId,
  isStandaloneOrExternalActive,
} from "../../supabase";
import { useStore } from "../../store";
import type { StagedCloudPayload } from "./types";
export * from "./types";

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.byteLength));
    parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
  }
  return btoa(parts.join(""));
}

export async function maybeCompressBytes(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined" || input.byteLength < 1024) {
    return input;
  }
  try {
    const cs = new CompressionStream("gzip");
    const readPromise = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    const writePromise = writer
      .write(input as unknown as BufferSource)
      .then(() => writer.close());
    const [compressedBuf] = await Promise.all([readPromise, writePromise]);
    return new Uint8Array(compressedBuf);
  } catch {
    return input;
  }
}

export async function maybeDecompressBytes(input: Uint8Array): Promise<Uint8Array> {
  if (
    input.byteLength >= 2 &&
    input[0] === 0x1f &&
    input[1] === 0x8b &&
    typeof DecompressionStream !== "undefined"
  ) {
    try {
      const ds = new DecompressionStream("gzip");
      const readPromise = new Response(ds.readable).arrayBuffer();
      const writer = ds.writable.getWriter();
      const writePromise = writer
        .write(input as unknown as BufferSource)
        .then(() => writer.close());
      const [decompressedBuf] = await Promise.all([readPromise, writePromise]);
      return new Uint8Array(decompressedBuf);
    } catch {
      return input;
    }
  }
  return input;
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const STAGING_SECRET_STORAGE_PREFIX = "sanctuary_staging_secret_v2_";
const STAGING_SECRET_HISTORY_PREFIX = "sanctuary_staging_secret_history_v1_";
const MAX_STAGING_SECRET_HISTORY = 8;
const KEYRING_ENVELOPE_PREFIX = "zkkr1$";
const KEYRING_WRAP_PBKDF2_ITERATIONS = 210_000;
const ROLLING_SYNC_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const inMemoryStagingSecrets = new Map<string, string>();
const inMemoryPreviousSecrets = new Map<string, string[]>();
const inMemoryWrappingKeys = new Map<string, Promise<CryptoKey>>();
const inFlightSecretSyncs = new Set<string>();
const inFlightSecretResolutions = new Map<string, Promise<string>>();
const syncedKeyringSecrets = new Map<string, string>();
let keyringTableUnavailable = false;
const derivedAesKeyCache = new Map<string, Promise<CryptoKey>>();

function isWrappedKeyringEnvelope(val: string): boolean {
  return typeof val === "string" && val.startsWith(KEYRING_ENVELOPE_PREFIX);
}

function isValidPlainStagingSecret(val: unknown): val is string {
  return (
    typeof val === "string" &&
    val.trim().length >= 32 &&
    !val.trim().startsWith(KEYRING_ENVELOPE_PREFIX) &&
    !val.trim().startsWith("{")
  );
}

export function getPreviousStagingVaultSecrets(userId: string): string[] {
  const cleanUid = String(userId || "").trim();
  if (!cleanUid) return [];
  const active = (
    inMemoryStagingSecrets.get(cleanUid) ||
    (typeof localStorage !== "undefined"
      ? localStorage.getItem(`${STAGING_SECRET_STORAGE_PREFIX}${cleanUid}`) || ""
      : "")
  ).trim();

  const merged: string[] = [];
  const pushUnique = (candidate: unknown) => {
    if (!isValidPlainStagingSecret(candidate)) return;
    const clean = candidate.trim();
    if (clean === active || merged.includes(clean)) return;
    merged.push(clean);
  };

  for (const item of inMemoryPreviousSecrets.get(cleanUid) || []) {
    pushUnique(item);
  }
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(`${STAGING_SECRET_HISTORY_PREFIX}${cleanUid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) pushUnique(item);
        }
      }
    } catch {}
  }
  return merged.slice(0, MAX_STAGING_SECRET_HISTORY);
}

export function archivePreviousStagingVaultSecret(
  userId: string,
  oldSecretsInput: string | string[] | null | undefined,
  activeSecret?: string | null
): string[] {
  const cleanUid = String(userId || "").trim();
  if (!cleanUid) return [];
  const cleanActive = String(
    activeSecret ??
      inMemoryStagingSecrets.get(cleanUid) ??
      (typeof localStorage !== "undefined"
        ? localStorage.getItem(`${STAGING_SECRET_STORAGE_PREFIX}${cleanUid}`) || ""
        : "")
  ).trim();

  const candidates = Array.isArray(oldSecretsInput)
    ? oldSecretsInput
    : oldSecretsInput
      ? [oldSecretsInput]
      : [];
  const existing = getPreviousStagingVaultSecrets(cleanUid);
  const next: string[] = [];
  const pushUnique = (val: unknown) => {
    if (!isValidPlainStagingSecret(val)) return;
    const clean = val.trim();
    if (clean === cleanActive || next.includes(clean)) return;
    next.push(clean);
  };

  for (const c of candidates) pushUnique(c);
  for (const e of existing) pushUnique(e);

  const bounded = next.slice(0, MAX_STAGING_SECRET_HISTORY);
  inMemoryPreviousSecrets.set(cleanUid, bounded);
  if (typeof localStorage !== "undefined") {
    try {
      if (bounded.length > 0) {
        localStorage.setItem(
          `${STAGING_SECRET_HISTORY_PREFIX}${cleanUid}`,
          JSON.stringify(bounded)
        );
      } else {
        localStorage.removeItem(`${STAGING_SECRET_HISTORY_PREFIX}${cleanUid}`);
      }
    } catch {}
  }
  return bounded;
}

function setActiveStagingSecretPreservingHistory(
  userId: string,
  nextSecret: string,
  additionalPriorSecrets?: string[]
): void {
  const cleanUid = String(userId || "").trim();
  const cleanNext = String(nextSecret || "").trim();
  if (!cleanUid || !isValidPlainStagingSecret(cleanNext)) return;

  const priorCandidates: string[] = [];
  const memPrev = inMemoryStagingSecrets.get(cleanUid);
  if (isValidPlainStagingSecret(memPrev) && memPrev.trim() !== cleanNext) {
    priorCandidates.push(memPrev.trim());
  }
  if (typeof localStorage !== "undefined") {
    try {
      const storedPrev = localStorage.getItem(`${STAGING_SECRET_STORAGE_PREFIX}${cleanUid}`);
      if (isValidPlainStagingSecret(storedPrev) && storedPrev.trim() !== cleanNext) {
        priorCandidates.push(storedPrev.trim());
      }
    } catch {}
  }
  if (Array.isArray(additionalPriorSecrets)) {
    for (const p of additionalPriorSecrets) {
      if (isValidPlainStagingSecret(p) && p.trim() !== cleanNext) {
        priorCandidates.push(p.trim());
      }
    }
  }

  inMemoryStagingSecrets.set(cleanUid, cleanNext);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${STAGING_SECRET_STORAGE_PREFIX}${cleanUid}`, cleanNext);
    } catch {}
  }
  if (priorCandidates.length > 0 || (inMemoryPreviousSecrets.get(cleanUid)?.length ?? 0) > 0) {
    archivePreviousStagingVaultSecret(cleanUid, priorCandidates, cleanNext);
  }
}

/**
 * Rotates the user's active Zero-PII staging/relink master secret to a fresh 256-bit
 * CSPRNG key (or caller-supplied 256-bit key) while non-destructively preserving the
 * outgoing key inside the local + client-wrapped cloud keyring history ring so existing
 * severed Spoke Relink commitments and in-flight E2EE staging rows remain recoverable.
 */
export async function rotateStagingVaultSecret(
  userId: string,
  explicitNextSecret?: string
): Promise<{ activeSecret: string; previousSecrets: string[] }> {
  const cleanUid = String(userId || "").trim();
  if (!cleanUid) {
    throw new Error("Cannot rotate staging secret without an authenticated user ID.");
  }
  const current = await resolveStagingVaultSecret(cleanUid).catch(() => "");
  const nextSecret =
    explicitNextSecret && isValidPlainStagingSecret(explicitNextSecret)
      ? explicitNextSecret.trim()
      : generateRandom256BitHex();
  setActiveStagingSecretPreservingHistory(
    cleanUid,
    nextSecret,
    current ? [current] : undefined
  );
  syncedKeyringSecrets.delete(cleanUid);
  syncStagingSecretToKeyring(cleanUid, nextSecret);
  return {
    activeSecret: nextSecret,
    previousSecrets: getPreviousStagingVaultSecrets(cleanUid),
  };
}

async function deriveLocalKeyringWrappingKey(
  userId: string,
  rawSecretInput: string
): Promise<CryptoKey> {
  const cleanUid = String(userId || "").trim().toLowerCase();
  const enc = new TextEncoder();
  const saltDigest = await window.crypto.subtle.digest(
    "SHA-256",
    enc.encode(`SanctuaryOS-ClientOnly-KeyringWrap-v1:${cleanUid}`)
  );
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(`SanctuaryOS-LocalKeyringPass-v1:${rawSecretInput}`),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltDigest,
      iterations: KEYRING_WRAP_PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function wrapSecretForCloudKeyring(
  userId: string,
  plainSecret: string,
  wrapKey: CryptoKey,
  previousSecrets?: string[]
): Promise<string> {
  const cleanUid = String(userId || "").trim().toLowerCase();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const aad = new TextEncoder().encode(`zkkr1:${cleanUid}`);
  const cleanPrev = (previousSecrets ?? getPreviousStagingVaultSecrets(userId))
    .filter((s) => isValidPlainStagingSecret(s) && s.trim() !== plainSecret.trim())
    .slice(0, MAX_STAGING_SECRET_HISTORY);
  const serialized =
    cleanPrev.length > 0
      ? JSON.stringify({
          v: 2,
          active: plainSecret.trim(),
          previous: cleanPrev,
        })
      : plainSecret.trim();
  const pt = new TextEncoder().encode(serialized);
  const ctBuf = await window.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv as unknown as BufferSource,
      additionalData: aad as unknown as BufferSource,
    },
    wrapKey,
    pt as unknown as BufferSource
  );
  return `${KEYRING_ENVELOPE_PREFIX}${bytesToBase64(iv)}$${bytesToBase64(new Uint8Array(ctBuf))}`;
}

async function unwrapSecretFromCloudKeyring(
  userId: string,
  envelope: string,
  wrapKey: CryptoKey
): Promise<{ active: string; previous: string[] } | null> {
  if (!isWrappedKeyringEnvelope(envelope)) return null;
  const body = envelope.slice(KEYRING_ENVELOPE_PREFIX.length);
  const sepIdx = body.indexOf("$");
  if (sepIdx <= 0) return null;
  try {
    const iv = base64ToBytes(body.slice(0, sepIdx));
    const ct = base64ToBytes(body.slice(sepIdx + 1));
    const cleanUid = String(userId || "").trim().toLowerCase();
    const aad = new TextEncoder().encode(`zkkr1:${cleanUid}`);
    const ptBuf = await window.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv as unknown as BufferSource,
        additionalData: aad as unknown as BufferSource,
      },
      wrapKey,
      ct as unknown as BufferSource
    );
    const decoded = new TextDecoder().decode(ptBuf).trim();
    if (decoded.startsWith("{")) {
      const parsed = JSON.parse(decoded);
      const active = typeof parsed?.active === "string" ? parsed.active.trim() : "";
      if (isValidPlainStagingSecret(active)) {
        const previous = Array.isArray(parsed?.previous)
          ? parsed.previous
              .filter((p: unknown) => isValidPlainStagingSecret(p) && p.trim() !== active)
              .map((p: string) => p.trim())
              .slice(0, MAX_STAGING_SECRET_HISTORY)
          : [];
        return { active, previous };
      }
      return null;
    }
    return isValidPlainStagingSecret(decoded) ? { active: decoded, previous: [] } : null;
  } catch {
    return null;
  }
}

/**
 * Primes the client-only AES-256-GCM wrapping key from the user's raw password or
 * 256-bit Sovereign Recovery Key (never sent to GoTrue/Supabase) and immediately
 * seals or migrates `user_encrypted_keyrings` so plaintext secrets never rest in Postgres.
 */
export async function primeKeyringWrappingSecret(
  userId: string,
  rawPasswordOrSovereignKey: string
): Promise<void> {
  const cleanUid = String(userId || "").trim();
  const cleanPass = String(rawPasswordOrSovereignKey || "").trim();
  if (!cleanUid || cleanPass.length < 8) return;
  const keyPromise = deriveLocalKeyringWrappingKey(cleanUid, cleanPass);
  inMemoryWrappingKeys.set(cleanUid, keyPromise);
  try {
    await keyPromise;
    syncedKeyringSecrets.delete(cleanUid);
    const resolved = await resolveStagingVaultSecret(cleanUid, undefined, true);
    if (resolved && resolved.length >= 32) {
      syncStagingSecretToKeyring(cleanUid, resolved);
    }
  } catch {
    // Non-fatal; local secret cache remains active
  }
}

export function clearLocalStagingSecrets(userId?: string): void {
  if (userId) {
    inMemoryStagingSecrets.delete(userId);
    inMemoryPreviousSecrets.delete(userId);
    inMemoryWrappingKeys.delete(userId);
    syncedKeyringSecrets.delete(userId);
    try {
      localStorage.removeItem(`${STAGING_SECRET_STORAGE_PREFIX}${userId}`);
      localStorage.removeItem(`${STAGING_SECRET_HISTORY_PREFIX}${userId}`);
    } catch {}
    return;
  }
  inMemoryStagingSecrets.clear();
  inMemoryPreviousSecrets.clear();
  inMemoryWrappingKeys.clear();
  syncedKeyringSecrets.clear();
  derivedAesKeyCache.clear();
  try {
    if (typeof localStorage !== "undefined") {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith(STAGING_SECRET_STORAGE_PREFIX) ||
            k.startsWith(STAGING_SECRET_HISTORY_PREFIX))
        ) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        localStorage.removeItem(k);
      }
    }
  } catch {}
}

function generateRandom256BitHex(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function captureUrlFragmentStagingSecret(userId: string): string | null {
  if (typeof window === "undefined" || !window.location?.hash) return null;
  const rawHash = window.location.hash.replace(/^#/, "");
  if (!rawHash) return null;
  const params = new URLSearchParams(rawHash);
  const fragmentSecret = (params.get("k") || params.get("staging_secret") || "").trim();
  if (!fragmentSecret || fragmentSecret.length < 32 || !/^[A-Za-z0-9_-]+$/.test(fragmentSecret)) {
    return null;
  }
  setActiveStagingSecretPreservingHistory(userId, fragmentSecret);
  try {
    params.delete("k");
    params.delete("staging_secret");
    const remaining = params.toString();
    const cleanUrl = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ""}`;
    window.history.replaceState(null, "", cleanUrl);
  } catch {}
  return fragmentSecret;
}

/**
 * Resolves high-entropy 256-bit secret material for Zero-PII staging encryption and token derivation.
 * Never embeds secret material into JWT `user_metadata`. Secret material is resolved from:
 * 1. Pairing QR/link URL fragment `#k=<secret>` (never transmitted in HTTP requests or public rows)
 * 2. In-memory or local device cache (`localStorage`), with automatic migration/removal of legacy JWT metadata
 * 3. Private RLS-isolated `user_encrypted_keyrings` table on Hub DB (`auth.uid() = user_id`), or fresh CSPRNG 256-bit secret.
 */
export async function resolveStagingVaultSecret(
  userId: string,
  explicitSecret?: string,
  forceCloudRefresh = false
): Promise<string> {
  if (!userId) {
    throw new Error("Cannot derive staging secret without an authenticated user ID.");
  }

  if (explicitSecret && explicitSecret.trim().length >= 32) {
    const clean = explicitSecret.trim();
    setActiveStagingSecretPreservingHistory(userId, clean);
    syncStagingSecretToKeyring(userId, clean);
    return clean;
  }

  const fromFragment = captureUrlFragmentStagingSecret(userId);
  if (fromFragment) {
    inMemoryStagingSecrets.set(userId, fromFragment);
    syncStagingSecretToKeyring(userId, fromFragment);
    return fromFragment;
  }

  if (!forceCloudRefresh) {
    const cachedMem = inMemoryStagingSecrets.get(userId);
    if (cachedMem && cachedMem.length >= 32) {
      return cachedMem;
    }
  }

  const existingResolution = inFlightSecretResolutions.get(userId);
  if (existingResolution) {
    return existingResolution;
  }

  const resolutionPromise = (async (): Promise<string> => {
    const canSyncCloud =
      (typeof navigator === "undefined" || navigator.onLine) &&
      (typeof localStorage === "undefined" ||
        localStorage.getItem("sanctuary_local_only") !== "true") &&
      !keyringTableUnavailable;

    let keyringSecret = "";
    let legacyJwtSecret = "";
    try {
      const storeSession = useStore.getState()?.session;
      if (storeSession?.user?.id === userId) {
        const candidate = storeSession.user?.user_metadata?.staging_vault_secret_v2;
        if (typeof candidate === "string" && candidate.trim().length >= 32) {
          legacyJwtSecret = candidate.trim();
        }
      }

      if (canSyncCloud) {
        const { data: krRow, error: krErr } = await supabaseAuth
          .from("user_encrypted_keyrings")
          .select("staging_secret_v2")
          .eq("user_id", userId)
          .maybeSingle();

        if (krErr) {
          if (krErr.code === "PGRST205" || krErr.code === "42P01") {
            keyringTableUnavailable = true;
          }
        } else if (
          krRow &&
          typeof (krRow as any).staging_secret_v2 === "string" &&
          (krRow as any).staging_secret_v2.trim().length >= 32
        ) {
          const rawStored = (krRow as any).staging_secret_v2.trim();
          if (isWrappedKeyringEnvelope(rawStored)) {
            const wrapKeyPromise = inMemoryWrappingKeys.get(userId);
            if (wrapKeyPromise) {
              try {
                const wrapKey = await wrapKeyPromise;
                const unwrapped = await unwrapSecretFromCloudKeyring(
                  userId,
                  rawStored,
                  wrapKey
                );
                if (unwrapped?.active) {
                  keyringSecret = unwrapped.active;
                  if (unwrapped.previous.length > 0) {
                    archivePreviousStagingVaultSecret(
                      userId,
                      unwrapped.previous,
                      unwrapped.active
                    );
                  }
                  syncedKeyringSecrets.set(userId, unwrapped.active);
                }
              } catch {}
            }
          } else {
            // Legacy plaintext keyring row: read once for seamless continuity and re-seal when wrapping key is primed
            keyringSecret = rawStored;
          }
        }
      }

      if (!keyringSecret && !legacyJwtSecret) {
        const { data } = await supabaseAuth.auth.getSession();
        if (data?.session?.user?.id === userId) {
          const candidate = data.session.user?.user_metadata?.staging_vault_secret_v2;
          if (typeof candidate === "string" && candidate.trim().length >= 32) {
            legacyJwtSecret = candidate.trim();
          }
        }
      }
    } catch {}

    const cloudSecret = keyringSecret || legacyJwtSecret;
    if (cloudSecret) {
      const priorHistoryCount = getPreviousStagingVaultSecrets(userId).length;
      setActiveStagingSecretPreservingHistory(userId, cloudSecret);
      const nextHistoryCount = getPreviousStagingVaultSecrets(userId).length;
      // Seal legacy JWT, legacy plaintext DB secret, or newly merged local history into a zkkr1$ client-wrapped envelope
      if (
        legacyJwtSecret ||
        !keyringSecret ||
        nextHistoryCount > priorHistoryCount ||
        syncedKeyringSecrets.get(userId) !== cloudSecret
      ) {
        if (nextHistoryCount > priorHistoryCount) {
          syncedKeyringSecrets.delete(userId);
        }
        syncStagingSecretToKeyring(userId, cloudSecret, Boolean(legacyJwtSecret));
      }
      return cloudSecret;
    }

    try {
      const localSecret = (localStorage.getItem(`${STAGING_SECRET_STORAGE_PREFIX}${userId}`) || "").trim();
      if (localSecret.length >= 32 && !isWrappedKeyringEnvelope(localSecret)) {
        inMemoryStagingSecrets.set(userId, localSecret);
        syncStagingSecretToKeyring(userId, localSecret);
        return localSecret;
      }
    } catch {}

    const generated = generateRandom256BitHex();
    inMemoryStagingSecrets.set(userId, generated);
    try {
      localStorage.setItem(`${STAGING_SECRET_STORAGE_PREFIX}${userId}`, generated);
    } catch {}
    // Never overwrite an existing wrapped cloud keyring if this device simply hasn't unlocked it yet
    if (!syncedKeyringSecrets.has(userId)) {
      syncStagingSecretToKeyring(userId, generated, false, true);
    }
    return generated;
  })();

  inFlightSecretResolutions.set(userId, resolutionPromise);
  try {
    return await resolutionPromise;
  } finally {
    inFlightSecretResolutions.delete(userId);
  }
}

function syncStagingSecretToKeyring(
  userId: string,
  secret: string,
  scrubLegacyJwtMetadata = false,
  skipOverwriteIfExistingWrapped = false
): void {
  if (!userId || !secret || isWrappedKeyringEnvelope(secret) || inFlightSecretSyncs.has(userId)) {
    return;
  }
  if (keyringTableUnavailable) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  if (
    typeof localStorage !== "undefined" &&
    localStorage.getItem("sanctuary_local_only") === "true"
  ) {
    return;
  }
  const wrapKeyPromise = inMemoryWrappingKeys.get(userId);
  // Zero-PII Hardgate: NEVER upload plaintext `staging_secret_v2` to Supabase.
  // Cloud keyring persistence only runs when a client-only wrapping key is primed in memory.
  if (!wrapKeyPromise && !scrubLegacyJwtMetadata) {
    return;
  }
  if (syncedKeyringSecrets.get(userId) === secret && !scrubLegacyJwtMetadata) {
    return;
  }
  inFlightSecretSyncs.add(userId);
  (async () => {
    try {
      if (wrapKeyPromise && syncedKeyringSecrets.get(userId) !== secret) {
        if (skipOverwriteIfExistingWrapped) {
          const { data: existingRow } = await supabaseAuth
            .from("user_encrypted_keyrings")
            .select("staging_secret_v2")
            .eq("user_id", userId)
            .maybeSingle();
          if (
            existingRow &&
            isWrappedKeyringEnvelope(String((existingRow as any).staging_secret_v2 || ""))
          ) {
            return;
          }
        }
        const wrapKey = await wrapKeyPromise;
        const sealedEnvelope = await wrapSecretForCloudKeyring(userId, secret, wrapKey);
        const { error: upsertErr } = await supabaseAuth
          .from("user_encrypted_keyrings")
          .upsert({
            user_id: userId,
            staging_secret_v2: sealedEnvelope,
            updated_at: new Date().toISOString(),
          });
        if (upsertErr) {
          const msg = String(upsertErr.message || "");
          if (
            upsertErr.code === "PGRST205" ||
            upsertErr.code === "42P01" ||
            (upsertErr as any).status === 404 ||
            msg.includes("404")
          ) {
            keyringTableUnavailable = true;
          }
        } else {
          syncedKeyringSecrets.set(userId, secret);
        }
      }
      const { data } = await supabaseAuth.auth.getSession();
      if (
        (scrubLegacyJwtMetadata ||
          data?.session?.user?.user_metadata?.staging_vault_secret_v2 !== undefined) &&
        data?.session?.user?.id === userId &&
        data.session.user?.user_metadata?.staging_vault_secret_v2 !== null
      ) {
        // Strip secret material out of JWT raw_user_meta_data so bearer tokens carry zero E2EE secrets
        await supabaseAuth.auth.updateUser({
          data: { staging_vault_secret_v2: null },
        });
      }
    } catch {
      // Non-fatal; secret remains in volatile/local storage and URL pairing fragment
    } finally {
      inFlightSecretSyncs.delete(userId);
    }
  })();
}

export async function buildStagingPairingUrl(baseUrl: string, userId: string): Promise<string> {
  const secret = await resolveStagingVaultSecret(userId);
  const trimmed = baseUrl.replace(/#.*$/, "");
  return `${trimmed}#k=${encodeURIComponent(secret)}`;
}

async function sha256HexUtf8(raw: string): Promise<string> {
  const encoded = new TextEncoder().encode(raw);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface SpokeRelinkOptions {
  spokeScope?: string;
  spokeProfileId?: string;
  explicitSecret?: string;
}

export interface SpokeRelinkLedgerEntry {
  scope: string;
  host: string;
  label: string;
  workspaceId?: string;
  spokeProfileId?: string;
  commitmentFingerprint?: string;
  lastSyncedAt: string;
}

const SPOKE_RELINK_LEDGER_PREFIX = "sanctuary_spoke_relink_ledger_v1:";

/**
 * Normalizes a Spoke's immutable identity into a canonical domain separator
 * (preferring the Spoke's lowercase HTTPS origin so renames or Hub detachment
 * never invalidate the user's isolated per-Spoke relink secret).
 */
export function normalizeSpokeRelinkScope(rawScope?: string | null): string {
  const trimmed = String(rawScope || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}`;
    } catch {
      return trimmed.replace(/\/+$/, "").toLowerCase();
    }
  }
  const clean = trimmed.toLowerCase().replace(/^workspace:/, "");
  return clean ? `workspace:${clean}` : "";
}

export function extractSpokeRelinkHost(rawScope?: string | null): string {
  const norm = normalizeSpokeRelinkScope(rawScope);
  if (!norm) return "";
  if (norm.startsWith("http://") || norm.startsWith("https://")) {
    try {
      return new URL(norm).host.toLowerCase();
    } catch {
      return norm.replace(/^https?:\/\//i, "");
    }
  }
  return norm.replace(/^workspace:/, "");
}

export function readSpokeRelinkLedger(userId: string): SpokeRelinkLedgerEntry[] {
  const cleanUid = String(userId || "").trim().toLowerCase();
  if (!cleanUid || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${SPOKE_RELINK_LEDGER_PREFIX}${cleanUid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.scope === "string" && item.scope.trim().length > 0)
      .map((item) => ({
        scope: normalizeSpokeRelinkScope(item.scope),
        host: String(item.host || extractSpokeRelinkHost(item.scope)),
        label: String(item.label || item.host || item.workspaceId || item.scope),
        workspaceId: item.workspaceId ? String(item.workspaceId) : undefined,
        spokeProfileId:
          typeof item.spokeProfileId === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            item.spokeProfileId.trim()
          )
            ? item.spokeProfileId.trim().toLowerCase()
            : undefined,
        commitmentFingerprint:
          typeof item.commitmentFingerprint === "string" &&
          /^[0-9a-f]{16,64}$/i.test(item.commitmentFingerprint.trim())
            ? item.commitmentFingerprint.trim().toLowerCase().slice(0, 16)
            : undefined,
        lastSyncedAt: String(item.lastSyncedAt || new Date().toISOString()),
      }));
  } catch {
    return [];
  }
}

/**
 * Records a Zero-PII local directory entry of every Spoke whose relink commitment
 * has been synced (never storing any secret material) so Citizens & Masons can still
 * identify and derive an offline Spoke's isolated token even if it leaves the Hub.
 */
export function recordSpokeRelinkLedgerEntry(
  userId: string,
  entry: {
    scope: string;
    label?: string;
    workspaceId?: string;
    spokeProfileId?: string;
    commitmentFingerprint?: string;
  }
): void {
  const cleanUid = String(userId || "").trim().toLowerCase();
  const normScope = normalizeSpokeRelinkScope(entry?.scope);
  if (!cleanUid || !normScope || typeof localStorage === "undefined") return;
  try {
    const existing = readSpokeRelinkLedger(cleanUid);
    const prevMatch = existing.find((it) => it.scope === normScope);
    const host = extractSpokeRelinkHost(normScope);
    const cleanSpokePid =
      typeof entry.spokeProfileId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        entry.spokeProfileId.trim()
      )
        ? entry.spokeProfileId.trim().toLowerCase()
        : prevMatch?.spokeProfileId;
    const cleanCommitFp =
      typeof entry.commitmentFingerprint === "string" &&
      /^[0-9a-f]{16,64}$/i.test(entry.commitmentFingerprint.trim())
        ? entry.commitmentFingerprint.trim().toLowerCase().slice(0, 16)
        : prevMatch?.commitmentFingerprint;
    const nextEntry: SpokeRelinkLedgerEntry = {
      scope: normScope,
      host,
      label:
        String(entry.label || "").trim() ||
        prevMatch?.label ||
        host ||
        String(entry.workspaceId || normScope),
      workspaceId: entry.workspaceId
        ? String(entry.workspaceId).trim()
        : prevMatch?.workspaceId,
      ...(cleanSpokePid ? { spokeProfileId: cleanSpokePid } : {}),
      ...(cleanCommitFp ? { commitmentFingerprint: cleanCommitFp } : {}),
      lastSyncedAt: new Date().toISOString(),
    };
    const filtered = existing.filter((it) => it.scope !== normScope);
    const updated = [nextEntry, ...filtered].slice(0, 64);
    localStorage.setItem(`${SPOKE_RELINK_LEDGER_PREFIX}${cleanUid}`, JSON.stringify(updated));
  } catch {
    // Non-fatal in private/quota-limited storage
  }
}

function resolveRelinkOptions(
  arg2?: string | SpokeRelinkOptions,
  arg3?: string
): SpokeRelinkOptions {
  if (arg2 && typeof arg2 === "object") {
    return {
      spokeScope: arg2.spokeScope,
      spokeProfileId: arg2.spokeProfileId,
      explicitSecret: arg2.explicitSecret,
    };
  }
  if (typeof arg2 === "string" && arg2.trim()) {
    const trimmed = arg2.trim();
    if (/^https?:\/\//i.test(trimmed) || trimmed.toLowerCase().startsWith("workspace:")) {
      return { spokeScope: trimmed, explicitSecret: arg3 };
    }
    return { explicitSecret: trimmed, spokeScope: arg3 };
  }
  return { spokeScope: arg3 };
}

function resolveEffectiveSpokeProfileUuidForRelink(
  hubUserId: string,
  opts: SpokeRelinkOptions
): string {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (opts.spokeProfileId && uuidRegex.test(opts.spokeProfileId.trim())) {
    return opts.spokeProfileId.trim().toLowerCase();
  }
  const normScope = normalizeSpokeRelinkScope(opts.spokeScope);
  if (normScope) {
    const ledgerMatch = readSpokeRelinkLedger(hubUserId).find(
      (entry) => entry.scope === normScope && entry.spokeProfileId && uuidRegex.test(entry.spokeProfileId)
    );
    if (ledgerMatch?.spokeProfileId) {
      return ledgerMatch.spokeProfileId.trim().toLowerCase();
    }
    const cachedPid = getCachedSpokeProfileId(hubUserId, normScope);
    if (cachedPid && uuidRegex.test(cachedPid)) {
      return cachedPid.trim().toLowerCase();
    }
  }
  const activeCachedPid = getCachedSpokeProfileId(hubUserId);
  if (!normScope && activeCachedPid && uuidRegex.test(activeCachedPid)) {
    return activeCachedPid.trim().toLowerCase();
  }
  if (isStandaloneOrExternalActive()) {
    return String(hubUserId || "").trim().toLowerCase();
  }
  throw new Error(
    "This Spoke's isolated profile UUID has not been synced on this device yet. Switch into the Spoke workspace once while signed in, then retry."
  );
}

/**
 * Per-Spoke domain-separated Relink Claim Secret derived from the user's private
 * `staging_vault_secret_v2` AND the target Spoke's canonical scope (`spokeScope`).
 * Sharing a Cut-the-Cord token with Spoke A reveals zero information about Spoke B,
 * Spoke C, or the user's Hub staging encryption secret.
 */
export async function deriveSpokeRelinkSecret(
  userId: string,
  optionsOrSecret?: string | SpokeRelinkOptions,
  spokeScopeOverride?: string
): Promise<string> {
  const cleanUid = String(userId || "").trim().toLowerCase();
  if (!cleanUid) {
    throw new Error("Cannot derive Spoke Relink Secret without a System ID.");
  }
  const { spokeScope, explicitSecret } = resolveRelinkOptions(
    optionsOrSecret,
    spokeScopeOverride
  );
  const masterSecret = await resolveStagingVaultSecret(userId, explicitSecret);
  const normScope = normalizeSpokeRelinkScope(spokeScope);
  if (normScope) {
    return sha256HexUtf8(
      `sanctuary_spoke_relink_secret_v2:${cleanUid}:${normScope}:${masterSecret}`
    );
  }
  return sha256HexUtf8(`sanctuary_spoke_relink_secret_v1:${cleanUid}:${masterSecret}`);
}

/**
 * Publicly non-invertible SHA-256 commitment hash registered in
 * `sanctuary_internal.spoke_relink_commitments` while federated.
 * Matches PostgreSQL `relink_spoke_profile_uuid` byte-for-byte.
 */
export async function deriveSpokeRelinkCommitmentHash(
  userId: string,
  optionsOrSecret?: string | SpokeRelinkOptions,
  spokeScopeOverride?: string
): Promise<string> {
  const resolvedOpts = resolveRelinkOptions(optionsOrSecret, spokeScopeOverride);
  const targetSpokeProfileUid = resolveEffectiveSpokeProfileUuidForRelink(userId, resolvedOpts);
  const claimSecret = await deriveSpokeRelinkSecret(
    userId,
    resolvedOpts
  );
  return sha256HexUtf8(`sanctuary_spoke_relink_v1:${targetSpokeProfileUid}:${claimSecret}`);
}

export async function buildSpokeRelinkToken(
  userId: string,
  optionsOrSecret?: string | SpokeRelinkOptions,
  spokeScopeOverride?: string
): Promise<string> {
  const resolvedOpts = resolveRelinkOptions(optionsOrSecret, spokeScopeOverride);
  if (!resolvedOpts.explicitSecret) {
    const candidates = await buildSpokeRelinkTokenCandidates(userId, resolvedOpts);
    return candidates.primaryToken;
  }
  const targetSpokeProfileUid = resolveEffectiveSpokeProfileUuidForRelink(userId, resolvedOpts);
  const claimSecret = await deriveSpokeRelinkSecret(
    userId,
    resolvedOpts
  );
  return `SRK1.${targetSpokeProfileUid}.${claimSecret}`;
}

/**
 * Builds the primary `SRK1` Spoke Relink Token from the active secret plus any distinct
 * historical fallback tokens from rotated `staging_vault_secret_v2` entries preserved in
 * the user's keyring ring (ensuring already-severed Spokes remain claimable after key rotation).
 */
export async function buildSpokeRelinkTokenCandidates(
  userId: string,
  optionsOrSecret?: string | SpokeRelinkOptions,
  spokeScopeOverride?: string
): Promise<{
  primaryToken: string;
  fallbackTokens: string[];
  allTokens: string[];
  matchedFingerprintToken: string | null;
}> {
  const resolvedOpts = resolveRelinkOptions(optionsOrSecret, spokeScopeOverride);
  const targetSpokeProfileUid = resolveEffectiveSpokeProfileUuidForRelink(userId, resolvedOpts);
  const activeSecret = await resolveStagingVaultSecret(userId, resolvedOpts.explicitSecret);
  const priorSecrets = resolvedOpts.explicitSecret
    ? []
    : getPreviousStagingVaultSecrets(userId);
  const normScope = normalizeSpokeRelinkScope(resolvedOpts.spokeScope);
  const ledgerEntry = normScope
    ? readSpokeRelinkLedger(userId).find((it) => it.scope === normScope)
    : undefined;
  const targetCommitFp = ledgerEntry?.commitmentFingerprint || "";

  const allTokens: string[] = [];
  let matchedFingerprintToken: string | null = null;

  for (const secretCandidate of [activeSecret, ...priorSecrets]) {
    const claimSecret = await deriveSpokeRelinkSecret(userId, {
      ...resolvedOpts,
      explicitSecret: secretCandidate,
    });
    const token = `SRK1.${targetSpokeProfileUid}.${claimSecret}`;
    if (!allTokens.includes(token)) {
      allTokens.push(token);
      if (targetCommitFp && !matchedFingerprintToken) {
        const commitHash = await sha256HexUtf8(
          `sanctuary_spoke_relink_v1:${targetSpokeProfileUid}:${claimSecret}`
        );
        if (commitHash.slice(0, 16).toLowerCase() === targetCommitFp.toLowerCase()) {
          matchedFingerprintToken = token;
        }
      }
    }
  }

  const primaryToken = matchedFingerprintToken || allTokens[0];
  const fallbackTokens = allTokens.filter((tok) => tok !== primaryToken);
  return {
    primaryToken,
    fallbackTokens,
    allTokens: [primaryToken, ...fallbackTokens],
    matchedFingerprintToken,
  };
}

export function parseSpokeRelinkToken(
  rawToken: string
): { legacyUuid: string; claimSecret: string } | null {
  const trimmed = String(rawToken || "").trim();
  if (!trimmed) return null;
  const withoutPrefix = trimmed.replace(/^SRK1\./i, "");
  const dotIdx = withoutPrefix.indexOf(".");
  if (dotIdx <= 0) return null;
  const legacyUuid = withoutPrefix.slice(0, dotIdx).trim().toLowerCase();
  const claimSecret = withoutPrefix.slice(dotIdx + 1).trim();
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(legacyUuid) || claimSecret.length < 32) {
    return null;
  }
  return { legacyUuid, claimSecret };
}

export interface EncryptedSupporterVaultPayload {
  version: 1;
  syncedAt: string;
  follows: any[];
  supporters: any[];
  spokeSupporters?: any[];
  removedFollowKeys?: Record<string, number>;
  removedSupporterKeys?: Record<string, number>;
}

export async function deriveUserSupporterVaultToken(
  userId: string,
  email?: string,
  explicitSecret?: string
): Promise<string> {
  const secret = await resolveStagingVaultSecret(userId, explicitSecret);
  return sha256HexUtf8(
    `sanctuary_supporter_vault_v1:${userId}:${(email || "").trim().toLowerCase()}:${secret}`
  );
}

export async function pushEncryptedSupporterVault(
  vaultPayload: EncryptedSupporterVaultPayload,
  session: any
): Promise<boolean> {
  if (!session?.user?.id) return false;
  if (typeof localStorage !== "undefined" && localStorage.getItem("sanctuary_local_only") === "true") {
    return false;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  try {
    const supporterToken = await deriveUserSupporterVaultToken(
      session.user.id,
      session.user.email
    );
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesGcmKey(session.user.id, session.user.email, salt);

    const rawPlaintext = new TextEncoder().encode(JSON.stringify(vaultPayload));
    const plaintext = await maybeCompressBytes(rawPlaintext);
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as unknown as BufferSource },
      key,
      plaintext as unknown as BufferSource
    );

    const client = supabaseAuth || supabase;
    await client
      .from("citizen_staging_queue")
      .delete()
      .eq("user_token", supporterToken);

    const { error } = await client.from("citizen_staging_queue").insert([
      {
        user_token: supporterToken,
        payload_type: "supporter_vault_sync",
        encrypted_payload: bytesToBase64(new Uint8Array(ciphertext)),
        iv: bytesToBase64(iv),
        salt: bytesToBase64(salt),
        item_count: 0,
        expires_at: new Date(Date.now() + ROLLING_SYNC_TTL_MS).toISOString(),
      },
    ]);
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn("Failed to push encrypted Zero-PII Supporter Vault:", err);
    return false;
  }
}

export async function pullEncryptedSupporterVault(
  session: any
): Promise<EncryptedSupporterVaultPayload | null> {
  if (!session?.user?.id) return null;
  if (typeof localStorage !== "undefined" && localStorage.getItem("sanctuary_local_only") === "true") {
    return null;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const supporterToken = await deriveUserSupporterVaultToken(
      session.user.id,
      session.user.email
    );
    const client = supabaseAuth || supabase;
    const { data, error } = await client
      .from("citizen_staging_queue")
      .select("encrypted_payload, iv, salt, created_at")
      .eq("user_token", supporterToken)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0];
    if (!row?.encrypted_payload || !row?.iv || !row?.salt) return null;

    const salt = base64ToBytes(row.salt);
    const iv = base64ToBytes(row.iv);
    const ciphertext = base64ToBytes(row.encrypted_payload);
    const decryptedBuffer = await decryptWithStagingKeyFallback(session.user.id, session.user.email, salt, iv, ciphertext);
    const decompressedBytes = await maybeDecompressBytes(new Uint8Array(decryptedBuffer));
    const parsed = JSON.parse(
      new TextDecoder().decode(decompressedBytes)
    ) as EncryptedSupporterVaultPayload;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch (err) {
    console.warn("Failed to decrypt Zero-PII Supporter Vault:", err);
    return null;
  }
}

export interface EncryptedNotificationSyncPayload {
  version: 1;
  updated_at: string;
  prefs_updated_at?: number;
  delivered_ids?: Record<string, number>;
  read_hub_ids?: Record<string, number>;
  dismissed_hub_ids?: Record<string, number>;
  dismissed_global_alerts?: Record<string, number>;
  prefs?: {
    os_enabled?: boolean;
    cross_workspace_enabled?: boolean;
    allowed_cross_spokes?: string[] | null;
    mod_alerts_bp_scope?: string;
    notify_author_only?: boolean;
    modes_global?: Record<string, string>;
    modes_by_spoke?: Record<string, Record<string, string>>;
    muted_spokes_by_category?: Record<string, string[]>;
    mason_alerts?: Record<string, Record<string, boolean>>;
  };
}

export async function deriveUserNotificationSyncToken(
  userId: string,
  email?: string,
  explicitSecret?: string
): Promise<string> {
  const secret = await resolveStagingVaultSecret(userId, explicitSecret);
  return sha256HexUtf8(
    `sanctuary_notif_sync_v1:${userId}:${(email || "").trim().toLowerCase()}:${secret}`
  );
}

export async function pushEncryptedNotificationSyncState(
  syncPayload: EncryptedNotificationSyncPayload,
  session: any
): Promise<boolean> {
  if (!session?.user?.id) return false;
  if (
    typeof localStorage !== "undefined" &&
    localStorage.getItem("sanctuary_local_only") === "true"
  ) {
    return false;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  try {
    const notifToken = await deriveUserNotificationSyncToken(
      session.user.id,
      session.user.email
    );
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesGcmKey(session.user.id, session.user.email, salt);

    const rawPlaintext = new TextEncoder().encode(JSON.stringify(syncPayload));
    const plaintext = await maybeCompressBytes(rawPlaintext);
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as unknown as BufferSource },
      key,
      plaintext as unknown as BufferSource
    );

    const client = supabaseAuth || supabase;
    const { data: insertedRows, error } = await client
      .from("citizen_staging_queue")
      .insert([
        {
          user_token: notifToken,
          payload_type: "notification_state_sync",
          encrypted_payload: bytesToBase64(new Uint8Array(ciphertext)),
          iv: bytesToBase64(iv),
          salt: bytesToBase64(salt),
          item_count: 0,
          expires_at: new Date(Date.now() + ROLLING_SYNC_TTL_MS).toISOString(),
        },
      ])
      .select("id");
    if (error) throw error;

    const insertedId = Array.isArray(insertedRows) ? insertedRows[0]?.id : undefined;
    if (insertedId) {
      await client
        .from("citizen_staging_queue")
        .delete()
        .eq("user_token", notifToken)
        .eq("payload_type", "notification_state_sync")
        .neq("id", insertedId);
    }
    return true;
  } catch (err) {
    console.warn("Failed to push Zero-PII notification sync state:", err);
    return false;
  }
}

export async function pullEncryptedNotificationSyncState(
  session: any
): Promise<EncryptedNotificationSyncPayload | null> {
  if (!session?.user?.id) return null;
  if (
    typeof localStorage !== "undefined" &&
    localStorage.getItem("sanctuary_local_only") === "true"
  ) {
    return null;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const notifToken = await deriveUserNotificationSyncToken(
      session.user.id,
      session.user.email
    );
    const client = supabaseAuth || supabase;
    const { data, error } = await client
      .from("citizen_staging_queue")
      .select("encrypted_payload, iv, salt, created_at")
      .eq("user_token", notifToken)
      .eq("payload_type", "notification_state_sync")
      .order("created_at", { ascending: false })
      .limit(1);

    if (error || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0];
    if (!row?.encrypted_payload || !row?.iv || !row?.salt) return null;

    const salt = base64ToBytes(row.salt);
    const iv = base64ToBytes(row.iv);
    const ciphertext = base64ToBytes(row.encrypted_payload);
    const decryptedBuffer = await decryptWithStagingKeyFallback(session.user.id, session.user.email, salt, iv, ciphertext);
    const decompressedBytes = await maybeDecompressBytes(new Uint8Array(decryptedBuffer));
    const parsed = JSON.parse(
      new TextDecoder().decode(decompressedBytes)
    ) as EncryptedNotificationSyncPayload;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch (err) {
    console.warn("Failed to pull Zero-PII notification sync state:", err);
    return null;
  }
}

export async function deriveUserStagingToken(
  userId: string,
  email?: string,
  explicitSecret?: string
): Promise<string> {
  const secret = await resolveStagingVaultSecret(userId, explicitSecret);
  const raw = `sanctuary_citizen_stage_v2:${userId}:${(email || "").trim().toLowerCase()}:${secret}`;
  const encoded = new TextEncoder().encode(raw);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  const hashArray = Array.from(new Uint8Array(digest));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function derivePushWakeupChannelTokens(
  userId: string,
  explicitSecret?: string
): Promise<{ stagingPushToken: string; companionPushToken: string }> {
  const secret = await resolveStagingVaultSecret(userId, explicitSecret);
  const [stagingPushToken, companionPushToken] = await Promise.all([
    sha256HexUtf8(`sanctuary_push_stage_wakeup_v2:${userId}:${secret}`),
    sha256HexUtf8(`sanctuary_push_companion_wakeup_v2:${userId}:${secret}`),
  ]);
  return { stagingPushToken, companionPushToken };
}

/**
 * Computes every blind staging lookup token owned by this Citizen on-device so
 * 1-Click Account Shredding can purge all E2EE queue rows across Hub and Spokes
 * before destroying local keys.
 */
export async function collectAllCitizenStagingTokens(
  userId: string,
  email?: string
): Promise<string[]> {
  if (!userId) return [];
  try {
    const activeSecret = await resolveStagingVaultSecret(userId);
    const secrets = [
      activeSecret,
      ...getPreviousStagingVaultSecrets(userId).slice(0, 2),
    ];
    const normEmail = (email || "").trim().toLowerCase();
    const tokenBatches = await Promise.all(
      secrets.map((secret) =>
        Promise.all([
          deriveUserStagingToken(userId, normEmail, secret),
          deriveUserSupporterVaultToken(userId, normEmail, secret),
          deriveUserNotificationSyncToken(userId, normEmail, secret),
          sha256HexUtf8(`sanctuary_citizen_companion_v2:${userId}:${normEmail}:${secret}`),
          sha256HexUtf8(`sanctuary_companion_radar_v1:${userId}:${normEmail}:${secret}`),
        ])
      )
    );
    return Array.from(
      new Set(tokenBatches.flat().filter((t) => /^[0-9a-f]{64}$/i.test(t)))
    );
  } catch {
    return [];
  }
}

// Red-Team MED-02: staging keys use 600,000 PBKDF2 iterations; 100,000 is a decrypt-only fallback for legacy rows.
export const STAGING_PBKDF2_ITERATIONS = 600_000;
export const LEGACY_STAGING_PBKDF2_ITERATIONS = 100_000;

export async function deriveAesGcmKey(
  userId: string,
  email: string | undefined,
  salt: Uint8Array,
  explicitSecret?: string,
  iterations: number = STAGING_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const secret = await resolveStagingVaultSecret(userId, explicitSecret);
  const cacheKey = `${iterations}|${userId}|${(email || "").trim().toLowerCase()}|${bytesToBase64(salt)}|${secret.slice(0, 16)}`;
  const existingKeyPromise = derivedAesKeyCache.get(cacheKey);
  if (existingKeyPromise) {
    return existingKeyPromise;
  }

  const keyPromise = (async (): Promise<CryptoKey> => {
    const passphrase = `${userId}::${(email || "").trim().toLowerCase()}::${secret}::sanctuary_signature_queue_v2`;
    const keyMaterial = await window.crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(passphrase),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );

    return window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt as unknown as BufferSource,
        iterations,
        hash: "SHA-256",
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  })().catch((err) => {
    derivedAesKeyCache.delete(cacheKey);
    throw err;
  });

  if (derivedAesKeyCache.size >= 24) {
    const oldestKey = derivedAesKeyCache.keys().next().value;
    if (oldestKey) derivedAesKeyCache.delete(oldestKey);
  }
  derivedAesKeyCache.set(cacheKey, keyPromise);
  return keyPromise;
}

/**
 * Decrypts an AES-256-GCM staging/companion ciphertext, trying the current 600k-iteration key first and the
 * legacy 100k-iteration key second (Red-Team MED-02 versionless migration path for rows sealed pre-upgrade).
 */
export async function decryptWithStagingKeyFallback(
  userId: string,
  email: string | undefined,
  salt: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<ArrayBuffer> {
  let lastErr: unknown = null;
  const activeSecret = await resolveStagingVaultSecret(userId);
  const candidateSecrets = [
    activeSecret,
    ...getPreviousStagingVaultSecrets(userId).slice(0, 3),
  ];
  for (const secretCandidate of candidateSecrets) {
    for (const iterations of [STAGING_PBKDF2_ITERATIONS, LEGACY_STAGING_PBKDF2_ITERATIONS]) {
      try {
        const key = await deriveAesGcmKey(userId, email, salt, secretCandidate, iterations);
        return await window.crypto.subtle.decrypt(
          { name: "AES-GCM", iv: iv as unknown as BufferSource },
          key,
          ciphertext as unknown as BufferSource
        );
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr;
}

export async function encryptStagingPayload(
  payload: StagedCloudPayload,
  userId: string,
  email?: string
): Promise<{ encrypted_payload: string; iv: string; salt: string }> {
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesGcmKey(userId, email, salt);

  const rawPlaintext = new TextEncoder().encode(JSON.stringify(payload));
  const plaintext = await maybeCompressBytes(rawPlaintext);
  const ciphertext = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as BufferSource },
    key,
    plaintext as unknown as BufferSource
  );

  return {
    encrypted_payload: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
  };
}

export async function decryptStagingPayload(
  encrypted_payload: string,
  ivB64: string,
  saltB64: string,
  userId: string,
  email?: string
): Promise<StagedCloudPayload | null> {
  try {
    const salt = base64ToBytes(saltB64);
    const iv = base64ToBytes(ivB64);
    const ciphertext = base64ToBytes(encrypted_payload);
    const decryptedBuffer = await decryptWithStagingKeyFallback(userId, email, salt, iv, ciphertext);
    const decompressedBytes = await maybeDecompressBytes(new Uint8Array(decryptedBuffer));
    const jsonStr = new TextDecoder().decode(decompressedBytes);
    return JSON.parse(jsonStr) as StagedCloudPayload;
  } catch (err) {
    console.warn("Failed to decrypt staged payload in volatile memory:", err);
    return null;
  }
}

/**
 * Resolves child dependencies in volatile memory by querying the Spoke's
 * mod_dependencies, mod_versions, and mods tables without writing to disk.
 */
