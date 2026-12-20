/// <reference path="../deno.d.ts" />
import { UUID_REGEX } from './cryptoEnvelope.ts'
import { hasSpokeStaffScope } from './spokeAccessAndOwnership.ts'
import { writeDualAuditLog } from './gatewayAuditLogger.ts'
import { derivePairwiseSpokeDefaultUsername } from './pairwiseSpokeIdentity.ts'

export function formatComplianceTierSummary(tier: number): string {
  switch (Number(tier)) {
    case 0:
      return 'Clean / Public Safe (T0)'
    case 1:
      return 'FCL — Explicit / Mature Content (T1)'
    case 2:
      return 'FCL — Illicit / Substance (T2)'
    case 3:
      return 'FCL — Extreme Violence (T3)'
    case 4:
      return 'FCL — Taboo / Prohibited (T4)'
    case 5:
      return 'DMCA Copyright Hold — 17 U.S.C. § 512 (T5)'
    case 6:
      return 'TAKE IT DOWN Act — 48h NCII / Deepfake (T6)'
    case 7:
      return 'REPORT Act — 18 U.S.C. § 2258A / 1-Yr Preservation / NCMEC (T7)'
    case 8:
      return 'Confirmed Malware / Security Threat (T8)'
    default:
      return `Compliance Tier ${tier}`
  }
}

function sanitizePublicFlagReason(raw: unknown): string {
  const text = String(raw || '').trim()
  if (!text) return 'Flagged for compliance classification review.'
  const cleaned = text
    .replace(/^\[[A-Z0-9_\s-]+\]\s*/i, '')
    .trim()
  return (cleaned || text).slice(0, 500)
}

export interface ResolvedModLinkedMason {
  profile_id: string | null
  mason_id: string | null
  mason_name: string | null
  is_verified: boolean
}

export async function resolveModLinkedMason(
  gameDb: any,
  modRow: any
): Promise<ResolvedModLinkedMason> {
  if (!modRow || typeof modRow !== 'object') {
    return { profile_id: null, mason_id: null, mason_name: null, is_verified: false }
  }

  const rawMasonId = String(modRow.mason_id || '').trim()
  const rawAuthor = String(modRow.master_author || '').trim()

  if (UUID_REGEX.test(rawMasonId)) {
    const { data: masonById } = await gameDb
      .from('masons')
      .select('id, name, profile_id, is_verified')
      .eq('id', rawMasonId)
      .maybeSingle()

    if (masonById) {
      const pid =
        masonById.profile_id && UUID_REGEX.test(String(masonById.profile_id))
          ? String(masonById.profile_id)
          : null
      if (pid) {
        return {
          profile_id: pid,
          mason_id: String(masonById.id),
          mason_name: masonById.name ? String(masonById.name) : rawAuthor || null,
          is_verified: Boolean(masonById.is_verified),
        }
      }
    }

    const { data: directProfile } = await gameDb
      .from('profiles')
      .select('id, username')
      .eq('id', rawMasonId)
      .maybeSingle()

    if (directProfile?.id) {
      return {
        profile_id: String(directProfile.id),
        mason_id: masonById?.id ? String(masonById.id) : null,
        mason_name:
          masonById?.name
            ? String(masonById.name)
            : directProfile.username
              ? String(directProfile.username)
              : rawAuthor || null,
        is_verified: Boolean(masonById?.is_verified),
      }
    }
  }

  if (rawAuthor && !['unknown', 'local', 'unlinked'].includes(rawAuthor.toLowerCase())) {
    const { data: authorCandidates } = await gameDb
      .from('masons')
      .select('id, name, profile_id, is_verified')
      .not('profile_id', 'is', null)
      .limit(200)

    const lowerTarget = rawAuthor.toLowerCase()
    const matched = (authorCandidates || []).find(
      (m: any) =>
        String(m?.name || '').trim().toLowerCase() === lowerTarget &&
        m?.profile_id &&
        UUID_REGEX.test(String(m.profile_id))
    )

    if (matched) {
      return {
        profile_id: String(matched.profile_id),
        mason_id: String(matched.id),
        mason_name: matched.name ? String(matched.name) : rawAuthor,
        is_verified: Boolean(matched.is_verified),
      }
    }
  }

  return {
    profile_id: null,
    mason_id: UUID_REGEX.test(rawMasonId) ? rawMasonId : null,
    mason_name: rawAuthor || null,
    is_verified: false,
  }
}

