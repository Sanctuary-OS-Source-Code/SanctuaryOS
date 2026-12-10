import { supabaseAuth, RESOLVED_SANCTUARY_CONFIG } from "../../supabase";
import { renderQrSvgDataUrl } from "../qrSvg";
import {
  base64UrlToUint8Array,
  getAuthHeaders,
  getPasskeyDeviceLabel,
  markPasskeySessionVerifiedAsync,
  notifyMfaStateChanged,
} from "./core";
import { authenticateFidoPasskey } from "./webauthnOps";
import type { CompanionWebAuthnAssertionProof } from "./companionHandshake";

const PENDING_PAIR_CODE_KEY = "sanctuary_pending_pair_code_v1";
const QR_SECRET_HEX_REGEX = /^[0-9a-f]{32}$/i;
const TWO_DIGIT_CONFIRM_REGEX = /^[1-9][0-9]$/;

export interface ActiveDeviceLoginHandshake {
  rowId: string;
  handshakeId: string;
  handshakeCode: string;
  pairingUrl: string;
  qrDataUrl: string | null;
  lookupToken: string;
  challengeNonce: string;
  pollSecret: string;
  privateKey: CryptoKey;
  expiresAt: number;
}

export interface LookedUpDeviceLoginHandshake {
  rowId: string;
  handshakeId: string;
  handshakeCode: string;
  lookupToken: string;
  requestingDevice: string;
  targetScope: string;
  confirmChoices: string[];
  createdAt: number;
  expiresAt: number;
}

