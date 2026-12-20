/// <reference path="../deno.d.ts" />
import { UUID_REGEX } from './cryptoEnvelope.ts'
import {
  hasSpokeStaffScope,
  sanitizeRoleScopesForTarget,
} from './spokeAccessAndOwnership.ts'
import { writeDualAuditLog } from './gatewayAuditLogger.ts'
import { derivePairwiseSpokeDefaultUsername } from './pairwiseSpokeIdentity.ts'
import {
  checkCallerHasHardwarePasskeyOrMfa,
  sanitizeZeroPiiCreatorText,
  validatePublicHttpsUrl,
} from './masonVerificationActions.ts'

export type SpokeStaffTargetRole = 'architect' | 'oversight'

const STAFF_ROLE_RANK: Record<string, number> = {
  citizen: 0,
  mason: 1,
  architect: 2,
  core_dev: 2,
  senior_architect: 3,
  oversight: 4,
  wayfinder: 5,
  admin: 6,
}

function getSpokeRoleRank(role: unknown): number {
  const clean = String(role || 'citizen').trim().toLowerCase()
  return STAFF_ROLE_RANK[clean] ?? 0
}

export async function readSpokeStaffRecruitingFlags(gameDb: any): Promise<{
  accepting_architect_applications: boolean
  accepting_oversight_applications: boolean
}> {
  try {
    const { data } = await gameDb
      .from('global_network_status')
      .select('accepting_architect_applications, accepting_oversight_applications')
      .eq('id', 1)
      .maybeSingle()
    return {
      accepting_architect_applications:
        data?.accepting_architect_applications !== undefined
          ? Boolean(data.accepting_architect_applications)
          : true,
      accepting_oversight_applications:
        data?.accepting_oversight_applications !== undefined
          ? Boolean(data.accepting_oversight_applications)
          : false,
    }
  } catch {
    return {
      accepting_architect_applications: true,
      accepting_oversight_applications: false,
    }
  }
}

export async function computeZeroPiiSpokeStandingSnapshot(params: {
  gameDb: any
  v_user_id: string
  callerSpokeProfile: any
  callerSpokeRole: string
  isCallerBanned: boolean
  passkeyEnrolled: boolean
  authUserCreatedAt?: string | null
}): Promise<Record<string, any>> {
  const {
    gameDb,
    v_user_id,
    callerSpokeProfile,
    callerSpokeRole,
    isCallerBanned,
    passkeyEnrolled,
    authUserCreatedAt,
  } = params

  const createdSource = callerSpokeProfile?.created_at || authUserCreatedAt || null
  const createdMs = createdSource ? Date.parse(String(createdSource)) : NaN
  const tenureDays =
    Number.isFinite(createdMs) && createdMs > 0
      ? Math.max(0, Math.floor((Date.now() - createdMs) / (1000 * 60 * 60 * 24)))
      : 0

  const { data: masonRow } = await gameDb
    .from('masons')
    .select('id, name, is_verified')
    .eq('profile_id', v_user_id)
    .maybeSingle()

  let publishedModsCount = 0
  if (masonRow?.id) {
    const { count } = await gameDb
      .from('mods')
      .select('id', { count: 'exact', head: true })
      .eq('mason_id', masonRow.id)
    publishedModsCount = Number(count || 0)
  }

  const ownerIds = masonRow?.id ? [v_user_id, String(masonRow.id)] : [v_user_id]
  const [{ count: bpCount }, { count: assetCount }] = await Promise.all([
    gameDb
      .from('blueprints')
      .select('id', { count: 'exact', head: true })
      .in('mason_id', ownerIds)
      .eq('is_public', true),
    gameDb
      .from('nexus_assets')
      .select('id', { count: 'exact', head: true })
      .eq('author_id', v_user_id)
      .eq('is_public', true),
  ])

  const isCommBanned = Boolean(callerSpokeProfile?.is_comm_banned)

  return {
    current_spoke_role: String(callerSpokeRole || 'citizen').toLowerCase(),
    account_tenure_days: tenureDays,
    is_verified_mason: Boolean(masonRow?.is_verified),
    verified_mason_name: masonRow?.is_verified ? String(masonRow.name || '') : null,
    published_mods_count: publishedModsCount,
    published_assets_count: Number(bpCount || 0) + Number(assetCount || 0),
    clean_ban_record: !isCallerBanned && !isCommBanned,
    passkey_enrolled: passkeyEnrolled,
  }
}

