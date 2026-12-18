-- ============================================================================
-- SANCTUARY OS — SPOKE MIGRATION v16 (0015_homestead_telemetry_dedup_and_retention.sql)
-- Zero-PII Tier-0 Telemetry Signature Deduplication, Repro Envelopes &
-- Non-Destructive Raw Log Slimming (Zero Spoke Bloat, Permanent Troubleshooting Knowledge)
-- ============================================================================

ALTER TABLE IF EXISTS public.homestead_lab_logs
    ADD COLUMN IF NOT EXISTS signature_hash TEXT,
    ADD COLUMN IF NOT EXISTS exception_headline TEXT,
    ADD COLUMN IF NOT EXISTS occurrence_count INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS repro_envelope JSONB,
    ADD COLUMN IF NOT EXISTS mason_resolution_note TEXT,
    ADD COLUMN IF NOT EXISTS fixed_in_version TEXT,
    ADD COLUMN IF NOT EXISTS raw_log_pruned_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_homestead_lab_logs_mod_signature_dedup
    ON public.homestead_lab_logs(mod_id, signature_hash)
    WHERE signature_hash IS NOT NULL AND mod_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_homestead_lab_logs_status_last_seen
    ON public.homestead_lab_logs(mod_id, status, last_seen_at DESC);

-- Allow the owning Verified Mason (via mods.mason_id -> masons.profile_id) and Spoke Staff
-- to record troubleshooting notes, mark fixed versions, and slim raw log blobs on their mods.
DROP POLICY IF EXISTS "spoke_homestead_lab_logs_update" ON public.homestead_lab_logs;
CREATE POLICY "spoke_homestead_lab_logs_update" ON public.homestead_lab_logs
    FOR UPDATE TO authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_creator_or_staff()
        OR EXISTS (
            SELECT 1
            FROM public.mods m
            JOIN public.masons ms ON ms.id = m.mason_id
            WHERE m.id = public.homestead_lab_logs.mod_id
              AND ms.profile_id = (SELECT auth.uid())
        )
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_creator_or_staff()
        OR EXISTS (
            SELECT 1
            FROM public.mods m
            JOIN public.masons ms ON ms.id = m.mason_id
            WHERE m.id = public.homestead_lab_logs.mod_id
              AND ms.profile_id = (SELECT auth.uid())
        )
    );

