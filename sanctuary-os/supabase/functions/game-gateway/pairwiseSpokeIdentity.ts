/// <reference path="../deno.d.ts" />

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parseMasterKeyMaterial(raw: string): Uint8Array {
  const clean = String(raw || '').trim()
  if (!clean) {
    throw new Error('Missing SPOKE_VAULT_MASTER_KEY in Edge Function secrets')
  }
  if (/^[0-9a-f]{64}$/i.test(clean)) {
    const out = new Uint8Array(32)
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    }
    return out
  }
  const b64Clean = clean
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/=+$/, '')
  const pad = (4 - (b64Clean.length % 4)) % 4
  const bin = atob(b64Clean + '='.repeat(pad))
  const decoded = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    decoded[i] = bin.charCodeAt(i)
  }
  if (decoded.byteLength !== 32) {
    throw new Error('Invalid SPOKE_VAULT_MASTER_KEY length: expected 32 bytes (64 hex or 44 base64 chars)')
  }
  return decoded
}

const PAIRWISE_HKDF_SALT = 'sanctuary-os/spoke-uid-hkdf-salt/v1'
const PAIRWISE_HKDF_INFO = 'sanctuary-os/pairwise-spoke-uid-subkey/v1'
const PAIRWISE_HMAC_DOMAIN = 'sanctuary-os/spoke-uid/v1'

let cachedMasterKeyRaw = ''
let cachedPairwiseHmacKeyPromise: Promise<CryptoKey> | null = null
const cachedHistoricalSubkeys = new Map<string, Promise<CryptoKey>>()

function parseKeyMaterialBytesLenient(raw: string): Uint8Array | null {
  const clean = String(raw || '').trim()
  if (!clean) return null
  try {
    return parseMasterKeyMaterial(clean)
  } catch {
    const utf8 = new TextEncoder().encode(clean)
    return utf8.byteLength >= 16 ? utf8 : null
  }
}

function resolvePairwiseMasterKeyBytes(): Uint8Array {
  const raw = String((Deno.env.get('SPOKE_IDENTITY_ROOT_KEY') || Deno.env.get('SPOKE_VAULT_MASTER_KEY')) || '').trim()
  if (!raw) {
    throw new Error('SPOKE_VAULT_MASTER_KEY is not configured in Supabase Edge Function secrets')
  }
  const parsed = parseKeyMaterialBytesLenient(raw)
  if (!parsed) {
    throw new Error('SPOKE_VAULT_MASTER_KEY must provide at least 16 bytes of entropy')
  }
  return parsed
}

async function derivePairwiseSubkeyFromRawKey(rawKey: string, ikmBytes: Uint8Array): Promise<CryptoKey> {
  const hit = cachedHistoricalSubkeys.get(rawKey)
  if (hit) return hit
  const p = (async () => {
    const enc = new TextEncoder()
    const hkdfBaseKey = await crypto.subtle.importKey(
      'raw',
      ikmBytes as BufferSource,
      'HKDF',
      false,
      ['deriveBits'],
    )
    const subkeyBits = await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: enc.encode(PAIRWISE_HKDF_SALT),
        info: enc.encode(PAIRWISE_HKDF_INFO),
      },
      hkdfBaseKey,
      256,
    )
    return crypto.subtle.importKey(
      'raw',
      subkeyBits,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
  })()
  cachedHistoricalSubkeys.set(rawKey, p)
  return p
}

async function getPairwiseSpokeUidSubkey(): Promise<CryptoKey> {
  const raw = String((Deno.env.get('SPOKE_IDENTITY_ROOT_KEY') || Deno.env.get('SPOKE_VAULT_MASTER_KEY')) || '').trim()
  if (cachedPairwiseHmacKeyPromise && cachedMasterKeyRaw === raw) {
    return cachedPairwiseHmacKeyPromise
  }
  cachedMasterKeyRaw = raw
  cachedPairwiseHmacKeyPromise = derivePairwiseSubkeyFromRawKey(raw, resolvePairwiseMasterKeyBytes())
  return cachedPairwiseHmacKeyPromise
}

