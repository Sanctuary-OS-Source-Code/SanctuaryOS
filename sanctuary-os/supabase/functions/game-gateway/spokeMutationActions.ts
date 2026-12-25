/// <reference path="../deno.d.ts" />
import {
  UUID_REGEX,
  isValidSpokeSupabaseUrl,
  normalizeSpokeUrl,
  detectCredentialKind,
  maskCredentialFingerprint,
  sealSpokeEnvelope,
  createSpokeClient,
  verifySpokeCredentialHandshake,
} from './cryptoEnvelope.ts'
import { sanitizeAndValidateGatewayHandle } from './corsAndSanitization.ts'
import {
  STAFF_ONLY_TABLES,
  CREATOR_OR_STAFF_TABLES,
  CITIZEN_TABLES,
  hasSpokeStaffScope,
  sanitizeRoleScopesForTarget,
  assertSpokeStaffMutationScope,
  resolveEffectiveLaunchStage,
  invalidateSpokeGameConfigCache,
  assertNoOversizedInlineImageBlobs,
  normalizeSpokeTableRow,
  enforceArchitectSubmissionCompliance,
  computeLegacyStagingOwnerTag,
  sanitizeScoutWriteRow,
  stripScoutIdentityFields,
  bindBlindScoutDedupToWriteRow,
} from './spokeAccessAndOwnership.ts'
import {
  handleExecuteDmcaTriageAction,
  handleListMasonDmcaNotices,
  handleListSpokeDmcaNotices,
} from './dmcaComplianceActions.ts'
import {
  executeReportActLockdownAndPreservation,
  handleEscalateSpokeReportAct,
} from './reportActActions.ts'
import {
  handleListSpokeInfractions,
  handleWayfinderAcknowledgeSpokeInfraction,
} from './spokeInfractionActions.ts'
import {
  handleListMasonComplianceFlags,
  handleListSpokeComplianceAppeals,
  handleResolveSpokeComplianceAppeal,
  handleSubmitMasonComplianceAppeal,
  notifyLinkedMasonOnComplianceChange,
} from './complianceAppealActions.ts'
import {
  handleClaimSeveredMasonFallback,
  handleGetMyMasonApplicationState,
  handleListSpokeMasonApplications,
  handleReviewSpokeMasonApplication,
  handleSubmitMasonApplication,
  handleVerifyMasonProofUrl,
  handleWithdrawMasonApplication,
} from './masonVerificationActions.ts'
import {
  handleEnrollMasonSigningKey,
  handleListMasonSigningKeys,
  handleRotateOrRevokeMasonSigningKey,
} from './masonLineageSigningActions.ts'
import {
  handleGetMySpokeStaffApplicationState,
  handleListSpokeStaffApplications,
  handleReviewSpokeStaffApplication,
  handleSetSpokeStaffRecruitingConfig,
  handleSubmitSpokeStaffApplication,
  handleWithdrawSpokeStaffApplication,
} from './spokeStaffApplicationActions.ts'
import { writeDualAuditLog, writeSafeAuditLog } from './gatewayAuditLogger.ts'
import { fetchAllPaginatedRows } from './rateLimitAndAuth.ts'
import {
  derivePairwiseSpokeDefaultUsername,
  derivePairwiseSpokeUserId,
  resolveHubUserIdFromSpokeProfile,
  selectSpokeProfilesViaGateway,
  stripSpokeProfileDonationFields,
} from './pairwiseSpokeIdentity.ts'

export function createSpokeOwnershipHelpers(ctx: {
  gameDb: any;
  v_user_id: string;
  v_hub_user_id?: string;
  isCallerStaff: boolean;
}) {
  const { gameDb, v_user_id, v_hub_user_id, isCallerStaff } = ctx;
  let cachedMasonIdsPromise: Promise<Set<string>> | null = null;
  async function getCallerOwnedMasonIds(): Promise<Set<string>> {
    if (!cachedMasonIdsPromise) {
      cachedMasonIdsPromise = (async () => {
        const { data: mRows } = await gameDb
          .from('masons')
          .select('id')
          .eq('profile_id', v_user_id)
        return new Set((mRows || []).map((r: any) => String(r.id)))
      })();
    }
    return cachedMasonIdsPromise;
  }

  let cachedVerifiedMasonPromise: Promise<boolean> | null = null;
  async function getIsCallerVerifiedMason(): Promise<boolean> {
    if (!cachedVerifiedMasonPromise) {
      cachedVerifiedMasonPromise = (async () => {
        const { data: mRows } = await gameDb
          .from('masons')
          .select('id')
          .eq('profile_id', v_user_id)
          .eq('is_verified', true)
          .limit(1)
        return Array.isArray(mRows) && mRows.length > 0
      })();
    }
    return cachedVerifiedMasonPromise;
  }

  async function assertOwnedCollectionSetId(
    setId: unknown,
    errorMessage = 'Forbidden: Collection set_id must belong to your Creator profile'
  ): Promise<void> {
    const cleanSetId = String(setId || '').trim()
    if (!cleanSetId) {
      throw new Error(errorMessage)
    }
    const ownedMasons = await getCallerOwnedMasonIds()
    const { data: colEx } = await gameDb
      .from('collections')
      .select('mason_id')
      .eq('id', cleanSetId)
      .maybeSingle()
    if (!colEx || !ownedMasons.has(String(colEx.mason_id))) {
      throw new Error(errorMessage)
    }
  }

  let cachedModIdsPromise: Promise<Set<string>> | null = null;
  async function getCallerOwnedModIds(): Promise<Set<string>> {
    if (!cachedModIdsPromise) {
      cachedModIdsPromise = (async () => {
        const ownedMasons = await getCallerOwnedMasonIds()
        const mIds = Array.from(ownedMasons)
        if (mIds.length === 0) return new Set<string>()
        const { data: modRows } = await gameDb
          .from('mods')
          .select('id')
          .in('mason_id', mIds)
        return new Set((modRows || []).map((r: any) => String(r.id)))
      })();
    }
    return cachedModIdsPromise;
  }

  let cachedStagingOwnerTagPromise: Promise<string> | null = null;
  let cachedLegacyHubStagingTagPromise: Promise<string | null> | null = null;
  async function computeStagingTagForUid(uid: string): Promise<string> {
    try {
      const { data: rpcTag, error: rpcErr } = await gameDb.rpc(
        'compute_spoke_staging_owner_tag',
        { p_user_id: uid }
      );
      if (!rpcErr && typeof rpcTag === 'string' && /^[0-9a-f]{64}$/i.test(rpcTag.trim())) {
        return rpcTag.trim().toLowerCase();
      }
    } catch {
      // Fall back to legacy static HMAC key for older Spokes without compute_spoke_staging_owner_tag
    }
    return computeLegacyStagingOwnerTag(uid);
  }
  async function getCallerStagingOwnerTag(): Promise<string> {
    if (!cachedStagingOwnerTagPromise) {
      cachedStagingOwnerTagPromise = computeStagingTagForUid(v_user_id);
    }
    return cachedStagingOwnerTagPromise;
  }
  async function getCallerStagingOwnerTags(): Promise<Set<string>> {
    const primary = await getCallerStagingOwnerTag();
    const set = new Set<string>([primary]);
    if (v_hub_user_id && v_hub_user_id.toLowerCase() !== v_user_id.toLowerCase()) {
      if (!cachedLegacyHubStagingTagPromise) {
        cachedLegacyHubStagingTagPromise = computeStagingTagForUid(v_hub_user_id).catch(() => null);
      }
      const legacy = await cachedLegacyHubStagingTagPromise;
      if (legacy) set.add(legacy);
    }
    return set;
  }

  async function assertOwnedCreatorChildRow(
    tableName: string,
    row: Record<string, any>,
    isExistingUpdate = false
  ): Promise<void> {
    if (isCallerStaff) return
    const ownedMods = await getCallerOwnedModIds()
    if (tableName === 'mod_versions') {
      const modId = row?.mod_id ? String(row.mod_id) : ''
      if (!modId || !ownedMods.has(modId)) {
        throw new Error('Forbidden: mod_versions mod_id must belong to your owned artifacts')
      }
      if (row?.id) {
        const { data: ex } = await gameDb
          .from('mod_versions')
          .select('mod_id')
          .eq('id', row.id)
          .maybeSingle()
        if (ex && (!ex.mod_id || !ownedMods.has(String(ex.mod_id)))) {
          throw new Error('Forbidden: Cannot modify version of another Creator artifact')
        }
      }
    } else if (tableName === 'mod_bundles') {
      const primaryId = row?.primary_id ? String(row.primary_id) : ''
      if (!primaryId || !ownedMods.has(primaryId)) {
        throw new Error('Forbidden: mod_bundles primary_id must belong to your owned artifacts')
      }
      if (row?.id) {
        const { data: ex } = await gameDb
          .from('mod_bundles')
          .select('primary_id')
          .eq('id', row.id)
          .maybeSingle()
        if (ex && (!ex.primary_id || !ownedMods.has(String(ex.primary_id)))) {
          throw new Error('Forbidden: Cannot modify bundle of another Creator artifact')
        }
      }
    } else if (tableName === 'mod_dependencies' || tableName === 'mod_relationships') {
      const parentId = row?.parent_id ? String(row.parent_id) : ''
      if (!parentId || !ownedMods.has(parentId)) {
        throw new Error(`Forbidden: ${tableName} parent_id must belong to your owned artifacts`)
      }
      if (row?.id) {
        const { data: ex } = await gameDb
          .from(tableName)
          .select('parent_id')
          .eq('id', row.id)
          .maybeSingle()
        if (ex && (!ex.parent_id || !ownedMods.has(String(ex.parent_id)))) {
          throw new Error(`Forbidden: Cannot modify ${tableName} of another Creator artifact`)
        }
      }
    } else if (tableName === 'version_dependencies') {
      const pHash = String(row?.parent_hash || '').trim()
      if (!pHash) {
        throw new Error('Forbidden: version_dependencies requires parent_hash')
      }
      const { data: verRow } = await gameDb
        .from('mod_versions')
        .select('mod_id')
        .eq('dna_hash', pHash)
        .maybeSingle()
      if (!verRow?.mod_id || !ownedMods.has(String(verRow.mod_id))) {
        throw new Error('Forbidden: version_dependencies parent_hash must belong to your owned artifacts')
      }
    } else if (tableName === 'community_groups' || tableName === 'community_group_members') {
      throw new Error('Forbidden: Staff clearance required to modify shared conflict/group matrix')
    } else if (tableName === 'logical_conflicts') {
      if (isExistingUpdate) {
        throw new Error('Forbidden: Staff clearance required to modify shared conflict/group matrix')
      }
      const modAId = row?.mod_a_id ? String(row.mod_a_id) : ''
      const modBId = row?.mod_b_id ? String(row.mod_b_id) : ''
      if ((!modAId || !ownedMods.has(modAId)) && (!modBId || !ownedMods.has(modBId))) {
        throw new Error('Forbidden: logical_conflicts entry must reference one of your owned artifacts')
      }
      row.status = 'pending'
    } else if (tableName === 'homestead_workbench_templates') {
      throw new Error('Forbidden: Staff clearance required to modify shared Workbench templates')
    }
  }
  return {
    getCallerOwnedMasonIds,
    getIsCallerVerifiedMason,
    assertOwnedCollectionSetId,
    getCallerOwnedModIds,
    getCallerStagingOwnerTag,
    getCallerStagingOwnerTags,
    assertOwnedCreatorChildRow,
  };
}

