/// <reference path="../deno.d.ts" />
/**
 * Spoke Schema Release Registry (Keepers Core side).
 *
 * Every published Spoke schema release beyond the v16 readiness baseline is listed here with its publish date and
 * escalation windows. Live overrides in `public.spoke_schema_releases` (managed via Keepers Core -> Partner Spokes
 * -> Spoke Logic) take precedence when present. Keepers Core NEVER modifies a Partner Spoke database: when a Spoke
 * lags behind a release, the Wayfinder sees an "Update Available" prompt, and only after the grace windows lapse
 * does the daily statutory watchdog record a Partners Agreement Warning, then a Strike (or straight to Strike for
 * Critical fast-track releases). Keep in sync with `src/utils/spokeSchemaReleases.ts`.
 */
export type SpokeReleasePriority = 'normal' | 'high' | 'critical'

export interface SpokeSchemaRelease {
  version: number
  migration: string
  publishedAt: string // ISO date (UTC)
  priority: SpokeReleasePriority
  security: boolean
  warningAfterDays: number
  strikeAfterDays: number
  skipWarningStep?: boolean
  summary: string
}

export const SPOKE_SCHEMA_BASELINE_VERSION = 16

export const SPOKE_SCHEMA_RELEASES: SpokeSchemaRelease[] = [
  {
    version: 17,
    migration: '0017_statutory_watchdog_flood_drain',
    publishedAt: '2026-12-20T00:00:00Z',
    priority: 'normal',
    security: false,
    warningAfterDays: 21,
    strikeAfterDays: 45,
    skipWarningStep: false,
    summary: 'Statutory watchdog flood drain (TAKE IT DOWN Hour-36 holds drain 500 rows oldest-first).',
  },
  {
    version: 18,
    migration: '0018_red_team_hardening',
    publishedAt: '2026-12-21T00:00:00Z',
    priority: 'high',
    security: true,
    warningAfterDays: 14,
    strikeAfterDays: 30,
    skipWarningStep: false,
    summary:
      'Security hardening: hardware-ban injection fix, session scrubber status, signature algorithm tags, and corrected health inspector.',
  },
  {
    version: 19,
    migration: '0019_concurrency_and_privilege_hardening',
    publishedAt: '2026-12-25T00:00:00Z',
    priority: 'high',
    security: true,
    warningAfterDays: 14,
    strikeAfterDays: 30,
    skipWarningStep: false,
    summary:
      'Concurrency & privilege hardening: Founding Wayfinder lock, atomic WebAuthn challenge burn, in-DB Ed25519 relink verification, bulk-ingest ownership clamp, and column privilege guards.',
  },
]

export const LATEST_SPOKE_SCHEMA_VERSION = SPOKE_SCHEMA_RELEASES.reduce(
  (max, r) => Math.max(max, r.version),
  SPOKE_SCHEMA_BASELINE_VERSION
)

export function mergeHubSpokeReleaseRows(
  rows: Array<Record<string, any>> | null | undefined,
  fallback: SpokeSchemaRelease[] = SPOKE_SCHEMA_RELEASES
): SpokeSchemaRelease[] {
  if (!Array.isArray(rows) || rows.length === 0) return fallback
  const byVersion = new Map<number, SpokeSchemaRelease>()
  for (const r of fallback) byVersion.set(r.version, r)
  for (const row of rows) {
    if (row?.is_active === false) continue
    const version = Number(row?.version || 0)
    if (!Number.isFinite(version) || version <= SPOKE_SCHEMA_BASELINE_VERSION) continue
    const base = byVersion.get(version)
    const rawPri = String(row?.priority || '').trim().toLowerCase()
    const priority: SpokeReleasePriority =
      rawPri === 'critical' || rawPri === 'high' || rawPri === 'normal'
        ? rawPri
        : base?.priority || 'normal'
    byVersion.set(version, {
      version,
      migration: String(row?.migration_name || base?.migration || `00${version}_spoke_release`),
      publishedAt: String(row?.published_at || base?.publishedAt || new Date().toISOString()),
      priority,
      security: priority !== 'normal',
      warningAfterDays: Math.max(0, Number(row?.warning_after_days ?? base?.warningAfterDays ?? 21)),
      strikeAfterDays: Math.max(1, Number(row?.strike_after_days ?? base?.strikeAfterDays ?? 45)),
      skipWarningStep: Boolean(row?.skip_warning_step ?? (priority === 'critical' || base?.skipWarningStep)),
      summary: String(row?.summary || base?.summary || ''),
    })
  }
  return Array.from(byVersion.values()).sort((a, b) => a.version - b.version)
}

export function pendingSpokeSchemaReleases(
  currentVersion: number,
  releases: SpokeSchemaRelease[] = SPOKE_SCHEMA_RELEASES
): SpokeSchemaRelease[] {
  return releases.filter((r) => r.version > currentVersion).sort((a, b) => a.version - b.version)
}

export type SchemaEscalationStage = 'none' | 'warning' | 'strike'

/** Highest escalation stage owed for a Spoke at `currentVersion`, with the release that drives it. */
export function resolveSchemaEscalation(
  currentVersion: number,
  nowMs: number = Date.now(),
  releases: SpokeSchemaRelease[] = SPOKE_SCHEMA_RELEASES
): { stage: SchemaEscalationStage; release: SpokeSchemaRelease | null; daysOverdue: number } {
  let best: { stage: SchemaEscalationStage; release: SpokeSchemaRelease | null; daysOverdue: number } = {
    stage: 'none',
    release: null,
    daysOverdue: 0,
  }
  const rank = { none: 0, warning: 1, strike: 2 } as const
  for (const r of pendingSpokeSchemaReleases(currentVersion, releases)) {
    const ageDays = Math.floor((nowMs - Date.parse(r.publishedAt)) / 86_400_000)
    const skipWarning = Boolean(r.skipWarningStep || r.priority === 'critical')
    const stage: SchemaEscalationStage =
      ageDays >= r.strikeAfterDays
        ? 'strike'
        : !skipWarning && ageDays >= r.warningAfterDays
          ? 'warning'
          : 'none'
    if (rank[stage] > rank[best.stage]) {
      best = {
        stage,
        release: r,
        daysOverdue: ageDays - (stage === 'strike' ? r.strikeAfterDays : r.warningAfterDays),
      }
    }
  }
  return best
}
