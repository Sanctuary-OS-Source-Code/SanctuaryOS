/**
 * Red-Team MED-01 (Column 1): Keeper-side statutory vault crypto for the browser.
 *
 * The seal/open/keygen primitives live in ONE shared module
 * (`supabase/functions/game-gateway/statutoryOfflineSeal.ts`) that is imported by the Deno edge runtime
 * (via the pinned `npm:@noble/post-quantum@<ver>` specifier) and by the frontend/Vitest (via the
 * `resolve.alias` in `vite.config.ts` → the identically pinned `@noble/post-quantum` package).
 *
 * The Keeper's offline PRIVATE key never leaves the browser: the gateway only releases sealed
 * envelopes, and `unsealStatutoryEnvelopeLocally` decrypts them client-side.
 */
import {
  HYBRID_PRIVATE_BUNDLE_PREFIX,
  generateHybridOfflineKeyBundle,
  isOfflineAsymEnvelope,
  openOfflineSealedEnvelope,
  serializeHybridPrivateBundle,
  serializeHybridPublicBundle,
} from "../../supabase/functions/game-gateway/statutoryOfflineSeal.ts";

export {
  HYBRID_ALG_ID,
  HYBRID_PRIVATE_BUNDLE_PREFIX,
  HYBRID_PUBLIC_BUNDLE_PREFIX,
} from "../../supabase/functions/game-gateway/statutoryOfflineSeal.ts";
export { isOfflineAsymEnvelope };

export type HybridOfflineKeyMaterial = {
  kid: string;
  publicBundle: string;
  privateBundle: string;
};

export async function generateHybridOfflineKeyMaterial(): Promise<HybridOfflineKeyMaterial> {
  const { publicBundle, privateBundle } = await generateHybridOfflineKeyBundle();
  return {
    kid: publicBundle.kid,
    publicBundle: serializeHybridPublicBundle(publicBundle),
    privateBundle: serializeHybridPrivateBundle(privateBundle),
  };
}

/** Lightweight client-side shape check for pasted offline private key material. */
export function detectOfflinePrivateKeyFormat(raw: string): "hybrid" | "legacy_p256" | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (text.startsWith(HYBRID_PRIVATE_BUNDLE_PREFIX)) return "hybrid";
  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text);
      if (obj?.v === 2 && obj?.dk && obj?.ecdh?.d) return "hybrid";
      if (obj?.kty === "EC" && obj?.crv === "P-256" && obj?.d) return "legacy_p256";
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Decrypts a gateway-released sealed envelope entirely in the browser.
 * `expectedAadContext` MUST be computed by the client from the record it asked for (e.g. `dmca:<id>`),
 * never trusted from the server, so a swapped/transplanted envelope fails AES-GCM authentication.
 */
export async function unsealStatutoryEnvelopeLocally(params: {
  sealedEnvelope: string;
  expectedAadContext: string;
  serverAadContext?: string | null;
  privateKeyMaterial: string;
}): Promise<Record<string, any> | null> {
  const { sealedEnvelope, expectedAadContext, serverAadContext, privateKeyMaterial } = params;
  if (!isOfflineAsymEnvelope(sealedEnvelope)) return null;
  if (serverAadContext && serverAadContext !== expectedAadContext) return null;
  return await openOfflineSealedEnvelope(sealedEnvelope, expectedAadContext, privateKeyMaterial.trim());
}
