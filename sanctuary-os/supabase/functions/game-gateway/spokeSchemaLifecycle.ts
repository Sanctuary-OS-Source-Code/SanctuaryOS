/// <reference path="../deno.d.ts" />
/**
 * Spoke Schema Update Lifecycle (Keepers Core).
 *
 * Sovereign boundary: Keepers Core NEVER applies SQL to a Partner Spoke. This module only (a) observes each Spoke's
 * published schema version through the read-only `get_spoke_schema_version()` RPC, (b) records Partners Agreement
 * escalations (Warning -> Strike) once a release's grace window lapses, and (c) auto-resolves those escalations the
 * moment the Wayfinder applies the update themselves.
 */
import { UUID_REGEX, createSpokeClient } from './cryptoEnvelope.ts'
import { resolveGameWithServiceKey } from './spokeAccessAndOwnership.ts'
import { notifySpokeWayfindersBestEffort } from './spokeInfractionActions.ts'
import {
  LATEST_SPOKE_SCHEMA_VERSION,
  SPOKE_SCHEMA_RELEASES,
  mergeHubSpokeReleaseRows,
  resolveSchemaEscalation,
  type SpokeSchemaRelease,
} from './spokeSchemaReleases.ts'

async function loadEffectiveSpokeReleases(supabaseAdmin: any): Promise<SpokeSchemaRelease[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from('spoke_schema_releases')
      .select('*')
      .eq('is_active', true)
      .order('version', { ascending: true })
    if (!error && Array.isArray(data) && data.length > 0) {
      return mergeHubSpokeReleaseRows(data, SPOKE_SCHEMA_RELEASES)
    }
  } catch {
    // Table may not be migrated yet — fall back to static defaults.
  }
  return SPOKE_SCHEMA_RELEASES
}

const SCHEMA_INFRACTION_TYPE = 'schema_update_overdue'
const SWEEP_INTERVAL_SECONDS = 24 * 60 * 60
const SWEEP_SECRET_KEY = 'last_spoke_schema_lag_sweep_epoch'

function isMissingRelationError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase()
  return String(err?.code || '') === '42P01' || msg.includes('does not exist') || msg.includes('schema cache')
}

export interface SpokeMigrationReceiptCheck {
  applied: boolean
  observedVersion?: number
  source?: 'live_spoke_rpc' | 'live_spoke_migrations' | 'hub_audit_receipt'
}

/**
 * Idempotent pre-Strike receipt verifier: before recording a formal Strike, double-checks both the Spoke's live
 * `get_spoke_schema_version()` / `public.schema_migrations` receipt and Keepers Core's own signed-apply audit
 * receipt so a completed-but-unsynced Spoke is never flagged by mistake.
 */
export async function verifySpokeMigrationReceiptBeforeStrike(params: {
  supabaseAdmin: any
  spokeId: string
  targetVersion: number
}): Promise<SpokeMigrationReceiptCheck> {
  const { supabaseAdmin, spokeId, targetVersion } = params
  // 1. Live Spoke probe (authoritative migration receipt in Spoke Postgres)
  try {
    const resolved = await resolveGameWithServiceKey(supabaseAdmin, spokeId)
    if (resolved?.game?.supabase_url && resolved?.serviceKey) {
      const spokeDb = createSpokeClient(
        resolved.game.supabase_url,
        resolved.game.supabase_anon_key || '',
        resolved.serviceKey
      )
      const { data: liveVer } = await spokeDb.rpc('get_spoke_schema_version')
      if (typeof liveVer === 'number' && Number.isFinite(liveVer) && liveVer >= targetVersion) {
        return { applied: true, observedVersion: liveVer, source: 'live_spoke_rpc' }
      }
      const { data: migRow } = await spokeDb
        .from('schema_migrations')
        .select('version')
        .gte('version', targetVersion)
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle()
      const migVer = Number(migRow?.version || 0)
      if (Number.isFinite(migVer) && migVer >= targetVersion) {
        return { applied: true, observedVersion: migVer, source: 'live_spoke_migrations' }
      }
    }
  } catch {
    // Fall through to Hub attestation receipt check
  }

  // 2. Hub dual-audit attestation receipt (covers transient Spoke blip right after one-click apply)
  try {
    const { data: receipts } = await supabaseAdmin
      .from('audit_logs')
      .select('id, action, changes, details')
      .eq('target_id', spokeId)
      .eq('action', 'Applied Signed Spoke Schema Release (One-Click)')
      .order('created_at', { ascending: false })
      .limit(5)
    for (const row of receipts || []) {
      const toVer = Number(
        row?.changes?.spoke_schema_version?.to ??
          row?.changes?.applied_version?.to ??
          0
      )
      if (Number.isFinite(toVer) && toVer >= targetVersion) {
        return { applied: true, observedVersion: toVer, source: 'hub_audit_receipt' }
      }
      const text = `${String(row?.details || '')} ${JSON.stringify(row?.changes || {})}`
      if (new RegExp(`\\bv?${targetVersion}\\b`).test(text)) {
        return { applied: true, observedVersion: targetVersion, source: 'hub_audit_receipt' }
      }
    }
  } catch {
    // Ignore if audit_logs schema differs
  }

  return { applied: false }
}

