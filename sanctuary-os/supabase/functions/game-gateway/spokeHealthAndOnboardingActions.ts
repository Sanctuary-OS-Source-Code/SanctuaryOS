/// <reference path="../deno.d.ts" />
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { SERVER_AUTH_OPTS } from './corsAndSanitization.ts'
import {
  UUID_REGEX,
  SPOKE_GATEWAY_TOKEN_REGEX,
  isValidSpokeSupabaseUrl,
  normalizeSpokeUrl,
  detectCredentialKind,
  maskCredentialFingerprint,
  sealSpokeEnvelope,
  createSpokeClient,
  verifySpokeCredentialHandshake,
} from './cryptoEnvelope.ts'
import {
  invalidateSpokeGameConfigCache,
  resolveGameWithServiceKey,
  syncSpokeOnboardingStaffMembership,
} from './spokeAccessAndOwnership.ts'
import { writeDualAuditLog, writeSafeAuditLog } from './gatewayAuditLogger.ts'

export const EXPECTED_SPOKE_SCHEMA_VERSION = 12;

export const FALLBACK_REQUIRED_SPOKE_TABLES = [
  'profiles',
  'masons',
  'mason_applications',
  'spoke_staff_applications',
  'mods',
  'mod_versions',
  'logical_conflicts',
  'collections',
  'blueprints',
  'nexus_assets',
  'nexus_reports',
  'mason_posts',
  'system_broadcasts',
  'dispatch_poll_votes',
  'notifications',
  'audit_logs',
  'content_flags',
  'global_network_status',
  'heuristic_signatures',
  'malware_reports',
  'scout_suggestions',
  'sanctuary_tickets',
  'sanctuary_ticket_internal_notes',
  'dlc_registry',
  'game_versions',
  'taxonomy',
  'homestead_lab_logs',
  'known_exception_rules',
  'sanctuary_lexicons',
  'sanctuary_schemas',
  'sanctuary_themes',
  'citizen_staging_queue',
  'monthly_donation_ledgers',
  'schema_migrations',
] as const;

export interface SpokeHealthSnapshot {
  ok: boolean;
  is_healthy: boolean;
  health_rpc_installed: boolean;
  can_auto_repair: boolean;
  requires_sql_upgrade: boolean;
  has_gateway_credential: boolean;
  auth_mode: string;
  latency_ms: number;
  schema_version: number;
  expected_schema_version: number;
  required_tables_total: number;
  present_public_tables: number;
  missing_tables: string[];
  missing_columns: string[];
  rls_disabled_tables: string[];
  tables_without_policies: string[];
  missing_table_grants: string[];
  exposed_internal_tables: string[];
  missing_functions: string[];
  missing_storage_buckets: string[];
  network_status_seeded: boolean;
  active_gateway_tokens: number;
  applied_migrations: Array<{ version: number; name: string; applied_at?: string }>;
  checked_at: string;
}