export async function handleGetMySpokeStaffApplicationState(ctx: {
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeProfile: any
  callerSpokeRole: string
  isCallerBanned: boolean
  userCreatedAt?: string | null
  supabaseAdmin: any
}): Promise<any> {
  const {
    gameDb,
    v_user_id,
    v_hub_user_id,
    callerSpokeProfile,
    callerSpokeRole,
    isCallerBanned,
    userCreatedAt,
    supabaseAdmin,
  } = ctx

  const [recruiting, passkeyEnrolled, { data: myApps }] = await Promise.all([
    readSpokeStaffRecruitingFlags(gameDb),
    checkCallerHasHardwarePasskeyOrMfa(supabaseAdmin, v_hub_user_id || v_user_id),
    gameDb
      .from('spoke_staff_applications')
      .select('*')
      .eq('applicant_profile_id', v_user_id)
      .order('created_at', { ascending: false })
      .limit(10),
  ])

  const standingSnapshot = await computeZeroPiiSpokeStandingSnapshot({
    gameDb,
    v_user_id,
    callerSpokeProfile,
    callerSpokeRole,
    isCallerBanned,
    passkeyEnrolled,
    authUserCreatedAt: userCreatedAt,
  })

  return {
    ok: true,
    ...recruiting,
    passkey_enrolled: passkeyEnrolled,
    standing_snapshot: standingSnapshot,
    my_applications: myApps || [],
  }
}

