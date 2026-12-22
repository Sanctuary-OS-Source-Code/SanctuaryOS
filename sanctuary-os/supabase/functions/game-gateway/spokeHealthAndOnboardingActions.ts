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
import {
  LATEST_SPOKE_SCHEMA_VERSION,
  pendingSpokeSchemaReleases,
  resolveSchemaEscalation,
  type SpokeSchemaRelease,
} from './spokeSchemaReleases.ts'
import { reconcileSpokeSchemaInfractions } from './spokeSchemaLifecycle.ts'
import {
  derivePairwiseSpokeDefaultUsername,
  derivePairwiseSpokeUserId,
  ensurePairwiseSpokeProfileMigrated,
  selectSpokeProfilesViaGateway,
} from './pairwiseSpokeIdentity.ts'

export const EXPECTED_SPOKE_SCHEMA_VERSION = 16;
export const MIN_SUPPORTED_SPOKE_SCHEMA_VERSION = 14;

export const FALLBACK_REQUIRED_SPOKE_TABLES = [
  'profiles',
  'masons',
  'mason_applications',
  'mason_signing_keys',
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
  zero_pii_scrubber?: Record<string, any> | null;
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
  /** Newest published Spoke schema release (may exceed the v16 readiness baseline). */
  latest_schema_version?: number;
  /** Releases newer than `schema_version` the Wayfinder has not applied yet (an available update, not breakage). */
  pending_schema_releases?: SpokeSchemaRelease[];
  /** Partners Agreement escalation currently owed for ignoring a release past its grace window. */
  schema_escalation?: { stage: string; target_version: number | null; days_overdue: number };
}

function annotateSchemaUpdateStatus(health: SpokeHealthSnapshot): SpokeHealthSnapshot {
  const current = Number(health.schema_version || 0);
  const esc = resolveSchemaEscalation(current);
  return {
    ...health,
    latest_schema_version: LATEST_SPOKE_SCHEMA_VERSION,
    pending_schema_releases: current > 0 ? pendingSpokeSchemaReleases(current) : [],
    schema_escalation: {
      stage: esc.stage,
      target_version: esc.release?.version ?? null,
      days_overdue: esc.daysOverdue,
    },
  };
}

export interface SpokeApplicationValidationReport {
  ok: boolean;
  is_ready: boolean;
  validator_rpc_installed: boolean;
  url_available: boolean;
  is_public_anon_key_only: boolean;
  external_public_reads_ok: boolean;
  external_write_protection_ok: boolean;
  external_internal_isolation_ok: boolean;
  latency_ms: number;
  schema_version: number;
  expected_schema_version: number;
  zero_pii_scrubber?: Record<string, any> | null;
  required_tables_total: number;
  present_public_tables: number;
  present_internal_tables: number;
  total_rls_policies: number;
  missing_tables: string[];
  missing_columns: string[];
  rls_disabled_tables: string[];
  tables_without_policies: string[];
  missing_table_grants: string[];
  exposed_internal_tables: string[];
  rls_boundary_issues: string[];
  missing_functions: string[];
  missing_storage_buckets: string[];
  failed_public_reads: string[];
  network_status_seeded: boolean;
  uplink_bundle: string;
  issues: string[];
  checked_at: string;
}

function isPrivilegedOrSecretSupabaseKey(rawKey: string): boolean {
  const clean = String(rawKey || '').trim();
  if (!clean) return false;
  if (/^sb_secret_/i.test(clean) || SPOKE_GATEWAY_TOKEN_REGEX.test(clean)) {
    return true;
  }
  if (clean.startsWith('eyJ')) {
    const parts = clean.split('.');
    if (parts.length === 3) {
      try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const decoded = JSON.parse(atob(padded));
        const role = String(decoded?.role || '').toLowerCase();
        if (role && role !== 'anon') {
          return true;
        }
      } catch {}
    }
  }
  return false;
}

export function buildPublicUserOnlyUplinkBundle(params: {
  name: string;
  schemaId: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}): string {
  const payload = {
    name: String(params.name || params.schemaId || 'Partner Spoke').trim(),
    schema_id: String(params.schemaId || 'SPOKE')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '') || 'SPOKE',
    supabase_url: String(params.supabaseUrl || '').trim().replace(/\/+$/, ''),
    supabase_anon_key: String(params.supabaseAnonKey || '').trim(),
  };
  return `SANCTUARY-UPLINK://${btoa(JSON.stringify(payload))}`;
}