export async function runSpokeDatabaseHealthProbe(params: {
  supabaseUrl: string;
  supabaseAnonKey: string;
  spokeCredential: string | null;
}): Promise<SpokeHealthSnapshot> {
  const cleanUrl = String(params.supabaseUrl || '').trim().replace(/\/+$/, '');
  const cleanAnon = String(params.supabaseAnonKey || '').trim();
  const cleanCred = String(params.spokeCredential || '').trim();

  if (!cleanUrl || !isValidSpokeSupabaseUrl(cleanUrl)) {
    throw new Error('Invalid Spoke Supabase URL: must be a valid https://<project>.supabase.co or custom HTTPS Supabase domain');
  }
  if (!cleanAnon && !cleanCred) {
    throw new Error('Missing Spoke Publishable/Anon Key or Gateway Token');
  }

  const startMs = Date.now();
  const hasCred = Boolean(cleanCred);
  const spokeClient = hasCred
    ? createSpokeClient(cleanUrl, cleanAnon, cleanCred)
    : createClient(cleanUrl, cleanAnon, SERVER_AUTH_OPTS);

  let authMode = hasCred ? detectCredentialKind(cleanCred) : 'anon_read_only';
  if (hasCred) {
    const hs = await verifySpokeCredentialHandshake(spokeClient, detectCredentialKind(cleanCred));
    authMode = hs.authMode;
  }

  // Prefer the in-DB SECURITY DEFINER health diagnostic RPC (schema v12+)
  if (hasCred) {
    const { data: rpcHealth, error: rpcErr } = await spokeClient.rpc('inspect_spoke_database_health');
    if (!rpcErr && rpcHealth && typeof rpcHealth === 'object') {
      const latencyMs = Date.now() - startMs;
      return {
        ok: true,
        is_healthy: Boolean(rpcHealth.is_healthy),
        health_rpc_installed: true,
        can_auto_repair: Boolean(rpcHealth.can_auto_repair),
        requires_sql_upgrade: Boolean(rpcHealth.requires_sql_upgrade),
        has_gateway_credential: true,
        auth_mode: authMode,
        latency_ms: latencyMs,
        schema_version: Number(rpcHealth.schema_version || 0),
        expected_schema_version: Number(rpcHealth.expected_schema_version || EXPECTED_SPOKE_SCHEMA_VERSION),
        required_tables_total: Number(rpcHealth.required_tables_total || 63),
        present_public_tables: Number(rpcHealth.present_public_tables || 0),
        missing_tables: Array.isArray(rpcHealth.missing_tables) ? rpcHealth.missing_tables : [],
        missing_columns: Array.isArray(rpcHealth.missing_columns) ? rpcHealth.missing_columns : [],
        rls_disabled_tables: Array.isArray(rpcHealth.rls_disabled_tables) ? rpcHealth.rls_disabled_tables : [],
        tables_without_policies: Array.isArray(rpcHealth.tables_without_policies) ? rpcHealth.tables_without_policies : [],
        missing_table_grants: Array.isArray(rpcHealth.missing_table_grants) ? rpcHealth.missing_table_grants : [],
        exposed_internal_tables: Array.isArray(rpcHealth.exposed_internal_tables) ? rpcHealth.exposed_internal_tables : [],
        missing_functions: Array.isArray(rpcHealth.missing_functions) ? rpcHealth.missing_functions : [],
        missing_storage_buckets: Array.isArray(rpcHealth.missing_storage_buckets) ? rpcHealth.missing_storage_buckets : [],
        network_status_seeded: Boolean(rpcHealth.network_status_seeded),
        active_gateway_tokens: Number(rpcHealth.active_gateway_tokens || 1),
        applied_migrations: Array.isArray(rpcHealth.applied_migrations) ? rpcHealth.applied_migrations : [],
        checked_at: String(rpcHealth.checked_at || new Date().toISOString()),
      };
    }
  }

  // Fallback probe for pre-v12 Spokes or unsealed read-only checks
  let detectedVersion = 0;
  let appliedMigrations: Array<{ version: number; name: string; applied_at?: string }> = [];
  try {
    const { data: verNum } = await spokeClient.rpc('get_spoke_schema_version');
    if (typeof verNum === 'number' && Number.isFinite(verNum)) {
      detectedVersion = verNum;
    }
  } catch {}
  try {
    const { data: migRows } = await spokeClient
      .from('schema_migrations')
      .select('version, name, applied_at')
      .order('version', { ascending: true });
    if (Array.isArray(migRows) && migRows.length > 0) {
      appliedMigrations = migRows;
      const maxVer = Math.max(...migRows.map((m: any) => Number(m.version || 0)));
      if (maxVer > detectedVersion) detectedVersion = maxVer;
    }
  } catch {}

  const missingTables: string[] = [];
  const missingTableGrants: string[] = [];
  let presentCount = 0;

  await Promise.all(
    FALLBACK_REQUIRED_SPOKE_TABLES.map(async (tbl) => {
      const { error } = await spokeClient.from(tbl).select('*', { count: 'exact', head: true }).limit(1);
      if (!error) {
        presentCount += 1;
        return;
      }
      const code = String(error.code || '');
      const msg = String(error.message || '').toLowerCase();
      if (code === '42P01' || msg.includes('does not exist') || msg.includes('schema cache') || code === 'PGRST205') {
        missingTables.push(`public.${tbl}`);
      } else if (code === '42501' || msg.includes('permission denied')) {
        presentCount += 1;
        missingTableGrants.push(tbl);
      } else {
        presentCount += 1;
      }
    })
  );

  let networkSeeded = false;
  if (!missingTables.includes('public.global_network_status')) {
    try {
      const { data: netRow } = await spokeClient
        .from('global_network_status')
        .select('id')
        .eq('id', 1)
        .maybeSingle();
      networkSeeded = Boolean(netRow?.id === 1);
    } catch {}
  }

  const latencyMs = Date.now() - startMs;
  const missingFunctions = hasCred
    ? ['public.inspect_spoke_database_health()', 'public.repair_spoke_database_health()']
    : [];

  return {
    ok: true,
    is_healthy:
      hasCred &&
      missingTables.length === 0 &&
      missingTableGrants.length === 0 &&
      detectedVersion >= EXPECTED_SPOKE_SCHEMA_VERSION,
    health_rpc_installed: false,
    can_auto_repair: false,
    requires_sql_upgrade: true,
    has_gateway_credential: hasCred,
    auth_mode: authMode,
    latency_ms: latencyMs,
    schema_version: detectedVersion,
    expected_schema_version: EXPECTED_SPOKE_SCHEMA_VERSION,
    required_tables_total: FALLBACK_REQUIRED_SPOKE_TABLES.length,
    present_public_tables: presentCount,
    missing_tables: missingTables.sort(),
    missing_columns: [],
    rls_disabled_tables: [],
    tables_without_policies: [],
    missing_table_grants: missingTableGrants.sort(),
    exposed_internal_tables: [],
    missing_functions: missingFunctions,
    missing_storage_buckets: [],
    network_status_seeded: networkSeeded,
    active_gateway_tokens: hasCred ? 1 : 0,
    applied_migrations: appliedMigrations,
    checked_at: new Date().toISOString(),
  };
}