export async function handleSubmitSpokeStaffApplication(ctx: {
  payload: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeProfile: any
  callerSpokeRole: string
  hubUsername?: string
  isCallerBanned: boolean
  hubCloudPublishingRevoked?: boolean
  userCreatedAt?: string | null
  supabaseAdmin: any
}): Promise<any> {
  const {
    payload,
    gameDb,
    v_user_id,
    v_hub_user_id,
    callerSpokeProfile,
    callerSpokeRole,
    hubUsername,
    isCallerBanned,
    hubCloudPublishingRevoked,
    userCreatedAt,
    supabaseAdmin,
  } = ctx

  if (isCallerBanned || hubCloudPublishingRevoked || callerSpokeProfile?.is_comm_banned) {
    throw new Error('Forbidden: Accounts with active restrictions cannot submit staff applications.')
  }

  const rawTarget = String(payload?.target_role || 'architect').trim().toLowerCase()
  if (rawTarget !== 'architect' && rawTarget !== 'oversight') {
    throw new Error('Target staff role must be architect or oversight.')
  }
  const targetRole: SpokeStaffTargetRole = rawTarget

  if (getSpokeRoleRank(callerSpokeRole) >= getSpokeRoleRank(targetRole)) {
    throw new Error(`Your account already holds ${callerSpokeRole} clearance on this workspace.`)
  }

  const recruiting = await readSpokeStaffRecruitingFlags(gameDb)
  if (targetRole === 'architect' && !recruiting.accepting_architect_applications) {
    throw new Error('Architect applications are currently closed (Invite-Only) on this workspace.')
  }
  if (targetRole === 'oversight' && !recruiting.accepting_oversight_applications) {
    throw new Error('Oversight applications are currently closed (Invite-Only) on this workspace.')
  }

  if (!payload?.age_covenant_attested || !payload?.confidentiality_attested) {
    throw new Error(
      'Confirm both the 18+ Clearance Covenant and Staff Confidentiality & Zero-Abuse Covenant before submitting.'
    )
  }

  const passkeyEnrolled = await checkCallerHasHardwarePasskeyOrMfa(
    supabaseAdmin,
    v_hub_user_id || v_user_id
  )
  if (!passkeyEnrolled) {
    throw new Error(
      'Enroll a Zero-PII FIDO2 Hardware Passkey before submitting a Spoke Staff application.'
    )
  }

  const experienceSummary = sanitizeZeroPiiCreatorText(payload?.experience_summary, 900)
  if (experienceSummary.length < 12) {
    throw new Error('Briefly summarize your modding, triage, or community moderation background.')
  }

  let portfolioUrl: string | null = null
  if (payload?.portfolio_url && String(payload.portfolio_url).trim()) {
    portfolioUrl = validatePublicHttpsUrl(payload.portfolio_url).toString()
  }

  const preferredScopes = sanitizeRoleScopesForTarget(targetRole, payload?.preferred_scopes)
  const availability =
    sanitizeZeroPiiCreatorText(payload?.availability, 80) || 'Part-Time (5-15 hrs/wk)'
  const applicantUsername =
    sanitizeZeroPiiCreatorText(
      callerSpokeProfile?.username || derivePairwiseSpokeDefaultUsername(v_user_id),
      64
    ) || null

  const standingSnapshot = await computeZeroPiiSpokeStandingSnapshot({
    gameDb,
    v_user_id,
    callerSpokeProfile,
    callerSpokeRole,
    isCallerBanned,
    passkeyEnrolled: true,
    authUserCreatedAt: userCreatedAt,
  })

  const nowIso = new Date().toISOString()
  const rowValues = {
    applicant_profile_id: v_user_id,
    applicant_username: applicantUsername,
    target_role: targetRole,
    preferred_scopes: preferredScopes,
    availability,
    experience_summary: experienceSummary,
    portfolio_url: portfolioUrl,
    standing_snapshot: standingSnapshot,
    passkey_verified: true,
    age_covenant_attested: true,
    confidentiality_attested: true,
    status: 'pending',
    updated_at: nowIso,
  }

  const { data: existingPending } = await gameDb
    .from('spoke_staff_applications')
    .select('id')
    .eq('applicant_profile_id', v_user_id)
    .eq('target_role', targetRole)
    .eq('status', 'pending')
    .maybeSingle()

  let savedRow: any = null
  if (existingPending?.id) {
    const { data, error } = await gameDb
      .from('spoke_staff_applications')
      .update(rowValues)
      .eq('id', existingPending.id)
      .select('*')
      .single()
    if (error) throw error
    savedRow = data
  } else {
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
      .from('spoke_staff_applications')
      .insert({ ...rowValues, created_at: nowIso })
      .select('*')
      .single()
    if (error) throw error
    savedRow = data
  }

  return {
    ok: true,
    application: savedRow,
  }
}

export async function handleWithdrawSpokeStaffApplication(ctx: {
  payload: any
  gameDb: any
  v_user_id: string
}): Promise<any> {
  const { payload, gameDb, v_user_id } = ctx
  const appId = String(payload?.application_id || '').trim()
  let q = gameDb
    .from('spoke_staff_applications')
    .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
    .eq('applicant_profile_id', v_user_id)
    .eq('status', 'pending')
  if (UUID_REGEX.test(appId)) {
    q = q.eq('id', appId)
  }
  const { data, error } = await q.select('*')
  if (error) throw error
  return { ok: true, withdrawn: Array.isArray(data) ? data.length : 0 }
}