async function resolveSafeSpokeProfileId(gameDb: any, userId?: string | null): Promise<string | null> {
  const clean = String(userId || '').trim()
  if (!UUID_REGEX.test(clean)) return null
  const { data } = await gameDb
    .from('profiles')
    .select('id')
    .eq('id', clean)
    .maybeSingle()
  return data?.id ? String(data.id) : null
}

async function ensureSpokeProfileExists(
  gameDb: any,
  userId: string,
  fallbackUsername?: string | null
): Promise<string | null> {
  if (!UUID_REGEX.test(userId)) return null
  const existing = await resolveSafeSpokeProfileId(gameDb, userId)
  if (existing) return existing
  const safeName =
    String(fallbackUsername || '').trim() || `Citizen_${userId.slice(0, 6)}`
  const { data: inserted } = await gameDb
    .from('profiles')
    .insert({
      id: userId,
      username: safeName,
      role: 'citizen',
    })
    .select('id')
    .maybeSingle()
  return inserted?.id ? String(inserted.id) : null
}

export async function notifyLinkedMasonOnComplianceChange(params: {
  gameDb: any
  prevMod: any | null
  nextMod: any | null
  actorUserId?: string | null
  isStaffDecision?: boolean
}): Promise<void> {
  const { gameDb, prevMod, nextMod, actorUserId, isStaffDecision = false } = params
  const target = nextMod || prevMod
  if (!target?.id || !UUID_REGEX.test(String(target.id))) return

  const prevTier = prevMod ? Number(prevMod.compliance_tier ?? 0) : 0
  const nextTier = Number(nextMod?.compliance_tier ?? 0)

  // STRICT 18 U.S.C. § 2258A GUARDRAIL: Never notify or tip off on Tier 7 REPORT Act records
  if (prevTier === 7 || nextTier === 7) return

  const prevStatusLower = String(prevMod?.status || '').toLowerCase()
  const nextStatusLower = String(nextMod?.status || '').toLowerCase()
  const wasPending = ['pending', 'under_review', 'unverified'].includes(prevStatusLower)
  const isNowPending = ['pending', 'under_review', 'unverified'].includes(nextStatusLower)

  const tierChanged = !prevMod ? nextTier >= 1 : prevTier !== nextTier
  const pendingConfirmed = Boolean(prevMod && nextTier >= 1 && wasPending && !isNowPending)

  if (!tierChanged && !pendingConfirmed) return

  const modId = String(target.id)
  const modName = String(nextMod?.name || prevMod?.name || 'Artifact').trim()
  const cleanReason = sanitizePublicFlagReason(nextMod?.status_reason ?? prevMod?.status_reason)

  try {
    const linkedMason = await resolveModLinkedMason(gameDb, {
      ...prevMod,
      ...nextMod,
    })
    const safeActorId = await resolveSafeSpokeProfileId(gameDb, actorUserId)

    // Auto-sync any open Compliance Appeal ticket when Oversight confirms, adjusts, or clears the tier
    if (isStaffDecision && !isNowPending) {
      const { data: openAppealTickets } = await gameDb
        .from('sanctuary_tickets')
        .select('id, author_id, status, metadata')
        .eq('ticket_type', 'Compliance Appeal')
        .eq('target_mod_id', modId)
        .in('status', ['OPEN', 'PENDING', 'IN_PROGRESS', 'ESCALATED'])
        .order('created_at', { ascending: false })
        .limit(5)

      if (Array.isArray(openAppealTickets) && openAppealTickets.length > 0) {
        const nowIso = new Date().toISOString()
        const outcome =
          nextTier === 0
            ? 'CLEARED'
            : prevTier !== nextTier
              ? 'ADJUSTED'
              : 'UPHELD'
        const nextTicketStatus = outcome === 'UPHELD' ? 'REJECTED' : 'RESOLVED'

        for (const tk of openAppealTickets) {
          const prevMeta =
            tk?.metadata && typeof tk.metadata === 'object' ? tk.metadata : {}
          const prevAppealMeta =
            prevMeta.compliance_appeal_meta &&
            typeof prevMeta.compliance_appeal_meta === 'object'
              ? prevMeta.compliance_appeal_meta
              : {}

          await gameDb
            .from('sanctuary_tickets')
            .update({
              status: nextTicketStatus,
              updated_at: nowIso,
              metadata: {
                ...prevMeta,
                compliance_appeal_meta: {
                  ...prevAppealMeta,
                  appeal_outcome: outcome,
                  resolved_tier: nextTier,
                  resolution_note: cleanReason,
                  resolved_at: nowIso,
                  resolved_by: actorUserId || null,
                },
              },
            })
            .eq('id', tk.id)
        }

        const recipientId =
          linkedMason.profile_id ||
          (openAppealTickets[0]?.author_id
            ? String(openAppealTickets[0].author_id)
            : null)
        const safeRecipientId = await resolveSafeSpokeProfileId(gameDb, recipientId)
        if (safeRecipientId) {
          const outcomeTitle =
            outcome === 'CLEARED'
              ? `Compliance Appeal Approved (Tier 0) — ${modName}`
              : outcome === 'ADJUSTED'
                ? `Compliance Appeal Adjusted (T${nextTier}) — ${modName}`
                : `Compliance Appeal Reviewed (Upheld T${nextTier}) — ${modName}`
          const outcomeBody =
            outcome === 'CLEARED'
              ? `Oversight approved your compliance appeal for "${modName}" and restored Clean / Public Safe (T0) visibility. Note: ${cleanReason}`
              : outcome === 'ADJUSTED'
                ? `Oversight reviewed your compliance appeal for "${modName}" and updated its classification to ${formatComplianceTierSummary(nextTier)}. Note: ${cleanReason}`
                : `Oversight reviewed your compliance appeal for "${modName}" and upheld ${formatComplianceTierSummary(nextTier)}. Note: ${cleanReason}`

          await gameDb.from('notifications').insert({
            user_id: safeRecipientId,
            actor_id: safeActorId,
            type: 'compliance_appeal_resolved',
            reference_id: modId,
            title: outcomeTitle,
            message: outcomeBody,
          })
        }
        return
      }
    }

    if (!linkedMason.profile_id) return
    const safeMasonProfileId = await resolveSafeSpokeProfileId(
      gameDb,
      linkedMason.profile_id
    )
    if (!safeMasonProfileId) return

    if (nextTier === 0 && prevTier >= 1) {
      await gameDb.from('notifications').insert({
        user_id: safeMasonProfileId,
        actor_id: safeActorId,
        type: 'compliance_flag_cleared',
        reference_id: modId,
        title: `Compliance Flag Cleared (T0) — ${modName}`,
        message: `Oversight cleared the compliance flag on "${modName}" and restored Clean / Public Safe (T0) visibility. Note: ${cleanReason}`,
      })
      return
    }

    if (nextTier >= 1 && nextTier <= 8 && nextTier !== 6 && nextTier !== 7) {
      const stageLabel = isNowPending
        ? 'Pending Oversight Review'
        : 'Confirmed Classification'
      const titlePrefix = isNowPending
        ? `Pending Compliance Flag (T${nextTier})`
        : `Compliance Tier Enforced (T${nextTier})`

      await gameDb.from('notifications').insert({
        user_id: safeMasonProfileId,
        actor_id: safeActorId,
        type: 'compliance_flag',
        reference_id: modId,
        title: `${titlePrefix} — ${modName}`,
        message: `"${modName}" was flagged under ${formatComplianceTierSummary(nextTier)} (${stageLabel}). Reason: ${cleanReason} — Open Workshop to review details or submit a Compliance Appeal.`,
      })
    }
  } catch (err) {
    console.warn('Linked Mason compliance notification warning:', err)
  }
}