/**
 * Derives candidate prior pairwise Spoke UUIDv8 values from rotated master/identity keys
 * (`SPOKE_IDENTITY_PREVIOUS_KEYS`, `SPOKE_VAULT_PREVIOUS_KEYS`, or a rotated `SPOKE_VAULT_MASTER_KEY`
 * after pinning `SPOKE_IDENTITY_ROOT_KEY`) so key rotation never orphans existing Spoke profiles
 * or `spoke_relink_commitments`.
 */
export async function derivePreviousPairwiseSpokeUserIds(
  canonicalSpokeGameId: string,
  hubUserId: string,
  activeSpokeUserId?: string,
): Promise<string[]> {
  const cleanGameId = String(canonicalSpokeGameId || '').trim().toLowerCase()
  const cleanHubUid = String(hubUserId || '').trim().toLowerCase()
  if (!cleanGameId || !UUID_REGEX.test(cleanHubUid)) return []

  const activeRaw = String((Deno.env.get('SPOKE_IDENTITY_ROOT_KEY') || Deno.env.get('SPOKE_VAULT_MASTER_KEY')) || '').trim()
  const rawCandidates = [
    ...String(Deno.env.get('SPOKE_IDENTITY_PREVIOUS_KEYS') || '').split(','),
    String(Deno.env.get('SPOKE_VAULT_MASTER_KEY') || ''),
    ...String(Deno.env.get('SPOKE_VAULT_PREVIOUS_KEYS') || '').split(','),
  ]
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== activeRaw)

  if (rawCandidates.length === 0) return []

  const uniqueRaws = Array.from(new Set(rawCandidates)).slice(0, 8)
  const messageBytes = new TextEncoder().encode(`${PAIRWISE_HMAC_DOMAIN}|${cleanGameId}|${cleanHubUid}`)
  const lowerActiveUid = String(activeSpokeUserId || '').trim().toLowerCase()
  const out: string[] = []

  for (const candidateRaw of uniqueRaws) {
    const ikm = parseKeyMaterialBytesLenient(candidateRaw)
    if (!ikm) continue
    try {
      const subkey = await derivePairwiseSubkeyFromRawKey(candidateRaw, ikm)
      const mac = await crypto.subtle.sign('HMAC', subkey, messageBytes)
      const derivedUid = formatBytesAsUuidV8(new Uint8Array(mac)).toLowerCase()
      if (derivedUid && derivedUid !== lowerActiveUid && derivedUid !== cleanHubUid && !out.includes(derivedUid)) {
        out.push(derivedUid)
      }
    } catch {
      // Ignore malformed historical key entry
    }
  }
  return out
}

