-- ============================================================================
-- Sanctuary OS Spoke Incremental Migration 0009 -> Version 10
-- Zero-PII Verified Mason Application & Cryptographic Ownership Pipeline:
--   1. Creates `public.mason_applications` storing strictly non-PII creator
--      ownership proofs: cryptographic challenge tokens (`snc_vfy_...`),
--      Static Edge Manifest / GitHub / Gist / Domain URLs, public creator bio
--      URLs, or Brand-New Creator Sandbox Artifact SHA-256 DNA hashes, plus
--      FIDO2 hardware passkey & 18+ / FCL covenant attestations.
--   2. Enforces 1 active pending application per Citizen via partial unique
--      index `idx_mason_applications_one_pending_per_profile`, full FK B-tree
--      indexes, and `(SELECT auth.uid())` / Oversight+Wayfinder RLS policies
--      (Architects are strictly excluded from identity/personnel applications).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mason_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    applicant_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    applicant_username TEXT,
    application_mode TEXT NOT NULL DEFAULT 'new_creator'
        CHECK (application_mode IN ('new_creator', 'claim_unlinked')),
    target_mason_id UUID REFERENCES public.masons(id) ON DELETE SET NULL,
    requested_mason_name TEXT NOT NULL,
    proof_method TEXT NOT NULL DEFAULT 'manifest_or_repo'
        CHECK (proof_method IN ('manifest_or_repo', 'creator_bio', 'sandbox_dna')),
    challenge_token TEXT NOT NULL,
    proof_url TEXT,
    portfolio_url TEXT,
    artifact_name TEXT,
    artifact_dna_hash TEXT,
    creator_summary TEXT,
    passkey_verified BOOLEAN NOT NULL DEFAULT false,
    age_covenant_attested BOOLEAN NOT NULL DEFAULT false,
    tier_policy_attested BOOLEAN NOT NULL DEFAULT false,
    proof_check_status TEXT NOT NULL DEFAULT 'unchecked'
        CHECK (proof_check_status IN ('unchecked', 'verified', 'not_found', 'unreachable', 'dna_bound')),
    proof_check_detail TEXT,
    proof_checked_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    approved_mason_id UUID REFERENCES public.masons(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT mason_applications_claim_mode_check CHECK (
        application_mode <> 'claim_unlinked' OR proof_method <> 'sandbox_dna'
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mason_applications_one_pending_per_profile
    ON public.mason_applications (applicant_profile_id)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_mason_applications_applicant_profile
    ON public.mason_applications (applicant_profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mason_applications_status_created
    ON public.mason_applications (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mason_applications_target_mason
    ON public.mason_applications (target_mason_id);

CREATE INDEX IF NOT EXISTS idx_mason_applications_reviewed_by
    ON public.mason_applications (reviewed_by);

CREATE INDEX IF NOT EXISTS idx_mason_applications_approved_mason
    ON public.mason_applications (approved_mason_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.mason_applications TO anon, authenticated, service_role;

ALTER TABLE public.mason_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "spoke_mason_applications_select" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_select" ON public.mason_applications
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        OR applicant_profile_id = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "spoke_mason_applications_insert" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_insert" ON public.mason_applications
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND applicant_profile_id = (SELECT auth.uid())
            AND status = 'pending'
            AND reviewed_by IS NULL
            AND approved_mason_id IS NULL
        )
    );

DROP POLICY IF EXISTS "spoke_mason_applications_update" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_update" ON public.mason_applications
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        OR (applicant_profile_id = (SELECT auth.uid()) AND status = 'pending')
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        OR (
            applicant_profile_id = (SELECT auth.uid())
            AND status IN ('pending', 'withdrawn')
            AND reviewed_by IS NULL
            AND approved_mason_id IS NULL
        )
    );

DROP POLICY IF EXISTS "spoke_mason_applications_delete" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_delete" ON public.mason_applications
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
    );

INSERT INTO public.schema_migrations (version, name)
VALUES (10, '0010_verified_mason_applications')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 10);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;
