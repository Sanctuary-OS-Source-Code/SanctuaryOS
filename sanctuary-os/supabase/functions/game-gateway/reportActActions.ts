/// <reference path="../deno.d.ts" />
import {
  UUID_REGEX,
  b64UrlToBytes,
  bytesToB64Url,
  createSpokeClient,
  getMasterKeyRing,
} from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { writeSafeAuditLog } from './gatewayAuditLogger.ts'
import {
  derivePairwiseSpokeUserId,
  resolveHubUserIdFromSpokeProfile,
  selectSpokeProfilesViaGateway,
} from './pairwiseSpokeIdentity.ts'
import {
  assertNoOfflinePrivateKeyInPayload,
  enforceHubAssetTakedown,
  enforceNonModSpokeUgcTakedown,
  isOfflineAsymEnvelope,
  trySealWithOfflinePublicKey,
} from './statutoryHelpers.ts'

const SHA256_REGEX = /^[0-9a-f]{64}$/i
const BLUEPRINT_CODE_REGEX = /^[A-Za-z0-9_-]{4,64}$/
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const VALID_REPORT_ACT_CATEGORIES = new Set([
  'csam_2258a',
  'child_trafficking',
  'minor_enticement_coercion',
  'fosta_sesta',
])

function normalizeIdentifiers(raw: unknown): string[] {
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

// Red-Team HIGH-01: forensic sealing derives ONLY from the dedicated `SPOKE_VAULT_MASTER_KEY` ring (+ rotation
// `SPOKE_VAULT_PREVIOUS_KEYS`). The former unsalted SHA-256(`SUPABASE_SERVICE_ROLE_KEY`) `srk1` fallback was removed:
// it collapsed split custody onto a rotatable auth credential and would orphan 1-year vaults on key rotation.
async function resolveReportActKeyRing(): Promise<Array<{ kid: string; key: Uint8Array }>> {
  let ring: Array<{ kid: string; key: Uint8Array }> = []
  try {
    ring = getMasterKeyRing()
  } catch {
    ring = []
  }
  if (ring.length === 0) {
    throw new Error('Server configuration missing REPORT Act forensic sealing key material (SPOKE_VAULT_MASTER_KEY)')
  }
  return ring
}

async function deriveReportActAesKey(masterKeyBytes: Uint8Array, preservationId: string) {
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
      salt: encoder.encode(preservationId) as BufferSource,
      info: encoder.encode('sanctuary-os/report-act-2258a-vault/v1') as BufferSource,
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function sealReportActForensicCapsule(
  forensicObj: Record<string, any>,
  preservationId: string,
  supabaseAdmin?: any
): Promise<{ sealed: string; capsuleSha256: string }> {
  const serialized = JSON.stringify(forensicObj)
  const capsuleSha256 = await sha256Hex(serialized)
  const offlineSealed = await trySealWithOfflinePublicKey(
    forensicObj,
    `report_act:${preservationId}`,
    supabaseAdmin
  )
  if (offlineSealed) {
    return { sealed: offlineSealed, capsuleSha256 }
  }

  const ring = await resolveReportActKeyRing()
  const active = ring[0]
  const aesKey = await deriveReportActAesKey(active.key, preservationId)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const aad = encoder.encode(`report_act:${preservationId}`) as BufferSource
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad },
    aesKey,
    encoder.encode(serialized) as BufferSource
  )
  const sealed = `enc:rep1:${active.kid}:${bytesToB64Url(iv)}:${bytesToB64Url(new Uint8Array(ctBuf))}`
  return { sealed, capsuleSha256 }
}

