/// <reference path="../deno.d.ts" />
import { UUID_REGEX, createSpokeClient } from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { writeDualAuditLog } from './gatewayAuditLogger.ts'
import {
  derivePairwiseSpokeUserId,
  selectSpokeProfilesViaGateway,
} from './pairwiseSpokeIdentity.ts'

async function resolveSpokeDbForAudit(supabaseAdmin: any, spokeId?: string | null) {
  const clean = String(spokeId || '').trim()
  if (!UUID_REGEX.test(clean)) return null
  try {
    const resolved = await resolveGameWithServiceKey(supabaseAdmin, clean)
    if (!resolved?.game?.supabase_url || !resolved?.serviceKey) return null
    return createSpokeClient(
      resolved.game.supabase_url,
      resolved.game.supabase_anon_key || '',
      resolved.serviceKey
    )
  } catch {
    return null
  }
}

const VALID_INFRACTION_TYPES = new Set([
  'dmca_sla_overdue',
  'dmca_counter_overdue',
  'take_it_down_sla_overdue',
  'take_it_down_36h_auto_purge',
  'report_act_escalation',
  'malware_sla',
  'compliance_covenant',
  'other',
])

const VALID_SEVERITIES = new Set(['warning', 'strike', 'critical'])
const VALID_STATUSES = new Set(['open', 'acknowledged', 'resolved'])

async function notifySpokeWayfindersBestEffort(params: {
  supabaseAdmin: any
  spokeId: string
  referenceId: string | null
  message: string
}) {
  const { supabaseAdmin, spokeId, referenceId, message } = params
  if (!UUID_REGEX.test(spokeId)) return
  try {
    const resolved = await resolveGameWithServiceKey(supabaseAdmin, spokeId)
    if (!resolved?.game?.supabase_url || !resolved?.serviceKey) return
    const spokeDb = createSpokeClient(
      resolved.game.supabase_url,
      resolved.game.supabase_anon_key || '',
      resolved.serviceKey
    )
    const { data: staffRows } = await selectSpokeProfilesViaGateway(spokeDb, {
      roles: ['wayfinder', 'oversight', 'admin'],
      excludeBanned: true,
      limit: 25,
    })

    const recipientIds = Array.from(
      new Set(
        (staffRows || [])
          .filter((r: any) => r?.id && !r?.is_banned)
          .map((r: any) => String(r.id))
      )
    )
    if (recipientIds.length === 0) return

    const inserts = recipientIds.map((uid) => ({
      user_id: uid,
      type: 'system_broadcast',
      reference_id: referenceId,
      message: message.slice(0, 480),
      is_read: false,
    }))
    await spokeDb.from('notifications').insert(inserts)
  } catch (err) {
    console.warn('Best-effort Spoke Wayfinder notification warning:', err)
  }
}

