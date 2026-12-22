/// <reference path="../deno.d.ts" />
import {
  UUID_REGEX,
  detectCredentialKind,
  maskCredentialFingerprint,
  openSpokeEnvelope,
} from './cryptoEnvelope.ts'
export {
  computeBlindScoutDedupTag,
  sanitizeScoutWriteRow,
  stripScoutIdentityFields,
  bindBlindScoutDedupToWriteRow,
} from './scoutPrivacy.ts'

export const STAFF_ROLES = ['wayfinder', 'oversight', 'architect', 'senior_architect', 'admin'];
export const CREATOR_OR_STAFF_ROLES = [...STAFF_ROLES, 'mason'];

export const OVERSIGHT_SCOPES = ['support', 'malware', 'compliance', 'identities', 'comms', 'audit'] as const;
export const ARCHITECT_SCOPES = ['catalog', 'support', 'taxonomy'] as const;
export const VALID_LAUNCH_STAGES = ['keepers_only', 'staff_testing', 'live', 'hidden'] as const;

export function resolveEffectiveLaunchStage(game: any): 'keepers_only' | 'staff_testing' | 'live' | 'hidden' {
  const raw = String(game?.launch_stage || '').trim().toLowerCase();
  if (raw === 'keepers_only' || raw === 'staff_testing' || raw === 'live' || raw === 'hidden') {
    return raw;
  }
  if (game?.is_keepers_only === true) return 'keepers_only';
  if (game?.is_active === false) return 'hidden';
  return 'live';
}

export function hasSpokeStaffScope(
  role: string,
  roleScopes: string[] | null | undefined,
  requiredScope: string,
  isFoundryTestNodeKeeper = false,
): boolean {
  const cleanRole = String(role || '').trim().toLowerCase();
  if (isFoundryTestNodeKeeper || cleanRole === 'wayfinder' || cleanRole === 'admin') {
    return true;
  }
  if (!STAFF_ROLES.includes(cleanRole)) {
    return false;
  }
  if (!Array.isArray(roleScopes) || roleScopes.length === 0) {
    return true;
  }
  const normalized = roleScopes.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  if (normalized.length === 0) return true;
  return normalized.includes(String(requiredScope || '').trim().toLowerCase());
}

export function sanitizeRoleScopesForTarget(targetRole: string, rawScopes: unknown): string[] | null {
  if (!Array.isArray(rawScopes)) return null;
  const cleanTarget = String(targetRole || '').trim().toLowerCase();
  const allowedSet: ReadonlySet<string> =
    cleanTarget === 'oversight'
      ? new Set<string>(OVERSIGHT_SCOPES)
      : cleanTarget === 'architect' || cleanTarget === 'senior_architect'
        ? new Set<string>(ARCHITECT_SCOPES)
        : new Set<string>();
  if (allowedSet.size === 0) return null;
  const deduped = Array.from(
    new Set(
      rawScopes
        .map((s) => String(s || '').trim().toLowerCase())
        .filter((s) => allowedSet.has(s))
    )
  );
  return deduped.length > 0 ? deduped : null;
}

