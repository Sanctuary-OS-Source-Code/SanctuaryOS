/**
 * Spoke Schema Release Registry (client side).
 *
 * A Spoke on an older schema is NOT broken — it is simply missing a newer published release. This registry powers the
 * Wayfinder "Schema Update Available" tile / card / side panel and builds the exact SQL the Wayfinder applies
 * (one-click signed release or one-time manual setup). Keepers Core never applies it for them (sovereign Spoke
 * boundary); ignored releases escalate Warning -> Strike after the grace windows below (or skip directly to Strike
 * for Critical / fast-track security releases). Live metadata overrides come from `public.spoke_schema_releases`
 * managed in Keepers Core -> Partner Spokes -> Spoke Logic; keep defaults in sync with
 * `supabase/functions/game-gateway/spokeSchemaReleases.ts`.
 */
import spokeMigV17Raw from "../../../migrations/spoke/0017_statutory_watchdog_flood_drain.sql?raw";
import spokeMigV18Raw from "../../../migrations/spoke/0018_red_team_hardening.sql?raw";
import spokeMigV19Raw from "../../../migrations/spoke/0019_concurrency_and_privilege_hardening.sql?raw";
import releaseSignaturesRaw from "../../../migrations/spoke/release-signatures.json?raw";

interface ReleaseSignatureEntry {
  file: string;
  sha256: string;
  signature_b64: string;
}

export const RELEASE_SIGNATURES: Record<string, ReleaseSignatureEntry> = (() => {
  try {
    return (JSON.parse(String(releaseSignaturesRaw || "{}"))?.releases || {}) as Record<string, ReleaseSignatureEntry>;
  } catch {
    return {};
  }
})();

/** Release SQL exactly as signed offline (LF-normalized so the in-database SHA-256 matches the signature). */
export function normalizeReleaseSql(sql: string): string {
  return String(sql || "").replace(/\r\n/g, "\n");
}

export type SpokeReleasePriority = "normal" | "high" | "critical";

export interface SpokeSchemaReleaseInfo {
  version: number;
  migration: string;
  publishedAt: string;
  priority: SpokeReleasePriority;
  /** True for high-priority or critical security releases. */
  security: boolean;
  warningAfterDays: number;
  strikeAfterDays: number;
  skipWarningStep?: boolean;
  title?: string;
  summary?: string;
  changes?: string[];
  sql: string;
}

export const SPOKE_SCHEMA_BASELINE_VERSION = 16;
/** First Spoke schema that ships `apply_signed_spoke_schema_release()` (one-click signed updates). */
export const ONE_CLICK_MIN_SPOKE_SCHEMA_VERSION = 18;

export const SPOKE_SCHEMA_RELEASES: SpokeSchemaReleaseInfo[] = [
  {
    version: 17,
    migration: "0017_statutory_watchdog_flood_drain",
    publishedAt: "2026-12-20T00:00:00Z",
    priority: "normal",
    security: false,
    warningAfterDays: 21,
    strikeAfterDays: 45,
    skipWarningStep: false,
    title: "Statutory Watchdog Flood Drain",
    summary:
      "Lets the automatic 36-hour takedown safeguard clear up to 500 pending notices per pass, oldest first, so a sudden flood of filings is handled in one sweep.",
    changes: [
      "Updates the background watchdog function only — no tables, columns, or community data change.",
      "Takedown holds now process oldest-first, up to 500 per 15-minute pass (was 25).",
    ],
    sql: spokeMigV17Raw,
  },
  {
    version: 18,
    migration: "0018_red_team_hardening",
    publishedAt: "2026-12-21T00:00:00Z",
    priority: "high",
    security: true,
    warningAfterDays: 14,
    strikeAfterDays: 30,
    skipWarningStep: false,
    title: "Security Hardening",
    summary:
      "Closes a hardware-ban injection path, reports whether session IP scrubbing is active, adds signature algorithm tags for future post-quantum keys, and fixes the health check falsely reporting locked-down tables as missing permissions.",
    changes: [
      "Hardware bans: only staff and the Hub gateway can add entries; self-bans go through a new atomic RPC that suspends the caller.",
      "Adds two columns (signing key algorithm, lineage root algorithm) defaulting to Ed25519 — existing rows are kept.",
      "Records whether the session IP/User-Agent scrubber trigger is attached and exposes a status check.",
      "Refreshes the health inspector, readiness validator, and self-repair RPCs (fixes the false permission drift).",
      "Installs one-click updates: future releases apply with a single button after Keepers' signature is verified inside your database.",
    ],
    sql: spokeMigV18Raw,
  },
  {
    version: 19,
    migration: "0019_concurrency_and_privilege_hardening",
    publishedAt: "2026-12-25T00:00:00Z",
    priority: "high",
    security: true,
    warningAfterDays: 14,
    strikeAfterDays: 30,
    skipWarningStep: false,
    title: "Concurrency & Privilege Hardening",
    summary:
      "Hardens Founding Wayfinder bootstrap, WebAuthn single-use challenge consumption, Ed25519 severed-Creator relink attestation, bulk ingestion ownership clamps, and column-level privilege guards.",
    changes: [
      "Serializes Founding Wayfinder bootstrap under an advisory lock with duplicate-username resilience and role-clobber protection.",
      "Consumes WebAuthn challenges atomically before touching credentials to block replay races.",
      "Verifies detached Ed25519 attestation signatures in-database for severed-Creator relinks and restricts bulk catalog ingestion to owned Creator profiles.",
      "Attaches column-level BEFORE INSERT OR UPDATE privilege guards on catalog, ticket, and application tables, removes DDL from STABLE inspectors, and tightens staging/ledger RLS.",
    ],
    sql: spokeMigV19Raw,
  },
];