export function formatBytesAsUuidV8(digestBytes: Uint8Array): string {
  const b = new Uint8Array(16)
  b.set(digestBytes.subarray(0, 16))
  // RFC 9562 UUIDv8: version = 0b1000 (8), variant = 0b10xx
  b[6] = (b[6] & 0x0f) | 0x80
  b[8] = (b[8] & 0x3f) | 0x80

  const hex = Array.from(b)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export async function derivePairwiseSpokeUserId(
  canonicalSpokeGameId: string,
  hubUserId: string,
): Promise<string> {
  const cleanGameId = String(canonicalSpokeGameId || '').trim().toLowerCase()
  const cleanHubUid = String(hubUserId || '').trim().toLowerCase()
  if (!cleanGameId) {
    throw new Error('Missing canonicalSpokeGameId for pairwise Spoke UUID derivation')
  }
  if (!UUID_REGEX.test(cleanHubUid)) {
    throw new Error('Invalid hubUserId for pairwise Spoke UUID derivation')
  }

  const subkey = await getPairwiseSpokeUidSubkey()
  const message = `${PAIRWISE_HMAC_DOMAIN}|${cleanGameId}|${cleanHubUid}`
  const mac = await crypto.subtle.sign(
    'HMAC',
    subkey,
    new TextEncoder().encode(message),
  )
  return formatBytesAsUuidV8(new Uint8Array(mac))
}

export function derivePairwiseSpokeDefaultUsername(spokeUserId: string): string {
  const hex = String(spokeUserId || '').replace(/[^a-f0-9]/gi, '').toLowerCase()
  return `Citizen_${hex.slice(0, 8) || 'anon'}`
}

export function shouldRotateLeakedCitizenSpokeUsername(params: {
  spokeRole: string | null | undefined
  spokeUsername: string | null | undefined
  hubUsername: string | null | undefined
  hubUserId: string | null | undefined
  spokeUserId: string
}): boolean {
  const cleanRole = String(params.spokeRole || 'citizen').trim().toLowerCase()
  const cleanSpokeName = String(params.spokeUsername || '').trim()
  const cleanHubName = String(params.hubUsername || '').trim()
  const cleanHubUidPrefix = String(params.hubUserId || '').trim().toLowerCase().slice(0, 6)
  const targetDefault = derivePairwiseSpokeDefaultUsername(params.spokeUserId).toLowerCase()

  if (!cleanSpokeName) return true
  if (cleanSpokeName.toLowerCase() === targetDefault) return false

  // Always scrub default 'Citizen_<first6_of_hub_uuid>' handles that leak 24 bits of the Hub UUID
  if (cleanHubUidPrefix.length === 6 && cleanSpokeName.toLowerCase().startsWith(`citizen_${cleanHubUidPrefix}`)) {
    return true
  }

  // For standard Citizens (non-Creator / non-Staff), rotate any Spoke handle that still mirrors their Hub username
  if (cleanRole === 'citizen' && cleanHubName && cleanSpokeName.toLowerCase() === cleanHubName.toLowerCase()) {
    return true
  }

  return false
}

const STRIPPED_SPOKE_PROFILE_FIELDS = [
  'email',
  'donation_credit_cents',
  'total_months_unlocked',
  'dev_build_until',
] as const

export function stripSpokeProfileDonationFields<T>(data: T): T {
  if (!data) return data
  if (Array.isArray(data)) {
    return data.map((row) => stripSpokeProfileDonationFields(row)) as unknown as T
  }
  if (typeof data === 'object') {
    const copy: Record<string, unknown> = { ...(data as Record<string, unknown>) }
    for (const key of STRIPPED_SPOKE_PROFILE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(copy, key)) {
        delete copy[key]
      }
    }
    return copy as T
  }
  return data
}

export const SPOKE_USER_UUID_COLUMNS = new Set([
  'user_id',
  'profile_id',
  'author_id',
  'actor_id',
  'applicant_profile_id',
  'reviewed_by',
  'resolved_by',
  'assigned_to',
  'added_by',
  'last_updated_by',
  'banned_by',
  'created_by',
  'mason_id',
  'specialist_ids',
])

function isSpokeUserColumn(table: string, column: string): boolean {
  const col = String(column || '').trim().toLowerCase()
  if (!col) return false
  if (col === 'id') {
    return String(table || '').trim().toLowerCase() === 'profiles'
  }
  return SPOKE_USER_UUID_COLUMNS.has(col)
}

function replaceUuidValue(val: unknown, lowerHubUid: string, spokeUserId: string): unknown {
  if (typeof val === 'string') {
    return val.trim().toLowerCase() === lowerHubUid ? spokeUserId : val
  }
  if (Array.isArray(val)) {
    return val.map((item) => replaceUuidValue(item, lowerHubUid, spokeUserId))
  }
  return val
}

function replaceUuidInOrExpression(expr: string, hubUserId: string, spokeUserId: string): string {
  if (!expr || typeof expr !== 'string') return expr
  const escaped = hubUserId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return expr.replace(new RegExp(escaped, 'gi'), spokeUserId)
}

