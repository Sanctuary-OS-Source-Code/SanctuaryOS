/// <reference path="../deno.d.ts" />
import { UUID_REGEX } from './cryptoEnvelope.ts'

export const AUDIT_DIFF_MARKER = '\n---AUDIT_DIFF---\n'

export type GatewayAuditChanges = Record<
  string,
  { from?: unknown; to?: unknown }
>

function serializeAuditReasonWithDiff(
  baseReason: string,
  changes?: GatewayAuditChanges | null
): string {
  const cleanBase = String(baseReason || '').trim() || 'Automated Compliance Action'
  if (!changes || typeof changes !== 'object' || Object.keys(changes).length === 0) {
    return cleanBase
  }
  if (cleanBase.includes(AUDIT_DIFF_MARKER)) {
    return cleanBase
  }
  try {
    return `${cleanBase}${AUDIT_DIFF_MARKER}${JSON.stringify(changes)}`
  } catch {
    return cleanBase
  }
}

export interface SafeAuditLogRow {
  action: string
  target_table: string
  target_name?: string | null
  actor_id?: string | null
  reason?: string | null
  game_name?: string | null
  changes?: GatewayAuditChanges | null
}

export async function writeSafeAuditLog(
  db: any,
  row: SafeAuditLogRow
): Promise<boolean> {
  if (!db || !row?.action || !row?.target_table) return false

  const cleanActorId =
    row.actor_id && UUID_REGEX.test(String(row.actor_id).trim())
      ? String(row.actor_id).trim()
      : null

  const serializedReason = serializeAuditReasonWithDiff(
    String(row.reason || row.action),
    row.changes
  )

  let payload: Record<string, any> = {
    action: String(row.action).trim(),
    target_table: String(row.target_table).trim(),
    target_name: row.target_name ? String(row.target_name).trim().slice(0, 300) : null,
    actor_id: cleanActorId,
    reason: serializedReason,
  }

  if (row.game_name) {
    payload.game_name = String(row.game_name).trim()
  }
  if (row.changes && Object.keys(row.changes).length > 0) {
    payload.changes = row.changes
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { error } = await db.from('audit_logs').insert(payload)
      if (!error) return true

      if (error.code === '23503' && payload.actor_id !== null) {
        payload = { ...payload, actor_id: null }
        continue
      }

      const msg = String(error.message || '')
      const missingCol = msg.match(/Could not find the '([^']+)' column/i)?.[1]
      if (missingCol && Object.prototype.hasOwnProperty.call(payload, missingCol)) {
        const next = { ...payload }
        delete next[missingCol]
        payload = next
        continue
      }
      if (msg.includes('changes') && Object.prototype.hasOwnProperty.call(payload, 'changes')) {
        const next = { ...payload }
        delete next.changes
        payload = next
        continue
      }
      if (msg.includes('game_name') && Object.prototype.hasOwnProperty.call(payload, 'game_name')) {
        const next = { ...payload }
        delete next.game_name
        payload = next
        continue
      }

      console.warn('Gateway audit_logs insert warning:', error.code, error.message)
      return false
    } catch (err) {
      console.warn('Gateway audit_logs exception:', err)
      return false
    }
  }
  return false
}

export async function writeDualAuditLog(params: {
  supabaseAdmin?: any
  gameDb?: any
  gameId?: string | null
  gameName?: string | null
  actorId?: string | null
  actorRole?: string | null
  action: string
  hubTable?: string
  spokeTable?: string
  targetType?: string
  targetId?: string | null
  targetName?: string | null
  hubTargetName?: string | null
  spokeTargetName?: string | null
  reason?: string | null
  details?: Record<string, unknown> | null
  changes?: GatewayAuditChanges | null
}): Promise<void> {
  const {
    supabaseAdmin,
    gameDb,
    gameName,
    actorId,
    action,
    hubTable,
    spokeTable,
    targetType,
    targetId,
    targetName,
    hubTargetName,
    spokeTargetName,
    reason,
    details,
    changes,
  } = params

  const resolvedHubTable = hubTable || targetType || 'audit_logs'
  const resolvedTargetName = targetName ?? targetId ?? null
  const resolvedReason =
    reason ??
    (details && typeof details === 'object'
      ? JSON.stringify(details).slice(0, 380)
      : action)

  const tasks: Promise<boolean>[] = []

  if (supabaseAdmin) {
    tasks.push(
      writeSafeAuditLog(supabaseAdmin, {
        action,
        target_table: resolvedHubTable,
        target_name: hubTargetName ?? resolvedTargetName,
        actor_id: actorId ?? null,
        reason: resolvedReason,
        game_name: gameName || 'Keepers Core',
        changes: changes ?? null,
      })
    )
  }

  if (gameDb) {
    tasks.push(
      writeSafeAuditLog(gameDb, {
        action,
        target_table: spokeTable || resolvedHubTable,
        target_name: spokeTargetName ?? resolvedTargetName,
        actor_id: actorId ?? null,
        reason: resolvedReason,
        changes: changes ?? null,
      })
    )
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks)
  }
}