export function assertSpokeStaffMutationScope(params: {
  table: string;
  callerSpokeRole: string;
  callerRoleScopes: string[] | null;
  isFoundryTestNodeKeeper: boolean;
  isOversightOnlyStaff: boolean;
  isArchitectOnlyStaff: boolean;
  values?: any;
}) {
  const {
    table,
    callerSpokeRole,
    callerRoleScopes,
    isFoundryTestNodeKeeper,
    isOversightOnlyStaff,
    isArchitectOnlyStaff,
    values,
  } = params;

  if (table === 'sanctuary_schemas') {
    if (
      callerSpokeRole !== 'wayfinder' &&
      callerSpokeRole !== 'admin' &&
      !isFoundryTestNodeKeeper
    ) {
      throw new Error('Forbidden: Wayfinder clearance required to modify Master Schemas');
    }
  }

  if (isFoundryTestNodeKeeper || !Array.isArray(callerRoleScopes) || callerRoleScopes.length === 0) {
    return;
  }

  const checkScope = (scope: string, label: string) => {
    if (!hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, scope, isFoundryTestNodeKeeper)) {
      throw new Error(`Forbidden: Missing "${scope}" role scope for ${label}`);
    }
  };

  if (isOversightOnlyStaff) {
    if (table === 'malware_reports' || table === 'heuristic_signatures') {
      checkScope('malware', table);
    } else if (table === 'system_broadcasts') {
      checkScope('comms', table);
    } else if (table === 'sanctuary_support_categories') {
      checkScope('support', table);
    } else if (table === 'mods' || table === 'collections' || table === 'content_flags' || table === 'dlc_registry' || table === 'game_versions') {
      if (table === 'mods' || table === 'collections' || table === 'content_flags') {
        checkScope('compliance', table);
      } else if (table === 'game_versions' || table === 'dlc_registry') {
        checkScope('compliance', table);
      }
    } else if (table === 'profiles' || table === 'masons') {
      checkScope('identities', table);
    } else if (table === 'sanctuary_schemas' || table === 'sanctuary_lexicons' || table === 'sanctuary_themes' || table === 'taxonomy') {
      if (values && Number(values?.compliance_tier || 0) >= 1) {
        checkScope('compliance', table);
      }
    }
    return;
  }

  if (isArchitectOnlyStaff) {
    if (['taxonomy', 'dlc_registry', 'flavor_groups', 'flavor_group_members', 'game_versions'].includes(table)) {
      const hasTax = hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'taxonomy', false);
      const hasCat = hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'catalog', false);
      if (!hasTax && !hasCat) {
        throw new Error(`Forbidden: Missing "taxonomy" or "catalog" role scope for ${table}`);
      }
    } else if (['mods', 'mod_versions', 'mod_bundles', 'mod_dependencies', 'mod_relationships', 'version_dependencies', 'collections', 'collection_members', 'logical_conflicts', 'community_groups', 'community_group_members', 'homestead_workbench_templates', 'tracked_template_files', 'scout_suggestions'].includes(table)) {
      checkScope('catalog', table);
    } else if (['nexus_reports', 'blueprint_reports', 'sanctuary_support_categories'].includes(table)) {
      checkScope('support', table);
    }
  }
}

/**
 * Records ONLY the Founding Wayfinder applicant link during Partner Spoke onboarding
 * so the applicant can view their pre-launch `staff_testing` Spoke card and Hub compliance notices.
 * Keepers Core NEVER tracks Spoke-side role promotions (Architect, Oversight, Mason, etc.) in the Hub DB.
 */
export async function syncSpokeOnboardingStaffMembership(
  supabaseAdmin: any,
  gameId: string | null | undefined,
  userId: string | null | undefined,
  spokeRole: string | null | undefined,
) {
  const cleanGameId = String(gameId || '').trim();
  const cleanUserId = String(userId || '').trim();
  const cleanRole = String(spokeRole || '').trim().toLowerCase();
  if (!UUID_REGEX.test(cleanGameId) || !UUID_REGEX.test(cleanUserId)) return;
  if (cleanRole !== 'wayfinder') return;
  try {
    await supabaseAdmin.from('spoke_onboarding_staff').upsert(
      {
        game_id: cleanGameId,
        user_id: cleanUserId,
        spoke_role: 'wayfinder',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'game_id,user_id' }
    );
  } catch {
    // Non-fatal if migration hasn't been applied on an older hub
  }
}

export const STAFF_ONLY_TABLES = new Set([
  'global_network_status',
  'global_security',
  'heuristic_signatures',
  'malware_reports',
  'known_exception_rules',
  'sanctuary_schemas',
  'sanctuary_lexicons',
  'sanctuary_themes',
  'sanctuary_support_categories',
  'sanctuary_telemetry_sources',
  'sanctuary_ticket_internal_notes',
  'dlc_registry',
  'flavor_groups',
  'flavor_group_members',
  'game_versions',
  'taxonomy',
  'tracked_template_files',
  'system_broadcasts',
]);

