/// <reference path="../deno.d.ts" />
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SERVER_AUTH_OPTS = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};

const STATIC_ALLOWED_ORIGINS = new Set([
  "https://sanctuaryos.net",
  "https://www.sanctuaryos.net",
  "https://app.sanctuaryos.net",
  "https://sanctuaryos.gg",
  "https://www.sanctuaryos.gg",
  "https://app.sanctuaryos.gg",
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
]);

function isAllowedCorsOrigin(origin: string): boolean {
  const clean = String(origin || "").trim().replace(/\/+$/, "");
  if (!clean) return false;
  if (STATIC_ALLOWED_ORIGINS.has(clean)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)) return true;
  const extraRaw = String(Deno.env.get("ALLOWED_ORIGINS") || "");
  if (extraRaw) {
    for (const entry of extraRaw.split(",")) {
      const normalized = entry.trim().replace(/\/+$/, "");
      if (normalized && normalized === clean) return true;
    }
  }
  return false;
}

function getCorsHeaders(req: Request): Record<string, string> {
  const reqOrigin = req.headers.get("origin") || "";
  const allowOrigin = isAllowedCorsOrigin(reqOrigin)
    ? reqOrigin
    : "https://sanctuaryos.net";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-internal-push-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function isAllowedWebPushEndpoint(rawEndpoint: string): boolean {
  try {
    const parsed = new URL(String(rawEndpoint || "").trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== "443") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "fcm.googleapis.com" ||
      host === "android.googleapis.com" ||
      host === "push.services.mozilla.com" ||
      host.endsWith(".push.services.mozilla.com") ||
      host.endsWith(".notify.windows.com") ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".push.opera.com")
    );
  } catch {
    return false;
  }
}

const HUB_BROADCAST_ROLES = new Set(["keeper", "admin", "core_dev"]);
const SPOKE_BROADCAST_ROLES = new Set([
  "wayfinder",
  "oversight",
  "architect",
  "senior_architect",
  "admin",
  "mason",
]);

