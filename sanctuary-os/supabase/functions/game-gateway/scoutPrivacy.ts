/// <reference path="../deno.d.ts" />

function decodeHexBytes32(hexStr: string): Uint8Array | null {
  const clean = String(hexStr || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(clean)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function resolveHubBlindScoutSecretBytes(explicitSecret?: Uint8Array | string): Uint8Array {
  if (explicitSecret instanceof Uint8Array && explicitSecret.byteLength > 0) {
    return explicitSecret;
  }
  if (typeof explicitSecret === 'string' && explicitSecret.trim().length > 0) {
    const clean = explicitSecret.trim();
    return decodeHexBytes32(clean) ?? new TextEncoder().encode(clean);
  }

  const denoEnv =
    typeof Deno !== 'undefined' && Deno && typeof Deno.env?.get === 'function'
      ? Deno.env
      : null;

  const candidates = [
    denoEnv?.get('SPOKE_VAULT_MASTER_KEY'),
    denoEnv?.get('SUPABASE_SERVICE_ROLE_KEY'),
    denoEnv?.get('SUPABASE_JWT_SECRET'),
  ];

  for (const raw of candidates) {
    const clean = String(raw || '').trim();
    if (clean.length > 0) {
      return decodeHexBytes32(clean) ?? new TextEncoder().encode(clean);
    }
  }

  throw new Error('Missing Keepers Core secret material for blind Scout deduplication');
}

/**
 * Computes a Keepers-Core-keyed, per-Spoke, per-DNA-hash blind HMAC-SHA256 tag.
 * - Unreversible by Partner Spoke database admins (Keepers Core master secret never leaves the Hub).
 * - Unlinkable across different artifacts/mods (including dnaHash inside the HMAC prevents cross-mod correlation).
 * - Deterministic for (spokeId, dnaHash, userId) so a single Citizen cannot stuff duplicate pending Scout votes.
 */
export async function computeBlindScoutDedupTag(
  spokeId: string,
  dnaHash: string,
  userId: string,
  explicitSecret?: Uint8Array | string
): Promise<string> {
  const cleanSpokeId = String(spokeId || '').trim().toLowerCase();
  const cleanDnaHash = String(dnaHash || '').trim().toLowerCase();
  const cleanUserId = String(userId || '').trim().toLowerCase();
  if (!cleanSpokeId || !cleanDnaHash || !cleanUserId) {
    throw new Error('spokeId, dnaHash, and userId are required to compute blind Scout dedup tag');
  }

  const enc = new TextEncoder();
  const masterSecret = resolveHubBlindScoutSecretBytes(explicitSecret);

  // Domain-separated HKDF-Extract subkey so Scout blind tags never share raw HMAC keys with other subsystems
  const extractSaltKey = await crypto.subtle.importKey(
    'raw',
    enc.encode('sanctuary-os/scout-blind-dedup-subkey/v1') as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const subkeyBuf = await crypto.subtle.sign(
    'HMAC',
    extractSaltKey,
    masterSecret as BufferSource
  );

  const subkey = await crypto.subtle.importKey(
    'raw',
    subkeyBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const canonicalMessage = `sanctuary-os/scout-blind-dedup/v1|${cleanSpokeId.length}:${cleanSpokeId}|${cleanDnaHash.length}:${cleanDnaHash}|${cleanUserId.length}:${cleanUserId}`;
  const sig = await crypto.subtle.sign('HMAC', subkey, enc.encode(canonicalMessage) as BufferSource);
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function sanitizeScoutWriteRow(row: Record<string, any>, isCallerStaff: boolean): void {
  if (!row || typeof row !== 'object') return;
  delete row.submitter_id;
  if (!isCallerStaff) {
    delete row.id;
    delete row.dedup_blind_tag;
    delete row.reviewed_by;
    delete row.reviewed_at;
    row.status = 'pending';
  }
}

export function stripScoutIdentityFields<T>(payload: T): T {
  if (Array.isArray(payload)) {
    return payload.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const copy: Record<string, any> = { ...(item as Record<string, any>) };
      delete copy.submitter_id;
      delete copy.dedup_blind_tag;
      return copy;
    }) as unknown as T;
  }
  if (payload && typeof payload === 'object') {
    const copy: Record<string, any> = { ...(payload as unknown as Record<string, any>) };
    delete copy.submitter_id;
    delete copy.dedup_blind_tag;
    return copy as unknown as T;
  }
  return payload;
}

/**
 * Stable machine token embedded in the gateway error so Citizen clients can map it to a localized
 * "Unmigrated Spoke — Deduplication Disabled" notice. Message intentionally begins with `Refusing` so
 * `sanitizeGatewayErrorMessage()` forwards it verbatim instead of collapsing to a generic failure.
 */
export const SCOUT_DEDUP_UNMIGRATED_CODE = 'SCOUT_DEDUP_UNMIGRATED'

function refuseUnmigratedScoutWrite(): never {
  throw new Error(
    `Refusing Scout submission [${SCOUT_DEDUP_UNMIGRATED_CODE}]: this Spoke database is missing scout_suggestions.dedup_blind_tag, so blind vote-stuffing protection is unavailable. The Wayfinder must apply the latest Spoke schema migration (Database Health > Self-Repair) before Scout Queue submissions are accepted.`
  )
}

function isMissingDedupColumnError(msg: string): boolean {
  return /dedup_blind_tag/i.test(msg)
}

/**
 * Binds the Keepers-Core-keyed blind dedup tag onto a non-staff Scout write.
 * Post-Dev.21 Audit §2.2: on unmigrated external Spokes lacking `dedup_blind_tag`, Scout writes now FAIL CLOSED
 * (integrity over availability) instead of silently dropping vote-stuffing protection.
 */
export async function bindBlindScoutDedupToWriteRow(params: {
  gameDb: any;
  spokeId: string;
  row: Record<string, any>;
  userId: string;
  explicitSecret?: Uint8Array | string;
}): Promise<{ blindTag: string | null; existingPendingId: string | null }> {
  const { gameDb, spokeId, row, userId, explicitSecret } = params;
  const cleanHash = String(row?.dna_hash || '').trim();
  const cleanUser = String(userId || '').trim();
  if (!cleanHash || !cleanUser) {
    return { blindTag: null, existingPendingId: null };
  }

  const blindTag = await computeBlindScoutDedupTag(spokeId, cleanHash, cleanUser, explicitSecret);

  try {
    const { data: existing, error } = await gameDb
      .from('scout_suggestions')
      .select('id')
      .eq('dna_hash', cleanHash)
      .eq('dedup_blind_tag', blindTag)
      .eq('status', 'pending')
      .limit(1)
      .maybeSingle();

    if (error) {
      const msg = String(error.message || '');
      if (isMissingDedupColumnError(msg)) {
        delete row.dedup_blind_tag;
        refuseUnmigratedScoutWrite();
      }
      throw error;
    }

    row.dedup_blind_tag = blindTag;
    return {
      blindTag,
      existingPendingId: existing?.id ? String(existing.id) : null,
    };
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes(SCOUT_DEDUP_UNMIGRATED_CODE)) throw err;
    if (isMissingDedupColumnError(msg)) {
      delete row.dedup_blind_tag;
      refuseUnmigratedScoutWrite();
    }
    throw err;
  }
}