export const CREATOR_OR_STAFF_TABLES = new Set([
  'mods',
  'mod_versions',
  'mod_bundles',
  'mod_dependencies',
  'mod_relationships',
  'version_dependencies',
  'community_groups',
  'community_group_members',
  'collections',
  'collection_members',
  'logical_conflicts',
  'mason_posts',
  'masons',
  'homestead_workbench_templates',
]);

export const CITIZEN_TABLES = new Set([
  'audit_logs',
  'mason_followers',
  'mason_post_comments',
  'mason_post_likes',
  'mason_post_views',
  'dispatch_poll_votes',
  'blueprints',
  'blueprint_reports',
  'nexus_assets',
  'nexus_reports',
  'content_flags',
  'sanctuary_tickets',
  'scout_suggestions',
  'notifications',
  'homestead_lab_logs',
  'citizen_staging_queue',
  'mason_applications',
  'mason_signing_keys',
  'spoke_staff_applications',
]);

export type CachedSpokeEntry = {
  game: any;
  serviceKey: string | null;
  credentialKind: 'spoke_gateway' | 'legacy_service_role' | null;
  keyVersion: string | null;
  keyFingerprint: string;
  rotatedAt: string | null;
  expiresAt: number;
};

export const spokeGameConfigCache = new Map<string, CachedSpokeEntry>();
export const SPOKE_GAME_CACHE_TTL_MS = 45_000;

export function invalidateSpokeGameConfigCache() {
  spokeGameConfigCache.clear();
}

export async function resolveGameWithServiceKey(supabaseAdmin: any, gameIdOrSchema: string) {
  const cacheKey = String(gameIdOrSchema || '').trim().toLowerCase();
  const cached = spokeGameConfigCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      game: cached.game,
      serviceKey: cached.serviceKey,
      credentialKind: cached.credentialKind,
      keyVersion: cached.keyVersion,
      keyFingerprint: cached.keyFingerprint,
      rotatedAt: cached.rotatedAt,
      error: null,
    };
  }

  const baseSelectCols =
    'id, name, schema_id, supabase_url, supabase_anon_key, is_active, is_keepers_only, donation_url, payment_processor';

  const runGameLookup = async (selectCols: string) => {
    let q = supabaseAdmin.from('sanctuary_games').select(selectCols);
    if (UUID_REGEX.test(gameIdOrSchema)) {
      q = q.eq('id', gameIdOrSchema);
    } else {
      q = q.ilike('schema_id', gameIdOrSchema);
    }
    return await q.maybeSingle();
  };

  let { data: game, error: gameError } = await runGameLookup(
    `${baseSelectCols}, launch_stage, spoke_schema_version`
  );
  if (
    gameError &&
    (String(gameError.message || '').toLowerCase().includes('spoke_schema_version') ||
      String(gameError.message || '').toLowerCase().includes('launch_stage'))
  ) {
    const fallbackRes = await runGameLookup(baseSelectCols);
    game = fallbackRes.data
      ? {
          ...fallbackRes.data,
          spoke_schema_version: 1,
          launch_stage: resolveEffectiveLaunchStage(fallbackRes.data),
        }
      : null;
    gameError = fallbackRes.error;
  } else if (game) {
    game = { ...game, launch_stage: resolveEffectiveLaunchStage(game) };
  }

  if (gameError || !game) {
    return {
      game: null,
      serviceKey: null,
      credentialKind: null,
      keyVersion: null,
      keyFingerprint: '',
      rotatedAt: null,
      error: gameError,
    };
  }

  const { data: credRows, error: credErr } = await supabaseAdmin.rpc('internal_get_spoke_credential', {
    p_game_id: game.id,
  });
  if (credErr) {
    throw new Error(`Failed to resolve Spoke credential from Vault: ${credErr.message}`);
  }
  const secretRow = Array.isArray(credRows) ? credRows[0] : credRows;

  let serviceKey: string | null = null;
  let credentialKind: 'spoke_gateway' | 'legacy_service_role' | null = null;
  let keyVersion: string | null = null;
  let keyFingerprint = '';
  let rotatedAt: string | null = null;

  if (secretRow?.envelope_ciphertext) {
    serviceKey = await openSpokeEnvelope(secretRow.envelope_ciphertext, {
      gameId: String(game.id),
      schemaId: String(game.schema_id || ''),
      supabaseUrl: String(game.supabase_url || ''),
    });
    credentialKind =
      secretRow.credential_kind === 'spoke_gateway' || secretRow.credential_kind === 'legacy_service_role'
        ? secretRow.credential_kind
        : detectCredentialKind(serviceKey);
    keyVersion = String(secretRow.key_version || 'v1:master');
    keyFingerprint = String(secretRow.key_fingerprint || maskCredentialFingerprint(serviceKey));
    rotatedAt = secretRow.rotated_at || null;
  }

  const entry: CachedSpokeEntry = {
    game,
    serviceKey,
    credentialKind,
    keyVersion,
    keyFingerprint,
    rotatedAt,
    expiresAt: Date.now() + SPOKE_GAME_CACHE_TTL_MS,
  };
  spokeGameConfigCache.set(cacheKey, entry);
  if (game.id) spokeGameConfigCache.set(String(game.id).toLowerCase(), entry);
  if (game.schema_id) spokeGameConfigCache.set(String(game.schema_id).toLowerCase(), entry);
  return {
    game,
    serviceKey,
    credentialKind,
    keyVersion,
    keyFingerprint,
    rotatedAt,
    error: null,
  };
}

