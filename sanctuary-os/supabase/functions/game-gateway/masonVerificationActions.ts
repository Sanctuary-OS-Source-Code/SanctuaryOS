/// <reference path="../deno.d.ts" />
import { UUID_REGEX } from './cryptoEnvelope.ts'
import { hasSpokeStaffScope } from './spokeAccessAndOwnership.ts'
import { writeDualAuditLog } from './gatewayAuditLogger.ts'
import { derivePairwiseSpokeDefaultUsername } from './pairwiseSpokeIdentity.ts'
import { verifyEd25519KeyAttestationSignature } from './masonLineageSigningActions.ts'

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i
const PROOF_FETCH_TIMEOUT_MS = 6_000
const MAX_PROOF_RESPONSE_BYTES = 256 * 1024

export type MasonApplicationMode = 'new_creator' | 'claim_unlinked'
export type MasonProofMethod = 'manifest_or_repo' | 'creator_bio' | 'sandbox_dna' | 'ed25519_lineage'
export type MasonProofCheckStatus =
  | 'unchecked'
  | 'verified'
  | 'not_found'
  | 'unreachable'
  | 'dna_bound'

export function normalizeMasonHandleForChallenge(rawName: unknown): string {
  return String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 80)
}

export function sanitizeZeroPiiCreatorText(rawText: unknown, maxLen = 600): string {
  let text = String(rawText || '').trim()
  if (!text) return ''
  // Strip email addresses, OS user home paths, Windows SIDs, and auto-generated hostnames
  text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED]')
  text = text.replace(
    /((?:[A-Za-z]:|drive_c)?(?:\\{1,2}|\/)Users(?:\\{1,2}|\/))([^\\/\r\n"'<>|&]+)/gi,
    '$1[REDACTED]'
  )
  text = text.replace(/((?:\/var)?\/home\/)([^\\/\r\n"'<>|&]+)/gi, '$1[REDACTED]')
  text = text.replace(/\bS-1-5-21(?:-\d+){3,}\b/g, '[REDACTED]')
  text = text.replace(/\b(?:DESKTOP|LAPTOP|WIN|MININT|WORKSTATION)-[A-Z0-9]{4,15}\b/g, '[REDACTED]')
  return text.slice(0, maxLen)
}

function resolveMasonChallengeSecret(): string {
  const dedicated = (Deno.env.get('SANCTUARY_MASON_CHALLENGE_SECRET') || '').trim()
  if (dedicated.length >= 16) return dedicated
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim()
  if (serviceKey.length >= 16) return `sanctuary_mason_verify_v1:${serviceKey}`
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') || '').trim()
  return `sanctuary_mason_verify_v1_fallback:${anonKey || 'local_dev'}`
}

export async function computeMasonVerificationChallengeToken(params: {
  spokeId: string
  applicantProfileId: string
  requestedMasonName: string
}): Promise<string> {
  const cleanSpoke = String(params.spokeId || '').trim().toLowerCase()
  const cleanUser = String(params.applicantProfileId || '').trim().toLowerCase()
  const cleanMason = normalizeMasonHandleForChallenge(params.requestedMasonName) || 'pending_creator'
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(resolveMasonChallengeSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const msg = `sanctuary_mason_claim_v1|${cleanSpoke}|${cleanUser}|${cleanMason}`
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(msg))
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `snc_vfy_${hex.slice(0, 24)}`
}

function isBlockedPrivateOrReservedHost(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '')
  if (!host || !host.includes('.')) return true
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home') ||
    host.endsWith('.arpa') ||
    host.startsWith('[') ||
    host.includes(':')
  ) {
    return true
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])]
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true
    }
  }
  return false
}

export function validatePublicHttpsUrl(rawUrl: unknown): URL {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed) {
    throw new Error('A valid HTTPS URL is required.')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid URL format. Please enter a full https:// link.')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Proof and portfolio links must use HTTPS (https://).')
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not permitted.')
  }
  if (isBlockedPrivateOrReservedHost(parsed.hostname)) {
    throw new Error('Private, loopback, or local-network hosts are not permitted.')
  }
  return parsed
}