export const LATEST_SPOKE_SCHEMA_VERSION = SPOKE_SCHEMA_RELEASES.reduce(
  (max, r) => Math.max(max, r.version),
  SPOKE_SCHEMA_BASELINE_VERSION
);

const DAY_MS = 86_400_000;
/** Normal updates shift from Blue -> Amber this many days before the Compliance Warning lands. */
export const WARNING_APPROACHING_LEAD_DAYS = 5;

export function normalizeReleasePriority(raw: unknown, fallbackSecurity = false): SpokeReleasePriority {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "critical" || v === "high" || v === "normal") return v;
  return fallbackSecurity ? "high" : "normal";
}

/** Merge live Hub `public.spoke_schema_releases` rows with bundled SQL defaults. */
export function mergeHubSpokeReleases(
  hubRows: Array<Record<string, any>> | null | undefined,
  bundled: SpokeSchemaReleaseInfo[] = SPOKE_SCHEMA_RELEASES
): SpokeSchemaReleaseInfo[] {
  if (!Array.isArray(hubRows) || hubRows.length === 0) return bundled;
  const byVersion = new Map<number, SpokeSchemaReleaseInfo>();
  for (const b of bundled) byVersion.set(b.version, b);
  for (const row of hubRows) {
    if (row?.is_active === false) continue;
    const version = Number(row?.version || 0);
    if (!Number.isFinite(version) || version <= SPOKE_SCHEMA_BASELINE_VERSION) continue;
    const base = byVersion.get(version);
    const priority = normalizeReleasePriority(row?.priority, base?.security ?? false);
    const changes = Array.isArray(row?.changes)
      ? row.changes.map((c: any) => String(c || "").trim()).filter(Boolean)
      : base?.changes || [];
    byVersion.set(version, {
      version,
      migration: String(row?.migration_name || base?.migration || `00${version}_spoke_release`),
      publishedAt: String(row?.published_at || base?.publishedAt || new Date().toISOString()),
      priority,
      security: priority !== "normal",
      warningAfterDays: Math.max(0, Number(row?.warning_after_days ?? base?.warningAfterDays ?? 21)),
      strikeAfterDays: Math.max(1, Number(row?.strike_after_days ?? base?.strikeAfterDays ?? 45)),
      skipWarningStep: Boolean(row?.skip_warning_step ?? (priority === "critical" || base?.skipWarningStep)),
      title: String(row?.title || base?.title || `Version ${version}`),
      summary: String(row?.summary || base?.summary || ""),
      changes,
      sql: base?.sql || "",
    });
  }
  return Array.from(byVersion.values()).sort((a, b) => a.version - b.version);
}

export function pendingSpokeSchemaReleases(
  currentVersion: number,
  releases: SpokeSchemaReleaseInfo[] = SPOKE_SCHEMA_RELEASES
): SpokeSchemaReleaseInfo[] {
  if (!Number.isFinite(currentVersion) || currentVersion <= 0) return [];
  return releases
    .filter((r) => r.version > currentVersion)
    .sort((a, b) => a.version - b.version);
}

export type SpokeSchemaUpdateUrgency =
  | "current"
  | "available"
  | "warning_soon"
  | "warning_due"
  | "strike_due";

export type SpokeUpdateTone = "success" | "accent" | "warning" | "danger";

export interface SpokeSchemaUpdateTimeline {
  urgency: SpokeSchemaUpdateUrgency;
  /** Visual severity color: Blue (accent) -> Amber (warning) -> Red (danger). */
  tone: SpokeUpdateTone;
  /** Highest priority among pending releases. */
  highestPriority: SpokeReleasePriority;
  /** Earliest publish date across pending releases. */
  publishedAt: Date | null;
  /** Earliest date a Warning is (or was) due across pending releases (null if skipped). */
  warningDueAt: Date | null;
  /** Earliest date a Strike is (or was) due across pending releases. */
  strikeDueAt: Date | null;
  /** True when a pending Critical/fast-track release skips the Warning step straight to Strike. */
  skipsWarningStep: boolean;
  hasSecurityRelease: boolean;
}

const PRIORITY_RANK: Record<SpokeReleasePriority, number> = {
  normal: 0,
  high: 1,
  critical: 2,
};

