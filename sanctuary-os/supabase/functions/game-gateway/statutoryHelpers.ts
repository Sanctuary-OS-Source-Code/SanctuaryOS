/// <reference path="../deno.d.ts" />
import {
  UUID_REGEX,
  b64UrlToBytes,
  bytesToB64Url,
  createSpokeClient,
} from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { derivePairwiseSpokeUserId } from './pairwiseSpokeIdentity.ts'

const SHA256_REGEX = /^[0-9a-f]{64}$/i
const URL_REGEX = /^https?:\/\/[^\s/$.?#].[^\s]*$/i
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/**
 * Computes US Federal Holidays (`5 U.S.C. § 6103`, including Friday/Monday observed rules)
 * for accurate `17 U.S.C. § 512(g)(2)(C)` 10–14 business day restoration windows.
 */
function getUsFederalHolidayDateKeys(year: number): Set<string> {
  const keys = new Set<string>()
  const fmt = (y: number, m0: number, d: number) =>
    `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`

  const addFixed = (month0: number, day: number) => {
    const dt = new Date(Date.UTC(year, month0, day))
    const dow = dt.getUTCDay()
    if (dow === 6) {
      const prev = new Date(Date.UTC(year, month0, day - 1))
      keys.add(fmt(prev.getUTCFullYear(), prev.getUTCMonth(), prev.getUTCDate()))
    } else if (dow === 0) {
      const next = new Date(Date.UTC(year, month0, day + 1))
      keys.add(fmt(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate()))
    } else {
      keys.add(fmt(year, month0, day))
    }
  }

  const nthWeekday = (month0: number, weekday: number, nth: number): number => {
    const firstDow = new Date(Date.UTC(year, month0, 1)).getUTCDay()
    const offset = (weekday - firstDow + 7) % 7
    return 1 + offset + (nth - 1) * 7
  }

  const lastMonday = (month0: number): number => {
    const lastDay = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate()
    const lastDow = new Date(Date.UTC(year, month0, lastDay)).getUTCDay()
    const back = (lastDow - 1 + 7) % 7
    return lastDay - back
  }

  addFixed(0, 1) // New Year's Day
  addFixed(5, 19) // Juneteenth
  addFixed(6, 4) // Independence Day
  addFixed(10, 11) // Veterans Day
  addFixed(11, 25) // Christmas Day
  // Next year's Jan 1 observed on Dec 31 when Jan 1 falls on Saturday
  if (new Date(Date.UTC(year + 1, 0, 1)).getUTCDay() === 6) {
    keys.add(fmt(year, 11, 31))
  }

  keys.add(fmt(year, 0, nthWeekday(0, 1, 3))) // MLK Jr. Day (3rd Mon Jan)
  keys.add(fmt(year, 1, nthWeekday(1, 1, 3))) // Washington's Birthday (3rd Mon Feb)
  keys.add(fmt(year, 4, lastMonday(4))) // Memorial Day (Last Mon May)
  keys.add(fmt(year, 8, nthWeekday(8, 1, 1))) // Labor Day (1st Mon Sep)
  keys.add(fmt(year, 9, nthWeekday(9, 1, 2))) // Columbus Day (2nd Mon Oct)
  keys.add(fmt(year, 10, nthWeekday(10, 4, 4))) // Thanksgiving Day (4th Thu Nov)

  return keys
}

export function addUsBusinessDays(startDate: Date, businessDays: number): Date {
  const cursor = new Date(startDate.getTime())
  const holidayCache = new Map<number, Set<string>>()
  let added = 0
  const target = Math.max(1, Math.floor(businessDays))

  while (added < target) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    const dow = cursor.getUTCDay()
    if (dow === 0 || dow === 6) continue
    const yr = cursor.getUTCFullYear()
    let holidays = holidayCache.get(yr)
    if (!holidays) {
      holidays = getUsFederalHolidayDateKeys(yr)
      holidayCache.set(yr, holidays)
    }
    const dateKey = `${yr}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}-${String(
      cursor.getUTCDate()
    ).padStart(2, '0')}`
    if (holidays.has(dateKey)) continue
    added++
  }
  return cursor
}