/**
 * Resolves open `schema_update_overdue` infractions the Spoke has satisfied, then issues any escalation still owed.
 * Safe to call on every health check: dedupe is enforced in code and by `uq_spoke_infractions_schema_update_open`.
 */
export async function reconcileSpokeSchemaInfractions(params: {
  supabaseAdmin: any
  spokeId: string
  spokeName: string
  currentVersion: number
  nowMs?: number
  /** Optional override for unit tests; defaults to live Spoke + Hub receipt verification. */
  verifyReceiptBeforeStrike?: (targetVersion: number) => Promise<SpokeMigrationReceiptCheck>
}): Promise<{ resolved: number; issued: string | null }> {
  const { supabaseAdmin, spokeId, spokeName, currentVersion } = params
  const nowMs = params.nowMs ?? Date.now()
  const out = { resolved: 0, issued: null as string | null }
  if (!UUID_REGEX.test(spokeId) || !Number.isFinite(currentVersion) || currentVersion <= 0) return out

  const { data: openRows, error: openErr } = await supabaseAdmin
    .from('spoke_compliance_infractions')
    .select('id, severity, status, metadata')
    .eq('spoke_id', spokeId)
    .eq('infraction_type', SCHEMA_INFRACTION_TYPE)
    .neq('status', 'resolved')
  if (openErr) {
    if (isMissingRelationError(openErr)) return out
    throw openErr
  }

  const nowIso = new Date(nowMs).toISOString()
  const stillOpen: any[] = []
  for (const row of openRows || []) {
    const target = Number(row?.metadata?.target_schema_version || 0)
    if (target > 0 && currentVersion >= target) {
      const { error: resErr } = await supabaseAdmin
        .from('spoke_compliance_infractions')
        .update({
          status: 'resolved',
          resolved_at: nowIso,
          resolution_notes: `Auto-resolved: Spoke applied schema v${currentVersion} (required v${target}).`,
          updated_at: nowIso,
        })
        .eq('id', row.id)
      if (!resErr) out.resolved++
    } else {
      stillOpen.push(row)
    }
  }

  const effectiveReleases = await loadEffectiveSpokeReleases(supabaseAdmin)
  const latestReleaseVer = effectiveReleases.reduce(
    (max, r) => Math.max(max, r.version),
    LATEST_SPOKE_SCHEMA_VERSION
  )
  const esc = resolveSchemaEscalation(currentVersion, nowMs, effectiveReleases)
  if (esc.stage === 'none' || !esc.release) return out
  const release: SpokeSchemaRelease = esc.release
  const target = String(release.version)
  const hasForTarget = (sev: string) =>
    stillOpen.some((r) => String(r?.severity) === sev && String(r?.metadata?.target_schema_version) === target)

  // Normal/High-Priority escalate one rung per sweep (Warning -> Strike); Critical/skipWarningStep jumps straight to Strike.
  const skipsWarning = Boolean(release.skipWarningStep || release.priority === 'critical')
  let severity: 'warning' | 'strike' | null = null
  if (skipsWarning && esc.stage === 'strike') {
    if (!hasForTarget('strike')) severity = 'strike'
  } else if (!hasForTarget('warning') && !hasForTarget('strike')) {
    severity = 'warning'
  } else if (esc.stage === 'strike' && !hasForTarget('strike')) {
    severity = 'strike'
  }
  if (!severity) return out

  // Idempotent pre-Strike receipt guardrail: verify the Spoke has not already applied the release before issuing a Strike.
  if (severity === 'strike') {
    const receipt = params.verifyReceiptBeforeStrike
      ? await params.verifyReceiptBeforeStrike(release.version)
      : await verifySpokeMigrationReceiptBeforeStrike({
          supabaseAdmin,
          spokeId,
          targetVersion: release.version,
        })
    if (receipt.applied) {
      const confirmedVer = Math.max(release.version, Number(receipt.observedVersion || 0))
      try {
        await supabaseAdmin
          .from('sanctuary_games')
          .update({ spoke_schema_version: confirmedVer, spoke_schema_checked_at: nowIso })
          .eq('id', spokeId)
      } catch {}
      for (const row of stillOpen) {
        const rowTarget = Number(row?.metadata?.target_schema_version || 0)
        if (rowTarget > 0 && confirmedVer >= rowTarget) {
          const { error: resErr } = await supabaseAdmin
            .from('spoke_compliance_infractions')
            .update({
              status: 'resolved',
              resolved_at: nowIso,
              resolution_notes: `Auto-resolved via pre-strike receipt check (${receipt.source || 'receipt'}): Spoke applied schema v${confirmedVer}.`,
              updated_at: nowIso,
            })
            .eq('id', row.id)
          if (!resErr) out.resolved++
        }
      }
      return out
    }
  }

  const title =
    severity === 'warning'
      ? `Spoke Schema Update Overdue — v${currentVersion} → v${release.version}`
      : `Unresolved Spoke Schema Update — v${release.version} still not applied`
  const reason = [
    `Spoke schema release v${release.version}${release.security ? ' (security)' : ''} was published ${release.publishedAt.slice(0, 10)} and has not been applied.`,
    release.summary,
    severity === 'warning'
      ? `Apply it from Wayfinder Operations → Spoke Health → Schema Update (copy the update SQL into your Supabase SQL Editor). This Warning escalates to a Strike ${release.strikeAfterDays} days after publication.`
      : 'Formal Partners Agreement Strike following the prior Warning. Further non-compliance may proceed to Cut the Cord review.',
    'Keepers Core never modifies Partner Spoke databases; this infraction auto-resolves as soon as the update is detected.',
  ].join('\n\n')

  const { data: created, error: insErr } = await supabaseAdmin
    .from('spoke_compliance_infractions')
    .insert({
      spoke_id: spokeId,
      spoke_name: spokeName || 'Partner Spoke',
      infraction_type: SCHEMA_INFRACTION_TYPE,
      severity,
      title,
      reason,
      status: 'open',
      issued_by: null,
      metadata: {
        target_schema_version: release.version,
        observed_schema_version: currentVersion,
        latest_schema_version: latestReleaseVer,
        security_release: release.security,
        priority: release.priority,
        auto_issued: true,
      },
    })
    .select('id')
    .maybeSingle()
  if (insErr) {
    // 23505 = partial unique index race (another isolate already issued it); 23514 = Hub not yet on migration 0012.
    if (['23505', '23514'].includes(String(insErr.code || ''))) return out
    throw insErr
  }
  out.issued = severity
  await notifySpokeWayfindersBestEffort({
    supabaseAdmin,
    spokeId,
    referenceId: created?.id ? String(created.id) : null,
    message: `Keepers Core recorded a ${severity.toUpperCase()}: ${title}. Apply the schema update from Wayfinder Operations → Spoke Health.`,
  })
  return out
}