const SPOKE_AUTHOR_HANDLE_COLUMNS = new Set([
  'author',
  'author_name',
  'author_username',
  'creator_name',
  'applicant_username',
])

function rewriteTicketMetadata(
  meta: unknown,
  lowerHubUid: string,
  spokeUserId: string,
  lowerHubUsername?: string,
  spokeUsername?: string,
): unknown {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return meta
  const src = meta as Record<string, unknown>
  let changed = false
  const out: Record<string, unknown> = { ...src }
  for (const key of ['target_user_id', 'target_mason', 'mason_id', 'author_id', 'user_id', 'profile_id']) {
    if (typeof out[key] === 'string' && (out[key] as string).trim().toLowerCase() === lowerHubUid) {
      out[key] = spokeUserId
      changed = true
    }
  }
  if (lowerHubUsername && spokeUsername && lowerHubUsername !== spokeUsername.toLowerCase()) {
    for (const key of ['author', 'author_name', 'author_username', 'submitter_username']) {
      if (typeof out[key] === 'string' && (out[key] as string).trim().toLowerCase() === lowerHubUsername) {
        out[key] = spokeUsername
        changed = true
      }
    }
    if (Array.isArray(out.replies)) {
      let repliesChanged = false
      const nextReplies = out.replies.map((rep: any) => {
        if (!rep || typeof rep !== 'object') return rep
        let repMut = false
        const repOut: Record<string, unknown> = { ...rep }
        for (const idKey of ['author_id', 'user_id']) {
          if (typeof repOut[idKey] === 'string' && (repOut[idKey] as string).trim().toLowerCase() === lowerHubUid) {
            repOut[idKey] = spokeUserId
            repMut = true
          }
        }
        for (const nameKey of ['author', 'author_name', 'author_username', 'username']) {
          if (typeof repOut[nameKey] === 'string' && (repOut[nameKey] as string).trim().toLowerCase() === lowerHubUsername) {
            repOut[nameKey] = spokeUsername
            repMut = true
          }
        }
        if (repMut) repliesChanged = true
        return repMut ? repOut : rep
      })
      if (repliesChanged) {
        out.replies = nextReplies
        changed = true
      }
    }
  }
  return changed ? out : meta
}

function rewritePayloadRow(
  table: string,
  row: unknown,
  lowerHubUid: string,
  spokeUserId: string,
  lowerHubUsername?: string,
  spokeUsername?: string,
): unknown {
  if (!row || typeof row !== 'object') return row
  if (Array.isArray(row)) {
    return row.map((entry) =>
      rewritePayloadRow(table, entry, lowerHubUid, spokeUserId, lowerHubUsername, spokeUsername),
    )
  }
  const src = row as Record<string, unknown>
  let mutated = false
  const out: Record<string, unknown> = {}
  const canRewriteHandle =
    Boolean(lowerHubUsername && spokeUsername && lowerHubUsername !== spokeUsername.toLowerCase()) &&
    table !== 'profiles'
  for (const [k, v] of Object.entries(src)) {
    if (isSpokeUserColumn(table, k)) {
      const nextVal = replaceUuidValue(v, lowerHubUid, spokeUserId)
      if (nextVal !== v) mutated = true
      out[k] = nextVal
    } else if (table === 'sanctuary_tickets' && k === 'metadata') {
      const nextMeta = rewriteTicketMetadata(v, lowerHubUid, spokeUserId, lowerHubUsername, spokeUsername)
      if (nextMeta !== v) mutated = true
      out[k] = nextMeta
    } else if (
      canRewriteHandle &&
      SPOKE_AUTHOR_HANDLE_COLUMNS.has(k.toLowerCase()) &&
      typeof v === 'string' &&
      v.trim().toLowerCase() === lowerHubUsername
    ) {
      out[k] = spokeUsername
      mutated = true
    } else {
      out[k] = v
    }
  }
  return mutated ? out : row
}