function serializeAppealTicket(tk: any) {
  if (!tk) return null
  const meta =
    tk?.metadata?.compliance_appeal_meta &&
    typeof tk.metadata.compliance_appeal_meta === 'object'
      ? tk.metadata.compliance_appeal_meta
      : {}
  const rawStatus = String(tk.status || 'OPEN').toUpperCase()
  const isOpen = ['OPEN', 'PENDING', 'IN_PROGRESS', 'ESCALATED', 'NEW'].includes(
    rawStatus
  )
  const outcome =
    meta.appeal_outcome ||
    (isOpen ? 'PENDING' : rawStatus === 'REJECTED' ? 'UPHELD' : 'RESOLVED')

  return {
    ticket_id: String(tk.id),
    target_mod_id: tk.target_mod_id ? String(tk.target_mod_id) : meta.mod_id || null,
    author_id: tk.author_id ? String(tk.author_id) : null,
    status: rawStatus,
    is_open: isOpen,
    outcome,
    appeal_statement: String(tk.description || meta.appeal_statement || '').trim(),
    requested_outcome: String(meta.requested_outcome || 'clear_tier_0'),
    suggested_tier:
      meta.suggested_tier !== undefined && meta.suggested_tier !== null
        ? Number(meta.suggested_tier)
        : 0,
    reference_url: meta.reference_url ? String(meta.reference_url) : null,
    mason_name: meta.mason_name ? String(meta.mason_name) : null,
    flagged_tier_at_submission:
      meta.flagged_tier !== undefined ? Number(meta.flagged_tier) : null,
    resolution_note: meta.resolution_note ? String(meta.resolution_note) : null,
    resolved_tier:
      meta.resolved_tier !== undefined && meta.resolved_tier !== null
        ? Number(meta.resolved_tier)
        : null,
    resolved_at: meta.resolved_at ? String(meta.resolved_at) : null,
    created_at: tk.created_at,
    updated_at: tk.updated_at || tk.created_at,
  }
}

