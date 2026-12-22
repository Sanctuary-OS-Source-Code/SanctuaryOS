/// <reference path="../deno.d.ts" />
import {
  UUID_REGEX,
  b64UrlToBytes,
  bytesToB64Url,
  createSpokeClient,
  getMasterKeyRing,
} from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { executeReportActLockdownAndPreservation } from './reportActActions.ts'
import { writeDualAuditLog, writeSafeAuditLog } from './gatewayAuditLogger.ts'
import {
  derivePairwiseSpokeUserId,
  resolveHubUserIdFromSpokeProfile,
  selectSpokeProfilesViaGateway,
} from './pairwiseSpokeIdentity.ts'
import {
  addUsBusinessDays,
  enforceHubAssetTakedown,
  enforceNonModSpokeUgcTakedown,
  runStatutoryAndRetentionWatchdog,
  assertNoOfflinePrivateKeyInPayload,
  isOfflineAsymEnvelope,
  trySealWithOfflinePublicKey,
} from './statutoryHelpers.ts'

const SHA256_REGEX = /^[0-9a-f]{64}$/i
const BLUEPRINT_CODE_REGEX = /^[A-Za-z0-9_-]{4,64}$/
const REAL_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const BLINDED_EMAIL_REGEX = /@blind\.sanctuaryos\.(net|local)$/i

const PLACEHOLDER_LEGAL_NAMES = new Set([
  'none',
  'n/a',
  'na',
  'null',
  'unknown',
  'anonymous',
  'redacted',
  'private',
])

const JUNK_ADDRESS_PREFIXES = [
  'n/a',
  'none',
  'unknown',
  'online only',
  'digital only',
  'no address',
  'internet',
  '123 fake',
]

const CONSUMER_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'aol.com',
  'gmx.com',
  'mail.com',
  'tutanota.com',
  'tuta.io',
  'yandex.com',
])

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function isValidLegalNoticeEmail(raw: unknown): boolean {
  const email = String(raw || '').trim()
  if (!email || email.startsWith('@')) return false
  if (BLINDED_EMAIL_REGEX.test(email)) return false
  return REAL_EMAIL_REGEX.test(email)
}

export function isPlausibleLegalName(raw: unknown): boolean {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return false
  if (trimmed.startsWith('@') || trimmed.includes('@')) return false
  if (/https?:\/\//i.test(trimmed)) return false
  if (PLACEHOLDER_LEGAL_NAMES.has(trimmed.toLowerCase())) return false
  const tokens = trimmed.split(/\s+/).filter(Boolean)
  if (tokens.length < 2) return false
  return tokens.every((tok) => tok.replace(/[^a-zA-Z0-9\p{L}]/gu, '').length >= 2)
}

export function isPlausiblePhysicalAddress(raw: unknown): boolean {
  const trimmed = String(raw || '').trim()
  if (trimmed.length < 12) return false
  if (!/\d/.test(trimmed)) return false
  if (!/[a-zA-Z]{2,}/.test(trimmed)) return false
  const lower = trimmed.toLowerCase()
  if (JUNK_ADDRESS_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
    return false
  }
  return true
}

function maskEmailAddress(email: string): string {
  const clean = String(email || '').trim()
  const atIdx = clean.indexOf('@')
  if (atIdx <= 0) return clean ? '***' : ''
  const local = clean.slice(0, atIdx)
  const domain = clean.slice(atIdx + 1)
  const visibleLocal = local.length <= 2 ? `${local[0]}*` : `${local.slice(0, 2)}***`
  return `${visibleLocal}@${domain}`
}

function maskLegalName(name: string): string {
  const clean = String(name || '').trim()
  if (!clean) return ''
  return clean
    .split(/\s+/)
    .map((part) => (part.length <= 2 ? `${part[0]}*` : `${part[0]}***${part[part.length - 1]}`))
    .join(' ')
}

function normalizeTargetIdentifiers(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const clean = String(item || '').trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(clean)
  }
  return deduped
}

const URL_REGEX = /^https?:\/\/[^\s/$.?#].[^\s]*$/i

function isValidTargetIdentifierToken(token: string, _targetScope?: string): boolean {
  if (!token || /\s/.test(token)) return false
  if (URL_REGEX.test(token)) return true
  return (
    UUID_REGEX.test(token) ||
    SHA256_REGEX.test(token) ||
    BLUEPRINT_CODE_REGEX.test(token)
  )
}

function parseDirectUrlIdentifierHints(rawTokens: string[]): {
  uuids: string[]
  hashes: string[]
  slugs: string[]
  urls: string[]
} {
  const uuids = new Set<string>()
  const hashes = new Set<string>()
  const slugs = new Set<string>()
  const urls = new Set<string>()

  for (const tok of rawTokens) {
    if (!URL_REGEX.test(tok)) continue
    urls.add(tok)
    for (const m of tok.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) {
      uuids.add(m[0])
    }
    for (const h of tok.matchAll(/\b[0-9a-f]{64}\b/gi)) {
      hashes.add(h[0].toLowerCase())
    }
    try {
      const parsed = new URL(tok)
      const segments = parsed.pathname.split('/').filter(Boolean)
      const lastSeg = segments[segments.length - 1]
      if (lastSeg) {
        const cleanSeg = decodeURIComponent(lastSeg).replace(/\.html?$/i, '').trim()
        if (cleanSeg.length >= 3 && !UUID_REGEX.test(cleanSeg) && !SHA256_REGEX.test(cleanSeg)) {
          slugs.add(cleanSeg.toLowerCase())
        }
      }
      for (const [, val] of parsed.searchParams.entries()) {
        const v = String(val || '').trim()
        if (UUID_REGEX.test(v)) uuids.add(v)
        else if (SHA256_REGEX.test(v)) hashes.add(v.toLowerCase())
        else if (v.length >= 3 && BLUEPRINT_CODE_REGEX.test(v)) slugs.add(v.toLowerCase())
      }
    } catch {
      // ignore malformed URL
    }
  }

  return {
    uuids: Array.from(uuids),
    hashes: Array.from(hashes),
    slugs: Array.from(slugs),
    urls: Array.from(urls),
  }
}

// Red-Team HIGH-01: DMCA contact vaults derive ONLY from the dedicated `SPOKE_VAULT_MASTER_KEY` ring. The former
// unsalted SHA-256(`SUPABASE_SERVICE_ROLE_KEY`) `srk1` fallback was removed (split-custody collapse + rotation data loss).
async function resolveDmcaKeyRing(): Promise<Array<{ kid: string; key: Uint8Array }>> {
  let ring: Array<{ kid: string; key: Uint8Array }> = []
  try {
    ring = getMasterKeyRing()
  } catch {
    ring = []
  }
  if (ring.length === 0) {
    throw new Error('Server configuration missing DMCA sealing key material (SPOKE_VAULT_MASTER_KEY)')
  }
  return ring
}

async function deriveDmcaAesKey(masterKeyBytes: Uint8Array, noticeId: string) {
  const hkdfKey = await crypto.subtle.importKey(
    'raw',
    masterKeyBytes as BufferSource,
    'HKDF',
    false,
    ['deriveKey']
  )
  return await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(noticeId) as BufferSource,
      info: encoder.encode('sanctuary-os/dmca-legal-contact/v1') as BufferSource,
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

async function sealLegalContact(
  contactObj: Record<string, any>,
  noticeId: string,
  supabaseAdmin?: any
): Promise<string> {
  const offlineSealed = await trySealWithOfflinePublicKey(
    contactObj,
    `dmca:${noticeId}`,
    supabaseAdmin
  )
  if (offlineSealed) return offlineSealed

  const ring = await resolveDmcaKeyRing()
  const active = ring[0]
  const aesKey = await deriveDmcaAesKey(active.key, noticeId)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const aad = encoder.encode(`dmca:${noticeId}`) as BufferSource
  const pt = encoder.encode(JSON.stringify(contactObj)) as BufferSource
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad },
    aesKey,
    pt
  )
  return `enc:dmca1:${active.kid}:${bytesToB64Url(iv)}:${bytesToB64Url(new Uint8Array(ctBuf))}`
}

async function openLegalContact(
  sealed: string,
  noticeId: string
): Promise<Record<string, any> | null> {
  if (!sealed) return null
  // Red-Team MED-01: offline-sealed envelopes are NEVER decrypted server-side; they are released sealed
  // to authorized Keepers and unsealed locally in the browser.
  if (isOfflineAsymEnvelope(sealed)) return null
  if (!sealed.startsWith('enc:dmca1:')) return null
  const parts = sealed.split(':')
  if (parts.length !== 5) return null
  const [, , kid, ivB64, ctB64] = parts
  try {
    const ring = await resolveDmcaKeyRing()
    const ordered = [
      ...ring.filter((entry) => entry.kid === kid),
      ...ring.filter((entry) => entry.kid !== kid),
    ]
    const iv = b64UrlToBytes(ivB64)
    const ct = b64UrlToBytes(ctB64)
    const aad = encoder.encode(`dmca:${noticeId}`) as BufferSource
    for (const entry of ordered) {
      try {
        const aesKey = await deriveDmcaAesKey(entry.key, noticeId)
        const pt = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad },
          aesKey,
          ct as BufferSource
        )
        return JSON.parse(decoder.decode(pt))
      } catch {
        // Try next key in ring
      }
    }
  } catch {
    return null
  }
  return null
}

async function resolveSpokeClientForNotice(
  supabaseAdmin: any,
  notice: any,
  explicitGameDb?: any,
  explicitGame?: any
) {
  if (explicitGameDb && explicitGame && String(explicitGame.id) === String(notice.target_spoke_id || '')) {
    return { gameDb: explicitGameDb, game: explicitGame }
  }
  if (notice.target_scope !== 'spoke' || !notice.target_spoke_id) {
    return { gameDb: null, game: null }
  }
  const resolved = await resolveGameWithServiceKey(supabaseAdmin, String(notice.target_spoke_id))
  if (resolved.error || !resolved.game || !resolved.serviceKey) {
    throw new Error('Target Partner Spoke credentials unavailable for compliance action')
  }
  const gameDb = createSpokeClient(
    resolved.game.supabase_url,
    resolved.game.supabase_anon_key || '',
    resolved.serviceKey
  )
  return { gameDb, game: resolved.game }
}

async function findMatchingSpokeTargets(
  gameDb: any,
  rawIdentifiers: string[],
  opts?: { sweepIdenticalHashes?: boolean }
) {
  const identifiers = normalizeTargetIdentifiers(rawIdentifiers)
  const urlHints = parseDirectUrlIdentifierHints(identifiers)
  const uuidTokens = Array.from(
    new Set([...identifiers.filter((t) => UUID_REGEX.test(t)), ...urlHints.uuids])
  )
  const hashTokens = Array.from(
    new Set([
      ...identifiers.filter((t) => SHA256_REGEX.test(t)).map((h) => h.toLowerCase()),
      ...urlHints.hashes,
    ])
  )
  const codeTokens = Array.from(
    new Set([
      ...identifiers.filter(
        (t) =>
          !URL_REGEX.test(t) &&
          !UUID_REGEX.test(t) &&
          !SHA256_REGEX.test(t) &&
          BLUEPRINT_CODE_REGEX.test(t)
      ),
      ...urlHints.slugs.filter((s) => BLUEPRINT_CODE_REGEX.test(s)),
    ])
  )

  const modIds = new Set<string>(uuidTokens)
  const allHashSet = new Set<string>(hashTokens)

  // Match pasted direct URLs or extracted slugs against mods.slug / mods.url
  if (urlHints.slugs.length > 0) {
    const { data: slugMods } = await gameDb
      .from('mods')
      .select('id')
      .in('slug', urlHints.slugs)
      .limit(20)
    for (const sm of slugMods || []) {
      if (sm?.id) modIds.add(String(sm.id))
    }
  }
  if (urlHints.urls.length > 0) {
    const { data: urlMods } = await gameDb
      .from('mods')
      .select('id')
      .in('url', urlHints.urls)
      .limit(20)
    for (const um of urlMods || []) {
      if (um?.id) modIds.add(String(um.id))
    }
  }

  if (hashTokens.length > 0) {
    const { data: matchedVersions } = await gameDb
      .from('mod_versions')
      .select('mod_id, dna_hash')
      .in('dna_hash', hashTokens)
    for (const v of matchedVersions || []) {
      if (v?.mod_id) modIds.add(String(v.mod_id))
      if (v?.dna_hash) allHashSet.add(String(v.dna_hash).toLowerCase())
    }
  }

  // Sweep linked suite / twin siblings in mod_relationships so multi-module suites never leave orphan sibling rows live
  if (modIds.size > 0) {
    const seedIds = Array.from(modIds)
    const [{ data: relParents }, { data: relChildren }] = await Promise.all([
      gameDb
        .from('mod_relationships')
        .select('parent_id, child_id, relationship_type')
        .in('parent_id', seedIds)
        .in('relationship_type', ['twin', 'set_item', 'flavor', 'addon', 'beta']),
      gameDb
        .from('mod_relationships')
        .select('parent_id, child_id, relationship_type')
        .in('child_id', seedIds)
        .in('relationship_type', ['twin', 'set_item', 'flavor', 'addon', 'beta']),
    ])
    for (const rel of [...(relParents || []), ...(relChildren || [])]) {
      if (rel?.parent_id && UUID_REGEX.test(String(rel.parent_id))) modIds.add(String(rel.parent_id))
      if (rel?.child_id && UUID_REGEX.test(String(rel.child_id))) modIds.add(String(rel.child_id))
    }
  }

  let matchedMods: any[] = []
  if (modIds.size > 0) {
    const allModIdArr = Array.from(modIds)
    const [{ data: modsRows }, { data: modVerRows }] = await Promise.all([
      gameDb
        .from('mods')
        .select('id, name, mason_id, compliance_tier, has_pending_flag, status, status_reason')
        .in('id', allModIdArr),
      gameDb
        .from('mod_versions')
        .select('mod_id, dna_hash')
        .in('mod_id', allModIdArr),
    ])
    matchedMods = modsRows || []
    for (const mv of modVerRows || []) {
      const h = String(mv?.dna_hash || '').trim().toLowerCase()
      if (SHA256_REGEX.test(h)) allHashSet.add(h)
    }

    // Under Pub. L. 119-12 (TAKE IT DOWN Act / 47 U.S.C. § 223a), also sweep any duplicate mod rows sharing identical SHA-256 hashes across the Spoke
    if (opts?.sweepIdenticalHashes && allHashSet.size > 0) {
      const { data: dupVerRows } = await gameDb
        .from('mod_versions')
        .select('mod_id, dna_hash')
        .in('dna_hash', Array.from(allHashSet))
      const extraDupIds: string[] = []
      for (const dv of dupVerRows || []) {
        const did = String(dv?.mod_id || '').trim()
        if (UUID_REGEX.test(did) && !modIds.has(did)) {
          modIds.add(did)
          extraDupIds.push(did)
        }
      }
      if (extraDupIds.length > 0) {
        const { data: extraMods } = await gameDb
          .from('mods')
          .select('id, name, mason_id, compliance_tier, has_pending_flag, status, status_reason')
          .in('id', extraDupIds)
        if (Array.isArray(extraMods) && extraMods.length > 0) {
          matchedMods = [...matchedMods, ...extraMods]
        }
      }
    }
  }

  let matchedCollections: any[] = []
  if (uuidTokens.length > 0) {
    const { data: colRows } = await gameDb
      .from('collections')
      .select('id, name, mason_id, compliance_tier, has_pending_flag')
      .in('id', uuidTokens)
    matchedCollections = colRows || []
  }

  const matchedBlueprintsMap = new Map<number, any>()
  if (codeTokens.length > 0) {
    const { data: bpByCode } = await gameDb
      .from('blueprints')
      .select('id, code, name, mason_id, artifacts, is_public, compliance_tier, has_pending_flag')
      .in('code', codeTokens)
    for (const bp of bpByCode || []) {
      matchedBlueprintsMap.set(Number(bp.id), bp)
    }
  }
  const numericIds = identifiers.filter((t) => /^\d+$/.test(t)).map((n) => Number(n))
  if (numericIds.length > 0) {
    const { data: bpById } = await gameDb
      .from('blueprints')
      .select('id, code, name, mason_id, artifacts, is_public, compliance_tier, has_pending_flag')
      .in('id', numericIds)
    for (const bp of bpById || []) {
      matchedBlueprintsMap.set(Number(bp.id), bp)
    }
  }

  return {
    hashTokens: Array.from(allHashSet),
    matchedMods,
    matchedCollections,
    matchedBlueprints: Array.from(matchedBlueprintsMap.values()),
  }
}

export interface LinkedMasonAccountInfo {
  profile_id: string | null
  mason_id: string | null
  mason_name: string | null
  username: string | null
  is_verified: boolean
}