export function rewriteHubUuidToSpokeUuidInQuerySpec(
  spec: any,
  hubUserId: string,
  spokeUserId: string,
  handleCtx?: { hubUsername?: string | null; spokeUsername?: string | null },
): any {
  if (!spec || typeof spec !== 'object') return spec
  const lowerHubUid = String(hubUserId || '').trim().toLowerCase()
  const lowerSpokeUid = String(spokeUserId || '').trim().toLowerCase()
  const lowerHubUsername = String(handleCtx?.hubUsername || '').trim().toLowerCase()
  const cleanSpokeUsername = String(handleCtx?.spokeUsername || '').trim()
  const hasUuidDiff = Boolean(lowerHubUid && lowerSpokeUid && lowerHubUid !== lowerSpokeUid)
  const hasHandleDiff = Boolean(
    lowerHubUsername && cleanSpokeUsername && lowerHubUsername !== cleanSpokeUsername.toLowerCase(),
  )
  if (!hasUuidDiff && !hasHandleDiff) {
    return spec
  }

  const table = String(spec.table || '').trim().toLowerCase()
  const cloned: Record<string, any> = { ...spec }

  if (Array.isArray(spec.filters)) {
    cloned.filters = spec.filters.map((flt: any) => {
      if (!flt || typeof flt !== 'object') return flt

      // PostgREST proxy format: `{ method: 'eq' | 'in' | 'or' | 'match' | 'filter' | 'not', args: [...] }`
      if (typeof flt.method === 'string' && Array.isArray(flt.args)) {
        const m = flt.method.toLowerCase()
        const args = [...flt.args]
        let changed = false

        if (m === 'or' && typeof args[0] === 'string') {
          const nextExpr = replaceUuidInOrExpression(args[0], lowerHubUid, spokeUserId)
          if (nextExpr !== args[0]) {
            args[0] = nextExpr
            changed = true
          }
        } else if (m === 'match' && args[0] && typeof args[0] === 'object') {
          const nextMatch = rewritePayloadRow(table, args[0], lowerHubUid, spokeUserId)
          if (nextMatch !== args[0]) {
            args[0] = nextMatch
            changed = true
          }
        } else if ((m === 'not' || m === 'filter') && typeof args[0] === 'string' && isSpokeUserColumn(table, args[0])) {
          const nextVal =
            typeof args[2] === 'string'
              ? replaceUuidInOrExpression(args[2], lowerHubUid, spokeUserId)
              : replaceUuidValue(args[2], lowerHubUid, spokeUserId)
          if (nextVal !== args[2]) {
            args[2] = nextVal
            changed = true
          }
        } else if (typeof args[0] === 'string' && isSpokeUserColumn(table, args[0])) {
          const nextVal = replaceUuidValue(args[1], lowerHubUid, spokeUserId)
          if (nextVal !== args[1]) {
            args[1] = nextVal
            changed = true
          }
        }

        return changed ? { ...flt, args } : flt
      }

      // Alternate filter format: `{ op, column, value }`
      const op = String(flt.op || flt.type || '').toLowerCase()
      const col = String(flt.column || flt.col || '')
      if (op === 'or' && typeof (flt.value ?? flt.val) === 'string') {
        const rawExpr = String(flt.value ?? flt.val)
        const nextExpr = replaceUuidInOrExpression(rawExpr, lowerHubUid, spokeUserId)
        return nextExpr !== rawExpr ? { ...flt, value: nextExpr, val: undefined } : flt
      }
      if (op === 'match' && flt.value && typeof flt.value === 'object') {
        const nextMatch = rewritePayloadRow(table, flt.value, lowerHubUid, spokeUserId)
        return nextMatch !== flt.value ? { ...flt, value: nextMatch } : flt
      }
      if (col && isSpokeUserColumn(table, col)) {
        const rawVal = flt.value !== undefined ? flt.value : flt.val
        const nextVal = replaceUuidValue(rawVal, lowerHubUid, spokeUserId)
        if (nextVal !== rawVal) {
          const updated = { ...flt, value: nextVal }
          if ('val' in updated) updated.val = nextVal
          return updated
        }
      }
      return flt
    })
  }

  if (typeof spec.or === 'string') {
    cloned.or = replaceUuidInOrExpression(spec.or, lowerHubUid, spokeUserId)
  }

  if (spec.eq && typeof spec.eq === 'object' && !Array.isArray(spec.eq)) {
    cloned.eq = rewritePayloadRow(table, spec.eq, lowerHubUid, spokeUserId)
  }

  if (spec.match && typeof spec.match === 'object' && !Array.isArray(spec.match)) {
    cloned.match = rewritePayloadRow(table, spec.match, lowerHubUid, spokeUserId)
  }

  if (spec.in && typeof spec.in === 'object' && !Array.isArray(spec.in)) {
    const nextIn: Record<string, unknown> = { ...spec.in }
    for (const [col, arr] of Object.entries(nextIn)) {
      if (isSpokeUserColumn(table, col)) {
        nextIn[col] = replaceUuidValue(arr, lowerHubUid, spokeUserId)
      }
    }
    cloned.in = nextIn
  }

  for (const dataKey of ['values', 'data', 'payload'] as const) {
    if (spec[dataKey] && typeof spec[dataKey] === 'object') {
      cloned[dataKey] = rewritePayloadRow(
        table,
        spec[dataKey],
        lowerHubUid,
        spokeUserId,
        lowerHubUsername,
        cleanSpokeUsername,
      )
    }
  }

  return cloned
}