async function sha256HexUtf8(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAIRWISE_HKDF_SALT = "sanctuary-os/spoke-uid-hkdf-salt/v1";
const PAIRWISE_HKDF_INFO = "sanctuary-os/pairwise-spoke-uid-subkey/v1";
const PAIRWISE_HMAC_DOMAIN = "sanctuary-os/spoke-uid/v1";

let cachedMasterKeyRaw = "";
let cachedPairwiseHmacKeyPromise: Promise<CryptoKey> | null = null;

function b64UrlToBytes(input: string): Uint8Array {
  const clean = (input || "")
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .replace(/=+$/, "");
  const pad = (4 - (clean.length % 4)) % 4;
  const bin = atob(clean + "=".repeat(pad));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function resolvePairwiseMasterKeyBytes(): Uint8Array {
  const raw = String((Deno.env.get("SPOKE_IDENTITY_ROOT_KEY") || Deno.env.get("SPOKE_VAULT_MASTER_KEY")) || "").trim();
  if (!raw) {
    throw new Error("SPOKE_VAULT_MASTER_KEY is not configured in Supabase Edge Function secrets");
  }
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(raw.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  try {
    const decoded = b64UrlToBytes(raw);
    if (decoded.byteLength === 32) {
      return decoded;
    }
  } catch {
    // Fallback to raw UTF-8 when non-base64 secret string >= 16 bytes is supplied
  }
  const utf8 = new TextEncoder().encode(raw);
  if (utf8.byteLength < 16) {
    throw new Error("SPOKE_VAULT_MASTER_KEY must provide at least 16 bytes of entropy");
  }
  return utf8;
}

async function getPairwiseSpokeUidSubkey(): Promise<CryptoKey> {
  const raw = String((Deno.env.get("SPOKE_IDENTITY_ROOT_KEY") || Deno.env.get("SPOKE_VAULT_MASTER_KEY")) || "").trim();
  if (cachedPairwiseHmacKeyPromise && cachedMasterKeyRaw === raw) {
    return cachedPairwiseHmacKeyPromise;
  }
  cachedMasterKeyRaw = raw;
  cachedPairwiseHmacKeyPromise = (async () => {
    const ikmBytes = resolvePairwiseMasterKeyBytes();
    const enc = new TextEncoder();
    const hkdfBaseKey = await crypto.subtle.importKey(
      "raw",
      ikmBytes as BufferSource,
      "HKDF",
      false,
      ["deriveBits"]
    );
    const subkeyBits = await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: enc.encode(PAIRWISE_HKDF_SALT),
        info: enc.encode(PAIRWISE_HKDF_INFO),
      },
      hkdfBaseKey,
      256
    );
    return crypto.subtle.importKey(
      "raw",
      subkeyBits,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
  })();
  return cachedPairwiseHmacKeyPromise;
}

function formatBytesAsUuidV8(digestBytes: Uint8Array): string {
  const b = new Uint8Array(16);
  b.set(digestBytes.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x80;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function derivePairwiseSpokeUserId(canonicalSpokeGameId: string, hubUserId: string): Promise<string> {
  const cleanGameId = String(canonicalSpokeGameId || "").trim().toLowerCase();
  const cleanHubUid = String(hubUserId || "").trim().toLowerCase();
  if (!cleanGameId || !UUID_REGEX.test(cleanHubUid)) {
    throw new Error("Invalid arguments for pairwise Spoke UUID derivation");
  }
  const subkey = await getPairwiseSpokeUidSubkey();
  const message = `${PAIRWISE_HMAC_DOMAIN}|${cleanGameId}|${cleanHubUid}`;
  const mac = await crypto.subtle.sign("HMAC", subkey, new TextEncoder().encode(message));
  return formatBytesAsUuidV8(new Uint8Array(mac));
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function sanitizeText(raw: string, maxLen = 160): string {
  const clean = String(raw || "")
    .replace(/\[(.*?)\](\(.*?\))?/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/[#*_`~>]/g, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > maxLen
    ? `${clean.substring(0, maxLen - 3).trim()}...`
    : clean;
}

function sanitizeSpokeSlug(raw?: unknown): string {
  const clean = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "");
  return clean && clean.toLowerCase() !== "global" ? clean : "";
}

function sanitizeRelativePushUrl(rawUrl: unknown, fallbackPath: string): string {
  const candidate = String(rawUrl || "").trim();
  if (!candidate) return fallbackPath;
  // Strictly permit single-slash relative paths only; reject schemes (`javascript:`, `https:`) and protocol-relative (`//evil.com`)
  if (/^\/(?!\/)[a-zA-Z0-9/_?=&.%#-]*$/.test(candidate)) {
    return candidate;
  }
  return fallbackPath;
}

function buildDefaultSpokePath(spokeSlug: string, query: string): string {
  return spokeSlug ? `/${spokeSlug}?${query}` : `/?${query}`;
}

function mapNotifTypeToCategory(rawType?: string): string {
  const t = String(rawType || "").toLowerCase();
  if (t.includes("keeper")) return "keepers_news";
  if (t.includes("patch") || t.includes("update_log")) return "patch_update_logs";
  if (t.includes("defcon")) return "defcon";
  if (t.includes("alert") || t.includes("malware")) return "alert_banner";
  if (t.includes("mod_alert")) return "mod_alerts";
  if (t.includes("post") && !t.includes("reply") && !t.includes("comment")) {
    return "new_posts";
  }
  if (t.includes("reply") || t.includes("comment") || t.includes("like")) {
    return "replies";
  }
  if (t.includes("ticket") || t.includes("support")) return "support";
  return "system_dispatch";
}

function shouldSendForCategory(
  prefs: Record<string, any> | null | undefined,
  category: string,
  spokeId?: string
): boolean {
  if (!prefs || typeof prefs !== "object") return true;
  if (prefs.os_enabled === false) return false;
  if (spokeId && spokeId !== "global") {
    const spokeMode = prefs[`${spokeId}:${category}`];
    if (spokeMode === "NONE" || spokeMode === "APP") return false;
    if (spokeMode === "OS") return true;
  }
  const globalMode = prefs[category];
  if (globalMode === "NONE" || globalMode === "APP") return false;
  return true;
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey, SERVER_AUTH_OPTS);

    let vapidPublicKey = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
    let vapidPrivateKey = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
    const vapidSubject =
      (Deno.env.get("VAPID_SUBJECT") || "").trim() ||
      "mailto:support@sanctuaryos.net";

    if (!vapidPublicKey || !vapidPrivateKey) {
      try {
        const [{ data: pubFromVault }, { data: privFromVault }] =
          await Promise.all([
            supabase.rpc("internal_get_runtime_secret", {
              p_key: "vapid_public_key",
            }),
            supabase.rpc("internal_get_runtime_secret", {
              p_key: "vapid_private_key",
            }),
          ]);
        if (!vapidPublicKey && typeof pubFromVault === "string") {
          vapidPublicKey = pubFromVault.trim();
        }
        if (!vapidPrivateKey && typeof privFromVault === "string") {
          vapidPrivateKey = privFromVault.trim();
        }
      } catch {
        // ignore vault lookup fallback
      }
    }

    if (!vapidPublicKey || !vapidPrivateKey) {
      return new Response(
        JSON.stringify({
          success: false,
          skipped: true,
          reason: "vapid_not_configured",
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    // Check whether caller is a trusted internal DB trigger / service_role or authenticated user
    const authHeader = req.headers.get("Authorization") || "";
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    const providedInternalSecret = (
      req.headers.get("x-internal-push-secret") || ""
    ).trim();

    let expectedInternalSecret = (
      Deno.env.get("INTERNAL_PUSH_SECRET") || ""
    ).trim();
    if (!expectedInternalSecret) {
      try {
        const { data: vaultPushSecret } = await supabase.rpc(
          "internal_get_runtime_secret",
          { p_key: "pwa_push_secret" }
        );
        if (typeof vaultPushSecret === "string") {
          expectedInternalSecret = vaultPushSecret.trim();
        }
      } catch {
        // ignore
      }
    }

    const isTrustedInternalCaller =
      (supabaseServiceKey &&
        bearerToken &&
        timingSafeEqualString(bearerToken, supabaseServiceKey)) ||
      (expectedInternalSecret &&
        providedInternalSecret &&
        timingSafeEqualString(providedInternalSecret, expectedInternalSecret));

    let callerUserId: string | null = null;
    if (!isTrustedInternalCaller && bearerToken && bearerToken.includes(".") && supabaseAnonKey) {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${bearerToken}` } },
      });
      const {
        data: { user },
      } = await userClient.auth.getUser();
      if (user?.id) {
        callerUserId = user.id;
      }
    }

    const body = await req.json().catch(() => ({}));
    const pushType = String(body.type || "direct");
    const excludeEndpoint = String(body.exclude_endpoint || "").trim();
    const targetSpoke = sanitizeSpokeSlug(body.spoke_id);

    async function isAuthorizedHubOrSpokeStaff(uid: string): Promise<boolean> {
      const { data: hubProf } = await supabase
        .from("profiles")
        .select("role, is_banned")
        .eq("id", uid)
        .maybeSingle();
      if (hubProf?.is_banned) return false;
      const hubRole = String(hubProf?.role || "").toLowerCase();
      if (HUB_BROADCAST_ROLES.has(hubRole)) return true;

      if (targetSpoke) {
        const { data: gameRow } = await supabase
          .from("sanctuary_games")
          .select("id, supabase_url, supabase_anon_key")
          .ilike("schema_id", targetSpoke)
          .maybeSingle();
        if (gameRow?.id && gameRow?.supabase_url && gameRow?.supabase_anon_key) {
          let pairwiseUid: string | null = null;
          try {
            pairwiseUid = await derivePairwiseSpokeUserId(String(gameRow.id), uid);
          } catch {
            pairwiseUid = null;
          }
          if (!pairwiseUid) return false;
          const spokeDb = createClient(
            gameRow.supabase_url,
            gameRow.supabase_anon_key,
            SERVER_AUTH_OPTS
          );
          let { data: spokeProf, error: spErr } = await spokeDb
            .from("profiles")
            .select("role, is_banned")
            .eq("id", pairwiseUid)
            .maybeSingle();
          if (
            spErr &&
            (String(spErr.code || "") === "42501" ||
              /permission denied/i.test(String(spErr.message || "")))
          ) {
            const fb = await spokeDb
              .from("profiles")
              .select("role")
              .eq("id", pairwiseUid)
              .maybeSingle();
            spokeProf = fb.data ? { ...fb.data, is_banned: false } : null;
          }
          const spokeRole = String(spokeProf?.role || "").toLowerCase();
          if (!spokeProf?.is_banned && SPOKE_BROADCAST_ROLES.has(spokeRole)) {
            return true;
          }
        }
      }
      return false;
    }

    // Enforce strict authorization on broadcast & user_notification push types when called externally
    if (!isTrustedInternalCaller) {
      if (pushType === "broadcast") {
        if (!callerUserId) {
          return new Response(
            JSON.stringify({ success: false, error: "Authentication required for broadcast push" }),
            { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const authorizedBroadcast = await isAuthorizedHubOrSpokeStaff(callerUserId);

        if (!authorizedBroadcast) {
          return new Response(
            JSON.stringify({ success: false, error: "Forbidden: Staff clearance required for broadcast push" }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else if (pushType === "user_notification") {
        if (!callerUserId) {
          return new Response(
            JSON.stringify({ success: false, error: "Authentication required for user notification push" }),
            { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const targetUid = String(body.user_id || "").trim();
        if (!targetUid || (targetUid !== callerUserId && !(await isAuthorizedHubOrSpokeStaff(callerUserId)))) {
          return new Response(
            JSON.stringify({ success: false, error: "Forbidden: Cannot push notifications to another citizen" }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else if (pushType === "user_notification_batch") {
        if (!callerUserId) {
          return new Response(
            JSON.stringify({ success: false, error: "Authentication required for batch push" }),
            { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const authorizedBatch = await isAuthorizedHubOrSpokeStaff(callerUserId);
        if (!authorizedBatch) {
          return new Response(
            JSON.stringify({ success: false, error: "Forbidden: Staff or internal trigger required for batch push" }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else if (
        pushType !== "passkey_handshake" &&
        pushType !== "blueprint_staging" &&
        pushType !== "companion_radar"
      ) {
        return new Response(
          JSON.stringify({ success: false, error: "Unsupported push type" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const defaultNotifUrl = buildDefaultSpokePath(
      targetSpoke,
      "open_notifications=1"
    );

    let subscriptions: any[] = [];
    let notifPayload: Record<string, any> = {
      title: sanitizeText(body.title || "Sanctuary OS", 80),
      body: sanitizeText(body.body || "New Sanctuary OS notification.", 160),
      actionTypeId: String(body.actionTypeId || "GEN"),
      tag: String(body.tag || body.unique_id || `sanctuary_${Date.now()}`),
      url: sanitizeRelativePushUrl(body.url, defaultNotifUrl),
      data: body.data || {},
    };
    let urgency: "very-low" | "low" | "normal" | "high" = "normal";
    let ttl = 86400;

    let batchDeliveries: Array<{ sub: any; payload: Record<string, any> }> | null = null;
    if (pushType === "user_notification_batch") {
      const items = Array.isArray(body.items) ? body.items.slice(0, 1000) : [];
      const itemByUserHash = new Map<string, any>();
      const itemByUserId = new Map<string, any>();
      for (const rawItem of items) {
        const uid = String(rawItem?.user_id || "").trim();
        if (uid && !itemByUserId.has(uid)) {
          itemByUserId.set(uid, rawItem);
          const uHash = await sha256HexUtf8(`sanctuary_push_user_v1:${uid}`);
          itemByUserHash.set(uHash, rawItem);
        }
      }
      const userHashes = Array.from(itemByUserHash.keys());
      const fetchedSubs: any[] = [];
      for (let i = 0; i < userHashes.length; i += 200) {
        const chunk = userHashes.slice(i, i + 200);
        const { data } = await supabase
          .from("pwa_push_subscriptions")
          .select("*")
          .in("user_hash", chunk);
        if (Array.isArray(data)) {
          fetchedSubs.push(...data);
        }
      }
      urgency = "high";
      batchDeliveries = [];
      for (const sub of fetchedSubs) {
        const item =
          itemByUserHash.get(String(sub?.user_hash || "")) ||
          itemByUserId.get(String(sub?.user_id || ""));
        if (!item) continue;
        const category = mapNotifTypeToCategory(item.notif_type);
        if (!shouldSendForCategory(sub.prefs, category, targetSpoke || "global")) {
          continue;
        }
        const subSpoke =
          targetSpoke ||
          sanitizeSpokeSlug(sub?.prefs?.default_spoke) ||
          (Array.isArray(sub?.subscribed_spokes)
            ? sanitizeSpokeSlug(
                sub.subscribed_spokes.find((s: string) => s && s !== "global")
              )
            : "");
        batchDeliveries.push({
          sub,
          payload: {
            title: sanitizeText(item.title || "Sanctuary OS", 80),
            body: sanitizeText(item.body || "You have a new notification.", 160),
            actionTypeId: category.toUpperCase(),
            tag: String(item.unique_id || `notif_${Date.now()}`),
            url: buildDefaultSpokePath(subSpoke, "open_notifications=1"),
            data: {
              actionTypeId: category.toUpperCase(),
              spokeId: targetSpoke || "global",
            },
          },
        });
      }
      subscriptions = batchDeliveries.map((d) => d.sub);
    } else if (pushType === "passkey_handshake") {
      const handshakeToken = String(body.handshake_token || "").trim();
      const legacyHandshakeToken = String(body.legacy_handshake_token || "").trim();
      const candidateTokens = Array.from(
        new Set(
          [handshakeToken, legacyHandshakeToken].filter((tok) => tok.length >= 16)
        )
      );
      if (candidateTokens.length === 0) {
        return new Response(
          JSON.stringify({ sent: 0, reason: "missing_handshake_token" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data } = await supabase
        .from("pwa_push_subscriptions")
        .select("*")
        .in("handshake_token", candidateTokens);

      subscriptions = data || [];
      urgency = "high";
      ttl = 180;
      notifPayload = {
        title: sanitizeText(
          body.title || "Approve Rig Passkey Handshake",
          80
        ),
        body: sanitizeText(
          body.body ||
            "A companion rig is requesting live FIDO2 Passkey approval. Tap to verify.",
          160
        ),
        actionTypeId: "PASSKEY_HANDSHAKE",
        tag: `passkey_handshake_${handshakeToken.slice(0, 16)}`,
        url: buildDefaultSpokePath(targetSpoke, "open_passkey_handshake=1"),
        data: {
          actionTypeId: "PASSKEY_HANDSHAKE",
          ...(body.data || {}),
        },
      };
    } else if (pushType === "blueprint_staging") {
      const stagingToken = String(body.staging_token || "").trim();
      if (stagingToken.length < 16) {
        return new Response(
          JSON.stringify({ sent: 0, reason: "missing_staging_token" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data } = await supabase
        .from("pwa_push_subscriptions")
        .select("*")
        .eq("staging_token", stagingToken);

      subscriptions = data || [];
      urgency = "high";
      ttl = 3600;
      notifPayload = {
        title: sanitizeText(
          body.title || "Blueprint Staged to Signature Queue",
          80
        ),
        body: sanitizeText(
          body.body ||
            "A new encrypted Blueprint payload is ready in your Signature Queue.",
          160
        ),
        actionTypeId: "SIGNATURE_QUEUE",
        tag: `sig_queue_${stagingToken.slice(0, 16)}`,
        url: defaultNotifUrl,
        data: {
          actionTypeId: "SIGNATURE_QUEUE",
          ...(body.data || {}),
        },
      };
    } else if (pushType === "companion_radar") {
      const companionToken = String(body.companion_token || "").trim();
      if (companionToken.length < 16) {
        return new Response(
          JSON.stringify({ sent: 0, reason: "missing_companion_token" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data } = await supabase
        .from("pwa_push_subscriptions")
        .select("*")
        .eq("companion_token", companionToken);

      subscriptions = (data || []).filter((sub: any) =>
        shouldSendForCategory(sub.prefs, "mod_alerts", targetSpoke || "global")
      );
      urgency = "high";
      notifPayload = {
        title: sanitizeText(body.title || "Vault Companion Radar Alert", 80),
        body: sanitizeText(
          body.body || "New updates or alerts detected in your Vault.",
          160
        ),
        actionTypeId: "MOD_ALERTS",
        tag: String(
          body.unique_id || `companion_radar_${companionToken.slice(0, 12)}`
        ),
        url: defaultNotifUrl,
        data: {
          actionTypeId: "MOD_ALERTS",
          ...(body.data || {}),
        },
      };
    } else if (pushType === "user_notification") {
      const userId = String(body.user_id || "").trim();
      if (!userId) {
        return new Response(
          JSON.stringify({ sent: 0, reason: "missing_user_id" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const category = mapNotifTypeToCategory(body.notif_type);
      const userHash = await sha256HexUtf8(`sanctuary_push_user_v1:${userId}`);
      const { data } = await supabase
        .from("pwa_push_subscriptions")
        .select("*")
        .eq("user_hash", userHash);

      subscriptions = (data || []).filter((sub: any) =>
        shouldSendForCategory(sub.prefs, category, targetSpoke || "global")
      );
      urgency = "high";
      notifPayload = {
        title: sanitizeText(body.title || "Sanctuary OS", 80),
        body: sanitizeText(body.body || "You have a new notification.", 160),
        actionTypeId: category.toUpperCase(),
        tag: String(body.unique_id || `notif_${Date.now()}`),
        url: defaultNotifUrl,
        data: {
          actionTypeId: category.toUpperCase(),
          spokeId: targetSpoke || "global",
        },
      };
    } else if (pushType === "broadcast") {
      const rawAudience = String(body.target_audience || "").trim().toLowerCase();
      if (
        rawAudience.includes("wayfinder") ||
        rawAudience.includes("internal_pipeline") ||
        rawAudience.includes("oversight") ||
        rawAudience.includes("keeper")
      ) {
        return new Response(
          JSON.stringify({ sent: 0, reason: "restricted_internal_audience_suppressed" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const spokeId = targetSpoke || "global";
      const category = mapNotifTypeToCategory(body.broadcast_type);
      const pagedSubs: any[] = [];
      let offset = 0;
      const PAGE_SIZE = 1000;
      while (offset < 250_000) {
        const { data, error: pgErr } = await supabase
          .from("pwa_push_subscriptions")
          .select("*")
          .contains("subscribed_spokes", [spokeId])
          .order("endpoint", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);
        if (pgErr || !Array.isArray(data) || data.length === 0) break;
        pagedSubs.push(...data);
        if (data.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      subscriptions = pagedSubs.filter((sub: any) =>
        shouldSendForCategory(sub.prefs, category, spokeId)
      );
      urgency =
        category === "defcon" || category === "alert_banner" ? "high" : "normal";
      notifPayload = {
        title: sanitizeText(body.title || "Sanctuary OS Dispatch", 80),
        body: sanitizeText(body.body || "New broadcast dispatch.", 160),
        actionTypeId: category.toUpperCase(),
        tag: String(body.unique_id || `bc_${Date.now()}`),
        url: defaultNotifUrl,
        data: {
          actionTypeId: category.toUpperCase(),
          spokeId,
        },
      };
    }

    const deliveryList: Array<{ sub: any; payload?: Record<string, any> }> = (
      batchDeliveries || subscriptions.map((sub: any) => ({ sub }))
    ).filter(({ sub }) => {
      if (excludeEndpoint && sub?.endpoint === excludeEndpoint) return false;
      return (
        sub?.endpoint &&
        sub?.p256dh &&
        sub?.auth &&
        isAllowedWebPushEndpoint(String(sub.endpoint))
      );
    });

    let sentCount = 0;
    const staleEndpoints: string[] = [];
    const PUSH_CONCURRENCY = 40;

    for (let i = 0; i < deliveryList.length; i += PUSH_CONCURRENCY) {
      const chunk = deliveryList.slice(i, i + PUSH_CONCURRENCY);
      await Promise.all(
        chunk.map(async ({ sub, payload: overridePayload }) => {
          const subSpoke =
            targetSpoke ||
            sanitizeSpokeSlug(sub?.prefs?.default_spoke) ||
            (Array.isArray(sub?.subscribed_spokes)
              ? sanitizeSpokeSlug(
                  sub.subscribed_spokes.find((s: string) => s && s !== "global")
                )
              : "");
          const fallbackSubUrl =
            pushType === "passkey_handshake"
              ? buildDefaultSpokePath(subSpoke, "open_passkey_handshake=1")
              : buildDefaultSpokePath(subSpoke, "open_notifications=1");
          const subUrl =
            pushType === "passkey_handshake"
              ? fallbackSubUrl
              : sanitizeRelativePushUrl(body.url, fallbackSubUrl);
          const perSubPayload = overridePayload || {
            ...notifPayload,
            url: subUrl,
          };
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: {
                  p256dh: sub.p256dh,
                  auth: sub.auth,
                },
              },
              JSON.stringify(perSubPayload),
              {
                TTL: ttl,
                urgency,
              }
            );
            sentCount++;
          } catch (err: any) {
            const status = Number(err?.statusCode || 0);
            if (status === 404 || status === 410) {
              staleEndpoints.push(sub.endpoint);
            } else {
              console.warn(
                "Web push delivery error:",
                status,
                err?.message || err
              );
            }
          }
        })
      );
    }

    for (let i = 0; i < staleEndpoints.length; i += 200) {
      await supabase
        .from("pwa_push_subscriptions")
        .delete()
        .in("endpoint", staleEndpoints.slice(i, i + 200));
    }

    return new Response(
      JSON.stringify({
        success: true,
        sent: sentCount,
        pruned: staleEndpoints.length,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: false,
        error: err?.message || String(err),
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
