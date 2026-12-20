/// <reference path="../deno.d.ts" />
import { UUID_REGEX, createSpokeClient } from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { assertServerPasskeyClearance } from './rateLimitAndAuth.ts'
import {
  derivePairwiseSpokeUserId,
  selectSpokeProfilesViaGateway,
} from './pairwiseSpokeIdentity.ts'

const HEX_64_REGEX = /^[0-9a-f]{64}$/i
const BLIND_VOUCHER_REGEX = /^bdv1_[0-9a-f]{16,64}$/i

async function sha256HexUtf8(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function normalizeClaimCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

export async function handlePublicAnonymousClaimTicketActions(ctx: {
  action: string
  payload: any
  supabaseAdmin: any
  corsHeaders: Record<string, string>
}): Promise<Response | null> {
  const { action, payload, supabaseAdmin, corsHeaders } = ctx

  if (action !== 'lookup_anonymous_claim_ticket' && action !== 'reply_anonymous_claim_ticket') {
    return null
  }

  const cleanCode = normalizeClaimCode(payload?.claim_code)
  if (cleanCode.length < 16 || cleanCode.length > 64) {
    throw new Error('Invalid Anonymous Ticket Claim Code format.')
  }

  const claimHash = await sha256HexUtf8(`sanctuary-ticket-claim-v1:${cleanCode}`)

  const { data: ticketRows, error } = await supabaseAdmin
    .from('keeper_tickets')
    .select('id, ticket_type, title, description, status, created_at, updated_at, metadata')
    .contains('metadata', { contact_meta: { claim_code_hash: claimHash } })
    .limit(1)

  if (error) throw error
  const ticket = Array.isArray(ticketRows) ? ticketRows[0] : null
  if (!ticket) {
    throw new Error('No support dossier matched that Claim Code (or it has already been purged).')
  }

  if (action === 'reply_anonymous_claim_ticket') {
    const replyBody = String(payload?.message || '').trim().slice(0, 4000)
    if (replyBody.length < 2) {
      throw new Error('Reply message cannot be empty.')
    }
    const existingMeta =
      ticket.metadata && typeof ticket.metadata === 'object' ? ticket.metadata : {}
    const existingReplies = Array.isArray(existingMeta.replies) ? existingMeta.replies : []
    if (existingReplies.length >= 40) {
      throw new Error('Maximum thread length reached for this anonymous dossier.')
    }
    const nowIso = new Date().toISOString()
    const nextReplies = [
      ...existingReplies,
      {
        id: crypto.randomUUID(),
        sender_role: 'citizen_claim_code',
        sender_label: 'Citizen (Claim Code)',
        body: replyBody,
        created_at: nowIso,
      },
    ]
    const nextStatus =
      String(ticket.status || '').toUpperCase() === 'RESOLVED' ||
      String(ticket.status || '').toUpperCase() === 'CLOSED'
        ? 'IN_PROGRESS'
        : ticket.status || 'NEW'

    const { error: updErr } = await supabaseAdmin
      .from('keeper_tickets')
      .update({
        status: nextStatus,
        updated_at: nowIso,
        metadata: {
          ...existingMeta,
          replies: nextReplies,
        },
      })
      .eq('id', ticket.id)
    if (updErr) throw updErr
    ticket.status = nextStatus
    ticket.updated_at = nowIso
    ticket.metadata = { ...existingMeta, replies: nextReplies }
  }

  const safeReplies = (Array.isArray(ticket.metadata?.replies) ? ticket.metadata.replies : []).map(
    (r: any) => ({
      id: r?.id || '',
      sender_role: r?.sender_role || 'staff',
      sender_label: r?.sender_label || 'Sanctuary Staff',
      body: String(r?.body || r?.text || '').slice(0, 4000),
      created_at: r?.created_at || ticket.updated_at,
    })
  )

  return new Response(
    JSON.stringify({
      ok: true,
      ticket: {
        id: ticket.id,
        ticket_type: ticket.ticket_type,
        title: ticket.title,
        description: String(ticket.description || '').replace(/\n---\nReply Contact:[\s\S]*$/i, ''),
        status: ticket.status,
        created_at: ticket.created_at,
        updated_at: ticket.updated_at,
        replies: safeReplies,
      },
    }),
    {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    }
  )
}

export async function handleAuthenticatedAccountErasureActions(ctx: {
  action: string
  payload: any
  token: string
  user: any
  v_user_id: string
  hubUsername: string
  hubRole: string
  hubIsBanned: boolean
  supabaseUrl: string
  supabaseAnonKey: string
  supabaseAdmin: any
  corsHeaders: Record<string, string>
}): Promise<Response | null> {
  const {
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
  } = ctx

  if (
    action !== 'shred_citizen_identity' &&
    action !== 'export_citizen_account_json' &&
    action !== 'redeem_blind_donation_voucher'
  ) {
    return null
  }

  if (!v_user_id || !UUID_REGEX.test(v_user_id)) {
    throw new Error('Authenticated account required.')
  }

  // Burn-on-Redeem Blind Donation Voucher (`bdv1_*`) — atomic DELETE with zero redeemed_by / redeemed_at trail
  if (action === 'redeem_blind_donation_voucher') {
    if (hubIsBanned) {
      throw new Error('Forbidden: Suspended accounts cannot redeem supporter vouchers.')
    }
    const cleanVoucher = String(payload?.voucher_code || payload?.voucher || '')
      .trim()
      .toLowerCase()
    if (!BLIND_VOUCHER_REGEX.test(cleanVoucher)) {
      throw new Error('Invalid Blind Voucher format. Expected bdv1_...')
    }

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc(
      'redeem_blind_donation_voucher',
      {
        p_voucher_code: cleanVoucher,
        p_user_id: v_user_id,
      }
    )
    if (rpcErr) {
      throw new Error(rpcErr.message || 'Blind voucher redemption failed.')
    }

    return new Response(
      JSON.stringify({
        ok: Boolean(rpcRes?.redeemed),
        ...(rpcRes && typeof rpcRes === 'object' ? rpcRes : {}),
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    )
  }

  // GDPR Art. 15 / Art. 20 Zero-PII Account Metadata Export
  if (action === 'export_citizen_account_json') {
    const [{ data: profile }, { data: tickets }] = await Promise.all([
      supabaseAdmin
        .from('profiles')
        .select('id, username, role, created_at, dev_build_until, total_months_unlocked')
        .eq('id', v_user_id)
        .maybeSingle(),
      supabaseAdmin
        .from('keeper_tickets')
        .select('id, ticket_type, title, status, created_at, updated_at')
        .eq('author_id', v_user_id)
        .limit(100),
    ])

    return new Response(
      JSON.stringify({
        ok: true,
        exported_at: new Date().toISOString(),
        schema: 'sanctuary-os.zero-pii-account-export.v1',
        hub_account: {
          system_id: v_user_id,
          login_alias: user?.email || null,
          username: profile?.username || hubUsername,
          role: profile?.role || hubRole,
          created_at: profile?.created_at || user?.created_at || null,
          supporter_access_until: profile?.dev_build_until || null,
        },
        hub_tickets: tickets || [],
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    )
  }

  // `shred_citizen_identity`: 1-Click Self-Service Hub Deletion + Federated Spoke `erasure_Tombstone` Propagation
  const confirmPhrase = String(payload?.confirm_phrase || '').trim().toUpperCase()
  if (confirmPhrase !== 'DELETE MY ACCOUNT') {
    throw new Error('Confirmation phrase "DELETE MY ACCOUNT" is required to shred this account.')
  }

  // Require Passkey step-up whenever the account has an active Passkey or holds an elevated role
  const isElevatedHubRole = ['keeper', 'core_dev', 'admin'].includes(hubRole)
  await assertServerPasskeyClearance({
    user,
    token,
    supabaseUrl,
    supabaseAnonKey,
    supabaseAdmin,
    requireForElevatedRole: isElevatedHubRole,
  })

  // Check mandatory 18 U.S.C. § 2258A(h) 1-year statutory preservation hold on Keepers Core.
  // Preserved forensic capsules remain sealed in `report_act_preservations` while account login is revoked.
  const { data: activeStatutoryHold } = await supabaseAdmin
    .from('report_act_preservations')
    .select('id')
    .eq('affected_user_id', v_user_id)
    .or(`legal_hold.eq.true,preserve_until.gt.${new Date().toISOString()}`)
    .limit(1)
    .maybeSingle()

  const rawStagingTokens: string[] = Array.isArray(payload?.staging_tokens)
    ? payload.staging_tokens
        .map((t: any) => String(t || '').trim().toLowerCase())
        .filter((t: string) => HEX_64_REGEX.test(t))
        .slice(0, 16)
    : []
  const pushEndpoint = String(payload?.push_endpoint || '').trim()
  const pushUserHash = await sha256HexUtf8(`sanctuary_push_user_v1:${v_user_id}`)
  const deletePublicBlueprints = payload?.delete_public_blueprints !== false

  // 1. Fan out `erasure_Tombstone` across all connected Partner Spokes
  const { data: allGames } = await supabaseAdmin
    .from('sanctuary_games')
    .select('id, name, schema_id, is_active')
    .limit(200)

  const spokeErasureResults: Array<{ spoke_id: string; status: string }> = []
  await Promise.all(
    (allGames || []).map(async (g: any) => {
      if (!g?.id) return
      try {
        const resolved = await resolveGameWithServiceKey(supabaseAdmin, String(g.id))
        if (!resolved?.game || !resolved?.serviceKey) return
        const spokeDb = createSpokeClient(
          resolved.game.supabase_url,
          resolved.game.supabase_anon_key || '',
          resolved.serviceKey
        )

        const spokeUserId = await derivePairwiseSpokeUserId(String(g.id), v_user_id)
        const spokePushHash = await sha256HexUtf8(`sanctuary_push_user_v1:${spokeUserId}`)

        // Check if user has a profile or security ban on this Spoke strictly by pairwise spokeUserId
        // (NEVER pass raw Hub v_user_id to federated Spokes so PostgREST logs cannot link (spokeUserId, hubUserId)).
        const { data: spokeProfs } = await selectSpokeProfilesViaGateway(spokeDb, {
          ids: [spokeUserId],
          select: 'id, is_banned, dmca_strike_count, cloud_publishing_revoked',
          limit: 1,
        })

        const matchedProfs = Array.isArray(spokeProfs) ? spokeProfs : []
        const keepSecurityTombstone = Boolean(
          hubIsBanned ||
            matchedProfs.some(
              (sp: any) =>
                sp?.is_banned ||
                sp?.cloud_publishing_revoked ||
                Number(sp?.dmca_strike_count || 0) > 0
            ) ||
            activeStatutoryHold?.id
        )

        // Purge blind staging rows & push subscriptions strictly using pairwise spokeUserId
        if (rawStagingTokens.length > 0) {
          await spokeDb
            .from('citizen_staging_queue')
            .delete()
            .in('user_token', rawStagingTokens)
        }

        await Promise.resolve(
          spokeDb.rpc('gateway_purge_citizen_social_rows', {
            p_user_id: spokeUserId,
          })
        ).catch(() => {})

        const notifOrExpr = `user_id.eq.${spokeUserId},actor_id.eq.${spokeUserId}`
        await Promise.allSettled([
          spokeDb.from('pwa_push_subscriptions').delete().eq('user_id', spokeUserId),
          spokeDb.from('pwa_push_subscriptions').delete().eq('user_hash', spokePushHash),
          ...(pushEndpoint
            ? [spokeDb.from('pwa_push_subscriptions').delete().eq('endpoint', pushEndpoint)]
            : []),
          spokeDb.from('user_encrypted_keyrings').delete().eq('user_id', spokeUserId),
          spokeDb.from('mason_signing_keys').delete().eq('profile_id', spokeUserId),
          spokeDb.from('notifications').delete().or(notifOrExpr),
          spokeDb.from('mason_followers').delete().eq('user_id', spokeUserId),
          spokeDb.from('mason_post_likes').delete().eq('user_id', spokeUserId),
          spokeDb.from('mason_post_views').delete().eq('user_id', spokeUserId),
          spokeDb.from('dispatch_poll_votes').delete().eq('user_id', spokeUserId),
          spokeDb.from('mason_applications').delete().eq('applicant_profile_id', spokeUserId),
          spokeDb.from('spoke_staff_applications').delete().eq('applicant_profile_id', spokeUserId),
          spokeDb.from('mason_post_comments').delete().eq('author_id', spokeUserId),
        ])

        // Scrub Spoke support tickets
        await spokeDb
          .from('sanctuary_tickets')
          .update({
            author_id: null,
            description: '[REDACTED — CITIZEN ACCOUNT SHREDDED]',
            metadata: { erased_tombstone: true, erased_at: new Date().toISOString().slice(0, 10) },
          })
          .eq('author_id', spokeUserId)

        // Delete private blueprints; delete or anonymize public blueprints
        if (deletePublicBlueprints) {
          await spokeDb.from('blueprints').delete().eq('mason_id', spokeUserId)
        } else {
          await spokeDb
            .from('blueprints')
            .delete()
            .eq('mason_id', spokeUserId)
            .eq('is_public', false)
          await spokeDb
            .from('blueprints')
            .update({ mason_id: null })
            .eq('mason_id', spokeUserId)
        }

        // Unlink verified Mason catalog profile_id while preserving anonymous technical mod hashes
        await spokeDb
          .from('masons')
          .update({ profile_id: null, is_verified: false })
          .eq('profile_id', spokeUserId)

        // Tombstone actor references in Spoke audit logs
        await spokeDb
          .from('audit_logs')
          .update({ actor_id: null })
          .eq('actor_id', spokeUserId)

        if (keepSecurityTombstone && matchedProfs.length > 0) {
          await spokeDb.from('profiles').upsert(
            {
              id: spokeUserId,
              username: `erased_${spokeUserId.slice(0, 8)}`,
              role: 'citizen',
              role_scopes: null,
              is_banned: true,
              blacklist_reason: 'Terms of Service / Account Tombstone',
            },
            { onConflict: 'id' }
          )
        } else if (matchedProfs.length > 0) {
          await spokeDb.from('profiles').delete().eq('id', spokeUserId)
        }

        spokeErasureResults.push({ spoke_id: String(g.id), status: 'purged' })
      } catch {
        spokeErasureResults.push({ spoke_id: String(g.id), status: 'deferred' })
      }
    })
  )

  // 2. Purge Keepers Core Hub tables
  if (rawStagingTokens.length > 0) {
    await supabaseAdmin
      .from('citizen_staging_queue')
      .delete()
      .in('user_token', rawStagingTokens)
  }

  await Promise.allSettled([
    supabaseAdmin.from('pwa_push_subscriptions').delete().eq('user_id', v_user_id),
    supabaseAdmin.from('pwa_push_subscriptions').delete().eq('user_hash', pushUserHash),
    ...(pushEndpoint
      ? [supabaseAdmin.from('pwa_push_subscriptions').delete().eq('endpoint', pushEndpoint)]
      : []),
    supabaseAdmin.from('user_encrypted_keyrings').delete().eq('user_id', v_user_id),
    supabaseAdmin.from('keeper_dispatch_poll_votes').delete().eq('user_id', v_user_id),
    supabaseAdmin.from('dispatch_poll_votes').delete().eq('user_id', v_user_id),
    supabaseAdmin.from('spoke_onboarding_staff').delete().eq('user_id', v_user_id),
    supabaseAdmin
      .from('keeper_tickets')
      .update({
        author_id: null,
        description: '[REDACTED — CITIZEN ACCOUNT SHREDDED]',
        metadata: { erased_tombstone: true, erased_at: new Date().toISOString().slice(0, 10) },
      })
      .eq('author_id', v_user_id),
    supabaseAdmin.rpc('internal_purge_erased_citizen_traces', {
      p_user_id: v_user_id,
      p_username: hubUsername,
      p_keep_security_tombstone: Boolean(hubIsBanned || activeStatutoryHold?.id),
    }),
  ])

  // 3. Permanently delete GoTrue auth.users identity (revoking all sessions, refresh tokens & passkeys)
  const { error: delAuthErr } = await supabaseAdmin.auth.admin.deleteUser(v_user_id)
  if (delAuthErr) {
    throw new Error(`Failed to purge authentication record: ${delAuthErr.message}`)
  }

  // Post-delete sweep of GoTrue auth.sessions, auth.audit_log_entries, and rolling Zero-PII retention tables
  await supabaseAdmin
    .rpc('internal_execute_zero_pii_retention_sweep')
    .catch(() => {})

  return new Response(
    JSON.stringify({
      ok: true,
      erased_user_id: v_user_id,
      spokes_notified: spokeErasureResults.length,
      erasure_tombstone: true,
    }),
    {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    }
  )
}