export async function handleSetSpokeStaffRecruitingConfig(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  callerSpokeRole: string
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
    isFoundryTestNodeKeeper,
    supabaseAdmin,
  } = ctx

  const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
  if (cleanRole !== 'wayfinder' && cleanRole !== 'admin' && !isFoundryTestNodeKeeper) {
    throw new Error('Forbidden: Only Wayfinders can open or close Spoke Staff recruiting.')
  }

  const current = await readSpokeStaffRecruitingFlags(gameDb)
  const nextArch =
    payload?.accepting_architect_applications !== undefined
      ? Boolean(payload.accepting_architect_applications)
      : current.accepting_architect_applications
  const nextOversight =
    payload?.accepting_oversight_applications !== undefined
      ? Boolean(payload.accepting_oversight_applications)
      : current.accepting_oversight_applications

  const { error } = await gameDb
    .from('global_network_status')
    .update({
      accepting_architect_applications: nextArch,
      accepting_oversight_applications: nextOversight,
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1)
  if (error) throw error

  await writeDualAuditLog({
    supabaseAdmin: undefined,
    gameDb,
    gameId: game.id,
    spokeActorId: v_user_id,
    actorRole: callerSpokeRole || 'wayfinder',
    action: 'SPOKE_STAFF_RECRUITING_UPDATED',
    targetType: 'global_network_status',
    targetId: '1',
    details: {
      accepting_architect_applications: nextArch,
      accepting_oversight_applications: nextOversight,
    },
  })

  return {
    ok: true,
    accepting_architect_applications: nextArch,
    accepting_oversight_applications: nextOversight,
  }
}

export async function handleListSpokeStaffApplications(ctx: {
  gameDb: any
  callerSpokeRole: string
  callerRoleScopes: string[] | null
  isFoundryTestNodeKeeper: boolean
}): Promise<any> {
  const { gameDb, callerSpokeRole, callerRoleScopes, isFoundryTestNodeKeeper } = ctx
  const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
  const isWayfinder =
    isFoundryTestNodeKeeper || cleanRole === 'wayfinder' || cleanRole === 'admin'
  const isOversightWithIdentities =
    cleanRole === 'oversight' &&
    hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper)

  if (!isWayfinder && !isOversightWithIdentities) {
    throw new Error('Forbidden: Oversight (Identities) or Wayfinder clearance is required.')
  }

  let q = gameDb
    .from('spoke_staff_applications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200)
  if (!isWayfinder) {
    q = q.eq('target_role', 'architect')
  }

  const [{ data: apps, error }, recruiting] = await Promise.all([
    q,
    readSpokeStaffRecruitingFlags(gameDb),
  ])
  if (error) throw error

  return {
    ok: true,
    ...recruiting,
    applications: Array.isArray(apps) ? apps : [],
  }
}