/**
 * Offline-Private-Key Asymmetric Public-Key Sealing (`enc:asym1:<ephem_pub>:<iv>:<ct>`)
 * Uses WebCrypto P-256 ECDH-ES + HKDF-SHA256 + AES-256-GCM when `STATUTORY_OFFLINE_PUBLIC_KEY_JWK`
 * is configured so the live server can encrypt statutory intake records while holding ZERO
 * decryption key material online.
 */
export async function trySealWithOfflinePublicKey(
  payloadObj: Record<string, any>,
  aadContext: string,
  supabaseAdmin?: any
): Promise<string | null> {
  let rawPubJwk = String(Deno.env.get('STATUTORY_OFFLINE_PUBLIC_KEY_JWK') || '').trim()
  if (!rawPubJwk && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.rpc('internal_get_runtime_secret', {
        p_key: 'STATUTORY_OFFLINE_PUBLIC_KEY_JWK',
      })
      if (typeof data === 'string' && data.trim().startsWith('{')) {
        rawPubJwk = data.trim()
      }
    } catch {
      // Optional runtime secret lookup
    }
  }
  if (!rawPubJwk) return null

  try {
    const recipientJwk = JSON.parse(rawPubJwk)
    const recipientPubKey = await crypto.subtle.importKey(
      'jwk',
      recipientJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    )
    const ephemeralPair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: recipientPubKey },
      ephemeralPair.privateKey,
      256
    )
    const ephemRawPub = new Uint8Array(
      await crypto.subtle.exportKey('raw', ephemeralPair.publicKey)
    )
    const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: ephemRawPub as BufferSource,
        info: encoder.encode(`sanctuary-os/offline-statutory-seal/v1:${aadContext}`) as BufferSource,
      },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    )
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const aad = encoder.encode(aadContext) as BufferSource
    const ctBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad },
      aesKey,
      encoder.encode(JSON.stringify(payloadObj)) as BufferSource
    )
    return `enc:asym1:${bytesToB64Url(ephemRawPub)}:${bytesToB64Url(iv)}:${bytesToB64Url(
      new Uint8Array(ctBuf)
    )}`
  } catch (err) {
    console.warn('Offline public-key seal fallback warning:', err)
    return null
  }
}

export async function tryOpenWithOfflinePrivateKey(
  sealed: string,
  aadContext: string,
  offlinePrivateKeyJwk?: Record<string, any> | string | null
): Promise<Record<string, any> | null> {
  if (!sealed || !sealed.startsWith('enc:asym1:') || !offlinePrivateKeyJwk) return null
  const parts = sealed.split(':')
  if (parts.length !== 5) return null
  const [, , ephemPubB64, ivB64, ctB64] = parts
  try {
    const privJwk =
      typeof offlinePrivateKeyJwk === 'string'
        ? JSON.parse(offlinePrivateKeyJwk)
        : offlinePrivateKeyJwk
    const privKey = await crypto.subtle.importKey(
      'jwk',
      privJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    )
    const ephemRaw = b64UrlToBytes(ephemPubB64)
    const ephemPubKey = await crypto.subtle.importKey(
      'raw',
      ephemRaw as BufferSource,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    )
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: ephemPubKey },
      privKey,
      256
    )
    const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: ephemRaw as BufferSource,
        info: encoder.encode(`sanctuary-os/offline-statutory-seal/v1:${aadContext}`) as BufferSource,
      },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    )
    const iv = b64UrlToBytes(ivB64)
    const ct = b64UrlToBytes(ctB64)
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(aadContext) as BufferSource },
      aesKey,
      ct as BufferSource
    )
    return JSON.parse(decoder.decode(pt))
  } catch {
    return null
  }
}

/**
 * Extracts Storage object paths (`backgrounds` / `sanctuary_theme_images`) from pasted URLs or SHA-256 tokens
 * and removes or hides non-mod hosted UGC (`nexus_assets`, `sanctuary_themes`, `mason_posts`, `mason_post_comments`, `masons`)
 * during statutory DMCA (Tier 5), TAKE IT DOWN (Tier 6), or REPORT Act (Tier 7) enforcement.
 */
