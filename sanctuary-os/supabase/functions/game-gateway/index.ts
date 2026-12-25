/// <reference path="../deno.d.ts" />
import { serve } from "https://deno.land/std@0.177.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  SERVER_AUTH_OPTS,
  getCorsHeaders,
  sanitizeGatewayErrorMessage,
} from './corsAndSanitization.ts'
import { createSpokeClient } from './cryptoEnvelope.ts'
import {
  STAFF_ROLES,
  CREATOR_OR_STAFF_ROLES,
  resolveEffectiveLaunchStage,
  resolveGameWithServiceKey,
} from './spokeAccessAndOwnership.ts'
import { handlePreAuthGatewayActions, handleWebAuthnRegistration } from './publicAndWebauthnActions.ts'
import { handleKeeperHubActions, handlePreClientSpokeAdminActions } from './keeperHubActions.ts'
import { handleSpokeHealthAndOnboardingActions } from './spokeHealthAndOnboardingActions.ts'
import {
  handleAuthenticatedAccountErasureActions,
} from './accountErasureAndClaimActions.ts'
import { handleSpokeQueryAction } from './spokeQueryProxy.ts'
import { runStatutoryAndRetentionWatchdog } from './statutoryHelpers.ts'
import { createSpokeOwnershipHelpers, handleSpokeMutationAction } from './spokeMutationActions.ts'
import {
  derivePairwiseSpokeDefaultUsername,
  derivePairwiseSpokeUserId,
  ensurePairwiseSpokeProfileMigrated,
  selectSpokeProfilesViaGateway,
  shouldRotateLeakedCitizenSpokeUsername,
  stripSpokeProfileDonationFields,
} from './pairwiseSpokeIdentity.ts'
import {
  assertServerPasskeyClearance,
  checkGatewayRateLimit,
  verifySupabaseJwtLocally,
} from './rateLimitAndAuth.ts'

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const supabaseJwtSecret = Deno.env.get('SUPABASE_JWT_SECRET') ?? ''

    const supabaseClient = createClient(supabaseUrl, supabaseAnonKey, SERVER_AUTH_OPTS)
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, SERVER_AUTH_OPTS)

    const body = await req.json()
    const { game_id, action, payload } = body

    if (!action) {
      throw new Error('Missing action')
    }

    const authHeader = req.headers.get('Authorization')
    const token = authHeader ? authHeader.replace(/^Bearer\s+/i, '').trim() : ''

    let user: any = null
    let authError: any = null
    const requireRemoteRevocationCheck =
      String(action).startsWith('webauthn_register') || action === 'shred_citizen_identity'
    if (token && token.includes('.')) {
      const localRes = requireRemoteRevocationCheck
        ? { verified: false, user: null, shouldFallbackRemote: true }
        : await verifySupabaseJwtLocally({
          token,
          supabaseUrl,
          jwtSecret: supabaseJwtSecret,
        })
      if (localRes.verified && localRes.user) {
        user = localRes.user
      } else if (localRes.shouldFallbackRemote) {
        const authRes = await supabaseClient.auth.getUser(token)
        user = authRes?.data?.user ?? null
        authError = authRes?.error ?? null
      } else {
        authError = { message: 'Invalid or expired JWT' }
      }
    }

    const rateLimitRes = checkGatewayRateLimit(req, String(action), user?.id ?? null, corsHeaders)
    if (rateLimitRes) return rateLimitRes

    // Allow scheduled pg_cron / service_role watchdog invocations without a user JWT
    // Accepts either the service-role bearer OR the least-privilege `HUB_WATCHDOG_CRON_SECRET` header sent by the
    // Hub pg_cron dispatcher (`sanctuary_internal.dispatch_hub_statutory_watchdog`, Hub Migration 0010), so the
    // service-role key never has to be copied into the database Vault just to keep statutory sweeps on schedule.
    if (action === 'cron_statutory_and_retention_watchdog') {
      const cronSecret = Deno.env.get('HUB_WATCHDOG_CRON_SECRET') ?? ''
      const presentedCronSecret = req.headers.get('x-sanctuary-watchdog-secret') ?? ''
      const constantTimeEquals = (a: string, b: string): boolean => {
        if (!a || !b || a.length !== b.length) return false
        let diff = 0
        for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
        return diff === 0
      }
      const serviceAuthorized = Boolean(token) && constantTimeEquals(token, supabaseServiceKey)
      const cronSecretAuthorized = cronSecret.length >= 32 && constantTimeEquals(presentedCronSecret, cronSecret)
      if (!serviceAuthorized && !cronSecretAuthorized) {
        throw new Error('Forbidden: Service-role authorization required for cron watchdog.')
      }
      const cronRes = await runStatutoryAndRetentionWatchdog(supabaseAdmin, { force: true })
      return new Response(JSON.stringify({ ok: true, ...cronRes }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    // Background 15-minute throttled autonomous watchdog so Hour-36 TAKE IT DOWN, 10–14BD DMCA restores,
    // and Zero-PII rolling retention purges run continuously even without external cron daemons.
    runStatutoryAndRetentionWatchdog(supabaseAdmin, { force: false }).catch(() => {})

    // Special Hub-wide action: WebAuthn Assertion Verification

    const preAuthRes = await handlePreAuthGatewayActions({
      req, action, payload, game_id, user, supabaseClient, supabaseUrl, supabaseAnonKey, supabaseAdmin, corsHeaders,
    })
    if (preAuthRes) return preAuthRes

    // All remaining actions require an authenticated OS user
    if (authError || !user) {
      throw new Error('Unauthorized on OS DB: ' + (authError?.message || 'No user'))
    }

    const v_user_id = user.id;


    const webauthnRegRes = await handleWebAuthnRegistration({
      req, action, payload, token, user, v_user_id, supabaseUrl, supabaseAnonKey, supabaseAdmin, corsHeaders,
    })
    if (webauthnRegRes) return webauthnRegRes

    // Fetch authoritative Hub Profile for caller
    const { data: hubProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, username, role, is_banned, blacklist_reason, dmca_strike_count, cloud_publishing_revoked')
      .eq('id', v_user_id)
      .maybeSingle()

    const hubUsername = hubProfile?.username || user.user_metadata?.username || ('Citizen_' + v_user_id.substring(0, 6))
    const hubRole = (hubProfile?.role || 'citizen').toLowerCase()
    const hubIsBanned = hubProfile?.is_banned ?? false
    const hubBlacklistReason = hubProfile?.blacklist_reason ?? null
    const hubCloudPublishingRevoked = Boolean(hubProfile?.cloud_publishing_revoked)


    const isElevatedHubRole = ['keeper', 'core_dev', 'admin'].includes(hubRole)
    const KEEPER_HUB_PROTECTED_ACTIONS = new Set([
      'keeper_upsert_game',
      'keeper_list_spoke_credentials_meta',
      'keeper_fetch_ecosystem_malware_manifests',
      'sync_hub_ban_to_spokes',
      'verify_and_bootstrap_spoke',
      'keeper_verify_spoke_handshake',
      'keeper_update_partner_spoke_stage',
      'keeper_approve_partner_application',
      'keeper_record_partner_external_test',
      'inspect_spoke_health',
      'repair_spoke_health',
      'apply_spoke_schema_release',
      'founder_complete_spoke_direct_connect',
      'list_spoke_dmca_notices',
      'execute_dmca_triage_action',
      'keeper_push_spoke_dmca_alert',
      'keeper_record_spoke_infraction',
      'keeper_update_spoke_infraction',
      'keeper_list_report_act_preservations',
      'keeper_update_report_act_preservation',
      'get_spoke_credential_status',
      'sever_spoke_cord',
    ])
    if (KEEPER_HUB_PROTECTED_ACTIONS.has(String(action))) {
      await assertServerPasskeyClearance({
        user,
        token,
        supabaseUrl,
        supabaseAnonKey,
        supabaseAdmin,
        requireForElevatedRole: isElevatedHubRole,
      })
    }

    const accountErasureRes = await handleAuthenticatedAccountErasureActions({
      action,
      payload,
      token,
      user,
      v_user_id,
      hubUsername,
      hubRole,
      hubIsBanned,
      supabaseUrl,
      supabaseAnonKey,
      supabaseAdmin,
      corsHeaders,
    })
    if (accountErasureRes) return accountErasureRes

    const healthAndOnboardingRes = await handleSpokeHealthAndOnboardingActions({
      action, payload, game_id, v_user_id, hubUsername, hubRole, hubIsBanned, supabaseAdmin, corsHeaders,
    })
    if (healthAndOnboardingRes) return healthAndOnboardingRes

    const keeperHubRes = await handleKeeperHubActions({
      action, payload, game_id, v_user_id, hubRole, hubIsBanned, supabaseAdmin, corsHeaders,
    })
    if (keeperHubRes) return keeperHubRes

    if (!game_id) {
      throw new Error('Missing game_id')
    }

    // 4. Resolve Target Spoke DB Configuration & Split-Custody Envelope Credential
    const {
      game,
      serviceKey: gameServiceKey,
      credentialKind: resolvedCredentialKind,
      keyVersion: resolvedKeyVersion,
      keyFingerprint: resolvedKeyFingerprint,
      rotatedAt: resolvedRotatedAt,
      error: gameError,
    } = await resolveGameWithServiceKey(
      supabaseAdmin,
      String(game_id)
    )

    if (gameError || !game) {
      throw new Error('Game DB not found: ' + (gameError?.message || 'No row') + ' | ID was: ' + game_id)
    }

    const effectiveStage = resolveEffectiveLaunchStage(game)
    if (effectiveStage === 'keepers_only' && hubRole !== 'keeper') {
      throw new Error('Forbidden: This Spoke is restricted to Keepers Core')
    }
    const isPreClientWayfinderAction = action === 'sever_spoke_cord' || action === 'get_spoke_credential_status'
    if ((effectiveStage === 'hidden' || game.is_active === false) && hubRole !== 'keeper' && !isPreClientWayfinderAction) {
      throw new Error('Forbidden: This Spoke is currently offline or hidden')
    }


    const preClientAdminRes = await handlePreClientSpokeAdminActions({
      action, payload, game, gameServiceKey, v_user_id, hubRole, supabaseAdmin, corsHeaders,
    })
    if (preClientAdminRes) return preClientAdminRes

    if (!gameServiceKey) {
      throw new Error('Game DB gateway credential not configured - connection rejected')
    }

    // 5. Initialize Spoke DB Client with Split-Custody Gateway Token (or legacy key)
    const gameDb = createSpokeClient(game.supabase_url, game.supabase_anon_key || '', gameServiceKey)

    // 6. Derive Pairwise Per-Spoke Blinded Citizen UUIDv8 & Lazily Migrate Legacy Unblinded Profile
    const v_hub_user_id = v_user_id
    const v_spoke_user_id = await derivePairwiseSpokeUserId(String(game.id), v_hub_user_id)
    await ensurePairwiseSpokeProfileMigrated({
      gameDb,
      spokeGameId: String(game.id),
      hubUserId: v_hub_user_id,
      spokeUserId: v_spoke_user_id,
    })

    // 7. Sync Caller's Pairwise Identity (v_spoke_user_id, per-Spoke pseudonymous handle, is_banned) -> Spoke profiles
    // Never copy or overwrite Spoke usernames with Hub usernames to prevent cross-Spoke handle correlation.
    const pairwiseDefaultUsername = derivePairwiseSpokeDefaultUsername(v_spoke_user_id)
    const pairwiseFallbackUsername = `${pairwiseDefaultUsername}_${v_spoke_user_id.replace(/-/g, '').slice(8, 12)}`
    const publicSafeProfileSelect = 'id, username, role, role_scopes'
    const existingProfsRes = await selectSpokeProfilesViaGateway(gameDb, {
      ids: [v_spoke_user_id],
      limit: 1,
    })
    const existingSpokeProfile = Array.isArray(existingProfsRes.data) && existingProfsRes.data.length > 0
      ? existingProfsRes.data[0]
      : null

    let callerSpokeProfile = existingSpokeProfile
    if (!existingSpokeProfile) {
      let chosenNewUsername = pairwiseDefaultUsername
      let { data: insertedProfile, error: insertErr } = await gameDb
        .from('profiles')
        .insert({
          id: v_spoke_user_id,
          username: chosenNewUsername,
          role: 'citizen',
          is_banned: hubIsBanned,
          blacklist_reason: hubBlacklistReason
        })
        .select(publicSafeProfileSelect)
        .maybeSingle()
      if (insertErr && String(insertErr.code || '') === '23505') {
        chosenNewUsername = pairwiseFallbackUsername
        const retryIns = await gameDb
          .from('profiles')
          .insert({
            id: v_spoke_user_id,
            username: chosenNewUsername,
            role: 'citizen',
            is_banned: hubIsBanned,
            blacklist_reason: hubBlacklistReason
          })
          .select(publicSafeProfileSelect)
          .maybeSingle()
        insertedProfile = retryIns.data
        insertErr = retryIns.error
      }
      if (insertErr && String(insertErr.message || '').includes('role_scopes')) {
        const fbIns = await gameDb
          .from('profiles')
          .insert({
            id: v_spoke_user_id,
            username: chosenNewUsername,
            role: 'citizen',
            is_banned: hubIsBanned,
            blacklist_reason: hubBlacklistReason
          })
          .select('id, username, role')
          .maybeSingle()
        insertedProfile = fbIns.data ? { ...fbIns.data, role_scopes: null } : null
        insertErr = fbIns.error
      }
      if (insertErr) console.error("Profile insert warning:", insertErr)
      callerSpokeProfile = {
        id: v_spoke_user_id,
        username: insertedProfile?.username || chosenNewUsername,
        role: insertedProfile?.role || 'citizen',
        role_scopes: insertedProfile?.role_scopes ?? null,
        is_banned: hubIsBanned,
        blacklist_reason: hubBlacklistReason,
        is_comm_banned: false,
        comm_blacklist_reason: null,
        dmca_strike_count: 0,
        cloud_publishing_revoked: false,
      }
    } else {
      const rotateLeakedUsername = shouldRotateLeakedCitizenSpokeUsername({
        spokeRole: existingSpokeProfile.role,
        spokeUsername: existingSpokeProfile.username,
        hubUsername,
        hubUserId: v_hub_user_id,
        spokeUserId: v_spoke_user_id,
      })
      const needsBanPropagation = hubIsBanned && !existingSpokeProfile.is_banned
      if (rotateLeakedUsername || needsBanPropagation) {
        const syncFields: Record<string, any> = {}
        if (rotateLeakedUsername) {
          syncFields.username = pairwiseDefaultUsername
        }
        if (needsBanPropagation) {
          syncFields.is_banned = true
          syncFields.blacklist_reason = hubBlacklistReason
        }
        let { error: syncErr } = await gameDb
          .from('profiles')
          .update(syncFields)
          .eq('id', v_spoke_user_id)
        if (syncErr && rotateLeakedUsername && String(syncErr.code || '') === '23505') {
          syncFields.username = pairwiseFallbackUsername
          const retryUpd = await gameDb
            .from('profiles')
            .update(syncFields)
            .eq('id', v_spoke_user_id)
          syncErr = retryUpd.error
        }
        if (syncErr) {
          console.error("Profile sync warning:", syncErr)
        } else {
          callerSpokeProfile = {
            ...existingSpokeProfile,
            ...syncFields,
          }
        }
      }
    }
    callerSpokeProfile = stripSpokeProfileDonationFields(callerSpokeProfile)

    const callerSpokeRole = (callerSpokeProfile?.role || 'citizen').toLowerCase()
    const callerRoleScopes: string[] | null = Array.isArray(callerSpokeProfile?.role_scopes)
      ? callerSpokeProfile.role_scopes.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean)
      : null
    const isCallerBanned = Boolean(hubIsBanned || callerSpokeProfile?.is_banned)

    if ((effectiveStage === 'hidden' || game.is_active === false) && hubRole !== 'keeper' && callerSpokeRole !== 'wayfinder') {
      throw new Error('Forbidden: This Spoke is currently offline or hidden')
    }
    if (effectiveStage === 'staff_testing' && hubRole !== 'keeper' && !STAFF_ROLES.includes(callerSpokeRole)) {
      throw new Error('Forbidden: This Spoke is in pre-launch staff testing (Architect+ clearance required)')
    }

    // Keepers only receive Foundry test-node staff parity inside private 'keepers_only' sandboxes (never on Partner Spokes)
    const isFoundryTestNodeKeeper = hubRole === 'keeper' && effectiveStage === 'keepers_only'
    const isCallerStaff = isFoundryTestNodeKeeper || STAFF_ROLES.includes(callerSpokeRole)
    const isCallerCreatorOrStaff = isFoundryTestNodeKeeper || CREATOR_OR_STAFF_ROLES.includes(callerSpokeRole)
    const isArchitectOnlyStaff =
      (callerSpokeRole === 'architect' || callerSpokeRole === 'senior_architect') &&
      !isFoundryTestNodeKeeper
    const isOversightOnlyStaff =
      callerSpokeRole === 'oversight' && !isFoundryTestNodeKeeper


    const ownershipHelpers = createSpokeOwnershipHelpers({
      gameDb,
      v_user_id: v_spoke_user_id,
      v_hub_user_id,
      isCallerStaff,
    })

    const isBatchSelectOnly =
      action === 'spoke_query_batch' &&
      Array.isArray(payload?.queries) &&
      payload.queries.every(
        (q: any) => !q || (!q.op && !q.operation) || String(q.op || q.operation).toLowerCase() === 'select'
      )
    const singleSpokeOp = String(payload?.op || payload?.operation || 'select').toLowerCase()
    const isSpokeReadQuery =
      isBatchSelectOnly ||
      action === 'list_spoke_infractions' ||
      action === 'list_spoke_dmca_notices' ||
      action === 'list_mason_dmca_notices' ||
      action === 'list_mason_compliance_flags' ||
      action === 'list_spoke_compliance_appeals' ||
      action === 'get_my_mason_application_state' ||
      action === 'verify_mason_proof_url' ||
      action === 'list_spoke_mason_applications' ||
      action === 'list_mason_signing_keys' ||
      action === 'get_my_spoke_staff_application_state' ||
      action === 'list_spoke_staff_applications' ||
      (action === 'spoke_query' && singleSpokeOp === 'select')
    if (!isSpokeReadQuery) {
      await assertServerPasskeyClearance({
        user,
        token,
        supabaseUrl,
        supabaseAnonKey,
        supabaseAdmin,
        requireForElevatedRole:
          isElevatedHubRole ||
          isCallerStaff ||
          action === 'enroll_mason_signing_key' ||
          action === 'rotate_or_revoke_mason_signing_key',
      })
    }

    let resultData: any = null
    if (action === 'spoke_query' || action === 'spoke_query_batch') {
      resultData = await handleSpokeQueryAction({
        action, payload, game, gameDb, v_user_id: v_spoke_user_id, v_hub_user_id, hubUsername, hubRole, hubCloudPublishingRevoked, isFoundryTestNodeKeeper,
        callerSpokeProfile, callerSpokeRole, callerRoleScopes, isCallerBanned, isCallerStaff,
        isCallerCreatorOrStaff, isArchitectOnlyStaff, isOversightOnlyStaff,
        supabaseAdmin, ...ownershipHelpers,
      })
    } else {
      resultData = await handleSpokeMutationAction({
        action, payload, game, gameDb, gameServiceKey, v_user_id: v_spoke_user_id, v_hub_user_id, hubUsername, hubRole, hubIsBanned, hubBlacklistReason,
        hubCloudPublishingRevoked,
        callerSpokeProfile, callerSpokeRole, callerRoleScopes, isCallerBanned, isCallerStaff, isCallerCreatorOrStaff,
        isFoundryTestNodeKeeper, isArchitectOnlyStaff, isOversightOnlyStaff,
        resolvedCredentialKind, resolvedKeyVersion, resolvedKeyFingerprint, resolvedRotatedAt,
        supabaseAdmin, ...ownershipHelpers,
      })
    }

    return new Response(JSON.stringify(resultData), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  } catch (error: any) {
    console.error('Edge Function Error:', error?.message || error)
    return new Response(JSON.stringify({ error: sanitizeGatewayErrorMessage(error) }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  }
})