async function sha256HexUtf8(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function normalizeSixDigitHandshakeCode(raw: string): string {
  const digits = String(raw || "").replace(/[^0-9]/g, "").slice(0, 6);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

export async function deriveDeviceLoginLookupToken(code: string): Promise<string> {
  const digits = String(code || "").replace(/[^0-9]/g, "");
  if (digits.length !== 6) return "";
  return sha256HexUtf8(`sanctuary_device_login_v1:${digits}`);
}

export function parseQrPairParam(
  rawParam: string | null | undefined
): { formattedCode: string; digits: string; qrSecret: string } | null {
  const clean = String(rawParam || "").trim();
  const dotIdx = clean.indexOf(".");
  // Strictly reject bare 6-digit `#pair=842917` clickable phishing links:
  // QR pairing URLs MUST carry the 128-bit cryptographic `.qrSecret`.
  if (dotIdx <= 0) return null;
  const digits = clean.slice(0, dotIdx).replace(/[^0-9]/g, "");
  const qrSecret = clean.slice(dotIdx + 1).trim().toLowerCase();
  if (digits.length !== 6 || !QR_SECRET_HEX_REGEX.test(qrSecret)) {
    return null;
  }
  return {
    formattedCode: `${digits.slice(0, 3)}-${digits.slice(3)}`,
    digits,
    qrSecret,
  };
}

export function capturePendingPairCodeFromUrl(): string | null {
  if (typeof window === "undefined" || !window.location?.hash) return null;
  const rawHash = window.location.hash.replace(/^#/, "");
  if (!rawHash.includes("pair=")) return null;
  try {
    const params = new URLSearchParams(rawHash);
    const rawPair = params.get("pair");
    params.delete("pair");
    const remaining = params.toString();
    const cleanUrl = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ""}`;
    window.history.replaceState(null, "", cleanUrl);

    const parsed = parseQrPairParam(rawPair);
    if (!parsed) return null;
    const bundle = `${parsed.formattedCode}.${parsed.qrSecret}`;
    try {
      sessionStorage.setItem(PENDING_PAIR_CODE_KEY, bundle);
    } catch {}
    return bundle;
  } catch {
    return null;
  }
}

export function consumePendingPairCode(): string | null {
  try {
    const stored = sessionStorage.getItem(PENDING_PAIR_CODE_KEY);
    if (stored) {
      sessionStorage.removeItem(PENDING_PAIR_CODE_KEY);
      return stored;
    }
  } catch {}
  return null;
}

export function peekPendingPairCode(): string | null {
  try {
    return sessionStorage.getItem(PENDING_PAIR_CODE_KEY);
  } catch {
    return null;
  }
}

function resolvePublicPairingOrigin(): string {
  if (typeof window !== "undefined") {
    const proto = window.location.protocol;
    const host = window.location.hostname.toLowerCase();
    if (
      (proto === "https:" || proto === "http:") &&
      host !== "tauri.localhost" &&
      !host.endsWith(".localhost") &&
      host !== "localhost" &&
      host !== "127.0.0.1"
    ) {
      return window.location.origin;
    }
  }
  return "https://sanctuaryos.net";
}

/**
 * Starts a phishing-resistant 3-minute CNSA 1.0 ECDH P-384 + HKDF-SHA-384 + Hybrid PSK
 * Cross-Device Sign-In Handshake on an unauthenticated rig.
 */
export async function startDeviceLoginHandshake(
  targetScope = "Sign In"
): Promise<{ data: ActiveDeviceLoginHandshake | null; error: Error | null }> {
  try {
    const webCrypto = globalThis.crypto;
    const randDigits = new Uint32Array(2);
    webCrypto.getRandomValues(randDigits);
    const partA = String(100 + (randDigits[0] % 900));
    const partB = String(100 + (randDigits[1] % 900));
    const digits = `${partA}${partB}`;
    const handshakeCode = `${partA}-${partB}`;
    const lookupToken = await deriveDeviceLoginLookupToken(digits);

    const nonceBytes = new Uint8Array(32);
    webCrypto.getRandomValues(nonceBytes);
    const challengeNonce = bytesToHex(nonceBytes);

    // 256-bit RAM-only poll secret: prevents any external observer or approver from reading `confirm_number`
    const pollSecretBytes = new Uint8Array(32);
    webCrypto.getRandomValues(pollSecretBytes);
    const pollSecret = bytesToHex(pollSecretBytes);
    const pollSecretHash = await sha256HexUtf8(`sanctuary_device_poll_v1:${pollSecret}`);

    // 128-bit QR secret: prevents forged bare `#pair=XXXXXX` clickable phishing links
    const qrSecretBytes = new Uint8Array(16);
    webCrypto.getRandomValues(qrSecretBytes);
    const qrSecret = bytesToHex(qrSecretBytes);
    const qrSecretHash = await sha256HexUtf8(`sanctuary_device_qr_v1:${qrSecret}`);

    const handshakeId =
      typeof webCrypto.randomUUID === "function"
        ? webCrypto.randomUUID()
        : `dlhs_${Date.now()}_${digits}`;

    // Non-extractable CNSA 1.0 P-384 private key stays strictly inside WebCrypto memory
    const keyPair = await webCrypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-384" },
      false,
      ["deriveBits"]
    );
    const publicKeyJwk = await webCrypto.subtle.exportKey("jwk", keyPair.publicKey);

    const headers = await getAuthHeaders(false);
    const res = await fetch(
      `${RESOLVED_SANCTUARY_CONFIG.supabaseUrl}/functions/v1/game-gateway`,
      {
        method: "POST",
        headers: headers || {
          apikey: RESOLVED_SANCTUARY_CONFIG.supabaseAnonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "start_device_login_handshake",
          payload: {
            handshake_id: handshakeId,
            lookup_token: lookupToken,
            public_key_jwk: publicKeyJwk,
            challenge_nonce: challengeNonce,
            poll_secret_hash: pollSecretHash,
            qr_secret_hash: qrSecretHash,
            requesting_device: getPasskeyDeviceLabel(),
            target_scope: targetScope,
          },
        }),
      }
    );

    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.error || !json?.row_id) {
      return {
        data: null,
        error: new Error(json?.error || "Failed to start cross-device sign-in handshake."),
      };
    }

    const pairingUrl = `${resolvePublicPairingOrigin()}/#pair=${digits}.${qrSecret}`;
    const qrDataUrl = renderQrSvgDataUrl(pairingUrl);

    return {
      data: {
        rowId: String(json.row_id),
        handshakeId,
        handshakeCode,
        pairingUrl,
        qrDataUrl,
        lookupToken,
        challengeNonce,
        pollSecret,
        privateKey: keyPair.privateKey,
        expiresAt: Number(json.expires_at) || Date.now() + 3 * 60 * 1000,
      },
      error: null,
    };
  } catch (err: any) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error(err?.message || String(err)),
    };
  }
}

/**
 * Polls an active unauthenticated Cross-Device Sign-In Handshake using its RAM-only `pollSecret`.
 * Surfaces the dynamic 2-digit `confirmNumber` once an approver looks up the rig, and decrypts
 * the ECDH-sealed session once Passkey verification succeeds.
 */