export async function handleSpokeMutationAction(ctx: {
  action: string;
  payload: any;
  game: any;
  gameDb: any;
  gameServiceKey: string;
  v_user_id: string;
  v_hub_user_id?: string;
  hubUsername: string;
  hubRole: string;
  hubIsBanned: boolean;
  hubBlacklistReason: string | null;
  hubCloudPublishingRevoked?: boolean;
  callerSpokeProfile: any;
  callerSpokeRole: string;
  callerRoleScopes?: string[] | null;
  isCallerBanned: boolean;
  isCallerStaff: boolean;
  isCallerCreatorOrStaff: boolean;
  isFoundryTestNodeKeeper: boolean;
  isArchitectOnlyStaff: boolean;
  isOversightOnlyStaff: boolean;
  resolvedCredentialKind: any;
  resolvedKeyVersion: any;
  resolvedKeyFingerprint: any;
  resolvedRotatedAt: any;
  supabaseAdmin: any;
  getCallerOwnedMasonIds: () => Promise<Set<string>>;
  getIsCallerVerifiedMason: () => Promise<boolean>;
  assertOwnedCollectionSetId: (setId: unknown, errorMessage?: string) => Promise<void>;
  getCallerOwnedModIds: () => Promise<Set<string>>;
  getCallerStagingOwnerTag: () => Promise<string>;
  getCallerStagingOwnerTags?: () => Promise<Set<string>>;
  assertOwnedCreatorChildRow: (tableName: string, row: Record<string, any>, isExistingUpdate?: boolean) => Promise<void>;
}): Promise<any> {
  const {
    action, payload, game, gameDb, gameServiceKey, v_user_id, v_hub_user_id, hubUsername, hubRole,
    hubIsBanned: _hubIsBanned, hubBlacklistReason: _hubBlacklistReason, hubCloudPublishingRevoked,
    callerSpokeProfile, callerSpokeRole, callerRoleScopes = null, isCallerBanned, isCallerStaff, isCallerCreatorOrStaff,
    isFoundryTestNodeKeeper, isArchitectOnlyStaff, isOversightOnlyStaff,
    resolvedCredentialKind, resolvedKeyVersion, resolvedKeyFingerprint, resolvedRotatedAt,
    supabaseAdmin, getCallerOwnedMasonIds, getIsCallerVerifiedMason, assertOwnedCollectionSetId,
    getCallerOwnedModIds, getCallerStagingOwnerTag, getCallerStagingOwnerTags, assertOwnedCreatorChildRow,
  } = ctx;
  const hubUserId = v_hub_user_id || v_user_id;
  let resultData: any = null;

  switch (action) {
    case 'sync_spoke_profile': {
      const rawCommitment = String(payload?.relink_commitment_hash || '').trim().toLowerCase()
      if (/^[0-9a-f]{64}$/.test(rawCommitment)) {
        try {
          await gameDb.rpc('internal_upsert_spoke_relink_commitment', {
            p_profile_id: v_user_id,
            p_commitment_hash: rawCommitment,
          })
        } catch (_e) {
          // Best-effort on Spokes running older schemas
        }
      }
      // Opportunistically ping throttled 15m Spoke-local autonomous Zero-PII & statutory watchdog
      Promise.resolve(gameDb.rpc('ping_spoke_autonomous_watchdog')).catch(() => {})
      resultData = {
        ...stripSpokeProfileDonationFields(callerSpokeProfile),
        spoke_profile_id: v_user_id,
        os_role: hubRole
      }
      break;
    }
    case 'register_relink_commitment': {
      const rawCommitment = String(payload?.relink_commitment_hash || '').trim().toLowerCase()
      if (!/^[0-9a-f]{64}$/.test(rawCommitment)) {
        throw new Error('Invalid SHA-256 relink commitment hash')
      }
      const { data: commitRes, error: commitErr } = await gameDb.rpc(
        'internal_upsert_spoke_relink_commitment',
        {
          p_profile_id: v_user_id,
          p_commitment_hash: rawCommitment,
        }
      )
      if (commitErr) throw commitErr
      resultData = commitRes || { ok: true }
      break;
    }
    case 'update_spoke_profile': {
      const { target_user_id: rawTargetUserId, updates } = payload || {}
      if (!rawTargetUserId || !updates) throw new Error('Missing target_user_id or updates')
      const rawTargetStr = String(rawTargetUserId).trim()

      const isSelfTarget =
        rawTargetStr.toLowerCase() === v_user_id.toLowerCase() ||
        rawTargetStr.toLowerCase() === hubUserId.toLowerCase()
      const isSelfBan =
        isSelfTarget &&
        updates.is_banned === true &&
        Object.keys(updates).every(k => ['is_banned', 'blacklist_reason'].includes(k))
      const isSelfUsernameOnly =
        isSelfTarget &&
        !isCallerBanned &&
        Object.keys(updates).length === 1 &&
        typeof updates.username === 'string'
      const isKeeperOrWayfinder = isFoundryTestNodeKeeper || callerSpokeRole === 'wayfinder'
      const isOversight = callerSpokeRole === 'oversight'
      const isArchitectMasonPromote = (callerSpokeRole === 'architect' || callerSpokeRole === 'senior_architect') && Object.keys(updates).length === 1 && updates.role === 'mason'

      if (!isSelfBan && !isSelfUsernameOnly && !isKeeperOrWayfinder && !isOversight && !isArchitectMasonPromote) {
        throw new Error('Forbidden: Insufficient permissions to update Spoke profile')
      }
      if (!isSelfBan && !isSelfUsernameOnly && isOversight && !isKeeperOrWayfinder) {
        if (!hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper)) {
          throw new Error('Forbidden: Missing "identities" role scope to update Spoke profiles')
        }
      }

      let spokeTargetId = isSelfTarget ? v_user_id : rawTargetStr
      let { data: targetSpoke } = await gameDb
        .from('profiles')
        .select('id, username, role')
        .eq('id', spokeTargetId)
        .maybeSingle()

      let targetHub: any = null
      if (!targetSpoke && game?.id && UUID_REGEX.test(rawTargetStr)) {
        const { data: hubCandidate } = await supabaseAdmin
          .from('profiles')
          .select('id, username, is_banned, blacklist_reason')
          .eq('id', rawTargetStr)
          .maybeSingle()
        if (hubCandidate?.id) {
          targetHub = hubCandidate
          spokeTargetId = await derivePairwiseSpokeUserId(String(game.id), String(hubCandidate.id))
          const { data: derivedSpoke } = await gameDb
            .from('profiles')
            .select('id, username, role')
            .eq('id', spokeTargetId)
            .maybeSingle()
          targetSpoke = derivedSpoke
        }
      }

      if (isOversight && !isKeeperOrWayfinder) {
        if (['oversight', 'wayfinder', 'admin'].includes(String(targetSpoke?.role || '').toLowerCase()) || ['oversight', 'wayfinder', 'admin'].includes(String(updates.role || '').toLowerCase())) {
          throw new Error('Forbidden: Oversight cannot modify Wayfinder, Admin, or Oversight roles')
        }
        if (updates.role_scopes !== undefined) {
          const nextRoleForScopes = String(updates.role ?? targetSpoke?.role ?? '').trim().toLowerCase()
          if (!['architect', 'senior_architect'].includes(nextRoleForScopes)) {
            throw new Error('Forbidden: Oversight can only configure role scopes for Architect tiers')
          }
        }
      }

      if (!targetSpoke && targetHub) {
        await gameDb.from('profiles').insert({
          id: spokeTargetId,
          username: derivePairwiseSpokeDefaultUsername(spokeTargetId),
          role: 'citizen',
          is_banned: targetHub.is_banned ?? false,
          blacklist_reason: targetHub.blacklist_reason ?? null
        })
      }

      const allowedFields: Record<string, any> = {}
      if (updates.username !== undefined && (isSelfTarget || isKeeperOrWayfinder)) {
        allowedFields.username = sanitizeAndValidateGatewayHandle(
          updates.username,
          'Spoke username',
          2,
          32,
        )
      }
      if (updates.role !== undefined && !isSelfBan && !isSelfUsernameOnly) allowedFields.role = updates.role
      if (updates.role_scopes !== undefined && !isSelfBan && !isSelfUsernameOnly && (isKeeperOrWayfinder || isOversight)) {
        const effectiveRole = String(updates.role ?? targetSpoke?.role ?? '').trim().toLowerCase()
        allowedFields.role_scopes = sanitizeRoleScopesForTarget(effectiveRole, updates.role_scopes)
      }
      if (updates.is_banned !== undefined && !isSelfUsernameOnly) allowedFields.is_banned = updates.is_banned
      if (updates.blacklist_reason !== undefined && !isSelfUsernameOnly) allowedFields.blacklist_reason = updates.blacklist_reason
      if (updates.is_comm_banned !== undefined && !isSelfUsernameOnly) allowedFields.is_comm_banned = updates.is_comm_banned
      if (updates.comm_blacklist_reason !== undefined && !isSelfUsernameOnly) allowedFields.comm_blacklist_reason = updates.comm_blacklist_reason

      const { error: updateErr } = await gameDb
        .from('profiles')
        .update(allowedFields)
        .eq('id', spokeTargetId)

      if (updateErr) throw updateErr
      const { data: updatedRows } = await selectSpokeProfilesViaGateway(gameDb, {
        ids: [spokeTargetId],
        limit: 1,
      })

      // Sovereign Spoke Isolation: Keepers Core NEVER tracks Spoke role promotions in the Hub DB.
      // Only propagate global malware/security self-bans or explicit Keeper Hub bans.
      if ((hubRole === 'keeper' || isSelfBan) && (updates.is_banned !== undefined || updates.blacklist_reason !== undefined)) {
        const resolvedTargetHubId =
          (isSelfTarget ? hubUserId : targetHub?.id ? String(targetHub.id) : null) ||
          (game?.id
            ? await resolveHubUserIdFromSpokeProfile({
                supabaseAdmin,
                spokeGameId: String(game.id),
                spokeProfileId: spokeTargetId,
              })
            : null)
        if (resolvedTargetHubId) {
          const hubBanUpdate: Record<string, any> = {}
          if (updates.is_banned !== undefined) hubBanUpdate.is_banned = updates.is_banned
          if (updates.blacklist_reason !== undefined) hubBanUpdate.blacklist_reason = updates.blacklist_reason
          await supabaseAdmin
            .from('profiles')
            .update(hubBanUpdate)
            .eq('id', resolvedTargetHubId)
        }
      }

      resultData = stripSpokeProfileDonationFields(updatedRows)
      break;
    }
    case 'follow_mason': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const { mason_id } = payload
      const { error } = await gameDb.from('mason_followers').insert({
        user_id: v_user_id,
        mason_id: mason_id
      })
      if (error && error.code !== '23505') throw error
      resultData = { success: true, following: true }
      break;
    }
    case 'unfollow_mason': {
      const { mason_id } = payload
      const { error } = await gameDb.from('mason_followers').delete()
        .match({ user_id: v_user_id, mason_id: mason_id })
      if (error) throw error
      resultData = { success: true, following: false }
      break;
    }
    case 'update_mason_profile': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const { mason_id, profile_data } = payload || {}
      if (!mason_id || !profile_data || typeof profile_data !== 'object') {
        throw new Error('Missing mason_id or profile_data')
      }

      const { data: mason, error: masonError } = await gameDb
        .from('masons')
        .select('profile_id')
        .eq('id', mason_id)
        .single()

      if (masonError || !mason) throw new Error('Mason not found')
      const isOwner = mason.profile_id === v_user_id
      if (!isOwner && !isCallerStaff) {
        throw new Error('Forbidden: You do not own this mason profile')
      }

      const sanitizedData: Record<string, any> = {}
      const ownerAllowedKeys = [
        'name',
        'bio',
        'avatar_url',
        'patreon_url',
        'donation_url',
        'payment_processor',
        'patreon_campaign_id',
        'website_url',
        'discord_url',
        'pinned_mod_id',
        'pinned_asset_id',
        'pinned_blueprint_id',
        'pinned_collection_id',
      ]
      const staffExtraKeys = ['is_verified', 'profile_id', 'followers_count']
      const allowedKeys = isCallerStaff ? [...ownerAllowedKeys, ...staffExtraKeys] : ownerAllowedKeys

      const normalizedInput = normalizeSpokeTableRow('masons', profile_data)
      if (normalizedInput.name !== undefined) {
        normalizedInput.name = sanitizeAndValidateGatewayHandle(
          normalizedInput.name,
          'Creator name',
          2,
          48,
        )
      }
      for (const k of allowedKeys) {
        if (normalizedInput[k] !== undefined) {
          sanitizedData[k] = normalizedInput[k]
        }
      }

      let updatedMason: any = null
      let updateError: any = null
      const masonPayload = { ...sanitizedData }
      for (let attempt = 0; attempt < 5; attempt++) {
        const res = await gameDb
          .from('masons')
          .update(masonPayload)
          .eq('id', mason_id)
          .select()
          .single()
        updatedMason = res.data
        updateError = res.error
        if (!updateError) break
        const missingColMatch = String(updateError.message || '').match(/Could not find the '([^']+)' column/i)
        if (missingColMatch && missingColMatch[1] && Object.prototype.hasOwnProperty.call(masonPayload, missingColMatch[1])) {
          delete masonPayload[missingColMatch[1]]
          continue
        }
        break
      }

      if (updateError) throw updateError
      resultData = updatedMason
      break;
    }
    case 'dispatch_broadcast_notifications': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const {
        mason_id,
        type = 'system_broadcast',
        reference_id = null,
        message = '',
        exclude_self = true,
      } = payload || {}

      const cleanMsg = String(message || '').trim()
      if (!cleanMsg) throw new Error('Missing notification message')

      let recipientIds: string[] = []
      if (mason_id) {
        if (!isCallerStaff) {
          const isVerifiedMason = await getIsCallerVerifiedMason()
          if (!isVerifiedMason) {
            throw new Error('Forbidden: Verified Creator status is required to dispatch Comm-Link follower notifications')
          }
          const ownedMasons = await getCallerOwnedMasonIds()
          if (!ownedMasons.has(String(mason_id))) {
            throw new Error('Forbidden: You can only notify followers of your own Creator profile')
          }
        }
        const followerRows = await fetchAllPaginatedRows<{ user_id: string }>((from, to) =>
          gameDb
            .from('mason_followers')
            .select('user_id')
            .eq('mason_id', mason_id)
            .order('user_id', { ascending: true })
            .range(from, to)
        )
        recipientIds = followerRows
          .map((r: any) => String(r.user_id || ''))
          .filter(Boolean)
      } else {
        if (!isCallerStaff) {
          throw new Error('Forbidden: Staff clearance required for community-wide broadcast notifications')
        }
        const { data: activeProfs } = await selectSpokeProfilesViaGateway(gameDb, {
          excludeBanned: true,
          limit: 10000,
        })
        recipientIds = (activeProfs || [])
          .map((r: any) => String(r.id || ''))
          .filter(Boolean)
      }

      const uniqueRecipients = Array.from(new Set(recipientIds)).filter(
        (uid) => !exclude_self || uid !== v_user_id
      )

      let insertedCount = 0
      const CHUNK_SIZE = 1000
      for (let i = 0; i < uniqueRecipients.length; i += CHUNK_SIZE) {
        const batch = uniqueRecipients.slice(i, i + CHUNK_SIZE).map((uid) => ({
          user_id: uid,
          actor_id: v_user_id,
          type: String(type),
          reference_id: reference_id || null,
          message: cleanMsg,
          is_read: false,
        }))
        const { error: insErr } = await gameDb.from('notifications').insert(batch)
        if (insErr) throw insErr
        insertedCount += batch.length
      }

      resultData = { success: true, dispatched: insertedCount }
      break;
    }
    case 'bulk_ingest_vault_mods': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const canBulkIngest = isCallerStaff || (await getIsCallerVerifiedMason())
      if (!canBulkIngest) {
        throw new Error('Forbidden: Verified Creator or Staff clearance required for bulk registry ingestion')
      }
      const items = Array.isArray(payload?.items) ? payload.items : []
      if (items.length === 0) {
        resultData = { success: true, processed: 0 }
        break
      }
      const { data: rpcRes, error: rpcErr } = await gameDb.rpc('bulk_ingest_vault_mods', {
        p_items: items,
      })
      if (rpcErr) throw rpcErr
      resultData = rpcRes
      break;
    }
    case 'upsert_cloud_file': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const { target_table, payload_data } = payload || {}
      const cleanTable = String(target_table || '').trim().toLowerCase()

      if (!cleanTable || !payload_data) {
        throw new Error('Missing target_table or payload_data')
      }

      const restrictedTables = ['profiles', 'auth.users', 'hardware_bans']
      if (restrictedTables.includes(cleanTable)) {
        throw new Error('Forbidden table target')
      }

      if (cleanTable === 'mason_signing_keys') {
        throw new Error(
          'Forbidden: Creator Ed25519 signing keys form an immutable lineage audit ledger and can only be revoked via FIDO2 key rotation.'
        )
      }
      if (STAFF_ONLY_TABLES.has(cleanTable)) {
        if (!isCallerStaff) {
          throw new Error(`Forbidden: Insufficient permissions to modify ${cleanTable}`)
        }
      } else if (CREATOR_OR_STAFF_TABLES.has(cleanTable)) {
        if (cleanTable === 'masons') {
          if (!isCallerCreatorOrStaff) {
            throw new Error(`Forbidden: Creator or Staff role required to modify ${cleanTable}`)
          }
        } else if (!isCallerStaff && !(await getIsCallerVerifiedMason())) {
          throw new Error(`Forbidden: Verified Creator or Staff clearance required to modify ${cleanTable}`)
        }
      } else if (!CITIZEN_TABLES.has(cleanTable)) {
        throw new Error(`Forbidden: Table ${cleanTable} is not in the allowed gateway registry`)
      }

      if (cleanTable === 'mason_signing_keys') {
        throw new Error(
          'Forbidden: Creator Ed25519 signing keys can only be enrolled or rotated via FIDO2-attested key ceremonies.'
        )
      }

      if (
        !isCallerStaff &&
        (hubCloudPublishingRevoked || Boolean(callerSpokeProfile?.cloud_publishing_revoked)) &&
        [
          'mods',
          'mod_versions',
          'collections',
          'collection_members',
          'nexus_assets',
          'mason_posts',
          'blueprints',
        ].includes(cleanTable)
      ) {
        throw new Error(
          'Forbidden: Cloud publishing privileges have been revoked under the Sanctuary OS Repeat Infringer Policy (17 U.S.C. § 512(i)).'
        )
      }

      const isArrayInput = Array.isArray(payload_data)
      const rawRows = (isArrayInput ? payload_data : [payload_data]).map((r) =>
        normalizeSpokeTableRow(cleanTable, r)
      )

      if (isCallerStaff) {
        assertSpokeStaffMutationScope({
          table: cleanTable,
          callerSpokeRole,
          callerRoleScopes,
          isFoundryTestNodeKeeper,
          isOversightOnlyStaff,
          isArchitectOnlyStaff,
          values: rawRows[0],
        })
      }

      // Architects flagging FCL Tier 1-4 on mods/collections always route to Oversight Compliance as 'pending'
      if (isArchitectOnlyStaff && (cleanTable === 'mods' || cleanTable === 'collections')) {
        for (const row of rawRows) {
          if (row && typeof row === 'object' && Number(row.compliance_tier || 0) >= 1) {
            row.compliance_tier = Math.min(4, Math.max(1, Math.round(Number(row.compliance_tier))))
            row.status = 'pending'
          }
        }
      }

      // Oversight cannot link/unlink Mason entities belonging to Wayfinder/Oversight/Admin accounts
      if (isOversightOnlyStaff && cleanTable === 'masons') {
        for (const row of rawRows) {
          if (!row || typeof row !== 'object') continue
          if (row.profile_id) {
            const { data: targetProf } = await gameDb
              .from('profiles')
              .select('role')
              .eq('id', row.profile_id)
              .maybeSingle()
            if (targetProf && ['wayfinder', 'oversight', 'admin'].includes(String(targetProf.role || '').toLowerCase())) {
              throw new Error('Forbidden: Oversight cannot link Creators to Wayfinder or Oversight accounts')
            }
          }
          if (row.id) {
            const { data: exMason } = await gameDb
              .from('masons')
              .select('profile_id')
              .eq('id', row.id)
              .maybeSingle()
            if (exMason?.profile_id) {
              const { data: exProf } = await gameDb
                .from('profiles')
                .select('role')
                .eq('id', exMason.profile_id)
                .maybeSingle()
              if (exProf && ['wayfinder', 'oversight', 'admin'].includes(String(exProf.role || '').toLowerCase())) {
                throw new Error('Forbidden: Oversight cannot modify Creator records owned by Wayfinder or Oversight')
              }
            }
          }
        }
      }

      // Strict row-ownership & anti-IDOR enforcement for non-staff callers
      if (!isCallerStaff) {
        const ownedMasons =
          cleanTable === 'masons' ||
            cleanTable === 'mason_posts' ||
            cleanTable === 'collections' ||
            cleanTable === 'collection_members' ||
            cleanTable === 'blueprints' ||
            cleanTable === 'mods'
            ? await getCallerOwnedMasonIds()
            : new Set<string>()

        for (const row of rawRows) {
          if (!row || typeof row !== 'object') {
            throw new Error('Invalid payload row')
          }

          if (cleanTable === 'audit_logs') {
            row.actor_id = v_user_id
            delete row.id
          } else if (cleanTable === 'mason_post_comments') {
            throw new Error(
              'Forbidden: Public post comment threads are disabled across Sanctuary OS. Submit a Support Ticket linked to an approved Tier 0 artifact to contact a creator.'
            )
          } else if (cleanTable === 'mason_post_views') {
            // Zero-PII Telemetry: never bind a persistent user_id to post view counters
            row.user_id = null
            delete row.id
          } else if (cleanTable === 'mason_followers') {
            row.user_id = v_user_id
          } else if (
            cleanTable === 'mason_post_likes' ||
            cleanTable === 'dispatch_poll_votes'
          ) {
            row.user_id = v_user_id
            if (row.id) {
              let verifiedState: string | null = null
              try {
                const rpcChk = await gameDb.rpc('gateway_verify_social_row_owner', {
                  p_table: cleanTable,
                  p_row_id: row.id,
                  p_user_id: v_user_id,
                })
                if (!rpcChk.error && typeof rpcChk.data === 'string') {
                  verifiedState = rpcChk.data
                }
              } catch {}
              if (verifiedState === 'other') {
                throw new Error(`Forbidden: Cannot modify another citizen record in ${cleanTable}`)
              }
              if (verifiedState === null) {
                const { data: ex } = await gameDb
                  .from(cleanTable)
                  .select('user_id')
                  .eq('id', row.id)
                  .maybeSingle()
                if (ex && ex.user_id !== v_user_id) {
                  throw new Error(`Forbidden: Cannot modify another citizen record in ${cleanTable}`)
                }
              }
            }
          } else if (cleanTable === 'blueprints') {
            if (row.mason_id && row.mason_id !== v_user_id && !ownedMasons.has(String(row.mason_id))) {
              throw new Error('Forbidden: Blueprint mason_id must belong to caller')
            }
            if (!row.mason_id) {
              row.mason_id = v_user_id
            }
            if (row.id) {
              const { data: ex } = await gameDb
                .from('blueprints')
                .select('mason_id')
                .eq('id', row.id)
                .maybeSingle()
              if (ex && ex.mason_id !== v_user_id && !ownedMasons.has(String(ex.mason_id))) {
                throw new Error('Forbidden: Cannot overwrite another citizen Blueprint')
              }
            }
            if (row.code) {
              const { data: exByCode } = await gameDb
                .from('blueprints')
                .select('id, mason_id')
                .eq('code', row.code)
                .maybeSingle()
              if (exByCode && exByCode.mason_id !== v_user_id && !ownedMasons.has(String(exByCode.mason_id))) {
                throw new Error('Forbidden: Blueprint code belongs to another citizen')
              }
            }
          } else if (cleanTable === 'nexus_assets') {
            const isVerifiedMason = await getIsCallerVerifiedMason()
            if (!isVerifiedMason) {
              throw new Error('Forbidden: Verified Creator status is required to publish or update Nexus assets')
            }
            row.author_id = v_user_id
            delete row.is_community_default
            if (row.id) {
              const { data: ex } = await gameDb
                .from('nexus_assets')
                .select('author_id')
                .eq('id', row.id)
                .maybeSingle()
              if (ex && ex.author_id && ex.author_id !== v_user_id) {
                throw new Error('Forbidden: Cannot overwrite another citizen Nexus asset')
              }
            }
          } else if (cleanTable === 'sanctuary_tickets') {
            row.author_id = (row.author_id === null || row.metadata?.is_anonymous === true) ? null : v_user_id
            delete row.assigned_to
            if (row.id) {
              const { data: ex } = await gameDb
                .from('sanctuary_tickets')
                .select('author_id')
                .eq('id', row.id)
                .maybeSingle()
              if (ex && ex.author_id && ex.author_id !== v_user_id) {
                throw new Error('Forbidden: Cannot modify another citizen ticket')
              }
            }
          } else if (
            cleanTable === 'content_flags' ||
            cleanTable === 'nexus_reports' ||
            cleanTable === 'blueprint_reports'
          ) {
            row.reporter_id = null
            if ('reporter_name' in row || cleanTable !== 'content_flags') {
              row.reporter_name = 'Anonymous'
            }
            delete row.resolved_by
            delete row.resolution_note
            if (row.id) {
              const { data: ex } = await gameDb
                .from(cleanTable)
                .select('reporter_id')
                .eq('id', row.id)
                .maybeSingle()
              if (ex && ex.reporter_id && ex.reporter_id !== v_user_id) {
                throw new Error(`Forbidden: Cannot overwrite another report in ${cleanTable}`)
              }
            }
          } else if (cleanTable === 'scout_suggestions') {
            sanitizeScoutWriteRow(row, false)
          } else if (cleanTable === 'notifications') {
            if (row.user_id && String(row.user_id) !== v_user_id) {
              throw new Error('Forbidden: Cannot create notification for another citizen')
            }
            row.user_id = v_user_id
            row.actor_id = v_user_id
            if (row.id) {
              const { data: ex } = await gameDb
                .from('notifications')
                .select('user_id, actor_id')
                .eq('id', row.id)
                .maybeSingle()
              if (ex && ex.user_id !== v_user_id && ex.actor_id !== v_user_id) {
                throw new Error('Forbidden: Cannot overwrite another citizen notification')
              }
            }
          } else if (cleanTable === 'citizen_staging_queue') {
            if (!row.user_token || String(row.user_token).length < 16) {
              throw new Error('Invalid staging token')
            }
            const callerOwnerTag = await getCallerStagingOwnerTag()
            const allowedOwnerTags = getCallerStagingOwnerTags
              ? await getCallerStagingOwnerTags()
              : new Set([callerOwnerTag])
            if (row.id) {
              const { data: ex } = await gameDb
                .from('citizen_staging_queue')
                .select('user_token, owner_tag')
                .eq('id', row.id)
                .maybeSingle()
              if (
                ex &&
                (ex.user_token !== row.user_token ||
                  (ex.owner_tag && !allowedOwnerTags.has(String(ex.owner_tag))))
              ) {
                throw new Error('Forbidden: Staging queue ownership mismatch')
              }
            }
            row.owner_tag = callerOwnerTag
          } else if (cleanTable === 'masons') {
            delete row.is_verified
            delete row.followers_count
            if (row.id) {
              if (!ownedMasons.has(String(row.id))) {
                throw new Error('Forbidden: You can only update your own Creator profile')
              }
            }
            row.profile_id = v_user_id
          } else if (cleanTable === 'mason_posts' || cleanTable === 'collections') {
            const isVerifiedMason = await getIsCallerVerifiedMason()
            if (!isVerifiedMason) {
              throw new Error(
                cleanTable === 'mason_posts'
                  ? 'Forbidden: Verified Creator status is required to publish or update Comm-Link dispatches'
                  : 'Forbidden: Verified Creator status is required to publish or update Nexus collections'
              )
            }
            if (!row.mason_id || !ownedMasons.has(String(row.mason_id))) {
              throw new Error(`Forbidden: ${cleanTable} mason_id must belong to your Creator profile`)
            }
            if (cleanTable === 'collections') {
              delete row.is_official
            }
            if (row.id) {
              const { data: ex } = await gameDb
                .from(cleanTable)
                .select('mason_id')
                .eq('id', row.id)
                .maybeSingle()
              if (ex && !ownedMasons.has(String(ex.mason_id))) {
                throw new Error(`Forbidden: Cannot overwrite another Creator record in ${cleanTable}`)
              }
            }
          } else if (cleanTable === 'collection_members') {
            await assertOwnedCollectionSetId(row.set_id)
            if (row.id) {
              const { data: exMember } = await gameDb
                .from('collection_members')
                .select('set_id')
                .eq('id', row.id)
                .maybeSingle()
              if (exMember?.set_id && String(exMember.set_id) !== String(row.set_id)) {
                await assertOwnedCollectionSetId(exMember.set_id)
              }
            }
          } else if (cleanTable === 'mods') {
            if (row.highlander_group_id !== undefined && !(await getIsCallerVerifiedMason())) {
              delete row.highlander_group_id
            }
            if (row.id) {
              const { data: exMod } = await gameDb
                .from('mods')
                .select('mason_id, lineage_root_pubkey, genesis_dna_hash')
                .eq('id', row.id)
                .maybeSingle()
              if (exMod?.mason_id && !ownedMasons.has(String(exMod.mason_id))) {
                const { data: ownerMason } = await gameDb
                  .from('masons')
                  .select('profile_id')
                  .eq('id', exMod.mason_id)
                  .maybeSingle()
                if (ownerMason?.profile_id && ownerMason.profile_id !== v_user_id) {
                  throw new Error('Forbidden: Cannot overwrite an artifact owned by another claimed Creator')
                }
              }
              if (exMod?.lineage_root_pubkey) {
                if (
                  row.lineage_root_pubkey &&
                  String(row.lineage_root_pubkey).trim() !== String(exMod.lineage_root_pubkey).trim()
                ) {
                  const targetMason = String(exMod.mason_id || row.mason_id || '')
                  const { data: activeKey } = await gameDb
                    .from('mason_signing_keys')
                    .select('id')
                    .eq('mason_id', targetMason)
                    .eq('public_key_b64', String(row.lineage_root_pubkey).trim())
                    .is('revoked_at', null)
                    .maybeSingle()
                  if (!activeKey) {
                    throw new Error(
                      'Forbidden: Mod lineage_root_pubkey is cryptographically pinned and can only rotate to an active FIDO2-attested signing key.'
                    )
                  }
                }
              }
              if (exMod?.genesis_dna_hash && row.genesis_dna_hash && row.genesis_dna_hash !== exMod.genesis_dna_hash) {
                row.genesis_dna_hash = exMod.genesis_dna_hash
              }
            }
          } else if (
            cleanTable === 'mod_versions' ||
            cleanTable === 'mod_bundles' ||
            cleanTable === 'mod_dependencies' ||
            cleanTable === 'mod_relationships' ||
            cleanTable === 'version_dependencies' ||
            cleanTable === 'community_groups' ||
            cleanTable === 'community_group_members' ||
            cleanTable === 'logical_conflicts' ||
            cleanTable === 'homestead_workbench_templates'
          ) {
            await assertOwnedCreatorChildRow(cleanTable, row, false)
          }
          await enforceArchitectSubmissionCompliance(gameDb, cleanTable, row, false)
          if (cleanTable === 'scout_suggestions' && row.dna_hash && v_user_id) {
            const dedup = await bindBlindScoutDedupToWriteRow({
              gameDb,
              spokeId: String(game?.id || game?.schema_id || 'default'),
              row,
              userId: v_user_id,
            })
            if (dedup.existingPendingId) {
              row.id = dedup.existingPendingId
            }
          }
        }
      } else {
        for (const row of rawRows) {
          if (cleanTable === 'mason_post_views' && row && typeof row === 'object') {
            row.user_id = null
            delete row.id
          }
          if (cleanTable === 'scout_suggestions') {
            sanitizeScoutWriteRow(row, true)
          }
          await enforceArchitectSubmissionCompliance(gameDb, cleanTable, row, true)
        }
      }

      let prevModsById = new Map<string, any>()
      if (cleanTable === 'mods') {
        const complianceModIds = rawRows
          .filter(
            (r: any) =>
              r &&
              typeof r === 'object' &&
              r.id &&
              UUID_REGEX.test(String(r.id)) &&
              (r.compliance_tier !== undefined || r.status !== undefined)
          )
          .map((r: any) => String(r.id))
        if (complianceModIds.length > 0) {
          const { data: prevMods } = await gameDb
            .from('mods')
            .select('id, name, master_author, mason_id, compliance_tier, status, status_reason')
            .in('id', complianceModIds)
          for (const pm of prevMods || []) {
            if (pm?.id) prevModsById.set(String(pm.id), pm)
          }
        }
      }

      let currentPayload: any = isArrayInput ? rawRows : rawRows[0]
      let data: any = null
      let error: any = null

      const isSingleById =
        !Array.isArray(currentPayload) &&
        currentPayload &&
        typeof currentPayload === 'object' &&
        currentPayload.id !== undefined &&
        currentPayload.id !== null &&
        String(currentPayload.id).trim() !== ''

      const safeReturnCols =
        cleanTable === 'profiles'
          ? 'id, username, role, role_scopes'
          : cleanTable === 'mason_followers'
            ? 'mason_id'
            : cleanTable === 'mason_post_likes'
              ? 'id, post_id'
              : cleanTable === 'dispatch_poll_votes'
                ? 'id, broadcast_id, poll_id, option_id'
                : '*'

      if (isSingleById) {
        const targetId = currentPayload.id
        const patchFields: Record<string, any> = { ...currentPayload }
        delete patchFields.id

        if (Object.keys(patchFields).length > 0) {
          for (let attempt = 0; attempt < 6; attempt++) {
            const updRes = await gameDb
              .from(cleanTable)
              .update(patchFields)
              .eq('id', targetId)
              .select(safeReturnCols)
            if (!updRes.error) {
              if (Array.isArray(updRes.data) && updRes.data.length > 0) {
                data = updRes.data
                error = null
              }
              break
            }
            const missingColMatch = String(updRes.error.message || '').match(
              /Could not find the '([^']+)' column/i
            )
            const missingCol = missingColMatch?.[1]
            if (
              missingCol &&
              Object.prototype.hasOwnProperty.call(patchFields, missingCol)
            ) {
              if (
                missingCol === 'image_url' &&
                patchFields.image_url &&
                typeof patchFields.content === 'string'
              ) {
                patchFields.content =
                  `[IMG:${patchFields.image_url}]\n\n` + patchFields.content
              }
              delete patchFields[missingCol]
              delete currentPayload[missingCol]
              if (Object.keys(patchFields).length === 0) break
              continue
            }
            error = updRes.error
            break
          }
        }
      }

      if (!data && !error) {
        if (
          cleanTable === 'mods' &&
          !Array.isArray(currentPayload) &&
          currentPayload &&
          typeof currentPayload === 'object' &&
          !currentPayload.slug &&
          currentPayload.name
        ) {
          const slugBase =
            String(currentPayload.name)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '') || 'artifact'
          const idSuffix = currentPayload.id
            ? String(currentPayload.id).slice(0, 8)
            : crypto.randomUUID().slice(0, 8)
          currentPayload = { ...currentPayload, slug: `${slugBase}-${idSuffix}` }
        }

        for (let attempt = 0; attempt < 6; attempt++) {
          const res = await gameDb
            .from(cleanTable)
            .upsert(currentPayload)
            .select(safeReturnCols)
          data = res.data
          error = res.error
          if (!error) break
          if (error.code === '23503' && cleanTable === 'audit_logs') {
            if (Array.isArray(currentPayload)) {
              currentPayload = currentPayload.map((r) =>
                r && typeof r === 'object' ? { ...r, actor_id: null } : r
              )
            } else if (currentPayload && typeof currentPayload === 'object') {
              currentPayload = { ...currentPayload, actor_id: null }
            }
            continue
          }
          const missingColMatch = String(error.message || '').match(/Could not find the '([^']+)' column/i)
          const missingCol = missingColMatch?.[1]
          if (missingCol) {
            if (Array.isArray(currentPayload)) {
              currentPayload = currentPayload.map((row) => {
                if (row && typeof row === 'object') {
                  const next = { ...row }
                  delete next[missingCol]
                  return next
                }
                return row
              })
              continue
            } else if (currentPayload && typeof currentPayload === 'object' && Object.prototype.hasOwnProperty.call(currentPayload, missingCol)) {
              if (missingCol === 'image_url' && currentPayload.image_url && typeof currentPayload.content === 'string') {
                currentPayload.content = `[IMG:${currentPayload.image_url}]\n\n` + currentPayload.content
              }
              delete currentPayload[missingCol]
              continue
            }
          }
          break
        }
      }

      if (error) {
        if (error.code === '23505' && cleanTable === 'mason_post_views') {
          resultData = [payload_data]
        } else if (
          error.code === '23505' &&
          cleanTable === 'scout_suggestions' &&
          !Array.isArray(currentPayload) &&
          currentPayload?.dna_hash &&
          currentPayload?.dedup_blind_tag
        ) {
          const patchFields = { ...currentPayload }
          delete patchFields.id
          const raceUpd = await gameDb
            .from('scout_suggestions')
            .update(patchFields)
            .eq('dna_hash', currentPayload.dna_hash)
            .eq('dedup_blind_tag', currentPayload.dedup_blind_tag)
            .eq('status', 'pending')
            .select()
          if (raceUpd.error) throw raceUpd.error
          resultData = stripScoutIdentityFields(raceUpd.data)
        } else {
          throw error
        }
      } else {
        resultData = cleanTable === 'scout_suggestions' ? stripScoutIdentityFields(data) : data
        if (cleanTable === 'mods' && Array.isArray(data)) {
          for (const savedMod of data) {
            if (!savedMod?.id) continue
            const prevMod = prevModsById.get(String(savedMod.id)) || null
            await notifyLinkedMasonOnComplianceChange({
              gameDb,
              prevMod,
              nextMod: savedMod,
              actorUserId: v_user_id,
              isStaffDecision: isCallerStaff && !isArchitectOnlyStaff,
            })

            const prevTier = prevMod ? Number(prevMod.compliance_tier ?? 0) : 0
            const nextTier = Number(savedMod.compliance_tier ?? 0)
            const prevPending = ['pending', 'under_review', 'unverified'].includes(
              String(prevMod?.status || '').toLowerCase()
            )
            const nextPending = ['pending', 'under_review', 'unverified'].includes(
              String(savedMod.status || '').toLowerCase()
            )
            const complianceChanged =
              (!prevMod && nextTier >= 1) ||
              prevTier !== nextTier ||
              (nextTier >= 1 && prevPending && !nextPending)

            if (complianceChanged && nextTier !== 7) {
              const hubAction =
                nextTier === 0
                  ? `Cleared Compliance Flag (Tier 0): ${savedMod.name || savedMod.id}`
                  : nextPending
                    ? `Queued Pending Compliance Flag (Tier ${nextTier}): ${savedMod.name || savedMod.id}`
                    : `Enforced Compliance Classification (Tier ${nextTier}): ${savedMod.name || savedMod.id}`
              await writeSafeAuditLog(supabaseAdmin, {
                action: hubAction,
                target_table: 'mods',
                target_name: String(savedMod.name || savedMod.id),
                actor_id: hubUserId,
                game_name: game?.name || game?.schema_id || 'Partner Spoke',
                reason: String(savedMod.status_reason || hubAction).slice(0, 500),
                changes: {
                  compliance_tier: { from: prevTier, to: nextTier },
                  status: { from: prevMod?.status || 'unindexed', to: savedMod.status },
                },
              })
            }
          }
        }
      }
      break;
    }
    case 'delete_cloud_file': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const { target_table, id_value } = payload || {}
      const cleanTable = String(target_table || '').trim().toLowerCase()

      if (!cleanTable || id_value === undefined || id_value === null) {
        throw new Error('Missing target_table or id_value')
      }

      const restrictedTables = ['profiles', 'auth.users', 'audit_logs', 'hardware_bans']
      if (restrictedTables.includes(cleanTable)) {
        throw new Error('Forbidden table target')
      }

      if (cleanTable === 'mason_signing_keys') {
        throw new Error(
          'Forbidden: Creator Ed25519 signing keys form an immutable lineage audit ledger and can only be revoked via FIDO2 key rotation.'
        )
      }
      if (STAFF_ONLY_TABLES.has(cleanTable)) {
        if (!isCallerStaff) {
          throw new Error(`Forbidden: Staff role required to delete from ${cleanTable}`)
        }
        assertSpokeStaffMutationScope({
          table: cleanTable,
          callerSpokeRole,
          callerRoleScopes,
          isFoundryTestNodeKeeper,
          isOversightOnlyStaff,
          isArchitectOnlyStaff,
        })
      } else if (CREATOR_OR_STAFF_TABLES.has(cleanTable)) {
        if (
          cleanTable === 'masons' ||
          cleanTable === 'mason_posts' ||
          cleanTable === 'collections' ||
          cleanTable === 'collection_members'
        ) {
          if (!isCallerCreatorOrStaff) {
            throw new Error(`Forbidden: Creator or Staff role required to delete from ${cleanTable}`)
          }
          if (!isCallerStaff) {
            const ownedMasons = await getCallerOwnedMasonIds()
            if (cleanTable === 'masons') {
              if (!ownedMasons.has(String(id_value))) {
                throw new Error('Forbidden: You can only delete your own Creator profile')
              }
            } else if (cleanTable === 'collection_members') {
              const { data: exMember } = await gameDb
                .from('collection_members')
                .select('set_id')
                .eq('id', id_value)
                .maybeSingle()
              const { data: exCol } = exMember?.set_id
                ? await gameDb
                  .from('collections')
                  .select('mason_id')
                  .eq('id', exMember.set_id)
                  .maybeSingle()
                : { data: null }
              if (!exMember?.set_id || !exCol || !ownedMasons.has(String(exCol.mason_id))) {
                throw new Error('Forbidden: You can only delete members of your own collections')
              }
            } else {
              const { data: ex } = await gameDb
                .from(cleanTable)
                .select('mason_id')
                .eq('id', id_value)
                .maybeSingle()
              if (!ex || !ownedMasons.has(String(ex.mason_id))) {
                throw new Error(`Forbidden: You can only delete your own records in ${cleanTable}`)
              }
            }
          }
        } else if (!isCallerStaff) {
          if (!(await getIsCallerVerifiedMason())) {
            throw new Error(`Forbidden: Verified Creator or Staff clearance required to delete from ${cleanTable}`)
          }
          if (cleanTable === 'mods') {
            throw new Error('Forbidden: Creators cannot delete cloud registry artifacts directly')
          }
          if (
            cleanTable === 'logical_conflicts' ||
            cleanTable === 'community_groups' ||
            cleanTable === 'community_group_members' ||
            cleanTable === 'homestead_workbench_templates'
          ) {
            throw new Error('Forbidden: Staff clearance required to modify shared conflict/group matrix')
          }
          const ownedMods = await getCallerOwnedModIds()
          if (cleanTable === 'mod_versions') {
            const { data: exVer } = await gameDb.from('mod_versions').select('mod_id').eq('id', id_value).maybeSingle()
            if (!exVer?.mod_id || !ownedMods.has(String(exVer.mod_id))) {
              throw new Error('Forbidden: You can only delete versions of your own artifacts')
            }
          } else if (cleanTable === 'mod_bundles') {
            const { data: exB } = await gameDb.from('mod_bundles').select('primary_id').eq('id', id_value).maybeSingle()
            if (!exB?.primary_id || !ownedMods.has(String(exB.primary_id))) {
              throw new Error('Forbidden: You can only delete bundles of your own artifacts')
            }
          } else if (cleanTable === 'mod_dependencies' || cleanTable === 'mod_relationships') {
            const { data: exRel } = await gameDb.from(cleanTable).select('parent_id').eq('id', id_value).maybeSingle()
            if (!exRel?.parent_id || !ownedMods.has(String(exRel.parent_id))) {
              throw new Error(`Forbidden: You can only delete ${cleanTable} of your own artifacts`)
            }
          } else if (cleanTable === 'version_dependencies') {
            const { data: exVd } = await gameDb.from('version_dependencies').select('parent_hash').eq('id', id_value).maybeSingle()
            const { data: exVer } = exVd?.parent_hash
              ? await gameDb.from('mod_versions').select('mod_id').eq('dna_hash', exVd.parent_hash).maybeSingle()
              : { data: null }
            if (!exVer?.mod_id || !ownedMods.has(String(exVer.mod_id))) {
              throw new Error('Forbidden: You can only delete version_dependencies of your own artifacts')
            }
          } else {
            throw new Error(`Forbidden: Staff role required to delete from ${cleanTable}`)
          }
        }
      } else if (CITIZEN_TABLES.has(cleanTable)) {
        if (!isCallerStaff) {
          const ownerColumnMap: Record<string, string> = {
            mason_followers: 'user_id',
            mason_post_comments: 'author_id',
            mason_post_likes: 'user_id',
            dispatch_poll_votes: 'user_id',
            blueprints: 'mason_id',
            nexus_assets: 'author_id',
            sanctuary_tickets: 'author_id',
            notifications: 'user_id',
          }
          const ownerCol = ownerColumnMap[cleanTable]
          if (ownerCol) {
            if (cleanTable === 'mason_post_likes' || cleanTable === 'dispatch_poll_votes') {
              let verifiedState: string | null = null
              try {
                const rpcChk = await gameDb.rpc('gateway_verify_social_row_owner', {
                  p_table: cleanTable,
                  p_row_id: id_value,
                  p_user_id: v_user_id,
                })
                if (!rpcChk.error && typeof rpcChk.data === 'string') {
                  verifiedState = rpcChk.data
                }
              } catch {}
              if (verifiedState !== null) {
                if (verifiedState !== 'owned') {
                  throw new Error(`Forbidden: You can only delete your own records in ${cleanTable}`)
                }
              } else {
                const { data: existingRow } = await gameDb
                  .from(cleanTable)
                  .select(ownerCol)
                  .eq('id', id_value)
                  .maybeSingle()
                if (!existingRow || existingRow?.[ownerCol] !== v_user_id) {
                  throw new Error(`Forbidden: You can only delete your own records in ${cleanTable}`)
                }
              }
            } else {
              const { data: existingRow } = await gameDb
                .from(cleanTable)
                .select(ownerCol)
                .eq('id', id_value)
                .maybeSingle()
              const ownedMasons = cleanTable === 'blueprints' ? await getCallerOwnedMasonIds() : new Set<string>()
              const rowOwner = existingRow?.[ownerCol]
              const isOwned =
                rowOwner === v_user_id ||
                (cleanTable === 'blueprints' && rowOwner && ownedMasons.has(String(rowOwner)))
              if (!existingRow || !isOwned) {
                throw new Error(`Forbidden: You can only delete your own records in ${cleanTable}`)
              }
            }
          } else if (cleanTable === 'citizen_staging_queue') {
            const callerOwnerTag = await getCallerStagingOwnerTag()
            const allowedOwnerTags = getCallerStagingOwnerTags
              ? await getCallerStagingOwnerTags()
              : new Set([callerOwnerTag])
            const { data: exRow } = await gameDb
              .from('citizen_staging_queue')
              .select('id, owner_tag')
              .eq('id', id_value)
              .maybeSingle()
            if (!exRow || (exRow.owner_tag && !allowedOwnerTags.has(String(exRow.owner_tag)))) {
              throw new Error('Forbidden: Staging queue ownership mismatch')
            }
          } else {
            throw new Error(`Forbidden: Staff role required to delete from ${cleanTable}`)
          }
        }
      } else {
        throw new Error(`Forbidden: Table ${cleanTable} is not in the allowed gateway registry`)
      }

      const { error } = await gameDb
        .from(cleanTable)
        .delete()
        .eq('id', id_value)

      if (error) throw error
      resultData = { success: true }
      break;
    }
    case 'fetch_notifications': {
      const { data, error } = await gameDb
        .from('notifications')
        .select('*')
        .eq('user_id', v_user_id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      resultData = data;
      break;
    }
    case 'mark_notifications_read': {
      const { notification_id } = payload || {};
      let query = gameDb.from('notifications').update({ is_read: true }).eq('user_id', v_user_id);
      if (notification_id) {
        query = query.eq('id', notification_id);
      }
      const { error } = await query;
      if (error) throw error;
      resultData = { success: true };
      break;
    }
    case 'mark_all_notifications_read': {
      const { error } = await gameDb
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', v_user_id);
      if (error) throw error;
      resultData = { success: true };
      break;
    }
    case 'delete_notifications': {
      const { notification_id } = payload || {};
      let query = gameDb.from('notifications').delete().eq('user_id', v_user_id);
      if (notification_id) {
        query = query.eq('id', notification_id);
      }
      const { error } = await query;
      if (error) throw error;
      resultData = { success: true };
      break;
    }
    case 'delete_all_notifications': {
      const { error } = await gameDb
        .from('notifications')
        .delete()
        .eq('user_id', v_user_id);
      if (error) throw error;
      resultData = { success: true };
      break;
    }
    case 'wayfinder_update_spoke_donations': {
      // Strictly isolated to the Spoke's own Wayfinder — Hub Keepers cannot view or alter Spoke donation configs
      if (callerSpokeRole !== 'wayfinder') {
        throw new Error('Forbidden: Only the Spoke Wayfinder can manage Spoke donation settings.')
      }
      const cleanDonUrl = typeof payload?.donation_url === 'string' ? payload.donation_url.trim() : ''
      const rawProc = typeof payload?.payment_processor === 'string' ? payload.payment_processor.trim().toUpperCase() : 'STRIPE'
      const cleanProc = rawProc === 'SANDBOX' || !rawProc ? 'STRIPE' : rawProc
      const goalCents = Math.max(0, Math.round(Number(payload?.monthly_goal_cents) || 0))
      const coveredCents = Math.max(0, Math.round(Number(payload?.monthly_covered_cents) || 0))

      const { error: updateDonErr } = await supabaseAdmin
        .from('sanctuary_games')
        .update({
          donation_url: cleanDonUrl || null,
          payment_processor: cleanProc,
        })
        .eq('id', game.id)
      if (updateDonErr) throw updateDonErr

      const schemaKey = String(game.schema_id || game.id || 'default').toLowerCase()
      const broadcastTitle = `SPOKE_DONATION_${schemaKey.toUpperCase()}`
      const payloadStr = JSON.stringify({
        schema_id: schemaKey,
        game_id: game.id,
        donation_url: cleanDonUrl,
        payment_processor: cleanProc,
        monthly_goal_cents: goalCents,
        monthly_covered_cents: coveredCents,
        spoke_cost_breakdown: payload?.spoke_cost_breakdown,
        updated_at: new Date().toISOString(),
      })

      const { data: existingBroadcast } = await supabaseAdmin
        .from('keeper_system_broadcasts')
        .select('id')
        .eq('category', 'SpokeDonationConfig')
        .eq('title', broadcastTitle)
        .limit(1)
        .maybeSingle()

      if (existingBroadcast?.id) {
        await supabaseAdmin
          .from('keeper_system_broadcasts')
          .update({
            description: payloadStr,
            message: payloadStr,
            target_audience: 'Internal_Pipeline',
            is_active: true,
          })
          .eq('id', existingBroadcast.id)
      } else {
        await supabaseAdmin.from('keeper_system_broadcasts').insert([
          {
            title: broadcastTitle,
            category: 'SpokeDonationConfig',
            description: payloadStr,
            message: payloadStr,
            target_audience: 'Internal_Pipeline',
            is_active: true,
            is_pinned: false,
          },
        ])
      }

      try {
        await gameDb.from('audit_logs').insert({
          action: 'Updated Spoke Donation Settings',
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: v_user_id,
          reason: `Payment processor: ${cleanProc}`,
        })
      } catch (e) {
        console.warn('Spoke audit log warning on donation update:', e)
      }

      invalidateSpokeGameConfigCache()
      resultData = {
        success: true,
        donation_url: cleanDonUrl || null,
        payment_processor: cleanProc,
      }
      break;
    }
    case 'get_spoke_credential_status': {
      if (hubRole !== 'keeper' && !isFoundryTestNodeKeeper && callerSpokeRole !== 'wayfinder') {
        throw new Error('Forbidden: Only the Spoke Wayfinder or a Keeper can inspect credential status')
      }
      resultData = {
        has_credential: true,
        credential_kind: resolvedCredentialKind,
        key_version: resolvedKeyVersion,
        key_fingerprint: resolvedKeyFingerprint,
        rotated_at: resolvedRotatedAt,
      }
      break;
    }
    case 'rotate_spoke_gateway_token': {
      if (hubRole !== 'keeper' && !isFoundryTestNodeKeeper && callerSpokeRole !== 'wayfinder') {
        throw new Error('Forbidden: Only the Spoke Wayfinder or a Keeper can rotate the Spoke Gateway Token')
      }
      if (!game.supabase_anon_key) {
        throw new Error('Spoke supabase_anon_key must be configured before minting a scoped Gateway Token')
      }
      const { data: mintData, error: mintErr } = await gameDb.rpc('mint_spoke_gateway_token', {
        p_label: 'Hub Gateway Uplink',
        p_grace_seconds: 60,
      })
      if (mintErr || !mintData?.token) {
        throw new Error('Failed to mint new Spoke Gateway Token: ' + (mintErr?.message || 'Empty response — apply latest schema.sql on Spoke first'))
      }
      const newToken = String(mintData.token).trim()
      const verifyClient = createSpokeClient(game.supabase_url, game.supabase_anon_key, newToken)
      await verifySpokeCredentialHandshake(verifyClient, 'spoke_gateway')

      const { envelope, keyVersion } = await sealSpokeEnvelope(newToken, {
        gameId: String(game.id),
        schemaId: String(game.schema_id || ''),
        supabaseUrl: String(game.supabase_url || ''),
      })
      const newFp = maskCredentialFingerprint(newToken)
      const { error: upsErr } = await supabaseAdmin.rpc('internal_upsert_spoke_credential', {
        p_game_id: game.id,
        p_envelope_ciphertext: envelope,
        p_key_version: keyVersion,
        p_credential_kind: 'spoke_gateway',
        p_key_fingerprint: newFp,
      })
      if (upsErr) throw upsErr

      try {
        await supabaseAdmin.from('audit_logs').insert({
          action: 'Rotated Scoped Spoke Gateway Token',
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: hubUserId,
          reason: `New Fingerprint: ${newFp} (${keyVersion})`,
          game_name: game.name || game.schema_id,
        })
      } catch { }

      invalidateSpokeGameConfigCache()
      resultData = {
        success: true,
        schema_id: game.schema_id,
        credential_kind: 'spoke_gateway',
        key_version: keyVersion,
        key_fingerprint: newFp,
        rotated_at: new Date().toISOString(),
      }
      break;
    }
    case 'sever_spoke_cord': {
      if (hubRole !== 'keeper' && callerSpokeRole !== 'wayfinder') {
        throw new Error('Forbidden: Only the Spoke Wayfinder or a Core OS Keeper can sever the uplink cord.')
      }
      const severReason = payload?.reason?.trim() || (callerSpokeRole === 'wayfinder' ? 'Community Executed Cut the Cord (Bilateral Sovereignty Severance)' : 'Keeper Severed Spoke Uplink')
      const actionTitle = callerSpokeRole === 'wayfinder' ? 'Community Executed Cut the Cord (Severed Uplink)' : 'Keeper Severed Spoke Uplink'

      try {
        await gameDb.from('audit_logs').insert({
          action: actionTitle,
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: v_user_id,
          reason: severReason
        })
        await gameDb.rpc('revoke_spoke_gateway_tokens')
      } catch (e) {
        console.warn('Spoke audit log / token revocation warning on sever:', e)
      }

      try {
        await supabaseAdmin.from('audit_logs').insert({
          action: actionTitle,
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: hubUserId,
          reason: severReason,
          game_name: game.name || game.schema_id
        })
      } catch (e) {
        console.warn('Hub audit log insert warning on sever:', e)
      }

      const { error: severErr } = await supabaseAdmin
        .from('sanctuary_games')
        .update({
          is_active: false,
          launch_stage: 'hidden',
        })
        .eq('id', game.id)

      if (severErr) throw severErr

      await supabaseAdmin.rpc('internal_delete_spoke_credential', { p_game_id: game.id })

      invalidateSpokeGameConfigCache()
      resultData = {
        success: true,
        severed_by: callerSpokeRole === 'wayfinder' ? 'wayfinder' : 'keeper',
        schema_id: game.schema_id
      }
      break;
    }
    case 'flag_mod_for_compliance': {
      if (isCallerBanned) throw new Error('Forbidden: Account is suspended')
      const rawModId = String(payload?.mod_id || '').trim()
      const rawHash = String(payload?.dna_hash || payload?.hash || '').trim().toLowerCase()
      const rawModName = String(payload?.mod_name || payload?.name || '').trim().slice(0, 200)
      const rawAuthor = String(payload?.author || payload?.master_author || '').trim().slice(0, 120)
      const canApproveCompliance =
        (callerSpokeRole === 'oversight' && hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'compliance', isFoundryTestNodeKeeper)) ||
        callerSpokeRole === 'wayfinder' ||
        callerSpokeRole === 'admin' ||
        isFoundryTestNodeKeeper
      const rawTier = Math.round(Number(payload?.tier || 1))
      const requestedTier =
        canApproveCompliance && (rawTier === 5 || rawTier === 6 || rawTier === 7 || rawTier === 8)
          ? rawTier
          : Math.min(4, Math.max(1, Number.isFinite(rawTier) ? rawTier : 1))
      const cleanReason = String(payload?.reason || '').trim().slice(0, 1000) || `Flagged Tier ${requestedTier} for Compliance Review`

      // Tier 7 Federal REPORT Act (18 U.S.C. § 2258A) flags route immediately through the 1-Year Forensic Preservation Vault with zero suspect tip-off
      if (requestedTier === 7) {
        const reportRes = await executeReportActLockdownAndPreservation({
          supabaseAdmin,
          targetScope: 'spoke',
          targetSpokeId: String(game.id),
          rawIdentifiers: [rawModId, rawHash].filter(Boolean),
          reportCategory: payload?.report_category || 'csam_2258a',
          intakeChannel: canApproveCompliance ? 'spoke_oversight_escalation' : 'direct_contact',
          workDescription: cleanReason,
          escalatedByUserId: hubUserId,
          isStaffVerifiedEscalation: canApproveCompliance,
        })
        resultData = {
          success: true,
          queued_pending: !canApproveCompliance,
          mod_id: rawModId || null,
          compliance_tier: 7,
          status: canApproveCompliance ? 'blacklisted' : 'pending',
          preservation_id: reportRes.preservation_id,
        }
        break
      }

      let modId = rawModId
      if (!modId && /^[0-9a-f]{64}$/.test(rawHash)) {
        const { data: verMatch } = await gameDb
          .from('mod_versions')
          .select('mod_id')
          .eq('dna_hash', rawHash)
          .maybeSingle()
        if (verMatch?.mod_id) {
          modId = String(verMatch.mod_id)
        }
      }

      const roleTag = isCallerStaff ? callerSpokeRole.toUpperCase() : (callerSpokeRole === 'mason' ? 'MASON' : 'CITIZEN')
      const taggedReason = `[${roleTag} FLAG - TIER ${requestedTier}] ${cleanReason}`

      let updatedMod: any = null
      let prevExistingModForAlert: any = null

      if (!modId) {
        if (!/^[0-9a-f]{64}$/.test(rawHash)) {
          throw new Error('Missing mod_id or valid 64-character SHA-256 hash')
        }
        const newModId = crypto.randomUUID()
        const slugBase = (rawModName || 'flagged-artifact')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'flagged-artifact'
        const newSlug = `${slugBase}-${rawHash.slice(0, 8)}`
        const initialStatus = canApproveCompliance ? 'verified' : 'pending'

        const insertPayload: Record<string, any> = {
          id: newModId,
          name: rawModName || `Flagged Artifact (${rawHash.slice(0, 12)})`,
          slug: newSlug,
          master_author: rawAuthor || null,
          compliance_tier: requestedTier,
          status: initialStatus,
          status_reason: taggedReason,
        }
        let insRes = await gameDb
          .from('mods')
          .insert(insertPayload)
          .select()
          .maybeSingle()
        if (insRes.error && String(insRes.error.message || '').includes('status_reason')) {
          delete insertPayload.status_reason
          insRes = await gameDb
            .from('mods')
            .insert(insertPayload)
            .select()
            .maybeSingle()
        }
        if (insRes.error) throw insRes.error
        updatedMod = insRes.data || insertPayload
        modId = newModId

        const { error: verInsErr } = await gameDb
          .from('mod_versions')
          .insert({
            mod_id: newModId,
            dna_hash: rawHash,
            version_label: 'flagged',
            is_core_file: true,
          })
        if (verInsErr && verInsErr.code !== '23505') throw verInsErr
      } else {
        const { data: existingMod, error: fetchModErr } = await gameDb
          .from('mods')
          .select('id, name, master_author, mason_id, compliance_tier, has_pending_flag, status, status_reason')
          .eq('id', modId)
          .maybeSingle()

        if (fetchModErr) throw fetchModErr
        if (!existingMod) throw new Error('Target artifact not found in Spoke registry')
        prevExistingModForAlert = existingMod

        const currentTier = Number(existingMod.compliance_tier || 0)
        const currentStatusLower = String(existingMod.status || '').toLowerCase()
        const isCurrentlyPending = ['pending', 'under_review', 'unverified'].includes(currentStatusLower)
        const isPublishedCleanTier0 =
          currentTier === 0 &&
          ['verified', 'stable', 'active', 'published'].includes(currentStatusLower)
        const isConfirmedActiveOrBlocked = currentTier >= 1 && !isCurrentlyPending

        // Audit #4.2 Anti-Griefing Guardrail:
        // Unsworn non-staff Citizen FCL Tier 1–4 flags on an already-published verified Tier-0 mod
        // MUST queue into `content_flags` for Oversight review without delisting/mutating `mods`!
        if (!isCallerStaff && isPublishedCleanTier0 && requestedTier >= 1 && requestedTier <= 4) {
          const { data: existingFlag } = await gameDb
            .from('content_flags')
            .select('id, requested_tier, reason')
            .eq('content_type', 'mod')
            .eq('content_id', String(modId))
            .eq('status', 'pending')
            .limit(1)
            .maybeSingle()

          if (existingFlag?.id) {
            const nextReqTier = Math.max(Number(existingFlag.requested_tier || 1), requestedTier)
            const updFlag = await gameDb
              .from('content_flags')
              .update({
                requested_tier: nextReqTier,
                reason: taggedReason,
              })
              .eq('id', existingFlag.id)
            if (updFlag.error && String(updFlag.error.message || '').includes('requested_tier')) {
              await gameDb
                .from('content_flags')
                .update({ reason: taggedReason })
                .eq('id', existingFlag.id)
            }
          } else {
            let insFlag = await gameDb.from('content_flags').insert({
              content_type: 'mod',
              content_id: String(modId),
              requested_tier: requestedTier,
              reason: taggedReason,
              reporter_id: null,
              status: 'pending',
            })
            if (insFlag.error && String(insFlag.error.message || '').includes('requested_tier')) {
              insFlag = await gameDb.from('content_flags').insert({
                content_type: 'mod',
                content_id: String(modId),
                reason: taggedReason,
                reporter_id: null,
                status: 'pending',
              })
            }
            if (insFlag.error) throw insFlag.error
          }

          // Guard against pre-v16 Spoke triggers flipping has_pending_flag = true on clean Tier-0 mods
          if (!existingMod.has_pending_flag) {
            await gameDb
              .from('mods')
              .update({ has_pending_flag: false })
              .eq('id', modId)
              .eq('compliance_tier', 0)
          }

          await writeDualAuditLog({
            supabaseAdmin: undefined,
            gameDb,
            gameName: game?.name || game?.schema_id || 'Partner Spoke',
            hubActorId: null,
            spokeActorId: null,
            action: `Queued Citizen FCL Review Flag (Tier ${requestedTier} • Mod Remains Live)`,
            hubTable: 'content_flags',
            spokeTable: 'content_flags',
            targetName: String(existingMod.name || modId),
            reason: taggedReason,
            changes: {
              requested_tier: { to: requestedTier },
              mod_compliance_tier: { from: 0, to: 0 },
              mod_status: { from: existingMod.status, to: existingMod.status },
            },
          })

          resultData = {
            success: true,
            queued_pending: true,
            mod_kept_live: true,
            mod: existingMod,
          }
          break
        }

        updatedMod = existingMod
        if (!isConfirmedActiveOrBlocked || requestedTier > currentTier || (canApproveCompliance && (requestedTier === 5 || requestedTier === 6 || requestedTier === 8))) {
          const nextTier =
            (requestedTier === 5 || requestedTier === 6 || requestedTier === 8) && canApproveCompliance
              ? requestedTier
              : isCurrentlyPending
                ? Math.max(currentTier, requestedTier)
                : requestedTier
          const nextStatus = canApproveCompliance
            ? (nextTier === 8 ? 'blacklisted' : isCurrentlyPending ? 'pending' : 'verified')
            : 'pending'
          const nextReason =
            isConfirmedActiveOrBlocked && existingMod.status_reason
              ? `${existingMod.status_reason}\n${taggedReason}`
              : taggedReason

          let updRes = await gameDb
            .from('mods')
            .update({
              compliance_tier: nextTier,
              status: nextStatus,
              status_reason: nextReason,
            })
            .eq('id', modId)
            .select()
            .maybeSingle()

          if (updRes.error && String(updRes.error.message || '').includes('status_reason')) {
            updRes = await gameDb
              .from('mods')
              .update({
                compliance_tier: nextTier,
                status: nextStatus,
              })
              .eq('id', modId)
              .select()
              .maybeSingle()
          }
          if (updRes.error) throw updRes.error
          if (updRes.data) updatedMod = updRes.data
        }
      }

      await writeDualAuditLog({
        supabaseAdmin: requestedTier >= 5 ? supabaseAdmin : undefined,
        gameDb,
        gameName: game?.name || game?.schema_id || 'Partner Spoke',
        hubActorId: isCallerStaff ? hubUserId : null,
        spokeActorId: isCallerStaff ? v_user_id : null,
        action: `Flagged Artifact for Compliance (Tier ${requestedTier})`,
        hubTable: 'mods',
        spokeTable: 'mods',
        targetName: String(updatedMod?.name || rawModName || modId),
        reason: taggedReason,
        changes: {
          compliance_tier: {
            from: prevExistingModForAlert ? Number(prevExistingModForAlert.compliance_tier ?? 0) : 0,
            to: Number(updatedMod?.compliance_tier ?? requestedTier),
          },
          status: {
            from: prevExistingModForAlert?.status || 'unindexed',
            to: updatedMod?.status || 'pending',
          },
        },
      })

      await notifyLinkedMasonOnComplianceChange({
        gameDb,
        prevMod: prevExistingModForAlert,
        nextMod: updatedMod,
        actorUserId: v_user_id,
        isStaffDecision: canApproveCompliance,
      })

      resultData = {
        success: true,
        queued_pending: String(updatedMod?.status || 'pending').toLowerCase() === 'pending',
        mod: updatedMod,
      }
      break;
    }
    case 'update_spoke_uplink': {
      if (!isFoundryTestNodeKeeper && callerSpokeRole !== 'wayfinder') {
        throw new Error('Forbidden: Only the Spoke Wayfinder can update Spoke uplink keys.')
      }
      const newUrl = (payload?.supabase_url?.trim() || game.supabase_url || '').replace(/\/+$/, '')
      const newAnonKey = payload?.supabase_anon_key?.trim() || game.supabase_anon_key
      const submittedSecret = String(payload?.spoke_gateway_token || payload?.supabase_service_key || '').trim()

      if (!submittedSecret && normalizeSpokeUrl(newUrl) !== normalizeSpokeUrl(game.supabase_url)) {
        throw new Error('Changing Spoke URL requires supplying a valid Spoke Gateway Token for the target project.')
      }

      const newServiceKey = submittedSecret || gameServiceKey

      if (!newUrl || !newAnonKey || !newServiceKey) {
        throw new Error('Missing required Spoke URL, Anon Key, or Gateway Token.')
      }
      if (!isValidSpokeSupabaseUrl(newUrl)) {
        throw new Error('Invalid Spoke Supabase URL: must be a valid https://<project>.supabase.co or custom HTTPS Supabase domain')
      }

      const newKind = detectCredentialKind(newServiceKey)
      const verifyClient = createSpokeClient(newUrl, newAnonKey, newServiceKey)
      await verifySpokeCredentialHandshake(verifyClient, newKind)

      const currentStage = resolveEffectiveLaunchStage(game)
      const nextStage = currentStage === 'hidden' ? 'staff_testing' : currentStage
      const { error: updErr } = await supabaseAdmin
        .from('sanctuary_games')
        .update({
          supabase_url: newUrl,
          supabase_anon_key: newAnonKey,
          is_active: true,
          launch_stage: nextStage,
        })
        .eq('id', game.id)

      if (updErr) throw updErr

      const { envelope, keyVersion } = await sealSpokeEnvelope(newServiceKey, {
        gameId: String(game.id),
        schemaId: String(game.schema_id || ''),
        supabaseUrl: newUrl,
      })
      const newFp = maskCredentialFingerprint(newServiceKey)
      const { error: secErr } = await supabaseAdmin.rpc('internal_upsert_spoke_credential', {
        p_game_id: game.id,
        p_envelope_ciphertext: envelope,
        p_key_version: keyVersion,
        p_credential_kind: newKind,
        p_key_fingerprint: newFp,
      })
      if (secErr) throw secErr

      try {
        await verifyClient.from('audit_logs').insert({
          action: 'Rotated Spoke Uplink Credentials',
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: v_user_id,
          reason: `Wayfinder / Keeper Uplink Key Rotation (${newFp})`
        })
      } catch (e) { }

      invalidateSpokeGameConfigCache()
      resultData = {
        success: true,
        schema_id: game.schema_id,
        credential_kind: newKind,
        key_version: keyVersion,
        key_fingerprint: newFp,
        rotated_at: new Date().toISOString(),
      }
      break;
    }
    case 'upload_spoke_theme_asset': {
      if (isCallerBanned) {
        throw new Error('Forbidden: Account is suspended')
      }
      const canUploadThemeAsset = isCallerStaff || (await getIsCallerVerifiedMason())
      if (!canUploadThemeAsset) {
        throw new Error(
          'Forbidden: Verified Creator or Staff status is required to upload Nexus theme wallpapers'
        )
      }

      const rawKind = String(payload?.kind || 'bg').trim().toLowerCase()
      const safeKind = ['bg', 'thumb', 'preview'].includes(rawKind) ? rawKind : 'bg'
      const rawMime = String(payload?.mime_type || 'image/webp').trim().toLowerCase()
      const allowedMimeExt: Record<string, string> = {
        'image/webp': 'webp',
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
      }
      const ext = allowedMimeExt[rawMime]
      if (!ext) {
        throw new Error('Unsupported theme image format. Use WebP, PNG, or JPEG.')
      }
      const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime

      const base64Raw = String(payload?.base64_data || '')
        .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/i, '')
        .replace(/\s+/g, '')
      if (!base64Raw) {
        throw new Error('Missing image payload')
      }
      // 390 KB binary cap (~520 KB base64)
      if (base64Raw.length > 535_000) {
        throw new Error('Compressed theme wallpaper exceeds the 380 KB cloud upload budget.')
      }

      const bytes = (() => {
        try {
          const bin = atob(base64Raw)
          const out = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i)
          }
          return out
        } catch {
          throw new Error('Invalid base64 image encoding')
        }
      })()

      if (bytes.byteLength < 12 || bytes.byteLength > 390_000) {
        throw new Error('Theme image byte size out of bounds (max 380 KB)')
      }

      // Magic-byte header verification (WebP, PNG, JPEG)
      const isWebp =
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      const isPng =
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47
      const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

      if (!isWebp && !isPng && !isJpeg) {
        throw new Error('Rejected file: invalid raster image header')
      }

      const actualMime = isWebp ? 'image/webp' : isPng ? 'image/png' : 'image/jpeg'
      const actualExt = isWebp ? 'webp' : isPng ? 'png' : 'jpg'
      if (actualMime !== normalizedMime && !(isWebp && ext === 'webp')) {
        // Use verified header mime/ext
      }

      const digestBuf = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
      const shaHex = Array.from(new Uint8Array(digestBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
      const spokeSlug =
        String(game.schema_id || 'spoke').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'spoke'
      const storagePath = `spoke-themes/${spokeSlug}/${safeKind}_${shaHex}.${actualExt}`
      const uploadToSpokeBucket = async (targetBucket: string): Promise<string | null> => {
        if (resolvedCredentialKind !== 'spoke_gateway') {
          const { error: getBucketErr } = await gameDb.storage.getBucket(targetBucket)
          if (getBucketErr) {
            await gameDb.storage
              .createBucket(targetBucket, {
                public: true,
                fileSizeLimit: 524288,
                allowedMimeTypes: ['image/webp', 'image/png', 'image/jpeg'],
              })
              .catch(() => { })
          }
        }

        if (String(payload?.mode || '').trim().toLowerCase() === 'create_signed_upload') {
          const { data: signedData, error: signedErr } = await gameDb.storage
            .from(targetBucket)
            .createSignedUploadUrl(storagePath, { upsert: true })
          if (!signedErr && signedData?.token) {
            const { data: pubData } = gameDb.storage.from(targetBucket).getPublicUrl(storagePath)
            return JSON.stringify({
              signedUrl: signedData.signedUrl,
              token: signedData.token,
              path: signedData.path || storagePath,
              publicUrl: pubData?.publicUrl || null,
              bucket: targetBucket,
            })
          }
        }

        const { error: directErr } = await gameDb.storage
          .from(targetBucket)
          .upload(storagePath, bytes, {
            contentType: actualMime,
            cacheControl: '31536000',
            upsert: true,
          })
        if (!directErr) {
          const { data: pubData } = gameDb.storage.from(targetBucket).getPublicUrl(storagePath)
          return pubData?.publicUrl || null
        }

        // Try signed Spoke upload URL flow when direct multipart upload is restricted on Spoke Storage
        const { data: signedData, error: signedErr } = await gameDb.storage
          .from(targetBucket)
          .createSignedUploadUrl(storagePath, { upsert: true })
        if (!signedErr && signedData?.token) {
          const { error: signedUpErr } = await gameDb.storage
            .from(targetBucket)
            .uploadToSignedUrl(signedData.path || storagePath, signedData.token, bytes, {
              contentType: actualMime,
              cacheControl: '31536000',
              upsert: true,
            })
          if (!signedUpErr) {
            const { data: pubData } = gameDb.storage.from(targetBucket).getPublicUrl(storagePath)
            return pubData?.publicUrl || null
          }
        }
        return null
      }

      if (String(payload?.mode || '').trim().toLowerCase() === 'create_signed_upload') {
        const signedJson =
          (await uploadToSpokeBucket('backgrounds')) ||
          (await uploadToSpokeBucket('sanctuary_theme_images'))
        if (!signedJson) {
          throw new Error('Spoke Storage failed to issue a signed wallpaper upload URL')
        }
        resultData = JSON.parse(signedJson)
        break
      }

      const finalPublicUrl =
        (await uploadToSpokeBucket('backgrounds')) ||
        (await uploadToSpokeBucket('sanctuary_theme_images'))
      if (!finalPublicUrl) {
        throw new Error('Spoke theme wallpaper upload failed on target Spoke Storage bucket')
      }

      resultData = {
        publicUrl: finalPublicUrl,
        storagePath,
        sha256: shaHex,
        byteLength: bytes.byteLength,
      }
      break
    }
    case 'increment_spoke_counter': {
      if (isCallerBanned) {
        throw new Error('Forbidden: Account is suspended')
      }
      const kind = String(payload?.kind || '').trim().toLowerCase()
      if (kind === 'asset') {
        const assetId = String(payload?.id || payload?.asset_id || '').trim()
        if (!UUID_REGEX.test(assetId)) {
          throw new Error('Invalid asset_id')
        }
        const { error: incErr } = await gameDb.rpc('increment_asset_downloads', { asset_id: assetId })
        if (incErr) throw incErr
        resultData = { success: true }
      } else if (kind === 'blueprint') {
        const bpId = Number(payload?.id ?? payload?.blueprint_id)
        if (!Number.isSafeInteger(bpId) || bpId <= 0) {
          throw new Error('Invalid blueprint_id')
        }
        const { error: incErr } = await gameDb.rpc('increment_blueprint_downloads', { blueprint_id: bpId })
        if (incErr) throw incErr
        resultData = { success: true }
      } else {
        throw new Error('Invalid counter kind')
      }
      break
    }
    case 'wayfinder_update_launch_stage': {
      if (callerSpokeRole !== 'wayfinder' && !isFoundryTestNodeKeeper) {
        throw new Error('Forbidden: Only the Spoke Wayfinder can transition the Spoke launch stage.')
      }
      const requestedStage = String(payload?.launch_stage || '').trim().toLowerCase()
      if (!['staff_testing', 'live'].includes(requestedStage)) {
        throw new Error('Invalid launch_stage: Wayfinders may toggle between staff_testing and live')
      }
      const cleanReason = String(payload?.reason || '').trim().slice(0, 400)
      if (cleanReason.length < 3) {
        throw new Error('A reason (at least 3 characters) is required to change the Spoke launch stage.')
      }
      const currentStage = resolveEffectiveLaunchStage(game)
      if (currentStage === 'keepers_only' || currentStage === 'hidden') {
        throw new Error('Forbidden: This Spoke launch stage is currently locked by Keepers Core')
      }
      const { error: stageErr } = await supabaseAdmin
        .from('sanctuary_games')
        .update({
          launch_stage: requestedStage,
          is_active: true,
          is_keepers_only: false,
        })
        .eq('id', game.id)
      if (stageErr) throw stageErr

      try {
        const { data: linkedTickets } = await supabaseAdmin
          .from('keeper_tickets')
          .select('id, status, metadata')
          .eq('ticket_type', 'Partner Spoke Application');
        const nowStageIso = new Date().toISOString();
        for (const tk of linkedTickets || []) {
          const pApp = tk?.metadata?.partner_application;
          if (pApp && String(pApp.approved_game_id || '') === String(game.id)) {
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
                      launched_live_by: hubUserId,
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

      const stageAction = requestedStage === 'live'
        ? 'Wayfinder Launched Spoke Publicly (live)'
        : 'Wayfinder Enabled Pre-Launch Staff Testing (staff_testing)'
      try {
        await gameDb.from('audit_logs').insert({
          action: stageAction,
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: v_user_id,
          reason: cleanReason,
        })
      } catch { }
      try {
        await supabaseAdmin.from('audit_logs').insert({
          action: stageAction,
          target_table: 'sanctuary_games',
          target_name: game.name || game.schema_id,
          actor_id: hubUserId,
          reason: cleanReason,
          game_name: game.name || game.schema_id || 'Spoke',
        })
      } catch { }
      invalidateSpokeGameConfigCache()
      resultData = {
        success: true,
        game_id: game.id,
        launch_stage: requestedStage,
        reason: cleanReason,
      }
      break
    }
    case 'list_spoke_dmca_notices': {
      resultData = await handleListSpokeDmcaNotices({
        payload,
        game,
        hubRole,
        callerSpokeRole,
        callerRoleScopes,
        supabaseAdmin,
      })
      break
    }
    case 'list_mason_dmca_notices': {
      resultData = await handleListMasonDmcaNotices({
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        supabaseAdmin,
      })
      break
    }
    case 'execute_dmca_triage_action': {
      resultData = await handleExecuteDmcaTriageAction({
        payload,
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        hubRole,
        callerSpokeRole,
        callerRoleScopes,
        supabaseAdmin,
      })
      break
    }
    case 'list_spoke_infractions': {
      resultData = await handleListSpokeInfractions({
        payload: payload || {},
        game,
        hubRole,
        callerSpokeRole,
        callerRoleScopes,
        supabaseAdmin,
      })
      break
    }
    case 'wayfinder_acknowledge_spoke_infraction': {
      resultData = await handleWayfinderAcknowledgeSpokeInfraction({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeRole,
        supabaseAdmin,
      })
      break
    }
    case 'escalate_spoke_report_act': {
      resultData = await handleEscalateSpokeReportAct({
        payload: payload || {},
        game,
        v_user_id,
        v_hub_user_id: hubUserId,
        hubRole,
        callerSpokeRole,
        callerRoleScopes,
        supabaseAdmin,
      })
      break
    }
    case 'list_spoke_report_act_receipts': {
      const { handleListSpokeReportActReceipts } = await import('./reportActActions.ts')
      resultData = await handleListSpokeReportActReceipts({
        game,
        hubRole,
        callerSpokeRole,
        callerRoleScopes,
        supabaseAdmin,
      })
      break
    }
    case 'list_mason_compliance_flags': {
      resultData = await handleListMasonComplianceFlags({
        game,
        gameDb,
        v_user_id,
      })
      break
    }
    case 'submit_mason_compliance_appeal': {
      resultData = await handleSubmitMasonComplianceAppeal({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        hubUsername,
        isCallerBanned,
        supabaseAdmin,
      })
      break
    }
    case 'list_spoke_compliance_appeals': {
      resultData = await handleListSpokeComplianceAppeals({
        gameDb,
        callerSpokeRole,
        callerRoleScopes,
        isFoundryTestNodeKeeper,
      })
      break
    }
    case 'resolve_spoke_compliance_appeal': {
      resultData = await handleResolveSpokeComplianceAppeal({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeRole,
        callerRoleScopes,
        isFoundryTestNodeKeeper,
        supabaseAdmin,
      })
      break
    }
    case 'get_my_mason_application_state': {
      resultData = await handleGetMyMasonApplicationState({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeProfile,
        hubUsername,
        supabaseAdmin,
      })
      break
    }
    case 'verify_mason_proof_url': {
      resultData = await handleVerifyMasonProofUrl({
        payload: payload || {},
        game,
        v_user_id,
      })
      break
    }
    case 'submit_mason_application': {
      resultData = await handleSubmitMasonApplication({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeProfile,
        hubUsername,
        isCallerBanned,
        hubCloudPublishingRevoked: Boolean(hubCloudPublishingRevoked),
        supabaseAdmin,
      })
      break
    }
    case 'claim_severed_mason_fallback': {
      resultData = await handleClaimSeveredMasonFallback({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeProfile,
        hubUsername,
        isCallerBanned,
        hubCloudPublishingRevoked: Boolean(hubCloudPublishingRevoked),
        supabaseAdmin,
      })
      break
    }
    case 'withdraw_mason_application': {
      resultData = await handleWithdrawMasonApplication({
        payload: payload || {},
        gameDb,
        v_user_id,
      })
      break
    }
    case 'list_spoke_mason_applications': {
      resultData = await handleListSpokeMasonApplications({
        gameDb,
        callerSpokeRole,
        callerRoleScopes,
        isFoundryTestNodeKeeper,
      })
      break
    }
    case 'review_spoke_mason_application': {
      resultData = await handleReviewSpokeMasonApplication({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeRole,
        callerRoleScopes,
        isFoundryTestNodeKeeper,
        supabaseAdmin,
      })
      break
    }
    case 'list_mason_signing_keys': {
      resultData = await handleListMasonSigningKeys({
        payload: payload || {},
        gameDb,
        v_user_id,
      })
      break
    }
    case 'enroll_mason_signing_key': {
      resultData = await handleEnrollMasonSigningKey({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        isCallerBanned,
        hubCloudPublishingRevoked: Boolean(hubCloudPublishingRevoked),
        supabaseAdmin,
      })
      break
    }
    case 'rotate_or_revoke_mason_signing_key': {
      resultData = await handleRotateOrRevokeMasonSigningKey({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        isCallerBanned,
        supabaseAdmin,
      })
      break
    }
    case 'get_my_spoke_staff_application_state': {
      resultData = await handleGetMySpokeStaffApplicationState({
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeProfile,
        callerSpokeRole,
        isCallerBanned,
        supabaseAdmin,
      })
      break
    }
    case 'submit_spoke_staff_application': {
      resultData = await handleSubmitSpokeStaffApplication({
        payload: payload || {},
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeProfile,
        callerSpokeRole,
        hubUsername,
        isCallerBanned,
        hubCloudPublishingRevoked: Boolean(hubCloudPublishingRevoked),
        supabaseAdmin,
      })
      break
    }
    case 'withdraw_spoke_staff_application': {
      resultData = await handleWithdrawSpokeStaffApplication({
        payload: payload || {},
        gameDb,
        v_user_id,
      })
      break
    }
    case 'set_spoke_staff_recruiting_config': {
      resultData = await handleSetSpokeStaffRecruitingConfig({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeRole,
        isFoundryTestNodeKeeper,
        supabaseAdmin,
      })
      break
    }
    case 'list_spoke_staff_applications': {
      resultData = await handleListSpokeStaffApplications({
        gameDb,
        callerSpokeRole,
        callerRoleScopes,
        isFoundryTestNodeKeeper,
      })
      break
    }
    case 'review_spoke_staff_application': {
      resultData = await handleReviewSpokeStaffApplication({
        payload: payload || {},
        game,
        gameDb,
        v_user_id,
        v_hub_user_id: hubUserId,
        callerSpokeRole,
        callerRoleScopes,
        isFoundryTestNodeKeeper,
        supabaseAdmin,
      })
      break
    }
    default:
      throw new Error('Unknown action: ' + action)
  }
  return resultData;
}
