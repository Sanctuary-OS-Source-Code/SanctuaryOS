import { getExternalSpokeClient, supabase } from "../../supabase";
import type { ExternalWorkspaceRecord } from "../externalWorkspaces";
import { buildSpokeRelinkToken, parseSpokeRelinkToken } from "../stagingCrypto";

export interface DerivedExternalSovereignCredentials {
  canonicalOrigin: string;
  blindedEmail: string;
  derivedPassword: string;
}

export interface AuthenticateExternalSpokeResult {
  user: any;
  session: any;
  role: string;
  reclaimed: boolean;
  createdNewAccount: boolean;
  relinkWarning?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function normalizeExternalOrigin(supabaseUrl: string): string {
  const clean = String(supabaseUrl || "").trim();
  const parsed = new URL(clean);
  const isHttps = parsed.protocol === "https:";
  // Red-Team LOW-03: cleartext loopback origins are a dev-server convenience only; production builds require HTTPS
  // so a malicious uplink bundle or local listener can never downgrade sovereign credential derivation.
  const isLocalHttp =
    Boolean(import.meta.env?.DEV) &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (!isHttps && !isLocalHttp) {
    throw new Error("External Spoke URL must use HTTPS (or localhost for local development).");
  }
  return parsed.origin.toLowerCase();
}

export async function deriveExternalSovereignCredentials(
  supabaseUrl: string,
  email: string,
  passphrase: string
): Promise<DerivedExternalSovereignCredentials> {
  const canonicalOrigin = normalizeExternalOrigin(supabaseUrl);
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const rawSecret = String(passphrase || "");
  if (!normalizedEmail || !rawSecret) {
    throw new Error("Email and passphrase are required for HKDF external authentication.");
  }

  const encoder = new TextEncoder();
  const ikmBytes = encoder.encode(`${normalizedEmail}\u0000${rawSecret}`);
  const saltDigest = await crypto.subtle.digest(
    "SHA-384",
    encoder.encode(`sanctuary-ext-salt-v1|${canonicalOrigin}`)
  );

  const baseKey = await crypto.subtle.importKey(
    "raw",
    ikmBytes,
    { name: "HKDF" },
    false,
    ["deriveBits"]
  );

  const emailBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-384",
      salt: saltDigest,
      info: encoder.encode(`sanctuary-external-spoke-email-v1|${canonicalOrigin}`),
    },
    baseKey,
    128
  );

  const passBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-384",
      salt: saltDigest,
      info: encoder.encode(`sanctuary-external-spoke-pass-v1|${canonicalOrigin}`),
    },
    baseKey,
    288
  );

  const blindedEmail = `zk-ext-${bytesToHex(new Uint8Array(emailBits)).slice(0, 32)}@blind.sanctuary.local`;
  const derivedPassword = `Zk1!${bytesToBase64Url(new Uint8Array(passBits))}`;

  return {
    canonicalOrigin,
    blindedEmail,
    derivedPassword,
  };
}

export async function getExternalSpokeSession(extWs: ExternalWorkspaceRecord) {
  const client = getExternalSpokeClient(extWs);
  const { data } = await client.auth.getSession();
  return data?.session || null;
}

export async function signOutExternalSpoke(extWs: ExternalWorkspaceRecord): Promise<void> {
  const client = getExternalSpokeClient(extWs);
  await client.auth.signOut().catch(() => {});
}

export async function authenticateWithExternalSpoke({
  extWs,
  email,
  passphrase,
  username,
  hubUserId,
  explicitRelinkToken,
}: {
  extWs: ExternalWorkspaceRecord;
  email: string;
  passphrase: string;
  username?: string;
  hubUserId?: string;
  explicitRelinkToken?: string;
}): Promise<AuthenticateExternalSpokeResult> {
  const { blindedEmail, derivedPassword } = await deriveExternalSovereignCredentials(
    extWs.supabase_url,
    email,
    passphrase
  );

  const client = getExternalSpokeClient(extWs);
  const cleanUsername =
    String(username || "").trim() ||
    String(email || "").trim().split("@")[0] ||
    "Citizen";

  let createdNewAccount = false;
  let authData: any = null;

  const signInRes = await client.auth.signInWithPassword({
    email: blindedEmail,
    password: derivedPassword,
  });

  if (!signInRes.error && signInRes.data?.session) {
    authData = signInRes.data;
  } else {
    const signUpRes = await client.auth.signUp({
      email: blindedEmail,
      password: derivedPassword,
      options: {
        data: {
          username: cleanUsername,
          email_blinded: true,
          zk_external_v1: true,
        },
      },
    });
    if (signUpRes.error) {
      throw signUpRes.error;
    }
    createdNewAccount = true;
    authData = signUpRes.data;

    if (!authData?.session) {
      const retrySignIn = await client.auth.signInWithPassword({
        email: blindedEmail,
        password: derivedPassword,
      });
      if (!retrySignIn.error && retrySignIn.data?.session) {
        authData = retrySignIn.data;
      }
    }
  }

  const activeUser = authData?.user || authData?.session?.user || null;
  let role = "citizen";
  let reclaimed = false;
  let relinkWarning: string | undefined;

  if (activeUser?.id) {
    try {
      const syncRes: any = await supabase.rpc("secure_sync_spoke_profile", {
        p_token: authData?.session?.access_token || "",
      });
      if (syncRes?.data?.role) {
        role = String(syncRes.data.role).toLowerCase();
      }
    } catch {}

    const candidateTokens: string[] = [];
    const explicitTrim = String(explicitRelinkToken || "").trim();
    if (explicitTrim) {
      candidateTokens.push(explicitTrim);
    } else if (hubUserId) {
      const scopedToken = await buildSpokeRelinkToken(hubUserId, {
        spokeScope: extWs.supabase_url || extWs.id,
      }).catch(() => "");
      if (scopedToken) candidateTokens.push(scopedToken);
      // Graceful fallback for Spokes severed prior to per-Spoke key isolation
      const legacyToken = await buildSpokeRelinkToken(hubUserId).catch(() => "");
      if (legacyToken && legacyToken !== scopedToken) candidateTokens.push(legacyToken);
    }

    for (const tokenToTry of candidateTokens) {
      const parsedToken = parseSpokeRelinkToken(tokenToTry);
      if (!parsedToken) continue;
      try {
        const { data: claimData, error: claimErr } = await client.rpc(
          "claim_severed_spoke_profile",
          {
            p_legacy_uuid: parsedToken.legacyUuid,
            p_claim_secret: parsedToken.claimSecret,
          }
        );
        if (!claimErr && claimData) {
          reclaimed = true;
          if ((claimData as any).role) {
            role = String((claimData as any).role).toLowerCase();
          }
          break;
        }
      } catch (e: any) {
        const msg = String(e?.message || "");
        if (!/not found|already|invalid|no matching|verification failed/i.test(msg)) {
          relinkWarning = msg;
        }
      }
    }

    try {
      const { data: prof } = await client
        .from("profiles")
        .select("role")
        .eq("id", activeUser.id)
        .maybeSingle();
      if (prof?.role) {
        role = String(prof.role).toLowerCase();
      }
    } catch {}
  }

  return {
    user: activeUser,
    session: authData?.session || null,
    role,
    reclaimed,
    createdNewAccount,
    relinkWarning,
  };
}