async function isCallerAuthorizedWayfinderForGame(params: {
  supabaseAdmin: any;
  gameRow: any;
  gameServiceKey: string | null;
  userId: string;
}): Promise<boolean> {
  const { supabaseAdmin, gameRow, gameServiceKey, userId } = params;
  if (!gameRow?.id || !UUID_REGEX.test(String(userId))) return false;

  try {
    const { data: onboardRow } = await supabaseAdmin
      .from('spoke_onboarding_staff')
      .select('spoke_role')
      .eq('game_id', gameRow.id)
      .eq('user_id', userId)
      .maybeSingle();
    if (String(onboardRow?.spoke_role || '').toLowerCase() === 'wayfinder') {
      return true;
    }
  } catch {}

  if (gameRow.supabase_url && gameRow.supabase_anon_key) {
    try {
      const client = gameServiceKey
        ? createSpokeClient(gameRow.supabase_url, gameRow.supabase_anon_key, gameServiceKey)
        : createClient(gameRow.supabase_url, gameRow.supabase_anon_key, SERVER_AUTH_OPTS);
      const { data: prof } = await client
        .from('profiles')
        .select('role, is_banned')
        .eq('id', userId)
        .maybeSingle();
      if (!prof?.is_banned && ['wayfinder', 'admin'].includes(String(prof?.role || '').toLowerCase())) {
        return true;
      }
    } catch {}
  }

  return false;
}