-- Atomic deduplicating submission for known Tier-0 catalog mods only:
-- Collapses identical crash signatures into 1 row (incrementing occurrence_count)
-- while preserving any existing Mason troubleshooting notes or resolution status.
CREATE OR REPLACE FUNCTION public.submit_deduplicated_homestead_lab_report(
    p_mod_id UUID,
    p_version_id UUID,
    p_signature_hash TEXT,
    p_exception_headline TEXT,
    p_repro_envelope JSONB,
    p_log_snippet TEXT,
    p_log_text TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_caller UUID := (SELECT auth.uid());
    v_clean_sig TEXT := NULLIF(btrim(COALESCE(p_signature_hash, '')), '');
    v_clean_headline TEXT := left(btrim(COALESCE(p_exception_headline, 'Unspecified Sandbox Fault')), 240);
    v_row_id UUID;
BEGIN
    IF v_caller IS NULL AND NOT (SELECT sanctuary_internal.is_verified_hub_gateway()) THEN
        RAISE EXCEPTION 'Authentication required to submit Homestead Lab telemetry.';
    END IF;

    IF p_mod_id IS NULL OR v_clean_sig IS NULL THEN
        RAISE EXCEPTION 'A verified Tier 0 mod_id and signature_hash are required.';
    END IF;

    -- Hard server-side Tier 0 catalog verification (blocks unknown, placeholder, and Tier 1–8 mods)
    IF NOT EXISTS (
        SELECT 1
        FROM public.mods m
        WHERE m.id = p_mod_id
          AND COALESCE(m.compliance_tier, -1) = 0
          AND lower(COALESCE(m.status, '')) NOT IN ('unverified', 'rejected', 'pending')
          AND COALESCE(btrim(m.description), '') <> 'Homestead Lab Diagnostic Artifact'
    ) THEN
        RAISE EXCEPTION 'Telemetry rejected: mod is not an approved Tier 0 catalog entry.';
    END IF;

    INSERT INTO public.homestead_lab_logs (
        mod_id,
        version_id,
        mod_version_id,
        signature_hash,
        exception_headline,
        occurrence_count,
        last_seen_at,
        repro_envelope,
        log_snippet,
        log_text,
        status,
        tester_note
    )
    VALUES (
        p_mod_id,
        p_version_id,
        p_version_id,
        v_clean_sig,
        v_clean_headline,
        1,
        NOW(),
        p_repro_envelope,
        left(COALESCE(p_log_snippet, ''), 1024),
        left(COALESCE(p_log_text, ''), 32768),
        'pending',
        jsonb_build_object(
            'signature_hash', v_clean_sig,
            'exception_headline', v_clean_headline,
            'occurrence_count', 1,
            'repro_envelope', p_repro_envelope
        )::TEXT
    )
    ON CONFLICT (mod_id, signature_hash) WHERE signature_hash IS NOT NULL AND mod_id IS NOT NULL
    DO UPDATE SET
        occurrence_count = public.homestead_lab_logs.occurrence_count + 1,
        last_seen_at = NOW(),
        version_id = COALESCE(EXCLUDED.version_id, public.homestead_lab_logs.version_id),
        mod_version_id = COALESCE(EXCLUDED.mod_version_id, public.homestead_lab_logs.mod_version_id),
        repro_envelope = COALESCE(public.homestead_lab_logs.repro_envelope, EXCLUDED.repro_envelope),
        log_snippet = CASE
            WHEN COALESCE(btrim(public.homestead_lab_logs.log_snippet), '') = ''
            THEN EXCLUDED.log_snippet
            ELSE public.homestead_lab_logs.log_snippet
        END,
        log_text = CASE
            WHEN public.homestead_lab_logs.status = 'resolved' THEN public.homestead_lab_logs.log_text
            WHEN public.homestead_lab_logs.log_text IS NULL THEN EXCLUDED.log_text
            ELSE public.homestead_lab_logs.log_text
        END,
        raw_log_pruned_at = CASE
            WHEN public.homestead_lab_logs.status = 'resolved' THEN public.homestead_lab_logs.raw_log_pruned_at
            WHEN public.homestead_lab_logs.log_text IS NULL AND EXCLUDED.log_text IS NOT NULL THEN NULL
            ELSE public.homestead_lab_logs.raw_log_pruned_at
        END
    RETURNING id INTO v_row_id;

    RETURN v_row_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_deduplicated_homestead_lab_report(UUID, UUID, TEXT, TEXT, JSONB, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_deduplicated_homestead_lab_report(UUID, UUID, TEXT, TEXT, JSONB, TEXT, TEXT) TO authenticated, service_role;

-- Non-destructive Spoke De-Bloat RPC (SECURITY INVOKER — obeys owning-Mason / Staff RLS!):
-- Nulls out heavy multi-kilobyte raw `log_text` dumps once resolved or aged past retention,
-- while PERMANENTLY preserving `signature_hash`, `exception_headline`, `occurrence_count`,
-- `repro_envelope`, `mason_resolution_note`, `fixed_in_version`, and compact `log_snippet`.
CREATE OR REPLACE FUNCTION public.slim_homestead_raw_telemetry_bloat(
    p_mod_id UUID DEFAULT NULL,
    p_resolved_days INTEGER DEFAULT 7,
    p_open_days INTEGER DEFAULT 45
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_slimmed_count INTEGER := 0;
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    WITH slimmed AS (
        UPDATE public.homestead_lab_logs
        SET
            log_text = NULL,
            raw_log_pruned_at = NOW()
        WHERE log_text IS NOT NULL
          AND (p_mod_id IS NULL OR mod_id = p_mod_id)
          AND (
              (lower(COALESCE(status, '')) = 'resolved'
               AND COALESCE(last_seen_at, created_at) <= NOW() - make_interval(days => GREATEST(0, COALESCE(p_resolved_days, 7))))
              OR
              (COALESCE(last_seen_at, created_at) <= NOW() - make_interval(days => GREATEST(7, COALESCE(p_open_days, 45))))
          )
        RETURNING 1
    )
    SELECT COUNT(*) INTO v_slimmed_count FROM slimmed;

    RETURN v_slimmed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.slim_homestead_raw_telemetry_bloat(UUID, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.slim_homestead_raw_telemetry_bloat(UUID, INTEGER, INTEGER) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
