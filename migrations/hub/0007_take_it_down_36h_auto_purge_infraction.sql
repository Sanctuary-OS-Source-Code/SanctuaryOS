-- ============================================================================
-- Hub Migration 0007: Expand Partner Spoke Infraction Types for Hour-36
-- Federal TAKE IT DOWN Act (47 U.S.C. § 223a / Pub. L. 119-12) Auto-Safeguard
-- ============================================================================

ALTER TABLE IF EXISTS public.spoke_compliance_infractions
    DROP CONSTRAINT IF EXISTS spoke_compliance_infractions_infraction_type_check;
ALTER TABLE IF EXISTS public.spoke_compliance_infractions
    ADD CONSTRAINT spoke_compliance_infractions_infraction_type_check
    CHECK (infraction_type IN (
        'dmca_sla_overdue',
        'dmca_counter_overdue',
        'take_it_down_sla_overdue',
        'take_it_down_36h_auto_purge',
        'report_act_escalation',
        'malware_sla',
        'compliance_covenant',
        'other'
    ));

INSERT INTO public.schema_migrations (version, name) VALUES
    (7, '0007_take_it_down_36h_auto_purge_infraction')
ON CONFLICT (version) DO NOTHING;
