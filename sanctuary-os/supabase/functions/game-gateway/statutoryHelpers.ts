/// <reference path="../deno.d.ts" />
import {
  UUID_REGEX,
  createSpokeClient,
} from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { derivePairwiseSpokeUserId } from './pairwiseSpokeIdentity.ts'
import { runSpokeSchemaLagSweep } from './spokeSchemaLifecycle.ts'
import {
  assertNoOfflinePrivateKeyInPayload,
  isOfflineAsymEnvelope,
  sealWithConfiguredOfflineKeys,
} from './statutoryOfflineSeal.ts'
import { writeSafeAuditLog } from './gatewayAuditLogger.ts'

const SHA256_REGEX = /^[0-9a-f]{64}$/i
const URL_REGEX = /^https?:\/\/[^\s/$.?#].[^\s]*$/i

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
 * Offline-Private-Key Asymmetric Public-Key Sealing (Red-Team MED-01 Column 1).
 *
 * Preferred: `enc:asym2:` HYBRID post-quantum envelope (ML-KEM-1024 + ECDH P-384 → HKDF-SHA-384 → AES-256-GCM)
 * whenever `STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY` (env or `runtime_secrets`) holds a hybrid public bundle.
 * Legacy: `enc:asym1:` (P-256 ECDH-ES + HKDF-SHA-256 + AES-256-GCM) only while just the legacy
 * `STATUTORY_OFFLINE_PUBLIC_KEY_JWK` is configured, so production never loses offline sealing mid-rotation.
 * The live server holds ZERO decryption key material online in either mode.
 */
export const STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET = 'STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY'
export const STATUTORY_OFFLINE_LEGACY_PUBLIC_KEY_SECRET = 'STATUTORY_OFFLINE_PUBLIC_KEY_JWK'

async function resolveOfflineSealingSecret(
  secretKey: string,
  supabaseAdmin?: any
): Promise<string> {
  const fromEnv = String(Deno.env.get(secretKey) || '').trim()
  if (fromEnv) return fromEnv
  if (!supabaseAdmin) return ''
  try {
    const { data } = await supabaseAdmin.rpc('internal_get_runtime_secret', { p_key: secretKey })
    return typeof data === 'string' ? data.trim() : ''
  } catch {
    // Optional runtime secret lookup
    return ''
  }
}

export async function trySealWithOfflinePublicKey(
  payloadObj: Record<string, any>,
  aadContext: string,
  supabaseAdmin?: any
): Promise<string | null> {
  // Red-Team MED-01: once a hybrid key is configured we NEVER silently downgrade to asym1 or to
  // server-held keys. A failure aborts the seal (and the intake) and alerts Keepers Core.
  return await sealWithConfiguredOfflineKeys({
    payloadObj,
    aadContext,
    hybridPublicBundleRaw: await resolveOfflineSealingSecret(
      STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET,
      supabaseAdmin
    ),
    legacyPublicJwkRaw: await resolveOfflineSealingSecret(
      STATUTORY_OFFLINE_LEGACY_PUBLIC_KEY_SECRET,
      supabaseAdmin
    ),
    onHybridFailure: (err) => reportHybridSealFailure(supabaseAdmin, aadContext, err),
  })
}

async function reportHybridSealFailure(supabaseAdmin: any, aadContext: string, err: unknown) {
  const recordKind = String(aadContext || '').split(':')[0] || 'statutory'
  const detail = String((err as any)?.message || err || 'unknown error').slice(0, 300)
  console.error('Hybrid post-quantum statutory seal FAILED (no downgrade):', recordKind, detail)
  if (!supabaseAdmin) return
  const message = `The configured ${STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET} hybrid (ML-KEM-1024 + P-384) public key failed to seal a ${recordKind} statutory record. The intake was rejected instead of downgrading to legacy or server-held keys. Re-activate a valid hybrid key from Keepers Hub → Compliance → Offline Statutory Vault Sealing Key. Error: ${detail}`
  try {
    await writeSafeAuditLog(supabaseAdmin, {
      action: 'Statutory Vault Hybrid Seal Failure (Fail-Closed, No Downgrade)',
      target_table: 'runtime_secrets',
      target_name: STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET,
      actor_id: null,
      game_name: 'Core OS',
      reason: message,
    })
  } catch {
    // Best-effort audit
  }
  try {
    await supabaseAdmin.from('keeper_system_broadcasts').insert({
      title: '[INTERNAL] Statutory Vault Hybrid Sealing Key Failure',
      category: 'Compliance_Internal',
      description: `Hybrid post-quantum statutory seal failed for a ${recordKind} record; intake rejected (fail-closed).`,
      message,
      target_audience: 'Internal_Pipeline',
      is_active: false,
    })
  } catch {
    // Best-effort internal broadcast
  }
}

export { assertNoOfflinePrivateKeyInPayload, isOfflineAsymEnvelope }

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

// In-memory throttle is ONLY a fallback for Hubs that have not yet applied Hub Migration 0010.
// The authoritative 15-minute cadence lives in `sanctuary_internal.runtime_secrets` via the atomic
// `public.claim_hub_watchdog_sweep_slot()` RPC so cold-started isolates never lose (or duplicate) a sweep.
let lastOpportunisticWatchdogMs = 0
const HUB_WATCHDOG_INTERVAL_SECONDS = 15 * 60
// TAKE IT DOWN drain loop: page through every due notice per pass instead of a single 40-row slice so a
// coordinated flood (e.g. 200 simultaneous filings) is cleared in ONE sweep rather than across multiple cycles.
const TAKE_IT_DOWN_PAGE_SIZE = 40
const TAKE_IT_DOWN_MAX_PAGES = 25
const DMCA_RESTORE_PAGE_SIZE = 30
const DMCA_RESTORE_MAX_PAGES = 10
// Wall-clock budget so a drain loop never trips the Edge isolate execution limit; any remainder is picked
// up by the next scheduled pg_cron tick (Hub Migration 0010) which force-claims the sweep slot.
const WATCHDOG_TIME_BUDGET_MS = 100_000

async function claimHubWatchdogSweepSlot(
  supabaseAdmin: any,
  nowMs: number,
  force: boolean
): Promise<{ claimed: boolean; persistent: boolean; lastSweepEpoch: number }> {
  try {
    const { data, error } = await supabaseAdmin.rpc('claim_hub_watchdog_sweep_slot', {
      p_min_interval_seconds: HUB_WATCHDOG_INTERVAL_SECONDS,
      p_force: force,
    })
    if (!error && data && typeof data === 'object') {
      if (data.claimed) lastOpportunisticWatchdogMs = nowMs
      return {
        claimed: Boolean(data.claimed),
        persistent: true,
        lastSweepEpoch: Number(data.last_sweep_epoch || 0),
      }
    }
  } catch {}

  // Fallback: unmigrated Hub (pre-0010) keeps legacy per-isolate behavior instead of halting enforcement.
  if (!force && nowMs - lastOpportunisticWatchdogMs < HUB_WATCHDOG_INTERVAL_SECONDS * 1000) {
    return { claimed: false, persistent: false, lastSweepEpoch: Math.floor(lastOpportunisticWatchdogMs / 1000) }
  }
  lastOpportunisticWatchdogMs = nowMs
  return { claimed: true, persistent: false, lastSweepEpoch: Math.floor(nowMs / 1000) }
}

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
  const slot = await claimHubWatchdogSweepSlot(supabaseAdmin, nowMs, Boolean(opts?.force))
  if (!slot.claimed) {
    return {
      skipped: true,
      reason: 'throttled_15m',
      persistent_throttle: slot.persistent,
      last_sweep_epoch: slot.lastSweepEpoch,
    }
  }
  const nowIso = new Date(nowMs).toISOString()
  const budgetExpired = () => Date.now() - nowMs > WATCHDOG_TIME_BUDGET_MS

  const summary: Record<string, any> = {
    ran_at: nowIso,
    persistent_throttle: slot.persistent,
    take_it_down_36h_purged: 0,
    take_it_down_pages_drained: 0,
    take_it_down_backlog_remaining: false,
    dmca_counter_auto_restored: 0,
    take_it_down_contacts_shredded: 0,
    hub_retention_purged: null,
  }

  // 1. TAKE IT DOWN Act Hour-36 Watchdog (Hub + All Connected Spokes)
  try {
    const hour36CutoffIso = new Date(nowMs - 36 * 60 * 60 * 1000).toISOString()

    // Resolve the active Spoke roster ONCE per sweep (previously re-queried per notice).
    const { data: allSpokes } = await supabaseAdmin
      .from('sanctuary_games')
      .select('id, name, schema_id')
      .eq('is_active', true)
      .limit(100)

    const processedIds = new Set<string>()
    for (let page = 0; page < TAKE_IT_DOWN_MAX_PAGES; page++) {
      if (budgetExpired()) {
        summary.take_it_down_backlog_remaining = true
        break
      }
      // Exclude already-safeguarded rows at the query layer: previously a block of 40 purged-but-still-pending
      // notices could starve every newer filing out of the single LIMIT 40 window indefinitely.
      const { data: urgentNcii } = await supabaseAdmin
        .from('dmca_compliance_notices')
        .select('*')
        .eq('notice_type', 'take_it_down_ncii')
        .in('relay_status', ['SPOKE_PENDING_SLA', 'OPEN'])
        .lte('created_at', hour36CutoffIso)
        .is('metadata->>auto_purged_36h_at', null)
        .order('created_at', { ascending: true })
        .limit(TAKE_IT_DOWN_PAGE_SIZE)

      const pageRows = (urgentNcii || []).filter((r: any) => !processedIds.has(String(r?.id)))
      if (pageRows.length === 0) break
      summary.take_it_down_pages_drained++

    for (const row of pageRows) {
      processedIds.add(String(row?.id))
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

      if (pageRows.length < TAKE_IT_DOWN_PAGE_SIZE) break
      if (page === TAKE_IT_DOWN_MAX_PAGES - 1) summary.take_it_down_backlog_remaining = true
    }
  } catch (err) {
    console.warn('Watchdog TAKE IT DOWN 36h sweep warning:', err)
  }

  // 2. DMCA § 512(g)(2)(C) 10–14 Business-Day Counter-Notice Auto-Restoration
  try {
    const seenCounterIds = new Set<string>()
    let courtHoldOffset = 0
    for (let page = 0; page < DMCA_RESTORE_MAX_PAGES; page++) {
      if (budgetExpired()) break
      // Restored rows leave this filter (relay_status -> RESTORED); court-action holds stay behind, so offset
      // ONLY by the retained court-hold count to page past them without skipping newly-due counter-notices.
      const { data: dueCounters } = await supabaseAdmin
        .from('dmca_compliance_notices')
        .select('*')
        .eq('relay_status', 'COUNTER_NOTICE_PENDING_10_14D')
        .not('counter_window_ends_at', 'is', null)
        .lte('counter_window_ends_at', nowIso)
        .order('counter_window_ends_at', { ascending: true })
        .range(courtHoldOffset, courtHoldOffset + DMCA_RESTORE_PAGE_SIZE - 1)

      const counterRows = (dueCounters || []).filter((n: any) => !seenCounterIds.has(String(n?.id)))
      if (counterRows.length === 0) break

    for (const notice of counterRows) {
      seenCounterIds.add(String(notice?.id))
      if (notice?.metadata?.court_action_filed) {
        courtHoldOffset++
        continue
      }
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

      if (counterRows.length < DMCA_RESTORE_PAGE_SIZE) break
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

  // 5. Daily Spoke Schema Lifecycle: observe each Partner Spoke's schema version and escalate ignored releases
  // (Warning -> Strike). Read-only toward Spokes; never applies SQL to a Partner Spoke database.
  if (!budgetExpired()) {
    try {
      summary.spoke_schema_lifecycle = await runSpokeSchemaLagSweep(supabaseAdmin, { nowMs: Date.now() })
    } catch (err) {
      console.warn('Watchdog Spoke schema lifecycle warning:', err)
    }
  }

  return summary
}
