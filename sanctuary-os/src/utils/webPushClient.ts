import { supabaseAuth } from "../supabase";
import { useStore } from "../store";
import { isDesktop } from "./envUtils";
import { derivePushWakeupChannelTokens } from "./staging-crypto/cryptoPrimitives";
import { resolveStagingVaultSecret } from "./stagingCrypto";
import {
  ALL_NOTIFICATION_CATEGORIES,
  SPOKE_NOTIFICATION_CATEGORIES,
  getNotificationMode,
  getNotificationDeviceRouting,
  getAllowedCrossWorkspaceSpokes,
} from "./notificationHelper";

export const SANCTUARY_VAPID_PUBLIC_KEY =
  "BNEN-qXNz4yWH-8jvscpZ1_VmPpcZjz-lweOwvk8YnhRwrzxW0i7h5KvS4HtaJfpqMWJBxqtKRT4XxvlOEAqpeA";

const LOCAL_PUSH_ENDPOINT_KEY = "sanctuary_pwa_push_endpoint";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function getLocalPushEndpoint(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(LOCAL_PUSH_ENDPOINT_KEY) || "";
  } catch {
    return "";
  }
}

function buildNotificationPrefsSnapshot(spokeIds: string[]): Record<string, any> {
  const prefs: Record<string, any> = {
    os_enabled:
      typeof localStorage !== "undefined"
        ? localStorage.getItem("sanctuary_os_notifications_enabled") !== "false"
        : true,
    device_routing: getNotificationDeviceRouting(),
  };
  for (const cat of ALL_NOTIFICATION_CATEGORIES) {
    prefs[cat] = getNotificationMode(cat);
  }
  for (const spokeId of spokeIds) {
    if (!spokeId || spokeId === "global") continue;
    for (const cat of SPOKE_NOTIFICATION_CATEGORIES) {
      prefs[`${spokeId}:${cat}`] = getNotificationMode(cat, spokeId);
    }
  }
  return prefs;
}

let syncInFlight: Promise<boolean> | null = null;

export async function syncPwaWebPushSubscription(): Promise<boolean> {
  if (
    isDesktop() ||
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return false;
  }

  if (window.Notification.permission !== "granted") {
    return false;
  }

  if (syncInFlight) {
    return syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        reg = await navigator.serviceWorker.register("/sw.js");
      }
      await navigator.serviceWorker.ready;

      const expectedKeyBytes = urlBase64ToUint8Array(SANCTUARY_VAPID_PUBLIC_KEY);
      let sub = await reg.pushManager.getSubscription();
      if (sub && sub.options?.applicationServerKey) {
        const existingBytes = new Uint8Array(sub.options.applicationServerKey);
        const keyChanged =
          existingBytes.length !== expectedKeyBytes.length ||
          existingBytes.some((b, idx) => b !== expectedKeyBytes[idx]);
        if (keyChanged) {
          try {
            await sub.unsubscribe();
          } catch {}
          sub = null;
        }
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKeyBytes as unknown as BufferSource,
        });
      }

      const subJson = sub.toJSON();
      const endpoint = subJson?.endpoint || "";
      const p256dh = subJson?.keys?.p256dh || "";
      const auth = subJson?.keys?.auth || "";
      if (!endpoint || !p256dh || !auth) {
        return false;
      }

      try {
        localStorage.setItem(LOCAL_PUSH_ENDPOINT_KEY, endpoint);
      } catch {}

      const state = useStore.getState();
      const { data: sessionData } = await supabaseAuth.auth.getSession();
      const user = sessionData?.session?.user || state.session?.user;
      const userId = user?.id || null;

      let userHash: string | null = null;
      let handshakeToken: string | null = null;
      let stagingToken: string | null = null;
      let companionToken: string | null = null;

      if (userId) {
        userHash = await sha256Hex(`sanctuary_push_user_v1:${userId}`);
        const vaultSecret = await resolveStagingVaultSecret(userId);
        handshakeToken = await sha256Hex(
          `sanctuary_citizen_passkey_handshake_v3:${userId}:${vaultSecret}`
        );
        const wakeupTokens = await derivePushWakeupChannelTokens(userId);
        stagingToken = wakeupTokens.stagingPushToken;
        companionToken = wakeupTokens.companionPushToken;
      }

      const workspaces = state.workspaces || [];
      const allSpokeIds = Array.from(
        new Set(
          workspaces
            .map((w: any) => String(w.schema_id || w.game_id || w.id || "").trim())
            .filter((id: string) => id && id !== "default_workspace")
        )
      );
      const allowedSpokes = getAllowedCrossWorkspaceSpokes(allSpokeIds);
      const activeWsId = String(state.activeWorkspaceId || "").trim();
      const subscribedSpokes = Array.from(
        new Set([
          "global",
          ...allowedSpokes,
          ...(activeWsId && activeWsId !== "default_workspace" ? [activeWsId] : []),
        ])
      );

      const prefs = buildNotificationPrefsSnapshot(subscribedSpokes);
      const lastActiveWs =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("sanctuary_last_active_workspace") || ""
          : "";
      prefs.default_spoke =
        activeWsId && activeWsId !== "default_workspace" && activeWsId !== "global"
          ? activeWsId
          : lastActiveWs && lastActiveWs !== "default_workspace" && lastActiveWs !== "global"
            ? lastActiveWs
            : allowedSpokes[0] || "global";

      // Zero-PII De-Linked Subscription: user_id and device_label are omitted so push endpoints
      // can never be cross-joined with citizen_staging_queue.user_token or leaked to third-party Spokes.
      const rowPayload = {
        endpoint,
        p256dh,
        auth,
        user_id: null,
        user_hash: userHash,
        handshake_token: handshakeToken,
        staging_token: stagingToken,
        companion_token: companionToken,
        device_label: null,
        subscribed_spokes: subscribedSpokes,
        prefs,
        updated_at: new Date().toISOString(),
      };

      await supabaseAuth.rpc("upsert_pwa_push_subscription", {
        p_payload: rowPayload,
      });

      return true;
    } catch (err) {
      console.warn("PWA Web Push subscription sync skipped:", err);
      return false;
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

let vapidNotConfiguredForSession = false;

export async function triggerPwaWebPush(
  payload: Record<string, any>
): Promise<void> {
  if (vapidNotConfiguredForSession) return;
  try {
    const excludeEndpoint = getLocalPushEndpoint();
    const { data, error } = await supabaseAuth.functions.invoke("pwa-web-push", {
      body: {
        ...payload,
        ...(excludeEndpoint ? { exclude_endpoint: excludeEndpoint } : {}),
      },
    });
    if (
      data?.reason === "vapid_not_configured" ||
      String(error?.message || "").includes("503")
    ) {
      vapidNotConfiguredForSession = true;
    }
  } catch {
    // Non-blocking background push trigger
  }
}