function deriveRawFallbackUrl(parsed: URL): string | null {
  // Convert https://github.com/<owner>/<repo>/blob/<branch>/<path> -> https://raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>
  if (parsed.hostname.toLowerCase() === 'github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length >= 5 && parts[2] === 'blob') {
      const [owner, repo, _blob, branch, ...rest] = parts
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${rest.join('/')}`
    }
  }
  return null
}

async function fetchBoundedHttpsText(initialUrl: string): Promise<{ ok: boolean; status: number; text: string }> {
  let currentUrl = validatePublicHttpsUrl(initialUrl).toString()
  for (let hop = 0; hop <= 3; hop++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PROOF_FETCH_TIMEOUT_MS)
    let res: Response
    try {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'application/json, text/plain, text/html;q=0.9, */*;q=0.5',
          'User-Agent': 'SanctuaryOS-ZeroPII-MasonVerifier/1.0',
        },
      })
    } finally {
      clearTimeout(timer)
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc || hop === 3) {
        return { ok: false, status: res.status, text: '' }
      }
      const nextParsed = validatePublicHttpsUrl(new URL(loc, currentUrl).toString())
      currentUrl = nextParsed.toString()
      continue
    }

    if (!res.ok) {
      return { ok: false, status: res.status, text: '' }
    }

    const reader = res.body?.getReader()
    if (!reader) {
      const txt = (await res.text()).slice(0, MAX_PROOF_RESPONSE_BYTES)
      return { ok: true, status: res.status, text: txt }
    }
    const chunks: Uint8Array[] = []
    let total = 0
    while (total < MAX_PROOF_RESPONSE_BYTES) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const slice =
        total + value.byteLength > MAX_PROOF_RESPONSE_BYTES
          ? value.subarray(0, MAX_PROOF_RESPONSE_BYTES - total)
          : value
      chunks.push(slice)
      total += slice.byteLength
      if (total >= MAX_PROOF_RESPONSE_BYTES) {
        try {
          await reader.cancel()
        } catch {}
        break
      }
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    return {
      ok: true,
      status: res.status,
      text: new TextDecoder('utf-8', { fatal: false }).decode(merged),
    }
  }
  return { ok: false, status: 0, text: '' }
}

export async function verifyRemoteMasonChallengeUrl(params: {
  proofUrl: string
  challengeToken: string
}): Promise<{
  proof_check_status: MasonProofCheckStatus
  proof_check_detail: string
  proof_checked_at: string
}> {
  const checkedAt = new Date().toISOString()
  const token = String(params.challengeToken || '').trim()
  if (!token.startsWith('snc_vfy_')) {
    throw new Error('Invalid verification challenge token.')
  }
  const parsed = validatePublicHttpsUrl(params.proofUrl)
  const candidates = [parsed.toString()]
  const rawAlt = deriveRawFallbackUrl(parsed)
  if (rawAlt) candidates.unshift(rawAlt)

  let lastStatus = 0
  let anyReachable = false

  for (const candidateUrl of candidates) {
    try {
      const res = await fetchBoundedHttpsText(candidateUrl)
      lastStatus = res.status
      if (res.ok) {
        anyReachable = true
        if (res.text.includes(token)) {
          return {
            proof_check_status: 'verified',
            proof_check_detail: `Cryptographic challenge token matched live on ${parsed.hostname}.`,
            proof_checked_at: checkedAt,
          }
        }
      }
    } catch {
      // Fall through to next candidate or unreachable status
    }
  }

  if (anyReachable) {
    return {
      proof_check_status: 'not_found',
      proof_check_detail: `Reached ${parsed.hostname}, but token ${token} was not found in the public response.`,
      proof_checked_at: checkedAt,
    }
  }

  return {
    proof_check_status: 'unreachable',
    proof_check_detail:
      lastStatus === 403 || lastStatus === 429 || lastStatus === 503
        ? `Host firewall (${parsed.hostname}, HTTP ${lastStatus}) blocked automated bot check — Spoke Oversight can verify your live link visually.`
        : `Could not reach ${parsed.hostname} automatically${lastStatus ? ` (HTTP ${lastStatus})` : ''} — Spoke Oversight can verify your live link visually.`,
    proof_checked_at: checkedAt,
  }
}

export async function checkCallerHasHardwarePasskeyOrMfa(
  supabaseAdmin: any,
  userId: string
): Promise<boolean> {
  if (!supabaseAdmin || !UUID_REGEX.test(String(userId || ''))) return false
  try {
    const { data: liveUserRes } = await supabaseAdmin.auth.admin.getUserById(userId)
    const liveUser = liveUserRes?.user
    if (liveUser?.app_metadata?.last_passkey_verified_at) {
      return true
    }
    const factors = Array.isArray(liveUser?.factors) ? liveUser.factors : []
    if (factors.some((f: any) => f?.status === 'verified')) {
      return true
    }
  } catch {}

  try {
    const { count } = await supabaseAdmin
      .from('sanctuary_webauthn_credentials')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
    if (Number(count || 0) > 0) return true
  } catch {}

  return false
}

export async function isSpokeMasonProfileOrphaned(
  gameDb: any,
  profileId?: string | null
): Promise<boolean> {
  const cleanId = String(profileId || '').trim()
  if (!cleanId || !UUID_REGEX.test(cleanId)) return true
  try {
    const { data, error } = await gameDb.rpc('is_spoke_profile_orphaned', {
      p_profile_id: cleanId,
    })
    if (!error && typeof data === 'boolean') {
      return data
    }
  } catch {
    // RPC may not exist on older Spokes before v16
  }
  return false
}

async function migrateOrphanedMasonChildRecords(
  gameDb: any,
  masonId: string,
  legacyProfileId: string | null,
  newProfileId: string
): Promise<void> {
  const cleanLegacy = String(legacyProfileId || '').trim()
  const cleanNew = String(newProfileId || '').trim()
  if (!UUID_REGEX.test(masonId) || !UUID_REGEX.test(cleanNew)) return
  try {
    await gameDb
      .from('mason_signing_keys')
      .update({ profile_id: cleanNew })
      .eq('mason_id', masonId)
  } catch {}
  if (!UUID_REGEX.test(cleanLegacy) || cleanLegacy.toLowerCase() === cleanNew.toLowerCase()) {
    return
  }
  try {
    await gameDb
      .from('mods')
      .update({ last_updated_by: cleanNew })
      .eq('mason_id', masonId)
      .eq('last_updated_by', cleanLegacy)
  } catch {}
  try {
    await gameDb
      .from('blueprints')
      .update({ mason_id: cleanNew })
      .eq('mason_id', cleanLegacy)
  } catch {}
  try {
    await gameDb
      .from('nexus_assets')
      .update({ author_id: cleanNew })
      .eq('author_id', cleanLegacy)
  } catch {}
}

function normalizeOriginAndRepoPrefix(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    const parts = parsed.pathname.split('/').filter(Boolean)
    if ((host === 'github.com' || host === 'raw.githubusercontent.com') && parts.length >= 2) {
      return `github:${parts[0].toLowerCase()}/${parts[1].toLowerCase().replace(/\.git$/i, '')}`
    }
    if (host === 'gitlab.com' && parts.length >= 2) {
      return `gitlab:${parts[0].toLowerCase()}/${parts[1].toLowerCase().replace(/\.git$/i, '')}`
    }
    const dirPath = parts.slice(0, Math.max(0, parts.length - 1)).join('/').toLowerCase()
    return `${host}/${dirPath}`
  } catch {
    return null
  }
}

async function doesMasonHaveRecordedCatalogProofUrl(
  gameDb: any,
  masonId: string,
  proofUrl: string
): Promise<boolean> {
  let parsedProof: URL
  try {
    parsedProof = validatePublicHttpsUrl(proofUrl)
  } catch {
    return false
  }
  const lowerPath = parsedProof.pathname.toLowerCase()
  const isStaticEdgeManifestPath =
    lowerPath.endsWith('.sanctuary.manifest.json') ||
    lowerPath.endsWith('.sanctuary.catalog.json') ||
    lowerPath.endsWith('/sanctuary.manifest.json') ||
    lowerPath.endsWith('/sanctuary.catalog.json')

  const [{ data: masonRow }, { data: modRows }] = await Promise.all([
    gameDb
      .from('masons')
      .select('id, website_url')
      .eq('id', masonId)
      .maybeSingle(),
    gameDb
      .from('mods')
      .select('id, url, mod_versions(download_url)')
      .eq('mason_id', masonId)
      .limit(100),
  ])

  const recordedUrls = new Set<string>()
  if (masonRow?.website_url) recordedUrls.add(String(masonRow.website_url).trim())
  for (const m of modRows || []) {
    if (m?.url) recordedUrls.add(String(m.url).trim())
    if (Array.isArray(m?.mod_versions)) {
      for (const mv of m.mod_versions) {
        if (mv?.download_url) recordedUrls.add(String(mv.download_url).trim())
      }
    }
  }
  if (recordedUrls.size === 0) return false

  const normalizedProofFull = parsedProof.toString().replace(/\/+$/, '').toLowerCase()
  const rawFallback = deriveRawFallbackUrl(parsedProof)?.replace(/\/+$/, '').toLowerCase() || null
  const proofPrefix = normalizeOriginAndRepoPrefix(parsedProof.toString())

  for (const rec of recordedUrls) {
    if (!rec) continue
    try {
      const recParsed = new URL(rec)
      const recFull = recParsed.toString().replace(/\/+$/, '').toLowerCase()
      const recRaw = deriveRawFallbackUrl(recParsed)?.replace(/\/+$/, '').toLowerCase() || null
      if (
        recFull === normalizedProofFull ||
        (rawFallback && recFull === rawFallback) ||
        (recRaw && (recRaw === normalizedProofFull || recRaw === rawFallback))
      ) {
        return true
      }
      if (isStaticEdgeManifestPath && proofPrefix) {
        const recPrefix = normalizeOriginAndRepoPrefix(recParsed.toString())
        if (recPrefix && recPrefix === proofPrefix) {
          return true
        }
      }
    } catch {
      // Ignore malformed legacy URLs
    }
  }
  return false
}

export async function handleGetMyMasonApplicationState(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeProfile: any
  hubUsername?: string
  supabaseAdmin: any
}): Promise<any> {
  const { payload, game, gameDb, v_user_id, v_hub_user_id, callerSpokeProfile, hubUsername, supabaseAdmin } = ctx
  const hubUserId = v_hub_user_id || v_user_id
  const targetMasonId =
    payload?.target_mason_id && UUID_REGEX.test(String(payload.target_mason_id).trim())
      ? String(payload.target_mason_id).trim()
      : null

  const [{ data: appRows }, { data: linkedMason }, passkeyEnrolled, targetMasonRes] =
    await Promise.all([
      gameDb
        .from('mason_applications')
        .select('*')
        .eq('applicant_profile_id', v_user_id)
        .order('created_at', { ascending: false })
        .limit(5),
      gameDb
        .from('masons')
        .select('id, name, profile_id, is_verified')
        .eq('profile_id', v_user_id)
        .maybeSingle(),
      checkCallerHasHardwarePasskeyOrMfa(supabaseAdmin, hubUserId),
      targetMasonId
        ? gameDb
            .from('masons')
            .select('id, name, profile_id, is_verified, website_url, patreon_url')
            .eq('id', targetMasonId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ])

  const targetMasonData = targetMasonRes?.data || null
  const targetMasonIsOrphaned =
    targetMasonData?.profile_id && targetMasonData.profile_id !== v_user_id
      ? await isSpokeMasonProfileOrphaned(gameDb, String(targetMasonData.profile_id))
      : !targetMasonData?.profile_id

  const latestApp = Array.isArray(appRows) && appRows.length > 0 ? appRows[0] : null
  const defaultName =
    String(
      payload?.requested_mason_name ||
        targetMasonData?.name ||
        latestApp?.requested_mason_name ||
        callerSpokeProfile?.username ||
        ''
    ).trim()

  const challengeToken = await computeMasonVerificationChallengeToken({
    spokeId: String(game.id),
    applicantProfileId: v_user_id,
    requestedMasonName: defaultName || 'pending_creator',
  })

  return {
    ok: true,
    passkey_enrolled: passkeyEnrolled,
    linked_mason: linkedMason || null,
    target_mason: targetMasonData
      ? { ...targetMasonData, is_orphaned_severed: targetMasonIsOrphaned }
      : null,
    latest_application: latestApp,
    recent_applications: appRows || [],
    requested_mason_name: defaultName,
    challenge_token: challengeToken,
  }
}

export async function handleVerifyMasonProofUrl(ctx: {
  payload: any
  game: any
  v_user_id: string
}): Promise<any> {
  const { payload, game, v_user_id } = ctx
  const requestedName = String(payload?.requested_mason_name || '').trim()
  if (requestedName.length < 2) {
    throw new Error('Enter your Creator handle (at least 2 characters) before checking proof.')
  }
  const challengeToken = await computeMasonVerificationChallengeToken({
    spokeId: String(game.id),
    applicantProfileId: v_user_id,
    requestedMasonName: requestedName,
  })
  const checkRes = await verifyRemoteMasonChallengeUrl({
    proofUrl: String(payload?.proof_url || ''),
    challengeToken,
  })
  return {
    ok: true,
    challenge_token: challengeToken,
    ...checkRes,
  }
}

export async function handleSubmitMasonApplication(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeProfile: any
  hubUsername?: string
  isCallerBanned: boolean
  hubCloudPublishingRevoked?: boolean
  supabaseAdmin: any
}): Promise<any> {
  const {
    payload,
    game,
    gameDb,
    v_user_id,
    v_hub_user_id,
    callerSpokeProfile,
    hubUsername,
    isCallerBanned,
    hubCloudPublishingRevoked,
    supabaseAdmin,
  } = ctx
  const hubUserId = v_hub_user_id || v_user_id

  if (isCallerBanned || hubCloudPublishingRevoked || callerSpokeProfile?.is_comm_banned) {
    throw new Error('Forbidden: Restricted accounts cannot submit Verified Creator applications.')
  }

  const modeRaw = String(payload?.application_mode || 'new_creator').trim().toLowerCase()
  const applicationMode: MasonApplicationMode =
    modeRaw === 'claim_unlinked' ? 'claim_unlinked' : 'new_creator'

  const methodRaw = String(payload?.proof_method || 'manifest_or_repo').trim().toLowerCase()
  const proofMethod: MasonProofMethod =
    methodRaw === 'creator_bio'
      ? 'creator_bio'
      : methodRaw === 'sandbox_dna'
        ? 'sandbox_dna'
        : 'manifest_or_repo'

  if (applicationMode === 'claim_unlinked' && proofMethod === 'sandbox_dna') {
    throw new Error(
      'Claiming an existing unlinked Creator profile requires cryptographic URL or public creator bio verification.'
    )
  }

  if (!payload?.age_covenant_attested || !payload?.tier_policy_attested) {
    throw new Error('You must confirm the 18+ and Tier-0 / FCL Creator Covenants before submitting.')
  }

  const passkeyEnrolled = await checkCallerHasHardwarePasskeyOrMfa(supabaseAdmin, hubUserId)
  if (!passkeyEnrolled) {
    throw new Error(
      'Enroll a Zero-PII FIDO2 Hardware Passkey on your account before submitting your Verified Creator application.'
    )
  }

  // Ensure caller isn't already a Verified Mason on this Spoke
  const { data: existingOwnVerified } = await gameDb
    .from('masons')
    .select('id, name, is_verified')
    .eq('profile_id', v_user_id)
    .eq('is_verified', true)
    .maybeSingle()
  if (existingOwnVerified?.id) {
    throw new Error(`Your account is already verified as ${existingOwnVerified.name}.`)
  }

  let targetMasonId: string | null = null
  let targetMasonLegacyProfileId: string | null = null
  let targetMasonIsOrphaned = false
  let requestedMasonName = sanitizeZeroPiiCreatorText(payload?.requested_mason_name, 80)

  if (applicationMode === 'claim_unlinked') {
    const rawTargetId = String(payload?.target_mason_id || '').trim()
    if (!UUID_REGEX.test(rawTargetId)) {
      throw new Error('Select a valid unlinked Creator profile to claim.')
    }
    const { data: targetMason } = await gameDb
      .from('masons')
      .select('id, name, profile_id, is_verified')
      .eq('id', rawTargetId)
      .maybeSingle()
    if (!targetMason) {
      throw new Error('Target Creator profile was not found on this workspace.')
    }
    targetMasonLegacyProfileId = targetMason.profile_id ? String(targetMason.profile_id) : null
    if (targetMasonLegacyProfileId && targetMasonLegacyProfileId !== v_user_id) {
      targetMasonIsOrphaned = await isSpokeMasonProfileOrphaned(gameDb, targetMasonLegacyProfileId)
    } else {
      targetMasonIsOrphaned = !targetMasonLegacyProfileId
    }
    if (targetMason.is_verified && targetMasonLegacyProfileId && targetMasonLegacyProfileId !== v_user_id && !targetMasonIsOrphaned) {
      throw new Error('This Creator profile is already verified and linked to an active account.')
    }
    targetMasonId = String(targetMason.id)
    requestedMasonName = String(targetMason.name)
  } else {
    if (requestedMasonName.length < 2) {
      throw new Error('Creator handle must be at least 2 characters.')
    }
    const { data: conflictingMason } = await gameDb
      .from('masons')
      .select('id, name, profile_id, is_verified')
      .ilike('name', requestedMasonName)
      .maybeSingle()
    if (conflictingMason) {
      const conflictProfileId = conflictingMason.profile_id ? String(conflictingMason.profile_id) : null
      const conflictOrphaned =
        conflictProfileId && conflictProfileId !== v_user_id
          ? await isSpokeMasonProfileOrphaned(gameDb, conflictProfileId)
          : !conflictProfileId
      if (conflictingMason.is_verified && conflictProfileId && conflictProfileId !== v_user_id && !conflictOrphaned) {
        throw new Error(`"${conflictingMason.name}" is already a Verified Creator on this workspace.`)
      }
      if (!conflictProfileId || !conflictingMason.is_verified || conflictOrphaned) {
        throw new Error(
          `"${conflictingMason.name}" already exists as an unlinked or severed catalog Creator — switch to "Claim Existing Unlinked Creator" to claim it.`
        )
      }
    }
  }

  const challengeToken = await computeMasonVerificationChallengeToken({
    spokeId: String(game.id),
    applicantProfileId: v_user_id,
    requestedMasonName,
  })

  let proofUrl: string | null = null
  let portfolioUrl: string | null = null
  let artifactName: string | null = null
  let artifactDnaHash: string | null = null
  let proofCheckStatus: MasonProofCheckStatus = 'unchecked'
  let proofCheckDetail = ''
  let proofCheckedAt: string | null = null

  if (payload?.portfolio_url && String(payload.portfolio_url).trim()) {
    portfolioUrl = validatePublicHttpsUrl(payload.portfolio_url).toString()
  }

  if (proofMethod === 'manifest_or_repo' || proofMethod === 'creator_bio') {
    proofUrl = validatePublicHttpsUrl(payload?.proof_url).toString()
    const check = await verifyRemoteMasonChallengeUrl({
      proofUrl,
      challengeToken,
    })
    proofCheckStatus = check.proof_check_status
    proofCheckDetail = check.proof_check_detail
    proofCheckedAt = check.proof_checked_at

    if (proofMethod === 'manifest_or_repo' && proofCheckStatus === 'not_found') {
      throw new Error(
        `Challenge token ${challengeToken} was not found at ${proofUrl}. Publish the token to your manifest/repo URL (or switch to Public Creator Bio if your host blocks bots) and try again.`
      )
    }
  } else {
    // sandbox_dna (new_creator only)
    const cleanHash = String(payload?.artifact_dna_hash || '').trim().toLowerCase()
    if (!SHA256_HEX_REGEX.test(cleanHash)) {
      throw new Error('Select a local Sandbox creation with a valid 64-character SHA-256 DNA hash.')
    }
    artifactName = sanitizeZeroPiiCreatorText(payload?.artifact_name, 140) || 'Sandbox Creation'
    artifactDnaHash = cleanHash
    proofCheckStatus = 'dna_bound'
    proofCheckDetail = `Bound to authored Sandbox SHA-256 DNA (${cleanHash.slice(0, 12)}…${cleanHash.slice(-8)}).`
    proofCheckedAt = new Date().toISOString()
  }

  const creatorSummary = sanitizeZeroPiiCreatorText(payload?.creator_summary, 600)
  const applicantUsername =
    sanitizeZeroPiiCreatorText(
      callerSpokeProfile?.username || derivePairwiseSpokeDefaultUsername(v_user_id),
      64
    ) || null
  const nowIso = new Date().toISOString()

  const rowValues = {
    applicant_profile_id: v_user_id,
    applicant_username: applicantUsername,
    application_mode: applicationMode,
    target_mason_id: targetMasonId,
    requested_mason_name: requestedMasonName,
    proof_method: proofMethod,
    challenge_token: challengeToken,
    proof_url: proofUrl,
    portfolio_url: portfolioUrl,
    artifact_name: artifactName,
    artifact_dna_hash: artifactDnaHash,
    creator_summary: creatorSummary || null,
    passkey_verified: true,
    age_covenant_attested: true,
    tier_policy_attested: true,
    proof_check_status: proofCheckStatus,
    proof_check_detail: proofCheckDetail,
    proof_checked_at: proofCheckedAt,
    status: 'pending',
    updated_at: nowIso,
  }

  const { data: existingPending } = await gameDb
    .from('mason_applications')
    .select('id')
    .eq('applicant_profile_id', v_user_id)
    .eq('status', 'pending')
    .maybeSingle()

  let savedRow: any = null
  if (existingPending?.id) {
    const { data, error } = await gameDb
      .from('mason_applications')
      .update(rowValues)
      .eq('id', existingPending.id)
      .select('*')
      .single()
    if (error) throw error
    savedRow = data
  } else {
    // Ensure applicant has a Spoke profiles row for FK integrity
    if (!callerSpokeProfile?.id) {
      await gameDb
        .from('profiles')
        .upsert(
          {
            id: v_user_id,
            username: applicantUsername || `citizen_${v_user_id.slice(0, 8)}`,
            role: 'citizen',
          },
          { onConflict: 'id' }
        )
    }
    const { data, error } = await gameDb
      .from('mason_applications')
      .insert({ ...rowValues, created_at: nowIso })
      .select('*')
      .single()
    if (error) throw error
    savedRow = data
  }

  // Self-service severed/orphaned Creator relink when SRK1 is lost and Static Edge Manifest proof matches recorded catalog URL
  if (
    applicationMode === 'claim_unlinked' &&
    targetMasonId &&
    targetMasonIsOrphaned &&
    proofMethod === 'manifest_or_repo' &&
    proofCheckStatus === 'verified' &&
    proofUrl &&
    (await doesMasonHaveRecordedCatalogProofUrl(gameDb, targetMasonId, proofUrl))
  ) {
    await migrateOrphanedMasonChildRecords(
      gameDb,
      targetMasonId,
      targetMasonLegacyProfileId,
      v_user_id
    )
    await gameDb
      .from('masons')
      .update({
        profile_id: v_user_id,
        is_verified: true,
        ...(portfolioUrl ? { website_url: portfolioUrl } : {}),
      })
      .eq('id', targetMasonId)

    const currentRole = String(callerSpokeProfile?.role || 'citizen').trim().toLowerCase()
    if (!currentRole || currentRole === 'citizen') {
      await gameDb.from('profiles').update({ role: 'mason' }).eq('id', v_user_id)
    }

    const { data: autoApproved } = await gameDb
      .from('mason_applications')
      .update({
        status: 'approved',
        reviewed_by: v_user_id,
        reviewed_at: nowIso,
        approved_mason_id: targetMasonId,
        review_notes:
          'Self-service severed Creator relink verified via live Static Edge Manifest challenge token.',
        updated_at: nowIso,
      })
      .eq('id', savedRow.id)
      .select('*')
      .single()
    if (autoApproved) savedRow = autoApproved

    await writeDualAuditLog({
      supabaseAdmin: undefined,
      gameDb,
      gameId: game.id,
      spokeActorId: v_user_id,
      actorRole: 'mason',
      action: 'MASON_SEVERED_MANIFEST_RELINK_APPROVED',
      targetType: 'mason',
      targetId: targetMasonId,
      details: {
        application_id: savedRow?.id || null,
        requested_mason_name: requestedMasonName,
        proof_method: proofMethod,
      },
    })

    return {
      ok: true,
      auto_relinked: true,
      approved_mason_id: targetMasonId,
      application: savedRow,
    }
  }

  return {
    ok: true,
    application: savedRow,
  }
}

export async function handleWithdrawMasonApplication(ctx: {
  payload: any
  gameDb: any
  v_user_id: string
}): Promise<any> {
  const { payload, gameDb, v_user_id } = ctx
  const appId = String(payload?.application_id || '').trim()
  let q = gameDb
    .from('mason_applications')
    .update({
      status: 'withdrawn',
      updated_at: new Date().toISOString(),
    })
    .eq('applicant_profile_id', v_user_id)
    .eq('status', 'pending')
  if (UUID_REGEX.test(appId)) {
    q = q.eq('id', appId)
  }
  const { data, error } = await q.select('*')
  if (error) throw error
  return { ok: true, withdrawn: Array.isArray(data) ? data.length : 0 }
}

export async function handleListSpokeMasonApplications(ctx: {
  gameDb: any
  callerSpokeRole: string
  callerRoleScopes: string[] | null
  isFoundryTestNodeKeeper: boolean
}): Promise<any> {
  const { gameDb, callerSpokeRole, callerRoleScopes, isFoundryTestNodeKeeper } = ctx
  const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
  const isAuthorized =
    isFoundryTestNodeKeeper ||
    cleanRole === 'wayfinder' ||
    cleanRole === 'admin' ||
    (cleanRole === 'oversight' &&
      hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper))

  if (!isAuthorized) {
    throw new Error('Forbidden: Oversight (Identities) or Wayfinder clearance is required.')
  }

  const { data: apps, error } = await gameDb
    .from('mason_applications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) throw error

  const rows = Array.isArray(apps) ? apps : []
  const targetMasonIds = Array.from(
    new Set(rows.map((r: any) => r.target_mason_id).filter((id: any) => UUID_REGEX.test(String(id || ''))))
  )

  const modCountByMasonId: Record<string, number> = {}
  const targetMasonById: Record<string, any> = {}

  if (targetMasonIds.length > 0) {
    const [{ data: targetMasons }, { data: targetMods }] = await Promise.all([
      gameDb
        .from('masons')
        .select('id, name, profile_id, is_verified, website_url, patreon_url')
        .in('id', targetMasonIds),
      gameDb.from('mods').select('id, mason_id').in('mason_id', targetMasonIds),
    ])
    for (const m of targetMasons || []) {
      targetMasonById[String(m.id)] = m
    }
    for (const mod of targetMods || []) {
      const mid = String(mod.mason_id || '')
      if (mid) modCountByMasonId[mid] = (modCountByMasonId[mid] || 0) + 1
    }
  }

  const enriched = rows.map((r: any) => {
    const tId = r.target_mason_id ? String(r.target_mason_id) : ''
    return {
      ...r,
      target_mason_mod_count: tId ? modCountByMasonId[tId] || 0 : 0,
      target_mason_record: tId ? targetMasonById[tId] || null : null,
    }
  })

  return {
    ok: true,
    applications: enriched,
  }
}

export async function handleReviewSpokeMasonApplication(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeRole: string
  callerRoleScopes: string[] | null
  isFoundryTestNodeKeeper: boolean
  supabaseAdmin: any
}): Promise<any> {
  const {
    payload,
    game,
    gameDb,
    v_user_id,
    v_hub_user_id,
    callerSpokeRole,
    callerRoleScopes,
    isFoundryTestNodeKeeper,
    supabaseAdmin,
  } = ctx
  const hubActorId = v_hub_user_id || v_user_id

  const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
  const isAuthorized =
    isFoundryTestNodeKeeper ||
    cleanRole === 'wayfinder' ||
    cleanRole === 'admin' ||
    (cleanRole === 'oversight' &&
      hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper))

  if (!isAuthorized) {
    throw new Error('Forbidden: Oversight (Identities) or Wayfinder clearance is required.')
  }

  const appId = String(payload?.application_id || '').trim()
  if (!UUID_REGEX.test(appId)) {
    throw new Error('Valid application_id is required.')
  }

  const decision = String(payload?.decision || '').trim().toLowerCase()
  if (!['approve', 'reject', 'recheck_proof'].includes(decision)) {
    throw new Error('Decision must be approve, reject, or recheck_proof.')
  }

  const { data: appRow, error: appErr } = await gameDb
    .from('mason_applications')
    .select('*')
    .eq('id', appId)
    .maybeSingle()
  if (appErr || !appRow) {
    throw new Error('Creator verification application was not found.')
  }

  if (decision === 'recheck_proof') {
    if (!appRow.proof_url) {
      throw new Error('This application uses Sandbox Artifact DNA proof rather than a remote URL.')
    }
    const check = await verifyRemoteMasonChallengeUrl({
      proofUrl: String(appRow.proof_url),
      challengeToken: String(appRow.challenge_token),
    })
    const { data: updated, error: updErr } = await gameDb
      .from('mason_applications')
      .update({
        ...check,
        updated_at: new Date().toISOString(),
      })
      .eq('id', appId)
      .select('*')
      .single()
    if (updErr) throw updErr
    return { ok: true, application: updated }
  }

  if (appRow.status !== 'pending') {
    throw new Error(`Application has already been ${appRow.status}.`)
  }

  const reviewNotes = sanitizeZeroPiiCreatorText(payload?.review_notes, 500)
  const nowIso = new Date().toISOString()

  if (decision === 'reject') {
    if (reviewNotes.length < 3) {
      throw new Error('Provide a brief feedback reason so the applicant knows what to fix.')
    }
    const { data: rejectedRow, error: rejErr } = await gameDb
      .from('mason_applications')
      .update({
        status: 'rejected',
        reviewed_by: v_user_id,
        reviewed_at: nowIso,
        review_notes: reviewNotes,
        updated_at: nowIso,
      })
      .eq('id', appId)
      .select('*')
      .single()
    if (rejErr) throw rejErr

    try {
      await gameDb.from('notifications').insert({
        user_id: appRow.applicant_profile_id,
        title: `Verified Creator Review Update (${appRow.requested_mason_name})`,
        message: reviewNotes,
        category: 'system',
        is_read: false,
      })
    } catch {}

    await writeDualAuditLog({
      supabaseAdmin: undefined,
      gameDb,
      gameId: game.id,
      spokeActorId: v_user_id,
      actorRole: callerSpokeRole || 'oversight',
      action: 'MASON_APPLICATION_REJECTED',
      targetType: 'mason_application',
      targetId: appId,
      details: {
        requested_mason_name: appRow.requested_mason_name,
        application_mode: appRow.application_mode,
        proof_method: appRow.proof_method,
        review_notes: reviewNotes,
      },
    })

    return { ok: true, application: rejectedRow }
  }

  // decision === 'approve'
  if (appRow.applicant_profile_id === v_user_id && !isFoundryTestNodeKeeper) {
    throw new Error('Self-approval is prohibited — another Oversight or Wayfinder reviewer must approve.')
  }

  const applicantId = String(appRow.applicant_profile_id)
  let approvedMasonId: string | null = null
  const overrideName =
    sanitizeZeroPiiCreatorText(payload?.approved_mason_name, 80) ||
    String(appRow.requested_mason_name)

  // Check if applicant already has an unverified masons row
  const { data: existingByProfile } = await gameDb
    .from('masons')
    .select('*')
    .eq('profile_id', applicantId)
    .maybeSingle()

  if (appRow.application_mode === 'claim_unlinked' && appRow.target_mason_id) {
    const { data: targetMason } = await gameDb
      .from('masons')
      .select('*')
      .eq('id', appRow.target_mason_id)
      .maybeSingle()
    if (!targetMason) {
      throw new Error('Target unlinked Creator record no longer exists.')
    }
    const targetPrevProfileId = targetMason.profile_id ? String(targetMason.profile_id) : null
    const targetIsOrphaned =
      targetPrevProfileId && targetPrevProfileId !== applicantId
        ? await isSpokeMasonProfileOrphaned(gameDb, targetPrevProfileId)
        : true
    if (targetMason.is_verified && targetPrevProfileId && targetPrevProfileId !== applicantId && !targetIsOrphaned) {
      throw new Error('Target Creator record was already linked to another verified account.')
    }
    if (targetPrevProfileId && targetPrevProfileId !== applicantId) {
      await migrateOrphanedMasonChildRecords(gameDb, String(targetMason.id), targetPrevProfileId, applicantId)
    }
    const updatePatch: Record<string, any> = {
      profile_id: applicantId,
      is_verified: true,
    }
    if (!targetMason.website_url && appRow.portfolio_url) {
      updatePatch.website_url = appRow.portfolio_url
    }
    const { data: linkedRow, error: linkErr } = await gameDb
      .from('masons')
      .update(updatePatch)
      .eq('id', targetMason.id)
      .select('*')
      .single()
    if (linkErr) throw linkErr
    approvedMasonId = String(linkedRow.id)
  } else if (existingByProfile?.id) {
    const updatePatch: Record<string, any> = {
      name: overrideName,
      is_verified: true,
    }
    if (!existingByProfile.website_url && appRow.portfolio_url) {
      updatePatch.website_url = appRow.portfolio_url
    }
    const { data: updatedMason, error: updMasonErr } = await gameDb
      .from('masons')
      .update(updatePatch)
      .eq('id', existingByProfile.id)
      .select('*')
      .single()
    if (updMasonErr) throw updMasonErr
    approvedMasonId = String(updatedMason.id)
  } else {
    // Check if an unlinked masons row with the exact name exists
    const { data: sameNameMason } = await gameDb
      .from('masons')
      .select('*')
      .ilike('name', overrideName)
      .maybeSingle()

    if (sameNameMason) {
      const samePrevProfileId = sameNameMason.profile_id ? String(sameNameMason.profile_id) : null
      const sameIsOrphaned =
        samePrevProfileId && samePrevProfileId !== applicantId
          ? await isSpokeMasonProfileOrphaned(gameDb, samePrevProfileId)
          : true
      if (samePrevProfileId && samePrevProfileId !== applicantId && sameNameMason.is_verified && !sameIsOrphaned) {
        throw new Error(`Creator handle "${sameNameMason.name}" is already claimed by another verified account.`)
      }
      if (samePrevProfileId && samePrevProfileId !== applicantId) {
        await migrateOrphanedMasonChildRecords(gameDb, String(sameNameMason.id), samePrevProfileId, applicantId)
      }
      const { data: claimedMason, error: claimErr } = await gameDb
        .from('masons')
        .update({
          profile_id: applicantId,
          is_verified: true,
          website_url: sameNameMason.website_url || appRow.portfolio_url || null,
        })
        .eq('id', sameNameMason.id)
        .select('*')
        .single()
      if (claimErr) throw claimErr
      approvedMasonId = String(claimedMason.id)
    } else {
      const { data: createdMason, error: createErr } = await gameDb
        .from('masons')
        .insert({
          name: overrideName,
          profile_id: applicantId,
          is_verified: true,
          website_url: appRow.portfolio_url || null,
        })
        .select('*')
        .single()
      if (createErr) throw createErr
      approvedMasonId = String(createdMason.id)
    }
  }

  // Promote Citizen -> Mason on Spoke profile without ever downgrading staff roles
  const { data: applicantProf } = await gameDb
    .from('profiles')
    .select('id, role')
    .eq('id', applicantId)
    .maybeSingle()
  const currentApplicantRole = String(applicantProf?.role || 'citizen').trim().toLowerCase()
  if (!applicantProf) {
    await gameDb.from('profiles').insert({
      id: applicantId,
      username: appRow.applicant_username || overrideName,
      role: 'mason',
    })
  } else if (!currentApplicantRole || currentApplicantRole === 'citizen') {
    await gameDb.from('profiles').update({ role: 'mason' }).eq('id', applicantId)
  }

  const { data: approvedAppRow, error: finalErr } = await gameDb
    .from('mason_applications')
    .update({
      status: 'approved',
      reviewed_by: v_user_id,
      reviewed_at: nowIso,
      review_notes: reviewNotes || 'Verified Zero-PII ownership proof approved.',
      approved_mason_id: approvedMasonId,
      updated_at: nowIso,
    })
    .eq('id', appId)
    .select('*')
    .single()
  if (finalErr) throw finalErr

  try {
    await gameDb.from('notifications').insert({
      user_id: applicantId,
      title: `Verified Creator Approved (${overrideName})`,
      message:
        reviewNotes ||
        `Your Verified Creator clearance for ${overrideName} is now active in Workshop!`,
      category: 'system',
      is_read: false,
    })
  } catch {}

  await writeDualAuditLog({
    supabaseAdmin: undefined,
    gameDb,
    gameId: game.id,
    spokeActorId: v_user_id,
    actorRole: callerSpokeRole || 'oversight',
    action: 'MASON_APPLICATION_APPROVED',
    targetType: 'mason',
    targetId: approvedMasonId || appId,
    details: {
      application_id: appId,
      approved_mason_name: overrideName,
      application_mode: appRow.application_mode,
      proof_method: appRow.proof_method,
      proof_check_status: appRow.proof_check_status,
      review_notes: reviewNotes || null,
    },
  })

  return {
    ok: true,
    application: approvedAppRow,
    approved_mason_id: approvedMasonId,
  }
}

export async function handleClaimSeveredMasonFallback(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeProfile: any
  hubUsername?: string
  isCallerBanned: boolean
  hubCloudPublishingRevoked?: boolean
  supabaseAdmin: any
}): Promise<any> {
  const {
    payload,
    game,
    gameDb,
    v_user_id,
    v_hub_user_id,
    callerSpokeProfile,
    hubUsername,
    isCallerBanned,
    hubCloudPublishingRevoked,
    supabaseAdmin,
  } = ctx
  const hubUserId = v_hub_user_id || v_user_id

  if (isCallerBanned || hubCloudPublishingRevoked || callerSpokeProfile?.is_comm_banned) {
    throw new Error('Forbidden: Restricted accounts cannot claim severed Creator profiles.')
  }

  const targetMasonId = String(payload?.target_mason_id || payload?.mason_id || '').trim()
  if (!UUID_REGEX.test(targetMasonId)) {
    throw new Error('Valid target_mason_id UUID is required.')
  }

  const { data: targetMason, error: masonErr } = await gameDb
    .from('masons')
    .select('id, name, profile_id, is_verified, website_url')
    .eq('id', targetMasonId)
    .maybeSingle()
  if (masonErr || !targetMason) {
    throw new Error('Target Creator profile was not found on this workspace.')
  }

  const legacyProfileId = targetMason.profile_id ? String(targetMason.profile_id) : null
  if (legacyProfileId === v_user_id && targetMason.is_verified) {
    return {
      ok: true,
      already_linked: true,
      mason_id: targetMasonId,
      mason_name: targetMason.name,
    }
  }

  const isOrphaned = legacyProfileId
    ? await isSpokeMasonProfileOrphaned(gameDb, legacyProfileId)
    : true
  if (!isOrphaned) {
    throw new Error('This Creator profile is linked to an active local user account and is not orphaned.')
  }

  const rawMethod = String(payload?.proof_method || '').trim().toLowerCase()
  let verifiedMethod: 'manifest_or_repo' | 'ed25519_lineage'
  let verifiedProofDetail = ''

  if (rawMethod === 'ed25519_lineage' || payload?.public_key_b64) {
    verifiedMethod = 'ed25519_lineage'
    const publicKeyB64 = String(payload?.public_key_b64 || '').trim()
    const attestationSigB64 = String(payload?.attestation_sig_b64 || '').trim()

    const [{ data: activeKey }, { data: pinnedMod }] = await Promise.all([
      gameDb
        .from('mason_signing_keys')
        .select('id, public_key_b64')
        .eq('mason_id', targetMasonId)
        .eq('public_key_b64', publicKeyB64)
        .is('revoked_at', null)
        .maybeSingle(),
      gameDb
        .from('mods')
        .select('id')
        .eq('mason_id', targetMasonId)
        .eq('lineage_root_pubkey', publicKeyB64)
        .limit(1)
        .maybeSingle(),
    ])
    if (!activeKey?.id && !pinnedMod?.id) {
      throw new Error(
        'Provided Ed25519 public key is not recorded as an active lineage key for this Creator profile.'
      )
    }

    const { keyFingerprint } = await verifyEd25519KeyAttestationSignature({
      publicKeyB64,
      signatureB64: attestationSigB64,
      masonId: targetMasonId,
      userId: v_user_id,
      acceptedUserIds: hubUserId !== v_user_id ? [hubUserId] : [],
    })
    verifiedProofDetail = `Ed25519 lineage key attestation (${keyFingerprint.slice(0, 12)})`
  } else {
    verifiedMethod = 'manifest_or_repo'
    const proofUrl = validatePublicHttpsUrl(payload?.proof_url).toString()
    const matchesCatalog = await doesMasonHaveRecordedCatalogProofUrl(
      gameDb,
      targetMasonId,
      proofUrl
    )
    if (!matchesCatalog) {
      throw new Error(
        'Proof URL must match a recorded Static Edge Manifest (.sanctuary.manifest.json / .sanctuary.catalog.json) or repository URL on this Creator catalog.'
      )
    }
    const challengeToken = await computeMasonVerificationChallengeToken({
      spokeId: String(game.id),
      applicantProfileId: v_user_id,
      requestedMasonName: String(targetMason.name),
    })
    const check = await verifyRemoteMasonChallengeUrl({
      proofUrl,
      challengeToken,
    })
    if (check.proof_check_status !== 'verified') {
      throw new Error(check.proof_check_detail || 'Static Edge Manifest challenge token was not found.')
    }
    verifiedProofDetail = check.proof_check_detail
  }

  // Ensure caller has a Spoke profile row before migrating
  if (!callerSpokeProfile?.id) {
    await gameDb.from('profiles').upsert(
      {
        id: v_user_id,
        username:
          sanitizeZeroPiiCreatorText(targetMason.name, 64) ||
          derivePairwiseSpokeDefaultUsername(v_user_id),
        role: 'mason',
      },
      { onConflict: 'id' }
    )
  }

  await migrateOrphanedMasonChildRecords(gameDb, targetMasonId, legacyProfileId, v_user_id)

  const { error: updErr } = await gameDb
    .from('masons')
    .update({
      profile_id: v_user_id,
      is_verified: true,
    })
    .eq('id', targetMasonId)
  if (updErr) throw updErr

  const currentRole = String(callerSpokeProfile?.role || 'citizen').trim().toLowerCase()
  if (!currentRole || currentRole === 'citizen') {
    await gameDb.from('profiles').update({ role: 'mason' }).eq('id', v_user_id)
  }

  await writeDualAuditLog({
    supabaseAdmin: undefined,
    gameDb,
    gameId: game.id,
    spokeActorId: v_user_id,
    actorRole: 'mason',
    action: 'MASON_SEVERED_FALLBACK_RELINKED',
    targetType: 'mason',
    targetId: targetMasonId,
    details: {
      mason_name: targetMason.name,
      proof_method: verifiedMethod,
      proof_detail: verifiedProofDetail,
    },
  })

  return {
    ok: true,
    relinked: true,
    mason_id: targetMasonId,
    mason_name: targetMason.name,
    proof_method: verifiedMethod,
    proof_detail: verifiedProofDetail,
  }
}
