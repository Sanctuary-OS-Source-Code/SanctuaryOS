/// <reference path="../deno.d.ts" />
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { SERVER_AUTH_OPTS } from './corsAndSanitization.ts'
import {
  UUID_REGEX,
  isValidSpokeSupabaseUrl,
  normalizeSpokeUrl,
  detectCredentialKind,
  maskCredentialFingerprint,
  sealSpokeEnvelope,
  openSpokeEnvelope,
  createSpokeClient,
  verifySpokeCredentialHandshake,
} from './cryptoEnvelope.ts'
import {
  VALID_LAUNCH_STAGES,
  invalidateSpokeGameConfigCache,
  resolveGameWithServiceKey,
  syncSpokeOnboardingStaffMembership,
} from './spokeAccessAndOwnership.ts'
import {
  handleExecuteDmcaTriageAction,
  handleListSpokeDmcaNotices,
} from './dmcaComplianceActions.ts'
import {
  parseHybridPublicBundle,
  sealAsym2WithHybridPublicBundle,
  serializeHybridPublicBundle,
} from './statutoryOfflineSeal.ts'
import {
  STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET,
  STATUTORY_OFFLINE_LEGACY_PUBLIC_KEY_SECRET,
  runStatutoryAndRetentionWatchdog,
} from './statutoryHelpers.ts'
import {
  handleKeeperPushSpokeDmcaAlert,
  handleKeeperRecordSpokeInfraction,
  handleKeeperUpdateSpokeInfraction,
  handleListSpokeInfractions,
} from './spokeInfractionActions.ts'
import {
  handleEscalateSpokeReportAct,
  handleKeeperListReportActPreservations,
  handleKeeperUpdateReportActPreservation,
} from './reportActActions.ts'
import { runSpokeDatabaseHealthProbe } from './spokeHealthAndOnboardingActions.ts'
import { writeDualAuditLog, writeSafeAuditLog } from './gatewayAuditLogger.ts'
import {
  derivePairwiseSpokeDefaultUsername,
  derivePairwiseSpokeUserId,
  ensurePairwiseSpokeProfileMigrated,
  selectSpokeProfilesViaGateway,
} from './pairwiseSpokeIdentity.ts'

