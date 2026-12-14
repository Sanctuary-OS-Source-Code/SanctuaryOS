-- ============================================================================
-- Hub Migration 0006: Federal REPORT Act (18 U.S.C. § 2258A) 1-Year Encrypted
-- Forensic Preservation Vault & TAKE IT DOWN Act Statutory Infraction Types
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "hub_schema_migrations_select" ON public.schema_migrations;
CREATE POLICY "hub_schema_migrations_select" ON public.schema_migrations
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "hub_schema_migrations_service_write" ON public.schema_migrations;
CREATE POLICY "hub_schema_migrations_service_write" ON public.schema_migrations
    FOR ALL TO service_role USING (true) WITH CHECK (true);

ALTER TABLE IF EXISTS public.spoke_compliance_infractions
    DROP CONSTRAINT IF EXISTS spoke_compliance_infractions_infraction_type_check;
ALTER TABLE IF EXISTS public.spoke_compliance_infractions
    ADD CONSTRAINT spoke_compliance_infractions_infraction_type_check
    CHECK (infraction_type IN (
        'dmca_sla_overdue',
        'dmca_counter_overdue',
        'take_it_down_sla_overdue',
        'report_act_escalation',
        'malware_sla',
        'compliance_covenant',
        'other'
    ));

CREATE TABLE IF NOT EXISTS public.report_act_preservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_notice_id UUID REFERENCES public.dmca_compliance_notices(id) ON DELETE SET NULL,
    ticket_id UUID REFERENCES public.keeper_tickets(id) ON DELETE SET NULL,
    report_category TEXT NOT NULL DEFAULT 'csam_2258a'
        CHECK (report_category IN ('csam_2258a', 'child_trafficking', 'minor_enticement_coercion', 'fosta_sesta')),
    intake_channel TEXT NOT NULL DEFAULT 'direct_contact'
        CHECK (intake_channel IN ('direct_contact', 'spoke_oversight_escalation', 'keeper_detection')),
    target_scope TEXT NOT NULL DEFAULT 'spoke'
        CHECK (target_scope IN ('hub', 'spoke')),
    target_spoke_id UUID REFERENCES public.sanctuary_games(id) ON DELETE SET NULL,
    target_spoke_name TEXT,
    target_identifiers TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    preserved_dna_hashes TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    affected_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    escalated_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    sealed_forensic_capsule TEXT NOT NULL,
    capsule_sha256 TEXT NOT NULL,
    preservation_status TEXT NOT NULL DEFAULT 'PENDING_NCMEC_REPORT'
        CHECK (preservation_status IN (
            'PENDING_NCMEC_REPORT',
            'NCMEC_REPORTED_PRESERVING',
            'LAW_ENFORCEMENT_HOLD',
            'DISMISSED_FALSE_POSITIVE',
            'RETENTION_EXPIRED_PURGED'
        )),
    ncmec_report_id TEXT,
    ncmec_reported_at TIMESTAMPTZ,
    ncmec_reported_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    preserve_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 year'),
    legal_hold BOOLEAN NOT NULL DEFAULT false,
    suspect_account_locked BOOLEAN NOT NULL DEFAULT false,
    tip_off_suppressed BOOLEAN NOT NULL DEFAULT true,
    audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_report_act_preservations_status_until
    ON public.report_act_preservations (preservation_status, preserve_until ASC);
CREATE INDEX IF NOT EXISTS idx_report_act_preservations_spoke
    ON public.report_act_preservations (target_spoke_id)
    WHERE target_spoke_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_act_preservations_notice
    ON public.report_act_preservations (source_notice_id)
    WHERE source_notice_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_act_preservations_ticket
    ON public.report_act_preservations (ticket_id)
    WHERE ticket_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_act_preservations_affected_user
    ON public.report_act_preservations (affected_user_id)
    WHERE affected_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_act_preservations_escalated_by
    ON public.report_act_preservations (escalated_by_user_id)
    WHERE escalated_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_act_preservations_ncmec_by
    ON public.report_act_preservations (ncmec_reported_by)
    WHERE ncmec_reported_by IS NOT NULL;