async function resolveLinkedMasonAccount(
  gameDb: any,
  matchedMods: any[],
  matchedBlueprints: any[],
  matchedCollections: any[] = [],
  explicitUserId?: string | null
): Promise<LinkedMasonAccountInfo> {
  const masonIds = new Set<string>()
  for (const m of matchedMods) {
    if (m?.mason_id && UUID_REGEX.test(String(m.mason_id))) masonIds.add(String(m.mason_id))
  }
  for (const bp of matchedBlueprints) {
    if (bp?.mason_id && UUID_REGEX.test(String(bp.mason_id))) masonIds.add(String(bp.mason_id))
  }
  for (const col of matchedCollections) {
    if (col?.mason_id && UUID_REGEX.test(String(col.mason_id))) masonIds.add(String(col.mason_id))
  }

  let pickedMason: any = null
  let profileId: string | null =
    explicitUserId && UUID_REGEX.test(explicitUserId) ? String(explicitUserId) : null

  if (masonIds.size > 0) {
    const idList = Array.from(masonIds)
    const { data: masonRows } = await gameDb
      .from('masons')
      .select('id, name, profile_id, is_verified')
      .in('id', idList)

    if (Array.isArray(masonRows) && masonRows.length > 0) {
      pickedMason =
        masonRows.find((mr: any) => mr?.profile_id && UUID_REGEX.test(String(mr.profile_id))) ||
        masonRows[0]
      if (!profileId && pickedMason?.profile_id && UUID_REGEX.test(String(pickedMason.profile_id))) {
        profileId = String(pickedMason.profile_id)
      }
    }

    if (!profileId) {
      const { data: directProfileRows } = await gameDb
        .from('profiles')
        .select('id, username')
        .in('id', idList)
        .limit(1)
      if (directProfileRows && directProfileRows[0]?.id) {
        profileId = String(directProfileRows[0].id)
      }
    }
  }

  let username: string | null = null
  if (profileId) {
    try {
      const { data: profRow } = await gameDb
        .from('profiles')
        .select('username')
        .eq('id', profileId)
        .maybeSingle()
      if (profRow?.username) username = String(profRow.username)
      if (!pickedMason) {
        const { data: linkedMasonRow } = await gameDb
          .from('masons')
          .select('id, name, profile_id, is_verified')
          .eq('profile_id', profileId)
          .maybeSingle()
        if (linkedMasonRow) pickedMason = linkedMasonRow
      }
    } catch {
      // Best-effort username hydration
    }
  }

  return {
    profile_id: profileId,
    mason_id: pickedMason?.id ? String(pickedMason.id) : null,
    mason_name: pickedMason?.name ? String(pickedMason.name) : null,
    username,
    is_verified: Boolean(pickedMason?.is_verified),
  }
}

async function resolveAffectedHubProfileId(
  gameDb: any,
  matchedMods: any[],
  matchedBlueprints: any[],
  explicitUserId?: string | null,
  matchedCollections: any[] = []
): Promise<string | null> {
  const info = await resolveLinkedMasonAccount(
    gameDb,
    matchedMods,
    matchedBlueprints,
    matchedCollections,
    explicitUserId
  )
  return info.profile_id
}

async function stripHashesFromPublicBlueprints(gameDb: any, targetHashes: string[]) {
  if (targetHashes.length === 0) return 0
  const hashSet = new Set(targetHashes.map((h) => h.toLowerCase()))
  const { data: blueprints } = await gameDb
    .from('blueprints')
    .select('id, artifacts, compliance_tier')
    .eq('is_public', true)
    .not('artifacts', 'is', null)

  let strippedCount = 0
  for (const bp of blueprints || []) {
    if (!Array.isArray(bp?.artifacts) || bp.artifacts.length === 0) continue
    let changed = false
    const filtered = bp.artifacts.filter((item: any) => {
      const h = String(item?.dna_hash || item?.hash || item || '').trim().toLowerCase()
      if (hashSet.has(h)) {
        changed = true
        return false
      }
      return true
    })
    if (changed) {
      await gameDb
        .from('blueprints')
        .update({ artifacts: filtered })
        .eq('id', bp.id)
      strippedCount++
    }
  }
  return strippedCount
}