export async function handleReviewSpokeStaffApplication(ctx: {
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

  const appId = String(payload?.application_id || '').trim()
  if (!UUID_REGEX.test(appId)) {
    throw new Error('Valid application_id is required.')
  }
  const decision = String(payload?.decision || '').trim().toLowerCase()
  if (decision !== 'approve' && decision !== 'reject') {
    throw new Error('Decision must be approve or reject.')
  }

  const { data: appRow, error: loadErr } = await gameDb
    .from('spoke_staff_applications')
    .select('*')
    .eq('id', appId)
    .maybeSingle()
  if (loadErr || !appRow) {
    throw new Error('Staff application was not found.')
  }
  if (appRow.status !== 'pending') {
    throw new Error(`Application has already been ${appRow.status}.`)
  }

  const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
  const isWayfinder =
    isFoundryTestNodeKeeper || cleanRole === 'wayfinder' || cleanRole === 'admin'
  const isOversightWithIdentities =
    cleanRole === 'oversight' &&
    hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper)

  if (appRow.target_role === 'oversight' && !isWayfinder) {
    throw new Error('Forbidden: Only Wayfinders can review Oversight applications.')
  }
  if (appRow.target_role === 'architect' && !isWayfinder && !isOversightWithIdentities) {
    throw new Error('Forbidden: Oversight (Identities) or Wayfinder clearance is required.')
  }
  if (appRow.applicant_profile_id === v_user_id && !isFoundryTestNodeKeeper) {
    throw new Error('Self-approval is prohibited — another authorized reviewer must review this application.')
  }

  const reviewNotes = sanitizeZeroPiiCreatorText(payload?.review_notes, 500)
  const nowIso = new Date().toISOString()
  const applicantId = String(appRow.applicant_profile_id)

  if (decision === 'reject') {
    if (reviewNotes.length < 3) {
      throw new Error('Provide a brief feedback reason for the applicant.')
    }
    const { data: rejectedRow, error: rejErr } = await gameDb
      .from('spoke_staff_applications')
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
        user_id: applicantId,
        title: `Spoke ${String(appRow.target_role).toUpperCase()} Application Update`,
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
      actorRole: callerSpokeRole || 'wayfinder',
      action: 'SPOKE_STAFF_APPLICATION_REJECTED',
      targetType: 'spoke_staff_application',
      targetId: appId,
      details: {
        target_role: appRow.target_role,
        applicant_username: appRow.applicant_username,
        review_notes: reviewNotes,
      },
    })

    return { ok: true, application: rejectedRow }
  }

  // decision === 'approve'
  const approvedScopes = sanitizeRoleScopesForTarget(
    appRow.target_role,
    payload?.approved_scopes !== undefined ? payload.approved_scopes : appRow.preferred_scopes
  )

  const { data: existingProf } = await gameDb
    .from('profiles')
    .select('id, username, role')
    .eq('id', applicantId)
    .maybeSingle()

  if (existingProf && getSpokeRoleRank(existingProf.role) > getSpokeRoleRank(appRow.target_role)) {
    throw new Error(
      `Applicant already holds a higher clearance role (${existingProf.role}) on this workspace.`
    )
  }

  if (!existingProf) {
    const { error: insErr } = await gameDb.from('profiles').insert({
      id: applicantId,
      username: appRow.applicant_username || `staff_${applicantId.slice(0, 8)}`,
      role: appRow.target_role,
      role_scopes: approvedScopes,
    })
    if (insErr) throw insErr
  } else {
    const { error: updProfErr } = await gameDb
      .from('profiles')
      .update({
        role: appRow.target_role,
        role_scopes: approvedScopes,
      })
      .eq('id', applicantId)
    if (updProfErr) throw updProfErr
  }

  // Sovereign Spoke Isolation: Keepers Core NEVER tracks Spoke role promotions in the Hub DB.
  const { data: approvedRow, error: appUpdErr } = await gameDb
    .from('spoke_staff_applications')
    .update({
      status: 'approved',
      approved_scopes: approvedScopes,
      reviewed_by: v_user_id,
      reviewed_at: nowIso,
      review_notes:
        reviewNotes ||
        `Appointed to Spoke ${String(appRow.target_role).toUpperCase()} clearance.`,
      updated_at: nowIso,
    })
    .eq('id', appId)
    .select('*')
    .single()
  if (appUpdErr) throw appUpdErr

  try {
    await gameDb.from('notifications').insert({
      user_id: applicantId,
      title: `Spoke ${String(appRow.target_role).toUpperCase()} Clearance Granted`,
      message:
        reviewNotes ||
        `Your application was approved! Your ${String(appRow.target_role).toUpperCase()} Command Hub is now unlocked.`,
      category: 'system',
      is_read: false,
    })
  } catch {}

  await writeDualAuditLog({
    supabaseAdmin: undefined,
    gameDb,
    gameId: game.id,
    spokeActorId: v_user_id,
    actorRole: callerSpokeRole || 'wayfinder',
    action: 'SPOKE_STAFF_APPLICATION_APPROVED',
    targetType: 'profile',
    targetId: applicantId,
    details: {
      application_id: appId,
      granted_role: appRow.target_role,
      granted_scopes: approvedScopes,
      review_notes: reviewNotes || null,
    },
  })

  return {
    ok: true,
    application: approvedRow,
  }
}