CREATE OR REPLACE FUNCTION sanctuary_internal.enforce_report_act_preservation_retention()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.legal_hold = true THEN
            RAISE EXCEPTION '18 U.S.C. § 2258A(h): Cannot delete REPORT Act preservation capsule under active law-enforcement hold';
        END IF;
        IF OLD.preservation_status IN ('PENDING_NCMEC_REPORT', 'NCMEC_REPORTED_PRESERVING', 'LAW_ENFORCEMENT_HOLD')
           AND NOW() < OLD.preserve_until THEN
            RAISE EXCEPTION '18 U.S.C. § 2258A(h): Mandatory 1-year forensic preservation window active until %', OLD.preserve_until;
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.sealed_forensic_capsule IS DISTINCT FROM OLD.sealed_forensic_capsule
           AND OLD.preservation_status <> 'RETENTION_EXPIRED_PURGED'
           AND NEW.preservation_status <> 'RETENTION_EXPIRED_PURGED' THEN
            RAISE EXCEPTION '18 U.S.C. § 2258A(h): Sealed forensic preservation capsule is immutable during active retention';
        END IF;
        IF NEW.preservation_status <> 'DISMISSED_FALSE_POSITIVE'
           AND NEW.preserve_until < (OLD.created_at + INTERVAL '1 year') THEN
            NEW.preserve_until := GREATEST(OLD.preserve_until, OLD.created_at + INTERVAL '1 year');
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.enforce_report_act_preservation_retention() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_report_act_retention ON public.report_act_preservations;
CREATE TRIGGER trg_enforce_report_act_retention
    BEFORE UPDATE OR DELETE ON public.report_act_preservations
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.enforce_report_act_preservation_retention();

ALTER TABLE public.report_act_preservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.report_act_preservations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.report_act_preservations TO authenticated, service_role;

DROP POLICY IF EXISTS "hub_report_act_preservations_select" ON public.report_act_preservations;
CREATE POLICY "hub_report_act_preservations_select" ON public.report_act_preservations
    FOR SELECT TO authenticated
    USING (sanctuary_internal.is_hub_keeper());

DROP POLICY IF EXISTS "hub_report_act_preservations_insert" ON public.report_act_preservations;
CREATE POLICY "hub_report_act_preservations_insert" ON public.report_act_preservations
    FOR INSERT TO authenticated
    WITH CHECK (sanctuary_internal.is_hub_keeper());

DROP POLICY IF EXISTS "hub_report_act_preservations_update" ON public.report_act_preservations;
CREATE POLICY "hub_report_act_preservations_update" ON public.report_act_preservations
    FOR UPDATE TO authenticated
    USING (sanctuary_internal.is_hub_keeper())
    WITH CHECK (sanctuary_internal.is_hub_keeper());

DROP POLICY IF EXISTS "hub_report_act_preservations_delete" ON public.report_act_preservations;
CREATE POLICY "hub_report_act_preservations_delete" ON public.report_act_preservations
    FOR DELETE TO authenticated
    USING (
        sanctuary_internal.is_hub_keeper()
        AND legal_hold = false
        AND (
            preservation_status = 'DISMISSED_FALSE_POSITIVE'
            OR NOW() >= preserve_until
        )
    );

INSERT INTO public.schema_migrations (version, name) VALUES
    (1, '0001_hub_baseline'),
    (2, '0002_hub_schema_versioning_and_staging_scale'),
    (3, '0003_hub_schema_channels_and_test_roles'),
    (4, '0004_spoke_compliance_infractions'),
    (5, '0005_keeper_broadcast_forwardable_template'),
    (6, '0006_report_act_preservations_and_statutory_tiers')
ON CONFLICT (version) DO NOTHING;