export async function handleKeeperHubActions(ctx: {
  action: string;
  payload: any;
  game_id: any;
  v_user_id: string;
  hubRole: string;
  hubIsBanned: boolean;
  supabaseAdmin: any;
  corsHeaders: Record<string, string>;
}): Promise<Response | null> {
  const { action, payload, game_id, v_user_id, hubRole, hubIsBanned, supabaseAdmin, corsHeaders } = ctx;

    if (action === 'run_statutory_and_retention_watchdog') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers Core may invoke forced statutory watchdog sweeps.')
      }
      const res = await runStatutoryAndRetentionWatchdog(supabaseAdmin, { force: true })
      return new Response(JSON.stringify({ ok: true, ...res }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_get_statutory_offline_key_status') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers Core may inspect offline statutory sealing key status.')
      }
      const readSecret = async (key: string) => {
        const fromEnv = String(Deno.env.get(key) || '').trim()
        if (fromEnv) return { value: fromEnv, source: 'env' }
        try {
          const { data } = await supabaseAdmin.rpc('internal_get_runtime_secret', { p_key: key })
          const v = typeof data === 'string' ? data.trim() : ''
          return { value: v, source: v ? 'runtime_secret' : null }
        } catch {
          return { value: '', source: null }
        }
      }
      const hybrid = await readSecret(STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET)
      const legacy = await readSecret(STATUTORY_OFFLINE_LEGACY_PUBLIC_KEY_SECRET)
      const hybridBundle = hybrid.value ? await parseHybridPublicBundle(hybrid.value) : null
      return new Response(
        JSON.stringify({
          ok: true,
          active_envelope: hybridBundle ? 'asym2' : legacy.value ? 'asym1' : null,
          hybrid_kid: hybridBundle?.kid || null,
          hybrid_source: hybridBundle ? hybrid.source : null,
          hybrid_invalid: Boolean(hybrid.value && !hybridBundle),
          legacy_configured: Boolean(legacy.value),
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    if (action === 'keeper_set_statutory_offline_public_key') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers Core may configure the offline statutory public key.')
      }
      // Red-Team MED-01: hybrid post-quantum (ML-KEM-1024 + P-384) public bundle → `enc:asym2:` sealing.
      if (payload?.public_key_bundle) {
        const bundle = await parseHybridPublicBundle(payload.public_key_bundle)
        if (!bundle) {
          throw new Error(
            'Expected a hybrid ML-KEM-1024 + P-384 public key bundle (without private parameters).'
          )
        }
        // Trial encapsulation validates the ML-KEM encapsulation key (FIPS 203 modulus check).
        await sealAsym2WithHybridPublicBundle({ probe: true }, 'keeper_key_probe', bundle)
        await supabaseAdmin.rpc('internal_set_runtime_secret', {
          p_key: STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET,
          p_value: serializeHybridPublicBundle(bundle),
        })
        await writeSafeAuditLog(supabaseAdmin, {
          action: 'Configured Offline Statutory Hybrid Post-Quantum Sealing Key (ML-KEM-1024 + P-384)',
          target_table: 'runtime_secrets',
          target_name: `${STATUTORY_OFFLINE_HYBRID_PUBLIC_KEY_SECRET}#${bundle.kid}`,
          actor_id: v_user_id,
          game_name: 'Core OS',
          reason: 'Activated hybrid post-quantum enc:asym2 offline-private-key encryption for statutory compliance envelopes',
        })
        return new Response(JSON.stringify({ ok: true, envelope: 'asym2', kid: bundle.kid }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        })
      }
      const pubJwkStr =
        typeof payload?.public_key_jwk === 'string'
          ? payload.public_key_jwk.trim()
          : JSON.stringify(payload?.public_key_jwk || {})
      const parsed = JSON.parse(pubJwkStr)
      if (parsed?.kty !== 'EC' || parsed?.crv !== 'P-256' || !parsed?.x || !parsed?.y || parsed?.d) {
        throw new Error('Expected a P-256 public key JWK (without private parameter "d").')
      }
      await supabaseAdmin.rpc('internal_set_runtime_secret', {
        p_key: 'STATUTORY_OFFLINE_PUBLIC_KEY_JWK',
        p_value: JSON.stringify({ kty: 'EC', crv: 'P-256', x: parsed.x, y: parsed.y }),
      })
      await writeSafeAuditLog(supabaseAdmin, {
        action: 'Configured Offline Statutory Public Sealing Key (P-256)',
        target_table: 'runtime_secrets',
        target_name: 'STATUTORY_OFFLINE_PUBLIC_KEY_JWK',
        actor_id: v_user_id,
        game_name: 'Core OS',
        reason: 'Activated asymmetric offline-private-key encryption for statutory compliance envelopes',
      })
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_upsert_game') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers can register or update Spoke Game configurations')
      }
      const {
        id: targetGameUuid,
        name,
        schema_id,
        supabase_url,
        supabase_anon_key,
        spoke_gateway_token,
        supabase_service_key,
        icon,
        is_active,
        is_keepers_only,
        launch_stage,
        clear_service_key,
      } = payload || {}

      const cleanName = String(name || '').trim()
      const cleanSchemaId = String(schema_id || '').trim().toUpperCase()
      const cleanUrl = String(supabase_url || '').trim().replace(/\/+$/, '')
      const cleanAnon = String(supabase_anon_key || '').trim()
      const cleanCredential = String(spoke_gateway_token || supabase_service_key || '').trim()

      if (!cleanName || !cleanSchemaId || !cleanUrl || !cleanAnon) {
        throw new Error('Missing required Spoke Game fields (name, schema_id, supabase_url, supabase_anon_key)')
      }
      if (!isValidSpokeSupabaseUrl(cleanUrl)) {
        throw new Error('Invalid Spoke Supabase URL: must be a valid https://<project>.supabase.co or custom HTTPS Supabase domain')
      }

      let existingGameRow: any = null
      let existingCredRow: any = null
      if (targetGameUuid && UUID_REGEX.test(String(targetGameUuid))) {
        const { data: exGame, error: exErr } = await supabaseAdmin
          .from('sanctuary_games')
          .select('id, schema_id, supabase_url, is_keepers_only, launch_stage')
          .eq('id', targetGameUuid)
          .maybeSingle()
        if (exErr) throw exErr
        existingGameRow = exGame

        const { data: exCredRows } = await supabaseAdmin.rpc('internal_get_spoke_credential', {
          p_game_id: targetGameUuid,
        })
        existingCredRow = Array.isArray(exCredRows) ? exCredRows[0] : exCredRows

        if (
          existingGameRow &&
          existingGameRow.is_keepers_only === false &&
          Boolean(is_keepers_only)
        ) {
          throw new Error('Forbidden: Partner Spokes cannot be converted into Keepers-Only Sandbox nodes')
        }

        if (
          existingGameRow &&
          existingCredRow?.envelope_ciphertext &&
          clear_service_key !== true &&
          !cleanCredential &&
          normalizeSpokeUrl(existingGameRow.supabase_url) !== normalizeSpokeUrl(cleanUrl)
        ) {
          throw new Error('Changing Spoke URL requires re-entering or rotating the Spoke credential')
        }
      }

      const rawRequestedStage = typeof launch_stage === 'string' ? launch_stage.trim().toLowerCase() : ''
      const publicRow: Record<string, any> = {
        name: cleanName,
        schema_id: cleanSchemaId,
        supabase_url: cleanUrl,
        supabase_anon_key: cleanAnon,
        icon: icon ?? '',
        is_active: is_active !== undefined ? Boolean(is_active) : true,
      }
      if (is_keepers_only !== undefined) publicRow.is_keepers_only = Boolean(is_keepers_only)
      if (rawRequestedStage && VALID_LAUNCH_STAGES.includes(rawRequestedStage as any)) {
        if (existingGameRow?.is_keepers_only === false && rawRequestedStage === 'keepers_only') {
          throw new Error('Forbidden: Partner Spokes cannot be converted to keepers_only stage')
        }
        publicRow.launch_stage = rawRequestedStage
        publicRow.is_keepers_only = rawRequestedStage === 'keepers_only'
        publicRow.is_active = rawRequestedStage !== 'hidden'
      } else if (is_keepers_only === true) {
        publicRow.launch_stage = 'keepers_only'
      } else if (publicRow.is_active === false) {
        publicRow.launch_stage = 'hidden'
      }

      let savedGame: any = null
      const gameSelectCols = 'id, name, schema_id, supabase_url, supabase_anon_key, icon, is_active, is_keepers_only, launch_stage, created_at'
      if (targetGameUuid && UUID_REGEX.test(String(targetGameUuid))) {
        const { data, error } = await supabaseAdmin
          .from('sanctuary_games')
          .update(publicRow)
          .eq('id', targetGameUuid)
          .select(gameSelectCols)
          .single()
        if (error) throw error
        savedGame = data
      } else {
        const { data, error } = await supabaseAdmin
          .from('sanctuary_games')
          .insert([publicRow])
          .select(gameSelectCols)
          .single()
        if (error) throw error
        savedGame = data
      }

      if (savedGame?.id) {
        if (clear_service_key === true) {
          const { error: delErr } = await supabaseAdmin.rpc('internal_delete_spoke_credential', {
            p_game_id: savedGame.id,
          })
          if (delErr) throw delErr
        } else if (cleanCredential) {
          const credKind = detectCredentialKind(cleanCredential)
          const { envelope, keyVersion } = await sealSpokeEnvelope(cleanCredential, {
            gameId: savedGame.id,
            schemaId: savedGame.schema_id,
            supabaseUrl: savedGame.supabase_url,
          })
          const { error: upsErr } = await supabaseAdmin.rpc('internal_upsert_spoke_credential', {
            p_game_id: savedGame.id,
            p_envelope_ciphertext: envelope,
            p_key_version: keyVersion,
            p_credential_kind: credKind,
            p_key_fingerprint: maskCredentialFingerprint(cleanCredential),
          })
          if (upsErr) throw upsErr
        } else if (
          existingGameRow &&
          existingCredRow?.envelope_ciphertext &&
          String(existingGameRow.schema_id || '').trim().toUpperCase() !== savedGame.schema_id
        ) {
          const plainCred = await openSpokeEnvelope(existingCredRow.envelope_ciphertext, {
            gameId: savedGame.id,
            schemaId: String(existingGameRow.schema_id || ''),
            supabaseUrl: String(existingGameRow.supabase_url || ''),
          })
          const { envelope, keyVersion } = await sealSpokeEnvelope(plainCred, {
            gameId: savedGame.id,
            schemaId: savedGame.schema_id,
            supabaseUrl: savedGame.supabase_url,
          })
          const { error: rewrapErr } = await supabaseAdmin.rpc('internal_upsert_spoke_credential', {
            p_game_id: savedGame.id,
            p_envelope_ciphertext: envelope,
            p_key_version: keyVersion,
            p_credential_kind: detectCredentialKind(plainCred),
            p_key_fingerprint: maskCredentialFingerprint(plainCred),
          })
          if (rewrapErr) throw rewrapErr
        }
      }

      const { data: metaRows } = await supabaseAdmin.rpc('internal_get_spoke_credential', {
        p_game_id: savedGame.id,
      })
      const metaRow = Array.isArray(metaRows) ? metaRows[0] : metaRows

      invalidateSpokeGameConfigCache();
      return new Response(
        JSON.stringify({
          success: true,
          game: {
            ...savedGame,
            has_service_key: Boolean(metaRow?.envelope_ciphertext),
            credential_kind: metaRow?.credential_kind || null,
            key_version: metaRow?.key_version || null,
            key_fingerprint: metaRow?.key_fingerprint || '',
            rotated_at: metaRow?.rotated_at || null,
          },
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        }
      )
    }

    // Keeper-only action: list non-secret encryption metadata for all Spoke credentials
    if (action === 'keeper_list_spoke_credentials_meta') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers can inspect Spoke credential status metadata')
      }
      const { data: credRows, error: listErr } = await supabaseAdmin.rpc('internal_list_spoke_credentials')
      if (listErr) throw listErr
      const credentials: Record<string, any> = {}
      for (const row of (credRows || [])) {
        if (!row?.game_id) continue
        credentials[row.game_id] = {
          has_credential: Boolean(row.envelope_ciphertext),
          credential_kind: row.credential_kind || null,
          key_version: row.key_version || null,
          key_fingerprint: row.key_fingerprint || '',
          rotated_at: row.rotated_at || null,
          updated_at: row.updated_at || null,
        }
      }
      return new Response(JSON.stringify({ success: true, credentials }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    // Keeper-only action: auto-pull opt-in malware manifests from all active linked Partner Spokes
    if (action === 'keeper_fetch_ecosystem_malware_manifests') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers can inspect ecosystem Spoke malware manifests')
      }

      const [{ data: allGames, error: gamesErr }, { data: allSecrets, error: secErr }] = await Promise.all([
        supabaseAdmin
          .from('sanctuary_games')
          .select('id, name, schema_id, supabase_url, supabase_anon_key, is_active')
          .eq('is_active', true)
          .order('name', { ascending: true }),
        supabaseAdmin.rpc('internal_list_spoke_credentials'),
      ])
      if (gamesErr) throw gamesErr
      if (secErr) throw secErr

      const secretMap = new Map<string, string>()
      for (const s of (allSecrets || [])) {
        if (s?.game_id && s?.envelope_ciphertext) {
          secretMap.set(String(s.game_id), String(s.envelope_ciphertext))
        }
      }

      const spokeResults = await Promise.all(
        (allGames || []).map(async (g: any) => {
          const spokeMeta = {
            game_id: String(g.id),
            schema_id: String(g.schema_id || g.id),
            name: String(g.name || g.schema_id || g.id),
          }
          const envCipher = secretMap.get(String(g.id))
          if (!g?.supabase_url || !envCipher) {
            return {
              ...spokeMeta,
              count: 0,
              status: 'unlinked' as const,
              rows: [] as any[],
            }
          }
          try {
            const plainCred = await openSpokeEnvelope(envCipher, {
              gameId: String(g.id),
              schemaId: String(g.schema_id || ''),
              supabaseUrl: String(g.supabase_url || ''),
            })
            const spokeClient = createSpokeClient(
              g.supabase_url,
              g.supabase_anon_key || '',
              plainCred
            )
            const { data: rows, error: rowsErr } = await spokeClient
              .from('malware_reports')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(250)
            if (rowsErr) throw rowsErr

            const mapped = (rows || []).map((row: any) => ({
              ...row,
              spoke_game_id: spokeMeta.game_id,
              spoke_schema_id: spokeMeta.schema_id,
              spoke_name: spokeMeta.name,
            }))

            return {
              ...spokeMeta,
              count: mapped.length,
              status: 'ok' as const,
              rows: mapped,
            }
          } catch (err: any) {
            console.error('Failed to pull malware manifests from spoke:', spokeMeta.name, err)
            return {
              ...spokeMeta,
              count: 0,
              status: 'error' as const,
              error: String(err?.message || 'Query failed'),
              rows: [] as any[],
            }
          }
        })
      )

      const manifests = spokeResults
        .flatMap((r) => r.rows)
        .sort(
          (a: any, b: any) =>
            new Date(b.detected_at || b.created_at || 0).getTime() -
            new Date(a.detected_at || a.created_at || 0).getTime()
        )
      const spokes = spokeResults.map(({ rows: _rows, ...meta }) => meta)

      return new Response(JSON.stringify({ success: true, manifests, spokes }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    // Special Hub-wide action: propagate a user's global Hub ban to all active Spokes (NEVER propagates Hub usernames)
    if (action === 'sync_hub_ban_to_spokes') {
      const cleanHubRole = String(hubRole || '').trim().toLowerCase()
      const isHubStaff = ['keeper', 'admin', 'core_dev'].includes(cleanHubRole)
      const targetUserId = String(payload?.target_user_id || v_user_id).trim()
      if (!isHubStaff && targetUserId !== v_user_id) {
        throw new Error('Forbidden: Only Keepers can propagate global ban updates')
      }
      const { data: targetHubProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, is_banned, blacklist_reason')
        .eq('id', targetUserId)
        .maybeSingle()

      // Non-staff self-invocation is permitted strictly for local malware/evasion self-lockdown
      if (!isHubStaff && !targetHubProfile?.is_banned) {
        throw new Error('Forbidden: Only Keepers or verified self-lockdown events can propagate global bans')
      }

      if (targetHubProfile) {
        const { data: allGames } = await supabaseAdmin
          .from('sanctuary_games')
          .select('id, schema_id, supabase_url, supabase_anon_key')
          .eq('is_active', true)

        const { data: allSecrets } = await supabaseAdmin.rpc('internal_list_spoke_credentials')

        const secretMap = new Map<string, string>()
        for (const s of (allSecrets || [])) {
          if (s?.game_id && s?.envelope_ciphertext) {
            secretMap.set(s.game_id, s.envelope_ciphertext)
          }
        }

        for (const g of (allGames || [])) {
          const envCipher = secretMap.get(g.id)
          if (!g.supabase_url || !envCipher) continue
          try {
            const plainCred = await openSpokeEnvelope(envCipher, {
              gameId: String(g.id),
              schemaId: String(g.schema_id || ''),
              supabaseUrl: String(g.supabase_url || ''),
            })
            const spokeClient = createSpokeClient(g.supabase_url, g.supabase_anon_key || '', plainCred)
            const targetSpokeUserId = await derivePairwiseSpokeUserId(String(g.id), String(targetUserId))
            await spokeClient
              .from('profiles')
              .update({
                is_banned: targetHubProfile.is_banned ?? false,
                blacklist_reason: targetHubProfile.blacklist_reason ?? null
              })
              .eq('id', targetSpokeUserId)
          } catch (e) {
            console.error('Failed to sync ban to spoke:', g.supabase_url, e)
          }
        }
      }
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    // Special Hub-wide action: test Spoke connection, verify schema.sql tables, seed network status, and bootstrap Founding Wayfinder
    if (action === 'verify_and_bootstrap_spoke' || action === 'keeper_verify_spoke_handshake') {
      if (hubRole !== 'keeper') {
        throw new Error('Forbidden: Only Keepers can verify and bootstrap Spoke uplinks')
      }
      const {
        game_id: existingGameId,
        supabase_url,
        supabase_anon_key,
        spoke_gateway_token,
        supabase_service_key,
        founder_identifier,
      } = payload || {}

      let resolvedServiceKey = String(spoke_gateway_token || supabase_service_key || '').trim()
      let resolvedUrl = String(supabase_url || '').trim().replace(/\/+$/, '')
      let resolvedAnonKey = String(supabase_anon_key || '').trim()
      let resolvedGameUuid = existingGameId && UUID_REGEX.test(String(existingGameId)) ? String(existingGameId) : (game_id && UUID_REGEX.test(String(game_id)) ? String(game_id) : '')

      if ((!resolvedServiceKey || !resolvedUrl || !resolvedAnonKey || !resolvedGameUuid) && (existingGameId || game_id)) {
        const lookup = await resolveGameWithServiceKey(supabaseAdmin, String(existingGameId || game_id))
        if (lookup.game) {
          if (!resolvedGameUuid && lookup.game.id) resolvedGameUuid = String(lookup.game.id)
          if (!resolvedUrl) resolvedUrl = String(lookup.game.supabase_url || '').trim().replace(/\/+$/, '')
          if (!resolvedAnonKey) resolvedAnonKey = String(lookup.game.supabase_anon_key || '').trim()
          if (
            !resolvedServiceKey &&
            lookup.serviceKey &&
            normalizeSpokeUrl(resolvedUrl) === normalizeSpokeUrl(lookup.game.supabase_url)
          ) {
            resolvedServiceKey = lookup.serviceKey
          }
        }
      }

      if (!resolvedUrl || (!resolvedServiceKey && !resolvedAnonKey)) {
        throw new Error('Missing Spoke Supabase URL or Key')
      }
      if (!isValidSpokeSupabaseUrl(resolvedUrl)) {
        throw new Error('Invalid Spoke Supabase URL: must be a valid https://<project>.supabase.co or custom HTTPS Supabase domain')
      }

      const startPing = Date.now()
      const testDb = resolvedServiceKey
        ? createSpokeClient(resolvedUrl, resolvedAnonKey, resolvedServiceKey)
        : createClient(resolvedUrl, resolvedAnonKey, SERVER_AUTH_OPTS)
      let handshakeAuthMode = resolvedServiceKey ? detectCredentialKind(resolvedServiceKey) : 'anon_read_only'
      if (resolvedServiceKey) {
        const hs = await verifySpokeCredentialHandshake(testDb, detectCredentialKind(resolvedServiceKey))
        handshakeAuthMode = hs.authMode
      }
      const requiredTables = ['mods', 'profiles', 'system_broadcasts', 'dispatch_poll_votes', 'known_exception_rules', 'dlc_registry', 'global_network_status', 'audit_logs']
      const missingTables: string[] = []

      for (const tbl of requiredTables) {
        const { error: tblErr } = await testDb.from(tbl).select('id', { count: 'exact', head: true }).limit(1)
        if (tblErr && (tblErr.code === '42P01' || tblErr.message?.includes('does not exist') || tblErr.message?.includes('schema cache'))) {
          missingTables.push(tbl)
        }
      }

      const latencyMs = Date.now() - startPing

      if (missingTables.length === 0 && resolvedServiceKey) {
        await testDb.from('global_network_status').upsert({
          id: 1,
          defcon_level: 5,
          status_message: 'Network Secure. All systems nominal.'
        }, { onConflict: 'id' })
      }

      let wayfinderProvisioned: string | null = null
      if (founder_identifier && String(founder_identifier).trim() && resolvedServiceKey && missingTables.length === 0) {
        const cleanFounder = String(founder_identifier).trim()
        let founderHub: any = null
        if (UUID_REGEX.test(cleanFounder)) {
          const { data } = await supabaseAdmin
            .from('profiles')
            .select('id, username, is_banned, blacklist_reason')
            .eq('id', cleanFounder)
            .maybeSingle()
          founderHub = data
        } else {
          const { data: byUsername } = await supabaseAdmin
            .from('profiles')
            .select('id, username, is_banned, blacklist_reason')
            .ilike('username', cleanFounder)
            .maybeSingle()
          if (byUsername) {
            founderHub = byUsername
          } else {
            const { data: byEmail } = await supabaseAdmin
              .from('profiles')
              .select('id, username, is_banned, blacklist_reason')
              .ilike('email', cleanFounder)
              .maybeSingle()
            founderHub = byEmail
          }
        }
        if (founderHub) {
          const founderSpokeId = resolvedGameUuid
            ? await derivePairwiseSpokeUserId(resolvedGameUuid, String(founderHub.id))
            : String(founderHub.id)
          if (resolvedGameUuid && founderSpokeId !== String(founderHub.id)) {
            await ensurePairwiseSpokeProfileMigrated({
              gameDb: testDb,
              hubUserId: String(founderHub.id),
              spokeUserId: founderSpokeId,
            })
          }
          const { data: existingSpokeFounder } = await testDb
            .from('profiles')
            .select('id, username')
            .eq('id', founderSpokeId)
            .maybeSingle()
          const defaultPseudonym = derivePairwiseSpokeDefaultUsername(founderSpokeId)
          const existingSpokeHandle = String(existingSpokeFounder?.username || '').trim()
          const safeSpokeFounderUsername =
            existingSpokeHandle &&
            existingSpokeHandle.toLowerCase() !== String(founderHub.username || '').trim().toLowerCase()
              ? existingSpokeHandle
              : defaultPseudonym
          const { error: wfErr } = await testDb.from('profiles').upsert({
            id: founderSpokeId,
            username: safeSpokeFounderUsername,
            role: 'wayfinder',
            is_banned: founderHub.is_banned ?? false,
            blacklist_reason: founderHub.blacklist_reason ?? null
          }, { onConflict: 'id' })
          if (!wfErr) {
            wayfinderProvisioned = safeSpokeFounderUsername
            if (resolvedGameUuid) {
              await syncSpokeOnboardingStaffMembership(supabaseAdmin, resolvedGameUuid, founderHub.id, 'wayfinder')
            }
          }
        }
      }

      let healthSnapshot: any = null
      try {
        healthSnapshot = await runSpokeDatabaseHealthProbe({
          supabaseUrl: resolvedUrl,
          supabaseAnonKey: resolvedAnonKey,
          spokeCredential: resolvedServiceKey || null,
        })
      } catch {}

      return new Response(JSON.stringify({
        success: missingTables.length === 0,
        schema_ready: missingTables.length === 0,
        missing_tables: healthSnapshot?.missing_tables?.length ? healthSnapshot.missing_tables : missingTables,
        wayfinder_provisioned: wayfinderProvisioned,
        auth_mode: handshakeAuthMode,
        latency_ms: latencyMs,
        health: healthSnapshot,
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_update_partner_spoke_stage') {
      if (hubRole !== 'keeper' || hubIsBanned) {
        throw new Error('Forbidden: Only Keepers can update Partner Spoke visibility stages')
      }
      const targetId = String(payload?.game_id || game_id || '').trim()
      const requestedStage = String(payload?.launch_stage || '').trim().toLowerCase()
      if (!UUID_REGEX.test(targetId)) {
        throw new Error('Invalid target Spoke game_id')
      }
      if (!['staff_testing', 'live', 'hidden'].includes(requestedStage)) {
        throw new Error('Invalid launch_stage: Partner Spokes support staff_testing, live, or hidden')
      }
      const cleanReason = String(payload?.reason || '').trim().slice(0, 400)
      if (cleanReason.length < 3) {
        throw new Error('A reason (at least 3 characters) is required to update Partner Spoke visibility.')
      }
      const { data: existingRow, error: exErr } = await supabaseAdmin
        .from('sanctuary_games')
        .select('id, name, schema_id, is_keepers_only, launch_stage')
        .eq('id', targetId)
        .maybeSingle()
      if (exErr || !existingRow) {
        throw new Error('Target Spoke not found')
      }
      if (existingRow.is_keepers_only === true || existingRow.launch_stage === 'keepers_only') {
        throw new Error('Use standard sandbox editor for Keepers-Only nodes')
      }

      const nextActive = requestedStage !== 'hidden'
      const { data: updatedGame, error: updErr } = await supabaseAdmin
        .from('sanctuary_games')
        .update({
          launch_stage: requestedStage,
          is_active: nextActive,
          is_keepers_only: false,
        })
        .eq('id', targetId)
        .select('id, name, schema_id, is_active, is_keepers_only, launch_stage')
        .single()
      if (updErr) throw updErr

      // Synchronize linked Partner Spoke Application onboarding checklist so both sides stay on the same page
      try {
        const { data: linkedTickets } = await supabaseAdmin
          .from('keeper_tickets')
          .select('id, status, metadata')
          .eq('ticket_type', 'Partner Spoke Application');
        const nowStageIso = new Date().toISOString();
        for (const tk of linkedTickets || []) {
          const pApp = tk?.metadata?.partner_application;
          if (pApp && String(pApp.approved_game_id || '') === targetId) {
            const nextOnboardingStatus =
              requestedStage === 'live'
                ? 'live'
                : String(pApp.onboarding_status || '') === 'live'
                  ? 'connected'
                  : pApp.onboarding_status || 'connected';
            const nextMeta = {
              ...(tk.metadata || {}),
              partner_application: {
                ...pApp,
                onboarding_status: nextOnboardingStatus,
                current_launch_stage: requestedStage,
                ...(requestedStage === 'live'
                  ? {
                      launched_live_at: pApp.launched_live_at || nowStageIso,
                      launched_live_by: v_user_id,
                    }
                  : {}),
                onboarding_checklist: {
                  ...(pApp.onboarding_checklist || {}),
                  launched_live: requestedStage === 'live',
                  ...(requestedStage === 'live'
                    ? { launched_live_at: pApp.onboarding_checklist?.launched_live_at || nowStageIso }
                    : {}),
                },
              },
            };
            await supabaseAdmin
              .from('keeper_tickets')
              .update({
                ...(requestedStage === 'live' ? { status: 'RESOLVED' } : {}),
                metadata: nextMeta,
                updated_at: nowStageIso,
              })
              .eq('id', tk.id);
          }
        }
      } catch {}

      let spokeStageDb: any = null
      try {
        const resolved = await resolveGameWithServiceKey(supabaseAdmin, targetId)
        if (
          resolved?.game &&
          resolved.serviceKey &&
          isValidSpokeSupabaseUrl(String(resolved.game.supabase_url || '').trim())
        ) {
          spokeStageDb = createSpokeClient(
            resolved.game.supabase_url,
            resolved.game.supabase_anon_key || '',
            resolved.serviceKey
          )
        }
      } catch {}

      const keeperSpokeActorId = await derivePairwiseSpokeUserId(targetId, v_user_id).catch(() => null)
      await writeDualAuditLog({
        supabaseAdmin,
        gameDb: spokeStageDb,
        gameName: existingRow.name || existingRow.schema_id || 'Keepers Core',
        hubActorId: v_user_id,
        spokeActorId: keeperSpokeActorId,
        action: `Keeper Updated Spoke Stage (${requestedStage})`,
        hubTable: 'sanctuary_games',
        spokeTable: 'spoke_node_status',
        targetName: existingRow.name || existingRow.schema_id,
        reason: cleanReason,
        changes: {
          launch_stage: {
            from: existingRow.launch_stage || 'staff_testing',
            to: requestedStage,
          },
          is_active: {
            from: existingRow.launch_stage !== 'hidden',
            to: nextActive,
          },
        },
      })

      invalidateSpokeGameConfigCache()
      return new Response(JSON.stringify({ success: true, game: updatedGame, reason: cleanReason }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'list_spoke_dmca_notices' && hubRole === 'keeper' && !game_id) {
      const data = await handleListSpokeDmcaNotices({
        payload: payload || {},
        hubRole,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'execute_dmca_triage_action' && hubRole === 'keeper' && !game_id) {
      const data = await handleExecuteDmcaTriageAction({
        payload,
        v_user_id,
        hubRole,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'list_spoke_infractions' && hubRole === 'keeper' && !game_id) {
      const data = await handleListSpokeInfractions({
        payload: payload || {},
        hubRole,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_push_spoke_dmca_alert') {
      const data = await handleKeeperPushSpokeDmcaAlert({
        payload: payload || {},
        v_user_id,
        hubRole,
        hubIsBanned,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_record_spoke_infraction') {
      const data = await handleKeeperRecordSpokeInfraction({
        payload: payload || {},
        v_user_id,
        hubRole,
        hubIsBanned,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_update_spoke_infraction') {
      const data = await handleKeeperUpdateSpokeInfraction({
        payload: payload || {},
        v_user_id,
        hubRole,
        hubIsBanned,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_list_report_act_preservations') {
      const data = await handleKeeperListReportActPreservations({
        hubRole,
        hubIsBanned,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'keeper_update_report_act_preservation') {
      const data = await handleKeeperUpdateReportActPreservation({
        payload: payload || {},
        v_user_id,
        hubRole,
        hubIsBanned,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'escalate_spoke_report_act' && hubRole === 'keeper' && !game_id) {
      const data = await handleEscalateSpokeReportAct({
        payload: payload || {},
        v_user_id,
        hubRole,
        supabaseAdmin,
      })
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

  return null;
}

export async function handlePreClientSpokeAdminActions(ctx: {
  action: string;
  payload: any;
  game: any;
  gameServiceKey: string | null;
  v_user_id: string;
  hubRole: string;
  supabaseAdmin: any;
  corsHeaders: Record<string, string>;
}): Promise<Response | null> {
  const { action, payload, game, gameServiceKey, v_user_id, hubRole, supabaseAdmin, corsHeaders } = ctx;

    if (action === 'get_spoke_credential_status' && !gameServiceKey) {
      let isSpokeWayfinder = false
      if (hubRole !== 'keeper' && game.supabase_url && game.supabase_anon_key && game.id) {
        try {
          const anonSpoke = createClient(game.supabase_url, game.supabase_anon_key, SERVER_AUTH_OPTS)
          const spokeUid = await derivePairwiseSpokeUserId(String(game.id), v_user_id)
          const { data: spProfs } = await selectSpokeProfilesViaGateway(anonSpoke, {
            ids: [spokeUid],
            select: 'id, role, is_banned',
            limit: 1,
          })
          isSpokeWayfinder = (spProfs || []).some(
            (spProf: any) => !spProf?.is_banned && String(spProf?.role || '').toLowerCase() === 'wayfinder'
          )
        } catch {}
      }
      if (hubRole !== 'keeper' && !isSpokeWayfinder) {
        throw new Error('Forbidden: Only the Spoke Wayfinder or a Keeper can inspect credential status')
      }
      return new Response(JSON.stringify({
        has_credential: false,
        credential_kind: null,
        key_version: null,
        key_fingerprint: '',
        rotated_at: null,
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'sever_spoke_cord' && hubRole === 'keeper') {
      const severReason = payload?.reason?.trim() || 'Keeper Severance Protocol (Cut the Cord)'
      if (gameServiceKey && isValidSpokeSupabaseUrl(String(game.supabase_url || '').trim())) {
        try {
          const bestEffortSpokeDb = createSpokeClient(game.supabase_url, game.supabase_anon_key || '', gameServiceKey)
          await writeSafeAuditLog(bestEffortSpokeDb, {
            action: 'Keeper Severed Spoke Uplink (Cut the Cord)',
            target_table: 'spoke_node_status',
            target_name: game.name || game.schema_id,
            actor_id: null,
            reason: severReason,
            changes: {
              uplink_status: { from: 'connected', to: 'severed' },
            },
          })
          await bestEffortSpokeDb.rpc('revoke_spoke_gateway_tokens')
        } catch (e) {
          console.warn('Best-effort Spoke audit/revoke warning on Keeper sever:', e)
        }
      }
      await supabaseAdmin
        .from('sanctuary_games')
        .update({ is_active: false, launch_stage: 'hidden' })
        .eq('id', game.id)
      await supabaseAdmin.rpc('internal_delete_spoke_credential', { p_game_id: game.id })
      await writeSafeAuditLog(supabaseAdmin, {
        action: 'Keeper Severed Spoke Uplink (Cut the Cord)',
        target_table: 'sanctuary_games',
        target_name: game.name || game.schema_id,
        actor_id: v_user_id,
        reason: severReason,
        game_name: game.name || game.schema_id || 'Keeper Hub',
        changes: {
          launch_stage: { from: game.launch_stage || 'live', to: 'hidden' },
          is_active: { from: Boolean(game.is_active), to: false },
          uplink_status: { from: 'connected', to: 'severed' },
        },
      })
      invalidateSpokeGameConfigCache();
      return new Response(JSON.stringify({ success: true, severed_by: 'keeper', schema_id: game.schema_id }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

  return null;
}