export async function ensurePairwiseSpokeProfileMigrated(params: {
  gameDb: any
  spokeGameId?: string
  hubUserId: string
  spokeUserId: string
}): Promise<void> {
  const { gameDb, spokeGameId, hubUserId, spokeUserId } = params
  if (!gameDb || !hubUserId || !spokeUserId) return

  const candidatePriorUids: string[] = []
  if (hubUserId.toLowerCase() !== spokeUserId.toLowerCase()) {
    candidatePriorUids.push(hubUserId)
  }
  if (spokeGameId) {
    const rotatedPriorUids = await derivePreviousPairwiseSpokeUserIds(
      spokeGameId,
      hubUserId,
      spokeUserId,
    )
    for (const priorUid of rotatedPriorUids) {
      if (!candidatePriorUids.some((x) => x.toLowerCase() === priorUid.toLowerCase())) {
        candidatePriorUids.push(priorUid)
      }
    }
  }
  if (candidatePriorUids.length === 0) return

  const { data: legacyRows } =
    candidatePriorUids.length === 1
      ? await gameDb.from('profiles').select('id').eq('id', candidatePriorUids[0]).limit(1)
      : await gameDb.from('profiles').select('id').in('id', candidatePriorUids)

  const matchedIds = Array.isArray(legacyRows)
    ? legacyRows.map((r: any) => String(r?.id || '').trim()).filter(Boolean)
    : []
  if (matchedIds.length === 0) return

  for (const legacyId of matchedIds) {
    if (legacyId.toLowerCase() === spokeUserId.toLowerCase()) continue
    const { error: rpcErr } = await gameDb.rpc('gateway_migrate_spoke_profile_uuid', {
      p_legacy_uuid: legacyId,
      p_blinded_uuid: spokeUserId,
    })

    if (rpcErr) {
      console.warn('Pairwise Spoke profile RPC migration warning:', rpcErr.message || rpcErr)
    }
  }
}