export async function handleListSpokeInfractions(ctx: {
  payload: any
  game?: any
  hubRole: string
  callerSpokeRole?: string
  callerRoleScopes?: string[] | null
  supabaseAdmin: any
}) {
  const { payload, game, hubRole, callerSpokeRole, callerRoleScopes, supabaseAdmin } = ctx
  const isKeeper = hubRole === 'keeper'
  const cleanSpokeRole = String(callerSpokeRole || '').toLowerCase()
  const hasComplianceScope =
    cleanSpokeRole !== 'oversight' ||
    !Array.isArray(callerRoleScopes) ||
    callerRoleScopes.length === 0 ||
    callerRoleScopes.map((s) => String(s || '').toLowerCase()).includes('compliance')
  const isSpokeStaff =
    Boolean(game?.id) &&
    ['wayfinder', 'oversight', 'admin'].includes(cleanSpokeRole) &&
    hasComplianceScope

  if (!isKeeper && !isSpokeStaff) {
    throw new Error('Forbidden: Wayfinder, Oversight, or Keeper clearance required to inspect compliance infractions')
  }

  let q = supabaseAdmin
    .from('spoke_compliance_infractions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200)

  if (!isKeeper && game?.id) {
    q = q.eq('spoke_id', game.id)
  } else if (payload?.spoke_id && UUID_REGEX.test(String(payload.spoke_id))) {
    q = q.eq('spoke_id', String(payload.spoke_id))
  }

  if (payload?.dmca_notice_id && UUID_REGEX.test(String(payload.dmca_notice_id))) {
    q = q.eq('dmca_notice_id', String(payload.dmca_notice_id))
  }

  if (payload?.status && VALID_STATUSES.has(String(payload.status).toLowerCase())) {
    q = q.eq('status', String(payload.status).toLowerCase())
  }

  const { data: rows, error } = await q
  if (error) throw error

  const openCountsBySpoke: Record<string, number> = {}
  const strikeCountsBySpoke: Record<string, number> = {}

  let summaryRows = rows || []
  if (isKeeper && (payload?.spoke_id || payload?.dmca_notice_id)) {
    const { data: allRows } = await supabaseAdmin
      .from('spoke_compliance_infractions')
      .select('spoke_id, severity, status')
      .limit(500)
    if (allRows) summaryRows = allRows
  }

  for (const row of summaryRows) {
    const sid = String(row?.spoke_id || '').trim()
    if (!sid) continue
    const st = String(row?.status || 'open').toLowerCase()
    const sev = String(row?.severity || 'strike').toLowerCase()
    if (st !== 'resolved') {
      openCountsBySpoke[sid] = (openCountsBySpoke[sid] || 0) + 1
    }
    if (sev === 'strike' || sev === 'critical') {
      strikeCountsBySpoke[sid] = (strikeCountsBySpoke[sid] || 0) + 1
    }
  }

  return {
    ok: true,
    infractions: rows || [],
    open_counts_by_spoke: openCountsBySpoke,
    strike_counts_by_spoke: strikeCountsBySpoke,
  }
}

export async function handleKeeperPushSpokeDmcaAlert(ctx: {
  payload: any
  v_user_id: string
  hubRole: string
  hubIsBanned: boolean
  supabaseAdmin: any
}) {
  const { payload, v_user_id, hubRole, hubIsBanned, supabaseAdmin } = ctx
  if (hubRole !== 'keeper' || hubIsBanned) {
    throw new Error('Forbidden: Only Keepers can dispatch Partner Spoke SLA alerts')
  }

  const rawNoticeId = String(payload?.notice_id || '').trim()
  let notice: any = null
  if (rawNoticeId && UUID_REGEX.test(rawNoticeId)) {
    const { data: noticeRow, error: noticeErr } = await supabaseAdmin
      .from('dmca_compliance_notices')
      .select('*')
      .eq('id', rawNoticeId)
      .maybeSingle()
    if (noticeErr) throw noticeErr
    notice = noticeRow
  }

  const targetSpokeId = String(
    payload?.spoke_id || notice?.target_spoke_id || ''
  ).trim()
  if (!UUID_REGEX.test(targetSpokeId)) {
    throw new Error('Valid target Partner Spoke UUID is required')
  }

  const { data: spokeRow, error: spokeErr } = await supabaseAdmin
    .from('sanctuary_games')
    .select('id, name, schema_id')
    .eq('id', targetSpokeId)
    .maybeSingle()
  if (spokeErr || !spokeRow) {
    throw new Error('Target Partner Spoke not found')
  }

  const spokeName = String(spokeRow.name || spokeRow.schema_id || 'Partner Spoke').trim()
  const targetAudience = `${spokeName} Wayfinders`
  const noticeRef = notice?.id ? `#${String(notice.id).slice(0, 8)}` : null
  const customNote = String(payload?.directive_note || payload?.message || '').trim()
  const targetLabel = String(payload?.target_title || '').trim()
  const overdueSummary = String(payload?.overdue_summary || '').trim()

  const defaultTitle = noticeRef
    ? `DMCA Escalation — Notice ${noticeRef}`
    : `Compliance Directive — ${spokeName}`

  const alertTitle = String(payload?.title || defaultTitle).trim().slice(0, 180)
  const alertDescription = String(
    payload?.description ||
      (noticeRef
        ? `Immediate Wayfinder & Oversight triage required for DMCA Notice ${noticeRef}${targetLabel ? ` (${targetLabel})` : ''}.`
        : `Immediate Partner Spoke compliance review required by Sanctuary Foundry Keepers.`)
  )
    .trim()
    .slice(0, 250)

  const humanizeRelayStatus = (rawStatus?: string | null): string => {
    const up = String(rawStatus || '').trim().toUpperCase()
    if (up === 'COUNTER_NOTICE_PENDING_10_14D') return 'Counter-Notice Window (10–14 Business Days)'
    if (up === 'SPOKE_PENDING_SLA') return 'Pending 48h Spoke SLA'
    if (up === 'HUB_PENDING_TRIAGE') return 'Pending Triage'
    if (up === 'AUTHORITY_HOLD') return 'Paused — Authority Verification'
    if (up === 'VALIDATED_TIER1_HOLD' || up === 'VALIDATED_TIER5_HOLD' || up === 'VALIDATED_TAKEDOWN' || up === 'VALIDATED_HOLD') return 'Validated — Soft-Hidden (Tier 5 • DMCA)'
    if (up === 'VALIDATED_PERMANENT_SUPPRESSION') return 'Validated — Permanent Suppression (Tier 6 • TAKE IT DOWN)'
    if (up === 'ESCALATED_REPORT_ACT_TIER7' || up === 'ESCALATED_REPORT_ACT_TIER6') return 'Escalated — Tier 7 REPORT Act Vault'
    if (up === 'RESTORED') return 'Restored (Tier 0)'
    if (up === 'REJECTED') return 'Rejected'
    return String(rawStatus || '').replace(/_/g, ' ').trim()
  }

  const formattedTargetRefs = Array.isArray(notice?.target_identifiers)
    ? notice.target_identifiers
        .map((tok: any) => {
          const s = String(tok || '').trim()
          return UUID_REGEX.test(s) ? `#${s.slice(0, 8)}` : s
        })
        .filter(Boolean)
    : []

  const bodyLines = [
    `## Partner Spoke Compliance Escalation${noticeRef ? ` (${noticeRef})` : ''}`,
    '',
    `Sanctuary Foundry Keepers Core requires immediate Wayfinder / Oversight action on **${spokeName}**.`,
    '',
    noticeRef ? `- **Notice Reference:** ${noticeRef}` : null,
    targetLabel ? `- **Reported Target:** ${targetLabel}` : null,
    notice?.relay_status ? `- **Current Queue Status:** ${humanizeRelayStatus(notice.relay_status)}` : null,
    overdueSummary ? `- **Statutory Window Status:** ${overdueSummary}` : null,
    !targetLabel && formattedTargetRefs.length > 0
      ? `- **Target Reference:** ${formattedTargetRefs.join(', ')}`
      : null,
    customNote ? `- **Keeper Directive:** ${customNote}` : null,
  ].filter((line) => line !== null)

  const finalMessage =
    payload?.full_markdown_override && String(payload.full_markdown_override).trim().length > 10
      ? String(payload.full_markdown_override).trim()
      : bodyLines.join('\n')

  const isUrgent = payload?.is_urgent !== false
  const actionRequired = String(
    payload?.action_required || 'Immediate DMCA / SLA Triage Required'
  )
    .trim()
    .slice(0, 140)

  const { data: createdBroadcast, error: bcastErr } = await supabaseAdmin
    .from('keeper_system_broadcasts')
    .insert({
      title: alertTitle,
      description: alertDescription,
      message: finalMessage,
      category: String(payload?.category || 'Compliance_Internal').trim() || 'Compliance_Internal',
      // Confidential Spoke Legal / DMCA Notices MUST stay in Internal_Pipeline so anon users cannot read them and Citizen Web Push never fires
      target_audience: 'Internal_Pipeline',
      action_required: actionRequired,
      is_pinned: 'false',
      is_active: false,
      author_id: v_user_id,
    })
    .select('*')
    .single()
  if (bcastErr) throw bcastErr

  let createdInfraction: any = null
  if (payload?.record_infraction === true) {
    const rawType = String(payload?.infraction_type || 'dmca_sla_overdue').trim().toLowerCase()
    const infractionType = VALID_INFRACTION_TYPES.has(rawType) ? rawType : 'dmca_sla_overdue'
    const rawSeverity = String(payload?.infraction_severity || 'strike').trim().toLowerCase()
    const severity = VALID_SEVERITIES.has(rawSeverity) ? rawSeverity : 'strike'
    const infractionReason = String(
      payload?.infraction_reason ||
        customNote ||
        (noticeRef
          ? `Statutory DMCA compliance window overdue on Notice ${noticeRef}${overdueSummary ? ` (${overdueSummary})` : ''}.`
          : 'Partner Spoke SLA compliance violation recorded by Keepers Core.')
    )
      .trim()
      .slice(0, 1200)

    const { data: infRow, error: infErr } = await supabaseAdmin
      .from('spoke_compliance_infractions')
      .insert({
        spoke_id: targetSpokeId,
        spoke_name: spokeName,
        dmca_notice_id: notice?.id || null,
        alert_broadcast_id: createdBroadcast?.id || null,
        infraction_type: infractionType,
        severity,
        title: alertTitle,
        reason: infractionReason,
        status: 'open',
        issued_by: v_user_id,
        metadata: {
          overdue_summary: overdueSummary || null,
          target_title: targetLabel || null,
          relay_status_at_issue: notice?.relay_status || null,
        },
      })
      .select('*')
      .single()
    if (infErr) throw infErr
    createdInfraction = infRow
  }

  if (notice?.id) {
    const prevMeta = notice.metadata && typeof notice.metadata === 'object' ? notice.metadata : {}
    const prevCount = Number(prevMeta.wayfinder_escalation_count || 0)
    await supabaseAdmin
      .from('dmca_compliance_notices')
      .update({
        metadata: {
          ...prevMeta,
          last_wayfinder_alert_id: createdBroadcast?.id || null,
          last_wayfinder_alert_at: new Date().toISOString(),
          wayfinder_escalation_count: prevCount + 1,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', notice.id)
  }

  await notifySpokeWayfindersBestEffort({
    supabaseAdmin,
    spokeId: targetSpokeId,
    referenceId: createdBroadcast?.id || null,
    message: `Sanctuary Foundry Keepers pushed an Urgent Compliance Alert: ${alertTitle}`,
  })

  const alertSpokeDb = await resolveSpokeDbForAudit(supabaseAdmin, targetSpokeId)
  const alertSpokeActorId = await derivePairwiseSpokeUserId(targetSpokeId, v_user_id).catch(() => null)
  await writeDualAuditLog({
    supabaseAdmin,
    gameDb: alertSpokeDb,
    gameName: spokeName,
    hubActorId: v_user_id,
    spokeActorId: alertSpokeActorId,
    action: createdInfraction
      ? `Pushed Spoke DMCA Alert & Logged Infraction (${createdInfraction.severity})`
      : 'Pushed Urgent Spoke DMCA Wayfinder Alert',
    hubTable: createdInfraction ? 'spoke_compliance_infractions' : 'keeper_system_broadcasts',
    spokeTable: 'spoke_compliance_infractions',
    hubTargetName: `${spokeName}${noticeRef ? ` • ${noticeRef}` : ''}`,
    spokeTargetName: noticeRef || alertTitle,
    reason: customNote || alertDescription,
    changes: createdInfraction
      ? {
          severity: { to: createdInfraction.severity },
          status: { to: 'open' },
        }
      : {
          alert_status: { to: 'active' },
        },
  })

  return {
    ok: true,
    broadcast: createdBroadcast,
    infraction: createdInfraction,
    target_audience: targetAudience,
  }
}

export async function handleKeeperRecordSpokeInfraction(ctx: {
  payload: any
  v_user_id: string
  hubRole: string
  hubIsBanned: boolean
  supabaseAdmin: any
}) {
  const { payload, v_user_id, hubRole, hubIsBanned, supabaseAdmin } = ctx
  if (hubRole !== 'keeper' || hubIsBanned) {
    throw new Error('Forbidden: Only Keepers can record Partner Spoke compliance infractions')
  }

  const targetSpokeId = String(payload?.spoke_id || '').trim()
  if (!UUID_REGEX.test(targetSpokeId)) {
    throw new Error('Valid target Partner Spoke UUID is required')
  }

  const { data: spokeRow, error: spokeErr } = await supabaseAdmin
    .from('sanctuary_games')
    .select('id, name, schema_id')
    .eq('id', targetSpokeId)
    .maybeSingle()
  if (spokeErr || !spokeRow) {
    throw new Error('Target Partner Spoke not found')
  }

  const spokeName = String(spokeRow.name || spokeRow.schema_id || 'Partner Spoke').trim()
  const rawType = String(payload?.infraction_type || 'compliance_covenant').trim().toLowerCase()
  const infractionType = VALID_INFRACTION_TYPES.has(rawType) ? rawType : 'other'
  const rawSeverity = String(payload?.severity || 'strike').trim().toLowerCase()
  const severity = VALID_SEVERITIES.has(rawSeverity) ? rawSeverity : 'strike'

  const cleanTitle = String(payload?.title || '').trim().slice(0, 180)
  const cleanReason = String(payload?.reason || '').trim().slice(0, 1500)
  if (cleanTitle.length < 3 || cleanReason.length < 5) {
    throw new Error('Infraction title (>= 3 chars) and reason (>= 5 chars) are required')
  }

  const rawNoticeId = String(payload?.dmca_notice_id || '').trim()
  const dmcaNoticeId = rawNoticeId && UUID_REGEX.test(rawNoticeId) ? rawNoticeId : null

  let alertBroadcastId: string | null = null
  if (payload?.push_wayfinder_alert === true) {
    const targetAudience = `${spokeName} Wayfinders`
    const { data: createdBroadcast, error: bcastErr } = await supabaseAdmin
      .from('keeper_system_broadcasts')
      .insert({
        title: `[Compliance ${severity.toUpperCase()}] ${cleanTitle}`,
        description: cleanReason.slice(0, 245),
        message: [
          `## Partner Spoke Compliance Infraction Recorded`,
          '',
          `- **Partner Spoke:** ${spokeName}`,
          `- **Severity:** \`${severity.toUpperCase()}\``,
          `- **Classification:** \`${infractionType}\``,
          dmcaNoticeId ? `- **Linked DMCA Notice:** \`#${dmcaNoticeId.slice(0, 8)}\`` : null,
          '',
          `### Details & Required Remediation`,
          cleanReason,
        ]
          .filter((l) => l !== null)
          .join('\n'),
        category: 'Compliance_Internal',
        target_audience: 'Internal_Pipeline',
        action_required: 'Immediate Compliance Remediation Required',
        is_pinned: 'false',
        is_active: false,
        author_id: v_user_id,
      })
      .select('id')
      .single()
    if (!bcastErr && createdBroadcast?.id) {
      alertBroadcastId = String(createdBroadcast.id)
      await notifySpokeWayfindersBestEffort({
        supabaseAdmin,
        spokeId: targetSpokeId,
        referenceId: alertBroadcastId,
        message: `Sanctuary Foundry Keepers recorded a ${severity.toUpperCase()} compliance infraction: ${cleanTitle}`,
      })
    }
  }

  const { data: createdInfraction, error: infErr } = await supabaseAdmin
    .from('spoke_compliance_infractions')
    .insert({
      spoke_id: targetSpokeId,
      spoke_name: spokeName,
      dmca_notice_id: dmcaNoticeId,
      alert_broadcast_id: alertBroadcastId,
      infraction_type: infractionType,
      severity,
      title: cleanTitle,
      reason: cleanReason,
      status: 'open',
      issued_by: v_user_id,
      metadata: payload?.metadata && typeof payload.metadata === 'object' ? payload.metadata : {},
    })
    .select('*')
    .single()
  if (infErr) throw infErr

  const infSpokeDb = await resolveSpokeDbForAudit(supabaseAdmin, targetSpokeId)
  const infSpokeActorId = await derivePairwiseSpokeUserId(targetSpokeId, v_user_id).catch(() => null)
  await writeDualAuditLog({
    supabaseAdmin,
    gameDb: infSpokeDb,
    gameName: spokeName,
    hubActorId: v_user_id,
    spokeActorId: infSpokeActorId,
    action: `Recorded Spoke Compliance Infraction (${severity})`,
    hubTable: 'spoke_compliance_infractions',
    spokeTable: 'spoke_compliance_infractions',
    hubTargetName: `${spokeName} • ${cleanTitle}`,
    spokeTargetName: cleanTitle,
    reason: cleanReason,
    changes: {
      infraction_type: { to: infractionType },
      severity: { to: severity },
      status: { to: 'open' },
    },
  })

  return {
    ok: true,
    infraction: createdInfraction,
    alert_broadcast_id: alertBroadcastId,
  }
}

export async function handleKeeperUpdateSpokeInfraction(ctx: {
  payload: any
  v_user_id: string
  hubRole: string
  hubIsBanned: boolean
  supabaseAdmin: any
}) {
  const { payload, v_user_id, hubRole, hubIsBanned, supabaseAdmin } = ctx
  if (hubRole !== 'keeper' || hubIsBanned) {
    throw new Error('Forbidden: Only Keepers can update or resolve Partner Spoke infractions')
  }

  const infractionId = String(payload?.infraction_id || '').trim()
  if (!UUID_REGEX.test(infractionId)) {
    throw new Error('Valid infraction_id UUID is required')
  }

  const nextStatus = String(payload?.status || 'resolved').trim().toLowerCase()
  if (!VALID_STATUSES.has(nextStatus)) {
    throw new Error('Invalid infraction status')
  }

  const resolutionNotes = String(payload?.resolution_notes || '').trim().slice(0, 1200)
  const nowIso = new Date().toISOString()

  const updates: Record<string, any> = {
    status: nextStatus,
    updated_at: nowIso,
  }
  if (nextStatus === 'resolved') {
    updates.resolved_by = v_user_id
    updates.resolved_at = nowIso
    if (resolutionNotes) updates.resolution_notes = resolutionNotes
  } else if (nextStatus === 'open') {
    updates.resolved_by = null
    updates.resolved_at = null
    if (resolutionNotes) updates.resolution_notes = resolutionNotes
  }

  const { data: updated, error } = await supabaseAdmin
    .from('spoke_compliance_infractions')
    .update(updates)
    .eq('id', infractionId)
    .select('*')
    .single()
  if (error) throw error

  const updSpokeDb = await resolveSpokeDbForAudit(supabaseAdmin, updated.spoke_id)
  const updSpokeActorId = updated.spoke_id
    ? await derivePairwiseSpokeUserId(String(updated.spoke_id), v_user_id).catch(() => null)
    : null
  await writeDualAuditLog({
    supabaseAdmin,
    gameDb: updSpokeDb,
    gameName: updated.spoke_name || 'Keepers Core',
    hubActorId: v_user_id,
    spokeActorId: updSpokeActorId,
    action: `Updated Spoke Infraction Status (${nextStatus})`,
    hubTable: 'spoke_compliance_infractions',
    spokeTable: 'spoke_compliance_infractions',
    hubTargetName: `${updated.spoke_name} • ${updated.title}`,
    spokeTargetName: updated.title,
    reason: resolutionNotes || `Marked ${nextStatus}`,
    changes: {
      status: { to: nextStatus },
    },
  })

  return { ok: true, infraction: updated }
}

export async function handleWayfinderAcknowledgeSpokeInfraction(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeRole: string
  supabaseAdmin: any
}) {
  const { payload, game, gameDb, v_user_id, v_hub_user_id, callerSpokeRole, supabaseAdmin } = ctx
  const hubActorId = v_hub_user_id || v_user_id
  const cleanRole = String(callerSpokeRole || '').toLowerCase()
  if (!['wayfinder', 'oversight', 'admin'].includes(cleanRole)) {
    throw new Error('Forbidden: Only Spoke Wayfinders or Oversight can acknowledge Partner Spoke infractions')
  }

  const infractionId = String(payload?.infraction_id || '').trim()
  if (!UUID_REGEX.test(infractionId)) {
    throw new Error('Valid infraction_id UUID is required')
  }

  const { data: existing, error: exErr } = await supabaseAdmin
    .from('spoke_compliance_infractions')
    .select('*')
    .eq('id', infractionId)
    .eq('spoke_id', game.id)
    .maybeSingle()
  if (exErr || !existing) {
    throw new Error('Compliance infraction not found for this Spoke')
  }
  if (existing.status === 'resolved') {
    return { ok: true, infraction: existing }
  }

  const note = String(payload?.acknowledgment_note || '').trim().slice(0, 1000)
  const nowIso = new Date().toISOString()

  const { data: updated, error: updErr } = await supabaseAdmin
    .from('spoke_compliance_infractions')
    .update({
      status: 'acknowledged',
      acknowledged_by: hubActorId,
      acknowledged_at: nowIso,
      acknowledgment_note: note || existing.acknowledgment_note || 'Acknowledged by Spoke Wayfinder',
      updated_at: nowIso,
    })
    .eq('id', infractionId)
    .eq('spoke_id', game.id)
    .select('*')
    .single()
  if (updErr) throw updErr

  await writeDualAuditLog({
    supabaseAdmin,
    gameDb,
    gameName: updated.spoke_name || game.name || 'Partner Spoke',
    hubActorId,
    spokeActorId: v_user_id,
    action: 'Wayfinder Acknowledged Spoke Compliance Infraction',
    hubTable: 'spoke_compliance_infractions',
    spokeTable: 'spoke_compliance_infractions',
    hubTargetName: `${updated.spoke_name} • ${updated.title}`,
    spokeTargetName: updated.title,
    reason: note || 'Acknowledged by Spoke Wayfinder',
    changes: {
      status: { from: existing.status, to: 'acknowledged' },
    },
  })

  return { ok: true, infraction: updated }
}
