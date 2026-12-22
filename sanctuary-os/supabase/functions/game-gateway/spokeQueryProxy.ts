/// <reference path="../deno.d.ts" />
import {
  applySpokeQueryFilters,
  applySpokeQueryModifiers,
  sanitizeGatewayErrorMessage,
  sanitizeSpokeSelectColumns,
  redactRestrictedEmbeddedRelations,
} from './corsAndSanitization.ts'
import {
  STAFF_ONLY_TABLES,
  CREATOR_OR_STAFF_TABLES,
  CITIZEN_TABLES,
  hasSpokeStaffScope,
  sanitizeRoleScopesForTarget,
  assertSpokeStaffMutationScope,
  assertNoOversizedInlineImageBlobs,
  normalizeSpokeTableRow,
  enforceArchitectSubmissionCompliance,
  computeLegacyStagingOwnerTag,
  sanitizeScoutWriteRow,
  stripScoutIdentityFields,
  bindBlindScoutDedupToWriteRow,
} from './spokeAccessAndOwnership.ts'
import { writeSafeAuditLog } from './gatewayAuditLogger.ts'
import {
  derivePairwiseSpokeDefaultUsername,
  rewriteHubUuidToSpokeUuidInQuerySpec,
  selectSpokeProfilesViaGateway,
  stripSpokeProfileDonationFields,
} from './pairwiseSpokeIdentity.ts'

const ARCHITECT_RESTRICTED_TICKET_REGEX =
  /\b(dmca|take\s*it\s*down|report\s*act|legal|copyright|512\(c\)|512\(g\)|223a|2258a|ncii|deepfake|compliance|fcl|malware|virus|security|exploit|harassment|doxx|report\s*a\s*user|user\s*report|ban\s*appeal|account\s*suspension|personnel|architect\s*application|mason\s*uuid|staff\s*application)\b/i

function isArchitectRestrictedSpokeTicketRow(
  ticket: any,
  restrictedCategoryNames?: Set<string>
): boolean {
  if (!ticket || typeof ticket !== 'object') return false
  const meta = ticket.metadata && typeof ticket.metadata === 'object' ? ticket.metadata : {}
  if (
    meta.dmca_notice_id ||
    meta.dmca_meta ||
    meta.notice_type ||
    meta.compliance_appeal_meta ||
    meta.report_act_id ||
    meta.infraction_id ||
    meta.contact_meta
  ) {
    return true
  }
  const escalatedToRole = String(meta.escalated_to_role || '').trim().toLowerCase()
  if (['oversight', 'senior_architect', 'wayfinder', 'admin', 'keeper'].includes(escalatedToRole)) {
    return true
  }
  const escalatedScope = String(ticket.escalated_scope || '').trim().toLowerCase()
  if (['compliance', 'malware', 'identities', 'audit'].includes(escalatedScope)) {
    return true
  }
  const rawType = String(ticket.ticket_type || ticket.category || '').trim()
  if (rawType && restrictedCategoryNames?.has(rawType.toLowerCase())) {
    return true
  }
  const combined = `${rawType} ${ticket.title || ''}`.trim()
  return ARCHITECT_RESTRICTED_TICKET_REGEX.test(combined)
}

async function loadArchitectRestrictedCategorySet(gameDb: any): Promise<Set<string>> {
  const out = new Set<string>()
  try {
    const { data: cats } = await gameDb
      .from('sanctuary_support_categories')
      .select('category_name, category_code, ticket_destination')
    for (const c of cats || []) {
      const dest = String(c?.ticket_destination || '').trim().toLowerCase()
      if (['oversight', 'senior_architect', 'wayfinder', 'admin'].includes(dest)) {
        if (c?.category_name) out.add(String(c.category_name).trim().toLowerCase())
        if (c?.category_code) out.add(String(c.category_code).trim().toLowerCase())
      }
    }
  } catch {
    // Category lookup best-effort
  }
  return out
}