export async function pollDeviceLoginHandshake(
  handle: ActiveDeviceLoginHandshake
): Promise<{
  status: "pending" | "awaiting_confirm" | "approved" | "expired";
  confirmNumber?: string;
  userId?: string;
  approverDevice?: string;
  session?: any;
}> {
  try {
    if (Date.now() > handle.expiresAt) {
      return { status: "expired" };
    }
    const headers = await getAuthHeaders(false);
    const res = await fetch(
      `${RESOLVED_SANCTUARY_CONFIG.supabaseUrl}/functions/v1/game-gateway`,
      {
        method: "POST",
        headers: headers || {
          apikey: RESOLVED_SANCTUARY_CONFIG.supabaseAnonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "poll_device_login_handshake",
          payload: {
            row_id: handle.rowId,
            lookup_token: handle.lookupToken,
            poll_secret: handle.pollSecret,
          },
        }),
      }
    );

    if (!res.ok) return { status: "pending" };
    const json = await res.json().catch(() => ({}));
    if (json?.status === "expired") return { status: "expired" };
    if (json?.status === "awaiting_confirm" && typeof json?.confirm_number === "string") {
      return {
        status: "awaiting_confirm",
        confirmNumber: json.confirm_number,
      };
    }
    if (
      json?.status !== "approved" ||
      !json?.encrypted_payload ||
      !json?.iv ||
      !json?.server_public_key_jwk
    ) {
      return { status: "pending" };
    }

    const webCrypto = globalThis.crypto;
    const serverCrv = String(json.server_public_key_jwk?.crv || "P-384");
    const isP384 = serverCrv === "P-384";
    const serverPubKey = await webCrypto.subtle.importKey(
      "jwk",
      json.server_public_key_jwk,
      { name: "ECDH", namedCurve: isP384 ? "P-384" : "P-256" },
      false,
      []
    );
    const sharedBits = await webCrypto.subtle.deriveBits(
      { name: "ECDH", public: serverPubKey },
      handle.privateKey,
      isP384 ? 384 : 256
    );
    const ecdhBytes = new Uint8Array(sharedBits);
    let hkdfIkm: Uint8Array;
    if (isP384) {
      const pollSecretHashHex = await sha256HexUtf8(
        `sanctuary_device_poll_v1:${handle.pollSecret}`
      );
      const pollHashBytes = hexToBytes(pollSecretHashHex);
      const lookupBytes = hexToBytes(handle.lookupToken);
      hkdfIkm = new Uint8Array(ecdhBytes.byteLength + pollHashBytes.byteLength + lookupBytes.byteLength);
      hkdfIkm.set(ecdhBytes, 0);
      hkdfIkm.set(pollHashBytes, ecdhBytes.byteLength);
      hkdfIkm.set(lookupBytes, ecdhBytes.byteLength + pollHashBytes.byteLength);
    } else {
      hkdfIkm = ecdhBytes;
    }

    const hkdfBase = await webCrypto.subtle.importKey(
      "raw",
      hkdfIkm as unknown as BufferSource,
      "HKDF",
      false,
      ["deriveKey"]
    );
    const aesKey = await webCrypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: isP384 ? "SHA-384" : "SHA-256",
        salt: hexToBytes(handle.challengeNonce) as unknown as BufferSource,
        info: new TextEncoder().encode(
          isP384 ? "sanctuary_device_login_ecdh_p384_v2" : "sanctuary_device_login_ecdh_v1"
        ),
      },
      hkdfBase,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );

    const ciphertext = base64UrlToUint8Array(String(json.encrypted_payload));
    const iv = base64UrlToUint8Array(String(json.iv));
    const decryptedBuf = await webCrypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as unknown as BufferSource },
      aesKey,
      ciphertext as unknown as BufferSource
    );

    const bundle = JSON.parse(new TextDecoder().decode(decryptedBuf));
    if (!bundle?.access_token || !bundle?.refresh_token) {
      return { status: "expired" };
    }

    const { data: sessData, error: sessErr } = await supabaseAuth.auth.setSession({
      access_token: String(bundle.access_token),
      refresh_token: String(bundle.refresh_token),
    });
    if (sessErr || !sessData?.session) {
      return { status: "expired" };
    }

    const resolvedUid = sessData.session.user?.id || bundle.user_id;
    await markPasskeySessionVerifiedAsync(resolvedUid);
    notifyMfaStateChanged();

    return {
      status: "approved",
      userId: resolvedUid,
      approverDevice: bundle.approver_device || "Companion Device",
      session: sessData.session,
    };
  } catch {
    return { status: "pending" };
  }
}

