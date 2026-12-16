-- ============================================================================
-- Sanctuary OS Spoke Incremental Migration 0008 -> Version 9
-- Idempotent upgrade reordering Compliance Tiers 1–6 in the 9-Tier Matrix (0–8)
-- so numerical severity ascends monotonically from Content -> Legal -> Malware:
--   Tier 0: Clean / Public Safe
--   Tier 1: FCL — Explicit / Mature Content (18+ Isolation)
--   Tier 2: FCL — Illicit / Substance Content
--   Tier 3: FCL — Extreme Violence / Gore
--   Tier 4: FCL — Taboo / All Other Prohibited Content
--   Tier 5: DMCA Copyright Takedown & Soft-Hide (17 U.S.C. § 512)
--   Tier 6: Federal TAKE IT DOWN Act 48h NCII / AI Deepfake Removal (47 U.S.C. § 223a / Pub. L. 119-12)
--   Tier 7: Federal REPORT Act Lockdown (18 U.S.C. § 2258A / FOSTA-SESTA Child Safety)
--   Tier 8: Confirmed Malware & Destructive Payloads
-- Guarded via public.schema_migrations (version = 9) so data remapping runs once.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "spoke_schema_migrations_select" ON public.schema_migrations;
CREATE POLICY "spoke_schema_migrations_select" ON public.schema_migrations
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_schema_migrations_service_write" ON public.schema_migrations;
CREATE POLICY "spoke_schema_migrations_service_write" ON public.schema_migrations
    FOR ALL TO service_role USING (true) WITH CHECK (true);