export async function runApplyingSpokeValidationProbe(params: {
  supabaseAdmin: any;
  hubSupabaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  proposedName?: string;
  proposedSchemaId?: string;
  excludeGameId?: string;
  skipDuplicateUrlCheck?: boolean;
}): Promise<SpokeApplicationValidationReport> {
  const cleanUrl = String(params.supabaseUrl || '').trim().replace(/\/+$/, '');
  const cleanAnon = String(params.supabaseAnonKey || '').trim();

  if (!cleanUrl || !isValidSpokeSupabaseUrl(cleanUrl)) {
    throw new Error(
      'Invalid Spoke Supabase URL: must be a valid https://<project>.supabase.co or custom HTTPS Supabase domain.'
    );
  }
  if (!cleanAnon || cleanAnon.length < 20) {
    throw new Error('Missing Supabase Publishable / Anon Key.');
  }
  if (isPrivilegedOrSecretSupabaseKey(cleanAnon)) {
    throw new Error(
      'Refusing privileged key: Never submit a service_role secret key or spk_gw_... gateway credential during application. Paste ONLY your public Publishable / Anon Key so validation and Keeper testing run strictly as a regular user.'
    );
  }
  if (
    params.hubSupabaseUrl &&
    normalizeSpokeUrl(cleanUrl) === normalizeSpokeUrl(params.hubSupabaseUrl)
  ) {
    throw new Error(
      'Invalid Spoke Supabase URL: cannot point at the central Keepers Core Hub database. Provide your community Spoke Supabase project URL.'
    );
  }

  let urlAvailable = true;
  if (!params.skipDuplicateUrlCheck) {
    try {
      let query = params.supabaseAdmin
        .from('sanctuary_games')
        .select('id, supabase_url');
      if (params.excludeGameId && UUID_REGEX.test(params.excludeGameId)) {
        query = query.neq('id', params.excludeGameId);
      }
      const { data: existingGames } = await query;
      urlAvailable = !(existingGames || []).some(
        (g: any) =>
          g?.supabase_url && normalizeSpokeUrl(g.supabase_url) === normalizeSpokeUrl(cleanUrl)
      );
    } catch {}
  }

  const startMs = Date.now();
  // Connect strictly as an unprivileged external user (zero gateway token, zero service role)
  const userSpokeClient = createClient(cleanUrl, cleanAnon, SERVER_AUTH_OPTS);

  // 1. In-DB Zero-PII Structural & RLS Catalog Validator RPC (v15+)
  let validatorRpcInstalled = false;
  let rpcPayload: any = null;
  try {
    const { data: rpcRes, error: rpcErr } = await userSpokeClient.rpc(
      'validate_spoke_application_readiness'
    );
    if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
      validatorRpcInstalled = true;
      rpcPayload = rpcRes;
    }
  } catch {}

  // 2. Live External User-Role Public Read Checks
  const PUBLIC_USER_READ_TABLES = [
    'global_network_status',
    'sanctuary_schemas',
    'mods',
    'masons',
    'sanctuary_themes',
    'sanctuary_lexicons',
  ] as const;
  const failedPublicReads: string[] = [];
  await Promise.all(
    PUBLIC_USER_READ_TABLES.map(async (tbl) => {
      const { error } = await userSpokeClient
        .from(tbl)
        .select('*', { count: 'exact', head: true })
        .limit(1);
      if (error) {
        failedPublicReads.push(tbl);
      }
    })
  );
  const externalPublicReadsOk = failedPublicReads.length === 0;

  // 3. Live External User-Role Non-Destructive Write/Delete Protection Probe
  const [auditDeleteProbe, migDeleteProbe] = await Promise.all([
    userSpokeClient
      .from('audit_logs')
      .delete()
      .eq('id', '00000000-0000-0000-0000-000000000000'),
    userSpokeClient
      .from('schema_migrations')
      .delete()
      .eq('version', -999999),
  ]);
  const externalWriteProtectionOk =
    Boolean(auditDeleteProbe.error) && Boolean(migDeleteProbe.error);

  // 4. Live External User-Role Internal / Service-Only & Private Table Isolation Probe
  const [shardProbe, nonceProbe, keyringProbe, notesProbe] = await Promise.all([
    userSpokeClient.from('counter_shards').select('*', { head: true }).limit(1),
    userSpokeClient.from('donation_event_nonces').select('*', { head: true }).limit(1),
    userSpokeClient.from('user_encrypted_keyrings').select('user_id').limit(1),
    userSpokeClient.from('sanctuary_ticket_internal_notes').select('id').limit(1),
  ]);
  const serviceTablesBlocked = Boolean(shardProbe.error) && Boolean(nonceProbe.error);
  const privateRowsIsolated =
    (Boolean(keyringProbe.error) || (keyringProbe.data || []).length === 0) &&
    (Boolean(notesProbe.error) || (notesProbe.data || []).length === 0);
  const externalInternalIsolationOk = serviceTablesBlocked && privateRowsIsolated;

  let detectedVersion = Number(rpcPayload?.schema_version || 0);
  let missingTables: string[] = Array.isArray(rpcPayload?.missing_tables)
    ? rpcPayload.missing_tables
    : [];
  const missingColumns: string[] = Array.isArray(rpcPayload?.missing_columns)
    ? rpcPayload.missing_columns
    : [];
  const rlsDisabledTables: string[] = Array.isArray(rpcPayload?.rls_disabled_tables)
    ? rpcPayload.rls_disabled_tables
    : [];
  const tablesWithoutPolicies: string[] = Array.isArray(rpcPayload?.tables_without_policies)
    ? rpcPayload.tables_without_policies
    : [];
  let missingTableGrants: string[] = Array.isArray(rpcPayload?.missing_table_grants)
    ? rpcPayload.missing_table_grants
    : [];
  const exposedInternalTables: string[] = Array.isArray(rpcPayload?.exposed_internal_tables)
    ? rpcPayload.exposed_internal_tables
    : [];
  const rlsBoundaryIssues: string[] = Array.isArray(rpcPayload?.rls_boundary_issues)
    ? rpcPayload.rls_boundary_issues
    : [];
  const missingFunctions: string[] = Array.isArray(rpcPayload?.missing_functions)
    ? rpcPayload.missing_functions
    : [];
  const missingStorageBuckets: string[] = Array.isArray(rpcPayload?.missing_storage_buckets)
    ? rpcPayload.missing_storage_buckets
    : [];
  let presentPublicTables = Number(rpcPayload?.present_public_tables || 0);
  const presentInternalTables = Number(rpcPayload?.present_internal_tables || 0);
  const totalRlsPolicies = Number(rpcPayload?.total_rls_policies || 0);
  let requiredTablesTotal = Number(rpcPayload?.required_tables_total || 64);
  let networkStatusSeeded = Boolean(rpcPayload?.network_status_seeded);

  // Fallback table scan if the Spoke has not installed the v15 validator RPC yet
  if (!validatorRpcInstalled) {
    try {
      const { data: verNum } = await userSpokeClient.rpc('get_spoke_schema_version');
      if (typeof verNum === 'number' && Number.isFinite(verNum)) {
        detectedVersion = verNum;
      }
    } catch {}
    missingTables = [];
    missingTableGrants = [];
    presentPublicTables = 0;
    requiredTablesTotal = 64;
    await Promise.all(
      FALLBACK_REQUIRED_SPOKE_TABLES.map(async (tbl) => {
        const { error } = await userSpokeClient
          .from(tbl)
          .select('*', { count: 'exact', head: true })
          .limit(1);
        if (!error) {
          presentPublicTables += 1;
          return;
        }
        const code = String(error.code || '');
        const msg = String(error.message || '').toLowerCase();
        if (
          code === '42P01' ||
          msg.includes('does not exist') ||
          msg.includes('schema cache') ||
          code === 'PGRST205'
        ) {
          missingTables.push(`public.${tbl}`);
        } else if (code === '42501' || msg.includes('permission denied')) {
          presentPublicTables += 1;
          missingTableGrants.push(tbl);
        } else {
          presentPublicTables += 1;
        }
      })
    );
    missingTables.sort();
    missingTableGrants.sort();
    if (!missingTables.includes('public.global_network_status')) {
      try {
        const { data: netRow } = await userSpokeClient
          .from('global_network_status')
          .select('id')
          .eq('id', 1)
          .maybeSingle();
        networkStatusSeeded = Boolean(netRow?.id === 1);
      } catch {}
    }
  }

  const issues: string[] = [];
  if (!urlAvailable) {
    issues.push('This Supabase Project URL is already registered to another Spoke workspace on Sanctuary OS.');
  }
  if (!validatorRpcInstalled) {
    issues.push(
      'Latest Spoke Readiness Validator RPC (schema.sql v15) is not installed yet — copy and run Full schema.sql Bootstrap in your Supabase SQL Editor so Sanctuary OS can verify all 64 tables and Row-Level Security policies.'
    );
  }
  if (missingTables.length > 0) {
    issues.push(`Missing required tables (${missingTables.length}): ${missingTables.slice(0, 8).join(', ')}`);
  }
  if (missingColumns.length > 0) {
    issues.push(`Missing required columns (${missingColumns.length}): ${missingColumns.join(', ')}`);
  }
  if (missingColumns.some((c) => /scout_suggestions\.dedup_blind_tag/i.test(String(c)))) {
    issues.push(
      'Unmigrated Spoke — Scout Deduplication Disabled: scout_suggestions.dedup_blind_tag is missing, so Keepers Core is refusing all non-staff Scout Queue submissions until this Spoke applies the latest schema migration (run Database Self-Repair).'
    );
  }
  if (rlsDisabledTables.length > 0) {
    issues.push(`Row-Level Security (RLS) is disabled on: ${rlsDisabledTables.join(', ')}`);
  }
  if (tablesWithoutPolicies.length > 0) {
    issues.push(`Tables missing RLS policies: ${tablesWithoutPolicies.join(', ')}`);
  }
  if (missingTableGrants.length > 0) {
    issues.push(`Tables missing Data API role grants: ${missingTableGrants.join(', ')}`);
  }
  if (exposedInternalTables.length > 0) {
    issues.push(`Internal or service-only tables exposed to public roles: ${exposedInternalTables.join(', ')}`);
  }
  if (rlsBoundaryIssues.length > 0) {
    issues.push(`Security boundary drift: ${rlsBoundaryIssues.join(', ')}`);
  }
  if (missingFunctions.length > 0) {
    issues.push(`Missing required RPC functions: ${missingFunctions.join(', ')}`);
  }
  if (missingStorageBuckets.length > 0) {
    issues.push(`Missing storage buckets: ${missingStorageBuckets.join(', ')}`);
  }
  if (!externalPublicReadsOk) {
    issues.push(`External user read check failed on: ${failedPublicReads.join(', ')}`);
  }
  if (!externalWriteProtectionOk) {
    issues.push('External unprivileged write/delete protection failed (audit_logs or schema_migrations allowed anon DELETE).');
  }
  if (!externalInternalIsolationOk) {
    issues.push('External isolation check failed (service-only or private tables exposed to unauthenticated anon queries).');
  }
  if (validatorRpcInstalled && detectedVersion < MIN_SUPPORTED_SPOKE_SCHEMA_VERSION) {
    issues.push(`Spoke schema version v${detectedVersion} is below required baseline v${EXPECTED_SPOKE_SCHEMA_VERSION}.`);
  }

  // Red-Team MED-03: surface auth.sessions PII scrubbing state instead of trusting a silently-swallowed trigger.
  // Aggregate counts only. Blocking only when raw IP/UA rows persist AND neither the realtime trigger nor a fresh
  // (< 30 min) watchdog sweep is protecting them; otherwise reported as an advisory mode.
  let zeroPiiScrubber: Record<string, any> | null = null;
  try {
    const { data: scrubData, error: scrubErr } = await userSpokeClient.rpc('get_spoke_zero_pii_scrubber_status');
    if (!scrubErr && scrubData && typeof scrubData === 'object') {
      zeroPiiScrubber = scrubData as Record<string, any>;
      const sweepAgeSec = Math.floor(Date.now() / 1000) - Number(scrubData.last_watchdog_sweep_epoch || 0);
      const piiRows = Number(scrubData.sessions_with_pii ?? 0);
      if (!scrubData.session_trigger_attached && piiRows > 0 && sweepAgeSec > 30 * 60) {
        issues.push(
          `Zero-PII scrubber inactive: ${piiRows} auth.sessions row(s) still hold IP/User-Agent data, the realtime scrub trigger is not attached, and the 15-minute watchdog has not swept recently. Enable pg_cron or run Database Self-Repair.`
        );
      }
    }
  } catch {}

  const isReady =
    urlAvailable &&
    validatorRpcInstalled &&
    Boolean(rpcPayload?.is_ready) &&
    externalPublicReadsOk &&
    externalWriteProtectionOk &&
    externalInternalIsolationOk &&
    issues.length === 0;

  const uplinkBundle = buildPublicUserOnlyUplinkBundle({
    name: String(params.proposedName || 'Partner Spoke').trim(),
    schemaId: String(params.proposedSchemaId || 'SPOKE').trim(),
    supabaseUrl: cleanUrl,
    supabaseAnonKey: cleanAnon,
  });

  return {
    ok: true,
    is_ready: isReady,
    validator_rpc_installed: validatorRpcInstalled,
    url_available: urlAvailable,
    is_public_anon_key_only: true,
    external_public_reads_ok: externalPublicReadsOk,
    external_write_protection_ok: externalWriteProtectionOk,
    external_internal_isolation_ok: externalInternalIsolationOk,
    latency_ms: Date.now() - startMs,
    schema_version: detectedVersion,
    expected_schema_version: EXPECTED_SPOKE_SCHEMA_VERSION,
    zero_pii_scrubber: zeroPiiScrubber,
    required_tables_total: requiredTablesTotal,
    present_public_tables: presentPublicTables,
    present_internal_tables: presentInternalTables,
    total_rls_policies: totalRlsPolicies,
    missing_tables: missingTables,
    missing_columns: missingColumns,
    rls_disabled_tables: rlsDisabledTables,
    tables_without_policies: tablesWithoutPolicies,
    missing_table_grants: missingTableGrants,
    exposed_internal_tables: exposedInternalTables,
    rls_boundary_issues: rlsBoundaryIssues,
    missing_functions: missingFunctions,
    missing_storage_buckets: missingStorageBuckets,
    failed_public_reads: failedPublicReads,
    network_status_seeded: networkStatusSeeded,
    uplink_bundle: uplinkBundle,
    issues,
    checked_at: new Date().toISOString(),
  };
}