export function resolveSpokeSchemaUpdateTimeline(
  currentVersion: number,
  nowMs: number = Date.now(),
  releases: SpokeSchemaReleaseInfo[] = SPOKE_SCHEMA_RELEASES
): SpokeSchemaUpdateTimeline {
  const pending = pendingSpokeSchemaReleases(currentVersion, releases);
  if (pending.length === 0) {
    return {
      urgency: "current",
      tone: "success",
      highestPriority: "normal",
      publishedAt: null,
      warningDueAt: null,
      strikeDueAt: null,
      skipsWarningStep: false,
      hasSecurityRelease: false,
    };
  }
  let earliestPublished = Infinity;
  let warningDue = Infinity;
  let strikeDue = Infinity;
  let highestPriority: SpokeReleasePriority = "normal";
  let skipsWarningStep = false;

  for (const r of pending) {
    const published = Date.parse(r.publishedAt);
    if (Number.isFinite(published)) {
      earliestPublished = Math.min(earliestPublished, published);
      if (r.skipWarningStep || r.priority === "critical") {
        skipsWarningStep = true;
      } else {
        warningDue = Math.min(warningDue, published + r.warningAfterDays * DAY_MS);
      }
      strikeDue = Math.min(strikeDue, published + r.strikeAfterDays * DAY_MS);
    }
    if (PRIORITY_RANK[r.priority] > PRIORITY_RANK[highestPriority]) {
      highestPriority = r.priority;
    }
  }

  const warningDueAt = !skipsWarningStep && Number.isFinite(warningDue) ? new Date(warningDue) : null;
  const strikeDueAt = Number.isFinite(strikeDue) ? new Date(strikeDue) : null;
  const publishedAt = Number.isFinite(earliestPublished) ? new Date(earliestPublished) : null;

  let urgency: SpokeSchemaUpdateUrgency = "available";
  if (nowMs >= strikeDue) {
    urgency = "strike_due";
  } else if (!skipsWarningStep && nowMs >= warningDue) {
    urgency = "warning_due";
  } else if (
    !skipsWarningStep &&
    Number.isFinite(warningDue) &&
    warningDue - nowMs <= WARNING_APPROACHING_LEAD_DAYS * DAY_MS
  ) {
    urgency = "warning_soon";
  }

  // Color progression:
  // - Normal: Blue (accent) -> Amber (warning) when closing in on or at Warning -> Red (danger) for Strike.
  // - High Priority: skips Blue -> starts Amber (warning), escalates to Red (danger) for Strike.
  // - Critical / skipWarningStep: skips Warning -> Red (danger) immediately.
  let tone: SpokeUpdateTone = "accent";
  if (urgency === "strike_due" || highestPriority === "critical" || skipsWarningStep) {
    tone = "danger";
  } else if (
    urgency === "warning_due" ||
    urgency === "warning_soon" ||
    highestPriority === "high"
  ) {
    tone = "warning";
  }

  return {
    urgency,
    tone,
    highestPriority,
    publishedAt,
    warningDueAt,
    strikeDueAt,
    skipsWarningStep,
    hasSecurityRelease: pending.some((r) => r.security || r.priority !== "normal"),
  };
}

/** Combine timeline tone with any open Keepers Core escalations (open Strike -> danger, open Warning -> warning). */
export function resolveSpokeUpdateTone(
  timeline: SpokeSchemaUpdateTimeline,
  openEscalations: Array<{ severity?: string }> = []
): SpokeUpdateTone {
  if (openEscalations.some((e) => String(e?.severity) === "strike")) return "danger";
  if (timeline.tone === "danger") return "danger";
  if (openEscalations.some((e) => String(e?.severity) === "warning")) return "warning";
  return timeline.tone;
}

/**
 * Builds the incremental update script for exactly the releases this Spoke is missing, in order, followed by a
 * self-repair pass. Every official migration is idempotent, so re-running it is safe.
 */
export function buildPendingSpokeSchemaUpdateSql(
  currentVersion: number,
  releases: SpokeSchemaReleaseInfo[] = SPOKE_SCHEMA_RELEASES
): string {
  const pending = pendingSpokeSchemaReleases(currentVersion, releases).filter((r) => Boolean(r.sql));
  if (pending.length === 0) return "";
  const parts = pending.map(
    (r) => `-- ===== Sanctuary OS Spoke schema v${r.version} (${r.migration}) =====\n${normalizeReleaseSql(r.sql).trim()}\n`
  );
  parts.push("SELECT public.repair_spoke_database_health();");
  return parts.join("\n");
}

/** Window event any surface can dispatch to open the Schema Update side panel. */
export const OPEN_SPOKE_SCHEMA_UPDATE_EVENT = "sanctuary-open-spoke-schema-update";
/** Window event dispatched after a successful verify so tiles/cards refresh their version. */
export const SPOKE_SCHEMA_VERSION_CHANGED_EVENT = "sanctuary-spoke-schema-version-changed";
/** Window event dispatched when Keepers Core edits `public.spoke_schema_releases`. */
export const SPOKE_SCHEMA_RELEASES_CHANGED_EVENT = "sanctuary-spoke-schema-releases-changed";
