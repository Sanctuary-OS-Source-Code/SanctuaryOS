-- ============================================================================
-- Migration 0004: Partner Spoke Compliance Infractions & SLA Escalation Ledger
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.spoke_compliance_infractions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    spoke_id UUID NOT NULL REFERENCES public.sanctuary_games(id) ON DELETE CASCADE,
    spoke_name TEXT NOT NULL,
    dmca_notice_id UUID REFERENCES public.dmca_compliance_notices(id) ON DELETE SET NULL,
    alert_broadcast_id UUID REFERENCES public.keeper_system_broadcasts(id) ON DELETE SET NULL,
    infraction_type TEXT NOT NULL DEFAULT 'dmca_sla_overdue'
        CHECK (infraction_type IN ('dmca_sla_overdue', 'dmca_counter_overdue', 'malware_sla', 'compliance_covenant', 'other')),
    severity TEXT NOT NULL DEFAULT 'strike'
        CHECK (severity IN ('warning', 'strike', 'critical')),
    title TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'acknowledged', 'resolved')),
    issued_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    acknowledged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    acknowledged_at TIMESTAMPTZ,
    acknowledgment_note TEXT,
    resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    resolution_notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_spoke_infractions_spoke_status
    ON public.spoke_compliance_infractions (spoke_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_spoke_infractions_dmca_notice
    ON public.spoke_compliance_infractions (dmca_notice_id)
    WHERE dmca_notice_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_spoke_infractions_alert_broadcast
    ON public.spoke_compliance_infractions (alert_broadcast_id)
    WHERE alert_broadcast_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_spoke_infractions_issued_by
    ON public.spoke_compliance_infractions (issued_by)
    WHERE issued_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_spoke_infractions_acknowledged_by
    ON public.spoke_compliance_infractions (acknowledged_by)
    WHERE acknowledged_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_spoke_infractions_resolved_by
    ON public.spoke_compliance_infractions (resolved_by)
    WHERE resolved_by IS NOT NULL;

ALTER TABLE public.spoke_compliance_infractions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.spoke_compliance_infractions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.spoke_compliance_infractions TO authenticated, service_role;

DROP POLICY IF EXISTS "hub_spoke_infractions_select" ON public.spoke_compliance_infractions;
CREATE POLICY "hub_spoke_infractions_select" ON public.spoke_compliance_infractions
    FOR SELECT TO authenticated
    USING (
        sanctuary_internal.is_hub_staff()
        OR EXISTS (
            SELECT 1
            FROM public.spoke_onboarding_staff sos
            WHERE sos.game_id = spoke_compliance_infractions.spoke_id
              AND sos.user_id = (SELECT auth.uid())
              AND lower(sos.spoke_role) IN ('wayfinder', 'oversight', 'admin')
        )
    );

DROP POLICY IF EXISTS "hub_spoke_infractions_insert" ON public.spoke_compliance_infractions;
CREATE POLICY "hub_spoke_infractions_insert" ON public.spoke_compliance_infractions
    FOR INSERT TO authenticated
    WITH CHECK (sanctuary_internal.is_hub_staff());

DROP POLICY IF EXISTS "hub_spoke_infractions_update" ON public.spoke_compliance_infractions;
CREATE POLICY "hub_spoke_infractions_update" ON public.spoke_compliance_infractions
    FOR UPDATE TO authenticated
    USING (sanctuary_internal.is_hub_staff())
    WITH CHECK (sanctuary_internal.is_hub_staff());

DROP POLICY IF EXISTS "hub_spoke_infractions_delete" ON public.spoke_compliance_infractions;
CREATE POLICY "hub_spoke_infractions_delete" ON public.spoke_compliance_infractions
    FOR DELETE TO authenticated
    USING (sanctuary_internal.is_hub_keeper());