export async function enforceNonModSpokeUgcTakedown(params: {
  spokeDb: any
  rawIdentifiers: string[]
  hashTokens: string[]
  tier: number
  reason: string
  restoreToClean?: boolean
  removeStorageObjects?: boolean
}): Promise<{ affectedAssets: number; affectedPosts: number; removedStorageFiles: number }> {
  const {
    spokeDb,
    rawIdentifiers,
    hashTokens,
    tier,
    reason,
    restoreToClean = false,
    removeStorageObjects = false,
  } = params

  let affectedAssets = 0
  let affectedPosts = 0
  let removedStorageFiles = 0

  const uuids = Array.from(
    new Set(
      rawIdentifiers
        .flatMap((tok) => {
          if (UUID_REGEX.test(tok)) return [tok]
          const matches = Array.from(
            String(tok).matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)
          ).map((m) => m[0])
          return matches
        })
        .filter(Boolean)
    )
  )

  const urls = rawIdentifiers.filter((t) => URL_REGEX.test(t))

  if (uuids.length > 0) {
    // 1. nexus_assets (Chameleons, Sparse Delta Lexicons, Workbench Templates)
    try {
      const { data: assets } = await spokeDb
        .from('nexus_assets')
        .select('id')
        .in('id', uuids)
      if (Array.isArray(assets) && assets.length > 0) {
        const ids = assets.map((a: any) => a.id)
        await spokeDb
          .from('nexus_assets')
          .update(
            restoreToClean
              ? { is_public: true, compliance_tier: 0, has_pending_flag: false }
              : { is_public: false, compliance_tier: tier, has_pending_flag: false }
          )
          .in('id', ids)
          .then(null, async () => {
            await spokeDb
              .from('nexus_assets')
              .update({ is_public: restoreToClean })
              .in('id', ids)
          })
        affectedAssets += ids.length
      }
    } catch {}

    // 2. mason_posts (Comm-Link Dispatches)
    try {
      const { data: posts } = await spokeDb
        .from('mason_posts')
        .select('id')
        .in('id', uuids)
      if (Array.isArray(posts) && posts.length > 0) {
        const ids = posts.map((p: any) => p.id)
        await spokeDb
          .from('mason_posts')
          .update({ is_active: restoreToClean })
          .in('id', ids)
        affectedPosts += ids.length
      }
    } catch {}

    // 3. mason_post_comments
    try {
      await spokeDb
        .from('mason_post_comments')
        .update({ is_hidden: !restoreToClean })
        .in('id', uuids)
    } catch {}

    // 4. sanctuary_themes & homestead_workbench_templates
    try {
      await spokeDb
        .from('sanctuary_themes')
        .update(
          restoreToClean
            ? { is_active: true, compliance_tier: 0 }
            : { is_active: false, compliance_tier: tier }
        )
        .in('id', uuids)
    } catch {}
    try {
      await spokeDb
        .from('homestead_workbench_templates')
        .update({ status: restoreToClean ? 'verified' : 'flagged', status_reason: restoreToClean ? null : reason })
        .in('id', uuids)
    } catch {}
  }

  // 5. Purge matching public Supabase Storage objects (`backgrounds`, `sanctuary_theme_images`) on validated/Tier 6/Tier 7 removals
  if (!restoreToClean && (removeStorageObjects || tier >= 6)) {
    const bucketPaths = new Map<string, Set<string>>()
    for (const rawUrl of urls) {
      try {
        const parsed = new URL(rawUrl)
        const m = parsed.pathname.match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/i)
        if (m && m[1] && m[2]) {
          const bName = decodeURIComponent(m[1])
          const objPath = decodeURIComponent(m[2])
          if (bName === 'backgrounds' || bName === 'sanctuary_theme_images') {
            if (!bucketPaths.has(bName)) bucketPaths.set(bName, new Set())
            bucketPaths.get(bName)!.add(objPath)
          }
        }
      } catch {}
    }

    for (const [bucket, pathSet] of bucketPaths.entries()) {
      const paths = Array.from(pathSet)
      if (paths.length > 0) {
        try {
          await spokeDb.storage.from(bucket).remove(paths)
          removedStorageFiles += paths.length
        } catch {}
      }
    }

    // Also scan theme storage filenames by SHA-256 hash when hashTokens are supplied
    if (hashTokens.length > 0) {
      for (const bucket of ['backgrounds', 'sanctuary_theme_images']) {
        try {
          const { data: listed } = await spokeDb.storage.from(bucket).list('spoke-themes', { limit: 100 })
          for (const folder of listed || []) {
            if (!folder?.name) continue
            const { data: inner } = await spokeDb.storage
              .from(bucket)
              .list(`spoke-themes/${folder.name}`, { limit: 50 })
            const toRemove = (inner || [])
              .filter((f: any) =>
                hashTokens.some((h) => String(f?.name || '').toLowerCase().includes(h.toLowerCase()))
              )
              .map((f: any) => `spoke-themes/${folder.name}/${f.name}`)
            if (toRemove.length > 0) {
              await spokeDb.storage.from(bucket).remove(toRemove)
              removedStorageFiles += toRemove.length
            }
          }
        } catch {}
      }
    }
  }

  return { affectedAssets, affectedPosts, removedStorageFiles }
}