export async function handleSpokeQueryAction(ctx: {
  action: string;
  payload: any;
  game: any;
  gameDb: any;
  v_user_id: string;
  v_hub_user_id?: string;
  hubUsername?: string;
  hubRole: string;
  hubCloudPublishingRevoked?: boolean;
  isFoundryTestNodeKeeper: boolean;
  callerSpokeProfile: any;
  callerSpokeRole: string;
  callerRoleScopes?: string[] | null;
  isCallerBanned: boolean;
  isCallerStaff: boolean;
  isCallerCreatorOrStaff: boolean;
  isArchitectOnlyStaff: boolean;
  isOversightOnlyStaff: boolean;
  supabaseAdmin?: any;
  getCallerOwnedMasonIds: () => Promise<Set<string>>;
  getCallerOwnedModIds: () => Promise<Set<string>>;
  getIsCallerVerifiedMason: () => Promise<boolean>;
  getCallerStagingOwnerTag: () => Promise<string>;
  assertOwnedCollectionSetId: (setId: unknown, errorMessage?: string) => Promise<void>;
  assertOwnedCreatorChildRow: (tableName: string, row: Record<string, any>, isExistingUpdate?: boolean) => Promise<void>;
}): Promise<any> {
  const {
    action, payload, game: _game, gameDb, v_user_id, v_hub_user_id, hubUsername, hubRole, hubCloudPublishingRevoked, isFoundryTestNodeKeeper,
    callerSpokeProfile, callerSpokeRole, callerRoleScopes = null, isCallerBanned, isCallerStaff, isCallerCreatorOrStaff,
    isArchitectOnlyStaff, isOversightOnlyStaff,
    getCallerOwnedMasonIds, getCallerOwnedModIds, getIsCallerVerifiedMason, getCallerStagingOwnerTag,
    assertOwnedCollectionSetId, assertOwnedCreatorChildRow,
  } = ctx;
  const hubUserId = v_hub_user_id || v_user_id;
  const callerSpokeHandle =
    String(callerSpokeProfile?.username || '').trim() || derivePairwiseSpokeDefaultUsername(v_user_id);

  let resultData: any = null;
        const executeSingleSpokeQuery = async (specPayload: any) => {
          const payload = rewriteHubUuidToSpokeUuidInQuerySpec(specPayload || {}, hubUserId, v_user_id, {
            hubUsername,
            spokeUsername: callerSpokeHandle,
          })
          const cleanTable = String(payload?.table || '').trim().toLowerCase()
          const op = String(payload?.op || 'select').trim().toLowerCase()
          if (!cleanTable) throw new Error('Missing table for spoke_query')
          if (cleanTable === 'auth.users') {
            throw new Error('Forbidden table target')
          }
          if (cleanTable === 'hardware_bans') {
            if (op === 'insert') {
              const rawItem = Array.isArray(payload?.values) ? payload.values[0] : payload?.values
              const cleanHash = String(rawItem?.hwid_hash || '').trim().toLowerCase()
              const cleanReason = String(rawItem?.reason || '').trim()
              const isValidSelfBan =
                /^[0-9a-f]{64}$/.test(cleanHash) &&
                ['Nuclear Override', 'Malware Evasion'].includes(cleanReason)
              if (!isCallerStaff && !isValidSelfBan) {
                throw new Error('Forbidden: Invalid hardware ban payload')
              }
              // Red-Team CRIT-02: a non-staff self-ban is only accepted once the caller's OWN Hub account is already
              // suspended (via the atomic `submit_self_hardware_ban` Hub RPC). Injecting a hash therefore costs the
              // attacker their account, capping pollution at one hash per sacrificed identity.
              if (!isCallerStaff && !isCallerBanned) {
                throw new Error('Forbidden: Self hardware bans require a suspended caller account')
              }
              const { error: hbErr } = await gameDb.from('hardware_bans').insert({
                hwid_hash: cleanHash,
                reason: isCallerStaff ? (cleanReason || 'Malware / Security Violation') : cleanReason,
                banned_by: isCallerStaff ? v_user_id : null,
              })
              if (hbErr && String(hbErr.code || '') !== '23505') {
                throw hbErr
              }
              return { __spoke_query_v1: true, data: null, count: 1 }
            }
            throw new Error('Forbidden: Direct enumeration of hardware_bans is prohibited; use check_hardware_ban RPC')
          }

          const isKnownSpokeTable =
            cleanTable === 'profiles' ||
            cleanTable === 'pwa_push_subscriptions' ||
            STAFF_ONLY_TABLES.has(cleanTable) ||
            CREATOR_OR_STAFF_TABLES.has(cleanTable) ||
            CITIZEN_TABLES.has(cleanTable)

          if (!isKnownSpokeTable) {
            throw new Error(`Forbidden: Table ${cleanTable} is not in the Spoke registry`)
          }

          if (op === 'select') {
            const selectColumns = sanitizeSpokeSelectColumns(
              typeof payload?.selectColumns === 'string' && payload.selectColumns.trim()
                ? payload.selectColumns
                : '*'
            )
            const selectOpts = payload?.selectOpts && typeof payload.selectOpts === 'object'
              ? payload.selectOpts
              : undefined

            if (cleanTable === 'sanctuary_ticket_internal_notes') {
              if (!isCallerStaff) {
                throw new Error('Forbidden: Staff clearance required to view internal ticket notes')
              }
              const hasSupportScope = hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'support', isFoundryTestNodeKeeper)
              let q = gameDb.from('sanctuary_ticket_internal_notes').select(selectColumns, selectOpts)
              q = applySpokeQueryModifiers(q, payload)
              const res = await q
              if (res.error) throw res.error
              if (!hasSupportScope && Array.isArray(res.data) && res.data.length > 0) {
                const tIds = Array.from(new Set(res.data.map((n: any) => n?.ticket_id).filter(Boolean)))
                const { data: allowedTickets } = await gameDb
                  .from('sanctuary_tickets')
                  .select('id, assigned_to, specialist_ids')
                  .in('id', tIds)
                const allowedSet = new Set(
                  (allowedTickets || [])
                    .filter((t: any) =>
                      t?.assigned_to === v_user_id ||
                      (Array.isArray(t?.specialist_ids) && t.specialist_ids.includes(v_user_id))
                    )
                    .map((t: any) => String(t.id))
                )
                const filtered = res.data.filter((n: any) => allowedSet.has(String(n?.ticket_id || '')))
                return { __spoke_query_v1: true, data: filtered, count: filtered.length }
              }
              if (isArchitectOnlyStaff && Array.isArray(res.data) && res.data.length > 0) {
                const restrictedCats = await loadArchitectRestrictedCategorySet(gameDb)
                const tIds: string[] = Array.from(
                  new Set<string>(res.data.map((n: any) => String(n?.ticket_id || '')).filter(Boolean))
                )
                const { data: noteTickets } = await gameDb
                  .from('sanctuary_tickets')
                  .select('id, ticket_type, title, escalated_scope, metadata')
                  .in('id', tIds)
                const restrictedTicketIds = new Set<string>(
                  (noteTickets || [])
                    .filter((t: any) => isArchitectRestrictedSpokeTicketRow(t, restrictedCats))
                    .map((t: any) => String(t.id))
                )
                const filteredNotes = res.data.filter((n: any) => !restrictedTicketIds.has(String(n?.ticket_id || '')))
                return { __spoke_query_v1: true, data: filteredNotes, count: filteredNotes.length }
              }
              return { __spoke_query_v1: true, data: res.data, count: res.count ?? null }
            }

            if (cleanTable === 'malware_reports') {
              if (!isCallerStaff && hubRole !== 'keeper') {
                throw new Error('Forbidden: Staff clearance required to view malware reports')
              }
              if (isOversightOnlyStaff && !hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'malware', isFoundryTestNodeKeeper)) {
                throw new Error('Forbidden: Missing "malware" role scope to view malware reports')
              }
            }

            if (cleanTable === 'mason_applications') {
              const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
              const canViewAllMasonApps =
                isFoundryTestNodeKeeper ||
                cleanRole === 'wayfinder' ||
                cleanRole === 'admin' ||
                (cleanRole === 'oversight' &&
                  hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper))
              let q = gameDb.from('mason_applications').select(selectColumns, selectOpts)
              if (!canViewAllMasonApps) {
                q = q.eq('applicant_profile_id', v_user_id)
              }
              q = applySpokeQueryModifiers(q, payload)
              const res = await q
              if (res.error) throw res.error
              return { __spoke_query_v1: true, data: res.data, count: res.count ?? null }
            }

            if (cleanTable === 'spoke_staff_applications') {
              const cleanRole = String(callerSpokeRole || '').trim().toLowerCase()
              const isWayfinder =
                isFoundryTestNodeKeeper || cleanRole === 'wayfinder' || cleanRole === 'admin'
              const isOversightWithIdentities =
                cleanRole === 'oversight' &&
                hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper)
              let q = gameDb.from('spoke_staff_applications').select(selectColumns, selectOpts)
              if (isWayfinder) {
                // Wayfinder sees all staff applications
              } else if (isOversightWithIdentities) {
                q = q.or(`target_role.eq.architect,applicant_profile_id.eq.${v_user_id}`)
              } else {
                q = q.eq('applicant_profile_id', v_user_id)
              }
              q = applySpokeQueryModifiers(q, payload)
              const res = await q
              if (res.error) throw res.error
              return { __spoke_query_v1: true, data: res.data, count: res.count ?? null }
            }

            if (cleanTable === 'citizen_staging_queue') {
              const filtersArr = Array.isArray(payload?.filters) ? payload.filters : []
              const hasValidTokenFilter = filtersArr.some(
                (f: any) =>
                  f?.method === 'eq' &&
                  Array.isArray(f?.args) &&
                  String(f.args[0] || '') === 'user_token' &&
                  typeof f.args[1] === 'string' &&
                  f.args[1].trim().length >= 16
              )
              if (!hasValidTokenFilter && !isCallerStaff) {
                throw new Error('Forbidden: Staging queue select requires a valid user_token filter')
              }
              const callerOwnerTag = await getCallerStagingOwnerTag()
              const legacyOwnerTag = await computeLegacyStagingOwnerTag(v_user_id)
              const acceptedTags = new Set([callerOwnerTag, legacyOwnerTag])
              if (hubUserId !== v_user_id) {
                acceptedTags.add(await computeLegacyStagingOwnerTag(hubUserId))
                try {
                  const { data: hubRpcTag } = await gameDb.rpc('compute_spoke_staging_owner_tag', {
                    p_user_id: hubUserId,
                  })
                  if (typeof hubRpcTag === 'string' && hubRpcTag.length >= 32) {
                    acceptedTags.add(hubRpcTag)
                  }
                } catch {}
              }
              const requestedOwnerTag = selectColumns === '*' || /\bowner_tag\b/.test(selectColumns)
              const qCols = requestedOwnerTag ? selectColumns : `${selectColumns},owner_tag`
              let q = gameDb.from('citizen_staging_queue').select(qCols, selectOpts)
              q = applySpokeQueryModifiers(q, payload)
              let res = await q
              if (res.error && !requestedOwnerTag && String(res.error.message || '').includes('owner_tag')) {
                let fallbackQ = gameDb.from('citizen_staging_queue').select(selectColumns, selectOpts)
                fallbackQ = applySpokeQueryModifiers(fallbackQ, payload)
                res = await fallbackQ
              }
              if (res.error) throw res.error
              let rows = res.data
              if (!isCallerStaff) {
                if (Array.isArray(rows)) {
                  rows = rows
                    .filter((r: any) => r && (!r.owner_tag || acceptedTags.has(String(r.owner_tag))))
                    .map((r: any) => {
                      if (!requestedOwnerTag && r && typeof r === 'object') {
                        const { owner_tag: _o, ...rest } = r
                        return rest
                      }
                      return r
                    })
                } else if (rows && typeof rows === 'object') {
                  if ((rows as any).owner_tag && !acceptedTags.has(String((rows as any).owner_tag))) {
                    rows = null
                  } else if (!requestedOwnerTag) {
                    const { owner_tag: _o, ...rest } = rows as any
                    rows = rest
                  }
                }
              }
              const finalCount = Array.isArray(rows) ? rows.length : (rows ? 1 : 0)
              return { __spoke_query_v1: true, data: rows, count: selectOpts?.head ? res.count ?? finalCount : finalCount }
            }

            if (cleanTable === 'profiles') {
              const filtersArr = Array.isArray(payload?.filters) ? payload.filters : []
              let idFilters: string[] | undefined = undefined
              let roleFilters: string[] | undefined = undefined
              for (const f of filtersArr) {
                const col = String(f?.args?.[0] || '').trim().toLowerCase()
                if (f?.method === 'eq' && col === 'id' && f.args?.[1]) {
                  idFilters = [String(f.args[1])]
                } else if (f?.method === 'in' && col === 'id' && Array.isArray(f.args?.[1])) {
                  idFilters = f.args[1].map((x: any) => String(x))
                } else if (f?.method === 'eq' && col === 'role' && f.args?.[1]) {
                  roleFilters = [String(f.args[1]).toLowerCase()]
                } else if (f?.method === 'in' && col === 'role' && Array.isArray(f.args?.[1])) {
                  roleFilters = f.args[1].map((x: any) => String(x).toLowerCase())
                }
              }

              // Non-staff selecting or filtering restricted columns route through gateway_select_spoke_profiles
              const restrictedProfileColRe =
                /\b(is_banned|blacklist_reason|is_comm_banned|comm_blacklist_reason|dmca_strike_count|cloud_publishing_revoked)\b/i
              const requestsRestrictedCols =
                selectColumns === '*' ||
                restrictedProfileColRe.test(selectColumns) ||
                filtersArr.some((f: any) => restrictedProfileColRe.test(String(f?.args?.[0] || '')))

              let rows: any[] = []
              if (requestsRestrictedCols) {
                const gwRes = await selectSpokeProfilesViaGateway(gameDb, {
                  ids: idFilters,
                  roles: roleFilters,
                  limit: typeof payload?.limit === 'number' && payload.limit > 0 ? payload.limit : 5000,
                  select: selectColumns,
                })
                if (gwRes.error) throw gwRes.error
                rows = Array.isArray(gwRes.data) ? gwRes.data : []
              } else {
                let pq = gameDb.from('profiles').select(selectColumns, selectOpts)
                pq = applySpokeQueryModifiers(pq, { ...payload, singleMode: null })
                const pRes = await pq
                if (pRes.error) throw pRes.error
                rows = Array.isArray(pRes.data) ? pRes.data : (pRes.data ? [pRes.data] : [])
              }

              // Apply any remaining in-memory filters (eq/ilike/neq/not-in) & orders when fetched via RPC
              if (requestsRestrictedCols) {
                for (const f of filtersArr) {
                  const col = String(f?.args?.[0] || '').trim()
                  if (!col) continue
                  if (f?.method === 'eq' && col.toLowerCase() !== 'id' && col.toLowerCase() !== 'role') {
                    rows = rows.filter((r: any) => r?.[col] === f.args?.[1])
                  } else if (f?.method === 'ilike') {
                    const pat = String(f.args?.[1] || '').replace(/%/g, '').toLowerCase()
                    rows = rows.filter((r: any) => String(r?.[col] || '').toLowerCase().includes(pat))
                  } else if (f?.method === 'neq') {
                    rows = rows.filter((r: any) => r?.[col] !== f.args?.[1])
                  } else if (f?.method === 'not' && String(f?.args?.[1] || '').toLowerCase() === 'in') {
                    const rawList = String(f?.args?.[2] || '')
                      .replace(/^\(|\)$/g, '')
                      .split(',')
                      .map((v) => v.trim().replace(/^['"]|['"]$/g, '').toLowerCase())
                      .filter(Boolean)
                    const excluded = new Set(rawList)
                    rows = rows.filter((r: any) => !excluded.has(String(r?.[col] ?? '').trim().toLowerCase()))
                  }
                }
                if (Array.isArray(payload?.orders) && payload.orders.length > 0) {
                  const ord = payload.orders[0]
                  const col = String(ord?.column || '')
                  const asc = ord?.options?.ascending !== false
                  if (col) {
                    rows = [...rows].sort((a: any, b: any) => {
                      const av = String(a?.[col] ?? '').toLowerCase()
                      const bv = String(b?.[col] ?? '').toLowerCase()
                      return asc ? av.localeCompare(bv) : bv.localeCompare(av)
                    })
                  }
                }
                if (typeof payload?.limit === 'number' && payload.limit > 0) {
                  rows = rows.slice(0, payload.limit)
                }
              }

              const sanitizedRows = rows.map((r: any) => {
                const base = stripSpokeProfileDonationFields(r)
                if (isCallerStaff || String(base?.id || '') === v_user_id) {
                  return base
                }
                return {
                  id: base?.id,
                  username: base?.username,
                  role: base?.role,
                  role_scopes: base?.role_scopes ?? null,
                }
              })

              const finalData = selectOpts?.head
                ? null
                : payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                  ? (sanitizedRows[0] ?? null)
                  : sanitizedRows
              return { __spoke_query_v1: true, data: finalData, count: sanitizedRows.length }
            }

            if (cleanTable === 'mason_followers') {
              const isHeadCountOnly = Boolean(selectOpts && selectOpts.head === true)
              let q = gameDb.from('mason_followers').select(
                isHeadCountOnly ? 'mason_id' : selectColumns,
                selectOpts
              )
              if (!isCallerStaff && !isHeadCountOnly) {
                q = q.eq('user_id', v_user_id)
              }
              q = applySpokeQueryModifiers(q, payload)
              const res = await q
              if (res.error) throw res.error
              return {
                __spoke_query_v1: true,
                data: isHeadCountOnly ? null : res.data,
                count: res.count ?? null,
              }
            }

            if (cleanTable === 'mason_post_likes') {
              const filtersArr = Array.isArray(payload?.filters) ? payload.filters : []
              const postIdEq = filtersArr.find(
                (f: any) => f?.method === 'eq' && String(f?.args?.[0] || '') === 'post_id'
              )?.args?.[1]
              if (postIdEq) {
                try {
                  const rpcLike = await gameDb.rpc('gateway_find_user_post_like', {
                    p_post_id: String(postIdEq),
                    p_user_id: v_user_id,
                  })
                  if (!rpcLike.error) {
                    const row = rpcLike.data?.id ? { id: rpcLike.data.id, post_id: String(postIdEq), user_id: v_user_id } : null
                    const out =
                      payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                        ? row
                        : row
                          ? [row]
                          : []
                    return { __spoke_query_v1: true, data: out, count: row ? 1 : 0 }
                  }
                } catch {}
              }
              let q = gameDb.from('mason_post_likes').select('id, post_id', selectOpts)
              if (postIdEq) q = q.eq('post_id', String(postIdEq))
              q = q.eq('user_id', v_user_id)
              if (payload?.singleMode === 'maybeSingle' || payload?.singleMode === 'single') {
                q = q.maybeSingle()
              }
              const res = await q
              if (res.error) throw res.error
              return { __spoke_query_v1: true, data: res.data, count: res.count ?? null }
            }

            if (cleanTable === 'dispatch_poll_votes') {
              const filtersArr = Array.isArray(payload?.filters) ? payload.filters : []
              const broadcastIdEq = filtersArr.find(
                (f: any) => f?.method === 'eq' && String(f?.args?.[0] || '') === 'broadcast_id'
              )?.args?.[1]
              if (broadcastIdEq) {
                try {
                  const rpcVotes = await gameDb.rpc('get_dispatch_poll_votes_masked', {
                    p_broadcast_id: String(broadcastIdEq),
                    p_viewer_id: v_user_id,
                  })
                  if (!rpcVotes.error && Array.isArray(rpcVotes.data)) {
                    const mapped = rpcVotes.data.map((r: any) => ({
                      id: r.id,
                      broadcast_id: r.broadcast_id,
                      poll_id: r.poll_id,
                      option_id: r.option_id,
                      user_id: r.is_viewer_vote ? v_user_id : null,
                    }))
                    return { __spoke_query_v1: true, data: mapped, count: mapped.length }
                  }
                } catch {}
              }
              let q = gameDb
                .from('dispatch_poll_votes')
                .select('id, broadcast_id, poll_id, option_id, user_id')
              q = applySpokeQueryModifiers(q, { ...payload, singleMode: null })
              let res = await q
              if (res.error && (String(res.error.code || '') === '42501' || /permission denied/i.test(String(res.error.message || '')))) {
                let q2 = gameDb
                  .from('dispatch_poll_votes')
                  .select('id, broadcast_id, poll_id, option_id')
                q2 = applySpokeQueryModifiers(q2, { ...payload, singleMode: null })
                res = await q2
              }
              if (res.error) throw res.error
              const masked = (Array.isArray(res.data) ? res.data : []).map((r: any) => ({
                id: r.id,
                broadcast_id: r.broadcast_id,
                poll_id: r.poll_id,
                option_id: r.option_id,
                user_id: r.user_id === v_user_id ? v_user_id : null,
              }))
              return { __spoke_query_v1: true, data: masked, count: masked.length }
            }

            if (cleanTable === 'notifications' || cleanTable === 'pwa_push_subscriptions') {
              let q = gameDb.from(cleanTable).select(selectColumns, selectOpts).eq('user_id', v_user_id)
              q = applySpokeQueryModifiers(q, payload)
              const res = await q
              if (res.error) throw res.error
              return { __spoke_query_v1: true, data: res.data, count: res.count ?? null }
            }

            if (cleanTable === 'sanctuary_tickets' && isArchitectOnlyStaff) {
              const restrictedCats = await loadArchitectRestrictedCategorySet(gameDb)
              let q = gameDb.from('sanctuary_tickets').select('*')
              q = applySpokeQueryModifiers(q, { ...payload, singleMode: null })
              const res = await q
              if (res.error) throw res.error
              const rawRows = Array.isArray(res.data) ? res.data : []

              // Exclude any ticket targeting a non-Tier-0 mod
              const targetModTokens: string[] = Array.from(
                new Set<string>(
                  rawRows
                    .map((r: any) => String(r?.target_mod_id || r?.metadata?.target_mod_id || '').trim())
                    .filter(Boolean)
                )
              )
              const nonTier0ModTokens = new Set<string>()
              if (targetModTokens.length > 0) {
                const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
                const modUuids = targetModTokens.filter((tok) => uuidRegex.test(tok))
                const modHashes = targetModTokens.filter((tok) => !uuidRegex.test(tok))
                const hashToModId = new Map<string, string>()
                if (modHashes.length > 0) {
                  const { data: vers } = await gameDb
                    .from('mod_versions')
                    .select('mod_id, dna_hash')
                    .in('dna_hash', modHashes)
                  for (const v of vers || []) {
                    if (v?.dna_hash && v?.mod_id) {
                      hashToModId.set(String(v.dna_hash), String(v.mod_id))
                      if (!modUuids.includes(String(v.mod_id))) modUuids.push(String(v.mod_id))
                    }
                  }
                }
                if (modUuids.length > 0) {
                  const { data: modTiers } = await gameDb
                    .from('mods')
                    .select('id, compliance_tier')
                    .in('id', modUuids)
                  const nonT0Ids = new Set<string>(
                    (modTiers || [])
                      .filter((m: any) => Number(m?.compliance_tier ?? 0) > 0)
                      .map((m: any) => String(m.id))
                  )
                  for (const id of nonT0Ids) nonTier0ModTokens.add(id)
                  for (const [h, mId] of hashToModId.entries()) {
                    if (nonT0Ids.has(mId)) nonTier0ModTokens.add(h)
                  }
                }
              }

              const rows = rawRows.filter((t: any) => {
                if (!t) return false
                if (isArchitectRestrictedSpokeTicketRow(t, restrictedCats)) return false
                const tMod = String(t?.target_mod_id || t?.metadata?.target_mod_id || '').trim()
                if (tMod && nonTier0ModTokens.has(tMod)) return false
                return true
              })
              const finalData =
                selectOpts?.head
                  ? null
                  : payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                    ? (rows[0] ?? null)
                    : rows
              return { __spoke_query_v1: true, data: finalData, count: rows.length }
            }

            if (cleanTable === 'sanctuary_tickets' && !isCallerStaff) {
              if (callerSpokeRole === 'mason') {
                const ownedMasons = await getCallerOwnedMasonIds()
                const masonIdsArr = [v_user_id, ...Array.from(ownedMasons)]
                const { data: modRows } = await gameDb
                  .from('mods')
                  .select('id')
                  .in('mason_id', masonIdsArr)
                const ownedModIds = new Set((modRows || []).map((m: any) => String(m.id)))

                let q = gameDb.from('sanctuary_tickets').select(selectColumns === '*' ? '*' : '*')
                q = applySpokeQueryModifiers(q, { ...payload, singleMode: null })
                const res = await q
                if (res.error) throw res.error
                const rows = (Array.isArray(res.data) ? res.data : []).filter((t: any) => {
                  if (!t) return false
                  if (t.author_id === v_user_id || t.assigned_to === v_user_id) return true
                  if (Array.isArray(t.specialist_ids) && t.specialist_ids.includes(v_user_id)) return true
                  const meta = t.metadata || {}
                  if (meta.target_user_id === v_user_id || meta.target_mason === v_user_id || meta.mason_id === v_user_id) return true
                  if (meta.target_mason && ownedMasons.has(String(meta.target_mason))) return true
                  if (meta.mason_id && ownedMasons.has(String(meta.mason_id))) return true
                  if (meta.target_mod_id && ownedModIds.has(String(meta.target_mod_id))) return true
                  return false
                }).map((t: any) => (
                  t.author_id === v_user_id ? t : { ...t, author_id: null }
                ))
                const finalData =
                  selectOpts?.head
                    ? null
                    : payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                      ? (rows[0] ?? null)
                      : rows
                return { __spoke_query_v1: true, data: finalData, count: rows.length }
              }

              let q = gameDb.from('sanctuary_tickets').select(selectColumns, selectOpts).eq('author_id', v_user_id)
              q = applySpokeQueryModifiers(q, payload)
              const res = await q
              if (res.error) throw res.error
              return { __spoke_query_v1: true, data: res.data, count: res.count ?? null }
            }

            if ((cleanTable === 'nexus_reports' || cleanTable === 'blueprint_reports' || cleanTable === 'content_flags') && !isCallerStaff) {
              if (callerSpokeRole === 'mason' && (cleanTable === 'nexus_reports' || cleanTable === 'blueprint_reports')) {
                const ownedMasons = await getCallerOwnedMasonIds()
                let ownedTargetIds = new Set<string>()
                if (cleanTable === 'nexus_reports') {
                  const { data: myAssets } = await gameDb
                    .from('nexus_assets')
                    .select('id')
                    .eq('author_id', v_user_id)
                  ownedTargetIds = new Set((myAssets || []).map((a: any) => String(a.id)))
                } else {
                  const masonFilterIds = [v_user_id, ...Array.from(ownedMasons)]
                  const { data: myBps } = await gameDb
                    .from('blueprints')
                    .select('id')
                    .in('mason_id', masonFilterIds)
                  ownedTargetIds = new Set((myBps || []).map((b: any) => String(b.id)))
                }
                let q = gameDb.from(cleanTable).select(selectColumns)
                q = applySpokeQueryModifiers(q, { ...payload, singleMode: null })
                const res = await q
                if (res.error) throw res.error
                const fkField = cleanTable === 'nexus_reports' ? 'asset_id' : 'blueprint_id'
                const rows = (Array.isArray(res.data) ? res.data : []).filter(
                  (r: any) => r && r[fkField] && ownedTargetIds.has(String(r[fkField]))
                )
                const finalData =
                  selectOpts?.head
                    ? null
                    : payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                      ? (rows[0] ?? null)
                      : rows
                return { __spoke_query_v1: true, data: finalData, count: rows.length }
              }

              // Zero-identity moderation submissions strip reporter_id to NULL on insert,
              // so non-staff citizens cannot query back historical reports.
              const emptyData =
                selectOpts?.head || payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                  ? null
                  : []
              return { __spoke_query_v1: true, data: emptyData, count: 0 }
            }

            const canReadComplianceTiers =
              ((callerSpokeRole === 'oversight' &&
                hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'compliance', isFoundryTestNodeKeeper)) ||
                callerSpokeRole === 'wayfinder' ||
                callerSpokeRole === 'admin' ||
                isFoundryTestNodeKeeper)

            let effectiveSelectColumns = selectColumns
            let effectiveSelectOpts = selectOpts
            const injectedModId =
              !canReadComplianceTiers &&
              cleanTable === 'mod_versions' &&
              selectColumns !== '*' &&
              !/\bmod_id\b/.test(selectColumns)
            if (injectedModId) {
              effectiveSelectColumns = `${selectColumns},mod_id`
            }
            const needsPostCountFilter =
              !canReadComplianceTiers &&
              Boolean(selectOpts?.head) &&
              ['mods', 'collections', 'mod_versions'].includes(cleanTable)
            if (needsPostCountFilter) {
              effectiveSelectColumns = cleanTable === 'mod_versions' ? 'mod_id' : 'id, compliance_tier'
              effectiveSelectOpts = undefined
            }

            let q = gameDb.from(cleanTable).select(effectiveSelectColumns, effectiveSelectOpts)
            q = applySpokeQueryModifiers(q, payload)
            const res = await q
            if (res.error) throw res.error

            let responseData = res.data
            let responseCount = res.count ?? null

            if (!canReadComplianceTiers && ['mods', 'collections'].includes(cleanTable) && responseData !== null) {
              const isPublicComplianceRow = (r: any) => {
                if (!r || typeof r !== 'object') return false
                const tier = Number(r.compliance_tier ?? 0)
                return !(tier >= 1 && tier <= 7)
              }
              if (Array.isArray(responseData)) {
                const filtered = responseData.filter(isPublicComplianceRow)
                responseData = needsPostCountFilter ? null : filtered
                responseCount = filtered.length
              } else if (!isPublicComplianceRow(responseData)) {
                responseData = null
                responseCount = 0
              }
            }

            if (!canReadComplianceTiers && cleanTable === 'mod_versions' && responseData !== null) {
              const rowsArr = Array.isArray(responseData) ? responseData : [responseData]
              const modIdsToCheck = Array.from(
                new Set(
                  rowsArr
                    .map((r: any) => {
                      const joinedMod = Array.isArray(r?.mods) ? r.mods[0] : r?.mods
                      if (joinedMod && typeof joinedMod.compliance_tier === 'number') return null
                      return r?.mod_id ? String(r.mod_id) : null
                    })
                    .filter(Boolean)
                )
              ) as string[]

              const restrictedModIds = new Set<string>()
              if (modIdsToCheck.length > 0) {
                for (let i = 0; i < modIdsToCheck.length; i += 200) {
                  const chunk = modIdsToCheck.slice(i, i + 200)
                  const { data: modTiers } = await gameDb
                    .from('mods')
                    .select('id, compliance_tier')
                    .in('id', chunk)
                  for (const m of modTiers || []) {
                    const tier = Number((m as any)?.compliance_tier ?? 0)
                    if (tier >= 1 && tier <= 7) {
                      restrictedModIds.add(String((m as any).id))
                    }
                  }
                }
              }

              const isPublicVersionRow = (r: any) => {
                if (!r || typeof r !== 'object') return false
                const joinedMod = Array.isArray(r?.mods) ? r.mods[0] : r?.mods
                if (joinedMod && typeof joinedMod.compliance_tier === 'number') {
                  const t = Number(joinedMod.compliance_tier)
                  if (t >= 1 && t <= 7) return false
                }
                if (r.mod_id && restrictedModIds.has(String(r.mod_id))) return false
                return true
              }

              if (Array.isArray(responseData)) {
                let filtered = responseData.filter(isPublicVersionRow)
                if (injectedModId) {
                  filtered = filtered.map((r: any) => {
                    if (!r || typeof r !== 'object') return r
                    const { mod_id: _omitted, ...rest } = r
                    return rest
                  })
                }
                responseData = needsPostCountFilter ? null : filtered
                responseCount = filtered.length
              } else if (!isPublicVersionRow(responseData)) {
                responseData = null
                responseCount = 0
              } else if (injectedModId && typeof responseData === 'object') {
                const { mod_id: _omitted, ...rest } = responseData as any
                responseData = rest
              }
            }

            if (!canReadComplianceTiers && responseData !== null) {
              responseData = redactRestrictedEmbeddedRelations(responseData)
            }

            if (
              !isCallerStaff &&
              responseData !== null &&
              ['mason_posts', 'mason_post_comments', 'nexus_assets', 'blueprints', 'collections'].includes(cleanTable)
            ) {
              const hasFlaggedRow = Array.isArray(responseData)
                ? responseData.some((r: any) => r?.has_pending_flag === true)
                : (responseData as any)?.has_pending_flag === true
              if (hasFlaggedRow) {
                const ownedMasons =
                  cleanTable === 'mason_posts' || cleanTable === 'blueprints' || cleanTable === 'collections'
                    ? await getCallerOwnedMasonIds()
                    : new Set<string>()
                const isOwnFlaggedRow = (r: any) => {
                  if (!r || typeof r !== 'object') return false
                  if (r.has_pending_flag !== true) return true
                  if (r.author_id && r.author_id === v_user_id) return true
                  if (r.mason_id && (r.mason_id === v_user_id || ownedMasons.has(String(r.mason_id)))) return true
                  return false
                }
                if (Array.isArray(responseData)) {
                  const filtered = responseData.filter(isOwnFlaggedRow)
                  return { __spoke_query_v1: true, data: filtered, count: filtered.length }
                }
                if (!isOwnFlaggedRow(responseData)) {
                  return { __spoke_query_v1: true, data: null, count: 0 }
                }
              }
            }
            if (cleanTable === 'profiles' && responseData !== null) {
              responseData = stripSpokeProfileDonationFields(responseData)
            }

            if (
              isArchitectOnlyStaff &&
              responseData !== null &&
              ['nexus_reports', 'blueprint_reports', 'content_flags'].includes(cleanTable)
            ) {
              const isArchitectSafeReport = (r: any) => {
                if (!r || typeof r !== 'object') return false
                const reasonText = `${r.reason || ''} ${r.description || ''}`.trim()
                return !/\b(dmca|take\s*it\s*down|report\s*act|legal|copyright|512\(c\)|512\(g\)|223a|2258a|ncii|deepfake|malware|piracy|nsfw|adult|paywall)\b|tier\s*[1-8]|^Nexus Compliance Audit:/i.test(
                  reasonText
                )
              }
              if (Array.isArray(responseData)) {
                const filtered = responseData.filter(isArchitectSafeReport)
                responseData = filtered
                responseCount = filtered.length
              } else if (!isArchitectSafeReport(responseData)) {
                responseData = null
                responseCount = 0
              }
            }

            if (cleanTable === 'scout_suggestions' && responseData !== null) {
              responseData = stripScoutIdentityFields(responseData)
            }

            return { __spoke_query_v1: true, data: responseData, count: responseCount }
          }

          // Mutations: insert | upsert | update | delete
          if (cleanTable === 'profiles') {
            if (op !== 'update') throw new Error('Forbidden direct profile operation')
            const rawVals = payload?.values && typeof payload.values === 'object' ? { ...payload.values } : {}
            delete rawVals.id
            delete rawVals.created_at
            delete rawVals.email
            delete rawVals.dev_build_until
            delete rawVals.donation_credit_cents
            delete rawVals.total_months_unlocked
            const isSelfBanOnly =
              Object.keys(rawVals).length > 0 &&
              rawVals.is_banned === true &&
              Object.keys(rawVals).every((k) => ['is_banned', 'blacklist_reason'].includes(k))
            const isSelfUsernameOnly =
              !isCallerBanned &&
              Object.keys(rawVals).length === 1 &&
              typeof rawVals.username === 'string'
            if (isSelfUsernameOnly || typeof rawVals.username === 'string') {
              const cleanHandle = String(rawVals.username || '').trim().replace(/[\u0000-\u001f\u007f]/g, '')
              if (cleanHandle.length < 2 || cleanHandle.length > 32) {
                throw new Error('Spoke username must be between 2 and 32 characters')
              }
              rawVals.username = cleanHandle
            }
            if (!isCallerStaff && !isSelfBanOnly && !isSelfUsernameOnly) {
              throw new Error('Forbidden: Insufficient permissions to update Spoke profile')
            }
            if (isCallerStaff && !isSelfBanOnly && !isSelfUsernameOnly) {
              if (!Array.isArray(payload?.filters) || payload.filters.length === 0) {
                throw new Error('Refusing unfiltered update on profiles')
              }
              if (isArchitectOnlyStaff) {
                if (rawVals.role !== undefined || rawVals.role_scopes !== undefined) {
                  throw new Error('Forbidden: Architects cannot modify user roles or scopes')
                }
                delete rawVals.is_banned
                delete rawVals.blacklist_reason
                delete rawVals.is_comm_banned
                delete rawVals.comm_blacklist_reason
              }
              if (isOversightOnlyStaff) {
                if (!hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'identities', isFoundryTestNodeKeeper)) {
                  throw new Error('Forbidden: Missing "identities" role scope to update profiles')
                }
                const requestedRole = rawVals.role !== undefined ? String(rawVals.role || '').trim().toLowerCase() : ''
                if (requestedRole && ['wayfinder', 'oversight', 'admin', 'core_dev'].includes(requestedRole)) {
                  throw new Error('Forbidden: Oversight cannot promote users to Wayfinder, Oversight, or Admin roles')
                }
                const { data: matchedProfiles } = await applySpokeQueryFilters(
                  gameDb.from('profiles').select('id, role'),
                  payload.filters
                )
                if (
                  Array.isArray(matchedProfiles) &&
                  matchedProfiles.some((p: any) => ['wayfinder', 'oversight', 'admin'].includes(String(p?.role || '').toLowerCase()))
                ) {
                  throw new Error('Forbidden: Oversight cannot modify Wayfinder, Oversight, or Admin profiles')
                }
                if (rawVals.role_scopes !== undefined) {
                  const targetRoleForScopes =
                    requestedRole ||
                    String((Array.isArray(matchedProfiles) ? matchedProfiles[0]?.role : '') || '').trim().toLowerCase()
                  if (!['architect', 'senior_architect'].includes(targetRoleForScopes)) {
                    throw new Error('Forbidden: Oversight can only assign role scopes for Architect tiers')
                  }
                  rawVals.role_scopes = sanitizeRoleScopesForTarget(targetRoleForScopes, rawVals.role_scopes)
                }
              } else if (rawVals.role_scopes !== undefined) {
                let effectiveTargetRole = rawVals.role !== undefined ? String(rawVals.role || '').trim().toLowerCase() : ''
                if (!effectiveTargetRole) {
                  const { data: matchedProfiles } = await applySpokeQueryFilters(
                    gameDb.from('profiles').select('id, role'),
                    payload.filters
                  )
                  effectiveTargetRole = String((Array.isArray(matchedProfiles) ? matchedProfiles[0]?.role : '') || '').trim().toLowerCase()
                }
                rawVals.role_scopes = sanitizeRoleScopesForTarget(effectiveTargetRole, rawVals.role_scopes)
              }
            }
            let q = gameDb.from('profiles').update(
              isSelfBanOnly
                ? { is_banned: true, blacklist_reason: rawVals.blacklist_reason ?? null }
                : isSelfUsernameOnly
                  ? { username: rawVals.username }
                  : rawVals
            )
            if (!isCallerStaff || isSelfUsernameOnly) {
              q = q.eq('id', v_user_id)
            } else {
              q = applySpokeQueryFilters(q, payload?.filters || [])
            }
            if (payload?.returnSelect !== null && payload?.returnSelect !== undefined) {
              const safeReturnCols =
                !payload.returnSelect || payload.returnSelect === '*'
                  ? 'id, username, role, role_scopes'
                  : payload.returnSelect
              q = q.select(safeReturnCols)
              if (payload?.singleMode === 'single') q = q.single()
              else if (payload?.singleMode === 'maybeSingle') q = q.maybeSingle()
            }
            const res = await q
            if (res.error) throw res.error
            return {
              __spoke_query_v1: true,
              data: stripSpokeProfileDonationFields(res.data),
              count: res.count ?? null,
            }
          }

          if (isCallerBanned) {
            throw new Error('Forbidden: Account is suspended')
          }

          if (STAFF_ONLY_TABLES.has(cleanTable) && !isCallerStaff) {
            throw new Error(`Forbidden: Staff clearance required to modify ${cleanTable}`)
          }
          if (CREATOR_OR_STAFF_TABLES.has(cleanTable)) {
            const isDeleteOwnLegacyContent =
              op === 'delete' &&
              ['mason_posts', 'collections', 'collection_members'].includes(cleanTable)
            const canModifyCreatorTable =
              cleanTable === 'masons' || isDeleteOwnLegacyContent
                ? isCallerCreatorOrStaff || (await getIsCallerVerifiedMason())
                : isCallerStaff || (await getIsCallerVerifiedMason())
            if (!canModifyCreatorTable) {
              throw new Error(`Forbidden: Verified Creator or Staff clearance required to modify ${cleanTable}`)
            }
          }
          if (
            !STAFF_ONLY_TABLES.has(cleanTable) &&
            !CREATOR_OR_STAFF_TABLES.has(cleanTable) &&
            !CITIZEN_TABLES.has(cleanTable) &&
            cleanTable !== 'pwa_push_subscriptions'
          ) {
            throw new Error(`Forbidden: Table ${cleanTable} cannot be modified`)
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

          if (op === 'insert' || op === 'upsert') {
            const isArr = Array.isArray(payload?.values)
            const rows = (isArr ? payload.values : [payload?.values]).map((r: any) =>
              normalizeSpokeTableRow(cleanTable, r)
            )
            if (!isCallerStaff) {
              const ownedMasons =
                cleanTable === 'masons' ||
                cleanTable === 'mason_posts' ||
                cleanTable === 'collections' ||
                cleanTable === 'collection_members' ||
                cleanTable === 'blueprints'
                  ? await getCallerOwnedMasonIds()
                  : new Set<string>()
              for (const row of rows) {
                if (!row || typeof row !== 'object') throw new Error('Invalid payload row')
                if (cleanTable === 'audit_logs') {
                  row.actor_id = v_user_id
                  delete row.id
                } else if (cleanTable === 'mason_post_comments') {
                  if (callerSpokeProfile?.is_comm_banned) {
                    throw new Error('Forbidden: Community posting privileges are suspended')
                  }
                  row.author_id = v_user_id
                  delete row.is_hidden
                } else if (cleanTable === 'mason_post_views') {
                  row.user_id = null
                } else if (
                  cleanTable === 'mason_followers' ||
                  cleanTable === 'mason_post_likes' ||
                  cleanTable === 'dispatch_poll_votes' ||
                  cleanTable === 'pwa_push_subscriptions'
                ) {
                  row.user_id = v_user_id
                } else if (cleanTable === 'blueprints') {
                  if (row.mason_id && row.mason_id !== v_user_id && !ownedMasons.has(String(row.mason_id))) {
                    throw new Error('Forbidden: Blueprint mason_id must belong to caller')
                  }
                  if (!row.mason_id) row.mason_id = v_user_id
                } else if (cleanTable === 'nexus_assets') {
                  const isVerifiedMason = await getIsCallerVerifiedMason()
                  if (!isVerifiedMason) {
                    throw new Error('Forbidden: Verified Creator status is required to publish or update Nexus assets')
                  }
                  row.author_id = v_user_id
                  delete row.is_community_default
                } else if (cleanTable === 'sanctuary_tickets') {
                  row.author_id = (row.author_id === null || row.metadata?.is_anonymous === true) ? null : v_user_id
                  delete row.assigned_to
                  delete row.specialist_ids
                  delete row.escalated_scope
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
                } else if (cleanTable === 'scout_suggestions') {
                  sanitizeScoutWriteRow(row, false)
                } else if (cleanTable === 'notifications') {
                  if (row.user_id && String(row.user_id) !== v_user_id) {
                    throw new Error('Forbidden: Cannot create notification for another citizen')
                  }
                  row.user_id = v_user_id
                  row.actor_id = v_user_id
                } else if (cleanTable === 'citizen_staging_queue') {
                  if (!row.user_token || String(row.user_token).length < 16) {
                    throw new Error('Invalid staging token')
                  }
                  const callerOwnerTag = await getCallerStagingOwnerTag()
                  row.owner_tag = callerOwnerTag
                } else if (cleanTable === 'masons') {
                  delete row.is_verified
                  delete row.followers_count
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
                  if (cleanTable === 'collections') delete row.is_official
                } else if (cleanTable === 'collection_members') {
                  await assertOwnedCollectionSetId(row.set_id)
                } else if (cleanTable === 'mods') {
                  if (row.highlander_group_id !== undefined && !(await getIsCallerVerifiedMason())) {
                    delete row.highlander_group_id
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
                    spokeId: String(_game?.id || _game?.schema_id || 'default'),
                    row,
                    userId: v_user_id,
                  })
                  if (dedup.existingPendingId) {
                    row.__existing_blind_scout_id = dedup.existingPendingId
                  }
                }
              }
            } else {
              if (cleanTable === 'sanctuary_ticket_internal_notes') {
                const hasSupportScope = hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'support', isFoundryTestNodeKeeper)
                if (!hasSupportScope) {
                  for (const row of rows) {
                    const tId = String(row?.ticket_id || '').trim()
                    if (!tId) throw new Error('Missing ticket_id for internal note')
                    const { data: tk } = await gameDb
                      .from('sanctuary_tickets')
                      .select('assigned_to, specialist_ids')
                      .eq('id', tId)
                      .maybeSingle()
                    const isSpecialistOrAssigned =
                      tk?.assigned_to === v_user_id ||
                      (Array.isArray(tk?.specialist_ids) && tk.specialist_ids.includes(v_user_id))
                    if (!isSpecialistOrAssigned) {
                      throw new Error('Forbidden: Missing "support" role scope or specialist assignment on this ticket')
                    }
                  }
                }
              } else {
                assertSpokeStaffMutationScope({
                  table: cleanTable,
                  callerSpokeRole,
                  callerRoleScopes,
                  isFoundryTestNodeKeeper,
                  isOversightOnlyStaff,
                  isArchitectOnlyStaff,
                  values: rows[0],
                })
              }
              for (const row of rows) {
                if (cleanTable === 'mason_post_views' && row && typeof row === 'object') {
                  row.user_id = null
                }
                if (cleanTable === 'scout_suggestions') {
                  sanitizeScoutWriteRow(row, true)
                }
                await enforceArchitectSubmissionCompliance(gameDb, cleanTable, row, true)
              }
            }

            if (isArchitectOnlyStaff && (cleanTable === 'mods' || cleanTable === 'collections')) {
              for (const row of rows) {
                if (row && typeof row === 'object' && Number(row.compliance_tier || 0) >= 1) {
                  row.compliance_tier = Math.min(4, Math.max(1, Math.round(Number(row.compliance_tier))))
                  row.status = 'pending'
                }
              }
            }

            if (isOversightOnlyStaff && cleanTable === 'masons') {
              for (const row of rows) {
                if (row?.profile_id) {
                  const { data: targetProf } = await gameDb
                    .from('profiles')
                    .select('role')
                    .eq('id', row.profile_id)
                    .maybeSingle()
                  if (targetProf && ['wayfinder', 'oversight', 'admin'].includes(String(targetProf.role || '').toLowerCase())) {
                    throw new Error('Forbidden: Oversight cannot link Creators to Wayfinder or Oversight accounts')
                  }
                }
              }
            }

            if (
              !isCallerStaff &&
              cleanTable === 'scout_suggestions' &&
              rows.some((r: any) => r && typeof r === 'object' && r.__existing_blind_scout_id)
            ) {
              const mergedResults: any[] = []
              for (const row of rows) {
                if (!row || typeof row !== 'object') continue
                const existingId = row.__existing_blind_scout_id
                const cleanRow: Record<string, any> = { ...row }
                delete cleanRow.__existing_blind_scout_id
                let rowData: any = null
                let rowErr: any = null
                for (let attempt = 0; attempt < 5; attempt++) {
                  let q = existingId
                    ? gameDb.from('scout_suggestions').update(cleanRow).eq('id', existingId)
                    : op === 'upsert'
                      ? gameDb.from('scout_suggestions').upsert(cleanRow, payload?.upsertOpts || undefined)
                      : gameDb.from('scout_suggestions').insert(cleanRow)
                  if (payload?.returnSelect !== null && payload?.returnSelect !== undefined) {
                    q = q.select(payload.returnSelect || '*')
                    if (payload?.singleMode === 'single') q = q.single()
                    else if (payload?.singleMode === 'maybeSingle') q = q.maybeSingle()
                  }
                  const res = await q
                  rowData = res.data
                  rowErr = res.error
                  if (!rowErr) break
                  const missingCol = String(rowErr.message || '').match(/Could not find the '([^']+)' column/i)?.[1]
                  if (missingCol && Object.prototype.hasOwnProperty.call(cleanRow, missingCol)) {
                    delete cleanRow[missingCol]
                    continue
                  }
                  break
                }
                if (rowErr) throw rowErr
                if (Array.isArray(rowData)) mergedResults.push(...rowData)
                else if (rowData !== null && rowData !== undefined) mergedResults.push(rowData)
              }
              const formattedOut =
                payload?.returnSelect === null || payload?.returnSelect === undefined
                  ? null
                  : payload?.singleMode === 'single' || payload?.singleMode === 'maybeSingle'
                    ? (mergedResults[0] ?? null)
                    : mergedResults
              return {
                __spoke_query_v1: true,
                data: stripScoutIdentityFields(formattedOut),
                count: null,
              }
            }

            for (const row of rows) {
              if (row && typeof row === 'object') {
                delete row.__existing_blind_scout_id
              }
            }

            let currentBody: any = isArr ? rows : rows[0]
            let resData: any = null
            let resErr: any = null
            for (let attempt = 0; attempt < 5; attempt++) {
              let q =
                op === 'upsert'
                  ? gameDb.from(cleanTable).upsert(currentBody, payload?.upsertOpts || undefined)
                  : gameDb.from(cleanTable).insert(currentBody)
              if (payload?.returnSelect !== null && payload?.returnSelect !== undefined) {
                const defaultSafeReturn =
                  cleanTable === 'profiles'
                    ? 'id, username, role, role_scopes'
                    : cleanTable === 'mason_followers'
                      ? 'mason_id'
                      : cleanTable === 'mason_post_likes'
                        ? 'id, post_id'
                        : cleanTable === 'dispatch_poll_votes'
                          ? 'id, broadcast_id, poll_id, option_id'
                          : '*'
                q = q.select(!payload.returnSelect || payload.returnSelect === '*' ? defaultSafeReturn : payload.returnSelect)
                if (payload?.singleMode === 'single') q = q.single()
                else if (payload?.singleMode === 'maybeSingle') q = q.maybeSingle()
              }
              const res = await q
              resData = res.data
              resErr = res.error
              if (!resErr) break
              if (resErr.code === '23503' && cleanTable === 'audit_logs') {
                if (Array.isArray(currentBody)) {
                  currentBody = currentBody.map((r: any) =>
                    r && typeof r === 'object' ? { ...r, actor_id: null } : r
                  )
                } else if (currentBody && typeof currentBody === 'object') {
                  currentBody = { ...currentBody, actor_id: null }
                }
                continue
              }
              const missingCol = String(resErr.message || '').match(/Could not find the '([^']+)' column/i)?.[1]
              if (missingCol) {
                if (Array.isArray(currentBody)) {
                  currentBody = currentBody.map((r: any) => {
                    if (r && typeof r === 'object') {
                      const next = { ...r }
                      delete next[missingCol]
                      return next
                    }
                    return r
                  })
                  continue
                } else if (currentBody && typeof currentBody === 'object' && Object.prototype.hasOwnProperty.call(currentBody, missingCol)) {
                  delete currentBody[missingCol]
                  continue
                }
              }
              break
            }
            if (resErr) {
              if (resErr.code === '23505' && cleanTable === 'mason_post_views') {
                return { __spoke_query_v1: true, data: [currentBody], count: 1 }
              }
              if (
                resErr.code === '23505' &&
                cleanTable === 'scout_suggestions' &&
                !Array.isArray(currentBody) &&
                currentBody?.dna_hash &&
                currentBody?.dedup_blind_tag
              ) {
                const patchRow = { ...currentBody }
                delete patchRow.id
                let raceQ: any = gameDb
                  .from('scout_suggestions')
                  .update(patchRow)
                  .eq('dna_hash', currentBody.dna_hash)
                  .eq('dedup_blind_tag', currentBody.dedup_blind_tag)
                  .eq('status', 'pending')
                if (payload?.returnSelect !== null && payload?.returnSelect !== undefined) {
                  raceQ = raceQ.select(payload.returnSelect || '*')
                  if (payload?.singleMode === 'single') raceQ = raceQ.single()
                  else if (payload?.singleMode === 'maybeSingle') raceQ = raceQ.maybeSingle()
                }
                const raceRes = await raceQ
                if (raceRes.error) throw raceRes.error
                return {
                  __spoke_query_v1: true,
                  data: stripScoutIdentityFields(raceRes.data),
                  count: null,
                }
              }
              throw resErr
            }
            if (cleanTable === 'nexus_reports' || cleanTable === 'blueprint_reports' || cleanTable === 'content_flags') {
              for (const insertedRow of rows) {
                if (!insertedRow || typeof insertedRow !== 'object') continue
                try {
                  if (cleanTable === 'nexus_reports' && insertedRow.asset_id) {
                    await gameDb.from('nexus_assets').update({ has_pending_flag: true }).eq('id', insertedRow.asset_id)
                  } else if (cleanTable === 'blueprint_reports' && insertedRow.blueprint_id) {
                    await gameDb.from('blueprints').update({ has_pending_flag: true }).eq('id', insertedRow.blueprint_id)
                  } else if (cleanTable === 'content_flags' && insertedRow.content_id) {
                    const normCt = String(insertedRow.content_type || '').toLowerCase()
                    const cTable =
                      normCt === 'collection' || normCt === 'collections'
                        ? 'collections'
                        : normCt === 'comment' || normCt === 'mason_post_comment'
                          ? 'mason_post_comments'
                          : normCt === 'post' || normCt === 'mason_post'
                            ? 'mason_posts'
                            : normCt === 'broadcast' || normCt === 'system_broadcast'
                              ? 'system_broadcasts'
                              : normCt === 'nexus_asset' || normCt === 'nexus_assets'
                                ? 'nexus_assets'
                                : null
                    // Audit #4.2: Never set mods.has_pending_flag = true from unverified Citizen content_flags
                    if (cTable) {
                      await gameDb.from(cTable).update({ has_pending_flag: true }).eq('id', insertedRow.content_id)
                    }
                  }
                  await writeSafeAuditLog(gameDb, {
                    action:
                      cleanTable === 'content_flags'
                        ? `Submitted Community Content Flag (${String(insertedRow.content_type || 'content')})`
                        : cleanTable === 'blueprint_reports'
                          ? 'Submitted Blueprint Report'
                          : 'Submitted Nexus Asset Report',
                    target_table: cleanTable,
                    target_name: String(
                      insertedRow.content_id ||
                        insertedRow.blueprint_id ||
                        insertedRow.asset_id ||
                        cleanTable
                    ),
                    actor_id: null,
                    reason: String(insertedRow.reason || 'Flagged for moderation review').slice(0, 500),
                    changes: {
                      status: { to: 'pending' },
                    },
                  })
                } catch {
                  // Gracefully ignore if older Spoke schema does not yet have has_pending_flag
                }
              }
            }
            return {
              __spoke_query_v1: true,
              data: cleanTable === 'scout_suggestions' ? stripScoutIdentityFields(resData) : resData,
              count: null,
            }
          }

          if (op === 'update' || op === 'delete') {
            if (cleanTable === 'audit_logs') {
              throw new Error('Forbidden: Audit logs are immutable')
            }
            if (!Array.isArray(payload?.filters) || payload.filters.length === 0) {
              throw new Error(`Refusing unfiltered ${op} on ${cleanTable}`)
            }

            let updateVals = payload?.values && typeof payload.values === 'object'
              ? { ...payload.values }
              : {}
            if (op === 'update') {
              assertNoOversizedInlineImageBlobs(cleanTable, updateVals)
              if (cleanTable === 'scout_suggestions') {
                delete updateVals.submitter_id
                delete updateVals.dedup_blind_tag
              }
            }

            if (isArchitectOnlyStaff && op === 'update' && (cleanTable === 'mods' || cleanTable === 'collections')) {
              if (Number(updateVals.compliance_tier || 0) >= 1) {
                updateVals.compliance_tier = Math.min(4, Math.max(1, Math.round(Number(updateVals.compliance_tier))))
                updateVals.status = 'pending'
              }
            }

            if (isOversightOnlyStaff && cleanTable === 'masons' && updateVals.profile_id) {
              const { data: targetProf } = await gameDb
                .from('profiles')
                .select('role')
                .eq('id', updateVals.profile_id)
                .maybeSingle()
              if (targetProf && ['wayfinder', 'oversight', 'admin'].includes(String(targetProf.role || '').toLowerCase())) {
                throw new Error('Forbidden: Oversight cannot link Creators to Wayfinder or Oversight accounts')
              }
            }

            if (isCallerStaff) {
              if (cleanTable === 'sanctuary_tickets' || cleanTable === 'sanctuary_ticket_internal_notes') {
                const hasSupportScope = hasSpokeStaffScope(callerSpokeRole, callerRoleScopes, 'support', isFoundryTestNodeKeeper)
                if (!hasSupportScope) {
                  if (cleanTable === 'sanctuary_tickets') {
                    const { data: matchedTickets } = await applySpokeQueryFilters(
                      gameDb.from('sanctuary_tickets').select('id, assigned_to, specialist_ids'),
                      payload.filters
                    )
                    const rows = Array.isArray(matchedTickets) ? matchedTickets : []
                    const allowed =
                      rows.length > 0 &&
                      rows.every(
                        (t: any) =>
                          t?.assigned_to === v_user_id ||
                          (Array.isArray(t?.specialist_ids) && t.specialist_ids.includes(v_user_id))
                      )
                    if (!allowed) {
                      throw new Error('Forbidden: Missing "support" role scope or specialist assignment on this ticket')
                    }
                  } else {
                    const { data: matchedNotes } = await applySpokeQueryFilters(
                      gameDb.from('sanctuary_ticket_internal_notes').select('id, ticket_id'),
                      payload.filters
                    )
                    const notes = Array.isArray(matchedNotes) ? matchedNotes : []
                    const tIds = Array.from(new Set(notes.map((n: any) => n?.ticket_id).filter(Boolean)))
                    const { data: allowedTickets } =
                      tIds.length > 0
                        ? await gameDb.from('sanctuary_tickets').select('id, assigned_to, specialist_ids').in('id', tIds)
                        : { data: [] }
                    const allowedSet = new Set(
                      (allowedTickets || [])
                        .filter(
                          (t: any) =>
                            t?.assigned_to === v_user_id ||
                            (Array.isArray(t?.specialist_ids) && t.specialist_ids.includes(v_user_id))
                        )
                        .map((t: any) => String(t.id))
                    )
                    if (notes.length === 0 || !notes.every((n: any) => allowedSet.has(String(n?.ticket_id || '')))) {
                      throw new Error('Forbidden: Missing "support" role scope or specialist assignment on this ticket')
                    }
                  }
                }
              } else {
                assertSpokeStaffMutationScope({
                  table: cleanTable,
                  callerSpokeRole,
                  callerRoleScopes,
                  isFoundryTestNodeKeeper,
                  isOversightOnlyStaff,
                  isArchitectOnlyStaff,
                  values: updateVals,
                })
              }
            }

            if (!isCallerStaff) {
              if (cleanTable === 'masons') {
                delete updateVals.is_verified
                delete updateVals.followers_count
                delete updateVals.profile_id
              } else if (cleanTable === 'nexus_assets') {
                if (op === 'update') {
                  const isVerifiedMason = await getIsCallerVerifiedMason()
                  if (!isVerifiedMason) {
                    throw new Error('Forbidden: Verified Creator status is required to publish or update Nexus assets')
                  }
                }
                delete updateVals.is_community_default
                delete updateVals.author_id
              } else if (cleanTable === 'mason_posts') {
                if (op === 'update') {
                  const isVerifiedMason = await getIsCallerVerifiedMason()
                  if (!isVerifiedMason) {
                    throw new Error('Forbidden: Verified Creator status is required to publish or update Comm-Link dispatches')
                  }
                }
              } else if (cleanTable === 'collections') {
                if (op === 'update') {
                  const isVerifiedMason = await getIsCallerVerifiedMason()
                  if (!isVerifiedMason) {
                    throw new Error('Forbidden: Verified Creator status is required to publish or update Nexus collections')
                  }
                }
                delete updateVals.is_official
                if (Number(updateVals.compliance_tier || 0) >= 1) {
                  updateVals.compliance_tier = Math.min(4, Math.max(1, Math.round(Number(updateVals.compliance_tier))))
                  updateVals.status = 'pending'
                }
              } else if (cleanTable === 'mods') {
                if (updateVals.highlander_group_id !== undefined && !(await getIsCallerVerifiedMason())) {
                  delete updateVals.highlander_group_id
                }
                if (Number(updateVals.compliance_tier || 0) >= 1) {
                  updateVals.compliance_tier = Math.min(4, Math.max(1, Math.round(Number(updateVals.compliance_tier))))
                  updateVals.status = 'pending'
                }
              } else if (cleanTable === 'mason_post_comments') {
                delete updateVals.is_hidden
                delete updateVals.author_id
              } else if (cleanTable === 'sanctuary_tickets') {
                if (op === 'delete') throw new Error('Forbidden: Citizens/Creators cannot delete tickets')
                delete updateVals.id
                delete updateVals.created_at
                delete updateVals.author_id
                delete updateVals.assigned_to
                delete updateVals.specialist_ids
                delete updateVals.escalated_scope
                delete updateVals.ticket_type
                delete updateVals.target_mod_id
                delete updateVals.target_blueprint_id
                if (callerSpokeRole !== 'mason') {
                  if (
                    updateVals.status !== undefined &&
                    String(updateVals.status || '').trim().toLowerCase() !== 'closed'
                  ) {
                    throw new Error('Forbidden: Citizens may only close their own tickets')
                  }
                }
              } else if (cleanTable === 'nexus_reports' || cleanTable === 'blueprint_reports') {
                if (op === 'delete' || callerSpokeRole !== 'mason') {
                  throw new Error(`Forbidden: Staff clearance required to ${op} ${cleanTable}`)
                }
                const nextStatus = String(updateVals.status || '').trim().toLowerCase()
                if (!['resolved', 'dismissed'].includes(nextStatus)) {
                  throw new Error(`Forbidden: Creators may only mark ${cleanTable} as resolved or dismissed`)
                }
                updateVals = { status: nextStatus }
              } else if (cleanTable === 'citizen_staging_queue' && op === 'update') {
                updateVals.owner_tag = await getCallerStagingOwnerTag()
              }

              if (
                op === 'update' &&
                updateVals.mason_id !== undefined &&
                (cleanTable === 'mason_posts' || cleanTable === 'collections' || cleanTable === 'mods')
              ) {
                const ownedMasonsCheck = await getCallerOwnedMasonIds()
                if (!ownedMasonsCheck.has(String(updateVals.mason_id))) {
                  throw new Error(`Forbidden: ${cleanTable} mason_id must belong to your Creator profile`)
                }
              }
            }

            if (isArchitectOnlyStaff && cleanTable === 'sanctuary_tickets') {
              const restrictedCats = await loadArchitectRestrictedCategorySet(gameDb)
              const { data: candidateTickets } = await applySpokeQueryFilters(
                gameDb.from('sanctuary_tickets').select('id, ticket_type, title, escalated_scope, metadata'),
                payload?.filters || []
              )
              if (
                Array.isArray(candidateTickets) &&
                candidateTickets.some((t: any) => isArchitectRestrictedSpokeTicketRow(t, restrictedCats))
              ) {
                throw new Error('Forbidden: Architects cannot access or modify legal, DMCA, compliance, or security tickets')
              }
            }

            let q = op === 'update'
              ? gameDb.from(cleanTable).update(updateVals)
              : gameDb.from(cleanTable).delete()

            q = applySpokeQueryFilters(q, payload.filters)

            if (!isCallerStaff) {
              const ownedMasons = await getCallerOwnedMasonIds()
              if (cleanTable === 'mason_post_comments') {
                q = q.eq('author_id', v_user_id)
              } else if (
                cleanTable === 'mason_followers' ||
                cleanTable === 'mason_post_likes' ||
                cleanTable === 'dispatch_poll_votes' ||
                cleanTable === 'notifications' ||
                cleanTable === 'pwa_push_subscriptions'
              ) {
                q = q.eq('user_id', v_user_id)
              } else if (cleanTable === 'nexus_assets') {
                q = q.eq('author_id', v_user_id)
              } else if (cleanTable === 'masons') {
                q = q.eq('profile_id', v_user_id)
              } else if (cleanTable === 'mason_posts' || cleanTable === 'collections') {
                const mIds = Array.from(ownedMasons)
                if (mIds.length === 0) throw new Error('Forbidden: No owned Creator profile')
                q = q.in('mason_id', mIds)
              } else if (cleanTable === 'collection_members') {
                const mIds = Array.from(ownedMasons)
                if (mIds.length === 0) throw new Error('Forbidden: No owned Creator profile')
                const { data: myCols } = await gameDb
                  .from('collections')
                  .select('id')
                  .in('mason_id', mIds)
                const ownedSetIds = (myCols || []).map((c: any) => String(c.id))
                if (ownedSetIds.length === 0) throw new Error('Forbidden: No owned collections')
                if (op === 'update' && updateVals.set_id !== undefined && !ownedSetIds.includes(String(updateVals.set_id))) {
                  throw new Error('Forbidden: Collection set_id must belong to your Creator profile')
                }
                q = q.in('set_id', ownedSetIds)
              } else if (cleanTable === 'mods') {
                if (op === 'delete') throw new Error('Forbidden: Creators cannot delete cloud registry artifacts directly')
                const mIds = Array.from(ownedMasons)
                if (mIds.length === 0) throw new Error('Forbidden: No owned Creator profile')
                q = q.in('mason_id', mIds)
              } else if (cleanTable === 'mod_versions') {
                const ownedMods = Array.from(await getCallerOwnedModIds())
                if (ownedMods.length === 0) throw new Error('Forbidden: No owned artifacts')
                if (op === 'update' && updateVals.mod_id !== undefined && !ownedMods.includes(String(updateVals.mod_id))) {
                  throw new Error('Forbidden: mod_versions mod_id must belong to your owned artifacts')
                }
                q = q.in('mod_id', ownedMods)
              } else if (cleanTable === 'mod_bundles') {
                const ownedMods = Array.from(await getCallerOwnedModIds())
                if (ownedMods.length === 0) throw new Error('Forbidden: No owned artifacts')
                if (op === 'update' && updateVals.primary_id !== undefined && !ownedMods.includes(String(updateVals.primary_id))) {
                  throw new Error('Forbidden: mod_bundles primary_id must belong to your owned artifacts')
                }
                q = q.in('primary_id', ownedMods)
              } else if (cleanTable === 'mod_dependencies' || cleanTable === 'mod_relationships') {
                const ownedMods = Array.from(await getCallerOwnedModIds())
                if (ownedMods.length === 0) throw new Error('Forbidden: No owned artifacts')
                if (op === 'update' && updateVals.parent_id !== undefined && !ownedMods.includes(String(updateVals.parent_id))) {
                  throw new Error(`Forbidden: ${cleanTable} parent_id must belong to your owned artifacts`)
                }
                q = q.in('parent_id', ownedMods)
              } else if (cleanTable === 'version_dependencies') {
                const ownedMods = Array.from(await getCallerOwnedModIds())
                if (ownedMods.length === 0) throw new Error('Forbidden: No owned artifacts')
                const { data: myVers } = await gameDb.from('mod_versions').select('dna_hash').in('mod_id', ownedMods)
                const ownedHashes = (myVers || []).map((v: any) => String(v.dna_hash)).filter(Boolean)
                if (ownedHashes.length === 0) throw new Error('Forbidden: No owned version hashes')
                if (op === 'update' && updateVals.parent_hash !== undefined && !ownedHashes.includes(String(updateVals.parent_hash))) {
                  throw new Error('Forbidden: version_dependencies parent_hash must belong to your owned artifacts')
                }
                q = q.in('parent_hash', ownedHashes)
              } else if (
                cleanTable === 'logical_conflicts' ||
                cleanTable === 'community_groups' ||
                cleanTable === 'community_group_members' ||
                cleanTable === 'homestead_workbench_templates'
              ) {
                throw new Error('Forbidden: Staff clearance required to modify shared conflict/group matrix')
              } else if (cleanTable === 'citizen_staging_queue') {
                const callerOwnerTag = await getCallerStagingOwnerTag()
                const legacyOwnerTag = await computeLegacyStagingOwnerTag(v_user_id)
                const acceptedTags = new Set([callerOwnerTag, legacyOwnerTag])
                if (hubUserId !== v_user_id) {
                  acceptedTags.add(await computeLegacyStagingOwnerTag(hubUserId))
                  try {
                    const { data: hubRpcTag } = await gameDb.rpc('compute_spoke_staging_owner_tag', {
                      p_user_id: hubUserId,
                    })
                    if (typeof hubRpcTag === 'string' && hubRpcTag.length >= 32) {
                      acceptedTags.add(hubRpcTag)
                    }
                  } catch {}
                }
                const hasBoundFilter = Array.isArray(payload?.filters) && payload.filters.some(
                  (f: any) =>
                    (f?.method === 'eq' || f?.method === 'in') &&
                    Array.isArray(f?.args) &&
                    ['id', 'user_token'].includes(String(f.args[0] || ''))
                )
                if (!hasBoundFilter) {
                  throw new Error('Forbidden: Staging queue mutation requires id or user_token filter')
                }
                const { data: matchedStaging } = await applySpokeQueryFilters(
                  gameDb.from('citizen_staging_queue').select('id, owner_tag'),
                  payload.filters
                )
                if (
                  Array.isArray(matchedStaging) &&
                  matchedStaging.some((r: any) => r?.owner_tag && !acceptedTags.has(String(r.owner_tag)))
                ) {
                  throw new Error('Forbidden: Staging queue ownership mismatch')
                }
                const tagFilter = ['owner_tag.is.null', ...Array.from(acceptedTags).map((t) => `owner_tag.eq.${t}`)].join(',')
                q = q.or(tagFilter)
              } else if (cleanTable === 'blueprints') {
                const mIds = [v_user_id, ...Array.from(ownedMasons)]
                q = q.in('mason_id', mIds)
              } else if (cleanTable === 'sanctuary_tickets') {
                if (op === 'delete') throw new Error('Forbidden: Citizens/Creators cannot delete tickets')
                if (callerSpokeRole === 'mason') {
                  const ownedModIds = await getCallerOwnedModIds()
                  const masonIdsArr = [v_user_id, ...Array.from(ownedMasons)]
                  const { data: myBps } = await gameDb
                    .from('blueprints')
                    .select('id')
                    .in('mason_id', masonIdsArr)
                  const ownedBpIds = new Set((myBps || []).map((b: any) => String(b.id)))
                  const { data: matchedTickets, error: matchErr } = await applySpokeQueryFilters(
                    gameDb
                      .from('sanctuary_tickets')
                      .select('id, author_id, assigned_to, specialist_ids, target_mod_id, target_blueprint_id, metadata'),
                    payload.filters
                  )
                  if (matchErr) throw matchErr
                  const rows = Array.isArray(matchedTickets) ? matchedTickets : []
                  const isOwnedTicket = (t: any) => {
                    if (!t) return false
                    if (t.author_id === v_user_id || t.assigned_to === v_user_id) return true
                    if (Array.isArray(t.specialist_ids) && t.specialist_ids.includes(v_user_id)) return true
                    if (t.target_mod_id && ownedModIds.has(String(t.target_mod_id))) return true
                    if (t.target_blueprint_id && ownedBpIds.has(String(t.target_blueprint_id))) return true
                    const meta = t.metadata || {}
                    if (
                      meta.target_user_id === v_user_id ||
                      meta.target_mason === v_user_id ||
                      meta.mason_id === v_user_id
                    ) {
                      return true
                    }
                    if (meta.target_mason && ownedMasons.has(String(meta.target_mason))) return true
                    if (meta.mason_id && ownedMasons.has(String(meta.mason_id))) return true
                    if (meta.target_mod_id && ownedModIds.has(String(meta.target_mod_id))) return true
                    return false
                  }
                  if (rows.length === 0 || !rows.every(isOwnedTicket)) {
                    throw new Error('Forbidden: Ticket does not belong to you or your Creator artifacts')
                  }
                  q = q.in('id', rows.map((t: any) => t.id))
                } else {
                  q = q.eq('author_id', v_user_id)
                }
              } else if (cleanTable === 'blueprint_reports') {
                if (op === 'delete' || callerSpokeRole !== 'mason') {
                  throw new Error(`Forbidden: Staff clearance required to ${op} ${cleanTable}`)
                }
                const masonIdsArr = [v_user_id, ...Array.from(ownedMasons)]
                const { data: myBps } = await gameDb
                  .from('blueprints')
                  .select('id')
                  .in('mason_id', masonIdsArr)
                const ownedBpIds = (myBps || [])
                  .map((b: any) => b?.id)
                  .filter((id: any) => id !== null && id !== undefined)
                if (ownedBpIds.length === 0) {
                  throw new Error('Forbidden: No owned blueprints')
                }
                q = q.in('blueprint_id', ownedBpIds)
              } else if (cleanTable === 'nexus_reports') {
                if (op === 'delete' || callerSpokeRole !== 'mason') {
                  throw new Error(`Forbidden: Staff clearance required to ${op} ${cleanTable}`)
                }
                const masonIdsArr = [v_user_id, ...Array.from(ownedMasons)]
                const [{ data: myAssets }, { data: myBps }] = await Promise.all([
                  gameDb.from('nexus_assets').select('id').eq('author_id', v_user_id),
                  gameDb.from('blueprints').select('id').in('mason_id', masonIdsArr),
                ])
                const ownedTargetIds = Array.from(
                  new Set(
                    [...(myAssets || []), ...(myBps || [])]
                      .map((item: any) => item?.id)
                      .filter((id: any) => id !== null && id !== undefined)
                      .map((id: any) => String(id))
                  )
                )
                if (ownedTargetIds.length === 0) {
                  throw new Error('Forbidden: No owned Nexus assets or blueprints')
                }
                q = q.in('asset_id', ownedTargetIds)
              } else if (
                cleanTable === 'content_flags' ||
                cleanTable === 'malware_reports' ||
                cleanTable === 'scout_suggestions' ||
                cleanTable === 'homestead_lab_logs'
              ) {
                throw new Error(`Forbidden: Staff clearance required to ${op} ${cleanTable}`)
              }
            }

            if (payload?.returnSelect !== null && payload?.returnSelect !== undefined) {
              const safeReturnCols =
                !payload.returnSelect || payload.returnSelect === '*'
                  ? 'id, username, role, role_scopes'
                  : payload.returnSelect
              q = q.select(safeReturnCols)
              if (payload?.singleMode === 'single') q = q.single()
              else if (payload?.singleMode === 'maybeSingle') q = q.maybeSingle()
            }

            const res = await q
            if (res.error) throw res.error
            return {
              __spoke_query_v1: true,
              data: cleanTable === 'scout_suggestions' ? stripScoutIdentityFields(res.data) : res.data,
              count: res.count ?? null,
            }
          }

          throw new Error(`Unsupported spoke_query op: ${op}`)
        }

        if (action === 'spoke_query_batch') {
          const queries = Array.isArray(payload?.queries) ? payload.queries.slice(0, 32) : []
          const results = await Promise.all(
            queries.map(async (qSpec: any) => {
              try {
                const out = await executeSingleSpokeQuery(qSpec)
                return { ok: true, ...out }
              } catch (err: any) {
                return { ok: false, error: sanitizeGatewayErrorMessage(err) }
              }
            })
          )
          return { __spoke_batch_v1: true, results }
        }

        return await executeSingleSpokeQuery(payload)
}
