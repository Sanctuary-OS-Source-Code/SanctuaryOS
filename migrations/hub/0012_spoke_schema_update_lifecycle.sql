-- ============================================================================
-- Hub Migration 0012: Spoke Schema Update Lifecycle (Partners Agreement escalation)
-- 1. Adds the `schema_update_overdue` infraction type so Keepers Core can escalate Partner Spokes that ignore a
--    published Spoke schema release (Warning -> Strike). Keepers Core NEVER modifies a Spoke database; it only
--    records the governance action and the Wayfinder applies the update themselves.
-- 2. Adds a partial unique index so the daily watchdog can never double-issue the same severity for the same
--    target schema version while it is still open.
-- 3. Tracks when Keepers Core last observed each Spoke's schema version.
-- ============================================================================

ALTER TABLE public.spoke_compliance_infractions
    DROP CONSTRAINT IF EXISTS spoke_compliance_infractions_infraction_type_check;
ALTER TABLE public.spoke_compliance_infractions
    ADD CONSTRAINT spoke_compliance_infractions_infraction_type_check
    CHECK (infraction_type IN (
        'dmca_sla_overdue', 'dmca_counter_overdue', 'take_it_down_sla_overdue', 'take_it_down_36h_auto_purge',
        'report_act_escalation', 'malware_sla', 'compliance_covenant', 'schema_update_overdue', 'other'
    ));

CREATE UNIQUE INDEX IF NOT EXISTS uq_spoke_infractions_schema_update_open
    ON public.spoke_compliance_infractions (spoke_id, severity, ((metadata ->> 'target_schema_version')))
    WHERE infraction_type = 'schema_update_overdue' AND status <> 'resolved';

ALTER TABLE IF EXISTS public.sanctuary_games
    ADD COLUMN IF NOT EXISTS spoke_schema_checked_at TIMESTAMPTZ;

INSERT INTO public.schema_migrations (version, name) VALUES
    (12, '0012_spoke_schema_update_lifecycle')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