export async function enforceHubAssetTakedown(params: {
  supabaseAdmin: any
  rawIdentifiers: string[]
  tier: number
  restoreToClean?: boolean
  removeStorageObjects?: boolean
}): Promise<{ affectedCount: number; firstAuthorId: string | null }> {
  const { supabaseAdmin, rawIdentifiers, tier, restoreToClean = false, removeStorageObjects = false } = params
  let affectedCount = 0
  let firstAuthorId: string | null = null

  const uuids = rawIdentifiers.filter((t) => UUID_REGEX.test(t))
  const slugsOrIds = rawIdentifiers
    .map((t) => String(t || '').trim())
    .filter((t) => t.length >= 2 && t.length <= 120 && !URL_REGEX.test(t))

  if (slugsOrIds.length > 0) {
    try {
      const { data: themes } = await supabaseAdmin
        .from('sanctuary_themes')
        .select('id, author_id')
        .in('id', slugsOrIds)
      if (Array.isArray(themes) && themes.length > 0) {
        const ids = themes.map((x: any) => x.id)
        const foundAuthor = themes.find((x: any) => x?.author_id && UUID_REGEX.test(String(x.author_id)))
        if (foundAuthor?.author_id) firstAuthorId = String(foundAuthor.author_id)
        await supabaseAdmin
          .from('sanctuary_themes')
          .update(
            restoreToClean
              ? { is_active: true, compliance_tier: 0 }
              : { is_active: false, compliance_tier: tier }
          )
          .in('id', ids)
        affectedCount += ids.length
      }
    } catch {}

    try {
      const { data: lexicons } = await supabaseAdmin
        .from('sanctuary_lexicons')
        .select('code')
        .in('code', slugsOrIds)
      if (Array.isArray(lexicons) && lexicons.length > 0) {
        const codes = lexicons.map((x: any) => x.code).filter((c: string) => c !== 'en-default' && c !== 'en-sanctuary')
        if (codes.length > 0) {
          await supabaseAdmin
            .from('sanctuary_lexicons')
            .update({ is_active: restoreToClean })
            .in('code', codes)
          affectedCount += codes.length
        }
      }
    } catch {}
  }

  if (uuids.length > 0 && !restoreToClean && tier >= 6) {
    try {
      await supabaseAdmin.from('sanctuary_theme_images').delete().in('id', uuids)
    } catch {}
  }

  if (!restoreToClean && (removeStorageObjects || tier >= 6)) {
    for (const rawUrl of rawIdentifiers.filter((t) => URL_REGEX.test(t))) {
      try {
        const parsed = new URL(rawUrl)
        const m = parsed.pathname.match(/\/storage\/v1\/object\/public\/backgrounds\/(.+)$/i)
        if (m && m[1]) {
          await supabaseAdmin.storage.from('backgrounds').remove([decodeURIComponent(m[1])])
          affectedCount++
        }
      } catch {}
    }
  }

  return { affectedCount, firstAuthorId }
}

