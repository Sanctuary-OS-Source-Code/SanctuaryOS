-- ============================================================================
-- Sanctuary OS Spoke Incremental Migration 0010 -> Version 11
-- Zero-PII Spoke Staff Applications (Architect & Oversight) + Wayfinder Recruiting Flags:
--   1. Adds `accepting_architect_applications` (default true) and
--      `accepting_oversight_applications` (default false) to
--      `public.global_network_status` so Wayfinders control when each tier
--      is open for community applications.
--   2. Creates `public.spoke_staff_applications` with Zero-PII Spoke Standing
--      snapshots (`standing_snapshot` JSONB: tenure, clean record, Verified
--      Mason / Architect standing, catalog footprint), preferred & approved
--      `Domain Role Scopes`, and FIDO2 Hardware Passkey + 18+ / Staff
--      Confidentiality covenant attestations.
--   3. Enforces strict tier-isolated RLS:
--      - Applicants can read/withdraw their own rows.
--      - `target_role = 'architect'` is visible/reviewable by Oversight & Wayfinder.
--      - `target_role = 'oversight'` is visible/reviewable EXCLUSIVELY by Wayfinder.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS public.global_network_status
    ADD COLUMN IF NOT EXISTS accepting_architect_applications BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS accepting_oversight_applications BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.spoke_staff_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    applicant_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    applicant_username TEXT,
    target_role TEXT NOT NULL
        CHECK (target_role IN ('architect', 'oversight')),
    preferred_scopes TEXT[],
    availability TEXT NOT NULL DEFAULT 'Part-Time (5-15 hrs/wk)',
    experience_summary TEXT NOT NULL,
    portfolio_url TEXT,
    standing_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    passkey_verified BOOLEAN NOT NULL DEFAULT false,
    age_covenant_attested BOOLEAN NOT NULL DEFAULT false,
    confidentiality_attested BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    approved_scopes TEXT[],
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_spoke_staff_apps_one_pending_per_role
    ON public.spoke_staff_applications (applicant_profile_id, target_role)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_spoke_staff_apps_applicant
    ON public.spoke_staff_applications (applicant_profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_spoke_staff_apps_role_status
    ON public.spoke_staff_applications (target_role, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_spoke_staff_apps_reviewed_by
    ON public.spoke_staff_applications (reviewed_by);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.spoke_staff_applications TO anon, authenticated, service_role;

ALTER TABLE public.spoke_staff_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "spoke_staff_applications_select" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_select" ON public.spoke_staff_applications
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR applicant_profile_id = (SELECT auth.uid())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
    );

DROP POLICY IF EXISTS "spoke_staff_applications_insert" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_insert" ON public.spoke_staff_applications
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND applicant_profile_id = (SELECT auth.uid())
            AND status = 'pending'
            AND reviewed_by IS NULL
        )
    );

DROP POLICY IF EXISTS "spoke_staff_applications_update" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_update" ON public.spoke_staff_applications
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
        OR (applicant_profile_id = (SELECT auth.uid()) AND status = 'pending')
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
        OR (
            applicant_profile_id = (SELECT auth.uid())
            AND status IN ('pending', 'withdrawn')
            AND reviewed_by IS NULL
        )
    );

DROP POLICY IF EXISTS "spoke_staff_applications_delete" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_delete" ON public.spoke_staff_applications
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
    );

INSERT INTO public.schema_migrations (version, name)
VALUES (11, '0011_spoke_staff_applications_and_recruiting')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 11);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;