export async function handleSpokeHealthAndOnboardingActions(ctx: {
  action: string;
  payload: any;
  game_id: any;
  v_user_id: string;
  hubUsername: string;
  hubRole: string;
  hubIsBanned: boolean;
  supabaseAdmin: any;
  corsHeaders: Record<string, string>;
}): Promise<Response | null> {
  const {
    action,
    payload,
    game_id,
    v_user_id,
    hubUsername,
    hubRole,
    hubIsBanned,
    supabaseAdmin,
    corsHeaders,
  } = ctx;

  // 1. Deep Spoke Database Health & Permissions Audit (Keepers OR Spoke Wayfinder)
  if (action === 'inspect_spoke_health') {
    if (hubIsBanned) throw new Error('Forbidden: Account is suspended');

    const targetId = String(payload?.game_id || game_id || '').trim();
    let resolvedGame: any = null;
    let resolvedServiceKey: string | null = null;

    if (targetId) {
      const lookup = await resolveGameWithServiceKey(supabaseAdmin, targetId);
      resolvedGame = lookup.game;
      resolvedServiceKey = lookup.serviceKey;
    }

    if (hubRole !== 'keeper') {
      if (!resolvedGame) {
        throw new Error('Forbidden: Only Keepers can run ad-hoc health probes without a registered Spoke ID');
      }
      const allowed = await isCallerAuthorizedWayfinderForGame({
        supabaseAdmin,
        gameRow: resolvedGame,
        gameServiceKey: resolvedServiceKey,
        userId: v_user_id,
      });
      if (!allowed) {
        throw new Error('Forbidden: Only the Spoke Wayfinder or a Keeper can inspect Spoke database health');
      }
    }

    const probeUrl = String(payload?.supabase_url || resolvedGame?.supabase_url || '').trim();
    const probeAnon = String(payload?.supabase_anon_key || resolvedGame?.supabase_anon_key || '').trim();
    const submittedCred = String(payload?.spoke_gateway_token || payload?.supabase_service_key || '').trim();
    const probeCred =
      submittedCred ||
      (resolvedGame && normalizeSpokeUrl(probeUrl) === normalizeSpokeUrl(resolvedGame.supabase_url)
        ? resolvedServiceKey
        : null);

    const health = await runSpokeDatabaseHealthProbe({
      supabaseUrl: probeUrl,
      supabaseAnonKey: probeAnon,
      spokeCredential: probeCred,
    });

    if (resolvedGame?.id && health.schema_version > 0) {
      try {
        await supabaseAdmin
          .from('sanctuary_games')
          .update({ spoke_schema_version: health.schema_version })
          .eq('id', resolvedGame.id);
        invalidateSpokeGameConfigCache();
      } catch {}
    }

    return new Response(JSON.stringify({ success: true, health }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  }

  // 2. 1-Click Live Spoke Self-Repair (RLS, Data API Grants, Storage Buckets, Schema Cache)
  if (action === 'repair_spoke_health') {
    if (hubIsBanned) throw new Error('Forbidden: Account is suspended');

    const targetId = String(payload?.game_id || game_id || '').trim();
    if (!targetId) throw new Error('Missing target Spoke game_id');

    const lookup = await resolveGameWithServiceKey(supabaseAdmin, targetId);
    const resolvedGame = lookup.game;
    const resolvedServiceKey = lookup.serviceKey;

    if (!resolvedGame) throw new Error('Target Spoke not found');

    if (hubRole !== 'keeper') {
      const allowed = await isCallerAuthorizedWayfinderForGame({
        supabaseAdmin,
        gameRow: resolvedGame,
        gameServiceKey: resolvedServiceKey,
        userId: v_user_id,
      });
      if (!allowed) {
        throw new Error('Forbidden: Only the Spoke Wayfinder or a Keeper can repair Spoke database health');
      }
    }

    const activeCred = String(payload?.spoke_gateway_token || resolvedServiceKey || '').trim();
    if (!activeCred || !resolvedGame.supabase_url || !resolvedGame.supabase_anon_key) {
      throw new Error('Spoke Gateway Token must be connected before running live database self-repair');
    }

    const spokeDb = createSpokeClient(
      resolvedGame.supabase_url,
      resolvedGame.supabase_anon_key,
      activeCred
    );

    const { data: repairData, error: repairErr } = await spokeDb.rpc('repair_spoke_database_health');
    if (repairErr) {
      const code = String(repairErr.code || '');
      const msg = String(repairErr.message || '').toLowerCase();
      if (code === '42883' || code === 'PGRST202' || msg.includes('could not find the function')) {
        const fallbackHealth = await runSpokeDatabaseHealthProbe({
          supabaseUrl: resolvedGame.supabase_url,
          supabaseAnonKey: resolvedGame.supabase_anon_key,
          spokeCredential: activeCred,
        });
        return new Response(
          JSON.stringify({
            success: false,
            health_rpc_installed: false,
            error:
              'This Spoke has not installed the v12 Self-Repair RPC yet. Copy the Upgrade & Repair SQL patch and run it once in the Spoke Supabase SQL Editor.',
            health: fallbackHealth,
          }),
          {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200,
          }
        );
      }
      throw new Error(`Spoke self-repair failed: ${repairErr.message}`);
    }

    const updatedHealth = await runSpokeDatabaseHealthProbe({
      supabaseUrl: resolvedGame.supabase_url,
      supabaseAnonKey: resolvedGame.supabase_anon_key,
      spokeCredential: activeCred,
    });

    if (updatedHealth.schema_version > 0) {
      try {
        await supabaseAdmin
          .from('sanctuary_games')
          .update({ spoke_schema_version: updatedHealth.schema_version })
          .eq('id', resolvedGame.id);
      } catch {}
    }

    await writeDualAuditLog({
      supabaseAdmin,
      gameDb: spokeDb,
      gameName: resolvedGame.name || resolvedGame.schema_id || 'Partner Spoke',
      actorId: v_user_id,
      action: 'Executed Spoke Database Self-Repair',
      hubTable: 'sanctuary_games',
      spokeTable: 'spoke_node_status',
      targetName: resolvedGame.name || resolvedGame.schema_id,
      reason: Array.isArray(repairData?.repairs_applied)
        ? repairData.repairs_applied.join(', ').slice(0, 380)
        : 'Verified RLS, Data API grants, buckets, and PostgREST cache',
    });

    invalidateSpokeGameConfigCache();
    return new Response(
      JSON.stringify({
        success: true,
        repairs_applied: Array.isArray(repairData?.repairs_applied) ? repairData.repairs_applied : [],
        health: updatedHealth,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  // 3. Keeper Action: Approve Partner Spoke Application & Unlock Founder Direct Connect
  if (action === 'keeper_approve_partner_application') {
    if (hubRole !== 'keeper' || hubIsBanned) {
      throw new Error('Forbidden: Only Keepers can approve Partner Spoke Applications');
    }

    const ticketId = String(payload?.ticket_id || '').trim();
    if (!UUID_REGEX.test(ticketId)) {
      throw new Error('Invalid Partner Spoke Application ticket_id');
    }

    const { data: ticket, error: tkErr } = await supabaseAdmin
      .from('keeper_tickets')
      .select('*')
      .eq('id', ticketId)
      .maybeSingle();
    if (tkErr || !ticket) {
      throw new Error('Partner Spoke Application ticket not found');
    }

    const appMeta = ticket.metadata?.partner_application || {};
    const rawName = String(
      payload?.game_name ||
        appMeta.game_title ||
        String(ticket.title || '').replace(/^\[Partner Spoke\]\s*/i, '')
    ).trim();
    const cleanSchemaId = String(
      payload?.schema_id ||
        appMeta.proposed_schema_id ||
        rawName
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 24)
    )
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '');

    if (!rawName || !cleanSchemaId) {
      throw new Error('Missing Game Workspace Name or Schema ID for Partner Spoke approval');
    }

    // Resolve Founder Hub User ID (author_id first, then founder_identifier handle/email/UUID)
    let founderUserId: string | null =
      ticket.author_id && UUID_REGEX.test(String(ticket.author_id)) ? String(ticket.author_id) : null;
    let founderUsername: string | null = null;
    const rawFounderLookup = String(payload?.founder_identifier || appMeta.lead_contact || '').trim();

    if (founderUserId) {
      const { data: authorProf } = await supabaseAdmin
        .from('profiles')
        .select('id, username')
        .eq('id', founderUserId)
        .maybeSingle();
      if (authorProf) founderUsername = authorProf.username || null;
    }

    if (!founderUserId && rawFounderLookup) {
      if (UUID_REGEX.test(rawFounderLookup)) {
        const { data } = await supabaseAdmin
          .from('profiles')
          .select('id, username')
          .eq('id', rawFounderLookup)
          .maybeSingle();
        if (data) {
          founderUserId = String(data.id);
          founderUsername = data.username || null;
        }
      } else {
        const tokenCandidates = rawFounderLookup
          .split(/[\s,;|()]+/)
          .map((s) => s.replace(/^@/, '').trim())
          .filter((s) => s.length >= 2);
        for (const cand of [rawFounderLookup.replace(/^@/, ''), ...tokenCandidates]) {
          const { data: byUser } = await supabaseAdmin
            .from('profiles')
            .select('id, username')
            .ilike('username', cand)
            .maybeSingle();
          if (byUser) {
            founderUserId = String(byUser.id);
            founderUsername = byUser.username || null;
            break;
          }
          if (cand.includes('@')) {
            const { data: byMail } = await supabaseAdmin
              .from('profiles')
              .select('id, username')
              .ilike('email', cand)
              .maybeSingle();
            if (byMail) {
              founderUserId = String(byMail.id);
              founderUsername = byMail.username || null;
              break;
            }
          }
        }
      }
    }

    const prefilledUrlRaw = String(payload?.supabase_url || appMeta.supabase_url || '').trim().replace(/\/+$/, '');
    const prefilledUrl = isValidSpokeSupabaseUrl(prefilledUrlRaw) ? prefilledUrlRaw : '';
    const prefilledAnon = String(payload?.supabase_anon_key || appMeta.supabase_anon_key || '').trim();
    const keeperNote = String(payload?.keeper_note || '').trim().slice(0, 600);

    // Create or reuse onboarding slot in sanctuary_games (starts in staff_testing / hidden until Direct Connect seals token)
    let existingGameId =
      appMeta.approved_game_id && UUID_REGEX.test(String(appMeta.approved_game_id))
        ? String(appMeta.approved_game_id)
        : '';
    if (!existingGameId) {
      const { data: bySchema } = await supabaseAdmin
        .from('sanctuary_games')
        .select('id')
        .ilike('schema_id', cleanSchemaId)
        .maybeSingle();
      if (bySchema?.id) existingGameId = String(bySchema.id);
    }

    const gameSelectCols =
      'id, name, schema_id, supabase_url, supabase_anon_key, icon, is_active, is_keepers_only, launch_stage, created_at';
    let approvedGame: any = null;

    if (existingGameId) {
      const patch: Record<string, any> = {
        name: rawName,
        schema_id: cleanSchemaId,
        is_keepers_only: false,
      };
      if (prefilledUrl) patch.supabase_url = prefilledUrl;
      if (prefilledAnon) patch.supabase_anon_key = prefilledAnon;
      const { data, error } = await supabaseAdmin
        .from('sanctuary_games')
        .update(patch)
        .eq('id', existingGameId)
        .select(gameSelectCols)
        .single();
      if (error) throw error;
      approvedGame = data;
    } else {
      const { data, error } = await supabaseAdmin
        .from('sanctuary_games')
        .insert([
          {
            name: rawName,
            schema_id: cleanSchemaId,
            supabase_url: prefilledUrl,
            supabase_anon_key: prefilledAnon,
            icon: '',
            is_active: false,
            is_keepers_only: false,
            launch_stage: 'hidden',
            spoke_schema_version: EXPECTED_SPOKE_SCHEMA_VERSION,
          },
        ])
        .select(gameSelectCols)
        .single();
      if (error) throw error;
      approvedGame = data;
    }

    if (founderUserId && approvedGame?.id) {
      await syncSpokeOnboardingStaffMembership(supabaseAdmin, approvedGame.id, founderUserId, 'wayfinder');
    }

    // Check if this game already has a sealed credential
    const { data: credRows } = await supabaseAdmin.rpc('internal_get_spoke_credential', {
      p_game_id: approvedGame.id,
    });
    const credRow = Array.isArray(credRows) ? credRows[0] : credRows;
    const alreadyConnected = Boolean(credRow?.envelope_ciphertext && approvedGame.supabase_url);

    const nextMeta = {
      ...(ticket.metadata || {}),
      resolution_reason:
        keeperNote || 'Approved for Partner Spoke Direct Connect onboarding (Pre-Launch Staff Testing).',
      partner_application: {
        ...appMeta,
        onboarding_status: alreadyConnected ? 'connected' : 'approved_awaiting_connect',
        approved_game_id: approvedGame.id,
        approved_game_name: approvedGame.name,
        approved_schema_id: approvedGame.schema_id,
        approved_founder_id: founderUserId,
        approved_founder_username: founderUsername,
        approved_by: v_user_id,
        approved_at: new Date().toISOString(),
        approval_note: keeperNote || null,
        supabase_url: prefilledUrl || appMeta.supabase_url || '',
        supabase_anon_key: prefilledAnon || appMeta.supabase_anon_key || '',
      },
    };

    const { data: updatedTicket, error: updTkErr } = await supabaseAdmin
      .from('keeper_tickets')
      .update({
        status: alreadyConnected ? 'RESOLVED' : 'APPROVED',
        metadata: nextMeta,
        updated_at: new Date().toISOString(),
      })
      .eq('id', ticketId)
      .select('*')
      .single();
    if (updTkErr) throw updTkErr;

    await writeSafeAuditLog(supabaseAdmin, {
      action: 'Approved Partner Spoke Application for Direct Connect',
      target_table: 'keeper_tickets',
      target_name: `${approvedGame.name} (${approvedGame.schema_id})`,
      actor_id: v_user_id,
      reason: keeperNote || 'Provisioned Partner Spoke onboarding slot',
      game_name: approvedGame.name,
      changes: {
        onboarding_status: { from: appMeta.onboarding_status || 'pending_review', to: nextMeta.partner_application.onboarding_status },
        schema_id: { to: approvedGame.schema_id },
      },
    });

    invalidateSpokeGameConfigCache();
    return new Response(
      JSON.stringify({
        success: true,
        game: approvedGame,
        ticket: updatedTicket,
        founder_linked: Boolean(founderUserId),
        founder_username: founderUsername,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  // 4. Approved Founder Direct Connect: Verify Health, Auto-Repair, Seal Gateway Token & Promote Wayfinder
  if (action === 'founder_complete_spoke_direct_connect') {
    if (hubIsBanned) throw new Error('Forbidden: Account is suspended');

    const ticketId = String(payload?.ticket_id || '').trim();
    const requestedGameId = String(payload?.game_id || game_id || '').trim();
    const cleanUrl = String(payload?.supabase_url || '').trim().replace(/\/+$/, '');
    const cleanAnon = String(payload?.supabase_anon_key || '').trim();
    const cleanToken = String(payload?.spoke_gateway_token || '').trim().toLowerCase();

    if (!cleanUrl || !cleanAnon || !cleanToken) {
      throw new Error('Missing required Supabase Project URL, Publishable/Anon Key, or Spoke Gateway Token');
    }
    if (!isValidSpokeSupabaseUrl(cleanUrl)) {
      throw new Error('Invalid Spoke Supabase URL: must be a valid https://<project>.supabase.co or custom HTTPS Supabase domain');
    }
    if (!SPOKE_GATEWAY_TOKEN_REGEX.test(cleanToken)) {
      throw new Error(
        'Invalid Spoke Gateway Token: expected a scoped spk_gw_... token minted by SELECT public.mint_spoke_gateway_token();'
      );
    }

    let matchedTicket: any = null;
    if (ticketId && UUID_REGEX.test(ticketId)) {
      const { data: tk } = await supabaseAdmin
        .from('keeper_tickets')
        .select('*')
        .eq('id', ticketId)
        .maybeSingle();
      matchedTicket = tk;
    }

    const appMeta = matchedTicket?.metadata?.partner_application || {};
    const targetGameId = String(requestedGameId || appMeta.approved_game_id || '').trim();
    if (!UUID_REGEX.test(targetGameId)) {
      throw new Error('Approved Partner Spoke onboarding slot not found. Ask Keepers Core to approve your application first.');
    }

    // Verify caller owns this approved onboarding slot (or is a Keeper)
    let isAuthorizedFounder = hubRole === 'keeper';
    if (!isAuthorizedFounder && matchedTicket) {
      const onboardingState = String(appMeta.onboarding_status || '').toLowerCase();
      const isApprovedState =
        onboardingState === 'approved_awaiting_connect' ||
        onboardingState === 'connected' ||
        String(matchedTicket.status || '').toUpperCase() === 'APPROVED';
      if (
        isApprovedState &&
        String(appMeta.approved_game_id || '') === targetGameId &&
        (String(matchedTicket.author_id || '') === v_user_id ||
          String(appMeta.approved_founder_id || '') === v_user_id)
      ) {
        isAuthorizedFounder = true;
      }
    }
    if (!isAuthorizedFounder) {
      const { data: onboardStaff } = await supabaseAdmin
        .from('spoke_onboarding_staff')
        .select('spoke_role')
        .eq('game_id', targetGameId)
        .eq('user_id', v_user_id)
        .maybeSingle();
      if (String(onboardStaff?.spoke_role || '').toLowerCase() === 'wayfinder') {
        isAuthorizedFounder = true;
      }
    }
    if (!isAuthorizedFounder) {
      throw new Error('Forbidden: You are not registered as the Founding Wayfinder for this Partner Spoke');
    }

    const { data: targetGame, error: gmErr } = await supabaseAdmin
      .from('sanctuary_games')
      .select('id, name, schema_id, supabase_url, is_keepers_only, launch_stage')
      .eq('id', targetGameId)
      .maybeSingle();
    if (gmErr || !targetGame) {
      throw new Error('Target Partner Spoke record not found in Hub directory');
    }
    if (targetGame.is_keepers_only === true) {
      throw new Error('Forbidden: Keepers-Only nodes cannot be modified via Partner Direct Connect');
    }

    // Prevent colliding with another already-registered Spoke's URL
    const { data: otherGames } = await supabaseAdmin
      .from('sanctuary_games')
      .select('id, supabase_url')
      .neq('id', targetGame.id);
    const urlCollision = (otherGames || []).some(
      (g: any) => g?.supabase_url && normalizeSpokeUrl(g.supabase_url) === normalizeSpokeUrl(cleanUrl)
    );
    if (urlCollision) {
      throw new Error('This Supabase Project URL is already linked to another Spoke workspace on Sanctuary OS');
    }

    // Run live handshake + deep database health probe
    let health = await runSpokeDatabaseHealthProbe({
      supabaseUrl: cleanUrl,
      supabaseAnonKey: cleanAnon,
      spokeCredential: cleanToken,
    });

    const spokeDb = createSpokeClient(cleanUrl, cleanAnon, cleanToken);

    // If v12 self-repair RPC is installed and additive repairs are available, auto-heal right during onboarding!
    if (health.health_rpc_installed && health.can_auto_repair) {
      try {
        await spokeDb.rpc('repair_spoke_database_health');
        health = await runSpokeDatabaseHealthProbe({
          supabaseUrl: cleanUrl,
          supabaseAnonKey: cleanAnon,
          spokeCredential: cleanToken,
        });
      } catch {}
    }

    const criticalCoreTables = [
      'public.profiles',
      'public.mods',
      'public.mod_versions',
      'public.sanctuary_schemas',
      'public.global_network_status',
      'public.audit_logs',
    ];
    const missingCritical = criticalCoreTables.filter((t) => health.missing_tables.includes(t));
    if (missingCritical.length > 0) {
      return new Response(
        JSON.stringify({
          success: false,
          schema_ready: false,
          error: `Spoke database is missing core tables (${missingCritical.join(', ')}). Run schema.sql in your Supabase SQL Editor first, then retry Direct Connect.`,
          health,
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        }
      );
    }

    // Seed global_network_status & auto-promote Founding Wayfinder on the Spoke
    try {
      await spokeDb.from('global_network_status').upsert(
        {
          id: 1,
          defcon_level: 5,
          status_message: 'Network Secure. All systems nominal.',
        },
        { onConflict: 'id' }
      );
    } catch {}

    await spokeDb.from('profiles').upsert(
      {
        id: v_user_id,
        username: hubUsername,
        role: 'wayfinder',
        is_banned: false,
      },
      { onConflict: 'id' }
    );

    await syncSpokeOnboardingStaffMembership(supabaseAdmin, targetGame.id, v_user_id, 'wayfinder');

    // Seal Spoke Gateway Token in Split-Custody Vault & activate Spoke in Pre-Launch Staff Testing
    const nextStage =
      targetGame.launch_stage === 'live' ? 'live' : 'staff_testing';
    const cleanRequestedName = String(payload?.game_name || targetGame.name || '').trim() || targetGame.name;

    const { data: updatedGame, error: updGmErr } = await supabaseAdmin
      .from('sanctuary_games')
      .update({
        name: cleanRequestedName,
        supabase_url: cleanUrl,
        supabase_anon_key: cleanAnon,
        is_active: true,
        is_keepers_only: false,
        launch_stage: nextStage,
        spoke_schema_version: health.schema_version || EXPECTED_SPOKE_SCHEMA_VERSION,
      })
      .eq('id', targetGame.id)
      .select('id, name, schema_id, supabase_url, supabase_anon_key, icon, is_active, is_keepers_only, launch_stage, spoke_schema_version')
      .single();
    if (updGmErr) throw updGmErr;

    const { envelope, keyVersion } = await sealSpokeEnvelope(cleanToken, {
      gameId: String(updatedGame.id),
      schemaId: String(updatedGame.schema_id || ''),
      supabaseUrl: cleanUrl,
    });
    const keyFp = maskCredentialFingerprint(cleanToken);
    const { error: credErr } = await supabaseAdmin.rpc('internal_upsert_spoke_credential', {
      p_game_id: updatedGame.id,
      p_envelope_ciphertext: envelope,
      p_key_version: keyVersion,
      p_credential_kind: 'spoke_gateway',
      p_key_fingerprint: keyFp,
    });
    if (credErr) throw credErr;

    if (matchedTicket?.id) {
      const nextTicketMeta = {
        ...(matchedTicket.metadata || {}),
        partner_application: {
          ...appMeta,
          onboarding_status: 'connected',
          approved_game_id: updatedGame.id,
          approved_schema_id: updatedGame.schema_id,
          approved_game_name: updatedGame.name,
          connected_at: new Date().toISOString(),
          connected_by: v_user_id,
          key_fingerprint: keyFp,
          supabase_url: cleanUrl,
          supabase_anon_key: cleanAnon,
        },
      };
      await supabaseAdmin
        .from('keeper_tickets')
        .update({
          status: 'RESOLVED',
          metadata: nextTicketMeta,
          updated_at: new Date().toISOString(),
        })
        .eq('id', matchedTicket.id);
    }

    await writeDualAuditLog({
      supabaseAdmin,
      gameDb: spokeDb,
      gameName: updatedGame.name || updatedGame.schema_id,
      actorId: v_user_id,
      action: 'Completed Partner Spoke Direct Connect & Vault Seal',
      hubTable: 'sanctuary_games',
      spokeTable: 'spoke_node_status',
      targetName: updatedGame.name || updatedGame.schema_id,
      reason: `Direct Connect sealed (${keyFp}) • Stage: ${nextStage}`,
    });

    invalidateSpokeGameConfigCache();
    return new Response(
      JSON.stringify({
        success: true,
        schema_ready: true,
        game: updatedGame,
        key_fingerprint: keyFp,
        wayfinder_provisioned: hubUsername,
        health,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  return null;
}
