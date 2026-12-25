/**
 * Offline Encrypted Recovery Vault (`sanctuary-offline-vault-v1`)
 * Replaces plaintext `.txt` downloads in `~/Downloads` (which commodity infostealers
 * and RATs like BLINDINGCAN / Lumma / Stealc scrape by filename & regex) with an
 * authenticated AES-256-GCM + 600,000-iteration PBKDF2-HMAC-SHA-256 `.sanctuary.vault.json`
 * capsule, plus conditional clipboard auto-scrubbing after 45 seconds.
 */

import { base64ToBytes, bytesToBase64 } from "./staging-crypto/cryptoPrimitives";

export const OFFLINE_VAULT_SCHEMA = "sanctuary.offline-recovery-vault.v1" as const;
export const OFFLINE_VAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_OFFLINE_VAULT_PASSPHRASE_LEN = 8;

export type OfflineVaultKind = "spoke_relink_backup" | "emergency_recovery_kit";

export interface SealedOfflineRecoveryVaultEnvelope {
  schema: typeof OFFLINE_VAULT_SCHEMA;
  kind: OfflineVaultKind;
  kdf: "PBKDF2-HMAC-SHA-256";
  iterations: number;
  cipher: "AES-256-GCM";
  created_at: string;
  salt_b64: string;
  iv_b64: string;
  ciphertext_b64: string;
}

export interface SpokeRelinkVaultItem {
  scope: string;
  host: string;
  label: string;
  isArchived?: boolean;
  primaryToken: string;
  fallbackTokens: string[];
}

export interface SpokeRelinkOfflineVaultPayload {
  kind: "spoke_relink_backup";
  generatedAt: string;
  hubSystemId: string;
  spokes: SpokeRelinkVaultItem[];
}

export interface EmergencyRecoveryKitVaultPayload {
  kind: "emergency_recovery_kit";
  generatedAt: string;
  username: string;
  loginSeed?: string;
  blindedEmailAlias?: string;
  credentialKind: "sovereign_256bit_key" | "password";
  recoveryCredential: string;
}

export type OfflineRecoveryVaultPayload =
  | SpokeRelinkOfflineVaultPayload
  | EmergencyRecoveryKitVaultPayload;

async function deriveOfflineVaultAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const cleanPass = String(passphrase ?? "").normalize("NFKC");
  if (cleanPass.length < MIN_OFFLINE_VAULT_PASSPHRASE_LEN) {
    throw new Error(
      `Vault passphrase must be at least ${MIN_OFFLINE_VAULT_PASSPHRASE_LEN} characters.`
    );
  }
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(`SanctuaryOS-OfflineRecoveryVault-v1:${cleanPass}`),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as unknown as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function buildVaultAad(kind: OfflineVaultKind, iterations: number): Uint8Array {
  return new TextEncoder().encode(`${OFFLINE_VAULT_SCHEMA}:${kind}:${iterations}`);
}

export async function sealOfflineRecoveryVault(
  payload: OfflineRecoveryVaultPayload,
  passphrase: string,
  iterations = OFFLINE_VAULT_PBKDF2_ITERATIONS
): Promise<SealedOfflineRecoveryVaultEnvelope> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveOfflineVaultAesKey(passphrase, salt, iterations);
  const aad = buildVaultAad(payload.kind, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertextBuf = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv as unknown as BufferSource,
      additionalData: aad as unknown as BufferSource,
    },
    key,
    plaintext as unknown as BufferSource
  );
  return {
    schema: OFFLINE_VAULT_SCHEMA,
    kind: payload.kind,
    kdf: "PBKDF2-HMAC-SHA-256",
    iterations,
    cipher: "AES-256-GCM",
    created_at: new Date().toISOString().slice(0, 10),
    salt_b64: bytesToBase64(salt),
    iv_b64: bytesToBase64(iv),
    ciphertext_b64: bytesToBase64(new Uint8Array(ciphertextBuf)),
  };
}

