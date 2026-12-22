-- ============================================================================
-- SANCTUARY OS - SPOKE MIGRATION v17 (0017_statutory_watchdog_flood_drain.sql)
-- Post-Dev.21 Audit Section 2.1: Spoke-local Statutory Watchdog flood hardening.
-- 1. Raises the per-pass TAKE IT DOWN Hour-36 hold loops from 25 -> 500 rows so a coordinated flood
--    (e.g. 200 simultaneous filings) is fully safeguarded in ONE 15-minute pass instead of 8+ cycles.
-- 2. Drains oldest-first (ORDER BY created_at ASC) so the notices closest to the 48-hour federal deadline
--    (47 U.S.C. 223a) are always held first.
-- Additive & idempotent (CREATE OR REPLACE). Baseline readiness requirement remains v16.
-- ============================================================================
CREATE OR REPLACE FUNCTION sanctuary_internal.execute_spoke_statutory_and_retention_watchdog(
    p_force BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_now_epoch BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
    v_last_epoch BIGINT := 0;
    v_sessions_scrubbed INTEGER := 0;
    v_auth_audit_purged INTEGER := 0;
    v_staging_purged INTEGER := 0;
    v_push_purged INTEGER := 0;
    v_emails_purged INTEGER := 0;
    v_nonces_purged INTEGER := 0;
    v_tickets_purged INTEGER := 0;
    v_views_scrubbed INTEGER := 0;
    v_lab_slimmed INTEGER := 0;
    v_take_it_down_holds INTEGER := 0;
    v_notice RECORD;
    v_ident TEXT;
BEGIN
    BEGIN
        v_last_epoch := COALESCE(NULLIF(sanctuary_internal.read_runtime_secret('last_spoke_watchdog_sweep_epoch'), '')::BIGINT, 0);
    EXCEPTION WHEN OTHERS THEN
        v_last_epoch := 0;
    END;

    IF NOT COALESCE(p_force, false) AND v_last_epoch > 0 AND (v_now_epoch - v_last_epoch) < 900 THEN
        RETURN jsonb_build_object(
            'ok', true,
            'skipped_throttled', true,
            'last_sweep_epoch', v_last_epoch
        );
    END IF;

    IF to_regclass('sanctuary_internal.runtime_secrets') IS NOT NULL THEN
        INSERT INTO sanctuary_internal.runtime_secrets (key, value, updated_at)
        VALUES ('last_spoke_watchdog_sweep_epoch', v_now_epoch::TEXT, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW();
    END IF;

    BEGIN
        UPDATE auth.sessions
        SET ip = NULL,
            user_agent = NULL
        WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
        GET DIAGNOSTICS v_sessions_scrubbed = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
        v_sessions_scrubbed := 0;
    END;

    BEGIN
        DELETE FROM auth.audit_log_entries
        WHERE created_at < (NOW() - INTERVAL '24 hours') OR created_at IS NULL;
        GET DIAGNOSTICS v_auth_audit_purged = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
        v_auth_audit_purged := 0;
    END;

    IF to_regclass('public.citizen_staging_queue') IS NOT NULL THEN
        DELETE FROM public.citizen_staging_queue
        WHERE expires_at IS NOT NULL AND expires_at < NOW();
        GET DIAGNOSTICS v_staging_purged = ROW_COUNT;
    END IF;

    IF to_regclass('public.pwa_push_subscriptions') IS NOT NULL THEN
        UPDATE public.pwa_push_subscriptions
        SET user_id = NULL,
            device_label = NULL
        WHERE user_id IS NOT NULL OR device_label IS NOT NULL;

        DELETE FROM public.pwa_push_subscriptions
        WHERE updated_at < (NOW() - INTERVAL '30 days');
        GET DIAGNOSTICS v_push_purged = ROW_COUNT;
    END IF;

    IF to_regclass('public.donation_event_nonces') IS NOT NULL THEN
        DELETE FROM public.donation_event_nonces
        WHERE processed_at < (NOW() - INTERVAL '90 days');
        GET DIAGNOSTICS v_nonces_purged = ROW_COUNT;
    END IF;

    IF to_regclass('public.keeper_email_dispatches') IS NOT NULL THEN
        DELETE FROM public.keeper_email_dispatches
        WHERE created_at < (NOW() - INTERVAL '90 days');
        GET DIAGNOSTICS v_emails_purged = ROW_COUNT;
    END IF;

    IF to_regclass('public.sanctuary_tickets') IS NOT NULL THEN
        DELETE FROM public.sanctuary_tickets
        WHERE upper(COALESCE(status, '')) IN ('CLOSED', 'RESOLVED', 'DISMISSED')
          AND COALESCE(updated_at, created_at) < (NOW() - INTERVAL '90 days')
          AND COALESCE(ticket_type, '') NOT ILIKE '%DMCA%'
          AND COALESCE(ticket_type, '') NOT ILIKE '%Legal%'
          AND COALESCE(ticket_type, '') NOT ILIKE '%TAKE IT DOWN%'
          AND COALESCE(ticket_type, '') NOT ILIKE '%REPORT%';
        GET DIAGNOSTICS v_tickets_purged = ROW_COUNT;
    END IF;

    IF to_regclass('public.mason_post_views') IS NOT NULL THEN
        UPDATE public.mason_post_views
        SET user_id = NULL
        WHERE user_id IS NOT NULL;
        GET DIAGNOSTICS v_views_scrubbed = ROW_COUNT;
    END IF;

    v_lab_slimmed := sanctuary_internal.slim_aged_homestead_lab_logs(7, 45);

    IF to_regclass('public.sanctuary_tickets') IS NOT NULL THEN
        FOR v_notice IN
            SELECT id, target_mod_id, metadata
            FROM public.sanctuary_tickets
            WHERE (
                COALESCE(metadata->>'notice_type', '') = 'take_it_down_ncii'
                OR COALESCE(metadata #>> '{dmca_meta,notice_type}', '') = 'take_it_down_ncii'
                OR COALESCE(ticket_type, '') ILIKE '%TAKE IT DOWN%'
            )
              AND upper(COALESCE(status, 'OPEN')) IN ('OPEN', 'NEW', 'PENDING', 'IN_PROGRESS', 'ESCALATED')
              AND created_at <= (NOW() - INTERVAL '36 hours')
              AND COALESCE(metadata->>'auto_purged_36h_at', '') = ''
            ORDER BY created_at ASC
            LIMIT 500
        LOOP
            IF v_notice.target_mod_id IS NOT NULL THEN
                UPDATE public.mods
                SET compliance_tier = 6,
                    has_pending_flag = false,
                    status_reason = '[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Standalone statutory hold enforced (#' || left(v_notice.id::text, 8) || ')',
                    updated_at = NOW()
                WHERE id = v_notice.target_mod_id;
            END IF;

            IF jsonb_typeof(v_notice.metadata->'target_identifiers') = 'array' THEN
                FOR v_ident IN
                    SELECT btrim(elem)
                    FROM jsonb_array_elements_text(v_notice.metadata->'target_identifiers') AS elem
                LOOP
                    IF v_ident ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
                        UPDATE public.mods
                        SET compliance_tier = 6,
                            has_pending_flag = false,
                            status_reason = '[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Standalone statutory hold enforced (#' || left(v_notice.id::text, 8) || ')',
                            updated_at = NOW()
                        WHERE id = v_ident::uuid;

                        UPDATE public.collections
                        SET compliance_tier = 6,
                            has_pending_flag = false
                        WHERE id = v_ident::uuid;

                        UPDATE public.nexus_assets
                        SET is_public = false,
                            compliance_tier = 6
                        WHERE id = v_ident::uuid;

                        UPDATE public.mason_posts
                        SET is_active = false
                        WHERE id = v_ident::uuid;
                    ELSIF v_ident ~* '^[0-9a-f]{64}$' THEN
                        UPDATE public.mods m
                        SET compliance_tier = 6,
                            has_pending_flag = false,
                            status_reason = '[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Duplicate SHA-256 hash scrubbed (#' || left(v_notice.id::text, 8) || ')',
                            updated_at = NOW()
                        FROM public.mod_versions mv
                        WHERE mv.mod_id = m.id
                          AND lower(mv.dna_hash) = lower(v_ident);
                    END IF;
                END LOOP;
            END IF;

            UPDATE public.sanctuary_tickets
            SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('auto_purged_36h_at', NOW()),
                updated_at = NOW()
            WHERE id = v_notice.id;

            v_take_it_down_holds := v_take_it_down_holds + 1;
        END LOOP;
    END IF;

    IF to_regclass('public.dmca_compliance_notices') IS NOT NULL THEN
        BEGIN
            FOR v_notice IN
                EXECUTE $q$
                    SELECT id, target_identifiers, metadata
                    FROM public.dmca_compliance_notices
                    WHERE notice_type = 'take_it_down_ncii'
                      AND relay_status IN ('HUB_PENDING_TRIAGE', 'SPOKE_PENDING_SLA', 'PENDING')
                      AND created_at <= (NOW() - INTERVAL '36 hours')
                      AND COALESCE(metadata->>'auto_purged_36h_at', '') = ''
                    ORDER BY created_at ASC
                    LIMIT 500
                $q$
            LOOP
                IF v_notice.target_identifiers IS NOT NULL THEN
                    FOREACH v_ident IN ARRAY v_notice.target_identifiers LOOP
                        IF v_ident ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
                            UPDATE public.mods
                            SET compliance_tier = 6,
                                has_pending_flag = false,
                                status_reason = '[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Standalone statutory hold enforced (#' || left(v_notice.id::text, 8) || ')',
                                updated_at = NOW()
                            WHERE id = v_ident::uuid;
                        ELSIF v_ident ~* '^[0-9a-f]{64}$' THEN
                            UPDATE public.mods m
                            SET compliance_tier = 6,
                                has_pending_flag = false,
                                status_reason = '[TAKE IT DOWN ACT - TIER 6 • 36H AUTO-SAFEGUARD] Duplicate SHA-256 hash scrubbed (#' || left(v_notice.id::text, 8) || ')',
                                updated_at = NOW()
                            FROM public.mod_versions mv
                            WHERE mv.mod_id = m.id
                              AND lower(mv.dna_hash) = lower(v_ident);
                        END IF;
                    END LOOP;
                END IF;

                EXECUTE 'UPDATE public.dmca_compliance_notices
                         SET metadata = COALESCE(metadata, ''{}''::jsonb) || jsonb_build_object(''auto_purged_36h_at'', NOW()),
                             updated_at = NOW()
                         WHERE id = $1'
                USING v_notice.id;

                v_take_it_down_holds := v_take_it_down_holds + 1;
            END LOOP;
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'skipped_throttled', false,
        'sessions_scrubbed', v_sessions_scrubbed,
        'auth_audit_purged', v_auth_audit_purged,
        'staging_purged', v_staging_purged,
        'push_purged', v_push_purged,
        'emails_purged', v_emails_purged,
        'nonces_purged', v_nonces_purged,
        'tickets_purged', v_tickets_purged,
        'views_scrubbed', v_views_scrubbed,
        'lab_logs_slimmed', v_lab_slimmed,
        'take_it_down_36h_holds', v_take_it_down_holds
    );
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.execute_spoke_statutory_and_retention_watchdog(BOOLEAN) FROM PUBLIC, anon, authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES
    (17, '0017_statutory_watchdog_flood_drain')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';