DO $$
DECLARE
    v_already_applied BOOLEAN := false;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM public.schema_migrations WHERE version = 9
    ) INTO v_already_applied;

    IF NOT v_already_applied THEN
        UPDATE public.mods
        SET compliance_tier = CASE
                WHEN COALESCE(status_reason, '') ILIKE '%TAKE IT DOWN%'
                     OR COALESCE(status_reason, '') ILIKE '%223a%'
                     OR COALESCE(status_reason, '') ILIKE '%119-12%' THEN 6
                WHEN COALESCE(status_reason, '') ILIKE '%DMCA%'
                     OR COALESCE(status_reason, '') ILIKE '%512%' THEN 5
                WHEN COALESCE(status_reason, '') ILIKE '%Adult%'
                     OR COALESCE(status_reason, '') ILIKE '%Mature 18+%'
                     OR COALESCE(status_reason, '') ILIKE '%Explicit%' THEN 1
                WHEN COALESCE(status_reason, '') ILIKE '%Illicit%'
                     OR COALESCE(status_reason, '') ILIKE '%Substance%' THEN 2
                WHEN COALESCE(status_reason, '') ILIKE '%Violence%'
                     OR COALESCE(status_reason, '') ILIKE '%Gore%'
                     OR COALESCE(status_reason, '') ILIKE '%Hazardous%' THEN 3
                WHEN COALESCE(status_reason, '') ILIKE '%Taboo%'
                     OR COALESCE(status_reason, '') ILIKE '%Psychological%'
                     OR COALESCE(status_reason, '') ILIKE '%Self-Harm%' THEN 4
                WHEN compliance_tier = 1 THEN 5
                WHEN compliance_tier = 2 THEN 6
                WHEN compliance_tier = 3 THEN 1
                WHEN compliance_tier = 4 THEN 2
                WHEN compliance_tier = 5 THEN 3
                WHEN compliance_tier = 6 THEN 4
                ELSE compliance_tier
            END,
            status_reason = NULLIF(
                regexp_replace(
                    regexp_replace(
                        regexp_replace(
                            COALESCE(status_reason, ''),
                            '\[DMCA AUTO SOFT-HIDE - TIER 1\]',
                            '[DMCA AUTO SOFT-HIDE - TIER 5]',
                            'gi'
                        ),
                        '\[DMCA HOLD - TIER 1\]',
                        '[DMCA HOLD - TIER 5]',
                        'gi'
                    ),
                    '\[TAKE IT DOWN ACT - TIER 2',
                    '[TAKE IT DOWN ACT - TIER 6',
                    'gi'
                ),
                ''
            )
        WHERE compliance_tier BETWEEN 1 AND 6;

        UPDATE public.collections
        SET compliance_tier = CASE compliance_tier
                WHEN 1 THEN 5
                WHEN 2 THEN 6
                WHEN 3 THEN 1
                WHEN 4 THEN 2
                WHEN 5 THEN 3
                WHEN 6 THEN 4
                ELSE compliance_tier
            END
        WHERE compliance_tier BETWEEN 1 AND 6;

        UPDATE public.blueprints
        SET compliance_tier = CASE compliance_tier
                WHEN 2 THEN 6
                WHEN 3 THEN 1
                WHEN 4 THEN 2
                WHEN 5 THEN 3
                WHEN 6 THEN 4
                ELSE compliance_tier
            END
        WHERE compliance_tier BETWEEN 2 AND 6;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.flag_mod_for_compliance(
    p_mod_id UUID DEFAULT NULL,
    p_dna_hash TEXT DEFAULT NULL,
    p_mod_name TEXT DEFAULT NULL,
    p_tier INTEGER DEFAULT 1,
    p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_is_gateway BOOLEAN := sanctuary_internal.is_verified_hub_gateway();
    v_role TEXT := sanctuary_internal.spoke_user_role();
    v_is_oversight BOOLEAN := v_is_gateway OR (v_role IN ('wayfinder', 'oversight', 'admin'));
    -- Citizen / Architect community flags map strictly to FCL Tiers 1..4; statutory T5/T6/T7 & Malware T8 require sworn legal intake or staff clearance
    v_tier INTEGER := CASE
        WHEN v_is_oversight THEN LEAST(8, GREATEST(1, COALESCE(p_tier, 1)))
        ELSE LEAST(4, GREATEST(1, COALESCE(p_tier, 1)))
    END;
    v_reason TEXT := COALESCE(NULLIF(btrim(p_reason), ''), 'Flagged Tier ' || v_tier || ' for Compliance Review');
    v_tagged_reason TEXT := '[' || CASE WHEN v_role <> '' THEN upper(v_role) WHEN v_is_gateway THEN 'WAYFINDER' ELSE 'CITIZEN' END || ' FLAG - TIER ' || v_tier || '] ' || left(v_reason, 1000);
    v_hash TEXT := lower(btrim(COALESCE(p_dna_hash, '')));
    v_mod_id UUID := p_mod_id;
    v_existing public.mods%ROWTYPE;
    v_is_pending BOOLEAN;
    v_is_confirmed BOOLEAN;
    v_next_tier INTEGER;
    v_next_status TEXT;
    v_slug TEXT;
BEGIN
    IF v_uid IS NULL AND NOT v_is_gateway THEN
        RAISE EXCEPTION 'Authentication required to flag artifacts';
    END IF;

    IF v_mod_id IS NULL AND v_hash ~ '^[0-9a-f]{64}$' THEN
        SELECT mv.mod_id INTO v_mod_id
        FROM public.mod_versions mv
        WHERE lower(mv.dna_hash) = v_hash
        LIMIT 1;
    END IF;

    IF v_mod_id IS NULL THEN
        IF v_hash !~ '^[0-9a-f]{64}$' THEN
            RAISE EXCEPTION 'Missing mod_id or valid 64-character SHA-256 dna_hash';
        END IF;

        v_mod_id := gen_random_uuid();
        v_slug := lower(regexp_replace(COALESCE(NULLIF(btrim(p_mod_name), ''), 'flagged-artifact'), '[^a-zA-Z0-9]+', '-', 'g'));
        v_slug := trim(both '-' from v_slug);
        IF v_slug = '' THEN
            v_slug := 'flagged-artifact';
        END IF;
        v_slug := v_slug || '-' || left(v_hash, 8);

        v_next_status := CASE
            WHEN v_is_oversight AND v_tier IN (7, 8) THEN 'blacklisted'
            WHEN v_is_oversight THEN 'verified'
            ELSE 'pending'
        END;

        INSERT INTO public.mods (
            id,
            name,
            slug,
            status,
            compliance_tier,
            has_pending_flag,
            status_reason,
            updated_at
        ) VALUES (
            v_mod_id,
            COALESCE(NULLIF(btrim(p_mod_name), ''), 'Flagged Artifact (' || left(v_hash, 12) || ')'),
            v_slug,
            v_next_status,
            v_tier,
            NOT v_is_oversight,
            v_tagged_reason,
            NOW()
        )
        RETURNING * INTO v_existing;

        INSERT INTO public.mod_versions (mod_id, dna_hash, version_label, is_core_file)
        VALUES (v_mod_id, v_hash, 'flagged', true)
        ON CONFLICT (dna_hash) DO NOTHING;
    ELSE
        SELECT * INTO v_existing FROM public.mods WHERE id = v_mod_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Target artifact not found in Spoke registry';
        END IF;

        v_is_pending := lower(COALESCE(v_existing.status, '')) IN ('pending', 'under_review', 'unverified');
        v_is_confirmed := COALESCE(v_existing.compliance_tier, 0) >= 1 AND NOT v_is_pending;

        IF NOT v_is_confirmed OR (v_tier > COALESCE(v_existing.compliance_tier, 0)) THEN
            v_next_tier := CASE WHEN v_is_pending THEN GREATEST(COALESCE(v_existing.compliance_tier, 0), v_tier) ELSE v_tier END;
            v_next_status := CASE
                WHEN v_is_oversight AND v_next_tier IN (7, 8) THEN 'blacklisted'
                WHEN v_is_oversight THEN (CASE WHEN v_is_pending THEN 'pending' ELSE 'verified' END)
                ELSE 'pending'
            END;

            UPDATE public.mods
            SET compliance_tier = v_next_tier,
                status = v_next_status,
                has_pending_flag = CASE WHEN v_is_oversight THEN false ELSE true END,
                status_reason = CASE
                    WHEN COALESCE(btrim(status_reason), '') <> '' AND v_is_confirmed AND v_tier > COALESCE(v_existing.compliance_tier, 0)
                        THEN status_reason || E'\n' || v_tagged_reason
                    ELSE v_tagged_reason
                END,
                updated_at = NOW()
            WHERE id = v_mod_id
            RETURNING * INTO v_existing;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Flagged Artifact for Compliance (Tier ' || v_tier || ')',
        'mods',
        COALESCE(v_existing.name, v_mod_id::text),
        v_uid,
        v_tagged_reason
    );

    RETURN jsonb_build_object(
        'success', true,
        'queued_pending', COALESCE(v_existing.status, 'pending') = 'pending',
        'mod_id', v_mod_id,
        'compliance_tier', COALESCE(v_existing.compliance_tier, v_tier),
        'status', COALESCE(v_existing.status, 'pending')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.flag_mod_for_compliance(UUID, TEXT, TEXT, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_mod_for_compliance(UUID, TEXT, TEXT, INTEGER, TEXT) TO anon, authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES
    (9, '0009_compliance_tiers_1_to_6_fcl_statutory_reorder')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 9);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;