export async function unsealOfflineRecoveryVault<
  T extends OfflineRecoveryVaultPayload = OfflineRecoveryVaultPayload,
>(
  rawJsonOrEnvelope: string | SealedOfflineRecoveryVaultEnvelope,
  passphrase: string,
  expectedKind?: OfflineVaultKind
): Promise<T> {
  const parsed: SealedOfflineRecoveryVaultEnvelope =
    typeof rawJsonOrEnvelope === "string"
      ? JSON.parse(rawJsonOrEnvelope)
      : rawJsonOrEnvelope;

  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.schema !== OFFLINE_VAULT_SCHEMA ||
    parsed.cipher !== "AES-256-GCM" ||
    parsed.kdf !== "PBKDF2-HMAC-SHA-256"
  ) {
    throw new Error("Invalid Sanctuary Offline Recovery Vault file format.");
  }
  if (expectedKind && parsed.kind !== expectedKind) {
    throw new Error(
      `Expected a ${expectedKind} vault file, but received ${parsed.kind}.`
    );
  }
  const iterations = Number(parsed.iterations);
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 5_000_000) {
    throw new Error("Invalid PBKDF2 iteration count in vault envelope.");
  }

  const salt = base64ToBytes(parsed.salt_b64);
  const iv = base64ToBytes(parsed.iv_b64);
  const ciphertext = base64ToBytes(parsed.ciphertext_b64);
  if (salt.byteLength < 16 || iv.byteLength !== 12 || ciphertext.byteLength < 17) {
    throw new Error("Malformed salt, IV, or authentication tag in vault envelope.");
  }

  const key = await deriveOfflineVaultAesKey(passphrase, salt, iterations);
  const aad = buildVaultAad(parsed.kind, iterations);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv as unknown as BufferSource,
        additionalData: aad as unknown as BufferSource,
      },
      key,
      ciphertext as unknown as BufferSource
    );
  } catch {
    throw new Error("Incorrect vault passphrase or tampered recovery file.");
  }

  const decoded = JSON.parse(new TextDecoder().decode(plainBuf));
  if (!decoded || typeof decoded !== "object" || decoded.kind !== parsed.kind) {
    throw new Error("Decrypted vault payload failed schema validation.");
  }
  return decoded as T;
}

export function downloadEncryptedVaultFile(
  envelope: SealedOfflineRecoveryVaultEnvelope,
  filenameStem: string
): void {
  const cleanStem = String(filenameStem || "sanctuary-recovery")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const json = JSON.stringify(envelope, null, 2) + "\n";
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${cleanStem}.sanctuary.vault.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

let activeClipboardClearTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Writes sensitive recovery material (`SRK1`, `SOVK`, recovery kits) to the clipboard and
 * schedules an automatic 45-second wipe (only clearing if the clipboard still holds that
 * exact secret, so subsequent user copies are never clobbered).
 */
export async function copySensitiveSecretWithAutoScrub(
  secretText: string,
  ttlMs = 45_000
): Promise<void> {
  const exact = String(secretText ?? "");
  if (!exact || typeof navigator === "undefined" || !navigator.clipboard) return;
  await navigator.clipboard.writeText(exact);
  if (activeClipboardClearTimer !== null) {
    clearTimeout(activeClipboardClearTimer);
  }
  if (ttlMs <= 0) return;
  activeClipboardClearTimer = setTimeout(async () => {
    activeClipboardClearTimer = null;
    try {
      if (typeof document !== "undefined" && !document.hasFocus()) {
        // Still attempt best-effort clear on desktop Tauri WebView where clipboard write may succeed;
        // swallow permission rejection in background browser tabs cleanly.
      }
      if (typeof navigator.clipboard.readText === "function") {
        const current = await navigator.clipboard.readText().catch(() => null);
        if (current !== null && current !== exact) {
          return;
        }
      }
      await navigator.clipboard.writeText("");
    } catch {
      // Non-fatal when browser denies unfocused clipboard access
    }
  }, ttlMs);
}