/** Daily (persistently throttled) probe of every active Partner Spoke's schema version + escalation reconcile. */
export async function runSpokeSchemaLagSweep(
  supabaseAdmin: any,
  opts?: { force?: boolean; nowMs?: number }
): Promise<Record<string, any>> {
  const nowMs = opts?.nowMs ?? Date.now()
  const nowEpoch = Math.floor(nowMs / 1000)
  const summary: Record<string, any> = { probed: 0, resolved: 0, warnings: 0, strikes: 0, skipped: false }

  if (!opts?.force) {
    try {
      const { data: lastRaw } = await supabaseAdmin.rpc('internal_get_runtime_secret', { p_key: SWEEP_SECRET_KEY })
      const last = Number(String(lastRaw || '0').trim()) || 0
      if (last > 0 && nowEpoch - last < SWEEP_INTERVAL_SECONDS) {
        return { ...summary, skipped: true }
      }
    } catch {}
  }
  try {
    await supabaseAdmin.rpc('internal_set_runtime_secret', { p_key: SWEEP_SECRET_KEY, p_value: String(nowEpoch) })
  } catch {}

  const { data: spokes } = await supabaseAdmin
    .from('sanctuary_games')
    .select('id, name, is_active, is_keepers_only')
    .eq('is_active', true)
    .limit(200)

  for (const sp of spokes || []) {
    if (sp?.is_keepers_only) continue
    const spokeId = String(sp?.id || '')
    try {
      const resolved = await resolveGameWithServiceKey(supabaseAdmin, spokeId)
      if (!resolved?.game?.supabase_url || !resolved?.serviceKey) continue
      const spokeDb = createSpokeClient(
        resolved.game.supabase_url,
        resolved.game.supabase_anon_key || '',
        resolved.serviceKey
      )
      const { data: verNum, error: verErr } = await spokeDb.rpc('get_spoke_schema_version')
      if (verErr || typeof verNum !== 'number' || !Number.isFinite(verNum)) continue
      summary.probed++
      const nowIso = new Date(nowMs).toISOString()
      const { error: updErr } = await supabaseAdmin
        .from('sanctuary_games')
        .update({ spoke_schema_version: verNum, spoke_schema_checked_at: nowIso })
        .eq('id', spokeId)
      if (updErr && String(updErr.message || '').includes('spoke_schema_checked_at')) {
        await supabaseAdmin.from('sanctuary_games').update({ spoke_schema_version: verNum }).eq('id', spokeId)
      }
      const rec = await reconcileSpokeSchemaInfractions({
        supabaseAdmin,
        spokeId,
        spokeName: String(sp?.name || ''),
        currentVersion: verNum,
        nowMs,
      })
      summary.resolved += rec.resolved
      if (rec.issued === 'warning') summary.warnings++
      if (rec.issued === 'strike') summary.strikes++
    } catch (err) {
      console.warn('Spoke schema lag sweep warning:', err)
    }
  }
  return summary
}
