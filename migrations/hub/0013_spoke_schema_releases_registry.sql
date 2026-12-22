-- ============================================================================
-- SANCTUARY OS HUB MIGRATION 0013: SPOKE SCHEMA RELEASES REGISTRY
-- ============================================================================
-- Moves Spoke SQL release metadata (priority, publish date, warning/strike
-- grace windows, skip-warning fast-track, title, summary, and change bullets)
-- into a Keeper-managed Hub table so Keepers Core -> Partner Spokes -> Spoke
-- Logic controls rollout timing and escalation policy without hardcoding dates.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.spoke_schema_releases (
  version INTEGER PRIMARY KEY CHECK (version > 16),
  migration_name TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high', 'critical')),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  warning_after_days INTEGER NOT NULL DEFAULT 21 CHECK (warning_after_days >= 0),
  strike_after_days INTEGER NOT NULL DEFAULT 45 CHECK (strike_after_days >= 1),
  skip_warning_step BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.spoke_schema_releases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hub_spoke_schema_releases_select" ON public.spoke_schema_releases;
CREATE POLICY "hub_spoke_schema_releases_select" ON public.spoke_schema_releases
  FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS "hub_spoke_schema_releases_insert" ON public.spoke_schema_releases;
CREATE POLICY "hub_spoke_schema_releases_insert" ON public.spoke_schema_releases
  FOR INSERT TO authenticated WITH CHECK (sanctuary_internal.is_hub_staff());

DROP POLICY IF EXISTS "hub_spoke_schema_releases_update" ON public.spoke_schema_releases;
CREATE POLICY "hub_spoke_schema_releases_update" ON public.spoke_schema_releases
  FOR UPDATE TO authenticated
  USING (sanctuary_internal.is_hub_staff())
  WITH CHECK (sanctuary_internal.is_hub_staff());

DROP POLICY IF EXISTS "hub_spoke_schema_releases_delete" ON public.spoke_schema_releases;
CREATE POLICY "hub_spoke_schema_releases_delete" ON public.spoke_schema_releases
  FOR DELETE TO authenticated USING (sanctuary_internal.is_hub_staff());

GRANT SELECT ON public.spoke_schema_releases TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.spoke_schema_releases TO authenticated;
GRANT ALL ON public.spoke_schema_releases TO service_role;

INSERT INTO public.spoke_schema_releases (
  version,
  migration_name,
  title,
  summary,
  changes,
  priority,
  published_at,
  warning_after_days,
  strike_after_days,
  skip_warning_step,
  is_active
) VALUES
  (
    17,
    '0017_statutory_watchdog_flood_drain',
    'Statutory Watchdog Flood Drain',
    'Lets the automatic 36-hour takedown safeguard clear up to 500 pending notices per pass, oldest first, so a sudden flood of filings is handled in one sweep.',
    '["Updates the background watchdog function only — no tables, columns, or community data change.", "Takedown holds now process oldest-first, up to 500 per 15-minute pass (was 25)."]'::jsonb,
    'normal',
    '2026-12-20T00:00:00Z',
    21,
    45,
    false,
    true
  ),
  (
    18,
    '0018_red_team_hardening',
    'Security Hardening',
    'Closes a hardware-ban injection path, reports whether session IP scrubbing is active, adds signature algorithm tags for future post-quantum keys, and fixes the health check falsely reporting locked-down tables as missing permissions.',
    '["Hardware bans: only staff and the Hub gateway can add entries; self-bans go through a new atomic RPC that suspends the caller.", "Adds two columns (signing key algorithm, lineage root algorithm) defaulting to Ed25519 — existing rows are kept.", "Records whether the session IP/User-Agent scrubber trigger is attached and exposes a status check.", "Refreshes the health inspector, readiness validator, and self-repair RPCs (fixes the false permission drift).", "Installs one-click updates: future releases apply with a single button after Keepers'' signature is verified inside your database."]'::jsonb,
    'high',
    '2026-12-21T00:00:00Z',
    14,
    30,
    false,
    true
  )
ON CONFLICT (version) DO NOTHING;

INSERT INTO public.schema_migrations (version, name)
VALUES (13, '0013_spoke_schema_releases_registry')
ON CONFLICT (version) DO NOTHING;