export async function openReportActForensicCapsule(
  sealed: string,
  preservationId: string
): Promise<Record<string, any> | null> {
  if (!sealed) return null
  // Red-Team MED-01: offline-sealed capsules are never decrypted server-side (local browser unseal only).
  if (isOfflineAsymEnvelope(sealed)) return null
  if (!sealed.startsWith('enc:rep1:')) return null
  const parts = sealed.split(':')
  if (parts.length !== 5) return null
  const [, , kid, ivB64, ctB64] = parts
  try {
    const ring = await resolveReportActKeyRing()
    const ordered = [
      ...ring.filter((entry) => entry.kid === kid),
      ...ring.filter((entry) => entry.kid !== kid),
    ]
    const iv = b64UrlToBytes(ivB64)
    const ct = b64UrlToBytes(ctB64)
    const aad = encoder.encode(`report_act:${preservationId}`) as BufferSource
    for (const entry of ordered) {
      try {
        const aesKey = await deriveReportActAesKey(entry.key, preservationId)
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

async function propagateGlobalSuspectLockdown(params: {
  supabaseAdmin: any
  suspectUserId: string
  reason: string
}) {
  const { supabaseAdmin, suspectUserId, reason } = params
  if (!UUID_REGEX.test(suspectUserId)) return

  await supabaseAdmin
    .from('profiles')
    .update({
      is_banned: true,
      blacklist_reason: reason,
      cloud_publishing_revoked: true,
      cloud_publishing_revoked_reason: reason,
    })
    .eq('id', suspectUserId)

  try {
    const [{ data: allGames }, { data: allSecrets }] = await Promise.all([
      supabaseAdmin
        .from('sanctuary_games')
        .select('id, schema_id, supabase_url, supabase_anon_key')
        .eq('is_active', true),
      supabaseAdmin.rpc('internal_list_spoke_credentials'),
    ])
    const validIds = (allGames || []).map((g: any) => String(g.id)).filter(Boolean)
    for (const gid of validIds) {
      try {
        const resolved = await resolveGameWithServiceKey(supabaseAdmin, gid)
        if (!resolved?.game?.supabase_url || !resolved?.serviceKey) continue
        const spokeDb = createSpokeClient(
          resolved.game.supabase_url,
          resolved.game.supabase_anon_key || '',
          resolved.serviceKey
        )
        const pairwiseSpokeId = await derivePairwiseSpokeUserId(gid, suspectUserId).catch(() => null)
        if (!pairwiseSpokeId) continue
        await spokeDb
          .from('profiles')
          .update({
            is_banned: true,
            blacklist_reason: reason,
            cloud_publishing_revoked: true,
          })
          .eq('id', pairwiseSpokeId)
        await spokeDb
          .from('masons')
          .update({ is_verified: false })
          .eq('profile_id', pairwiseSpokeId)
      } catch {
        // Best-effort per-Spoke suspect lockdown
      }
    }
    void allSecrets
  } catch {
    // Best-effort cross-spoke propagation
  }
}

export async function executeReportActLockdownAndPreservation(params: {
  supabaseAdmin: any
  targetScope: 'hub' | 'spoke'
  targetSpokeId: string | null
  rawIdentifiers: unknown
  reportCategory?: string | null
  intakeChannel: 'direct_contact' | 'spoke_oversight_escalation' | 'keeper_detection'
  workDescription?: string | null
  workUrl?: string | null
  reporterContact?: Record<string, any> | null
  escalatedByUserId?: string | null
  isStaffVerifiedEscalation: boolean
  sourceNoticeId?: string | null
}) {
  const {
    supabaseAdmin,
    targetScope,
    targetSpokeId,
    rawIdentifiers,
    reportCategory: rawCategory,
    intakeChannel,
    workDescription,
    workUrl,
    reporterContact,
    escalatedByUserId,
    isStaffVerifiedEscalation,
    sourceNoticeId,
  } = params

  const cleanCategory = VALID_REPORT_ACT_CATEGORIES.has(String(rawCategory || '').trim().toLowerCase())
    ? String(rawCategory).trim().toLowerCase()
    : 'csam_2258a'
  const identifiers = normalizeIdentifiers(rawIdentifiers)
  if (identifiers.length === 0 && !workUrl) {
    throw new Error('18 U.S.C. § 2258A: Target identifier(s) or exact URL required for REPORT Act preservation.')
  }

  const preservationId = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  const preserveUntilIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()

  let spokeName = 'Sanctuary OS (Keepers Core)'
  const preservedHashes = new Set<string>(
    identifiers.filter((tok) => SHA256_REGEX.test(tok)).map((h) => h.toLowerCase())
  )
  const expandedIdentifiers = new Set<string>(identifiers)
  let suspectProfileId: string | null = null
  let suspectSpokeProfileId: string | null = null
  let activeSpokeDbForLockdown: any = null
  const commingledEvidence: Record<string, any> = {
    captured_at: nowIso,
    statutory_authority: '18 U.S.C. § 2258A(h) (REPORT Act, Pub. L. 118-59 — 1-Year Mandatory Preservation)',
    intake_channel: intakeChannel,
    report_category: cleanCategory,
    reported_identifiers: identifiers,
    reported_url: workUrl || null,
    report_narrative: workDescription || null,
    reporter_contact: reporterContact || null,
    matched_artifacts: [] as any[],
    matched_blueprints: [] as any[],
    matched_collections: [] as any[],
    commingled_account_context: null as any,
  }

  if (targetScope === 'spoke' && targetSpokeId && UUID_REGEX.test(targetSpokeId)) {
    const resolved = await resolveGameWithServiceKey(supabaseAdmin, targetSpokeId)
    if (resolved?.game && resolved?.serviceKey) {
      spokeName = resolved.game.name || resolved.game.schema_id || 'Partner Spoke'
      const spokeDb = createSpokeClient(
        resolved.game.supabase_url,
        resolved.game.supabase_anon_key || '',
        resolved.serviceKey
      )
      activeSpokeDbForLockdown = spokeDb

      // Extract any UUIDs, SHA-256 hashes, or path slugs from direct URLs too
      const urlInputs = [
        ...identifiers.filter((t) => /^https?:\/\//i.test(t)),
        ...(workUrl && /^https?:\/\//i.test(workUrl) ? [workUrl] : []),
      ]
      const extractedSlugs: string[] = []
      for (const rawU of urlInputs) {
        for (const m of rawU.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) {
          identifiers.push(m[0])
        }
        for (const h of rawU.matchAll(/\b[0-9a-f]{64}\b/gi)) {
          preservedHashes.add(h[0].toLowerCase())
        }
        try {
          const parsed = new URL(rawU)
          const seg = parsed.pathname.split('/').filter(Boolean).pop()
          if (seg && seg.length >= 3 && !UUID_REGEX.test(seg) && !SHA256_REGEX.test(seg)) {
            extractedSlugs.push(decodeURIComponent(seg).toLowerCase())
          }
        } catch {
          // ignore malformed URL
        }
      }

      const uuidTokens = Array.from(new Set(identifiers.filter((t) => UUID_REGEX.test(t))))
      const hashTokens = Array.from(preservedHashes)
      const codeTokens = identifiers.filter(
        (t) => !UUID_REGEX.test(t) && !SHA256_REGEX.test(t) && BLUEPRINT_CODE_REGEX.test(t)
      )

      const modIdSet = new Set<string>(uuidTokens)
      if (extractedSlugs.length > 0 || urlInputs.length > 0) {
        if (extractedSlugs.length > 0) {
          const { data: slugMods } = await spokeDb
            .from('mods')
            .select('id')
            .in('slug', Array.from(new Set(extractedSlugs)))
            .limit(10)
          for (const sm of slugMods || []) {
            if (sm?.id) modIdSet.add(String(sm.id))
          }
        }
        if (urlInputs.length > 0) {
          const { data: urlMods } = await spokeDb
            .from('mods')
            .select('id')
            .in('url', Array.from(new Set(urlInputs)))
            .limit(10)
          for (const um of urlMods || []) {
            if (um?.id) modIdSet.add(String(um.id))
          }
        }
      }
      if (hashTokens.length > 0) {
        const { data: hashVers } = await spokeDb
          .from('mod_versions')
          .select('mod_id, dna_hash')
          .in('dna_hash', hashTokens)
        for (const v of hashVers || []) {
          if (v?.mod_id) modIdSet.add(String(v.mod_id))
          if (v?.dna_hash) preservedHashes.add(String(v.dna_hash).toLowerCase())
        }
      }

      // Sweep linked suite / twin siblings so commingled multi-module packages are locked & preserved together
      if (modIdSet.size > 0) {
        const seedIds = Array.from(modIdSet)
        const [{ data: relParents }, { data: relChildren }] = await Promise.all([
          spokeDb
            .from('mod_relationships')
            .select('parent_id, child_id, relationship_type')
            .in('parent_id', seedIds)
            .in('relationship_type', ['twin', 'set_item', 'flavor', 'addon', 'beta']),
          spokeDb
            .from('mod_relationships')
            .select('parent_id, child_id, relationship_type')
            .in('child_id', seedIds)
            .in('relationship_type', ['twin', 'set_item', 'flavor', 'addon', 'beta']),
        ])
        for (const r of [...(relParents || []), ...(relChildren || [])]) {
          if (r?.parent_id) modIdSet.add(String(r.parent_id))
          if (r?.child_id) modIdSet.add(String(r.child_id))
        }
      }

      const allModIds = Array.from(modIdSet)
      const masonIds = new Set<string>()
      if (allModIds.length > 0) {
        const { data: modRows } = await spokeDb
          .from('mods')
          .select('*, mod_versions(*)')
          .in('id', allModIds)
        for (const m of modRows || []) {
          expandedIdentifiers.add(String(m.id))
          if (m?.mason_id && UUID_REGEX.test(String(m.mason_id))) masonIds.add(String(m.mason_id))
          if (Array.isArray(m?.mod_versions)) {
            for (const mv of m.mod_versions) {
              if (mv?.dna_hash) preservedHashes.add(String(mv.dna_hash).toLowerCase())
            }
          }
          commingledEvidence.matched_artifacts.push(m)
        }

        // Staff-verified escalations engage immediate Tier 7 lockdown; unauthenticated public submissions
        // soft-hide under `has_pending_flag = true` pending urgent Keeper verification to prevent anonymous DoS/probing.
        await spokeDb
          .from('mods')
          .update(
            isStaffVerifiedEscalation
              ? {
                  compliance_tier: 7,
                  status: 'blacklisted',
                  has_pending_flag: false,
                  status_reason: 'Removed for Terms of Service Violation',
                }
              : {
                  has_pending_flag: true,
                  status: 'pending',
                  status_reason: 'Pending Compliance Verification',
                }
          )
          .in('id', allModIds)
      }

      if (uuidTokens.length > 0) {
        const { data: colRows } = await spokeDb
          .from('collections')
          .select('*')
          .in('id', uuidTokens)
        if (Array.isArray(colRows) && colRows.length > 0) {
          for (const c of colRows) {
            if (c?.mason_id && UUID_REGEX.test(String(c.mason_id))) masonIds.add(String(c.mason_id))
            commingledEvidence.matched_collections.push(c)
          }
          await spokeDb
            .from('collections')
            .update(
              isStaffVerifiedEscalation
                ? { compliance_tier: 7, has_pending_flag: false }
                : { has_pending_flag: true }
            )
            .in(
              'id',
              colRows.map((c: any) => c.id)
            )
        }
      }

      if (codeTokens.length > 0 || uuidTokens.length > 0) {
        const { data: bpRows } = codeTokens.length > 0
          ? await spokeDb.from('blueprints').select('*').in('code', codeTokens)
          : { data: [] as any[] }
        if (Array.isArray(bpRows) && bpRows.length > 0) {
          for (const bp of bpRows) {
            if (bp?.mason_id && UUID_REGEX.test(String(bp.mason_id))) {
              masonIds.add(String(bp.mason_id))
            }
            if (Array.isArray(bp?.artifacts)) {
              for (const art of bp.artifacts) {
                const h = String(art?.dna_hash || art?.hash || '').trim().toLowerCase()
                if (SHA256_REGEX.test(h)) preservedHashes.add(h)
              }
            }
            commingledEvidence.matched_blueprints.push(bp)
          }
          await spokeDb
            .from('blueprints')
            .update(
              isStaffVerifiedEscalation
                ? {
                    compliance_tier: 7,
                    is_public: false,
                    is_market_listed: false,
                    has_pending_flag: false,
                  }
                : {
                    is_public: false,
                    has_pending_flag: true,
                  }
            )
            .in(
              'id',
              bpRows.map((b: any) => b.id)
            )
        }
      }

      // Strip preserved hashes from any shared public Cloud Blueprints
      const hashArr = Array.from(preservedHashes)
      if (hashArr.length > 0) {
        const hashLookup = new Set(hashArr)
        const { data: publicBps } = await spokeDb
          .from('blueprints')
          .select('id, artifacts')
          .eq('is_public', true)
          .not('artifacts', 'is', null)
        for (const bp of publicBps || []) {
          if (!Array.isArray(bp?.artifacts)) continue
          let changed = false
          const nextArts = bp.artifacts.filter((a: any) => {
            const h = String(a?.dna_hash || a?.hash || a || '').trim().toLowerCase()
            if (hashLookup.has(h)) {
              changed = true
              return false
            }
            return true
          })
          if (changed) {
            await spokeDb.from('blueprints').update({ artifacts: nextArts }).eq('id', bp.id)
          }
        }
      }

      // Also hide/remove matching non-mod hosted Spoke UGC (nexus_assets, themes, posts, comments, Storage images)
      await enforceNonModSpokeUgcTakedown({
        spokeDb,
        rawIdentifiers: identifiers,
        hashTokens: hashArr,
        tier: isStaffVerifiedEscalation ? 7 : 4,
        reason: 'Removed for Terms of Service Violation',
        removeStorageObjects: isStaffVerifiedEscalation,
      })

      // Capture commingled creator / uploader context required under 18 U.S.C. § 2258A(h)
      if (masonIds.size > 0) {
        const masonIdList = Array.from(masonIds)
        const { data: masonRows } = await spokeDb
          .from('masons')
          .select('*')
          .in('id', masonIdList)
        const primaryMason =
          (masonRows || []).find((m: any) => m?.profile_id && UUID_REGEX.test(String(m.profile_id))) ||
          (masonRows || [])[0] ||
          null
        if (primaryMason?.profile_id && UUID_REGEX.test(String(primaryMason.profile_id))) {
          suspectSpokeProfileId = String(primaryMason.profile_id)
        } else {
          const { data: directProf } = await spokeDb
            .from('profiles')
            .select('id')
            .in('id', masonIdList)
            .limit(1)
          if (directProf?.[0]?.id) suspectSpokeProfileId = String(directProf[0].id)
        }

        const [{ data: commingledMods }, { data: commingledPosts }, { data: spokeProf }] =
          await Promise.all([
            spokeDb
              .from('mods')
              .select('id, name, slug, url, status, compliance_tier, created_at, updated_at')
              .in('mason_id', masonIdList)
              .limit(50),
            spokeDb
              .from('mason_posts')
              .select('id, title, body, created_at')
              .in('mason_id', masonIdList)
              .order('created_at', { ascending: false })
              .limit(20),
            suspectSpokeProfileId
              ? selectSpokeProfilesViaGateway(spokeDb, {
                  ids: [suspectSpokeProfileId],
                  limit: 1,
                }).then((r) => ({ data: r.data?.[0] || null }))
              : Promise.resolve({ data: null }),
          ])

        let hubSuspectProfile: any = null
        if (suspectSpokeProfileId) {
          suspectProfileId = await resolveHubUserIdFromSpokeProfile({
            supabaseAdmin,
            spokeGameId: targetSpokeId,
            spokeProfileId: suspectSpokeProfileId,
            spokeUsername: spokeProf?.username || null,
          })
          if (suspectProfileId) {
            const { data: hp } = await supabaseAdmin
              .from('profiles')
              .select('id, username, role, created_at, is_banned, dmca_strike_count, cloud_publishing_revoked')
              .eq('id', suspectProfileId)
              .maybeSingle()
            hubSuspectProfile = hp || null
          }
        }

        commingledEvidence.commingled_account_context = {
          suspect_profile_id: suspectProfileId,
          suspect_spoke_profile_id: suspectSpokeProfileId,
          spoke_masons: masonRows || [],
          spoke_profile: spokeProf || null,
          hub_profile: hubSuspectProfile,
          commingled_catalog_entries: commingledMods || [],
          commingled_dispatches: commingledPosts || [],
        }
      }
    }
  } else {
    const hubRes = await enforceHubAssetTakedown({
      supabaseAdmin,
      rawIdentifiers: identifiers,
      tier: isStaffVerifiedEscalation ? 7 : 4,
      removeStorageObjects: isStaffVerifiedEscalation,
    })
    if (hubRes.firstAuthorId) suspectProfileId = hubRes.firstAuthorId
  }

  let suspectAccountLocked = false
  if (isStaffVerifiedEscalation && (suspectProfileId || suspectSpokeProfileId)) {
    // 18 U.S.C. § 2258A Strict Zero Tip-Off: use an indistinguishable generic suspension reason on public/user-readable profile rows
    if (suspectSpokeProfileId && activeSpokeDbForLockdown) {
      try {
        await activeSpokeDbForLockdown
          .from('profiles')
          .update({
            is_banned: true,
            blacklist_reason: 'Terms of Service Violation',
            cloud_publishing_revoked: true,
          })
          .eq('id', suspectSpokeProfileId)
        await activeSpokeDbForLockdown
          .from('masons')
          .update({ is_verified: false })
          .eq('profile_id', suspectSpokeProfileId)
        suspectAccountLocked = true
      } catch {}
    }
    if (suspectProfileId) {
      await propagateGlobalSuspectLockdown({
        supabaseAdmin,
        suspectUserId: suspectProfileId,
        reason: 'Terms of Service Violation',
      })
      suspectAccountLocked = true
    }
  }

  const { sealed, capsuleSha256 } = await sealReportActForensicCapsule(
    commingledEvidence,
    preservationId,
    supabaseAdmin
  )

  const ticketTitle = `[TIER 7 • REPORT ACT §2258A] Urgent Statutory Preservation & NCMEC Triage (#${preservationId.slice(0, 8)})`
  const ticketSummary = [
    `Preservation Capsule ID: #${preservationId.slice(0, 8)}`,
    `Statutory Mandate: 18 U.S.C. § 2258A / REPORT Act (Pub. L. 118-59)`,
    `Category: ${cleanCategory}`,
    `Intake Channel: ${intakeChannel}`,
    `Target Scope: ${spokeName}`,
    `Preserved SHA-256 Hashes: ${preservedHashes.size}`,
    `Mandatory 1-Year Retention Until: ${preserveUntilIso}`,
    `Zero Tip-Off Enforcement: ACTIVE (Uploader notifications & counter-notices strictly suppressed)`,
    '',
    'Forensic artifact metadata and commingled account records are AES-256-GCM sealed inside Keepers Core REPORT Act Preservation Vault.',
  ].join('\n')

  const { data: hubTicket } = await supabaseAdmin
    .from('keeper_tickets')
    .insert({
      author_id: escalatedByUserId || null,
      ticket_type: 'Direct Contact - Legal & Compliance',
      title: ticketTitle,
      description: ticketSummary,
      status: 'NEW',
      metadata: {
        report_act_preservation_id: preservationId,
        report_category: cleanCategory,
        target_scope: targetScope,
        target_spoke_id: targetSpokeId,
        target_spoke_name: spokeName,
        preserve_until: preserveUntilIso,
        tip_off_suppressed: true,
      },
    })
    .select('id')
    .maybeSingle()

  const initialAudit = [
    {
      at: nowIso,
      action: 'SEALED_1YR_PRESERVATION_CAPSULE',
      actor_id: escalatedByUserId || null,
      channel: intakeChannel,
      suspect_locked: suspectAccountLocked,
      notes: `Tier 7 lockdown engaged across ${expandedIdentifiers.size} identifier(s) and ${preservedHashes.size} SHA-256 hash(es).`,
    },
  ]

  const { error: insErr } = await supabaseAdmin
    .from('report_act_preservations')
    .insert({
      id: preservationId,
      source_notice_id: sourceNoticeId || null,
      ticket_id: hubTicket?.id || null,
      report_category: cleanCategory,
      intake_channel: intakeChannel,
      target_scope: targetScope,
      target_spoke_id: targetSpokeId,
      target_spoke_name: spokeName,
      target_identifiers: Array.from(expandedIdentifiers),
      preserved_dna_hashes: Array.from(preservedHashes),
      affected_user_id: suspectProfileId,
      escalated_by_user_id: escalatedByUserId || null,
      sealed_forensic_capsule: sealed,
      capsule_sha256: capsuleSha256,
      preservation_status: 'PENDING_NCMEC_REPORT',
      preserve_until: preserveUntilIso,
      // Default `legal_hold = false` so 1-year `preserve_until` expires cleanly unless a formal 18 U.S.C. § 2703(f) hold is toggled ON
      legal_hold: false,
      suspect_account_locked: suspectAccountLocked,
      tip_off_suppressed: true,
      audit_trail: initialAudit,
      metadata: {
        matched_artifacts_count: commingledEvidence.matched_artifacts.length,
        matched_blueprints_count: commingledEvidence.matched_blueprints.length,
        matched_collections_count: commingledEvidence.matched_collections.length,
        staff_verified_escalation: isStaffVerifiedEscalation,
      },
    })
  if (insErr) throw insErr

  await writeSafeAuditLog(supabaseAdmin, {
    action: 'REPORT Act (§ 2258A) 1-Year Preservation Sealed',
    target_table: 'report_act_preservations',
    target_name: `#${preservationId.slice(0, 8)} (${spokeName})`,
    actor_id: escalatedByUserId || null,
    game_name: spokeName,
    reason: `Category: ${cleanCategory} | Channel: ${intakeChannel} | Capsule SHA-256: ${capsuleSha256.slice(0, 16)}...`,
    changes: {
      preservation_status: { to: 'PENDING_NCMEC_REPORT' },
      compliance_tier: { to: 7 },
      legal_hold: { to: true },
    },
  })

  return {
    ok: true,
    preservation_id: preservationId,
    hub_ticket_id: hubTicket?.id || null,
    preserve_until: preserveUntilIso,
    preserved_hashes_count: preservedHashes.size,
    suspect_account_locked: suspectAccountLocked,
    tip_off_suppressed: true,
  }
}

export async function handleEscalateSpokeReportAct(ctx: {
  payload: any
  game?: any
  v_user_id: string
  v_hub_user_id?: string
  hubRole: string
  callerSpokeRole?: string
  callerRoleScopes?: string[] | null
  supabaseAdmin: any
}) {
  const { payload, game, v_user_id, v_hub_user_id, hubRole, callerSpokeRole, callerRoleScopes, supabaseAdmin } = ctx
  const hubEscalatorId = v_hub_user_id || v_user_id
  const isKeeper = hubRole === 'keeper'
  const cleanRole = String(callerSpokeRole || '').toLowerCase()
  const hasComplianceOrMalwareScope =
    cleanRole !== 'oversight' ||
    !Array.isArray(callerRoleScopes) ||
    callerRoleScopes.length === 0 ||
    callerRoleScopes.some((s) => ['compliance', 'malware'].includes(String(s || '').toLowerCase()))
  const isAuthorizedSpokeStaff =
    Boolean(game?.id) &&
    ['wayfinder', 'oversight', 'admin'].includes(cleanRole) &&
    hasComplianceOrMalwareScope

  if (!isKeeper && !isAuthorizedSpokeStaff) {
    throw new Error('Forbidden: Oversight, Wayfinder, or Keeper clearance required for REPORT Act escalation')
  }

  const targetSpokeId = String(payload?.target_spoke_id || game?.id || '').trim() || null
  const targetScope: 'hub' | 'spoke' = targetSpokeId ? 'spoke' : 'hub'
  const sourceNoticeId =
    payload?.source_notice_id && UUID_REGEX.test(String(payload.source_notice_id))
      ? String(payload.source_notice_id)
      : null

  const res = await executeReportActLockdownAndPreservation({
    supabaseAdmin,
    targetScope,
    targetSpokeId,
    rawIdentifiers: payload?.target_identifiers || payload?.mod_id || payload?.dna_hash || [],
    reportCategory: payload?.report_category || 'csam_2258a',
    intakeChannel: isKeeper ? 'keeper_detection' : 'spoke_oversight_escalation',
    workDescription: String(payload?.notes || payload?.reason || '').trim().slice(0, 2000),
    workUrl: String(payload?.work_url || '').trim() || null,
    escalatedByUserId: hubEscalatorId,
    isStaffVerifiedEscalation: true,
    sourceNoticeId,
  })

  if (sourceNoticeId) {
    await supabaseAdmin
      .from('dmca_compliance_notices')
      .update({
        relay_status: 'ESCALATED_REPORT_ACT_TIER7',
        resolved_at: new Date().toISOString(),
        resolution_notes:
          'Escalated to Keepers Core Tier 7 Federal REPORT Act (18 U.S.C. § 2258A) 1-Year Forensic Preservation Vault.',
      })
      .eq('id', sourceNoticeId)
  }

  return res
}

export async function handleListSpokeReportActReceipts(ctx: {
  game?: any
  hubRole: string
  callerSpokeRole?: string
  callerRoleScopes?: string[] | null
  supabaseAdmin: any
}) {
  const { game, hubRole, callerSpokeRole, callerRoleScopes, supabaseAdmin } = ctx
  const isKeeper = hubRole === 'keeper'
  const cleanRole = String(callerSpokeRole || '').toLowerCase()
  const hasComplianceScope =
    cleanRole !== 'oversight' ||
    !Array.isArray(callerRoleScopes) ||
    callerRoleScopes.length === 0 ||
    callerRoleScopes.some((s) => ['compliance', 'malware'].includes(String(s || '').toLowerCase()))
  const isAuthorizedSpokeStaff =
    Boolean(game?.id) &&
    ['wayfinder', 'oversight', 'admin'].includes(cleanRole) &&
    hasComplianceScope

  if (!isKeeper && !isAuthorizedSpokeStaff) {
    throw new Error('Forbidden: Oversight, Wayfinder, or Keeper clearance required')
  }
  if (!game?.id) return { receipts: [] }

  const { data: rows, error } = await supabaseAdmin
    .from('report_act_preservations')
    .select(
      'id, report_category, intake_channel, target_spoke_id, target_spoke_name, preservation_status, preserve_until, legal_hold, tip_off_suppressed, preserved_dna_hashes, created_at, updated_at'
    )
    .eq('target_spoke_id', game.id)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error

  const nowMs = Date.now()
  const receipts = (rows || []).map((r: any) => {
    const untilMs = r.preserve_until ? new Date(r.preserve_until).getTime() : 0
    return {
      id: r.id,
      report_category: r.report_category,
      intake_channel: r.intake_channel,
      target_spoke_id: r.target_spoke_id,
      target_spoke_name: r.target_spoke_name,
      preservation_status: r.preservation_status,
      preserve_until: r.preserve_until,
      legal_hold: Boolean(r.legal_hold),
      tip_off_suppressed: Boolean(r.tip_off_suppressed),
      preserved_hashes_count: Array.isArray(r.preserved_dna_hashes) ? r.preserved_dna_hashes.length : 0,
      retention_days_remaining: untilMs ? Math.max(0, Math.ceil((untilMs - nowMs) / 86_400_000)) : 0,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }
  })
  return { receipts }
}

export async function handleKeeperListReportActPreservations(ctx: {
  hubRole: string
  hubIsBanned?: boolean
  supabaseAdmin: any
}) {
  const { hubRole, hubIsBanned, supabaseAdmin } = ctx
  if (hubRole !== 'keeper' || hubIsBanned) {
    throw new Error('Forbidden: Keepers Core clearance strictly required to access REPORT Act forensic vault')
  }

  const { data: rows, error } = await supabaseAdmin
    .from('report_act_preservations')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error

  const nowMs = Date.now()
  const preservations = await Promise.all(
    (rows || []).map(async (row: any) => {
      const decrypted =
        row.preservation_status !== 'RETENTION_EXPIRED_PURGED'
          ? await openReportActForensicCapsule(String(row.sealed_forensic_capsule || ''), String(row.id))
          : null
      const preserveUntilMs = row.preserve_until ? new Date(row.preserve_until).getTime() : 0
      const remainingDays = preserveUntilMs
        ? Math.max(0, Math.ceil((preserveUntilMs - nowMs) / (24 * 60 * 60 * 1000)))
        : 0
      const canPurgeExpired =
        !row.legal_hold &&
        (row.preservation_status === 'DISMISSED_FALSE_POSITIVE' ||
          (preserveUntilMs > 0 && nowMs >= preserveUntilMs))

      return {
        ...row,
        sealed_forensic_capsule: undefined,
        forensic_summary: decrypted
          ? {
              statutory_authority: decrypted.statutory_authority,
              reported_url: decrypted.reported_url || null,
              report_narrative: decrypted.report_narrative || null,
              reporter_contact: decrypted.reporter_contact || null,
              matched_artifacts: Array.isArray(decrypted.matched_artifacts)
                ? decrypted.matched_artifacts.map((m: any) => ({
                    id: m?.id,
                    name: m?.name,
                    master_author: m?.master_author,
                    url: m?.url,
                    status: m?.status,
                    compliance_tier: m?.compliance_tier,
                    created_at: m?.created_at,
                  }))
                : [],
              commingled_account_context: decrypted.commingled_account_context || null,
            }
          : null,
        retention_days_remaining: remainingDays,
        requires_offline_unseal:
          row.preservation_status !== 'RETENTION_EXPIRED_PURGED' &&
          isOfflineAsymEnvelope(row.sealed_forensic_capsule),
        can_purge_expired: canPurgeExpired,
      }
    })
  )

  return { preservations }
}

export async function handleKeeperUpdateReportActPreservation(ctx: {
  payload: any
  v_user_id: string
  hubRole: string
  hubIsBanned?: boolean
  supabaseAdmin: any
}) {
  const { payload, v_user_id, hubRole, hubIsBanned, supabaseAdmin } = ctx
  if (hubRole !== 'keeper' || hubIsBanned) {
    throw new Error('Forbidden: Keepers Core clearance strictly required to manage REPORT Act preservations')
  }

  const preservationId = String(payload?.preservation_id || '').trim()
  const subAction = String(payload?.sub_action || '').trim().toUpperCase()
  const notes = String(payload?.notes || '').trim().slice(0, 1500)
  assertNoOfflinePrivateKeyInPayload(payload)
  if (!UUID_REGEX.test(preservationId)) {
    throw new Error('Valid preservation_id is required')
  }

  const { data: row, error: fetchErr } = await supabaseAdmin
    .from('report_act_preservations')
    .select('*')
    .eq('id', preservationId)
    .maybeSingle()
  if (fetchErr || !row) throw new Error('REPORT Act preservation capsule not found')

  const nowIso = new Date().toISOString()
  const prevTrail = Array.isArray(row.audit_trail) ? row.audit_trail : []

  const sealedCapsule = String(row.sealed_forensic_capsule || '')
  const capsuleIsOfflineSealed = isOfflineAsymEnvelope(sealedCapsule)

  if (subAction === 'RELEASE_SEALED_CAPSULE') {
    if (!capsuleIsOfflineSealed) {
      throw new Error('This preservation capsule is not offline-sealed; no local unseal is required.')
    }
    await writeSafeAuditLog(supabaseAdmin, {
      action: 'Released Sealed REPORT Act Forensic Capsule for Local Unseal',
      target_table: 'report_act_preservations',
      target_name: `#${preservationId.slice(0, 8)} (${sealedCapsule.slice(0, 10)})`,
      actor_id: v_user_id,
      game_name: row.target_spoke_name || 'Core OS',
      reason: notes || 'Keeper requested sealed forensic capsule for offline-key browser unseal',
    })
    return {
      ok: true,
      preservation_id: preservationId,
      requires_local_unseal: true,
      sealed_envelope: sealedCapsule,
      aad_context: `report_act:${preservationId}`,
      envelope_version: sealedCapsule.split(':')[1] || null,
      capsule_sha256: row.capsule_sha256,
    }
  }

  if (subAction === 'EXPORT_NCMEC_PACKET') {
    const decrypted = capsuleIsOfflineSealed
      ? null
      : await openReportActForensicCapsule(sealedCapsule, preservationId)
    const packet = {
      schema: 'sanctuary-os.ncmec-cybertipline-esp-packet.v1',
      statutory_basis: '18 U.S.C. § 2258A & § 2258A(h) (REPORT Act, Pub. L. 118-59)',
      exported_at: nowIso,
      exported_by_keeper_id: v_user_id,
      preservation_id: row.id,
      capsule_sha256: row.capsule_sha256,
      report_category: row.report_category,
      intake_channel: row.intake_channel,
      preservation_status: row.preservation_status,
      ncmec_report_id: row.ncmec_report_id || null,
      created_at: row.created_at,
      mandatory_preserve_until: row.preserve_until,
      legal_hold: row.legal_hold,
      target_scope: row.target_scope,
      target_spoke_id: row.target_spoke_id,
      target_spoke_name: row.target_spoke_name,
      target_identifiers: row.target_identifiers,
      preserved_dna_hashes: row.preserved_dna_hashes,
      suspect_user_id: row.affected_user_id,
      tip_off_suppressed: row.tip_off_suppressed,
      forensic_and_commingled_evidence: decrypted,
    }
    await writeSafeAuditLog(supabaseAdmin, {
      action: 'REPORT Act (§ 2258A) NCMEC CyberTipline Packet Exported',
      target_table: 'report_act_preservations',
      target_name: `#${preservationId.slice(0, 8)} (${row.target_spoke_name || 'Keepers Core'})`,
      actor_id: v_user_id,
      game_name: row.target_spoke_name || 'Core OS',
      reason: capsuleIsOfflineSealed
        ? 'Exported NCMEC CyberTipline ESP packet metadata; offline-sealed forensic evidence to be merged after local browser unseal'
        : 'Exported encrypted NCMEC CyberTipline ESP submission packet',
    })
    return { ok: true, packet, requires_local_unseal: capsuleIsOfflineSealed }
  }

  if (subAction === 'RECORD_NCMEC_REPORT') {
    const ncmecReportId = String(payload?.ncmec_report_id || '').trim().slice(0, 120)
    if (ncmecReportId.length < 3) {
      throw new Error('Enter the NCMEC CyberTipline Report ID / Submission Reference')
    }
    // 18 U.S.C. § 2258A(h): 1 full year of preservation starts from the completed CyberTipline submission date
    const oneYearFromReportIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
    let suspectLocked = Boolean(row.suspect_account_locked)
    if (row.affected_user_id) {
      await propagateGlobalSuspectLockdown({
        supabaseAdmin,
        suspectUserId: String(row.affected_user_id),
        reason: 'Account suspended under Federal Statutory Compliance Hold (Tier 7)',
      })
      suspectLocked = true
    }

    let restoredSpokeDb: any = null
    if (row.target_scope === 'spoke' && row.target_spoke_id && Array.isArray(row.target_identifiers)) {
      try {
        const resolved = await resolveGameWithServiceKey(supabaseAdmin, String(row.target_spoke_id))
        if (resolved?.game && resolved?.serviceKey) {
          const spokeDb = createSpokeClient(
            resolved.game.supabase_url,
            resolved.game.supabase_anon_key || '',
            resolved.serviceKey
          )
          restoredSpokeDb = spokeDb
          const modUuids = row.target_identifiers.filter((id: string) => UUID_REGEX.test(id))
          if (modUuids.length > 0) {
            await spokeDb
              .from('mods')
              .update({
                compliance_tier: 7,
                status: 'blacklisted',
                has_pending_flag: false,
              })
              .in('id', modUuids)
          }
        }
      } catch {
        // Best-effort Spoke confirmation
      }
    }

    const nextTrail = [
      ...prevTrail,
      {
        at: nowIso,
        action: 'RECORD_NCMEC_REPORT',
        actor_id: v_user_id,
        ncmec_report_id: ncmecReportId,
        preserve_until: oneYearFromReportIso,
        notes: notes || 'NCMEC CyberTipline report submitted; 1-year § 2258A(h) retention clock anchored.',
      },
    ]

    const { error: updErr } = await supabaseAdmin
      .from('report_act_preservations')
      .update({
        preservation_status: 'NCMEC_REPORTED_PRESERVING',
        ncmec_report_id: ncmecReportId,
        ncmec_reported_at: nowIso,
        ncmec_reported_by: v_user_id,
        preserve_until: oneYearFromReportIso,
        legal_hold: Boolean(row.legal_hold),
        suspect_account_locked: suspectLocked,
        audit_trail: nextTrail,
        updated_at: nowIso,
      })
      .eq('id', preservationId)
    if (updErr) throw updErr

    if (row.ticket_id) {
      await supabaseAdmin
        .from('keeper_tickets')
        .update({ status: 'RESOLVED', updated_at: nowIso })
        .eq('id', row.ticket_id)
    }

    await writeSafeAuditLog(supabaseAdmin, {
      action: 'REPORT Act (§ 2258A) NCMEC CyberTipline Report Recorded',
      target_table: 'report_act_preservations',
      target_name: `#${preservationId.slice(0, 8)} (${row.target_spoke_name || 'Keepers Core'})`,
      actor_id: v_user_id,
      game_name: row.target_spoke_name || 'Core OS',
      reason: notes || `NCMEC Report Reference: ${ncmecReportId}`,
      changes: {
        preservation_status: { from: row.preservation_status, to: 'NCMEC_REPORTED_PRESERVING' },
        ncmec_report_id: { to: ncmecReportId },
        preserve_until: { from: row.preserve_until, to: oneYearFromReportIso },
      },
    })

    return {
      ok: true,
      preservation_id: preservationId,
      preservation_status: 'NCMEC_REPORTED_PRESERVING',
      preserve_until: oneYearFromReportIso,
    }
  }

  if (subAction === 'TOGGLE_LEGAL_HOLD') {
    const nextHold = Boolean(payload?.legal_hold)
    const extendDays = Math.max(0, Math.min(1825, Math.round(Number(payload?.extend_days || 0))))
    const baseMs = Math.max(Date.now(), new Date(row.preserve_until || Date.now()).getTime())
    const nextPreserveUntil =
      extendDays > 0
        ? new Date(baseMs + extendDays * 24 * 60 * 60 * 1000).toISOString()
        : row.preserve_until
    const nextStatus = nextHold
      ? 'LAW_ENFORCEMENT_HOLD'
      : row.ncmec_report_id
        ? 'NCMEC_REPORTED_PRESERVING'
        : 'PENDING_NCMEC_REPORT'

    const { error: updErr } = await supabaseAdmin
      .from('report_act_preservations')
      .update({
        legal_hold: nextHold,
        preservation_status: nextStatus,
        preserve_until: nextPreserveUntil,
        audit_trail: [
          ...prevTrail,
          {
            at: nowIso,
            action: 'TOGGLE_LEGAL_HOLD',
            actor_id: v_user_id,
            legal_hold: nextHold,
            preserve_until: nextPreserveUntil,
            notes: notes || null,
          },
        ],
        updated_at: nowIso,
      })
      .eq('id', preservationId)
    if (updErr) throw updErr

    await writeSafeAuditLog(supabaseAdmin, {
      action: nextHold
        ? 'REPORT Act (§ 2258A) Law Enforcement Legal Hold Engaged'
        : 'REPORT Act (§ 2258A) Law Enforcement Legal Hold Released',
      target_table: 'report_act_preservations',
      target_name: `#${preservationId.slice(0, 8)} (${row.target_spoke_name || 'Keepers Core'})`,
      actor_id: v_user_id,
      game_name: row.target_spoke_name || 'Core OS',
      reason: notes || `Legal hold set to ${nextHold}`,
      changes: {
        legal_hold: { from: Boolean(row.legal_hold), to: nextHold },
        preservation_status: { from: row.preservation_status, to: nextStatus },
        preserve_until: { from: row.preserve_until, to: nextPreserveUntil },
      },
    })

    return {
      ok: true,
      preservation_id: preservationId,
      legal_hold: nextHold,
      preserve_until: nextPreserveUntil,
    }
  }

  if (subAction === 'DISMISS_FALSE_POSITIVE') {
    if (notes.length < 5) {
      throw new Error('Detailed audit justification is required when dismissing a false-positive report')
    }
    let restoredSpokeDb: any = null
    if (row.target_scope === 'spoke' && row.target_spoke_id && Array.isArray(row.target_identifiers)) {
      try {
        const resolved = await resolveGameWithServiceKey(supabaseAdmin, String(row.target_spoke_id))
        if (resolved?.game && resolved?.serviceKey) {
          const spokeDb = createSpokeClient(
            resolved.game.supabase_url,
            resolved.game.supabase_anon_key || '',
            resolved.serviceKey
          )
          restoredSpokeDb = spokeDb
          const modUuids = row.target_identifiers.filter((id: string) => UUID_REGEX.test(id))
          if (modUuids.length > 0) {
            await spokeDb
              .from('mods')
              .update({
                compliance_tier: 0,
                status: 'verified',
                has_pending_flag: false,
                status_reason: 'Cleared following Keepers Core statutory review',
              })
              .in('id', modUuids)
          }
        }
      } catch {
        // Best-effort Spoke restore
      }
    }

    const { error: updErr } = await supabaseAdmin
      .from('report_act_preservations')
      .update({
        preservation_status: 'DISMISSED_FALSE_POSITIVE',
        legal_hold: false,
        audit_trail: [
          ...prevTrail,
          {
            at: nowIso,
            action: 'DISMISS_FALSE_POSITIVE',
            actor_id: v_user_id,
            notes,
          },
        ],
        updated_at: nowIso,
      })
      .eq('id', preservationId)
    if (updErr) throw updErr

    if (row.ticket_id) {
      await supabaseAdmin
        .from('keeper_tickets')
        .update({ status: 'REJECTED', updated_at: nowIso })
        .eq('id', row.ticket_id)
    }

    await writeSafeAuditLog(supabaseAdmin, {
      action: 'REPORT Act (§ 2258A) False-Positive Dismissed',
      target_table: 'report_act_preservations',
      target_name: `#${preservationId.slice(0, 8)} (${row.target_spoke_name || 'Keepers Core'})`,
      actor_id: v_user_id,
      game_name: row.target_spoke_name || 'Core OS',
      reason: notes,
      changes: {
        preservation_status: { from: row.preservation_status, to: 'DISMISSED_FALSE_POSITIVE' },
        legal_hold: { from: Boolean(row.legal_hold), to: false },
      },
    })
    if (restoredSpokeDb) {
      const spokeKeeperActorId = row.target_spoke_id
        ? await derivePairwiseSpokeUserId(String(row.target_spoke_id), v_user_id).catch(() => null)
        : null
      await writeSafeAuditLog(restoredSpokeDb, {
        action: 'Cleared Statutory Compliance Hold (Restored Tier 0)',
        target_table: 'mods',
        target_name: `#${preservationId.slice(0, 8)}`,
        actor_id: spokeKeeperActorId,
        reason: 'Cleared following Keepers Core statutory review',
        changes: {
          compliance_tier: { from: 7, to: 0 },
          status: { to: 'verified' },
        },
      })
    }

    return { ok: true, preservation_id: preservationId, preservation_status: 'DISMISSED_FALSE_POSITIVE' }
  }

  if (subAction === 'PURGE_EXPIRED_CAPSULE') {
    if (row.legal_hold) {
      throw new Error('Cannot purge preservation capsule while Law Enforcement Legal Hold is active')
    }
    const preserveUntilMs = new Date(row.preserve_until || 0).getTime()
    if (row.preservation_status !== 'DISMISSED_FALSE_POSITIVE' && Date.now() < preserveUntilMs) {
      throw new Error(`18 U.S.C. § 2258A(h): Mandatory 1-year retention active until ${row.preserve_until}`)
    }
    // Full Zero-Residue Purge after mandatory 1-year 18 U.S.C. § 2258A(h) retention window expires (when not under § 2703(f) legal_hold)
    const { error: delErr } = await supabaseAdmin
      .from('report_act_preservations')
      .delete()
      .eq('id', preservationId)
    if (delErr) throw delErr

    await writeSafeAuditLog(supabaseAdmin, {
      action: 'REPORT Act (§ 2258A) Expired 1-Year Capsule Deleted',
      target_table: 'report_act_preservations',
      target_name: `#${preservationId.slice(0, 8)}`,
      actor_id: v_user_id,
      game_name: 'Core OS',
      reason: notes || 'Forensic preservation record deleted after statutory 1-year retention expiry.',
      changes: {
        preservation_status: { from: row.preservation_status, to: 'DELETED_AFTER_1YR' },
      },
    })

    return { ok: true, preservation_id: preservationId, preservation_status: 'DELETED_AFTER_1YR' }
  }

  throw new Error(`Unsupported REPORT Act preservation sub_action: ${subAction}`)
}
