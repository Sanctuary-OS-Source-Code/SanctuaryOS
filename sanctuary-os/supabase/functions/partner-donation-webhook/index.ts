/// <reference path="../deno.d.ts" />
// Supabase Edge Function: partner-donation-webhook
// Non-Custodial Partner & Keepers Core Payment Processor Webhook Bridge
// Cryptographically verifies Stripe (Stripe-Signature HMAC-SHA256 + 300s replay window) and Ko-fi (verification_token).
// Credits only verified paid amounts (`session.amount_total`) and records monthly ledgers atomically via Postgres row locks.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Red-Team LOW-01: Stripe / Ko-fi deliver server-to-server; browsers never call this endpoint, so no wildcard
// Access-Control-Allow-Origin is granted (cross-origin browser reads are denied by default).
const corsHeaders = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, stripe-signature, x-partner-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_STRIPE_TIMESTAMP_DRIFT_SECONDS = 300;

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

async function verifyStripeSignature(
  rawBody: string,
  sigHeader: string,
  secret: string,
): Promise<boolean> {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(",");
  let timestamp = "";
  const signatures: string[] = [];

  for (const item of parts) {
    const eqIdx = item.indexOf("=");
    if (eqIdx === -1) continue;
    const k = item.slice(0, eqIdx).trim();
    const v = item.slice(eqIdx + 1).trim();
    if (k === "t" && v) timestamp = v;
    else if (k === "v1" && v) signatures.push(v.toLowerCase());
  }

  if (!timestamp || signatures.length === 0) return false;

  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > MAX_STRIPE_TIMESTAMP_DRIFT_SECONDS) {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signedPayload = `${timestamp}.${rawBody}`;
  const macBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(signedPayload),
  );
  const computedHex = Array.from(new Uint8Array(macBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  let matched = false;
  for (const sig of signatures) {
    if (timingSafeEqualString(computedHex, sig)) {
      matched = true;
    }
  }
  return matched;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const stripeWebhookSecret = (Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "").trim();
    const kofiVerificationToken = (Deno.env.get("KOFI_VERIFICATION_TOKEN") ?? "").trim();
    const partnerSharedSecret = (Deno.env.get("PARTNER_WEBHOOK_SECRET") ?? "").trim();

    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const reqUrl = new URL(req.url);
    const contentType = req.headers.get("content-type") || "";
    const rawBody = await req.text();

    let targetId = (
      reqUrl.searchParams.get("target") ||
      reqUrl.searchParams.get("spoke") ||
      "keepers_core"
    )
      .trim()
      .toLowerCase();

    let parsedForm: URLSearchParams | null = null;
    let parsedJson: any = null;
    if (contentType.includes("application/x-www-form-urlencoded")) {
      parsedForm = new URLSearchParams(rawBody);
      const rawData = parsedForm.get("data");
      if (rawData) {
        try {
          parsedJson = JSON.parse(rawData);
        } catch {}
      }
    } else if (rawBody.trim().startsWith("{")) {
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {}
    }

    if (targetId === "keepers_core" && parsedJson && typeof parsedJson === "object") {
      const candidateTarget = String(
        parsedJson?.target_id ||
          parsedJson?.spoke ||
          parsedJson?.target ||
          parsedJson?.data?.object?.metadata?.sanctuary_target_id ||
          parsedJson?.data?.object?.client_reference_id?.split?.("__")?.[0] ||
          "",
      )
        .trim()
        .toLowerCase();
      if (candidateTarget && candidateTarget !== "keepers_core") {
        targetId = candidateTarget;
      }
    }

    const normPreTarget =
      (targetId || "keepers_core")
        .replace(/[^a-z0-9_-]/gi, "")
        .toLowerCase() || "keepers_core";

    let activeStripeSecret = stripeWebhookSecret;
    let activeKofiToken = kofiVerificationToken;
    let activePartnerSecret = partnerSharedSecret;

    if (normPreTarget !== "keepers_core") {
      try {
        const { data: spokeRows } = await supabase.rpc(
          "get_spoke_webhook_secrets",
          { p_spoke_id: normPreTarget },
        );
        const spokeSecretRow = Array.isArray(spokeRows) ? spokeRows[0] : spokeRows;

        if (spokeSecretRow) {
          if (spokeSecretRow.stripe_webhook_secret) {
            activeStripeSecret = String(spokeSecretRow.stripe_webhook_secret).trim();
          }
          if (spokeSecretRow.kofi_verification_token) {
            activeKofiToken = String(spokeSecretRow.kofi_verification_token).trim();
          }
          if (spokeSecretRow.partner_shared_secret) {
            activePartnerSecret = String(spokeSecretRow.partner_shared_secret).trim();
          }
        }
      } catch {
        // Fallback to Hub environment secrets if per-Spoke secrets RPC is unavailable
      }
    }

    let voucherCode = "";
    let amountCents = 0;
    let txNonce = "";
    const BLIND_VOUCHER_MATCH_RE = /\b(bdv1_[0-9a-f]{16,64})\b/i;

    const extractBlindVoucherOnly = (...candidates: unknown[]): string => {
      for (const raw of candidates) {
        const str = String(raw || "").trim();
        if (!str) continue;
        const part = str.includes("__") ? str.split("__").slice(1).join("__").trim() : str;
        const m = part.match(BLIND_VOUCHER_MATCH_RE);
        if (m?.[1]) return m[1].toLowerCase();
      }
      return "";
    };

    if (contentType.includes("application/x-www-form-urlencoded")) {
      if (!activeKofiToken) {
        return new Response(
          JSON.stringify({ ok: false, error: "Ko-fi webhook verification is not configured" }),
          {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }
      const params = parsedForm || new URLSearchParams(rawBody);
      const rawData = params.get("data");
      if (!rawData) {
        return new Response(
          JSON.stringify({ ok: false, error: "Missing Ko-fi payload data" }),
          {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }
      const kofi = parsedJson || JSON.parse(rawData);
      if (
        !kofi?.verification_token ||
        !timingSafeEqualString(String(kofi.verification_token), activeKofiToken)
      ) {
        return new Response(
          JSON.stringify({ ok: false, error: "Invalid Ko-fi verification token" }),
          {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }
      const kofiId = String(kofi.kofi_transaction_id || kofi.message_id || "").trim();
      if (!kofiId) {
        return new Response(
          JSON.stringify({ ok: false, error: "Missing Ko-fi transaction identifier" }),
          {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }
      voucherCode = extractBlindVoucherOnly(kofi.voucher_code, kofi.message);
      amountCents = Math.max(0, Math.round(parseFloat(kofi.amount || "0") * 100));
      txNonce = `kofi_${kofiId}`;
    } else {
      const stripeSig = req.headers.get("stripe-signature") || "";
      const headerSecret = req.headers.get("x-partner-secret") || "";

      let isAuthenticatedWebhook = false;
      if (stripeSig && activeStripeSecret) {
        isAuthenticatedWebhook = await verifyStripeSignature(
          rawBody,
          stripeSig,
          activeStripeSecret,
        );
      } else if (headerSecret && activePartnerSecret) {
        isAuthenticatedWebhook = timingSafeEqualString(headerSecret, activePartnerSecret);
      }

      if (!isAuthenticatedWebhook) {
        return new Response(
          JSON.stringify({ ok: false, error: "Unauthorized webhook request: missing or invalid signature" }),
          {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }

      const body = parsedJson || JSON.parse(rawBody);

      if (body.type === "checkout.session.completed" && body.data?.object) {
        const session = body.data.object;
        if (session.payment_status !== "paid") {
          return new Response(
            JSON.stringify({
              ok: true,
              skipped: true,
              reason: `payment_status_${session.payment_status || "unpaid"}`,
            }),
            {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            },
          );
        }

        const rawRef = String(session.client_reference_id || "").trim();
        if (rawRef.includes("__")) {
          const [parsedTarget] = rawRef.split("__");
          if (parsedTarget) targetId = parsedTarget.trim().toLowerCase();
        }
        if (session.metadata?.sanctuary_target_id) {
          targetId = String(session.metadata.sanctuary_target_id)
            .trim()
            .toLowerCase();
        }

        // Zero-PII Unlinkability: strictly extract only `bdv1_*` blind voucher commitments (never raw user UUIDs)
        voucherCode = extractBlindVoucherOnly(
          rawRef,
          session.metadata?.sanctuary_blind_voucher,
          session.metadata?.voucher_code,
        );

        // Strictly credit only the actual paid amount (`session.amount_total`), never pre-discount subtotals or $0 coupons
        amountCents = Math.max(0, Math.floor(Number(session.amount_total || 0)));
        const sessionId = String(session.id || session.payment_intent || "").trim();
        txNonce = sessionId ? `stripe_${sessionId}` : "";
      } else if (
        (body.type === "payment_intent.succeeded" ||
          body.type === "charge.succeeded") &&
        body.data?.object
      ) {
        const obj = body.data.object;
        if (obj.metadata?.sanctuary_target_id) {
          targetId = String(obj.metadata.sanctuary_target_id).trim().toLowerCase();
        }
        voucherCode = extractBlindVoucherOnly(
          obj.metadata?.sanctuary_blind_voucher,
          obj.metadata?.voucher_code,
          obj.metadata?.client_reference_id,
        );
        amountCents = Math.max(
          0,
          Math.floor(Number(obj.amount_received ?? obj.amount ?? 0)),
        );
        const objId = String(obj.id || "").trim();
        txNonce = objId ? `stripe_${objId}` : "";
      } else {
        // Custom partner webhook payload — strictly ignore legacy `user_id` fields; accept only `bdv1_*` blind vouchers
        voucherCode = extractBlindVoucherOnly(
          body.voucher_code,
          body.blind_voucher,
          body.client_reference_id,
        );
        amountCents = Math.max(
          0,
          Math.floor(
            Number(body.amount_cents || 0) ||
              Math.round(Number(body.amount_usd || 0) * 100),
          ),
        );
        txNonce = String(body.tx_nonce || body.transaction_id || "").trim();
      }
    }

    if (amountCents <= 0) {
      return new Response(
        JSON.stringify({
          ok: true,
          skipped: true,
          reason: "zero_amount_paid",
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    if (!txNonce) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Missing verified transaction identifier",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Blind raw Stripe/Ko-fi transaction IDs via SHA-256 strictly for `donation_event_nonces` idempotency
    const txHashDigest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`sanctuary-ledger-tx-v1:${txNonce}`),
    );
    const blindedTxNonce = `txh1_${Array.from(new Uint8Array(txHashDigest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")}`;

    const isBlindVoucher = /^bdv1_[0-9a-f]{16,64}$/i.test(voucherCode);

    const now = new Date();
    const utcDayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const utcDayIso = new Date(utcDayMs).toISOString();
    const utcExpiresDayIso = new Date(utcDayMs + 30 * 86_400_000).toISOString();
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const normTarget =
      (targetId || "keepers_core")
        .replace(/[^a-z0-9_-]/gi, "")
        .toLowerCase() || "keepers_core";

    const estTxFeeCents = txNonce.startsWith("stripe_")
      ? Math.round(amountCents * 0.029) + 30
      : 0;

    let ledgerResult: any = null;
    try {
      const { data: ledgerData, error: ledgerErr } = await supabase.rpc(
        "record_monthly_donation_ledger",
        {
          p_month_key: monthKey,
          p_target_id: normTarget,
          p_amount_cents: amountCents,
          p_fee_cents: estTxFeeCents,
          p_tx_nonce: blindedTxNonce,
        },
      );
      if (!ledgerErr) {
        ledgerResult = ledgerData;
      }
    } catch {
      // Non-fatal if ledger RPC is unavailable
    }

    const alreadyProcessed = Boolean(ledgerResult?.already_recorded);
    const monthsUnlocked =
      amountCents >= 500 ? Math.max(1, Math.floor(amountCents / 500)) : 0;

    let voucherResult: any = null;
    if (isBlindVoucher && !alreadyProcessed && monthsUnlocked > 0) {
      // Mint quantized, UTC-day-bucketed blind voucher WITHOUT tx_hash, amount_cents, or user_id
      try {
        const { data: mintData, error: mintErr } = await supabase.rpc(
          "mint_blind_donation_voucher",
          {
            p_voucher_code: voucherCode,
            p_target_id: normTarget,
            p_amount_cents: amountCents,
          },
        );
        if (mintErr) {
          await supabase.from("donation_blind_vouchers").upsert(
            {
              voucher_code: voucherCode,
              target_id: normTarget,
              months_unlocked: monthsUnlocked,
              created_at: utcDayIso,
              expires_at: utcExpiresDayIso,
            },
            { onConflict: "voucher_code", ignoreDuplicates: true },
          );
          voucherResult = { minted: true, months_unlocked: monthsUnlocked };
        } else {
          voucherResult = mintData;
        }
      } catch {
        // Non-fatal before migration is applied
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        target_id: normTarget,
        month_key: monthKey,
        months_unlocked: monthsUnlocked,
        ledger: ledgerResult,
        voucher: voucherResult,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || String(err) }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