export async function handlePublicPartnerApplicationValidationActions(ctx: {
  action: string;
  payload: any;
  user: any;
  hubSupabaseUrl: string;
  supabaseAdmin: any;
  corsHeaders: Record<string, string>;
}): Promise<Response | null> {
  const { action, payload, user, hubSupabaseUrl, supabaseAdmin, corsHeaders } = ctx;

  const isCallerVerifiedKeeper = async (): Promise<boolean> => {
    if (!user?.id || !UUID_REGEX.test(String(user.id))) return false;
    try {
      const { data: prof } = await supabaseAdmin
        .from('profiles')
        .select('role, is_banned')
        .eq('id', String(user.id))
        .maybeSingle();
      if (prof?.is_banned) return false;
      return ['keeper', 'core_dev', 'admin'].includes(
        String(prof?.role || '').toLowerCase()
      );
    } catch {
      return false;
    }
  };

  if (action === 'validate_applying_spoke_database') {
    const isKeeperSandbox =
      payload?.sandbox_test_mode === true && (await isCallerVerifiedKeeper());
    let targetUrl = String(payload?.supabase_url || '').trim();
    let targetAnon = String(payload?.supabase_anon_key || '').trim();
    if (isKeeperSandbox && (!targetUrl || !targetAnon || targetUrl === 'sandbox')) {
      const { data: sampleGames } = await supabaseAdmin
        .from('sanctuary_games')
        .select('supabase_url, supabase_anon_key')
        .order('created_at', { ascending: true });
      const workingSpoke = (sampleGames || []).find(
        (g: any) =>
          g?.supabase_url &&
          isValidSpokeSupabaseUrl(String(g.supabase_url)) &&
          g?.supabase_anon_key &&
          normalizeSpokeUrl(String(g.supabase_url)) !== normalizeSpokeUrl(hubSupabaseUrl)
      );
      if (workingSpoke) {
        targetUrl = String(workingSpoke.supabase_url);
        targetAnon = String(workingSpoke.supabase_anon_key);
      }
    }
    const report = await runApplyingSpokeValidationProbe({
      supabaseAdmin,
      hubSupabaseUrl,
      supabaseUrl: targetUrl,
      supabaseAnonKey: targetAnon,
      proposedName: String(payload?.game_title || payload?.game_name || ''),
      proposedSchemaId: String(payload?.schema_id || ''),
      excludeGameId: payload?.exclude_game_id ? String(payload.exclude_game_id) : undefined,
      skipDuplicateUrlCheck: isKeeperSandbox,
    });
    return new Response(
      JSON.stringify({
        success: true,
        validation: report,
        ...(isKeeperSandbox
          ? {
              sandbox_test_mode: true,
              resolved_supabase_url: targetUrl,
              resolved_supabase_anon_key: targetAnon,
            }
          : {}),
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  if (action === 'submit_validated_partner_application') {
    const isKeeperSandbox =
      payload?.sandbox_test_mode === true && (await isCallerVerifiedKeeper());
    const gameTitle = String(payload?.game_title || '').trim().slice(0, 140);
    const primaryExtensions = String(payload?.primary_extensions || '').trim().slice(0, 240);
    const leadContact = String(payload?.lead_contact || '').trim().slice(0, 240);
    const communityUrl = String(payload?.community_url || '').trim().slice(0, 300);
    const teamSize = String(payload?.team_size || '2-3 Moderators / Architects').trim().slice(0, 120);
    const visionSummary = String(payload?.vision_summary || '').trim().slice(0, 6000);
    const covenantsAccepted = payload?.partners_covenant_accepted === true;
    const cleanUrl = String(payload?.supabase_url || '').trim().replace(/\/+$/, '');
    const cleanAnon = String(payload?.supabase_anon_key || '').trim();

    if (!covenantsAccepted) {
      throw new Error('Missing covenant acceptance: You must review and accept the Partners Agreement & Compliance Protocol.');
    }
    if (!gameTitle || !primaryExtensions || !leadContact || visionSummary.length < 50) {
      throw new Error('Missing required fields: Complete all Game Workspace & Governance fields (vision minimum 50 characters).');
    }
    if (!cleanUrl || !cleanAnon) {
      throw new Error('Missing database coordinates: Spoke Supabase Project URL and Publishable / Anon Key are required for live database & RLS validation.');
    }

    const proposedSchemaId =
      String(payload?.proposed_schema_id || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]+/g, '')
        .slice(0, 24) ||
      gameTitle
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24) ||
      'SPOKE';

    // Prevent duplicate pending applications for the exact same Spoke URL (bypassed in Keeper sandbox simulation)
    if (!isKeeperSandbox) {
      const { data: openApps } = await supabaseAdmin
        .from('keeper_tickets')
        .select('id, status, metadata')
        .eq('ticket_type', 'Partner Spoke Application')
        .in('status', ['NEW', 'PENDING', 'APPROVED']);
      const duplicateOpen = (openApps || []).find((row: any) => {
        const existingUrl = row?.metadata?.partner_application?.supabase_url;
        const isSandboxRow = Boolean(row?.metadata?.partner_application?.is_sandbox_test);
        return (
          !isSandboxRow &&
          existingUrl &&
          normalizeSpokeUrl(existingUrl) === normalizeSpokeUrl(cleanUrl)
        );
      });
      if (duplicateOpen) {
        throw new Error(
          'Refusing duplicate application: An active Partner Spoke Application already exists for this Supabase Project URL. Track or update your existing onboarding dossier instead.'
        );
      }
    }

    // Authoritative server-side database, table & RLS validation probe (strictly as unprivileged user)
    const validation = await runApplyingSpokeValidationProbe({
      supabaseAdmin,
      hubSupabaseUrl,
      supabaseUrl: cleanUrl,
      supabaseAnonKey: cleanAnon,
      proposedName: gameTitle,
      proposedSchemaId,
      skipDuplicateUrlCheck: isKeeperSandbox,
    });

    if (!validation.is_ready) {
      return new Response(
        JSON.stringify({
          success: false,
          validation_failed: true,
          error:
            validation.issues[0] ||
            'Applying Spoke database failed table & RLS validation. Run schema.sql in your Supabase SQL Editor and re-validate.',
          validation,
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        }
      );
    }

    const authorId = user?.id && UUID_REGEX.test(String(user.id)) ? String(user.id) : null;
    const nowIso = new Date().toISOString();
    const ticketId = crypto.randomUUID();

    // Mint a Zero-PII Anonymous Claim Code if submitted while signed out
    let rawClaimCode: string | null = null;
    let claimCodeHash: string | null = null;
    if (!authorId) {
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const rnd = new Uint8Array(16);
      crypto.getRandomValues(rnd);
      const groups: string[] = [];
      for (let g = 0; g < 4; g++) {
        let seg = '';
        for (let j = 0; j < 4; j++) {
          seg += alphabet[rnd[g * 4 + j] % alphabet.length];
        }
        groups.push(seg);
      }
      rawClaimCode = `SNCTK-${groups.join('-')}`;
      const normClaim = rawClaimCode.replace(/[^A-Z0-9]/g, '');
      const claimDigest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`sanctuary-ticket-claim-v1:${normClaim}`)
      );
      claimCodeHash = Array.from(new Uint8Array(claimDigest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }

    const formattedDossier = [
      `Target Game & Engine: ${gameTitle}`,
      `Proposed Schema ID: ${proposedSchemaId}`,
      `Primary Mod File Formats: ${primaryExtensions}`,
      `Lead Wayfinder & Direct Contact: ${leadContact}`,
      `Community / Repository URL: ${communityUrl || 'N/A'}`,
      `Moderation Team Size: ${teamSize}`,
      `Validated Spoke Supabase URL: ${cleanUrl}`,
      `OS Database & RLS Audit: PASSED (v${validation.schema_version} • ${validation.present_public_tables}/${validation.required_tables_total - 3} public + ${validation.present_internal_tables}/3 internal tables • ${validation.total_rls_policies} RLS policies • User-Only Read/Write/Isolation Verified)`,
      ``,
      `Workspace Scope & Governance Plan:`,
      visionSummary,
    ].join('\n');

    const { data: insertedTicket, error: insErr } = await supabaseAdmin
      .from('keeper_tickets')
      .insert({
        id: ticketId,
        author_id: authorId,
        ticket_type: 'Partner Spoke Application',
        title: `[Partner Spoke] ${gameTitle}`,
        description: formattedDossier,
        status: 'NEW',
        metadata: {
          ...(claimCodeHash
            ? {
                support_domain: 'platform',
                contact_meta: {
                  channel: 'Partner Spoke Application',
                  claim_code_hash: claimCodeHash,
                  zero_pii_claim_enabled: true,
                  human_review_guaranteed: true,
                },
              }
            : {}),
          partner_application: {
            ...(isKeeperSandbox ? { is_sandbox_test: true } : {}),
            game_title: gameTitle,
            proposed_schema_id: proposedSchemaId,
            primary_extensions: primaryExtensions,
            lead_contact: leadContact,
            community_url: communityUrl,
            team_size: teamSize,
            infra_readiness: `OS Verified (Schema v${validation.schema_version} • ${validation.total_rls_policies} RLS Policies)`,
            supabase_url: cleanUrl,
            supabase_anon_key: cleanAnon,
            uplink_bundle: validation.uplink_bundle,
            validation_report: validation,
            db_validated_at: nowIso,
            onboarding_status: 'pending_review',
            vision_summary: visionSummary,
            readiness_gates_verified: true,
            partners_covenant_accepted: true,
            covenants_accepted_at: nowIso,
            onboarding_checklist: {
              db_and_rls_validated: true,
              db_and_rls_validated_at: nowIso,
              covenants_accepted: true,
              covenants_accepted_at: nowIso,
              dossier_submitted: true,
              dossier_submitted_at: nowIso,
              keeper_external_user_tested: false,
              keeper_approved_slot: false,
              founder_direct_connected: false,
              master_schema_configured: false,
              categories_and_branding_configured: false,
              moderation_team_ready: false,
              ready_for_live_review: false,
              launched_live: false,
            },
          },
        },
      })
      .select('*')
      .single();

    if (insErr) throw insErr;

    return new Response(
      JSON.stringify({
        success: true,
        ticket_id: ticketId,
        ticket: insertedTicket,
        validation,
        claim_code: rawClaimCode,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  return null;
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
      const spokeUid = await derivePairwiseSpokeUserId(String(gameRow.id), String(userId)).catch(
        () => null
      );
      if (spokeUid) {
        const { data: profs } = await selectSpokeProfilesViaGateway(client, {
          ids: [spokeUid],
          select: 'id, role, is_banned',
          limit: 1,
        });
        if (
          (profs || []).some(
            (prof: any) =>
              !prof?.is_banned && ['wayfinder', 'admin'].includes(String(prof?.role || '').toLowerCase())
          )
        ) {
          return true;
        }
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
      // Auto-resolve satisfied `schema_update_overdue` infractions the moment the Wayfinder's update is detected.
      try {
        await reconcileSpokeSchemaInfractions({
          supabaseAdmin,
          spokeId: String(resolvedGame.id),
          spokeName: String(resolvedGame.name || ''),
          currentVersion: health.schema_version,
        });
      } catch {}
    }

    return new Response(JSON.stringify({ success: true, health: annotateSchemaUpdateStatus(health) }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  }

  // 1b. One-Click Signed Spoke Schema Release Apply (Wayfinder-initiated only)
  // The gateway only RELAYS the Wayfinder's request; the Spoke's own `apply_signed_spoke_schema_release()` verifies the
  // Keepers offline Ed25519 signature in-database before executing, so neither the gateway nor a hijacked client can
  // run unsigned SQL. Keepers (keeper_hub context) can never trigger this on a Partner Spoke.
  if (action === 'apply_spoke_schema_release') {
    if (hubIsBanned) throw new Error('Forbidden: Account is suspended');
    const targetId = String(payload?.game_id || game_id || '').trim();
    if (!targetId) throw new Error('Missing target Spoke game_id');
    if (payload?.caller_context === 'keeper_hub') {
      throw new Error('Forbidden: Partner Spokes are sovereign — only the Spoke Wayfinder can apply schema releases.');
    }

    const lookup = await resolveGameWithServiceKey(supabaseAdmin, targetId);
    const resolvedGame = lookup.game;
    const resolvedServiceKey = lookup.serviceKey;
    if (!resolvedGame) throw new Error('Target Spoke not found');

    const allowed = await isCallerAuthorizedWayfinderForGame({
      supabaseAdmin,
      gameRow: resolvedGame,
      gameServiceKey: resolvedServiceKey,
      userId: v_user_id,
    });
    if (!allowed) {
      throw new Error('Forbidden: Only this Spoke\'s Wayfinder can apply schema releases.');
    }
    if (!resolvedServiceKey || !resolvedGame.supabase_url || !resolvedGame.supabase_anon_key) {
      throw new Error('Spoke Gateway Token must be connected before applying schema releases');
    }

    const rawReleases: any[] = Array.isArray(payload?.releases) ? payload.releases : [];
    const releases = rawReleases
      .map((r) => ({
        version: Math.trunc(Number(r?.version || 0)),
        sql: String(r?.sql || ''),
        signature_b64: String(r?.signature_b64 || '').trim(),
      }))
      .filter((r) => r.version > 0 && r.sql.length > 0 && r.signature_b64.length > 0)
      .sort((a, b) => a.version - b.version);
    if (releases.length === 0 || releases.length > 10) {
      throw new Error('Invalid schema release bundle');
    }
    if (releases.some((r) => r.sql.length > 1_500_000)) {
      throw new Error('Schema release payload too large');
    }

    // Defense-in-depth pre-relay Ed25519 verification against the pinned Keepers offline release public key.
    // The Spoke database STILL independently re-verifies inside Postgres via pgsodium; this blocks tampered or
    // unsigned payloads at the gateway edge before ever touching the Spoke.
    const PINNED_RELEASE_PUBKEY_HEX = 'a4369aa6a3191fc7c7b27726b981f9bf1faf05087c2b03e82bd3e1f0afb6babc';
    const rawPubBytes = new Uint8Array(
      PINNED_RELEASE_PUBKEY_HEX.match(/.{2}/g)!.map((h) => parseInt(h, 16))
    );
    const releaseVerifyKey = await crypto.subtle.importKey('raw', rawPubBytes, { name: 'Ed25519' }, false, ['verify']);
    for (const rel of releases) {
      let sigBytes: Uint8Array<ArrayBuffer>;
      try {
        const bin = atob(rel.signature_b64);
        sigBytes = new Uint8Array(new ArrayBuffer(bin.length));
        for (let i = 0; i < bin.length; i++) sigBytes[i] = bin.charCodeAt(i);
      } catch {
        throw new Error(`INVALID_RELEASE_SIGNATURE: malformed signature for release v${rel.version}`);
      }
      if (sigBytes.length !== 64) {
        throw new Error(`INVALID_RELEASE_SIGNATURE: invalid signature length for release v${rel.version}`);
      }
      const digestBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rel.sql));
      const shaHex = Array.from(new Uint8Array(digestBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const msgBytes = new TextEncoder().encode(`sanctuary-spoke-release:v1|${rel.version}|${shaHex}`);
      const sigOk = await crypto.subtle.verify({ name: 'Ed25519' }, releaseVerifyKey, sigBytes, msgBytes);
      if (!sigOk) {
        throw new Error(`INVALID_RELEASE_SIGNATURE: release v${rel.version} failed pre-relay signature verification`);
      }
    }

    const spokeDb = createSpokeClient(resolvedGame.supabase_url, resolvedGame.supabase_anon_key, resolvedServiceKey);
    const applied: number[] = [];
    let failure: { version: number; code: string; message: string } | null = null;
    for (const rel of releases) {
      const { error: applyErr } = await spokeDb.rpc('apply_signed_spoke_schema_release', {
        p_version: rel.version,
        p_sql: rel.sql,
        p_signature_b64: rel.signature_b64,
      });
      if (applyErr) {
        const msg = String(applyErr.message || '');
        const code =
          String(applyErr.code || '') === 'PGRST202' || /could not find the function/i.test(msg)
            ? 'ONE_CLICK_NOT_INSTALLED'
            : (msg.match(/^(SIGNED_RELEASES_UNAVAILABLE|INVALID_RELEASE_SIGNATURE|OUT_OF_ORDER_RELEASE)/)?.[1] ??
              'RELEASE_FAILED');
        failure = { version: rel.version, code, message: msg.slice(0, 400) };
        break;
      }
      applied.push(rel.version);
    }

    let health: SpokeHealthSnapshot | null = null;
    try {
      health = await runSpokeDatabaseHealthProbe({
        supabaseUrl: resolvedGame.supabase_url,
        supabaseAnonKey: resolvedGame.supabase_anon_key,
        spokeCredential: resolvedServiceKey,
      });
      if (health.schema_version > 0) {
        await supabaseAdmin
          .from('sanctuary_games')
          .update({ spoke_schema_version: health.schema_version })
          .eq('id', resolvedGame.id);
        invalidateSpokeGameConfigCache();
        await reconcileSpokeSchemaInfractions({
          supabaseAdmin,
          spokeId: String(resolvedGame.id),
          spokeName: String(resolvedGame.name || ''),
          currentVersion: health.schema_version,
        }).catch(() => null);
      }
    } catch {}

    if (applied.length > 0) {
      const actorId = await derivePairwiseSpokeUserId(String(resolvedGame.id), v_user_id).catch(() => null);
      await writeDualAuditLog({
        supabaseAdmin,
        gameDb: spokeDb,
        gameName: resolvedGame.name || resolvedGame.schema_id || 'Partner Spoke',
        hubActorId: v_user_id,
        spokeActorId: actorId,
        action: 'Applied Signed Spoke Schema Release (One-Click)',
        hubTable: 'sanctuary_games',
        spokeTable: 'schema_migrations',
        hubTargetName: `${resolvedGame.name || 'Partner Spoke'} • v${applied.join(', v')}`,
        spokeTargetName: `v${applied.join(', v')}`,
        reason: 'Wayfinder-initiated one-click update; signature verified in the Spoke database.',
      }).catch(() => null);
    }

    return new Response(
      JSON.stringify({
        success: failure === null,
        applied_versions: applied,
        failure,
        health: health ? annotateSchemaUpdateStatus(health) : null,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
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

    const isKeepersOnlySandbox =
      resolvedGame.is_keepers_only === true ||
      String(resolvedGame.launch_stage || '').toLowerCase() === 'keepers_only';

    if (payload?.caller_context === 'keeper_hub' && !isKeepersOnlySandbox) {
      throw new Error(
        'Forbidden: Partner Spokes are sovereign — Keepers cannot patch or modify a Spoke database. Issue a Compliance Warning or Spoke Infraction instead.'
      );
    }

    if (!(hubRole === 'keeper' && isKeepersOnlySandbox)) {
      const allowed = await isCallerAuthorizedWayfinderForGame({
        supabaseAdmin,
        gameRow: resolvedGame,
        gameServiceKey: resolvedServiceKey,
        userId: v_user_id,
      });
      if (!allowed) {
        throw new Error(
          'Forbidden: Partner Spokes are sovereign — only the Spoke Wayfinder can patch or repair their Spoke database. Keepers enforce compliance via Warning or Spoke Infraction.'
        );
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
      try {
        await reconcileSpokeSchemaInfractions({
          supabaseAdmin,
          spokeId: String(resolvedGame.id),
          spokeName: String(resolvedGame.name || ''),
          currentVersion: updatedHealth.schema_version,
        });
      } catch {}
    }

    const repairSpokeActorId = await derivePairwiseSpokeUserId(String(resolvedGame.id), v_user_id).catch(
      () => null
    );
    await writeDualAuditLog({
      supabaseAdmin,
      gameDb: spokeDb,
      gameName: resolvedGame.name || resolvedGame.schema_id || 'Partner Spoke',
      hubActorId: v_user_id,
      spokeActorId: repairSpokeActorId,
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
        health: annotateSchemaUpdateStatus(updatedHealth),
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
      throw new Error('Invalid ticket: Partner Spoke Application ticket not found');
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
      const isSandboxSim = Boolean(appMeta.is_sandbox_test);
      const patch: Record<string, any> = isSandboxSim
        ? {}
        : {
            name: rawName,
            schema_id: cleanSchemaId,
            is_keepers_only: false,
            ...(prefilledUrl ? { supabase_url: prefilledUrl } : {}),
            ...(prefilledAnon ? { supabase_anon_key: prefilledAnon } : {}),
          };
      const { data, error } =
        Object.keys(patch).length > 0
          ? await supabaseAdmin
              .from('sanctuary_games')
              .update(patch)
              .eq('id', existingGameId)
              .select(gameSelectCols)
              .single()
          : await supabaseAdmin
              .from('sanctuary_games')
              .select(gameSelectCols)
              .eq('id', existingGameId)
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
        uplink_bundle:
          prefilledUrl && prefilledAnon
            ? buildPublicUserOnlyUplinkBundle({
                name: approvedGame.name,
                schemaId: approvedGame.schema_id,
                supabaseUrl: prefilledUrl,
                supabaseAnonKey: prefilledAnon,
              })
            : appMeta.uplink_bundle || '',
        onboarding_checklist: {
          ...(appMeta.onboarding_checklist || {}),
          keeper_approved_slot: true,
          keeper_approved_slot_at: new Date().toISOString(),
          ...(alreadyConnected ? { founder_direct_connected: true } : {}),
        },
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

    const founderSpokeUserId = await derivePairwiseSpokeUserId(String(targetGame.id), v_user_id);
    await ensurePairwiseSpokeProfileMigrated({
      gameDb: spokeDb,
      hubUserId: v_user_id,
      spokeUserId: founderSpokeUserId,
    });

    const { data: existingFounderSpoke } = await spokeDb
      .from('profiles')
      .select('id, username')
      .eq('id', founderSpokeUserId)
      .maybeSingle();
    const defaultFounderHandle = derivePairwiseSpokeDefaultUsername(founderSpokeUserId);
    const existingFounderHandle = String(existingFounderSpoke?.username || '').trim();
    const safeFounderSpokeUsername =
      existingFounderHandle &&
      existingFounderHandle.toLowerCase() !== String(hubUsername || '').trim().toLowerCase()
        ? existingFounderHandle
        : defaultFounderHandle;

    await spokeDb.from('profiles').upsert(
      {
        id: founderSpokeUserId,
        username: safeFounderSpokeUsername,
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
      const nowConnIso = new Date().toISOString();
      const nextTicketMeta = {
        ...(matchedTicket.metadata || {}),
        partner_application: {
          ...appMeta,
          onboarding_status: 'connected',
          approved_game_id: updatedGame.id,
          approved_schema_id: updatedGame.schema_id,
          approved_game_name: updatedGame.name,
          connected_at: nowConnIso,
          connected_by: v_user_id,
          key_fingerprint: keyFp,
          supabase_url: cleanUrl,
          supabase_anon_key: cleanAnon,
          uplink_bundle: buildPublicUserOnlyUplinkBundle({
            name: updatedGame.name,
            schemaId: updatedGame.schema_id,
            supabaseUrl: cleanUrl,
            supabaseAnonKey: cleanAnon,
          }),
          onboarding_checklist: {
            ...(appMeta.onboarding_checklist || {}),
            keeper_approved_slot: true,
            founder_direct_connected: true,
            founder_direct_connected_at: nowConnIso,
          },
        },
      };
      await supabaseAdmin
        .from('keeper_tickets')
        .update({
          status: 'RESOLVED',
          metadata: nextTicketMeta,
          updated_at: nowConnIso,
        })
        .eq('id', matchedTicket.id);
    }

    await writeDualAuditLog({
      supabaseAdmin,
      gameDb: spokeDb,
      gameName: updatedGame.name || updatedGame.schema_id,
      hubActorId: v_user_id,
      spokeActorId: founderSpokeUserId,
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

  // 5. Keeper Action: Re-Validate & Record Pre-Onboarding External User-Mode Verification
  if (action === 'keeper_record_partner_external_test') {
    if (hubRole !== 'keeper' || hubIsBanned) {
      throw new Error('Forbidden: Only Keepers can record Partner Spoke external user verification');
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
      throw new Error('Invalid ticket: Partner Spoke Application ticket not found');
    }

    const appMeta = ticket.metadata?.partner_application || {};
    const targetUrl = String(payload?.supabase_url || appMeta.supabase_url || '').trim();
    const targetAnon = String(payload?.supabase_anon_key || appMeta.supabase_anon_key || '').trim();
    const markVerified = payload?.verified !== false;
    const keeperTestNote = String(payload?.note || '').trim().slice(0, 500);

    let freshValidation: SpokeApplicationValidationReport | null = null;
    if (targetUrl && targetAnon) {
      freshValidation = await runApplyingSpokeValidationProbe({
        supabaseAdmin,
        hubSupabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
        supabaseUrl: targetUrl,
        supabaseAnonKey: targetAnon,
        proposedName: String(appMeta.approved_game_name || appMeta.game_title || ''),
        proposedSchemaId: String(appMeta.approved_schema_id || appMeta.proposed_schema_id || ''),
        excludeGameId: appMeta.approved_game_id ? String(appMeta.approved_game_id) : undefined,
        skipDuplicateUrlCheck: Boolean(appMeta.is_sandbox_test),
      });
    }

    if (markVerified && freshValidation && !freshValidation.is_ready) {
      return new Response(
        JSON.stringify({
          success: false,
          validation_failed: true,
          error:
            freshValidation.issues[0] ||
            'External user-mode validation failed. Resolve database or RLS issues before marking verified.',
          validation: freshValidation,
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        }
      );
    }

    const nowIso = new Date().toISOString();
    const currentStatusUpper = String(ticket.status || 'NEW').toUpperCase();
    const nextTicketStatus =
      currentStatusUpper === 'NEW' ? 'PENDING' : ticket.status;

    const nextMeta = {
      ...(ticket.metadata || {}),
      partner_application: {
        ...appMeta,
        ...(freshValidation
          ? {
              validation_report: freshValidation,
              db_validated_at: nowIso,
              uplink_bundle: freshValidation.uplink_bundle,
            }
          : {}),
        external_user_test_verified: markVerified,
        external_user_test_at: markVerified ? nowIso : null,
        external_user_test_by: markVerified ? v_user_id : null,
        external_user_test_by_username: markVerified ? hubUsername : null,
        external_user_test_note: keeperTestNote || appMeta.external_user_test_note || null,
        onboarding_checklist: {
          ...(appMeta.onboarding_checklist || {}),
          ...(freshValidation?.is_ready
            ? {
                db_and_rls_validated: true,
                db_and_rls_validated_at: nowIso,
              }
            : {}),
          keeper_external_user_tested: markVerified,
          keeper_external_user_tested_at: markVerified ? nowIso : null,
        },
      },
    };

    const { data: updatedTicket, error: updErr } = await supabaseAdmin
      .from('keeper_tickets')
      .update({
        status: nextTicketStatus,
        metadata: nextMeta,
        updated_at: nowIso,
      })
      .eq('id', ticketId)
      .select('*')
      .single();
    if (updErr) throw updErr;

    await writeSafeAuditLog(supabaseAdmin, {
      action: markVerified
        ? 'Verified Applying Partner Spoke in External User-Only Mode'
        : 'Re-Ran Applying Partner Spoke Database & RLS Audit',
      target_table: 'keeper_tickets',
      target_name: String(appMeta.game_title || ticket.title || ticketId),
      actor_id: v_user_id,
      reason: keeperTestNote || 'Pre-onboarding external user-mode & RLS readiness check',
      game_name: String(appMeta.game_title || ''),
    });

    return new Response(
      JSON.stringify({
        success: true,
        ticket: updatedTicket,
        validation: freshValidation,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  // 6. Founding Wayfinder / Applicant Action: Update Coordinates or Pre-Launch Readiness Checklist
  if (action === 'founder_update_partner_onboarding_progress') {
    if (hubIsBanned) throw new Error('Forbidden: Account is suspended');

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
      throw new Error('Invalid ticket: Partner Spoke Application ticket not found');
    }

    const appMeta = ticket.metadata?.partner_application || {};
    const approvedGameId =
      appMeta.approved_game_id && UUID_REGEX.test(String(appMeta.approved_game_id))
        ? String(appMeta.approved_game_id)
        : '';

    let isAllowed =
      hubRole === 'keeper' ||
      String(ticket.author_id || '') === v_user_id ||
      String(appMeta.approved_founder_id || '') === v_user_id;

    if (!isAllowed && approvedGameId) {
      const lookup = await resolveGameWithServiceKey(supabaseAdmin, approvedGameId);
      if (lookup.game) {
        isAllowed = await isCallerAuthorizedWayfinderForGame({
          supabaseAdmin,
          gameRow: lookup.game,
          gameServiceKey: lookup.serviceKey,
          userId: v_user_id,
        });
      }
    }

    if (!isAllowed) {
      throw new Error('Forbidden: Only the Founding Wayfinder or Keepers Core can update this onboarding checklist');
    }

    const mode = String(payload?.mode || 'update_prelaunch_checklist').trim();
    const nowIso = new Date().toISOString();

    if (mode === 'revalidate_coordinates') {
      const nextUrl = String(payload?.supabase_url || appMeta.supabase_url || '')
        .trim()
        .replace(/\/+$/, '');
      const nextAnon = String(payload?.supabase_anon_key || appMeta.supabase_anon_key || '').trim();

      const validation = await runApplyingSpokeValidationProbe({
        supabaseAdmin,
        hubSupabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
        supabaseUrl: nextUrl,
        supabaseAnonKey: nextAnon,
        proposedName: String(appMeta.approved_game_name || appMeta.game_title || ''),
        proposedSchemaId: String(appMeta.approved_schema_id || appMeta.proposed_schema_id || ''),
        excludeGameId: approvedGameId || undefined,
        skipDuplicateUrlCheck: Boolean(appMeta.is_sandbox_test),
      });

      if (!validation.is_ready) {
        return new Response(
          JSON.stringify({
            success: false,
            validation_failed: true,
            error:
              validation.issues[0] ||
              'Updated Spoke database failed table & RLS validation.',
            validation,
          }),
          {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200,
          }
        );
      }

      const nextMeta = {
        ...(ticket.metadata || {}),
        partner_application: {
          ...appMeta,
          supabase_url: nextUrl,
          supabase_anon_key: nextAnon,
          uplink_bundle: validation.uplink_bundle,
          validation_report: validation,
          db_validated_at: nowIso,
          onboarding_checklist: {
            ...(appMeta.onboarding_checklist || {}),
            db_and_rls_validated: true,
            db_and_rls_validated_at: nowIso,
          },
        },
      };

      const { data: updatedTicket, error: updErr } = await supabaseAdmin
        .from('keeper_tickets')
        .update({
          metadata: nextMeta,
          updated_at: nowIso,
        })
        .eq('id', ticketId)
        .select('*')
        .single();
      if (updErr) throw updErr;

      return new Response(
        JSON.stringify({
          success: true,
          ticket: updatedTicket,
          validation,
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        }
      );
    }

    // Mode: update_prelaunch_checklist
    const prevChecklist = appMeta.onboarding_checklist || {};
    const masterSchemaConfigured =
      typeof payload?.master_schema_configured === 'boolean'
        ? payload.master_schema_configured
        : Boolean(prevChecklist.master_schema_configured);
    const categoriesConfigured =
      typeof payload?.categories_and_branding_configured === 'boolean'
        ? payload.categories_and_branding_configured
        : Boolean(prevChecklist.categories_and_branding_configured);
    const moderationReady =
      typeof payload?.moderation_team_ready === 'boolean'
        ? payload.moderation_team_ready
        : Boolean(prevChecklist.moderation_team_ready);
    const requestedGoLive =
      typeof payload?.ready_for_live_review === 'boolean'
        ? payload.ready_for_live_review
        : Boolean(prevChecklist.ready_for_live_review);
    const founderNote =
      typeof payload?.founder_readiness_note === 'string'
        ? payload.founder_readiness_note.trim().slice(0, 500)
        : appMeta.founder_readiness_note || null;

    // Verify Master Schema exists on Spoke if requesting Go-Live review!
    let liveSchemaDetected = false;
    if (approvedGameId) {
      try {
        const lookup = await resolveGameWithServiceKey(supabaseAdmin, approvedGameId);
        if (lookup.game?.supabase_url && lookup.game?.supabase_anon_key) {
          const client = lookup.serviceKey
            ? createSpokeClient(
                lookup.game.supabase_url,
                lookup.game.supabase_anon_key,
                lookup.serviceKey
              )
            : createClient(
                lookup.game.supabase_url,
                lookup.game.supabase_anon_key,
                SERVER_AUTH_OPTS
              );
          const { count } = await client
            .from('sanctuary_schemas')
            .select('id', { count: 'exact', head: true });
          liveSchemaDetected = Number(count || 0) > 0;
        }
      } catch {}
    }

    if (requestedGoLive && (!masterSchemaConfigured || !categoriesConfigured || !moderationReady)) {
      throw new Error(
        'Missing pre-launch setup: Complete all three Pre-Launch Workspace Setup items (Master Schema, Categories & Aesthetics, and Moderation Readiness) before requesting Go-Live Review.'
      );
    }

    const currentOnboardingStatus = String(appMeta.onboarding_status || '').toLowerCase();
    const nextOnboardingStatus =
      currentOnboardingStatus === 'live'
        ? 'live'
        : requestedGoLive
          ? 'ready_for_live_review'
          : currentOnboardingStatus === 'ready_for_live_review'
            ? 'connected'
            : appMeta.onboarding_status || 'connected';

    const nextMeta = {
      ...(ticket.metadata || {}),
      partner_application: {
        ...appMeta,
        onboarding_status: nextOnboardingStatus,
        founder_readiness_note: founderNote,
        ready_for_live_requested_at: requestedGoLive ? nowIso : null,
        live_schema_detected: liveSchemaDetected,
        onboarding_checklist: {
          ...prevChecklist,
          master_schema_configured: masterSchemaConfigured,
          master_schema_configured_at: masterSchemaConfigured
            ? prevChecklist.master_schema_configured_at || nowIso
            : null,
          categories_and_branding_configured: categoriesConfigured,
          categories_and_branding_configured_at: categoriesConfigured
            ? prevChecklist.categories_and_branding_configured_at || nowIso
            : null,
          moderation_team_ready: moderationReady,
          moderation_team_ready_at: moderationReady
            ? prevChecklist.moderation_team_ready_at || nowIso
            : null,
          ready_for_live_review: requestedGoLive,
          ready_for_live_review_at: requestedGoLive ? nowIso : null,
        },
      },
    };

    const { data: updatedTicket, error: updErr } = await supabaseAdmin
      .from('keeper_tickets')
      .update({
        // Re-surface in Keepers Partner Applications attention queue when requesting Go-Live review!
        ...(requestedGoLive && currentOnboardingStatus !== 'live' ? { status: 'PENDING' } : {}),
        metadata: nextMeta,
        updated_at: nowIso,
      })
      .eq('id', ticketId)
      .select('*')
      .single();
    if (updErr) throw updErr;

    return new Response(
      JSON.stringify({
        success: true,
        ticket: updatedTicket,
        live_schema_detected: liveSchemaDetected,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  // 7. Spoke Wayfinder / Staff or Keeper Action: Fetch Linked Partner Onboarding Checklist for Active Spoke
  if (action === 'get_spoke_onboarding_checklist') {
    if (hubIsBanned) throw new Error('Forbidden: Account is suspended');

    const targetId = String(payload?.game_id || game_id || '').trim();
    if (!targetId) {
      throw new Error('Missing target Spoke game_id');
    }

    const lookup = await resolveGameWithServiceKey(supabaseAdmin, targetId);
    const resolvedGame = lookup.game;
    if (!resolvedGame) {
      throw new Error('Invalid Spoke: Target game workspace not found');
    }

    if (hubRole !== 'keeper') {
      const allowed = await isCallerAuthorizedWayfinderForGame({
        supabaseAdmin,
        gameRow: resolvedGame,
        gameServiceKey: lookup.serviceKey,
        userId: v_user_id,
      });
      if (!allowed) {
        throw new Error(
          'Forbidden: Only the Spoke Wayfinder or Keepers Core can inspect Spoke onboarding checklist governance'
        );
      }
    }

    const { data: appRows } = await supabaseAdmin
      .from('keeper_tickets')
      .select('*')
      .eq('ticket_type', 'Partner Spoke Application')
      .order('updated_at', { ascending: false });

    const matchedTicket =
      (appRows || []).find((row: any) => {
        const pApp = row?.metadata?.partner_application || {};
        if (String(pApp.approved_game_id || '') === String(resolvedGame.id)) {
          return true;
        }
        const candidateSchema = String(
          pApp.approved_schema_id || pApp.proposed_schema_id || ''
        ).toUpperCase();
        if (
          candidateSchema &&
          candidateSchema === String(resolvedGame.schema_id || '').toUpperCase()
        ) {
          return true;
        }
        if (
          !pApp.is_sandbox_test &&
          pApp.supabase_url &&
          resolvedGame.supabase_url &&
          normalizeSpokeUrl(String(pApp.supabase_url)) ===
            normalizeSpokeUrl(String(resolvedGame.supabase_url))
        ) {
          return true;
        }
        return false;
      }) || null;

    return new Response(
      JSON.stringify({
        success: true,
        ticket: matchedTicket,
        game: {
          ...resolvedGame,
          has_credential: Boolean(lookup.serviceKey),
        },
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  }

  return null;
}