export async function handleListMasonComplianceFlags(ctx: {
  game: any
  gameDb: any
  v_user_id: string
}) {
  const { game, gameDb, v_user_id } = ctx
  if (!UUID_REGEX.test(String(v_user_id || ''))) {
    return { items: [] }
  }

  const { data: ownedMasonRows } = await gameDb
    .from('masons')
    .select('id, name, is_verified')
    .eq('profile_id', v_user_id)

  const masonIds: string[] = (ownedMasonRows || [])
    .map((m: any) => String(m?.id || '').trim())
    .filter((id: string) => UUID_REGEX.test(id))
  const masonNamesLower = new Set<string>(
    (ownedMasonRows || [])
      .map((m: any) => String(m?.name || '').trim().toLowerCase())
      .filter(Boolean)
  )

  const modMap = new Map<string, any>()

  if (masonIds.length > 0) {
    const { data: byMasonId } = await gameDb
      .from('mods')
      .select(
        'id, name, master_author, mason_id, image_url, compliance_tier, status, status_reason, updated_at, created_at'
      )
      .in('mason_id', masonIds)
      .in('compliance_tier', [1, 2, 3, 4, 5, 6, 8])
      .order('updated_at', { ascending: false })

    for (const m of byMasonId || []) {
      if (m?.id && Number(m.compliance_tier) !== 7) {
        modMap.set(String(m.id), m)
      }
    }
  }

  if (masonNamesLower.size > 0) {
    const { data: allFlaggedCandidates } = await gameDb
      .from('mods')
      .select(
        'id, name, master_author, mason_id, image_url, compliance_tier, status, status_reason, updated_at, created_at'
      )
      .in('compliance_tier', [1, 2, 3, 4, 5, 6, 8])
      .order('updated_at', { ascending: false })
      .limit(250)

    for (const m of allFlaggedCandidates || []) {
      const authLower = String(m?.master_author || '').trim().toLowerCase()
      if (m?.id && authLower && masonNamesLower.has(authLower) && Number(m.compliance_tier) !== 7) {
        modMap.set(String(m.id), m)
      }
    }
  }

  const { data: myAppealTickets } = await gameDb
    .from('sanctuary_tickets')
    .select('*')
    .eq('ticket_type', 'Compliance Appeal')
    .eq('author_id', v_user_id)
    .order('created_at', { ascending: false })
    .limit(50)

  const latestAppealByModId = new Map<string, any>()
  const extraTicketModIds: string[] = []
  for (const tk of myAppealTickets || []) {
    const serialized = serializeAppealTicket(tk)
    const targetModId = serialized?.target_mod_id
    if (targetModId && UUID_REGEX.test(targetModId)) {
      if (!latestAppealByModId.has(targetModId)) {
        latestAppealByModId.set(targetModId, serialized)
      }
      if (!modMap.has(targetModId)) {
        extraTicketModIds.push(targetModId)
      }
    }
  }

  if (extraTicketModIds.length > 0) {
    const { data: resolvedMods } = await gameDb
      .from('mods')
      .select(
        'id, name, master_author, mason_id, image_url, compliance_tier, status, status_reason, updated_at, created_at'
      )
      .in('id', Array.from(new Set(extraTicketModIds)))

    for (const m of resolvedMods || []) {
      // Never expose Tier 7 REPORT Act records even if a historical ticket existed
      if (m?.id && Number(m.compliance_tier) !== 7) {
        modMap.set(String(m.id), m)
      }
    }
  }

  const items = Array.from(modMap.values())
    .filter((m: any) => Number(m?.compliance_tier) !== 7)
    .map((m: any) => {
      const modId = String(m.id)
      const tier = Number(m.compliance_tier ?? 0)
      const statusLower = String(m.status || 'verified').toLowerCase()
      const isPendingReview = ['pending', 'under_review', 'unverified'].includes(
        statusLower
      )
      return {
        mod_id: modId,
        mod_name: String(m.name || 'Artifact'),
        master_author: m.master_author ? String(m.master_author) : null,
        mason_id: m.mason_id ? String(m.mason_id) : null,
        image_url: m.image_url ? String(m.image_url) : null,
        spoke_id: String(game?.id || ''),
        spoke_name: String(game?.name || game?.schema_id || 'Workspace'),
        compliance_tier: tier,
        status: String(m.status || 'verified'),
        is_pending_review: isPendingReview,
        status_reason: sanitizePublicFlagReason(m.status_reason),
        updated_at: m.updated_at || m.created_at || new Date().toISOString(),
        appeal: latestAppealByModId.get(modId) || null,
      }
    })
    .sort((a, b) => {
      const aActive = a.compliance_tier >= 1 ? 1 : 0
      const bActive = b.compliance_tier >= 1 ? 1 : 0
      if (aActive !== bActive) return bActive - aActive
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    })

  return { items }
}