export const MAX_INLINE_THEME_DATA_URI_CHARS = 32_768;

export function assertNoOversizedInlineImageBlobs(table: string, row: any) {
  if (!row || typeof row !== 'object') return;
  const cleanTable = String(table || '').trim().toLowerCase();
  if (cleanTable !== 'nexus_assets' && cleanTable !== 'sanctuary_themes') return;

  const inspectValue = (val: unknown) => {
    if (!val) return;
    if (typeof val === 'string') {
      if (val.startsWith('data:image/') && val.length > MAX_INLINE_THEME_DATA_URI_CHARS) {
        throw new Error(
          'Oversized inline base64 wallpaper rejected. Upload theme images via Cloud Storage or use an external HTTPS URL.'
        );
      }
      if (val.length > MAX_INLINE_THEME_DATA_URI_CHARS && val.includes('data:image/')) {
        try {
          const parsed = JSON.parse(val);
          if (parsed && typeof parsed === 'object') inspectValue(parsed);
        } catch {
          // ignore non-JSON strings
        }
      }
      return;
    }
    if (typeof val === 'object') {
      for (const entryVal of Object.values(val as Record<string, unknown>)) {
        inspectValue(entryVal);
      }
    }
  };

  inspectValue(row.json_data);
  inspectValue(row.theme_data);
  inspectValue(row.banner_url);
}

export function normalizeSpokeTableRow(table: string, row: any) {
  if (!row || typeof row !== 'object') return row;
  assertNoOversizedInlineImageBlobs(table, row);
  const copy = { ...row };
  if (String(table || '').trim().toLowerCase() === 'scout_suggestions') {
    delete copy.submitter_id;
  }
  return copy;
}