export async function handleSubmitDmcaOrLegalNotice(ctx: {
  payload: any;
  user: any;
  supabaseAdmin: any;
  corsHeaders: Record<string, string>;
}): Promise<Response> {
  const { payload, user, supabaseAdmin, corsHeaders } = ctx
  const noticeType = String(payload?.notice_type || '').trim().toLowerCase()
  if (
    ![
      'dmca_takedown',
      'dmca_counter',
      'take_it_down_ncii',
      'report_act_csam',
      'privacy_general',
    ].includes(noticeType)
  ) {
    throw new Error('Invalid legal/compliance notice_type')
  }

  const contact = (payload?.legal_contact && typeof payload.legal_contact === 'object')
    ? payload.legal_contact
    : {}
  const fullLegalName = String(contact.full_legal_name || payload?.legal_name || '').trim()
  const companyOrAgent = String(contact.company_or_agent || '').trim()
  const physicalAddress = String(contact.physical_address || '').trim()
  const phone = String(contact.phone || '').trim()
  const replyEmail = String(contact.email || payload?.reply_email || payload?.reply_handle || '').trim()

  const rawTargetScope = String(payload?.target_scope || 'hub').trim().toLowerCase()
  const targetScope = rawTargetScope === 'spoke' ? 'spoke' : 'hub'
  const targetSpokeId = targetScope === 'spoke' ? String(payload?.target_spoke_id || '').trim() : null
  if (targetScope === 'spoke' && !UUID_REGEX.test(String(targetSpokeId || ''))) {
    throw new Error('Valid target Partner Spoke selection is required')
  }

  const targetIdentifiers = normalizeTargetIdentifiers(payload?.target_identifiers)
  const workDescription = String(payload?.work_description || payload?.description || '').trim()
  const workUrl = String(payload?.work_url || '').trim()
  const electronicSignature = String(payload?.electronic_signature || '').trim()

  const goodFaithAttested = Boolean(payload?.good_faith_attested)
  const perjuryAuthorityAttested = Boolean(payload?.perjury_authority_attested)
  const jurisdictionAttested = Boolean(payload?.jurisdiction_attested)
  const forwardingAcknowledged = Boolean(payload?.forwarding_acknowledged)

  // Federal REPORT Act (Pub. L. 118-59 / 18 U.S.C. § 2258A): route straight to Keepers Core 1-Year Forensic Vault (Tier 7, zero suspect tip-off)
  if (noticeType === 'report_act_csam') {
    if (targetIdentifiers.length === 0 && !URL_REGEX.test(workUrl)) {
      throw new Error(
        '18 U.S.C. § 2258A: Select the target item(s), provide UUID / SHA-256 identifier(s), or provide the exact URL.'
      )
    }
    if (workDescription.length < 15) {
      throw new Error(
        '18 U.S.C. § 2258A: Provide a factual description (>= 15 characters) of the apparent child exploitation, trafficking, or enticement violation.'
      )
    }
    if (!goodFaithAttested) {
      throw new Error('Good-faith federal statutory report attestation is required.')
    }
    const reportRes = await executeReportActLockdownAndPreservation({
      supabaseAdmin,
      targetScope,
      targetSpokeId,
      rawIdentifiers: targetIdentifiers,
      reportCategory: payload?.report_category || 'csam_2258a',
      intakeChannel: 'direct_contact',
      workDescription,
      workUrl: workUrl || null,
      reporterContact: {
        full_legal_name: fullLegalName || null,
        email: replyEmail || null,
        phone: phone || null,
        submitted_user_id: user?.id || null,
      },
      escalatedByUserId: user?.id || null,
      isStaffVerifiedEscalation: false,
    })
    return new Response(
      JSON.stringify({
        ...reportRes,
        notice_id: reportRes.preservation_id,
        relay_status: 'PENDING_NCMEC_REPORT',
        auto_flagged: true,
        auto_hidden_tier: 7,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  }

  if (noticeType === 'dmca_takedown') {
    if (!isValidLegalNoticeEmail(replyEmail)) {
      throw new Error(
        '17 U.S.C. § 512(c)(3): A real, routable email address is strictly required. Discord handles and synthetic Blinded Email aliases cannot be used for DMCA notices.'
      )
    }
    if (targetIdentifiers.length === 0 || !targetIdentifiers.every((tok) => isValidTargetIdentifierToken(tok, targetScope))) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(iii): Provide exact UUID(s), 64-char SHA-256 hash(es), or public Cloud Blueprint code(s) identifying the specific material.'
      )
    }
    if (workDescription.length < 15) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(ii): Provide a specific identification and description (>= 15 characters) of the original copyrighted work.'
      )
    }
    if (workUrl.length > 0 && !URL_REGEX.test(workUrl)) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(ii): Reference URL must be a valid http(s) URL when provided.'
      )
    }
    if (!isPlausibleLegalName(fullLegalName)) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(iv): Full first and last legal name is required — aliases, handles, and placeholders fail statutory compliance.'
      )
    }
    if (!isPlausiblePhysicalAddress(physicalAddress)) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(iv): A complete physical street mailing address (street number, city, and postal code) is required.'
      )
    }
    if (phone.length < 7) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(iv): Telephone number and real email address are required.'
      )
    }
    if (!goodFaithAttested || !perjuryAuthorityAttested) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(v)-(vi): Good-faith belief and perjury/authority attestations are required.'
      )
    }
    if (!electronicSignature || electronicSignature.toLowerCase() !== fullLegalName.toLowerCase()) {
      throw new Error(
        '17 U.S.C. § 512(c)(3)(A)(i): Electronic signature must match your full legal name.'
      )
    }
  } else if (noticeType === 'dmca_counter') {
    if (!isValidLegalNoticeEmail(replyEmail)) {
      throw new Error(
        '17 U.S.C. § 512(g)(3): A real, routable email address is strictly required for DMCA counter-notices.'
      )
    }
    const originalNoticeId = String(payload?.original_notice_id || '').trim()
    const hasRefOrId = UUID_REGEX.test(originalNoticeId) || (targetIdentifiers.length > 0 && targetIdentifiers.every((tok) => isValidTargetIdentifierToken(tok, targetScope)))
    if (!hasRefOrId || workDescription.length < 10) {
      throw new Error(
        '17 U.S.C. § 512(g)(3)(B): Provide the original Notice ID or specific Target Identifier(s) and description of the removed material.'
      )
    }
    if (fullLegalName.length < 3 || physicalAddress.length < 8 || phone.length < 7) {
      throw new Error(
        '17 U.S.C. § 512(g)(3)(A): Full legal name, physical address, phone number, and real email address are required.'
      )
    }
    if (!goodFaithAttested || !perjuryAuthorityAttested || !jurisdictionAttested) {
      throw new Error(
        '17 U.S.C. § 512(g)(3)(C)-(D): Statutory mistake/misidentification perjury attestation and Federal Court jurisdiction consent are required.'
      )
    }
    if (!electronicSignature || electronicSignature.toLowerCase() !== fullLegalName.toLowerCase()) {
      throw new Error(
        '17 U.S.C. § 512(g)(3)(A): Electronic signature must match your full legal name.'
      )
    }
  } else if (noticeType === 'take_it_down_ncii') {
    if (!isValidLegalNoticeEmail(replyEmail)) {
      throw new Error(
        'TAKE IT DOWN Act (Pub. L. 119-12): A real, routable contact email address is required so compliance staff can reach the requestor.'
      )
    }
    if (
      targetIdentifiers.length === 0 ||
      !targetIdentifiers.every((tok) => isValidTargetIdentifierToken(tok, targetScope))
    ) {
      throw new Error(
        'TAKE IT DOWN Act: Select or provide exact UUID(s), SHA-256 hash(es), or Blueprint code(s) identifying the non-consensual intimate depiction or digital forgery.'
      )
    }
    if (workDescription.length < 15) {
      throw new Error(
        'TAKE IT DOWN Act: Provide sufficient identification and context (>= 15 characters) to locate the material.'
      )
    }
    if (!isPlausibleLegalName(fullLegalName)) {
      throw new Error(
        'TAKE IT DOWN Act: Full legal name of the depicted individual (or authorized representative) is required.'
      )
    }
    if (!goodFaithAttested || !perjuryAuthorityAttested) {
      throw new Error(
        'TAKE IT DOWN Act: Good-faith non-consent and identity/representative authority attestations are required.'
      )
    }
    if (!electronicSignature || electronicSignature.toLowerCase() !== fullLegalName.toLowerCase()) {
      throw new Error(
        'TAKE IT DOWN Act: Electronic signature must match the full legal name entered above.'
      )
    }
  } else {
    if (replyEmail.length < 3 || workDescription.length < 10) {
      throw new Error('Reply contact and detailed description (>= 10 characters) are required.')
    }
    if (electronicSignature.length < 2 && fullLegalName.length < 2) {
      throw new Error('Legal name or signature is required.')
    }
  }

  const noticeId = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  const replyAtIdx = replyEmail.indexOf('@')
  const replyDomain = replyAtIdx > 0 ? replyEmail.slice(replyAtIdx + 1).toLowerCase() : ''
  const authorityCheckRecommended = Boolean(
    noticeType === 'dmca_takedown' &&
      companyOrAgent &&
      replyDomain &&
      CONSUMER_WEBMAIL_DOMAINS.has(replyDomain)
  )

  const originalNoticeIdClean = String(payload?.original_notice_id || '').trim()
  let parentTakedownNotice: any = null
  if (noticeType === 'dmca_counter' && UUID_REGEX.test(originalNoticeIdClean)) {
    const { data: parentRow } = await supabaseAdmin
      .from('dmca_compliance_notices')
      .select('*')
      .eq('id', originalNoticeIdClean)
      .maybeSingle()
    if (parentRow) {
      parentTakedownNotice = parentRow
    }
  }

  const effectiveTargetScope =
    parentTakedownNotice?.target_scope === 'spoke' ? 'spoke' : targetScope
  const effectiveTargetSpokeId =
    effectiveTargetScope === 'spoke'
      ? String(targetSpokeId || parentTakedownNotice?.target_spoke_id || '').trim() || null
      : null
  const effectiveTargetIdentifiers =
    targetIdentifiers.length > 0
      ? targetIdentifiers
      : Array.isArray(parentTakedownNotice?.target_identifiers)
        ? parentTakedownNotice.target_identifiers
        : []

  const isStatutoryTakedown = noticeType === 'dmca_takedown' || noticeType === 'take_it_down_ncii'
  const isDmcaSpokeRelay =
    effectiveTargetScope === 'spoke' && (isStatutoryTakedown || noticeType === 'dmca_counter')
  // 17 U.S.C. § 512(g)(2)(C): 10–14 US business days (not calendar days!), starting ONLY when a counter-notice is filed
  const counterWindowEndsIso =
    noticeType === 'dmca_counter'
      ? addUsBusinessDays(new Date(), 12).toISOString()
      : null
  const slaDeadlineAt =
    isStatutoryTakedown && isDmcaSpokeRelay
      ? new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()
      : isStatutoryTakedown
        ? new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()
        : null
  const relayStatus =
    noticeType === 'dmca_counter'
      ? 'COUNTER_NOTICE_PENDING_10_14D'
      : isDmcaSpokeRelay
        ? 'SPOKE_PENDING_SLA'
        : 'OPEN'

  const sealedContact = await sealLegalContact(
    {
      full_legal_name: fullLegalName || electronicSignature,
      company_or_agent: companyOrAgent || null,
      physical_address: physicalAddress || null,
      phone: phone || null,
      email: replyEmail,
      electronic_signature: electronicSignature || fullLegalName,
      submitted_at: nowIso,
    },
    noticeId,
    supabaseAdmin
  )

  const claimantMasked = maskLegalName(fullLegalName || electronicSignature)
  const replyMasked = replyEmail.includes('@') && !replyEmail.startsWith('@')
    ? maskEmailAddress(replyEmail)
    : `${replyEmail.slice(0, 3)}***`

  let spokeName = 'Sanctuary OS (Keepers Core)'
  let resolvedSpoke: any = null
  if (effectiveTargetScope === 'spoke' && effectiveTargetSpokeId) {
    resolvedSpoke = await resolveGameWithServiceKey(supabaseAdmin, effectiveTargetSpokeId)
    if (resolvedSpoke.error || !resolvedSpoke.game) {
      throw new Error('Target Partner Spoke could not be resolved')
    }
    spokeName = resolvedSpoke.game.name || resolvedSpoke.game.schema_id || 'Partner Spoke'
  }

  let autoFlagged = false
  let autoFlaggedModIds: string[] = []
  let autoFlaggedBlueprintIds: number[] = []
  let autoFlaggedCollectionIds: string[] = []
  const callerSpokeUserId =
    effectiveTargetScope === 'spoke' && effectiveTargetSpokeId && user?.id
      ? await derivePairwiseSpokeUserId(effectiveTargetSpokeId, String(user.id)).catch(() =>
          String(user.id)
        )
      : null
  let affectedHubUserId: string | null =
    noticeType === 'dmca_counter'
      ? user?.id || parentTakedownNotice?.affected_user_id || null
      : null
  let linkedMason: LinkedMasonAccountInfo = {
    profile_id:
      noticeType === 'dmca_counter'
        ? (effectiveTargetScope === 'spoke'
            ? callerSpokeUserId
            : user?.id || parentTakedownNotice?.affected_user_id || null)
        : null,
    mason_id: null,
    mason_name: null,
    username: null,
    is_verified: false,
  }
  let targetTitlesSummary = ''

  if (
    effectiveTargetScope === 'spoke' &&
    resolvedSpoke?.serviceKey &&
    (isStatutoryTakedown || noticeType === 'dmca_counter')
  ) {
    try {
      const preSpokeDb = createSpokeClient(
        resolvedSpoke.game.supabase_url,
        resolvedSpoke.game.supabase_anon_key || '',
        resolvedSpoke.serviceKey
      )
      const { hashTokens, matchedMods, matchedBlueprints, matchedCollections } =
        await findMatchingSpokeTargets(preSpokeDb, effectiveTargetIdentifiers, {
          sweepIdenticalHashes: noticeType === 'take_it_down_ncii',
        })
      linkedMason = await resolveLinkedMasonAccount(
        preSpokeDb,
        matchedMods,
        matchedBlueprints,
        matchedCollections,
        noticeType === 'dmca_counter' ? callerSpokeUserId : null
      )
      if (linkedMason.profile_id && effectiveTargetSpokeId) {
        const resolvedHubOwner = await resolveHubUserIdFromSpokeProfile({
          supabaseAdmin,
          spokeGameId: effectiveTargetSpokeId,
          spokeProfileId: linkedMason.profile_id,
          spokeUsername: linkedMason.username,
        })
        if (resolvedHubOwner) {
          affectedHubUserId = resolvedHubOwner
        }
      }

      const allTitles = [
        ...matchedMods.map((m) => String(m?.name || '').trim()),
        ...matchedBlueprints.map((b) => String(b?.name || b?.code || '').trim()),
        ...matchedCollections.map((c) => String(c?.name || '').trim()),
      ].filter(Boolean)
      targetTitlesSummary = allTitles.slice(0, 3).join(', ')

      // Always auto-hide immediately on valid sworn statutory filings (T5 DMCA vs. T6 TAKE IT DOWN, including linked suite/twin & duplicate hash modules!)
      if (isStatutoryTakedown) {
        const targetSoftHideTier = noticeType === 'take_it_down_ncii' ? 6 : 5
        const softHideReason =
          noticeType === 'take_it_down_ncii'
            ? `[TAKE IT DOWN ACT - TIER 6] Soft-hidden from public Nexus under 48h federal NCII/Deepfake removal mandate (47 U.S.C. § 223a • Notice #${noticeId.slice(0, 8)})`
            : `[DMCA AUTO SOFT-HIDE - TIER 5] Soft-hidden from public Nexus pending 48h statutory review (Notice #${noticeId.slice(0, 8)})`

        const eligibleModIds = matchedMods
          .filter((m) => {
            const cur = Number(m?.compliance_tier || 0)
            return cur <= targetSoftHideTier
          })
          .map((m) => String(m.id))
        if (eligibleModIds.length > 0) {
          await preSpokeDb
            .from('mods')
            .update({
              compliance_tier: targetSoftHideTier,
              has_pending_flag: false,
              status_reason: softHideReason,
            })
            .in('id', eligibleModIds)
          autoFlaggedModIds = eligibleModIds
          autoFlagged = true
          for (const mid of eligibleModIds) {
            if (!effectiveTargetIdentifiers.some((t: string) => t.toLowerCase() === mid.toLowerCase())) {
              effectiveTargetIdentifiers.push(mid)
            }
          }
        }

        const eligibleBpIds = matchedBlueprints
          .filter((b) => {
            const cur = Number(b?.compliance_tier || 0)
            return cur <= targetSoftHideTier
          })
          .map((b) => Number(b.id))
        if (eligibleBpIds.length > 0) {
          await preSpokeDb
            .from('blueprints')
            .update({
              compliance_tier: targetSoftHideTier,
              is_public: false,
              has_pending_flag: false,
            })
            .in('id', eligibleBpIds)
          autoFlaggedBlueprintIds = eligibleBpIds
          autoFlagged = true
        }

        const eligibleColIds = matchedCollections
          .filter((c) => {
            const cur = Number(c?.compliance_tier || 0)
            return cur <= targetSoftHideTier
          })
          .map((c) => String(c.id))
        if (eligibleColIds.length > 0) {
          await preSpokeDb
            .from('collections')
            .update({
              compliance_tier: targetSoftHideTier,
              has_pending_flag: false,
            })
            .in('id', eligibleColIds)
          autoFlaggedCollectionIds = eligibleColIds
          autoFlagged = true
        }

        if (hashTokens.length > 0) {
          await stripHashesFromPublicBlueprints(preSpokeDb, hashTokens)
        }

        // Also soft-hide any matching non-mod hosted Spoke UGC (nexus_assets, themes, Comm-Link posts/comments, Storage images)
        await enforceNonModSpokeUgcTakedown({
          spokeDb: preSpokeDb,
          rawIdentifiers: effectiveTargetIdentifiers,
          hashTokens,
          tier: targetSoftHideTier,
          reason: softHideReason,
          removeStorageObjects: noticeType === 'take_it_down_ncii',
        })

        if (linkedMason.profile_id) {
          try {
            if (noticeType === 'take_it_down_ncii') {
              await preSpokeDb.from('notifications').insert({
                user_id: linkedMason.profile_id,
                actor_id: callerSpokeUserId || null,
                type: 'take_it_down_filed',
                title: `TAKE IT DOWN Act Removal Notice (Tier 6) — #${noticeId.slice(0, 8)}`,
                message: `A sworn federal TAKE IT DOWN Act (47 U.S.C. § 223a / Pub. L. 119-12) notice was filed referencing ${
                  targetTitlesSummary || `Notice #${noticeId.slice(0, 8)}`
                }. Public visibility and duplicate SHA-256 hashes have been soft-hidden (Tier 6) pending mandatory 48-hour Oversight verification while local Vault files remain untouched.`,
              })
            } else {
              await preSpokeDb.from('notifications').insert({
                user_id: linkedMason.profile_id,
                actor_id: callerSpokeUserId || null,
                type: 'dmca_claim_filed',
                title: `DMCA Claim Filed (Tier 5 Soft-Hide) — #${noticeId.slice(0, 8)}`,
                message: `A sworn 17 U.S.C. § 512(c)(3) copyright notice was filed referencing ${
                  targetTitlesSummary || `Notice #${noticeId.slice(0, 8)}`
                }. The item has been soft-hidden as Tier 5 pending 48-hour Wayfinder/Oversight review while local Vault files remain untouched. Open Mason Workshop to inspect the claim or file a § 512(g)(3) counter-notice.`,
              })
            }
          } catch {
            // Notification table best-effort
          }
        }
      }
    } catch (autoFlagErr) {
      console.warn('DMCA pre-triage target resolution/auto-flag warning:', autoFlagErr)
    }
  } else if (
    effectiveTargetScope === 'hub' &&
    isStatutoryTakedown
  ) {
    try {
      const hubRes = await enforceHubAssetTakedown({
        supabaseAdmin,
        rawIdentifiers: effectiveTargetIdentifiers,
        tier: noticeType === 'take_it_down_ncii' ? 6 : 5,
        removeStorageObjects: noticeType === 'take_it_down_ncii',
      })
      if (hubRes.affectedCount > 0) autoFlagged = true
      if (hubRes.firstAuthorId) {
        linkedMason.profile_id = hubRes.firstAuthorId
        affectedHubUserId = hubRes.firstAuthorId
      }
    } catch {
      // Hub asset auto-flag best-effort
    }
  }

  const noticeLabel =
    noticeType === 'dmca_takedown'
      ? 'DMCA Takedown Notice (§ 512(c)(3))'
      : noticeType === 'take_it_down_ncii'
        ? 'TAKE IT DOWN Act Removal Notice (Pub. L. 119-12 • 48h NCII/Deepfake)'
        : noticeType === 'dmca_counter'
          ? 'DMCA Counter-Notice (§ 512(g)(3))'
          : 'Privacy & General Legal Inquiry'

  const sanitizedSummary = [
    `Notice Type: ${noticeLabel}`,
    `Notice ID: #${noticeId.slice(0, 8)}`,
    parentTakedownNotice?.id ? `Original Takedown Notice: #${String(parentTakedownNotice.id).slice(0, 8)}` : null,
    `Target Scope: ${spokeName}`,
    targetTitlesSummary ? `Reported Target: ${targetTitlesSummary}` : null,
    effectiveTargetIdentifiers.length > 0 ? `Target Identifiers: ${effectiveTargetIdentifiers.join(', ')}` : null,
    workUrl ? `Original Work URL: ${workUrl}` : null,
    autoFlagged
      ? `Auto-Filter Status: Immediately Soft-Hidden as Tier ${
          noticeType === 'take_it_down_ncii' ? 6 : 5
        } Pending 48h Statutory Review`
      : null,
    authorityCheckRecommended ? `Authority Verification Flag: Organization claimed with consumer webmail domain — verify claimant authority` : null,
    linkedMason.mason_name || linkedMason.username
      ? `Linked Creator: ${linkedMason.username ? `@${linkedMason.username}` : linkedMason.mason_name}`
      : null,
    slaDeadlineAt ? `48h Statutory SLA Deadline: ${slaDeadlineAt}` : null,
    counterWindowEndsIso ? `10-14 Business Day Counter Window Ends: ${counterWindowEndsIso}` : null,
    '',
    'Full statutory contact block is encrypted inside Keepers/Oversight Compliance Dossier (PII Zero-Plaintext Vault).',
  ]
    .filter(Boolean)
    .join('\n')

  const ticketTitle = `[Legal • ${
    noticeType === 'dmca_takedown'
      ? 'DMCA §512(c)(3)'
      : noticeType === 'take_it_down_ncii'
        ? 'TAKE IT DOWN 48h'
        : noticeType === 'dmca_counter'
          ? 'Counter §512(g)(3)'
          : 'Privacy/Legal'
  }] ${String(payload?.subject || targetTitlesSummary || spokeName).trim().slice(0, 120)}`

  const { data: createdHubTicket, error: hubTicketErr } = await supabaseAdmin
    .from('keeper_tickets')
    .insert({
      author_id: user?.id || null,
      ticket_type: 'Direct Contact - Legal & Compliance',
      title: ticketTitle,
      description: sanitizedSummary,
      status: 'NEW',
      metadata: {
        dmca_notice_id: noticeId,
        notice_type: noticeType,
        target_scope: effectiveTargetScope,
        target_spoke_id: effectiveTargetSpokeId,
        target_spoke_name: spokeName,
        sla_deadline_at: slaDeadlineAt,
        dmca_meta: {
          notice_id: noticeId,
          notice_type: noticeType,
          target_scope: effectiveTargetScope,
          target_spoke_id: effectiveTargetSpokeId,
          target_spoke_name: spokeName,
          target_identifiers: effectiveTargetIdentifiers,
          work_url: workUrl || null,
          claimant_masked: claimantMasked,
          reply_masked: replyMasked,
          sla_deadline_at: slaDeadlineAt,
        },
        contact_meta: {
          category: 'Legal, DMCA & Privacy Compliance',
          notice_type: noticeType,
          reply_handle_masked: replyMasked,
          is_blinded_relay_rejected: true,
        },
      },
    })
    .select('id')
    .single()
  if (hubTicketErr) throw hubTicketErr

  const { error: noticeErr } = await supabaseAdmin
    .from('dmca_compliance_notices')
    .insert({
      id: noticeId,
      ticket_id: createdHubTicket?.id || null,
      notice_type: noticeType,
      target_scope: effectiveTargetScope,
      target_spoke_id: effectiveTargetSpokeId,
      target_identifiers: effectiveTargetIdentifiers,
      work_description: workDescription || null,
      work_url: workUrl || null,
      claimant_name_masked: claimantMasked,
      reply_email_masked: replyMasked,
      sealed_legal_contact: sealedContact,
      good_faith_attested: goodFaithAttested,
      perjury_authority_attested: perjuryAuthorityAttested,
      jurisdiction_attested: jurisdictionAttested,
      forwarding_acknowledged: forwardingAcknowledged,
      // Zero-PII Column Hardening: full legal signature is stored inside `sealed_legal_contact`, never in plaintext
      electronic_signature: '[STATUTORY_SIGNATURE_SEALED]',
      submitter_user_id: user?.id || null,
      affected_user_id: affectedHubUserId,
      relay_status: relayStatus,
      sla_deadline_at: slaDeadlineAt,
      counter_window_ends_at: counterWindowEndsIso,
      metadata: {
        original_notice_id: parentTakedownNotice?.id || payload?.original_notice_id || null,
        subject: String(payload?.subject || targetTitlesSummary || '').trim().slice(0, 160) || null,
        target_spoke_name: spokeName,
        claimant_company_or_agent: companyOrAgent || null,
        claimant_email_domain: replyDomain || null,
        statutory_signature_verified: true,
        offline_public_key_sealed: isOfflineAsymEnvelope(sealedContact),
        auto_flagged: autoFlagged,
        auto_hidden_tier1: autoFlagged,
        auto_hidden_tier: autoFlagged ? (noticeType === 'take_it_down_ncii' ? 6 : 5) : null,
        auto_flagged_at: autoFlagged ? nowIso : null,
        auto_flagged_mod_ids: autoFlaggedModIds,
        auto_flagged_blueprint_ids: autoFlaggedBlueprintIds,
        auto_flagged_collection_ids: autoFlaggedCollectionIds,
        authority_check_recommended: authorityCheckRecommended,
        linked_mason: linkedMason,
        mason_notified_at:
          noticeType === 'dmca_takedown' && autoFlagged && linkedMason.profile_id ? nowIso : null,
        mason_notification_count:
          noticeType === 'dmca_takedown' && autoFlagged && linkedMason.profile_id ? 1 : 0,
      },
    })
  if (noticeErr) throw noticeErr

  // If this is a § 512(g)(3) counter-notice referencing an active takedown notice, link & start the 10-14 business-day window
  // AND promptly dispatch statutory copy of the counter-notice to the original claimant per 17 U.S.C. § 512(g)(2)(B).
  if (noticeType === 'dmca_counter' && parentTakedownNotice?.id) {
    const prevParentMeta =
      typeof parentTakedownNotice.metadata === 'object' && parentTakedownNotice.metadata !== null
        ? parentTakedownNotice.metadata
        : {}
    let claimantNotifiedAt: string | null = null
    try {
      const origClaimant = await openLegalContact(
        String(parentTakedownNotice.sealed_legal_contact || ''),
        String(parentTakedownNotice.id)
      )
      const origEmail = String(origClaimant?.email || '').trim()
      if (origEmail && isValidLegalNoticeEmail(origEmail)) {
        const supabaseUrlEnv = String(Deno.env.get('SUPABASE_URL') || '').trim()
        const svcKeyEnv = String(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim()
        if (supabaseUrlEnv && svcKeyEnv) {
          await fetch(`${supabaseUrlEnv}/functions/v1/keeper-email-dispatch`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${svcKeyEnv}`,
              apikey: svcKeyEnv,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              mode: 'direct_legal_notice',
              to_email: origEmail,
              subject: `[17 U.S.C. § 512(g)(2)(B)] DMCA Counter-Notice Received — Notice #${String(
                parentTakedownNotice.id
              ).slice(0, 8)}`,
              body_text: [
                `Pursuant to 17 U.S.C. § 512(g)(2)(B), Sanctuary OS Designated DMCA Agent notifies you that a sworn § 512(g)(3) Counter-Notification (#${noticeId.slice(
                  0,
                  8
                )}) has been filed regarding your original Takedown Notice #${String(
                  parentTakedownNotice.id
                ).slice(0, 8)} on ${spokeName}.`,
                '',
                '--- SWORN § 512(g)(3) COUNTER-NOTIFICATION COPY ---',
                `Subscriber Legal Name: ${fullLegalName}`,
                `Physical Address: ${physicalAddress}`,
                `Telephone: ${phone}`,
                `Email: ${replyEmail}`,
                `Electronic Signature: /s/ ${electronicSignature || fullLegalName}`,
                `Statement Under Penalty of Perjury & Federal District Court Jurisdiction Consent: Confirmed`,
                `Counter-Notice Statement: ${workDescription}`,
                '',
                `STATUTORY NOTICE (17 U.S.C. § 512(g)(2)(C)): Sanctuary OS will restore the removed metadata/material in 10 to 14 US business days (target restoration: ${counterWindowEndsIso}) unless our Designated Agent receives written notice from you that you have filed an action seeking a court order to restrain the subscriber from engaging in infringing activity.`,
              ].join('\n'),
            }),
          }).catch(() => {})
          claimantNotifiedAt = nowIso
        }
      }
    } catch {}

    await supabaseAdmin
      .from('dmca_compliance_notices')
      .update({
        relay_status: 'COUNTER_NOTICE_PENDING_10_14D',
        counter_window_ends_at: counterWindowEndsIso,
        sla_deadline_at: null,
        updated_at: nowIso,
        metadata: {
          ...prevParentMeta,
          counter_notice_id: noticeId,
          counter_notice_filed_at: nowIso,
          counter_notice_by_user_id: user?.id || null,
          counter_notice_statement: workDescription.slice(0, 1200),
          claimant_counter_forwarded_at: claimantNotifiedAt,
        },
      })
      .eq('id', parentTakedownNotice.id)
  }

  let auditSpokeDb: any = null
  let spokeTicketId: string | null = null
  if (effectiveTargetScope === 'spoke' && resolvedSpoke?.serviceKey) {
    try {
      const spokeDb = createSpokeClient(
        resolvedSpoke.game.supabase_url,
        resolvedSpoke.game.supabase_anon_key || '',
        resolvedSpoke.serviceKey
      )
      auditSpokeDb = spokeDb
      let relayAuthorId: string | null = callerSpokeUserId || null
      if (relayAuthorId) {
        const { data: existingProf } = await spokeDb
          .from('profiles')
          .select('id')
          .eq('id', relayAuthorId)
          .maybeSingle()
        if (!existingProf?.id) {
          await spokeDb
            .from('profiles')
            .insert({
              id: relayAuthorId,
              username: `Citizen_${relayAuthorId.slice(0, 6)}`,
              role: 'citizen',
            })
            .select('id')
            .maybeSingle()
        }
      } else {
        const { data: staffAnchors } = await spokeDb
          .from('profiles')
          .select('id, role')
          .in('role', ['wayfinder', 'oversight', 'admin'])
          .limit(1)
        if (staffAnchors && staffAnchors[0]?.id) {
          relayAuthorId = String(staffAnchors[0].id)
        } else {
          const { data: anyProf } = await spokeDb.from('profiles').select('id').limit(1)
          relayAuthorId = anyProf?.[0]?.id ? String(anyProf[0].id) : null
        }
      }

      const spokeTicketBody: Record<string, any> = {
        ticket_type: 'DMCA & Legal Compliance',
        status: 'OPEN',
        title: ticketTitle,
        description: sanitizedSummary,
        metadata: {
          dmca_notice_id: noticeId,
          hub_ticket_id: createdHubTicket?.id || null,
          notice_type: noticeType,
          sla_deadline_at: slaDeadlineAt,
          target_identifiers: effectiveTargetIdentifiers,
          external_claimant_relay: !user?.id,
          dmca_meta: {
            notice_id: noticeId,
            notice_type: noticeType,
            target_scope: effectiveTargetScope,
            target_spoke_id: effectiveTargetSpokeId,
            target_spoke_name: spokeName,
            target_identifiers: effectiveTargetIdentifiers,
            work_url: workUrl || null,
            claimant_masked: claimantMasked,
            reply_masked: replyMasked,
            sla_deadline_at: slaDeadlineAt,
          },
        },
      }
      if (relayAuthorId) spokeTicketBody.author_id = relayAuthorId

      const { data: createdSpokeTicket, error: spokeTicketErr } = await spokeDb
        .from('sanctuary_tickets')
        .insert(spokeTicketBody)
        .select('id')
        .maybeSingle()

      if (!spokeTicketErr && createdSpokeTicket?.id) {
        spokeTicketId = String(createdSpokeTicket.id)
        await supabaseAdmin
          .from('dmca_compliance_notices')
          .update({ spoke_ticket_id: spokeTicketId })
          .eq('id', noticeId)
      }

      // Notify Spoke Wayfinder & Oversight staff when a creator files a § 512(g)(3) counter-notice
      if (noticeType === 'dmca_counter') {
        try {
          const { data: spokeStaff } = await spokeDb
            .from('profiles')
            .select('id')
            .in('role', ['wayfinder', 'oversight', 'admin'])
            .limit(10)
          for (const st of spokeStaff || []) {
            if (!st?.id || String(st.id) === String(callerSpokeUserId || '')) continue
            await spokeDb.from('notifications').insert({
              user_id: st.id,
              actor_id: callerSpokeUserId || null,
              type: 'dmca_counter_filed',
              title: `DMCA Counter-Notice Filed — #${noticeId.slice(0, 8)}`,
              message: `Creator filed a sworn 17 U.S.C. § 512(g)(3) counter-notice${
                parentTakedownNotice?.id
                  ? ` on Notice #${String(parentTakedownNotice.id).slice(0, 8)}`
                  : ''
              }. The 10–14 business day statutory restoration window is now active.`,
            })
          }
        } catch {
          // Staff notification best-effort
        }
      }
    } catch (relayErr) {
      console.warn('Spoke DMCA relay warning:', relayErr)
    }
  }

  const filingAuditAction =
    noticeType === 'dmca_takedown'
      ? 'Legal Notice Filed: DMCA Takedown (§ 512(c)(3))'
      : noticeType === 'take_it_down_ncii'
        ? 'Legal Notice Filed: TAKE IT DOWN Act (48h NCII/Deepfake)'
        : noticeType === 'dmca_counter'
          ? 'Legal Notice Filed: DMCA Counter-Notice (§ 512(g)(3))'
          : 'Legal Notice Filed: Privacy & Legal Inquiry'

  await writeDualAuditLog({
    supabaseAdmin,
    gameDb: auditSpokeDb,
    gameName: effectiveTargetScope === 'spoke' ? spokeName : 'Core OS',
    hubActorId: user?.id || null,
    spokeActorId: callerSpokeUserId || null,
    primaryDomain: 'hub',
    action: filingAuditAction,
    hubTable: 'dmca_compliance_notices',
    spokeTable: 'dmca_compliance_notices',
    targetName: `#${noticeId.slice(0, 8)}${targetTitlesSummary ? ` • ${targetTitlesSummary}` : ''}`,
    reason: workDescription
      ? workDescription.slice(0, 400)
      : `Filed ${noticeLabel} (${relayStatus})`,
    changes: {
      notice_type: { to: noticeType },
      relay_status: { to: relayStatus },
      ...(autoFlagged
        ? { compliance_tier: { from: 0, to: noticeType === 'take_it_down_ncii' ? 6 : 5 } }
        : {}),
      ...(parentTakedownNotice?.id
        ? { parent_notice: { to: `#${String(parentTakedownNotice.id).slice(0, 8)}` } }
        : {}),
    },
  })

  return new Response(
    JSON.stringify({
      ok: true,
      notice_id: noticeId,
      hub_ticket_id: createdHubTicket?.id || null,
      spoke_ticket_id: spokeTicketId,
      relay_status: relayStatus,
      sla_deadline_at: slaDeadlineAt,
      counter_window_ends_at: counterWindowEndsIso,
      auto_flagged: autoFlagged,
    }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
  )
}

export async function handleListSpokeDmcaNotices(ctx: {
  payload: any;
  game?: any;
  hubRole: string;
  callerSpokeRole?: string;
  callerRoleScopes?: string[] | null;
  supabaseAdmin: any;
}) {
  const { payload, game, hubRole, callerSpokeRole, callerRoleScopes, supabaseAdmin } = ctx
  const isKeeper = hubRole === 'keeper'
  const cleanSpokeRole = String(callerSpokeRole || '').toLowerCase()
  const hasComplianceScope =
    cleanSpokeRole !== 'oversight' ||
    !Array.isArray(callerRoleScopes) ||
    callerRoleScopes.length === 0 ||
    callerRoleScopes.map((s) => String(s || '').toLowerCase()).includes('compliance')
  const isSpokeCompliance =
    Boolean(game?.id) &&
    ['wayfinder', 'oversight', 'admin'].includes(cleanSpokeRole) &&
    hasComplianceScope

  if (!isKeeper && !isSpokeCompliance) {
    throw new Error('Forbidden: Wayfinder, Oversight, or Keeper clearance required for DMCA notices')
  }

  let q = supabaseAdmin
    .from('dmca_compliance_notices')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100)

  if (!isKeeper && game?.id) {
    q = q.eq('target_scope', 'spoke').eq('target_spoke_id', game.id)
  } else if (payload?.filter_game_id && UUID_REGEX.test(String(payload.filter_game_id))) {
    q = q.eq('target_spoke_id', String(payload.filter_game_id))
  }

  const { data: rows, error } = await q
  if (error) throw error

  const nowMs = Date.now()
  const overdueSpokeCounts: Record<string, number> = {}
  const uniqueSpokeIds: string[] = Array.from(
    new Set<string>(
      (rows || [])
        .map((r: any) => String(r?.target_spoke_id || '').trim())
        .filter((id: string) => UUID_REGEX.test(id))
    )
  )
  const spokeClients = new Map<string, { game: any; db: any }>()
  await Promise.all(
    uniqueSpokeIds.map(async (sid) => {
      try {
        const res = await resolveGameWithServiceKey(supabaseAdmin, sid)
        if (res?.game) {
          const db = res.serviceKey
            ? createSpokeClient(
                res.game.supabase_url,
                res.game.supabase_anon_key || '',
                res.serviceKey
              )
            : null
          spokeClients.set(sid, { game: res.game, db })
        }
      } catch {
        // Ignore single spoke resolution failure
      }
    })
  )

  // Hour-36 Federal TAKE IT DOWN Act (47 U.S.C. § 223a / Pub. L. 119-12) Auto-Escalation & Duplicate-Hash Auto-Purge Watchdog:
  // If any Partner Spoke TAKE IT DOWN notice enters the final 12 hours (<= 12h left / >= 36h elapsed) untouched,
  // Keepers Core automatically scrubs all identical SHA-256 hashes across the Spoke and fires a Wayfinder escalation alert.
  const HOUR_36_MS = 36 * 60 * 60 * 1000
  const HOUR_12_MS = 12 * 60 * 60 * 1000
  for (const row of rows || []) {
    if (
      String(row?.notice_type || '').toLowerCase() !== 'take_it_down_ncii' ||
      String(row?.target_scope || '').toLowerCase() !== 'spoke' ||
      String(row?.relay_status || '').toUpperCase() !== 'SPOKE_PENDING_SLA' ||
      row?.metadata?.auto_purged_36h_at
    ) {
      continue
    }
    const createdMs = row.created_at ? new Date(row.created_at).getTime() : 0
    const deadlineMs = row.sla_deadline_at ? new Date(row.sla_deadline_at).getTime() : 0
    const hitHour36 =
      (createdMs > 0 && nowMs - createdMs >= HOUR_36_MS) ||
      (deadlineMs > 0 && deadlineMs - nowMs <= HOUR_12_MS)
    if (!hitHour36) continue

    const sid = String(row.target_spoke_id || '').trim()
    const spokeEntry = spokeClients.get(sid)
    if (!spokeEntry?.db) continue

    try {
      const autoIso = new Date(nowMs).toISOString()
      const { hashTokens, matchedMods, matchedBlueprints, matchedCollections } =
        await findMatchingSpokeTargets(spokeEntry.db, row.target_identifiers || [], {
          sweepIdenticalHashes: true,
        })
      const safeguardReason = `[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Duplicate SHA-256 hashes scrubbed automatically inside final 12h of 48h federal deadline (Notice #${String(row.id).slice(0, 8)})`

      if (matchedMods.length > 0) {
        await spokeEntry.db
          .from('mods')
          .update({
            compliance_tier: 6,
            has_pending_flag: false,
            status_reason: safeguardReason,
          })
          .in(
            'id',
            matchedMods.map((m: any) => m.id)
          )
      }
      if (matchedBlueprints.length > 0) {
        await spokeEntry.db
          .from('blueprints')
          .update({
            compliance_tier: 6,
            is_public: false,
            has_pending_flag: false,
          })
          .in(
            'id',
            matchedBlueprints.map((b: any) => b.id)
          )
      }
      if (matchedCollections.length > 0) {
        await spokeEntry.db
          .from('collections')
          .update({
            compliance_tier: 6,
            has_pending_flag: false,
          })
          .in(
            'id',
            matchedCollections.map((c: any) => c.id)
          )
      }
      const strippedBps =
        hashTokens.length > 0
          ? await stripHashesFromPublicBlueprints(spokeEntry.db, hashTokens)
          : 0

      const spokeDisplayName =
        spokeEntry.game?.name || spokeEntry.game?.schema_id || 'Partner Spoke'
      const shortRef = `#${String(row.id).slice(0, 8)}`
      const broadcastTitle = `[URGENT 36H SAFEGUARD] TAKE IT DOWN Act Notice ${shortRef}`
      const broadcastBody = [
        `## Federal TAKE IT DOWN Act — Hour-36 Auto-Purge Engaged (${shortRef})`,
        '',
        `Notice **${shortRef}** on **${spokeDisplayName}** entered the final 12 hours of the mandatory 48-hour federal statutory window (\`47 U.S.C. § 223a\` / \`Pub. L. 119-12\`, FTC civil penalty exposure) without Spoke Wayfinder triage.`,
        '',
        `- **Keepers Core Automated Safeguard:** Scrubbed **${hashTokens.length}** duplicate SHA-256 hash(es) across **${matchedMods.length}** catalog record(s) and **${strippedBps}** public Cloud Blueprint(s) at **Compliance Tier 6**.`,
        `- **Required Action:** Open **Wayfinder / Oversight -> Compliance -> Take It Down** immediately to complete human verification before Hour 48.`,
      ].join('\n')

      const { data: createdBroadcast } = await supabaseAdmin
        .from('keeper_system_broadcasts')
        .insert({
          title: broadcastTitle,
          category: 'Compliance_Internal',
          description: `Hour-36 TAKE IT DOWN Act safeguard scrubbed ${hashTokens.length} SHA-256 hash(es) on ${spokeDisplayName}. Complete triage before Hour 48.`,
          message: broadcastBody,
          target_audience: 'Internal_Pipeline',
          is_pinned: 'false',
          is_active: false,
        })
        .select('id')
        .maybeSingle()

      await supabaseAdmin.from('spoke_compliance_infractions').insert({
        spoke_id: sid,
        spoke_name: spokeDisplayName,
        dmca_notice_id: row.id,
        alert_broadcast_id: createdBroadcast?.id || null,
        infraction_type: 'take_it_down_36h_auto_purge',
        severity: 'warning',
        title: `TAKE IT DOWN Act 36h Safeguard Triggered (${shortRef})`,
        reason: `Notice ${shortRef} reached Hour 36 (<= 12h left before 48h federal deadline) untriaged; Keepers Core automatically scrubbed ${hashTokens.length} duplicate SHA-256 hash(es) at Tier 6.`,
        status: 'open',
      })

      try {
        const { data: spokeStaff } = await selectSpokeProfilesViaGateway(spokeEntry.db, {
          roles: ['wayfinder', 'oversight', 'admin'],
          excludeBanned: true,
          limit: 20,
        })
        const staffNotifs = (spokeStaff || [])
          .filter((s: any) => s?.id && !s?.is_banned)
          .map((s: any) => ({
            user_id: String(s.id),
            type: 'system_broadcast',
            reference_id: createdBroadcast?.id || row.id,
            title: broadcastTitle,
            message: `Keepers Core executed the Hour-36 TAKE IT DOWN Act duplicate-hash purge (${hashTokens.length} hashes at Tier 6) on Notice ${shortRef}. Triage immediately before Hour 48.`,
          }))
        if (staffNotifs.length > 0) {
          await spokeEntry.db.from('notifications').insert(staffNotifs)
        }
      } catch {
        // Best-effort Spoke staff notification
      }

      const nextMeta = {
        ...(row.metadata && typeof row.metadata === 'object' ? row.metadata : {}),
        auto_purged_36h_at: autoIso,
        auto_purged_36h_hashes_count: hashTokens.length,
        auto_purged_36h_mods_count: matchedMods.length,
        last_wayfinder_alert_at: autoIso,
        wayfinder_escalation_count:
          Number(row.metadata?.wayfinder_escalation_count || 0) + 1,
      }
      row.metadata = nextMeta
      await supabaseAdmin
        .from('dmca_compliance_notices')
        .update({ metadata: nextMeta, updated_at: autoIso })
        .eq('id', row.id)
    } catch (safeguardErr) {
      console.warn('Hour-36 TAKE IT DOWN auto-safeguard warning:', safeguardErr)
    }
  }

  const resolvedTargetsBySpoke = new Map<string, Map<string, any>>()
  const masonsBySpoke = new Map<string, Map<string, LinkedMasonAccountInfo>>()
  for (const sid of uniqueSpokeIds) {
    const entry = spokeClients.get(sid)
    if (!entry?.db) continue
    const tokensForSpoke: string[] = Array.from(
      new Set<string>(
        (rows || [])
          .filter((r: any) => String(r?.target_spoke_id || '') === sid)
          .flatMap((r: any) => (Array.isArray(r.target_identifiers) ? r.target_identifiers : []))
          .map((x: any) => String(x || '').trim())
          .filter(Boolean)
      )
    )
    if (tokensForSpoke.length === 0) continue

    const targetMap = new Map<string, any>()
    const masonIdsSet = new Set<string>()
    const urlHints = parseDirectUrlIdentifierHints(tokensForSpoke)
    const uuidTokens = Array.from(
      new Set([...tokensForSpoke.filter((tok) => UUID_REGEX.test(tok)), ...urlHints.uuids])
    )
    const hashTokens = Array.from(
      new Set([
        ...tokensForSpoke.filter((tok) => SHA256_REGEX.test(tok)).map((tok) => tok.toLowerCase()),
        ...urlHints.hashes,
      ])
    )
    const blueprintCodes = tokensForSpoke.filter(
      (tok) =>
        !URL_REGEX.test(tok) &&
        !UUID_REGEX.test(tok) &&
        !SHA256_REGEX.test(tok) &&
        BLUEPRINT_CODE_REGEX.test(tok)
    )

    try {
      if (uuidTokens.length > 0) {
        const { data: modRows } = await entry.db
          .from('mods')
          .select('id, name, mason_id, master_author, status, status_reason, compliance_tier, has_pending_flag, image_url, category_override, compatible_versions, requiredDLC, is_paid, is_early_access, url, description, created_at, updated_at, mod_versions(dna_hash, version_label, game_version, download_url, created_at)')
          .in('id', uuidTokens)
        for (const m of modRows || []) {
          if (m.mason_id && UUID_REGEX.test(String(m.mason_id))) masonIdsSet.add(String(m.mason_id))
          targetMap.set(String(m.id).toLowerCase(), {
            identifier: String(m.id),
            kind: 'mod',
            title: String(m.name || m.id),
            subtitle: m.master_author ? String(m.master_author) : undefined,
            mason_id: m.mason_id ? String(m.mason_id) : null,
            compliance_tier: m.compliance_tier,
            has_pending_flag: Boolean(m.has_pending_flag),
            status: m.status,
            status_reason: m.status_reason || null,
            image_url: Number(m.compliance_tier || 0) >= 6 ? null : m.image_url || null,
            image_suppressed_contraband: Number(m.compliance_tier || 0) >= 6,
            category_override: m.category_override || null,
            compatible_versions: m.compatible_versions || null,
            requiredDLC: m.requiredDLC || null,
            is_paid: Boolean(m.is_paid),
            is_early_access: Boolean(m.is_early_access),
            description: m.description,
            url: m.url,
            created_at: m.created_at,
            updated_at: m.updated_at || m.created_at,
            versions: Array.isArray(m.mod_versions) ? m.mod_versions : [],
          })
        }
      }
      if (hashTokens.length > 0) {
        const { data: verRows } = await entry.db
          .from('mod_versions')
          .select('dna_hash, version_label, mods(id, name, mason_id, master_author, status, status_reason, compliance_tier, has_pending_flag, image_url, category_override, compatible_versions, requiredDLC, is_paid, is_early_access, url, description, created_at, updated_at)')
          .in('dna_hash', hashTokens)
        for (const v of verRows || []) {
          const modObj = Array.isArray(v.mods) ? v.mods[0] : v.mods
          if (v.dna_hash && modObj?.id) {
            if (modObj.mason_id && UUID_REGEX.test(String(modObj.mason_id))) {
              masonIdsSet.add(String(modObj.mason_id))
            }
            targetMap.set(String(v.dna_hash).toLowerCase(), {
              identifier: String(modObj.id),
              hash: String(v.dna_hash),
              kind: 'mod',
              title: String(modObj.name || modObj.id),
              subtitle: modObj.master_author ? String(modObj.master_author) : undefined,
              mason_id: modObj.mason_id ? String(modObj.mason_id) : null,
              compliance_tier: modObj.compliance_tier,
              has_pending_flag: Boolean(modObj.has_pending_flag),
              status: modObj.status,
              status_reason: modObj.status_reason || null,
              image_url: Number(modObj.compliance_tier || 0) >= 6 ? null : modObj.image_url || null,
              image_suppressed_contraband: Number(modObj.compliance_tier || 0) >= 6,
              category_override: modObj.category_override || null,
              compatible_versions: modObj.compatible_versions || null,
              requiredDLC: modObj.requiredDLC || null,
              is_paid: Boolean(modObj.is_paid),
              is_early_access: Boolean(modObj.is_early_access),
              description: modObj.description,
              url: modObj.url,
              created_at: modObj.created_at,
              updated_at: modObj.updated_at || modObj.created_at,
            })
          }
        }
      }
      if (blueprintCodes.length > 0 || uuidTokens.length > 0) {
        const { data: bpRows } = await entry.db
          .from('blueprints')
          .select('id, code, name, mason_id, description, created_at, compliance_tier, has_pending_flag')
          .in(blueprintCodes.length > 0 ? 'code' : 'id', blueprintCodes.length > 0 ? blueprintCodes : uuidTokens)
        for (const bp of bpRows || []) {
          if (bp.mason_id && UUID_REGEX.test(String(bp.mason_id))) masonIdsSet.add(String(bp.mason_id))
          const info = {
            identifier: String(bp.code || bp.id),
            kind: 'blueprint',
            title: String(bp.name || bp.code || bp.id),
            mason_id: bp.mason_id ? String(bp.mason_id) : null,
            compliance_tier: bp.compliance_tier,
            has_pending_flag: Boolean(bp.has_pending_flag),
            description: bp.description,
            created_at: bp.created_at,
          }
          if (bp.id) targetMap.set(String(bp.id).toLowerCase(), info)
          if (bp.code) targetMap.set(String(bp.code).toLowerCase(), info)
        }
      }

      if (masonIdsSet.size > 0) {
        const spokeMasonMap = new Map<string, LinkedMasonAccountInfo>()
        const { data: mRows } = await entry.db
          .from('masons')
          .select('id, name, profile_id, is_verified')
          .in('id', Array.from(masonIdsSet))
        const profIds = Array.from(
          new Set(
            (mRows || [])
              .map((m: any) => (m?.profile_id && UUID_REGEX.test(String(m.profile_id)) ? String(m.profile_id) : ''))
              .filter(Boolean)
          )
        )
        const profMap = new Map<string, string>()
        if (profIds.length > 0) {
          const { data: pRows } = await entry.db
            .from('profiles')
            .select('id, username')
            .in('id', profIds)
          for (const pr of pRows || []) {
            if (pr?.id && pr?.username) profMap.set(String(pr.id), String(pr.username))
          }
        }
        for (const mr of mRows || []) {
          const pid = mr?.profile_id && UUID_REGEX.test(String(mr.profile_id)) ? String(mr.profile_id) : null
          spokeMasonMap.set(String(mr.id), {
            profile_id: pid,
            mason_id: String(mr.id),
            mason_name: mr?.name ? String(mr.name) : null,
            username: pid ? profMap.get(pid) || null : null,
            is_verified: Boolean(mr?.is_verified),
          })
        }
        masonsBySpoke.set(sid, spokeMasonMap)
      }
    } catch {
      // Best effort Spoke target enrichment
    }
    resolvedTargetsBySpoke.set(sid, targetMap)
  }

  const enriched = await Promise.all(
    (rows || []).map(async (row: any) => {
      // Zero-Honeypot Queue Load: NEVER mass-decrypt `sealed_legal_contact` on queue listing.
      // Contact unsealing requires an explicit audited `UNSEAL_LEGAL_CONTACT` action per notice.
      const isOverdue =
        row.target_scope === 'spoke' &&
        row.relay_status === 'SPOKE_PENDING_SLA' &&
        row.sla_deadline_at &&
        new Date(row.sla_deadline_at).getTime() < nowMs

      if (isOverdue && row.target_spoke_id) {
        const key = String(row.target_spoke_id)
        overdueSpokeCounts[key] = (overdueSpokeCounts[key] || 0) + 1
      }

      const emailDomain = String(row.metadata?.claimant_email_domain || '').trim().toLowerCase()
      const storedOrg = String(row.metadata?.claimant_company_or_agent || '').trim() || null
      const authorityCheckRecommended = Boolean(
        row.metadata?.authority_check_recommended ||
          (storedOrg && emailDomain && CONSUMER_WEBMAIL_DOMAINS.has(emailDomain))
      )

      const sid = String(row.target_spoke_id || '').trim()
      const spokeMeta = spokeClients.get(sid)?.game
      const spokeTargetMap = resolvedTargetsBySpoke.get(sid)
      const spokeMasonMap = masonsBySpoke.get(sid)
      const resolvedTargets = Array.isArray(row.target_identifiers)
        ? row.target_identifiers
            .map((tok: string) => spokeTargetMap?.get(String(tok || '').trim().toLowerCase()) || null)
            .filter(Boolean)
        : []

      let linkedMasonInfo: LinkedMasonAccountInfo | null =
        row.metadata?.linked_mason && typeof row.metadata.linked_mason === 'object'
          ? { ...row.metadata.linked_mason }
          : null
      if (!linkedMasonInfo || (!linkedMasonInfo.profile_id && !linkedMasonInfo.mason_id)) {
        for (const rt of resolvedTargets) {
          if (rt?.mason_id && spokeMasonMap?.has(String(rt.mason_id))) {
            linkedMasonInfo = spokeMasonMap.get(String(rt.mason_id)) || null
            if (linkedMasonInfo?.profile_id) break
          }
        }
      }
      const isSpokeScopedRow = Boolean(sid && UUID_REGEX.test(sid)) || String(row.target_scope || '').toLowerCase() === 'spoke'
      if (
        isSpokeScopedRow &&
        linkedMasonInfo?.profile_id &&
        row.affected_user_id &&
        String(linkedMasonInfo.profile_id).trim().toLowerCase() === String(row.affected_user_id).trim().toLowerCase()
      ) {
        const derivedPid =
          sid && UUID_REGEX.test(sid)
            ? await derivePairwiseSpokeUserId(sid, String(row.affected_user_id)).catch(() => null)
            : null
        linkedMasonInfo = {
          ...linkedMasonInfo,
          profile_id: derivedPid,
        }
      }
      if (!linkedMasonInfo && row.affected_user_id && UUID_REGEX.test(String(row.affected_user_id))) {
        const derivedAffectedPid = isSpokeScopedRow
          ? sid && UUID_REGEX.test(sid)
            ? await derivePairwiseSpokeUserId(sid, String(row.affected_user_id)).catch(() => null)
            : null
          : isKeeper
            ? String(row.affected_user_id)
            : null
        if (derivedAffectedPid) {
          linkedMasonInfo = {
            profile_id: derivedAffectedPid,
            mason_id: null,
            mason_name: null,
            username: null,
            is_verified: false,
          }
        }
      }

      let safeMetadata = row.metadata
      if (!isKeeper && row.metadata && typeof row.metadata === 'object') {
        const metaCopy: Record<string, any> = { ...row.metadata }
        delete metaCopy.counter_notice_by_user_id
        delete metaCopy.mason_notified_by
        delete metaCopy.launched_live_by
        if (linkedMasonInfo) {
          metaCopy.linked_mason = linkedMasonInfo
        } else if (metaCopy.linked_mason) {
          delete metaCopy.linked_mason
        }
        safeMetadata = metaCopy
      }

      const hasSealedEnvelope = Boolean(
        row.sealed_legal_contact &&
          !String(row.sealed_legal_contact).startsWith('shredded:')
      )
      const safeContactPayload = {
        company_or_agent: storedOrg,
        has_sealed_contact: hasSealedEnvelope,
        requires_offline_private_key: isOfflineAsymEnvelope(row.sealed_legal_contact),
        statutory_signature_verified: Boolean(
          row.metadata?.statutory_signature_verified || row.electronic_signature
        ),
      }

      return {
        ...row,
        metadata: safeMetadata,
        submitter_user_id: isKeeper ? row.submitter_user_id : null,
        affected_user_id: isKeeper ? row.affected_user_id : null,
        ticket_id: isKeeper ? row.ticket_id : null,
        sealed_legal_contact: undefined,
        claimant_name_masked: isKeeper ? row.claimant_name_masked : null,
        reply_email_masked: isKeeper ? row.reply_email_masked : null,
        electronic_signature: null,
        statutory_signature_verified: Boolean(
          row.metadata?.statutory_signature_verified || row.electronic_signature
        ),
        decrypted_contact: safeContactPayload,
        is_sla_overdue: Boolean(isOverdue),
        authority_check_recommended: authorityCheckRecommended,
        claimant_email_domain: isKeeper ? emailDomain || null : null,
        target_spoke_name:
          row.metadata?.target_spoke_name ||
          spokeMeta?.name ||
          spokeMeta?.schema_id ||
          null,
        resolved_targets: resolvedTargets,
        linked_mason: linkedMasonInfo,
      }
    })
  )

  return {
    notices: enriched,
    overdue_spoke_counts: overdueSpokeCounts,
  }
}

export async function handleExecuteDmcaTriageAction(ctx: {
  payload: any;
  game?: any;
  gameDb?: any;
  v_user_id: string;
  v_hub_user_id?: string;
  hubRole: string;
  callerSpokeRole?: string;
  callerRoleScopes?: string[] | null;
  supabaseAdmin: any;
}) {
  const {
    payload,
    game,
    gameDb: explicitGameDb,
    v_user_id,
    v_hub_user_id,
    hubRole,
    callerSpokeRole,
    callerRoleScopes,
    supabaseAdmin,
  } = ctx
  const hubActorId = v_hub_user_id || v_user_id
  const noticeId = String(payload?.notice_id || '').trim()
  const subAction = String(payload?.triage_action || '').trim().toUpperCase()
  const resolutionNotes = String(payload?.resolution_notes || '').trim().slice(0, 1500)

  assertNoOfflinePrivateKeyInPayload(payload)
  if (!UUID_REGEX.test(noticeId)) throw new Error('Invalid notice_id')
  if (
    ![
      'VALIDATE_TAKEDOWN',
      'HOLD_VERIFY_AUTHORITY',
      'REJECT_NOTICE',
      'ACCEPT_COUNTER_NOTICE',
      'RECORD_COURT_ACTION_FILED',
      'UNSEAL_LEGAL_CONTACT',
      'RESTORE_MATERIAL',
      'NOTIFY_LINKED_MASON',
      'ESCALATE_REPORT_ACT_TIER6',
      'ESCALATE_REPORT_ACT_TIER7',
    ].includes(subAction)
  ) {
    throw new Error('Invalid DMCA triage action')
  }
  if (!resolutionNotes || resolutionNotes.length < 3) {
    throw new Error('Triage resolution / audit notes are required for all DMCA compliance actions')
  }

  const isKeeper = hubRole === 'keeper'
  const cleanSpokeRole = String(callerSpokeRole || '').toLowerCase()
  const hasComplianceScope =
    cleanSpokeRole !== 'oversight' ||
    !Array.isArray(callerRoleScopes) ||
    callerRoleScopes.length === 0 ||
    callerRoleScopes.map((s) => String(s || '').toLowerCase()).includes('compliance')
  const isSpokeCompliance =
    Boolean(game?.id) &&
    ['wayfinder', 'oversight', 'admin'].includes(cleanSpokeRole) &&
    hasComplianceScope

  if (!isKeeper && !isSpokeCompliance) {
    throw new Error('Forbidden: Wayfinder, Oversight, or Keeper clearance required to triage DMCA notices')
  }

  const { data: notice, error: fetchErr } = await supabaseAdmin
    .from('dmca_compliance_notices')
    .select('*')
    .eq('id', noticeId)
    .maybeSingle()
  if (fetchErr || !notice) throw new Error('Compliance notice record not found')

  const isSpokeNotice =
    Boolean(notice.target_spoke_id) ||
    String(notice.target_scope || '').toLowerCase() === 'spoke'
  const callerContext = String(payload?.caller_context || '').trim().toLowerCase()

  const isReportActEscalation =
    subAction === 'ESCALATE_REPORT_ACT_TIER7' ||
    subAction === 'ESCALATE_REPORT_ACT_TIER6'

  const isNoticeSlaOverdue =
    Boolean(notice.sla_deadline_at) &&
    new Date(notice.sla_deadline_at).getTime() < Date.now()
  const isKeeperAllowedFallback =
    isKeeper &&
    (isNoticeSlaOverdue ||
      subAction === 'RECORD_COURT_ACTION_FILED' ||
      subAction === 'UNSEAL_LEGAL_CONTACT')

  if (subAction === 'UNSEAL_LEGAL_CONTACT') {
    if (!isKeeper) {
      throw new Error('Forbidden: Only Keepers Core may unseal statutory contact custody envelopes.')
    }
    const sealedContact = String(notice.sealed_legal_contact || '')
    if (isOfflineAsymEnvelope(sealedContact)) {
      // Release the SEALED envelope + AAD context only; the Keeper unseals locally with the offline key.
      await writeSafeAuditLog(supabaseAdmin, {
        action: 'Released Sealed Statutory Legal Contact Envelope for Local Unseal',
        target_table: 'dmca_compliance_notices',
        target_name: `#${noticeId.slice(0, 8)} (${sealedContact.slice(0, 10)})`,
        actor_id: hubActorId,
        game_name: 'Core OS',
        reason: resolutionNotes,
      })
      return {
        ok: true,
        notice_id: noticeId,
        decrypted_contact: null,
        requires_local_unseal: true,
        sealed_envelope: sealedContact,
        aad_context: `dmca:${noticeId}`,
        envelope_version: sealedContact.split(':')[1] || null,
      }
    }
    const decrypted = await openLegalContact(sealedContact, noticeId)
    await writeSafeAuditLog(supabaseAdmin, {
      action: 'Audited Statutory Legal Contact Unseal',
      target_table: 'dmca_compliance_notices',
      target_name: `#${noticeId.slice(0, 8)}`,
      actor_id: hubActorId,
      game_name: 'Core OS',
      reason: resolutionNotes,
    })
    return {
      ok: true,
      notice_id: noticeId,
      decrypted_contact: decrypted,
      requires_local_unseal: false,
    }
  }

  if (isSpokeNotice && !isReportActEscalation) {
    if (callerContext === 'keepers_core' && !isKeeperAllowedFallback) {
      throw new Error(
        'Forbidden: Partner Spoke statutory notices are triaged by that Spoke’s Wayfinder or Oversight staff until the 48-hour statutory SLA expires.'
      )
    }
    if (!isKeeperAllowedFallback && (!isSpokeCompliance || String(notice.target_spoke_id || '') !== String(game?.id || ''))) {
      throw new Error('Forbidden: Cross-Spoke DMCA triage denied')
    }
  } else if (isSpokeNotice && isReportActEscalation) {
    if (!isKeeper && (!isSpokeCompliance || String(notice.target_spoke_id || '') !== String(game?.id || ''))) {
      throw new Error('Forbidden: Wayfinder, Oversight, or Keeper clearance required for REPORT Act escalation')
    }
  } else if (!isKeeper) {
    throw new Error('Forbidden: Keepers Core clearance required to triage Hub DMCA notices')
  }

  if (isReportActEscalation) {
    const reportRes = await executeReportActLockdownAndPreservation({
      supabaseAdmin,
      targetScope: isSpokeNotice ? 'spoke' : 'hub',
      targetSpokeId: notice.target_spoke_id ? String(notice.target_spoke_id) : null,
      rawIdentifiers: notice.target_identifiers || [],
      reportCategory: payload?.report_category || 'csam_2258a',
      intakeChannel: isKeeper ? 'keeper_detection' : 'spoke_oversight_escalation',
      workDescription: `${notice.work_description || ''}\n\nStaff Escalation Note: ${resolutionNotes}`.trim(),
      workUrl: notice.work_url || null,
      escalatedByUserId: hubActorId,
      isStaffVerifiedEscalation: true,
      sourceNoticeId: noticeId,
    })
    const escIso = new Date().toISOString()
    await supabaseAdmin
      .from('dmca_compliance_notices')
      .update({
        relay_status: 'ESCALATED_REPORT_ACT_TIER7',
        resolution_notes: resolutionNotes,
        resolved_at: escIso,
        sla_deadline_at: null,
        counter_window_ends_at: null,
        updated_at: escIso,
      })
      .eq('id', noticeId)
    return {
      ...reportRes,
      notice_id: noticeId,
      relay_status: 'ESCALATED_REPORT_ACT_TIER7',
    }
  }

  const nowIso = new Date().toISOString()
  // 17 U.S.C. § 512(g)(2)(C): 10 to 14 US federal business days
  const windowEndsIso = addUsBusinessDays(new Date(), 12).toISOString()
  const { gameDb, game: resolvedGame } = await resolveSpokeClientForNotice(
    supabaseAdmin,
    notice,
    explicitGameDb,
    game
  )
  const spokeActorId = v_hub_user_id
    ? v_user_id
    : notice.target_spoke_id
      ? await derivePairwiseSpokeUserId(String(notice.target_spoke_id), hubActorId).catch(() => null)
      : null
  const priorLinkedSpokeProfileId =
    notice.metadata?.linked_mason?.profile_id &&
    UUID_REGEX.test(String(notice.metadata.linked_mason.profile_id))
      ? String(notice.metadata.linked_mason.profile_id)
      : null

  let nextRelayStatus = notice.relay_status
  let nextAffectedUserId = notice.affected_user_id || null
  let nextLinkedMason: LinkedMasonAccountInfo | null =
    notice.metadata?.linked_mason && typeof notice.metadata.linked_mason === 'object'
      ? notice.metadata.linked_mason
      : null
  let strikeCountUpdated: number | null = null
  let publishingRevokedNow = false
  let affectedModsCount = 0
  let affectedBlueprintsCount = 0

  if (subAction === 'NOTIFY_LINKED_MASON') {
    if (!gameDb) {
      throw new Error('Partner Spoke connection is required to notify a linked creator account')
    }
    const { matchedMods, matchedBlueprints, matchedCollections } = await findMatchingSpokeTargets(
      gameDb,
      notice.target_identifiers || []
    )
    const linkedInfo = await resolveLinkedMasonAccount(
      gameDb,
      matchedMods,
      matchedBlueprints,
      matchedCollections,
      priorLinkedSpokeProfileId
    )
    if (!linkedInfo.profile_id) {
      throw new Error('No linked creator user account is attached to the flagged content')
    }
    const resolvedHubAffected =
      (notice.target_spoke_id
        ? await resolveHubUserIdFromSpokeProfile({
            supabaseAdmin,
            spokeGameId: String(notice.target_spoke_id),
            spokeProfileId: linkedInfo.profile_id,
            spokeUsername: linkedInfo.username,
          })
        : null) ||
      notice.affected_user_id ||
      null
    nextAffectedUserId = resolvedHubAffected
    nextLinkedMason = linkedInfo

    const targetTitles = [
      ...matchedMods.map((m) => String(m?.name || '').trim()),
      ...matchedBlueprints.map((b) => String(b?.name || b?.code || '').trim()),
      ...matchedCollections.map((c) => String(c?.name || '').trim()),
    ]
      .filter(Boolean)
      .slice(0, 3)
      .join(', ')

    await gameDb.from('notifications').insert({
      user_id: linkedInfo.profile_id,
      actor_id: spokeActorId,
      type: 'dmca_claim_forwarded',
      title: `DMCA Notice Forwarded — #${noticeId.slice(0, 8)}`,
      message: `Spoke Oversight forwarded DMCA Notice #${noticeId.slice(0, 8)}${
        targetTitles ? ` (${targetTitles})` : ''
      } for your review.\n\nStaff Note: ${resolutionNotes}\n\nOpen Mason Workshop to inspect the claim and file a 17 U.S.C. § 512(g)(3) counter-notice if you wish to contest it.`,
    })

    const prevMeta =
      typeof notice.metadata === 'object' && notice.metadata !== null ? notice.metadata : {}
    const prevCount = Number(prevMeta.mason_notification_count || 0)
    await supabaseAdmin
      .from('dmca_compliance_notices')
      .update({
        affected_user_id: resolvedHubAffected,
        updated_at: nowIso,
        metadata: {
          ...prevMeta,
          linked_mason: linkedInfo,
          mason_notified_at: nowIso,
          mason_notified_by: hubActorId,
          mason_notification_count: prevCount + 1,
          last_mason_note: resolutionNotes,
        },
      })
      .eq('id', noticeId)

    await writeDualAuditLog({
      supabaseAdmin,
      gameDb,
      gameName: resolvedGame?.name || 'Partner Spoke',
      hubActorId,
      spokeActorId,
      primaryDomain: isKeeper ? 'hub' : 'spoke',
      action: 'DMCA Notice Forwarded to Linked Mason',
      hubTable: 'dmca_compliance_notices',
      spokeTable: 'dmca_compliance_notices',
      targetName: `#${noticeId.slice(0, 8)} (${linkedInfo.username ? `@${linkedInfo.username}` : linkedInfo.mason_name || linkedInfo.profile_id})`,
      reason: resolutionNotes || 'Forwarded DMCA notice to linked Creator for review',
      changes: {
        mason_notification_count: { from: prevCount, to: prevCount + 1 },
      },
    })

    return {
      ok: true,
      notice_id: noticeId,
      relay_status: notice.relay_status,
      linked_mason: linkedInfo,
      mason_notified_at: nowIso,
    }
  }

  if (subAction === 'VALIDATE_TAKEDOWN') {
    const isTakeItDownAct = String(notice.notice_type || '').toLowerCase() === 'take_it_down_ncii'
    const validatedTier = isTakeItDownAct ? 6 : 5
    const holdReason = isTakeItDownAct
      ? `[TAKE IT DOWN ACT - TIER 6] ${resolutionNotes || 'Validated 48h Federal NCII/Deepfake Permanent Suppression (47 U.S.C. § 223a / Pub. L. 119-12)'}`
      : `[DMCA HOLD - TIER 5] ${resolutionNotes || '17 U.S.C. § 512(c)(3) Validated Takedown Hold (10-14 business day window)'}`
    if (gameDb) {
      const { hashTokens, matchedMods, matchedBlueprints, matchedCollections } =
        await findMatchingSpokeTargets(gameDb, notice.target_identifiers || [], {
          sweepIdenticalHashes: isTakeItDownAct,
        })
      if (matchedMods.length > 0) {
        const modIdList = matchedMods.map((m) => m.id)
        await gameDb
          .from('mods')
          .update({
            compliance_tier: validatedTier,
            status: 'verified',
            status_reason: holdReason,
            has_pending_flag: false,
          })
          .in('id', modIdList)
        affectedModsCount = modIdList.length
      }
      if (matchedBlueprints.length > 0) {
        const bpIds = matchedBlueprints.map((b) => b.id)
        await gameDb
          .from('blueprints')
          .update({
            compliance_tier: validatedTier,
            is_public: false,
            has_pending_flag: false,
          })
          .in('id', bpIds)
        affectedBlueprintsCount = bpIds.length
      }
      if (matchedCollections.length > 0) {
        await gameDb
          .from('collections')
          .update({
            compliance_tier: validatedTier,
            has_pending_flag: false,
          })
          .in(
            'id',
            matchedCollections.map((c) => c.id)
          )
      }
      if (hashTokens.length > 0) {
        affectedBlueprintsCount += await stripHashesFromPublicBlueprints(gameDb, hashTokens)
      }

      await enforceNonModSpokeUgcTakedown({
        spokeDb: gameDb,
        rawIdentifiers: notice.target_identifiers || [],
        hashTokens,
        tier: validatedTier,
        reason: holdReason,
        removeStorageObjects: true,
      })

      const linkedInfo = await resolveLinkedMasonAccount(
        gameDb,
        matchedMods,
        matchedBlueprints,
        matchedCollections,
        priorLinkedSpokeProfileId
      )
      const spokeAffectedId = linkedInfo.profile_id
      const hubAffectedId =
        (spokeAffectedId && notice.target_spoke_id
          ? await resolveHubUserIdFromSpokeProfile({
              supabaseAdmin,
              spokeGameId: String(notice.target_spoke_id),
              spokeProfileId: spokeAffectedId,
              spokeUsername: linkedInfo.username,
            })
          : null) ||
        notice.affected_user_id ||
        null
      nextAffectedUserId = hubAffectedId
      nextLinkedMason = linkedInfo

      if (spokeAffectedId || hubAffectedId) {
        if (isTakeItDownAct) {
          // 47 U.S.C. § 223a NCII / Deepfake Violation: immediate publishing revocation (never conflated with § 512(i) 3-strike copyright counts)
          publishingRevokedNow = true
          if (hubAffectedId) {
            await supabaseAdmin
              .from('profiles')
              .update({
                cloud_publishing_revoked: true,
                cloud_publishing_revoked_reason:
                  'Validated Federal TAKE IT DOWN Act violation (47 U.S.C. § 223a)',
              })
              .eq('id', hubAffectedId)
          }
          if (spokeAffectedId) {
            await gameDb
              .from('profiles')
              .update({
                cloud_publishing_revoked: true,
              })
              .eq('id', spokeAffectedId)
            await gameDb
              .from('masons')
              .update({ is_verified: false })
              .eq('profile_id', spokeAffectedId)
          }
        } else {
          const [{ data: hubProf }, spokeProfRes] = await Promise.all([
            hubAffectedId
              ? supabaseAdmin
                  .from('profiles')
                  .select('dmca_strike_count, dmca_strike_log')
                  .eq('id', hubAffectedId)
                  .maybeSingle()
              : Promise.resolve({ data: null }),
            spokeAffectedId && gameDb
              ? selectSpokeProfilesViaGateway(gameDb, {
                  ids: [spokeAffectedId],
                  select: 'id, dmca_strike_count',
                  limit: 1,
                })
              : Promise.resolve({ data: [] }),
          ])
          const spokeProf = Array.isArray(spokeProfRes?.data) ? spokeProfRes.data[0] || null : null

          const currentStrikes = Number(
            hubProf?.dmca_strike_count ?? spokeProf?.dmca_strike_count ?? 0
          )
          const nextStrikes = currentStrikes + 1
          strikeCountUpdated = nextStrikes
          publishingRevokedNow = nextStrikes >= 3
          if (linkedInfo.is_verified && publishingRevokedNow) {
            ;(linkedInfo as any).was_verified_before_revocation = true
          }

          const strikeEntry = {
            notice_id: noticeId,
            spoke_id: notice.target_spoke_id,
            strike_number: nextStrikes,
            recorded_at: nowIso,
            notes: resolutionNotes || 'Validated § 512(c)(3) takedown hold',
          }
          const prevLog = Array.isArray(hubProf?.dmca_strike_log) ? hubProf.dmca_strike_log : []

          if (hubAffectedId) {
            await supabaseAdmin
              .from('profiles')
              .update({
                dmca_strike_count: nextStrikes,
                cloud_publishing_revoked: publishingRevokedNow,
                cloud_publishing_revoked_reason: publishingRevokedNow
                  ? '3 uncontested DMCA takedown strikes (17 U.S.C. § 512(i))'
                  : null,
                dmca_strike_log: [...prevLog, strikeEntry],
              })
              .eq('id', hubAffectedId)
          }

          if (spokeAffectedId) {
            await gameDb
              .from('profiles')
              .update({
                dmca_strike_count: nextStrikes,
                cloud_publishing_revoked: publishingRevokedNow,
              })
              .eq('id', spokeAffectedId)

            if (publishingRevokedNow) {
              await gameDb
                .from('masons')
                .update({ is_verified: false })
                .eq('profile_id', spokeAffectedId)
            }
          }
        }

        const decryptedClaimant = !isTakeItDownAct
          ? await openLegalContact(String(notice.sealed_legal_contact || ''), noticeId)
          : null
        const claimantIdentityParts = [
          decryptedClaimant?.full_legal_name
            ? `Claimant Legal Name: ${decryptedClaimant.full_legal_name}`
            : null,
          decryptedClaimant?.company_or_agent || notice.metadata?.claimant_company_or_agent
            ? `Organization / Agent: ${
                decryptedClaimant?.company_or_agent || notice.metadata?.claimant_company_or_agent
              }`
            : null,
          decryptedClaimant?.physical_address
            ? `Physical Address: ${decryptedClaimant.physical_address}`
            : null,
          decryptedClaimant?.email ? `Email: ${decryptedClaimant.email}` : null,
        ].filter(Boolean)

        if (spokeAffectedId) {
          try {
            if (isTakeItDownAct) {
              await gameDb.from('notifications').insert({
                user_id: spokeAffectedId,
                actor_id: spokeActorId,
              type: 'take_it_down_validated',
              title: 'TAKE IT DOWN Act Removal & Cloud Publishing Revoked',
              message: `Material referenced under federal TAKE IT DOWN Act Notice #${noticeId.slice(
                0,
                8
              )} has been permanently suppressed (Tier 6), duplicate SHA-256 hashes scrubbed, and cloud publishing privileges revoked.`,
            })
          } else {
            await gameDb.from('notifications').insert({
              user_id: spokeAffectedId,
              actor_id: spokeActorId,
              type: 'dmca_takedown_notice',
              title: publishingRevokedNow
                ? 'DMCA Takedown & Cloud Publishing Revoked (§ 512(i))'
                : `DMCA Takedown Hold Placed (Strike ${strikeCountUpdated || 1}/3)`,
              message: `Material referenced under DMCA Notice #${noticeId.slice(
                0,
                8
              )} has been soft-delisted (Tier 5). You may file a sworn 17 U.S.C. § 512(g)(3) counter-notice (triggering a 10–14 US business day restoration clock).${
                claimantIdentityParts.length > 0
                  ? `\n\nClaimant Contact Disclosure (17 U.S.C. § 512(c)(3)(A)(iv)):\n${claimantIdentityParts.join('\n')}`
                  : ''
              }${
                publishingRevokedNow
                  ? '\n\nCloud publishing privileges have been automatically revoked upon reaching 3 strikes.'
                  : ''
              }`,
            })
          }
          } catch {
            // Notification table best-effort
          }
        }
      }
    } else if (!isSpokeNotice) {
      const hubRes = await enforceHubAssetTakedown({
        supabaseAdmin,
        rawIdentifiers: notice.target_identifiers || [],
        tier: validatedTier,
        removeStorageObjects: true,
      })
      affectedModsCount = hubRes.affectedCount
      if (hubRes.firstAuthorId) {
        nextAffectedUserId = hubRes.firstAuthorId
        if (isTakeItDownAct) {
          publishingRevokedNow = true
          await supabaseAdmin
            .from('profiles')
            .update({
              cloud_publishing_revoked: true,
              cloud_publishing_revoked_reason:
                'Validated Federal TAKE IT DOWN Act violation (47 U.S.C. § 223a)',
            })
            .eq('id', nextAffectedUserId)
        } else {
          const { data: hubProf } = await supabaseAdmin
            .from('profiles')
            .select('dmca_strike_count, dmca_strike_log')
            .eq('id', nextAffectedUserId)
            .maybeSingle()
          const nextStrikes = Number(hubProf?.dmca_strike_count || 0) + 1
          strikeCountUpdated = nextStrikes
          publishingRevokedNow = nextStrikes >= 3
          const prevLog = Array.isArray(hubProf?.dmca_strike_log) ? hubProf.dmca_strike_log : []
          await supabaseAdmin
            .from('profiles')
            .update({
              dmca_strike_count: nextStrikes,
              cloud_publishing_revoked: publishingRevokedNow,
              cloud_publishing_revoked_reason: publishingRevokedNow
                ? '3 uncontested DMCA takedown strikes (17 U.S.C. § 512(i))'
                : null,
              dmca_strike_log: [
                ...prevLog,
                {
                  notice_id: noticeId,
                  spoke_id: null,
                  strike_number: nextStrikes,
                  recorded_at: nowIso,
                  notes: resolutionNotes || 'Validated Hub § 512(c)(3) takedown',
                },
              ],
            })
            .eq('id', nextAffectedUserId)
        }
      }
    }
    nextRelayStatus = isTakeItDownAct ? 'VALIDATED_PERMANENT_SUPPRESSION' : 'VALIDATED_HOLD'
  } else if (subAction === 'HOLD_VERIFY_AUTHORITY') {
    nextRelayStatus = 'AWAITING_AUTHORITY'
  } else if (subAction === 'REJECT_NOTICE') {
    if (gameDb) {
      const { matchedMods, matchedBlueprints, matchedCollections } = await findMatchingSpokeTargets(
        gameDb,
        notice.target_identifiers || []
      )
      if (matchedMods.length > 0) {
        await gameDb
          .from('mods')
          .update({
            compliance_tier: 0,
            has_pending_flag: false,
            status: 'verified',
            status_reason: resolutionNotes || 'DMCA claim rejected — public Nexus listing restored',
          })
          .in(
            'id',
            matchedMods.map((m) => m.id)
          )
        affectedModsCount = matchedMods.length
      }
      if (matchedBlueprints.length > 0) {
        await gameDb
          .from('blueprints')
          .update({
            compliance_tier: 0,
            has_pending_flag: false,
            is_public: true,
          })
          .in(
            'id',
            matchedBlueprints.map((b) => b.id)
          )
        affectedBlueprintsCount = matchedBlueprints.length
      }
      if (matchedCollections.length > 0) {
        await gameDb
          .from('collections')
          .update({
            compliance_tier: 0,
            has_pending_flag: false,
          })
          .in(
            'id',
            matchedCollections.map((c) => c.id)
          )
      }
      const linkedInfo = await resolveLinkedMasonAccount(
        gameDb,
        matchedMods,
        matchedBlueprints,
        matchedCollections,
        priorLinkedSpokeProfileId
      )
      const resolvedHubRejected =
        (linkedInfo.profile_id && notice.target_spoke_id
          ? await resolveHubUserIdFromSpokeProfile({
              supabaseAdmin,
              spokeGameId: String(notice.target_spoke_id),
              spokeProfileId: linkedInfo.profile_id,
              spokeUsername: linkedInfo.username,
            })
          : null) ||
        notice.affected_user_id ||
        null
      nextAffectedUserId = resolvedHubRejected
      nextLinkedMason = linkedInfo
      if (linkedInfo.profile_id) {
        try {
          await gameDb.from('notifications').insert({
            user_id: linkedInfo.profile_id,
            actor_id: spokeActorId,
            type: 'dmca_claim_restored',
            title: `DMCA Claim Rejected — Listing Restored (#${noticeId.slice(0, 8)})`,
            message: `Spoke Oversight rejected DMCA Notice #${noticeId.slice(0, 8)} and cleared the temporary public Nexus hold on your content.\n\nStaff Note: ${resolutionNotes}`,
          })
        } catch {
          // Notification best-effort
        }
      }
      await enforceNonModSpokeUgcTakedown({
        spokeDb: gameDb,
        rawIdentifiers: notice.target_identifiers || [],
        hashTokens: [],
        tier: 0,
        reason: '',
        restoreToClean: true,
      })
    } else if (!isSpokeNotice) {
      await enforceHubAssetTakedown({
        supabaseAdmin,
        rawIdentifiers: notice.target_identifiers || [],
        tier: 0,
        restoreToClean: true,
      })
    }
    nextRelayStatus = 'REJECTED_INVALID'
  } else if (subAction === 'RECORD_COURT_ACTION_FILED') {
    // 17 U.S.C. § 512(g)(2)(C): Claimant filed an action seeking a court order — freeze restoration indefinitely
    nextRelayStatus = 'COURT_ACTION_HOLD'
  } else if (subAction === 'ACCEPT_COUNTER_NOTICE') {
    nextRelayStatus = 'COUNTER_NOTICE_PENDING_10_14D'
  } else if (subAction === 'RESTORE_MATERIAL') {
    if (gameDb) {
      const { matchedMods, matchedBlueprints, matchedCollections } = await findMatchingSpokeTargets(
        gameDb,
        notice.target_identifiers || []
      )
      if (matchedMods.length > 0) {
        await gameDb
          .from('mods')
          .update({
            compliance_tier: 0,
            has_pending_flag: false,
            status: 'verified',
            status_reason: resolutionNotes || 'Restored following § 512(g) resolution',
          })
          .in('id', matchedMods.map((m) => m.id))
        affectedModsCount = matchedMods.length
      }
      if (matchedBlueprints.length > 0) {
        await gameDb
          .from('blueprints')
          .update({
            compliance_tier: 0,
            has_pending_flag: false,
            is_public: true,
          })
          .in('id', matchedBlueprints.map((b) => b.id))
        affectedBlueprintsCount = matchedBlueprints.length
      }
      if (matchedCollections.length > 0) {
        await gameDb
          .from('collections')
          .update({
            compliance_tier: 0,
            has_pending_flag: false,
          })
          .in(
            'id',
            matchedCollections.map((c) => c.id)
          )
      }
      const linkedInfo = await resolveLinkedMasonAccount(
        gameDb,
        matchedMods,
        matchedBlueprints,
        matchedCollections,
        priorLinkedSpokeProfileId
      )
      const spokeAffectedUid = linkedInfo.profile_id
      const hubAffectedUid =
        (spokeAffectedUid && notice.target_spoke_id
          ? await resolveHubUserIdFromSpokeProfile({
              supabaseAdmin,
              spokeGameId: String(notice.target_spoke_id),
              spokeProfileId: spokeAffectedUid,
              spokeUsername: linkedInfo.username,
            })
          : null) ||
        notice.affected_user_id ||
        null
      nextAffectedUserId = hubAffectedUid
      nextLinkedMason = linkedInfo
      if (spokeAffectedUid || hubAffectedUid) {
        const [{ data: hubProf }, spokeProfRes] = await Promise.all([
          hubAffectedUid
            ? supabaseAdmin
                .from('profiles')
                .select('dmca_strike_count')
                .eq('id', hubAffectedUid)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          spokeAffectedUid && gameDb
            ? selectSpokeProfilesViaGateway(gameDb, {
                ids: [spokeAffectedUid],
                select: 'id, dmca_strike_count',
                limit: 1,
              })
            : Promise.resolve({ data: [] }),
        ])
        const spokeProf = Array.isArray(spokeProfRes?.data) ? spokeProfRes.data[0] || null : null
        const currentStrikes = Number(
          hubProf?.dmca_strike_count ?? spokeProf?.dmca_strike_count ?? 0
        )
        const nextStrikes = Math.max(0, currentStrikes - 1)
        const stillRevoked = nextStrikes >= 3
        strikeCountUpdated = nextStrikes

        if (hubAffectedUid) {
          await supabaseAdmin
            .from('profiles')
            .update({
              dmca_strike_count: nextStrikes,
              cloud_publishing_revoked: stillRevoked,
              cloud_publishing_revoked_reason: stillRevoked
                ? '3 uncontested DMCA takedown strikes (17 U.S.C. § 512(i))'
                : null,
            })
            .eq('id', hubAffectedUid)
        }

        if (spokeAffectedUid) {
          await gameDb
            .from('profiles')
            .update({
              dmca_strike_count: nextStrikes,
              cloud_publishing_revoked: stillRevoked,
            })
            .eq('id', spokeAffectedUid)

          if (!stillRevoked && notice.metadata?.linked_mason?.was_verified_before_revocation) {
            await gameDb
              .from('masons')
              .update({ is_verified: true })
              .eq('profile_id', spokeAffectedUid)
          }

          try {
            await gameDb.from('notifications').insert({
              user_id: spokeAffectedUid,
              actor_id: spokeActorId,
              type: 'dmca_claim_restored',
              title: `Material Restored to Public Nexus (#${noticeId.slice(0, 8)})`,
              message: `Your content referenced under DMCA Notice #${noticeId.slice(0, 8)} has been restored to public visibility (Tier 0).\n\nStaff Note: ${resolutionNotes}`,
            })
          } catch {
            // Notification best-effort
          }
        }
      }
      await enforceNonModSpokeUgcTakedown({
        spokeDb: gameDb,
        rawIdentifiers: notice.target_identifiers || [],
        hashTokens: [],
        tier: 0,
        reason: '',
        restoreToClean: true,
      })
    } else if (!isSpokeNotice) {
      await enforceHubAssetTakedown({
        supabaseAdmin,
        rawIdentifiers: notice.target_identifiers || [],
        tier: 0,
        restoreToClean: true,
      })
    }
    nextRelayStatus = 'RESTORED'
  }

  const prevNoticeMeta =
    typeof notice.metadata === 'object' && notice.metadata !== null ? notice.metadata : {}
  const noticeUpdate: Record<string, any> = {
    relay_status: nextRelayStatus,
    affected_user_id: nextAffectedUserId,
    resolution_notes:
      subAction === 'HOLD_VERIFY_AUTHORITY'
        ? resolutionNotes ||
          'Paused pending 17 U.S.C. § 512(c)(3)(A)(i)/(vi) claimant authority verification.'
        : resolutionNotes || null,
    resolved_at:
      subAction === 'HOLD_VERIFY_AUTHORITY' || subAction === 'RECORD_COURT_ACTION_FILED'
        ? null
        : nowIso,
    updated_at: nowIso,
    metadata: {
      ...prevNoticeMeta,
      ...(nextLinkedMason ? { linked_mason: nextLinkedMason } : {}),
      ...(subAction === 'VALIDATE_TAKEDOWN'
        ? { forwarded_to_creator_at: nowIso, mason_notified_at: nowIso }
        : {}),
      ...(subAction === 'HOLD_VERIFY_AUTHORITY' ? { authority_hold_at: nowIso } : {}),
      ...(subAction === 'RECORD_COURT_ACTION_FILED'
        ? { court_action_filed: true, court_action_recorded_at: nowIso }
        : {}),
    },
  }
  if (subAction === 'ACCEPT_COUNTER_NOTICE') {
    noticeUpdate.counter_window_ends_at = windowEndsIso
    noticeUpdate.sla_deadline_at = null
  } else if (
    subAction === 'VALIDATE_TAKEDOWN' ||
    subAction === 'RECORD_COURT_ACTION_FILED' ||
    subAction === 'RESTORE_MATERIAL' ||
    subAction === 'REJECT_NOTICE'
  ) {
    noticeUpdate.sla_deadline_at = null
    if (subAction !== 'VALIDATE_TAKEDOWN' || !notice.counter_window_ends_at) {
      noticeUpdate.counter_window_ends_at = null
    }
  }

  const { error: updNoticeErr } = await supabaseAdmin
    .from('dmca_compliance_notices')
    .update(noticeUpdate)
    .eq('id', noticeId)
  if (updNoticeErr) throw updNoticeErr

  const closedTicketStatus =
    subAction === 'HOLD_VERIFY_AUTHORITY'
      ? 'IN_PROGRESS'
      : subAction === 'REJECT_NOTICE'
        ? 'REJECTED'
        : 'RESOLVED'
  if (notice.ticket_id) {
    await supabaseAdmin
      .from('keeper_tickets')
      .update({ status: closedTicketStatus, updated_at: nowIso })
      .eq('id', notice.ticket_id)
  }
  if (gameDb && notice.spoke_ticket_id) {
    await gameDb
      .from('sanctuary_tickets')
      .update({ status: closedTicketStatus, updated_at: nowIso })
      .eq('id', notice.spoke_ticket_id)
  }

  await writeDualAuditLog({
    supabaseAdmin,
    gameDb,
    gameName: resolvedGame?.name || (notice.target_scope === 'hub' ? 'Core OS' : 'Keepers Core'),
    hubActorId,
    spokeActorId,
    primaryDomain: isKeeper ? 'hub' : 'spoke',
    action: `DMCA & Legal Resolution: ${subAction}`,
    hubTable: 'dmca_compliance_notices',
    spokeTable: 'dmca_compliance_notices',
    targetName: `#${noticeId.slice(0, 8)} (${nextRelayStatus})`,
    reason: resolutionNotes || `Executed ${subAction}`,
    changes: {
      relay_status: { from: notice.relay_status, to: nextRelayStatus },
      ...(affectedModsCount > 0 ? { affected_mods: { to: affectedModsCount } } : {}),
      ...(affectedBlueprintsCount > 0
        ? { affected_blueprints: { to: affectedBlueprintsCount } }
        : {}),
      ...(strikeCountUpdated !== null ? { dmca_strikes: { to: strikeCountUpdated } } : {}),
      ...(publishingRevokedNow ? { cloud_publishing_revoked: { from: false, to: true } } : {}),
    },
  })

  return {
    ok: true,
    notice_id: noticeId,
    relay_status: nextRelayStatus,
    affected_mods_count: affectedModsCount,
    affected_blueprints_count: affectedBlueprintsCount,
    strike_count: strikeCountUpdated,
    cloud_publishing_revoked: publishingRevokedNow,
  }
}

export async function handleSearchSpokeDmcaTargets(ctx: {
  payload: any;
  user: any;
  supabaseAdmin: any;
  corsHeaders: Record<string, string>;
}): Promise<Response> {
  const { payload, supabaseAdmin, corsHeaders } = ctx
  const targetSpokeId = String(payload?.target_spoke_id || '').trim()
  if (!UUID_REGEX.test(targetSpokeId)) {
    throw new Error('Valid target Partner Spoke ID is required')
  }

  const resolved = await resolveGameWithServiceKey(supabaseAdmin, targetSpokeId)
  if (
    resolved.error ||
    !resolved.game ||
    !resolved.serviceKey ||
    resolved.game.is_active === false ||
    resolved.game.is_keepers_only === true
  ) {
    throw new Error('Target Partner Spoke unavailable')
  }

  const spokeDb = createSpokeClient(
    resolved.game.supabase_url,
    resolved.game.supabase_anon_key || '',
    resolved.serviceKey
  )

  const rawQuery = String(payload?.query || '').trim().slice(0, 240)
  const urlQueryHints = parseDirectUrlIdentifierHints([rawQuery])
  const effectiveQuery =
    urlQueryHints.uuids[0] ||
    urlQueryHints.hashes[0] ||
    urlQueryHints.slugs[0] ||
    rawQuery
  const safeLike = effectiveQuery.replace(/[%_(),.'"\\]/g, ' ').trim()
  const eligibleStatuses = ['stable', 'verified', 'unstable', 'broken', 'corrupted']
  const unknownAuthorValues = new Set([
    '',
    'unknown',
    'unknown creator',
    'unidentified',
    'local',
    'local node',
  ])

  const items: Array<{
    identifier: string;
    kind: 'mod' | 'blueprint' | 'collection';
    title: string;
    subtitle: string;
    is_held: boolean;
  }> = []
  const seenKeys = new Set<string>()
  const pushItem = (item: {
    identifier: string;
    kind: 'mod' | 'blueprint' | 'collection';
    title: string;
    subtitle: string;
    is_held: boolean;
  }) => {
    const key = `${item.kind}:${item.identifier.toLowerCase()}`
    if (!item.identifier || seenKeys.has(key)) return
    seenKeys.add(key)
    items.push(item)
  }

  let hashMatchedModIds: string[] = []
  if (SHA256_REGEX.test(effectiveQuery)) {
    const { data: hashVers } = await spokeDb
      .from('mod_versions')
      .select('mod_id')
      .eq('dna_hash', effectiveQuery.toLowerCase())
      .limit(8)
    hashMatchedModIds = (hashVers || []).map((v: any) => v.mod_id).filter(Boolean)
  }

  let modsQuery = spokeDb
    .from('mods')
    .select(
      'id, name, master_author, mason_id, slug, compliance_tier, has_pending_flag, is_nsfw, status, mod_versions(dna_hash)'
    )
    .in('compliance_tier', [0, 1, 2, 3, 4])
    .in('status', [...eligibleStatuses, 'pending', 'under_review'])
    .order('created_at', { ascending: false })
    .limit(30)

  if (UUID_REGEX.test(effectiveQuery)) {
    modsQuery = modsQuery.eq('id', effectiveQuery)
  } else if (hashMatchedModIds.length > 0) {
    modsQuery = modsQuery.in('id', hashMatchedModIds)
  } else if (urlQueryHints.urls.length > 0 && !safeLike) {
    modsQuery = modsQuery.in('url', urlQueryHints.urls)
  } else if (safeLike) {
    modsQuery = modsQuery.or(
      `name.ilike.%${safeLike}%,master_author.ilike.%${safeLike}%,slug.ilike.%${safeLike}%`
    )
  }

  let bpQuery = spokeDb
    .from('blueprints')
    .select('id, code, name, compliance_tier, is_public, is_market_listed, has_pending_flag')
    .eq('is_public', true)
    .eq('is_market_listed', true)
    .eq('compliance_tier', 0)
    .eq('has_pending_flag', false)
    .order('created_at', { ascending: false })
    .limit(8)
  if (safeLike) {
    bpQuery = bpQuery.or(`name.ilike.%${safeLike}%,code.ilike.%${safeLike}%`)
  }

  let colQuery = spokeDb
    .from('collections')
    .select('id, name, compliance_tier, has_pending_flag')
    .eq('compliance_tier', 0)
    .eq('has_pending_flag', false)
    .order('created_at', { ascending: false })
    .limit(6)
  if (UUID_REGEX.test(rawQuery)) {
    colQuery = colQuery.eq('id', rawQuery)
  } else if (safeLike) {
    colQuery = colQuery.ilike('name', `%${safeLike}%`)
  }

  const [{ data: modsRows }, { data: bpRows }, { data: colRows }] = await Promise.all([
    modsQuery,
    bpQuery,
    colQuery,
  ])

  const eligibleMods = (modsRows || []).filter((m: any) => {
    if (!m || Number(m.compliance_tier) >= 5) {
      return false
    }
    const rawName = String(m.name || '').trim()
    if (!rawName || UUID_REGEX.test(rawName)) return false
    const lowerName = rawName.toLowerCase()
    if (lowerName.includes('manual flag') || lowerName.includes('unindexed flagged')) {
      return false
    }
    if (!m.mason_id && unknownAuthorValues.has(String(m.master_author || '').trim().toLowerCase())) {
      return false
    }
    if (Array.isArray(m.mod_versions)) {
      const hasValidHash = m.mod_versions.some((v: any) => Boolean(String(v?.dna_hash || '').trim()))
      if (!hasValidHash) return false
    }
    return eligibleStatuses.includes(String(m.status || '').toLowerCase().trim())
  })

  const candidateModIds = eligibleMods.map((m: any) => String(m.id)).filter(Boolean)
  const hiddenTwinChildIds = new Set<string>()
  if (candidateModIds.length > 0) {
    const { data: childRels } = await spokeDb
      .from('mod_relationships')
      .select('parent_id, child_id, relationship_type')
      .in('child_id', candidateModIds)
      .in('relationship_type', ['twin', 'set_item', 'flavor'])
    for (const rel of childRels || []) {
      if (rel?.child_id && rel?.parent_id && rel.child_id !== rel.parent_id) {
        hiddenTwinChildIds.add(String(rel.child_id))
      }
    }
  }

  const seenModNameAuthor = new Set<string>()
  let addedModsCount = 0
  for (const m of eligibleMods) {
    if (addedModsCount >= 12) break
    const modId = String(m.id)
    if (hiddenTwinChildIds.has(modId)) continue
    const title = String(m.name || m.slug || modId).trim()
    const author = String(m.master_author || m.slug || '').trim()
    const dedupKey = `${title.toLowerCase()}::${author.toLowerCase()}`
    if (seenModNameAuthor.has(dedupKey)) continue
    seenModNameAuthor.add(dedupKey)
    pushItem({
      identifier: modId,
      kind: 'mod',
      title,
      subtitle: author,
      is_held: false,
    })
    addedModsCount++
  }

  for (const bp of bpRows || []) {
    pushItem({
      identifier: String(bp.code || bp.id),
      kind: 'blueprint',
      title: String(bp.name || bp.code),
      subtitle: String(bp.code || ''),
      is_held: false,
    })
  }
  for (const c of colRows || []) {
    pushItem({
      identifier: String(c.id),
      kind: 'collection',
      title: String(c.name || c.id),
      subtitle: 'Collection',
      is_held: false,
    })
  }

  return new Response(
    JSON.stringify({ ok: true, items }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
  )
}

export async function handleListMasonDmcaNotices(ctx: {
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  supabaseAdmin: any
}) {
  const { game, gameDb, v_user_id, v_hub_user_id, supabaseAdmin } = ctx
  const hubUserId = v_hub_user_id || v_user_id
  if (!v_user_id || !UUID_REGEX.test(v_user_id)) {
    throw new Error('Authentication required to inspect creator DMCA notices')
  }
  if (!game?.id || !gameDb) {
    return { notices: [] }
  }

  // Resolve all Mason entities and owned target tokens (mods, mod_versions hashes, blueprints, collections) for caller
  const { data: masonRows } = await gameDb
    .from('masons')
    .select('id, name, is_verified')
    .eq('profile_id', v_user_id)

  const ownedMasonIds = Array.from(
    new Set((masonRows || []).map((m: any) => String(m?.id || '').trim()).filter(Boolean))
  )
  const ownerPool = Array.from(new Set([v_user_id, ...ownedMasonIds]))

  const ownedTokenMap = new Map<string, any>()

  if (ownedMasonIds.length > 0) {
    const [{ data: ownedMods }, { data: ownedCols }] = await Promise.all([
      gameDb
        .from('mods')
        .select('id, name, status, status_reason, compliance_tier, has_pending_flag, mod_versions(dna_hash, version_label)')
        .in('mason_id', ownedMasonIds),
      gameDb
        .from('collections')
        .select('id, name, compliance_tier, has_pending_flag')
        .in('mason_id', ownedMasonIds),
    ])

    for (const m of ownedMods || []) {
      const entry = {
        identifier: String(m.id),
        kind: 'mod',
        title: String(m.name || m.id),
        compliance_tier: Number(m.compliance_tier || 0),
        has_pending_flag: Boolean(m.has_pending_flag),
        status: m.status,
        status_reason: m.status_reason || null,
      }
      ownedTokenMap.set(String(m.id).toLowerCase(), entry)
      if (Array.isArray(m.mod_versions)) {
        for (const v of m.mod_versions) {
          const h = String(v?.dna_hash || '').trim().toLowerCase()
          if (h) {
            ownedTokenMap.set(h, {
              ...entry,
              hash: h,
              version_label: v?.version_label || null,
            })
          }
        }
      }
    }

    for (const c of ownedCols || []) {
      ownedTokenMap.set(String(c.id).toLowerCase(), {
        identifier: String(c.id),
        kind: 'collection',
        title: String(c.name || c.id),
        compliance_tier: Number(c.compliance_tier || 0),
        has_pending_flag: Boolean(c.has_pending_flag),
      })
    }
  }

  if (ownerPool.length > 0) {
    const { data: ownedBps } = await gameDb
      .from('blueprints')
      .select('id, code, name, is_public, compliance_tier, has_pending_flag')
      .in('mason_id', ownerPool)
    for (const bp of ownedBps || []) {
      const entry = {
        identifier: String(bp.code || bp.id),
        kind: 'blueprint',
        title: String(bp.name || bp.code || bp.id),
        compliance_tier: Number(bp.compliance_tier || 0),
        has_pending_flag: Boolean(bp.has_pending_flag),
        is_public: Boolean(bp.is_public),
      }
      if (bp.id) ownedTokenMap.set(String(bp.id).toLowerCase(), entry)
      if (bp.code) ownedTokenMap.set(String(bp.code).toLowerCase(), entry)
    }
  }

  const { data: rows, error } = await supabaseAdmin
    .from('dmca_compliance_notices')
    .select('*')
    .eq('target_scope', 'spoke')
    .eq('target_spoke_id', game.id)
    .in('notice_type', ['dmca_takedown', 'take_it_down_ncii'])
    .not('relay_status', 'in', '("ESCALATED_REPORT_ACT_TIER6","ESCALATED_REPORT_ACT_TIER7")')
    .order('created_at', { ascending: false })
    .limit(60)
  if (error) throw error

  const matchedNotices: any[] = []
  for (const row of rows || []) {
    const tokens = Array.isArray(row.target_identifiers)
      ? row.target_identifiers.map((t: any) => String(t || '').trim()).filter(Boolean)
      : []
    const matchedTargets = tokens
      .map((tok: string) => ownedTokenMap.get(tok.toLowerCase()) || null)
      .filter(Boolean)

    const isAffectedCaller =
      String(row.affected_user_id || '') === hubUserId ||
      String(row.affected_user_id || '') === v_user_id ||
      String(row.metadata?.linked_mason?.profile_id || '') === v_user_id ||
      String(row.metadata?.linked_mason?.profile_id || '') === hubUserId ||
      matchedTargets.length > 0

    if (!isAffectedCaller) continue

    // Backfill affected_user_id on older notices once linked ownership is confirmed
    if (!row.affected_user_id && v_hub_user_id) {
      try {
        await supabaseAdmin
          .from('dmca_compliance_notices')
          .update({ affected_user_id: v_hub_user_id })
          .eq('id', row.id)
      } catch {
        // Best-effort backfill
      }
    }

    const isTakeItDown = String(row.notice_type || '').toLowerCase() === 'take_it_down_ncii'
    // 47 U.S.C. § 223a Victim Privacy Shield: NEVER expose victim org, description, or URLs to the uploader!
    const companyOrAgent = isTakeItDown
      ? null
      : String(row.metadata?.claimant_company_or_agent || '').trim() || null

    matchedNotices.push({
      id: row.id,
      notice_type: row.notice_type,
      target_scope: row.target_scope,
      target_spoke_id: row.target_spoke_id,
      target_spoke_name:
        row.metadata?.target_spoke_name || game.name || game.schema_id || 'Partner Spoke',
      target_identifiers: tokens,
      resolved_targets: matchedTargets,
      work_description: isTakeItDown
        ? 'Sealed under Federal TAKE IT DOWN Act victim privacy shield (47 U.S.C. § 223a).'
        : row.work_description || null,
      work_url: isTakeItDown ? null : row.work_url || null,
      relay_status: row.relay_status,
      sla_deadline_at: row.sla_deadline_at || null,
      counter_window_ends_at: isTakeItDown ? null : row.counter_window_ends_at || null,
      resolution_notes: isTakeItDown ? null : row.resolution_notes || null,
      created_at: row.created_at,
      updated_at: row.updated_at || row.created_at,
      claimant_organization: companyOrAgent,
      auto_flagged: Boolean(row.metadata?.auto_flagged),
      counter_notice_id: row.metadata?.counter_notice_id || null,
      counter_notice_filed_at: row.metadata?.counter_notice_filed_at || null,
      counter_notice_statement: row.metadata?.counter_notice_statement || null,
      last_mason_note: row.metadata?.last_mason_note || null,
      mason_notified_at: row.metadata?.mason_notified_at || null,
    })
  }

  return {
    notices: matchedNotices,
  }
}

export async function handleInspectSpokeDmcaTarget(ctx: {
  payload: any
  user: any
  supabaseAdmin: any
  corsHeaders: Record<string, string>
}): Promise<Response> {
  const { payload, user, supabaseAdmin, corsHeaders } = ctx
  const targetSpokeId = String(payload?.target_spoke_id || '').trim()
  const rawIdentifier = String(payload?.identifier || '').trim()
  if (!UUID_REGEX.test(targetSpokeId) || !rawIdentifier) {
    throw new Error('Valid target_spoke_id and identifier are required')
  }

  const resolved = await resolveGameWithServiceKey(supabaseAdmin, targetSpokeId)
  if (resolved.error || !resolved.game || !resolved.serviceKey) {
    throw new Error('Target Partner Spoke unavailable')
  }

  const spokeDb = createSpokeClient(
    resolved.game.supabase_url,
    resolved.game.supabase_anon_key || '',
    resolved.serviceKey
  )

  let canInspectRestricted = false
  let callerUserId: string | null = user?.id && UUID_REGEX.test(String(user.id)) ? String(user.id) : null
  const callerSpokeUserId: string | null = callerUserId
    ? await derivePairwiseSpokeUserId(targetSpokeId, callerUserId).catch(() => null)
    : null
  let isKeeper = false
  if (callerUserId) {
    const [{ data: hubProf }, spokeProfsRes] = await Promise.all([
      supabaseAdmin.from('profiles').select('role, is_banned').eq('id', callerUserId).maybeSingle(),
      callerSpokeUserId
        ? selectSpokeProfilesViaGateway(spokeDb, {
            ids: [callerSpokeUserId],
            select: 'id, role, is_banned',
            limit: 1,
          })
        : Promise.resolve({ data: [] }),
    ])
    const spokeProfs = spokeProfsRes?.data
    const spokeProf = Array.isArray(spokeProfs) && spokeProfs.length > 0 ? spokeProfs[0] : null
    const hubRole = String(hubProf?.role || '').toLowerCase()
    const spokeRole = String(spokeProf?.role || '').toLowerCase()
    isKeeper = !hubProf?.is_banned && hubRole === 'keeper'
    if (
      isKeeper ||
      (!spokeProf?.is_banned && ['wayfinder', 'oversight', 'admin'].includes(spokeRole))
    ) {
      canInspectRestricted = true
    }
  }

  const modSelect =
    'id, name, slug, created_at, updated_at, category_override, sub_type, file_extension, master_author, mason_id, masons(id, name, is_verified, profile_id), compliance_tier, has_pending_flag, image_url, description, url, compatible_versions, requiredDLC, status, status_reason, is_paid, is_early_access, highlander_group_id, mod_versions(dna_hash, version_label, game_version, download_url, created_at)'
  const modSelectFallback =
    'id, name, slug, created_at, updated_at, category_override, master_author, mason_id, masons(id, name, is_verified, profile_id), compliance_tier, has_pending_flag, image_url, description, url, compatible_versions, requiredDLC, status, status_reason, is_paid, is_early_access, mod_versions(dna_hash, version_label, created_at)'

  const urlInspectHints = parseDirectUrlIdentifierHints([rawIdentifier])
  let targetModId = UUID_REGEX.test(rawIdentifier)
    ? rawIdentifier
    : urlInspectHints.uuids[0] || ''
  const candidateInspectHash = SHA256_REGEX.test(rawIdentifier)
    ? rawIdentifier.toLowerCase()
    : urlInspectHints.hashes[0] || ''
  if (!targetModId && candidateInspectHash) {
    const { data: vRow } = await spokeDb
      .from('mod_versions')
      .select('mod_id')
      .eq('dna_hash', candidateInspectHash)
      .limit(1)
      .maybeSingle()
    if (vRow?.mod_id) targetModId = String(vRow.mod_id)
  }
  if (!targetModId && urlInspectHints.slugs.length > 0) {
    const { data: sRow } = await spokeDb
      .from('mods')
      .select('id')
      .in('slug', urlInspectHints.slugs)
      .limit(1)
      .maybeSingle()
    if (sRow?.id) targetModId = String(sRow.id)
  }

  if (!targetModId) {
    return new Response(JSON.stringify({ ok: true, mod: null }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  }

  let modRes = await spokeDb.from('mods').select(modSelect).eq('id', targetModId).maybeSingle()
  if (modRes.error) {
    modRes = await spokeDb.from('mods').select(modSelectFallback).eq('id', targetModId).maybeSingle()
  }
  const modRow: any = modRes.data
  if (!modRow) {
    return new Response(JSON.stringify({ ok: true, mod: null }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  }

  const tier = Number(modRow.compliance_tier || 0)
  const masonObj = Array.isArray(modRow.masons) ? modRow.masons[0] : modRow.masons
  const isLinkedOwner =
    Boolean(callerUserId) &&
    (String(masonObj?.profile_id || '') === callerSpokeUserId ||
      String(masonObj?.profile_id || '') === callerUserId ||
      String(modRow.mason_id || '') === callerSpokeUserId ||
      String(modRow.mason_id || '') === callerUserId)

  // 18 U.S.C. § 2258A Strict Zero Tip-Off: return generic null (indistinguishable from non-existent) instead of an explicit Federal Hold error
  if (tier === 7 && !isKeeper) {
    return new Response(JSON.stringify({ ok: true, mod: null }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  }
  if (tier >= 1 && tier <= 6 && !canInspectRestricted && !isLinkedOwner) {
    throw new Error('Forbidden: Restricted compliance clearance required to inspect held record')
  }

  const [{ data: relParents }, { data: relChildren }, { data: depRows }] = await Promise.all([
    spokeDb
      .from('mod_relationships')
      .select('parent_id, child_id, relationship_type')
      .in('relationship_type', ['addon', 'flavor', 'set_item', 'beta', 'twin'])
      .eq('child_id', targetModId)
      .limit(40),
    spokeDb
      .from('mod_relationships')
      .select('parent_id, child_id, relationship_type')
      .in('relationship_type', ['addon', 'flavor', 'set_item', 'beta', 'twin'])
      .eq('parent_id', targetModId)
      .limit(120),
    spokeDb
      .from('mod_dependencies')
      .select('parent_id, child_id')
      .eq('child_id', targetModId)
      .limit(40),
  ])

  const relatedIds = Array.from(
    new Set([
      ...(relParents || []).map((r: any) => String(r.parent_id)),
      ...(relChildren || []).map((r: any) => String(r.child_id)),
      ...(depRows || []).map((d: any) => String(d.parent_id)),
    ])
  ).filter((id) => UUID_REGEX.test(id) && id !== targetModId)

  const relatedMap = new Map<string, any>()
  if (relatedIds.length > 0) {
    const { data: relMods } = await spokeDb
      .from('mods')
      .select(modSelectFallback)
      .in('id', relatedIds.slice(0, 120))
    for (const rm of relMods || []) {
      const rmTier = Number(rm?.compliance_tier || 0)
      if (rmTier === 7 && !isKeeper) continue
      if (rmTier >= 1 && rmTier <= 6 && !canInspectRestricted && !isLinkedOwner) continue
      relatedMap.set(String(rm.id), rm)
    }
  }

  const twinIds: string[] = Array.from(
    new Set<string>([
      ...(relParents || [])
        .filter((r: any) => r.relationship_type === 'twin')
        .map((r: any) => String(r.parent_id)),
      ...(relChildren || [])
        .filter((r: any) => r.relationship_type === 'twin')
        .map((r: any) => String(r.child_id)),
    ])
  ).filter((id: string) => relatedMap.has(id))

  const reqIds: string[] = Array.from(
    new Set<string>([
      ...(depRows || []).map((d: any) => String(d.parent_id)),
      ...(relParents || [])
        .filter((r: any) => r.relationship_type === 'addon')
        .map((r: any) => String(r.parent_id)),
    ])
  ).filter((id: string) => relatedMap.has(id))

  const childIds: string[] = Array.from(
    new Set<string>(
      (relChildren || [])
        .filter((r: any) => ['flavor', 'set_item', 'addon', 'beta'].includes(r.relationship_type))
        .map((r: any) => String(r.child_id))
    )
  ).filter((id: string) => relatedMap.has(id))

  const sanitizeModOut = (m: any) => {
    const mMason = Array.isArray(m.masons) ? m.masons[0] : m.masons
    const mTier = Number(m?.compliance_tier || 0)
    return {
      ...m,
      image_url: mTier >= 6 ? null : m.image_url || null,
      image_suppressed_contraband: mTier >= 6,
      masons: mMason ? { id: mMason.id, name: mMason.name, is_verified: mMason.is_verified } : null,
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      mod: sanitizeModOut(modRow),
      twins: twinIds.map((id: string) => sanitizeModOut(relatedMap.get(id))),
      requirements: reqIds.map((id: string) => sanitizeModOut(relatedMap.get(id))),
      collection_children: childIds.map((id: string) => sanitizeModOut(relatedMap.get(id))),
    }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
  )
}