export async function handleSubmitMasonComplianceAppeal(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  hubUsername?: string
  isCallerBanned?: boolean
  supabaseAdmin?: any
}) {
  const { payload, game, gameDb, v_user_id, v_hub_user_id, hubUsername, isCallerBanned, supabaseAdmin } = ctx
  if (isCallerBanned) {
    throw new Error('Forbidden: Account is suspended')
  }

  const modId = String(payload?.mod_id || '').trim()
  if (!UUID_REGEX.test(modId)) {
    throw new Error('Valid target artifact UUID is required to submit a compliance appeal.')
  }

  const appealStatement = String(payload?.appeal_statement || '').trim()
  if (appealStatement.length < 15) {
    throw new Error(
      'Please provide a clear compliance appeal explanation (at least 15 characters).'
    )
  }

  const requestedOutcomeRaw = String(payload?.requested_outcome || 'clear_tier_0')
    .trim()
    .toLowerCase()
  const requestedOutcome = [
    'clear_tier_0',
    'reclassify_tier',
    'false_positive_malware',
  ].includes(requestedOutcomeRaw)
    ? requestedOutcomeRaw
    : 'clear_tier_0'

  const suggestedTierRaw = Number(payload?.suggested_tier ?? 0)
  const suggestedTier =
    requestedOutcome === 'reclassify_tier' &&
    Number.isFinite(suggestedTierRaw) &&
    suggestedTierRaw >= 0 &&
    suggestedTierRaw <= 4
      ? Math.round(suggestedTierRaw)
      : 0

  const referenceUrl = String(payload?.reference_url || '').trim().slice(0, 400) || null

  const { data: modRow, error: modErr } = await gameDb
    .from('mods')
    .select('id, name, master_author, mason_id, compliance_tier, status, status_reason')
    .eq('id', modId)
    .maybeSingle()

  if (modErr || !modRow) {
    throw new Error('Target artifact was not found in this workspace.')
  }

  const tier = Number(modRow.compliance_tier ?? 0)
  if (tier === 7 || tier === 6) {
    throw new Error('This record is subject to a non-counterable federal statutory hold and is not eligible for creator appeal.')
  }
  if (tier < 1 || tier > 8) {
    throw new Error('This artifact is already Clean / Public Safe (Tier 0) and has no active compliance flag.')
  }

  // Verify Linked Mason ownership
  const { data: ownedMasons } = await gameDb
    .from('masons')
    .select('id, name')
    .eq('profile_id', v_user_id)

  const ownedMasonIds = new Set<string>(
    (ownedMasons || []).map((m: any) => String(m?.id || ''))
  )
  const ownedMasonNamesLower = new Set<string>(
    (ownedMasons || [])
      .map((m: any) => String(m?.name || '').trim().toLowerCase())
      .filter(Boolean)
  )

  const modMasonId = String(modRow.mason_id || '').trim()
  const modAuthorLower = String(modRow.master_author || '').trim().toLowerCase()
  const isOwner =
    (modMasonId && (ownedMasonIds.has(modMasonId) || modMasonId === v_user_id)) ||
    (modAuthorLower && ownedMasonNamesLower.has(modAuthorLower))

  if (!isOwner) {
    throw new Error(
      'Forbidden: Only the Linked Creator of this artifact can submit a compliance appeal.'
    )
  }

  const ensuredAuthorId = await ensureSpokeProfileExists(
    gameDb,
    v_user_id,
    derivePairwiseSpokeDefaultUsername(v_user_id)
  )
  if (!ensuredAuthorId) {
    throw new Error('Unable to verify creator profile on target Spoke.')
  }

  const primaryMasonName =
    (ownedMasons || [])[0]?.name || modRow.master_author || 'Creator'
  const nowIso = new Date().toISOString()

  const appealMeta = {
    mod_id: modId,
    mod_name: String(modRow.name || 'Artifact'),
    flagged_tier: tier,
    flagged_status: String(modRow.status || 'pending'),
    flagged_reason: sanitizePublicFlagReason(modRow.status_reason),
    requested_outcome: requestedOutcome,
    suggested_tier: suggestedTier,
    reference_url: referenceUrl,
    mason_id: (ownedMasons || [])[0]?.id || modMasonId || null,
    mason_name: String(primaryMasonName),
    appeal_statement: appealStatement.slice(0, 2000),
    appeal_outcome: 'PENDING',
    submitted_at: nowIso,
  }

  // Reuse an existing OPEN Compliance Appeal ticket for this mod if one is already open
  const { data: existingOpen } = await gameDb
    .from('sanctuary_tickets')
    .select('id, metadata')
    .eq('ticket_type', 'Compliance Appeal')
    .eq('target_mod_id', modId)
    .eq('author_id', ensuredAuthorId)
    .in('status', ['OPEN', 'PENDING', 'IN_PROGRESS', 'ESCALATED'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  let savedTicket: any = null
  const ticketTitle = `[Compliance Appeal • T${tier}] ${String(modRow.name || modId).slice(0, 120)}`

  if (existingOpen?.id) {
    const prevMeta =
      existingOpen.metadata && typeof existingOpen.metadata === 'object'
        ? existingOpen.metadata
        : {}
    const { data: updTk, error: updErr } = await gameDb
      .from('sanctuary_tickets')
      .update({
        title: ticketTitle,
        description: appealStatement.slice(0, 2000),
        status: 'OPEN',
        escalated_scope: 'oversight',
        updated_at: nowIso,
        metadata: {
          ...prevMeta,
          target_mod_id: modId,
          target_mod_name: String(modRow.name || 'Artifact'),
          compliance_appeal_meta: appealMeta,
        },
      })
      .eq('id', existingOpen.id)
      .select('*')
      .single()
    if (updErr) throw updErr
    savedTicket = updTk
  } else {
    const { data: insTk, error: insErr } = await gameDb
      .from('sanctuary_tickets')
      .insert({
        author_id: ensuredAuthorId,
        ticket_type: 'Compliance Appeal',
        status: 'OPEN',
        escalated_scope: 'oversight',
        title: ticketTitle,
        description: appealStatement.slice(0, 2000),
        target_mod_id: modId,
        metadata: {
          target_mod_id: modId,
          target_mod_name: String(modRow.name || 'Artifact'),
          spoke_id: String(game?.id || ''),
          compliance_appeal_meta: appealMeta,
        },
      })
      .select('*')
      .single()
    if (insErr) throw insErr
    savedTicket = insTk
  }

  // Alert Spoke Oversight & Wayfinder staff
  try {
    const { data: spokeStaff } = await gameDb
      .from('profiles')
      .select('id')
      .in('role', ['wayfinder', 'oversight', 'admin'])
      .limit(15)

    for (const st of spokeStaff || []) {
      if (!st?.id || String(st.id) === ensuredAuthorId) continue
      await gameDb.from('notifications').insert({
        user_id: st.id,
        actor_id: ensuredAuthorId,
        type: 'compliance_appeal_filed',
        reference_id: modId,
        title: `Compliance Appeal Filed (T${tier}) — ${String(modRow.name || 'Artifact')}`,
        message: `${primaryMasonName} submitted a Compliance Appeal on "${String(modRow.name || 'Artifact')}" (${formatComplianceTierSummary(tier)}). Review it in Oversight Compliance.`,
      })
    }
  } catch (notifErr) {
    console.warn('Compliance appeal staff notification warning:', notifErr)
  }

  await writeDualAuditLog({
    supabaseAdmin: tier >= 5 ? supabaseAdmin : undefined,
    gameDb,
    gameName: game?.name || game?.schema_id || 'Partner Spoke',
    hubActorId: v_hub_user_id || ensuredAuthorId,
    spokeActorId: ensuredAuthorId,
    action: `Submitted Creator Compliance Appeal (Tier ${tier})`,
    hubTable: 'compliance_appeals',
    spokeTable: 'compliance_appeals',
    targetName: String(modRow.name || modId),
    reason: appealStatement.slice(0, 500),
    changes: {
      appeal_status: { to: 'OPEN' },
      flagged_tier: { to: tier },
      requested_outcome: { to: requestedOutcome },
    },
  })

  return {
    success: true,
    appeal: serializeAppealTicket(savedTicket),
  }
}

export async function handleListSpokeComplianceAppeals(ctx: {
  gameDb: any
  callerSpokeRole: string
  callerRoleScopes: string[] | null
  isFoundryTestNodeKeeper: boolean
}) {
  const { gameDb, callerSpokeRole, callerRoleScopes, isFoundryTestNodeKeeper } = ctx
  const canReviewCompliance =
    isFoundryTestNodeKeeper ||
    callerSpokeRole === 'wayfinder' ||
    callerSpokeRole === 'admin' ||
    (callerSpokeRole === 'oversight' &&
      hasSpokeStaffScope(
        callerSpokeRole,
        callerRoleScopes,
        'compliance',
        isFoundryTestNodeKeeper
      ))

  if (!canReviewCompliance) {
    throw new Error('Forbidden: Oversight Compliance clearance required')
  }

  const { data: rows, error } = await gameDb
    .from('sanctuary_tickets')
    .select('*')
    .eq('ticket_type', 'Compliance Appeal')
    .order('updated_at', { ascending: false })
    .limit(200)

  if (error) throw error

  const appeals = (rows || [])
    .map(serializeAppealTicket)
    .filter(Boolean)

  return { appeals }
}

export async function handleResolveSpokeComplianceAppeal(ctx: {
  payload: any
  game?: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeRole: string
  callerRoleScopes: string[] | null
  isFoundryTestNodeKeeper: boolean
  supabaseAdmin?: any
}) {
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

  const canReviewCompliance =
    isFoundryTestNodeKeeper ||
    callerSpokeRole === 'wayfinder' ||
    callerSpokeRole === 'admin' ||
    (callerSpokeRole === 'oversight' &&
      hasSpokeStaffScope(
        callerSpokeRole,
        callerRoleScopes,
        'compliance',
        isFoundryTestNodeKeeper
      ))

  if (!canReviewCompliance) {
    throw new Error('Forbidden: Oversight Compliance clearance required')
  }

  const modId = String(payload?.mod_id || '').trim()
  if (!UUID_REGEX.test(modId)) {
    throw new Error('Valid target mod_id is required')
  }

  const decision = String(payload?.decision || '').trim().toLowerCase()
  if (!['clear_tier_0', 'adjust_tier', 'uphold_flag'].includes(decision)) {
    throw new Error('Invalid appeal decision')
  }

  const note = String(payload?.resolution_note || '').trim()
  if (note.length < 3) {
    throw new Error('Resolution reason is required.')
  }

  const { data: existingMod, error: fetchErr } = await gameDb
    .from('mods')
    .select('id, name, master_author, mason_id, compliance_tier, status, status_reason')
    .eq('id', modId)
    .maybeSingle()

  if (fetchErr || !existingMod) {
    throw new Error('Target artifact not found in Spoke registry')
  }

  const currentTier = Number(existingMod.compliance_tier ?? 1)
  if (currentTier === 7) {
    throw new Error('Tier 7 REPORT Act records are sealed under Keepers Core statutory preservation.')
  }

  let nextTier = currentTier
  if (decision === 'clear_tier_0') {
    nextTier = 0
  } else if (decision === 'adjust_tier') {
    const requested = Math.round(Number(payload?.next_tier ?? currentTier))
    if (!Number.isFinite(requested) || requested < 0 || requested > 8 || requested === 7) {
      throw new Error('Adjusted compliance tier must be 0–6 or 8.')
    }
    nextTier = requested
  }

  const nextStatus = nextTier >= 8 ? 'blacklisted' : 'verified'

  const { data: updatedMod, error: updErr } = await gameDb
    .from('mods')
    .update({
      compliance_tier: nextTier,
      status: nextStatus,
      has_pending_flag: false,
      status_reason: note.slice(0, 1000),
      updated_at: new Date().toISOString(),
    })
    .eq('id', modId)
    .select('*')
    .single()

  if (updErr) throw updErr

  // Force appeal ticket closure + linked Mason notification even when upholding the same tier
  const { data: openAppealTickets } = await gameDb
    .from('sanctuary_tickets')
    .select('id, author_id, metadata')
    .eq('ticket_type', 'Compliance Appeal')
    .eq('target_mod_id', modId)
    .in('status', ['OPEN', 'PENDING', 'IN_PROGRESS', 'ESCALATED'])
    .order('created_at', { ascending: false })
    .limit(5)

  const nowIso = new Date().toISOString()
  const outcome =
    nextTier === 0
      ? 'CLEARED'
      : decision === 'uphold_flag' || nextTier === currentTier
        ? 'UPHELD'
        : 'ADJUSTED'
  const nextTicketStatus = outcome === 'UPHELD' ? 'REJECTED' : 'RESOLVED'

  for (const tk of openAppealTickets || []) {
    const prevMeta =
      tk?.metadata && typeof tk.metadata === 'object' ? tk.metadata : {}
    const prevAppealMeta =
      prevMeta.compliance_appeal_meta &&
      typeof prevMeta.compliance_appeal_meta === 'object'
        ? prevMeta.compliance_appeal_meta
        : {}

    await gameDb
      .from('sanctuary_tickets')
      .update({
        status: nextTicketStatus,
        updated_at: nowIso,
        metadata: {
          ...prevMeta,
          compliance_appeal_meta: {
            ...prevAppealMeta,
            appeal_outcome: outcome,
            resolved_tier: nextTier,
            resolution_note: note.slice(0, 1000),
            resolved_at: nowIso,
            resolved_by: v_user_id,
          },
        },
      })
      .eq('id', tk.id)
  }

  const linkedMason = await resolveModLinkedMason(gameDb, updatedMod)
  const recipientCandidate =
    linkedMason.profile_id ||
    (openAppealTickets?.[0]?.author_id
      ? String(openAppealTickets[0].author_id)
      : null)
  const safeRecipientId = await resolveSafeSpokeProfileId(gameDb, recipientCandidate)
  const safeActorId = await resolveSafeSpokeProfileId(gameDb, v_user_id)

  if (safeRecipientId) {
    const modName = String(updatedMod.name || 'Artifact')
    const outcomeTitle =
      outcome === 'CLEARED'
        ? `Compliance Appeal Approved (Tier 0) — ${modName}`
        : outcome === 'ADJUSTED'
          ? `Compliance Appeal Adjusted (T${nextTier}) — ${modName}`
          : `Compliance Appeal Reviewed (Upheld T${nextTier}) — ${modName}`
    const outcomeBody =
      outcome === 'CLEARED'
        ? `Oversight approved your compliance appeal for "${modName}" and restored Clean / Public Safe (T0) visibility. Note: ${note}`
        : outcome === 'ADJUSTED'
          ? `Oversight reviewed your compliance appeal for "${modName}" and updated its classification to ${formatComplianceTierSummary(nextTier)}. Note: ${note}`
          : `Oversight reviewed your compliance appeal for "${modName}" and upheld ${formatComplianceTierSummary(nextTier)}. Note: ${note}`

    try {
      await gameDb.from('notifications').insert({
        user_id: safeRecipientId,
        actor_id: safeActorId,
        type: 'compliance_appeal_resolved',
        reference_id: modId,
        title: outcomeTitle,
        message: outcomeBody,
      })
    } catch {
      // Best-effort notification
    }
  }

  await writeDualAuditLog({
    supabaseAdmin: currentTier >= 5 || nextTier >= 5 ? supabaseAdmin : undefined,
    gameDb,
    gameName: game?.name || game?.schema_id || 'Partner Spoke',
    hubActorId: v_hub_user_id || safeActorId || v_user_id,
    spokeActorId: safeActorId || v_user_id,
    action: `Resolved Compliance Appeal (${outcome} -> Tier ${nextTier})`,
    hubTable: 'compliance_appeals',
    spokeTable: 'compliance_appeals',
    targetName: String(updatedMod.name || modId),
    reason: note.slice(0, 500),
    changes: {
      appeal_outcome: { from: 'PENDING', to: outcome },
      compliance_tier: { from: currentTier, to: nextTier },
      status: { from: existingMod.status, to: nextStatus },
    },
  })

  return {
    success: true,
    outcome,
    mod: updatedMod,
  }
}