export async function resolveHubUserIdFromSpokeProfile(params: {
  supabaseAdmin: any
  spokeGameId: string
  spokeProfileId?: string | null
  spokeUsername?: string | null
}): Promise<string | null> {
  const { supabaseAdmin, spokeGameId: _spokeGameId, spokeProfileId } = params
  const cleanSpokeId = String(spokeProfileId || '').trim().toLowerCase()
  if (!supabaseAdmin || !cleanSpokeId || !UUID_REGEX.test(cleanSpokeId)) {
    return null
  }

  // Only match when cleanSpokeId is an unmigrated legacy Hub UUID; NEVER correlate or de-blind via usernames.
  const { data: directHubProf } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('id', cleanSpokeId)
    .maybeSingle()
  if (directHubProf?.id) {
    return String(directHubProf.id)
  }

  return null
}

export const PUBLIC_SAFE_SPOKE_PROFILE_COLUMNS = [
  'id',
  'username',
  'role',
  'role_scopes',
] as const

export async function selectSpokeProfilesViaGateway(
  spokeDb: any,
  opts: {
    ids?: string[]
    roles?: string[]
    excludeBanned?: boolean
    limit?: number
    select?: string
  } = {},
): Promise<{ data: any[]; error: any }> {
  if (!spokeDb) return { data: [], error: null }
  const cleanIds = Array.isArray(opts.ids)
    ? Array.from(new Set(opts.ids.map((x) => String(x || '').trim()).filter((x) => UUID_REGEX.test(x))))
    : null
  const cleanRoles = Array.isArray(opts.roles)
    ? Array.from(new Set(opts.roles.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)))
    : null
  const limitNum = typeof opts.limit === 'number' && opts.limit > 0 ? Math.trunc(opts.limit) : 5000

  try {
    const rpcRes = await spokeDb.rpc('gateway_select_spoke_profiles', {
      p_ids: cleanIds && cleanIds.length > 0 ? cleanIds : null,
      p_roles: cleanRoles && cleanRoles.length > 0 ? cleanRoles : null,
      p_exclude_banned: Boolean(opts.excludeBanned),
      p_limit: limitNum,
    })
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      return { data: stripSpokeProfileDonationFields(rpcRes.data), error: null }
    }
  } catch {
    // Fall back to direct table select on v14/v15 Spokes or anon-only probes
  }

  const buildFallbackQuery = (cols: string) => {
    let q = spokeDb.from('profiles').select(cols)
    if (cleanIds && cleanIds.length === 1) {
      q = q.eq('id', cleanIds[0])
    } else if (cleanIds && cleanIds.length > 1) {
      q = q.in('id', cleanIds)
    }
    if (cleanRoles && cleanRoles.length === 1) {
      q = q.eq('role', cleanRoles[0])
    } else if (cleanRoles && cleanRoles.length > 1) {
      q = q.in('role', cleanRoles)
    }
    if (opts.excludeBanned && /\bis_banned\b|\*/.test(cols)) {
      q = q.eq('is_banned', false)
    }
    q = q.limit(limitNum)
    return q
  }

  const requestedCols = opts.select?.trim() || 'id, username, role, role_scopes, is_banned, blacklist_reason, is_comm_banned, comm_blacklist_reason, dmca_strike_count, cloud_publishing_revoked'
  let res = await buildFallbackQuery(requestedCols)
  if (res.error && String(res.error.message || '').includes('role_scopes')) {
    const withoutScopes = requestedCols
      .split(',')
      .map((c) => c.trim())
      .filter((c) => c && c !== 'role_scopes')
      .join(', ') || 'id, username, role'
    res = await buildFallbackQuery(withoutScopes)
  }
  if (
    res.error &&
    (String(res.error.code || '') === '42501' ||
      /permission denied/i.test(String(res.error.message || '')))
  ) {
    res = await buildFallbackQuery('id, username, role, role_scopes')
    if (res.error && String(res.error.message || '').includes('role_scopes')) {
      res = await buildFallbackQuery('id, username, role')
    }
  }

  return {
    data: Array.isArray(res.data) ? stripSpokeProfileDonationFields(res.data) : [],
    error: res.error || null,
  }
}