let lastOpportunisticWatchdogMs = 0

/**
 * Autonomous Statutory & Data-Retention Watchdog:
 * 1. Executes Hour-36 Federal TAKE IT DOWN Act (`47 U.S.C. § 223a`) duplicate-hash auto-purge across Hub & ALL Spokes.
 * 2. Executes Business-Day 10–14 DMCA `17 U.S.C. § 512(g)(2)(C)` automatic restoration on uncontested counter-notices.
 * 3. Shreds victim contact PII from finalized TAKE IT DOWN notices >30 days post-resolution.
 * 4. Runs rolling Zero-PII retention purges (`Privacy Policy.md` § 9.2) on Hub DB.
 */
export async function runStatutoryAndRetentionWatchdog(
  supabaseAdmin: any,
  opts?: { force?: boolean }
): Promise<Record<string, any>> {
  const nowMs = Date.now()
  if (!opts?.force && nowMs - lastOpportunisticWatchdogMs < 15 * 60 * 1000) {
    return { skipped: true, reason: 'throttled_15m' }
  }
  lastOpportunisticWatchdogMs = nowMs
  const nowIso = new Date(nowMs).toISOString()

  const summary: Record<string, any> = {
    ran_at: nowIso,
    take_it_down_36h_purged: 0,
    dmca_counter_auto_restored: 0,
    take_it_down_contacts_shredded: 0,
    hub_retention_purged: null,
  }

  // 1. TAKE IT DOWN Act Hour-36 Watchdog (Hub + All Connected Spokes)
  try {
    const hour36CutoffIso = new Date(nowMs - 36 * 60 * 60 * 1000).toISOString()
    const { data: urgentNcii } = await supabaseAdmin
      .from('dmca_compliance_notices')
      .select('*')
      .eq('notice_type', 'take_it_down_ncii')
      .in('relay_status', ['SPOKE_PENDING_SLA', 'OPEN'])
      .lte('created_at', hour36CutoffIso)
      .limit(40)

    for (const row of urgentNcii || []) {
      if (row?.metadata?.auto_purged_36h_at) continue
      const shortRef = `#${String(row.id).slice(0, 8)}`
      const tokens: string[] = Array.isArray(row.target_identifiers) ? row.target_identifiers : []
      const hashes = tokens.filter((t) => SHA256_REGEX.test(t)).map((h) => h.toLowerCase())

      if (row.target_scope === 'hub') {
        await enforceHubAssetTakedown({
          supabaseAdmin,
          rawIdentifiers: tokens,
          tier: 6,
          removeStorageObjects: true,
        })
      }

      // Sweep ALL connected Partner Spokes for identical SHA-256 hashes (47 U.S.C. § 223a "known identical copies")
      const { data: allSpokes } = await supabaseAdmin
        .from('sanctuary_games')
        .select('id, name, schema_id')
        .eq('is_active', true)
        .limit(100)

      let totalScrubbedMods = 0
      for (const sp of allSpokes || []) {
        const isPrimarySpoke = String(sp.id) === String(row.target_spoke_id || '')
        if (!isPrimarySpoke && hashes.length === 0) continue
        try {
          const resolved = await resolveGameWithServiceKey(supabaseAdmin, String(sp.id))
          if (!resolved?.game || !resolved?.serviceKey) continue
          const spokeDb = createSpokeClient(
            resolved.game.supabase_url,
            resolved.game.supabase_anon_key || '',
            resolved.serviceKey
          )
          if (hashes.length > 0) {
            const { data: verMatches } = await spokeDb
              .from('mod_versions')
              .select('mod_id')
              .in('dna_hash', hashes)
            const matchedModIds = Array.from(
              new Set((verMatches || []).map((v: any) => String(v?.mod_id || '')).filter((id: string) => UUID_REGEX.test(id)))
            )
            if (matchedModIds.length > 0) {
              await spokeDb
                .from('mods')
                .update({
                  compliance_tier: 6,
                  has_pending_flag: false,
                  status_reason: `[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Duplicate SHA-256 hash scrubbed (${shortRef})`,
                })
                .in('id', matchedModIds)
              totalScrubbedMods += matchedModIds.length
            }
          }
          if (isPrimarySpoke) {
            await enforceNonModSpokeUgcTakedown({
              spokeDb,
              rawIdentifiers: tokens,
              hashTokens: hashes,
              tier: 6,
              reason: `[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] (${shortRef})`,
              removeStorageObjects: true,
            })
          }
        } catch {}
      }

      // Internal-only pipeline record (NEVER public anon broadcast or global Citizen Web Push!)
      const spokeDisplayName = String(row.metadata?.target_spoke_name || 'Partner Spoke')
      const internalTitle = `[INTERNAL 36H SAFEGUARD] TAKE IT DOWN Notice ${shortRef}`
      const internalMsg = `Hour-36 TAKE IT DOWN safeguard executed on ${spokeDisplayName} (${totalScrubbedMods} matching catalog record(s) scrubbed at Tier 6).`

      const { data: internalBc } = await supabaseAdmin
        .from('keeper_system_broadcasts')
        .insert({
          title: internalTitle,
          category: 'Compliance_Internal',
          description: internalMsg,
          message: internalMsg,
          target_audience: 'Internal_Pipeline',
          is_active: false,
        })
        .select('id')
        .maybeSingle()

      if (row.target_spoke_id && UUID_REGEX.test(String(row.target_spoke_id))) {
        await supabaseAdmin.from('spoke_compliance_infractions').insert({
          spoke_id: row.target_spoke_id,
          spoke_name: spokeDisplayName,
          dmca_notice_id: row.id,
          alert_broadcast_id: internalBc?.id || null,
          infraction_type: 'take_it_down_36h_auto_purge',
          severity: 'warning',
          title: `TAKE IT DOWN Act 36h Safeguard Triggered (${shortRef})`,
          reason: internalMsg,
          status: 'open',
        })
      }

      const nextMeta = {
        ...(row.metadata && typeof row.metadata === 'object' ? row.metadata : {}),
        auto_purged_36h_at: nowIso,
        auto_purged_36h_mods_count: totalScrubbedMods,
      }
      await supabaseAdmin
        .from('dmca_compliance_notices')
        .update({ metadata: nextMeta, updated_at: nowIso })
        .eq('id', row.id)
      summary.take_it_down_36h_purged++
    }
  } catch (err) {
    console.warn('Watchdog TAKE IT DOWN 36h sweep warning:', err)
  }

  // 2. DMCA § 512(g)(2)(C) 10–14 Business-Day Counter-Notice Auto-Restoration
  try {
    const { data: dueCounters } = await supabaseAdmin
      .from('dmca_compliance_notices')
      .select('*')
      .eq('relay_status', 'COUNTER_NOTICE_PENDING_10_14D')
      .not('counter_window_ends_at', 'is', null)
      .lte('counter_window_ends_at', nowIso)
      .limit(30)

    for (const notice of dueCounters || []) {
      if (notice?.metadata?.court_action_filed) continue
      const tokens: string[] = Array.isArray(notice.target_identifiers) ? notice.target_identifiers : []
      const uuids = tokens.filter((t) => UUID_REGEX.test(t))

      if (notice.target_scope === 'spoke' && notice.target_spoke_id) {
        const resolved = await resolveGameWithServiceKey(supabaseAdmin, String(notice.target_spoke_id))
        if (resolved?.game && resolved?.serviceKey) {
          const spokeDb = createSpokeClient(
            resolved.game.supabase_url,
            resolved.game.supabase_anon_key || '',
            resolved.serviceKey
          )
          if (uuids.length > 0) {
            await spokeDb
              .from('mods')
              .update({
                compliance_tier: 0,
                has_pending_flag: false,
                status_reason: '[DMCA § 512(g)(2)(C)] Restored after uncontested 10–14 business day counter-notice window.',
              })
              .in('id', uuids)
            await spokeDb
              .from('collections')
              .update({ compliance_tier: 0, has_pending_flag: false })
              .in('id', uuids)
          }
          await enforceNonModSpokeUgcTakedown({
            spokeDb,
            rawIdentifiers: tokens,
            hashTokens: [],
            tier: 0,
            reason: '',
            restoreToClean: true,
          })

          // Decrement DMCA strike & restore Verified Mason flag if dropping below 3 strikes
          if (notice.affected_user_id && UUID_REGEX.test(String(notice.affected_user_id))) {
            const uid = String(notice.affected_user_id)
            const spokeUid = await derivePairwiseSpokeUserId(String(notice.target_spoke_id), uid)
            const { data: hp } = await supabaseAdmin
              .from('profiles')
              .select('dmca_strike_count')
              .eq('id', uid)
              .maybeSingle()
            const nextStrikes = Math.max(0, Number(hp?.dmca_strike_count || 0) - 1)
            const stillRevoked = nextStrikes >= 3
            await supabaseAdmin
              .from('profiles')
              .update({
                dmca_strike_count: nextStrikes,
                cloud_publishing_revoked: stillRevoked,
                cloud_publishing_revoked_reason: stillRevoked
                  ? '3 uncontested DMCA takedown strikes (17 U.S.C. § 512(i))'
                  : null,
              })
              .eq('id', uid)
            await spokeDb
              .from('profiles')
              .update({
                dmca_strike_count: nextStrikes,
                cloud_publishing_revoked: stillRevoked,
              })
              .eq('id', spokeUid)
            if (!stillRevoked && notice.metadata?.linked_mason?.was_verified_before_revocation) {
              await spokeDb
                .from('masons')
                .update({ is_verified: true })
                .eq('profile_id', spokeUid)
            }
          }
        }
      } else {
        await enforceHubAssetTakedown({
          supabaseAdmin,
          rawIdentifiers: tokens,
          tier: 0,
          restoreToClean: true,
        })
      }

      await supabaseAdmin
        .from('dmca_compliance_notices')
        .update({
          relay_status: 'RESTORED',
          resolved_at: nowIso,
          counter_window_ends_at: null,
          resolution_notes:
            'Automatically restored pursuant to 17 U.S.C. § 512(g)(2)(C) after 10–14 US business days elapsed without notice of court action.',
          updated_at: nowIso,
        })
        .eq('id', notice.id)
      summary.dmca_counter_auto_restored++
    }
  } catch (err) {
    console.warn('Watchdog DMCA § 512(g) auto-restoration warning:', err)
  }

  // 3. Shred Victim Contact PII on Finalized TAKE IT DOWN Notices >30 Days Old (Eliminate Victim Honeypot)
  try {
    const day30Cutoff = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString()
    const { data: settledNcii } = await supabaseAdmin
      .from('dmca_compliance_notices')
      .update({
        sealed_legal_contact: 'shredded:victim-pii-purged-post-resolution',
        claimant_name_masked: '[SHREDDED]',
        reply_email_masked: '[SHREDDED]',
        electronic_signature: '[STATUTORY_ATTESTED_SHREDDED]',
      })
      .eq('notice_type', 'take_it_down_ncii')
      .eq('relay_status', 'VALIDATED_PERMANENT_SUPPRESSION')
      .neq('sealed_legal_contact', 'shredded:victim-pii-purged-post-resolution')
      .lte('resolved_at', day30Cutoff)
      .select('id')
    summary.take_it_down_contacts_shredded = Array.isArray(settledNcii) ? settledNcii.length : 0
  } catch {}

  // 4. Execute SQL Rolling Retention & Auth Session IP Scrubber on Hub DB
  try {
    const { data: retentionData } = await supabaseAdmin.rpc('internal_execute_zero_pii_retention_sweep')
    summary.hub_retention_purged = retentionData || null
  } catch {}

  return summary
}