export async function lookupDeviceLoginHandshakeByCode(
  rawCodeOrPairBundle: string
): Promise<{ data: LookedUpDeviceLoginHandshake | null; error: Error | null }> {
  try {
    const rawStr = String(rawCodeOrPairBundle || "").trim();
    const parsedQr = rawStr.includes(".") ? parseQrPairParam(rawStr) : null;
    if (rawStr.includes(".") && !parsedQr) {
      return {
        data: null,
        error: new Error("Invalid or tampered QR pairing link."),
      };
    }

    const cleanDigits = parsedQr
      ? parsedQr.digits
      : rawStr.replace(/[^0-9]/g, "");
    if (cleanDigits.length !== 6) {
      return {
        data: null,
        error: new Error("Enter the 6-digit code shown on your other device."),
      };
    }
    const headers = await getAuthHeaders(true);
    if (!headers) {
      return {
        data: null,
        error: new Error("Sign in on this device first before approving a rig."),
      };
    }

    const lookupToken = await deriveDeviceLoginLookupToken(cleanDigits);
    const res = await fetch(
      `${RESOLVED_SANCTUARY_CONFIG.supabaseUrl}/functions/v1/game-gateway`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "lookup_device_login_handshake",
          payload: {
            lookup_token: lookupToken,
            via_qr: Boolean(parsedQr),
            qr_secret: parsedQr?.qrSecret || undefined,
          },
        }),
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) {
      return {
        data: null,
        error: new Error(json?.error || "Failed to look up 6-digit rig code."),
      };
    }
    if (!json?.found || !json?.row_id) {
      return {
        data: null,
        error: new Error(
          "No active rig sign-in found for that 6-digit code (codes expire after 3 minutes)."
        ),
      };
    }

    const confirmChoices = Array.isArray(json.confirm_choices)
      ? json.confirm_choices.map((c: any) => String(c))
      : [];

    return {
      data: {
        rowId: String(json.row_id),
        handshakeId: String(json.handshake_id || ""),
        handshakeCode: `${cleanDigits.slice(0, 3)}-${cleanDigits.slice(3)}`,
        lookupToken,
        requestingDevice: String(json.requesting_device || "Companion Rig"),
        targetScope: String(json.target_scope || "Sign In"),
        confirmChoices,
        createdAt: Number(json.created_at) || Date.now(),
        expiresAt: Number(json.expires_at) || Date.now() + 60_000,
      },
      error: null,
    };
  } catch (err: any) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error(err?.message || String(err)),
    };
  }
}

export async function approveDeviceLoginHandshake(
  target: LookedUpDeviceLoginHandshake,
  selectedConfirmNumber: string
): Promise<{ success: boolean; error: Error | null }> {
  try {
    if (Date.now() > target.expiresAt) {
      return {
        success: false,
        error: new Error("This 6-digit code has expired. Generate a new code on your rig."),
      };
    }
    const cleanConfirm = String(selectedConfirmNumber || "").trim();
    if (!TWO_DIGIT_CONFIRM_REGEX.test(cleanConfirm)) {
      return {
        success: false,
        error: new Error("Select the 2-digit security number shown on your requesting device first."),
      };
    }

    const authRes = await authenticateFidoPasskey(undefined, {
      forceFreshCeremony: true,
    });
    const rawCred = authRes.data?.credential;
    const challengeId = authRes.data?.challenge_id;
    const webauthnAssertion: CompanionWebAuthnAssertionProof | undefined =
      rawCred && rawCred.response && challengeId
        ? {
            id: String(rawCred.id || ""),
            rawId: rawCred.rawId ? String(rawCred.rawId) : undefined,
            authenticatorData: String(rawCred.response.authenticatorData || ""),
            clientDataJSON: String(rawCred.response.clientDataJSON || ""),
            signature: String(rawCred.response.signature || ""),
            challengeId: String(challengeId),
          }
        : undefined;

    if (authRes.error || !webauthnAssertion) {
      return {
        success: false,
        error:
          authRes.error ||
          new Error("Live FIDO2 Passkey verification is required to approve this rig."),
      };
    }

    const headers = await getAuthHeaders(true);
    if (!headers) {
      return {
        success: false,
        error: new Error("Authenticated session missing after Passkey verification."),
      };
    }

    const res = await fetch(
      `${RESOLVED_SANCTUARY_CONFIG.supabaseUrl}/functions/v1/game-gateway`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "approve_device_login_handshake",
          payload: {
            row_id: target.rowId,
            lookup_token: target.lookupToken,
            selected_confirm_number: cleanConfirm,
            approver_device: getPasskeyDeviceLabel(),
            webauthn_assertion: webauthnAssertion,
          },
        }),
      }
    );

    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) {
      return {
        success: false,
        error: new Error(json?.error || "Failed to approve rig sign-in handshake."),
      };
    }

    return { success: true, error: null };
  } catch (err: any) {
    return {
      success: false,
      error: err instanceof Error ? err : new Error(err?.message || String(err)),
    };
  }
}