function decodeHexBytes(hexStr: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hexStr) || hexStr.length % 2 !== 0) return null;
  const out = new Uint8Array(hexStr.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function computeLegacyStagingOwnerTag(userId: string): Promise<string> {
  const enc = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    enc.encode('sanctuary_staging_owner_v1'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', hmacKey, enc.encode(userId));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function isValidPassingLabCertProof(proof: any, expectedHash: string): Promise<boolean> {
  if (!proof || typeof proof !== 'object') return false;
  const cleanExpected = String(expectedHash || '').trim().toLowerCase();
  const proofHash = String(proof.dna_hash || '').trim().toLowerCase();
  const activeSecs = Math.trunc(Number(proof.active_seconds || 0));
  const verifiedAt = Math.trunc(Number(proof.verified_at || 0));
  const baselineRam = Math.trunc(Number(proof.baseline_ram_mb || 0));
  const peakRam = Math.trunc(Number(proof.peak_ram_mb || 0));
  const diskRead = Math.trunc(Number(proof.disk_read_mb || 0));
  const saveVerified = String(proof.save_file_verified || '').trim();
  const sealPubkey = String(proof.seal_pubkey || '').trim().toLowerCase();
  const sealSig = String(proof.seal_sig || '').trim().toLowerCase();
  // Red-Team MED-01 signature agility: legacy proofs without `seal_alg` are Ed25519; any other algorithm tag is
  // refused until its verifier ships (fail closed, never downgrade).
  const sealAlg = String(proof.seal_alg || 'ed25519').trim().toLowerCase();
  if (sealAlg !== 'ed25519') return false;
  const nowSecs = Math.floor(Date.now() / 1000);
  if (
    !/^[0-9a-f]{64}$/.test(cleanExpected) ||
    proofHash !== cleanExpected ||
    !Number.isFinite(activeSecs) ||
    activeSecs < 15 ||
    activeSecs > 86400 ||
    !Number.isFinite(verifiedAt) ||
    verifiedAt < 1700000000 ||
    verifiedAt > nowSecs + 300 ||
    baselineRam < 0 ||
    peakRam < baselineRam ||
    diskRead < 0 ||
    saveVerified.length === 0 ||
    saveVerified.length > 512 ||
    !/^[0-9a-f]{64}$/.test(sealPubkey) ||
    /^0+$/.test(sealPubkey) ||
    !/^[0-9a-f]{128}$/.test(sealSig)
  ) {
    return false;
  }
  const pubBytes = decodeHexBytes(sealPubkey);
  const sigBytes = decodeHexBytes(sealSig);
  if (!pubBytes || pubBytes.byteLength !== 32 || !sigBytes || sigBytes.byteLength !== 64) {
    return false;
  }
  const canonical = `sanctuary_lab_cert_v2|${proofHash}|${verifiedAt}|${activeSecs}|${baselineRam}|${peakRam}|${diskRead}|${saveVerified}`;
  try {
    const pubKey = await crypto.subtle.importKey(
      'raw',
      pubBytes as unknown as BufferSource,
      { name: 'Ed25519' } as unknown as AlgorithmIdentifier,
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      { name: 'Ed25519' } as unknown as AlgorithmIdentifier,
      pubKey,
      sigBytes as unknown as BufferSource,
      new TextEncoder().encode(canonical)
    );
  } catch {
    return false;
  }
}

export async function hasExistingCloudPassingLabReceipt(
  gameDb: any,
  dnaHash: string,
  versionId?: string | null
): Promise<boolean> {
  if (versionId) {
    const { data: vLogs } = await gameDb
      .from('homestead_lab_logs')
      .select('log_snippet, tester_note')
      .eq('version_id', versionId)
      .limit(5);
    if (
      Array.isArray(vLogs) &&
      vLogs.some(
        (l: any) =>
          l?.log_snippet === 'Clean' || String(l?.tester_note || '').includes('PASS_VERIFIED')
      )
    ) {
      return true;
    }
  }
  if (dnaHash) {
    const { data: hLogs } = await gameDb
      .from('homestead_lab_logs')
      .select('log_snippet, tester_note')
      .ilike('tester_note', `%${dnaHash}%`)
      .limit(5);
    if (
      Array.isArray(hLogs) &&
      hLogs.some(
        (l: any) =>
          l?.log_snippet === 'Clean' || String(l?.tester_note || '').includes('PASS_VERIFIED')
      )
    ) {
      return true;
    }
  }
  return false;
}

export async function enforceArchitectSubmissionCompliance(
  gameDb: any,
  cleanTable: string,
  row: any,
  isCallerStaff: boolean
) {
  if (!row || typeof row !== 'object') return;
  const certProof = row._lab_cert_proof;
  if (Object.prototype.hasOwnProperty.call(row, '_lab_cert_proof')) {
    delete row._lab_cert_proof;
  }
  if (isCallerStaff) return;

  if (cleanTable === 'homestead_lab_logs') {
    const snippet = String(row.log_snippet || '').trim();
    const noteRaw = String(row.tester_note || '').trim();
    const isVerifiedReceipt =
      snippet === 'Clean' && noteRaw.includes('PASS_VERIFIED_4STAGE');

    if (isVerifiedReceipt) {
      let parsedNote: any = null;
      try {
        parsedNote = JSON.parse(noteRaw);
      } catch {
        parsedNote = null;
      }
      const receiptHash = String(parsedNote?.dna_hash || '').trim();
      if (!receiptHash || !(await isValidPassingLabCertProof(certProof, receiptHash))) {
        throw new Error(
          'Forbidden: Verified Lab certificate proof is required to record a 4-stage pass receipt.'
        );
      }

      const { data: verRow } = await gameDb
        .from('mod_versions')
        .select('id, mod_id, mods(compliance_tier, status)')
        .eq('dna_hash', receiptHash)
        .maybeSingle();

      if (verRow) {
        const parentMod = Array.isArray(verRow.mods) ? verRow.mods[0] : verRow.mods;
        const tier = Number(parentMod?.compliance_tier ?? 0);
        const statusLower = String(parentMod?.status || '').trim().toLowerCase();
        if (tier !== 0 || statusLower === 'rejected') {
          throw new Error('Forbidden: Only Tier 0 artifacts may record Architect Lab receipts.');
        }
        return;
      }

      const { data: scoutRow } = await gameDb
        .from('scout_suggestions')
        .select('id, status, compliance_tier, suggested_metadata')
        .eq('dna_hash', receiptHash)
        .neq('status', 'rejected')
        .limit(1)
        .maybeSingle();

      const scoutTier = Number(
        scoutRow?.compliance_tier ?? scoutRow?.suggested_metadata?.compliance_tier ?? 0
      );
      if (!scoutRow || scoutTier !== 0) {
        throw new Error(
          'Forbidden: Unknown hashes cannot write to Architect Lab logs unless queued in Tier 0 Scout or Creator Queue.'
        );
      }
      return;
    }

    // Diagnostic / exception submission to Architects: STRICTLY known Tier 0 hashes only
    if (!row.mod_id || !row.version_id) {
      throw new Error(
        'Forbidden: Submit to Architects only accepts known Tier 0 catalog hashes.'
      );
    }
    const { data: verRow } = await gameDb
      .from('mod_versions')
      .select('id, mod_id, dna_hash, mods(id, compliance_tier, status)')
      .eq('id', row.version_id)
      .maybeSingle();
    const parentMod = Array.isArray(verRow?.mods) ? verRow.mods[0] : verRow?.mods;
    const tier = Number(parentMod?.compliance_tier ?? -1);
    const statusLower = String(parentMod?.status || '').trim().toLowerCase();
    if (
      !verRow ||
      String(verRow.mod_id) !== String(row.mod_id) ||
      !verRow.dna_hash ||
      !parentMod ||
      tier !== 0 ||
      statusLower === 'unverified' ||
      statusLower === 'rejected'
    ) {
      throw new Error(
        'Forbidden: Submit to Architects only accepts known Tier 0 hashes. Unknown Tier 0 hashes must be uploaded via Scout or Creator Queue with a passing Lab test.'
      );
    }
  } else if (cleanTable === 'sanctuary_tickets') {
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    if (Array.isArray(meta.restricted_violations) && meta.restricted_violations.length > 0) {
      throw new Error(
        'Forbidden: Support tickets containing non-Tier-0 or unknown artifacts cannot be submitted to Architects.'
      );
    }
    if (meta.target_mod_id) {
      const { data: tMod } = await gameDb
        .from('mods')
        .select('id, compliance_tier, status, mod_versions(id)')
        .eq('id', meta.target_mod_id)
        .maybeSingle();
      const tier = Number(tMod?.compliance_tier ?? -1);
      const statusLower = String(tMod?.status || '').trim().toLowerCase();
      const hasKnownVersion =
        Array.isArray(tMod?.mod_versions) && tMod.mod_versions.length > 0;
      if (
        !tMod ||
        tier !== 0 ||
        statusLower === 'unverified' ||
        statusLower === 'rejected' ||
        !hasKnownVersion
      ) {
        throw new Error(
          'Forbidden: Support tickets only accept known Tier 0 catalog artifacts.'
        );
      }
    }
  } else if (cleanTable === 'scout_suggestions') {
    const tier = Number(
      row.compliance_tier ?? row.suggested_metadata?.compliance_tier ?? 0
    );
    if (tier !== 0) {
      throw new Error('Forbidden: Scout Queue only accepts Tier 0 artifacts.');
    }
    row.compliance_tier = 0;

    const dnaHash = String(row.dna_hash || '').trim();
    if (!dnaHash || dnaHash === 'calculating') {
      throw new Error('Forbidden: Valid SHA-256 hash required for Scout Queue upload.');
    }

    const { data: existingVer } = await gameDb
      .from('mod_versions')
      .select('id, mod_id, mods(compliance_tier, status)')
      .eq('dna_hash', dnaHash)
      .maybeSingle();

    const parentMod = Array.isArray(existingVer?.mods)
      ? existingVer.mods[0]
      : existingVer?.mods;
    if (existingVer && parentMod && Number(parentMod.compliance_tier || 0) !== 0) {
      throw new Error('Forbidden: Non-Tier-0 hashes cannot be submitted to Scout Queue.');
    }

    const isKnownApprovedTier0 =
      Boolean(existingVer && parentMod) &&
      Number(parentMod.compliance_tier || 0) === 0 &&
      !['unverified', 'rejected'].includes(
        String(parentMod.status || '').trim().toLowerCase()
      );

    if (!isKnownApprovedTier0) {
      const hasPass =
        (await isValidPassingLabCertProof(certProof, dnaHash)) ||
        (await hasExistingCloudPassingLabReceipt(gameDb, dnaHash, existingVer?.id));
      if (!hasPass) {
        throw new Error(
          'Forbidden: Unknown Tier 0 Scout Queue uploads require a passing 4-stage Lab test.'
        );
      }
    }
  } else if (cleanTable === 'mods') {
    const tier = Number(row.compliance_tier || 0);
    if (!Number.isFinite(tier) || tier < 0 || tier > 4) {
      throw new Error('Forbidden: Invalid creator compliance tier.');
    }
    if (tier >= 1 && tier <= 4) {
      row.compliance_tier = Math.min(4, Math.max(1, Math.round(tier)));
      row.status = 'pending';
    }
  } else if (cleanTable === 'mod_versions') {
    const dnaHash = String(row.dna_hash || '').trim();
    if (!row.mod_id || !dnaHash || dnaHash === 'calculating') {
      throw new Error('Forbidden: mod_id and valid dna_hash are required.');
    }
    const [{ data: parentMod }, { data: existingVer }] = await Promise.all([
      gameDb
        .from('mods')
        .select('id, compliance_tier, status')
        .eq('id', row.mod_id)
        .maybeSingle(),
      gameDb
        .from('mod_versions')
        .select('id, mod_id')
        .eq('dna_hash', dnaHash)
        .maybeSingle(),
    ]);

    if (!parentMod) {
      throw new Error('Forbidden: Parent artifact record does not exist.');
    }
    const tier = Number(parentMod.compliance_tier || 0);
    const statusLower = String(parentMod.status || '').trim().toLowerCase();
    const isKnownApprovedTier0 =
      Boolean(existingVer) &&
      tier === 0 &&
      statusLower !== 'unverified' &&
      statusLower !== 'rejected';

    if (tier === 0 && !isKnownApprovedTier0) {
      const hasPass =
        (await isValidPassingLabCertProof(certProof, dnaHash)) ||
        (await hasExistingCloudPassingLabReceipt(gameDb, dnaHash, existingVer?.id));
      if (!hasPass) {
        throw new Error(
          'Forbidden: Unknown Tier 0 Creator Queue uploads require a passing 4-stage Lab test.'
        );
      }
    }
  }
}

