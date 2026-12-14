-- ============================================================================
-- Sanctuary OS Spoke Incremental Migration 0006 -> Version 7
-- Idempotent upgrade aligning the 9-Tier Compliance Matrix (0–8):
--   Tier 0: Clean / Public Safe
--   Tier 1: DMCA Copyright Takedown & Soft-Hide (17 U.S.C. § 512)
--   Tier 2: Federal TAKE IT DOWN Act 48h NCII / AI Deepfake Removal (47 U.S.C. § 223a / Pub. L. 119-12)
--   Tier 3: FCL — Explicit / Mature Content (18+ Isolation)
--   Tier 4: FCL — Illicit / Substance Content
--   Tier 5: FCL — Extreme Violence / Gore
--   Tier 6: FCL — Taboo / All Other Prohibited Content
--   Tier 7: Federal REPORT Act Lockdown (18 U.S.C. § 2258A / FOSTA-SESTA Child Safety)
--   Tier 8: Confirmed Malware & Destructive Payloads
-- Guarded via public.schema_migrations (version = 7) so data remapping runs once.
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
        SELECT 1 FROM public.schema_migrations WHERE version = 7
    ) INTO v_already_applied;

    IF NOT v_already_applied THEN
        -- Shift Tiers 2..7 upward by +1 in descending order to open Tier 2 for TAKE IT DOWN Act
        UPDATE public.mods
        SET compliance_tier = compliance_tier + 1
        WHERE compliance_tier BETWEEN 2 AND 7;

        UPDATE public.mods
        SET compliance_tier = 2
        WHERE compliance_tier = 1
          AND COALESCE(status_reason, '') ILIKE '%TAKE IT DOWN%';

        UPDATE public.collections
        SET compliance_tier = compliance_tier + 1
        WHERE compliance_tier BETWEEN 2 AND 7;

        UPDATE public.blueprints
        SET compliance_tier = compliance_tier + 1
        WHERE compliance_tier BETWEEN 2 AND 7;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION sanctuary_internal.is_mod_publicly_syncable(p_mod_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.mods m
        WHERE m.id = p_mod_id
          AND COALESCE(m.compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
    );
$$;

CREATE OR REPLACE FUNCTION public.purge_flagged_hash_from_blueprints()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_new_confirmed BOOLEAN;
    v_old_confirmed BOOLEAN := false;
BEGIN
    v_new_confirmed := (
        NEW.compliance_tier IN (7, 8)
        OR (
            NEW.compliance_tier BETWEEN 1 AND 6
            AND LOWER(COALESCE(NEW.status, '')) NOT IN ('pending', 'under_review', 'unverified')
        )
    );

    IF TG_OP = 'UPDATE' THEN
        v_old_confirmed := (
            OLD.compliance_tier IN (7, 8)
            OR (
                OLD.compliance_tier BETWEEN 1 AND 6
                AND LOWER(COALESCE(OLD.status, '')) NOT IN ('pending', 'under_review', 'unverified')
            )
        );
    END IF;

    IF v_new_confirmed AND (TG_OP = 'INSERT' OR NOT v_old_confirmed OR OLD.compliance_tier IS DISTINCT FROM NEW.compliance_tier) THEN
        UPDATE public.blueprints
        SET artifacts = (
            SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
            FROM jsonb_array_elements(artifacts) AS elem
            WHERE elem->>'hash' NOT IN (
                SELECT dna_hash FROM public.mod_versions WHERE mod_id = NEW.id
            )
        )
        WHERE EXISTS (
            SELECT 1 FROM jsonb_array_elements(artifacts) AS elem
            JOIN public.mod_versions mv ON mv.dna_hash = elem->>'hash'
            WHERE mv.mod_id = NEW.id
        );
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_mods_by_ids(p_ids UUID[])
RETURNS SETOF public.mods
LANGUAGE sql
STABLE
SET search_path = public, sanctuary_internal
AS $$
    SELECT m.*
    FROM public.mods m
    WHERE m.id = ANY(p_ids)
      AND (
          COALESCE(m.compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
          OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
      );
$$;

CREATE OR REPLACE FUNCTION public.get_compliance_restricted_hashes(p_hashes TEXT[])
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(array_agg(DISTINCT mv.dna_hash), ARRAY[]::TEXT[])
    FROM public.mod_versions mv
    INNER JOIN public.mods m ON m.id = mv.mod_id
    WHERE mv.dna_hash = ANY(p_hashes)
      AND COALESCE(m.compliance_tier, 0) IN (1, 2, 3, 4, 5, 6, 7);
$$;

REVOKE ALL ON FUNCTION public.get_compliance_restricted_hashes(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_compliance_restricted_hashes(TEXT[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_compliance_hash_tiers(p_hashes TEXT[])
RETURNS TABLE(dna_hash TEXT, compliance_tier SMALLINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT LOWER(mv.dna_hash) AS dna_hash,
           MAX(COALESCE(m.compliance_tier, 0))::SMALLINT AS compliance_tier
    FROM public.mod_versions mv
    INNER JOIN public.mods m ON m.id = mv.mod_id
    WHERE LOWER(mv.dna_hash) = ANY(SELECT LOWER(unnest(COALESCE(p_hashes, ARRAY[]::TEXT[]))))
      AND COALESCE(m.compliance_tier, 0) BETWEEN 1 AND 8
      AND LOWER(COALESCE(m.status, '')) NOT IN ('rejected', 'pending', 'under_review', 'unverified')
    GROUP BY LOWER(mv.dna_hash);
$$;

REVOKE ALL ON FUNCTION public.get_compliance_hash_tiers(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_compliance_hash_tiers(TEXT[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_quarantine_lockdown_hashes()
RETURNS TABLE(dna_hash TEXT, compliance_tier SMALLINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT LOWER(mv.dna_hash) AS dna_hash,
           MAX(COALESCE(m.compliance_tier, 0))::SMALLINT AS compliance_tier
    FROM public.mod_versions mv
    INNER JOIN public.mods m ON m.id = mv.mod_id
    WHERE COALESCE(m.compliance_tier, 0) IN (7, 8)
      AND LOWER(COALESCE(m.status, '')) NOT IN ('rejected', 'pending', 'under_review', 'unverified')
      AND mv.dna_hash IS NOT NULL
      AND btrim(mv.dna_hash) <> ''
    GROUP BY LOWER(mv.dna_hash);
$$;

REVOKE ALL ON FUNCTION public.get_quarantine_lockdown_hashes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_quarantine_lockdown_hashes() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.flag_mod_for_compliance(
    p_mod_id UUID DEFAULT NULL,
    p_dna_hash TEXT DEFAULT NULL,
    p_mod_name TEXT DEFAULT NULL,
    p_tier INTEGER DEFAULT 3,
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
    -- Citizen / Architect community flags map strictly to FCL Tiers 3..6; statutory T1/T2/T7/T8 require sworn legal intake or staff clearance
    v_tier INTEGER := CASE
        WHEN v_is_oversight THEN LEAST(8, GREATEST(1, COALESCE(p_tier, 3)))
        ELSE LEAST(6, GREATEST(3, COALESCE(p_tier, 3)))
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

DROP POLICY IF EXISTS "spoke_collections_select" ON public.collections;
CREATE POLICY "spoke_collections_select" ON public.collections
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );

DROP POLICY IF EXISTS "spoke_mods_select" ON public.mods;
CREATE POLICY "spoke_mods_select" ON public.mods
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );

INSERT INTO public.schema_migrations (version, name) VALUES
    (1, '0001_spoke_baseline'),
    (2, '0002_spoke_batched_push_sharded_counters_and_storage'),
    (3, '0003_compliance_tiers_0_to_6_remapping'),
    (4, '0004_spoke_role_scopes_and_ticket_specialists'),
    (5, '0005_spoke_schema_channels_and_test_roles'),
    (6, '0006_compliance_tiers_0_to_7_and_report_act'),
    (7, '0007_compliance_tiers_0_to_8_take_it_down_split')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 7);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;
