-- ============================================================================
-- Hub Migration 0010: Persistent Statutory Watchdog Cadence (Post-Dev.21 Audit §2.1)
-- 1. Replaces the per-isolate in-memory 15-minute throttle with an atomic, DB-persisted sweep slot
--    (`public.claim_hub_watchdog_sweep_slot`) so cold-started Edge isolates never skip or double-run sweeps.
-- 2. Adds a pg_cron + pg_net dispatcher (`sanctuary_internal.dispatch_hub_statutory_watchdog`) that wakes
--    `game-gateway` every 15 minutes even during zero-traffic windows, authenticated by a least-privilege
--    `HUB_WATCHDOG_CRON_SECRET` (never the service-role key).
-- 3. Adds a partial index backing the TAKE IT DOWN Hour-36 drain loop.
--
-- Operator setup (one-time, service_role / SQL editor):
--   SELECT sanctuary_internal.write_runtime_secret('hub_watchdog_gateway_url', 'https://<hub-ref>.supabase.co/functions/v1/game-gateway');
--   SELECT sanctuary_internal.write_runtime_secret('hub_watchdog_cron_secret', '<same value as HUB_WATCHDOG_CRON_SECRET edge secret, >= 32 chars>');
-- Until both secrets exist the dispatcher is a silent no-op and the opportunistic per-request sweep remains active.
-- ============================================================================

-- Atomic sweep-slot claim: a single UPSERT guarded by the interval predicate, so two concurrent isolates
-- cannot both win the same 15-minute window.
CREATE OR REPLACE FUNCTION public.claim_hub_watchdog_sweep_slot(
    p_min_interval_seconds INTEGER DEFAULT 900,
    p_force BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_now_epoch BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
    v_interval BIGINT := GREATEST(60, COALESCE(p_min_interval_seconds, 900));
    v_claimed_epoch TEXT;
    v_last_epoch BIGINT := 0;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    INSERT INTO sanctuary_internal.runtime_secrets AS rs (key, value, vault_secret_id, updated_at)
    VALUES ('last_hub_watchdog_sweep_epoch', v_now_epoch::TEXT, NULL, NOW())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        vault_secret_id = NULL,
        updated_at = NOW()
    WHERE COALESCE(p_force, false)
       OR rs.value !~ '^[0-9]+$'
       OR (v_now_epoch - rs.value::BIGINT) >= v_interval
    RETURNING rs.value INTO v_claimed_epoch;

    IF v_claimed_epoch IS NOT NULL THEN
        RETURN jsonb_build_object('claimed', true, 'last_sweep_epoch', v_now_epoch);
    END IF;

    SELECT CASE WHEN value ~ '^[0-9]+$' THEN value::BIGINT ELSE 0 END
    INTO v_last_epoch
    FROM sanctuary_internal.runtime_secrets
    WHERE key = 'last_hub_watchdog_sweep_epoch';

    RETURN jsonb_build_object('claimed', false, 'last_sweep_epoch', COALESCE(v_last_epoch, 0));
END;
$$;

REVOKE ALL ON FUNCTION public.claim_hub_watchdog_sweep_slot(INTEGER, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_hub_watchdog_sweep_slot(INTEGER, BOOLEAN) TO service_role;

-- pg_cron dispatcher: posts the cron action to game-gateway via pg_net. No-op when pg_net or secrets are absent.
CREATE OR REPLACE FUNCTION sanctuary_internal.dispatch_hub_statutory_watchdog()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_url TEXT;
    v_secret TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net') THEN
        RETURN;
    END IF;

    v_url := sanctuary_internal.read_runtime_secret('hub_watchdog_gateway_url');
    v_secret := sanctuary_internal.read_runtime_secret('hub_watchdog_cron_secret');
    IF COALESCE(v_url, '') = '' OR length(COALESCE(v_secret, '')) < 32 THEN
        RETURN;
    END IF;

    EXECUTE 'SELECT net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := $4)'
    USING
        v_url,
        jsonb_build_object('Content-Type', 'application/json', 'x-sanctuary-watchdog-secret', v_secret),
        jsonb_build_object('action', 'cron_statutory_and_retention_watchdog'),
        120000;
EXCEPTION WHEN OTHERS THEN
    NULL;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.dispatch_hub_statutory_watchdog() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
       AND to_regnamespace('cron') IS NOT NULL THEN
        BEGIN
            PERFORM cron.unschedule('sanctuary_hub_statutory_watchdog');
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
        PERFORM cron.schedule(
            'sanctuary_hub_statutory_watchdog',
            '*/15 * * * *',
            $cron$SELECT sanctuary_internal.dispatch_hub_statutory_watchdog();$cron$
        );
    END IF;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

-- Backs the Hour-36 drain loop (`notice_type = take_it_down_ncii AND metadata->>auto_purged_36h_at IS NULL`).
CREATE INDEX IF NOT EXISTS idx_dmca_notices_take_it_down_36h_due
    ON public.dmca_compliance_notices (created_at)
    WHERE notice_type = 'take_it_down_ncii' AND (metadata ->> 'auto_purged_36h_at') IS NULL;

INSERT INTO public.schema_migrations (version, name) VALUES
    (10, '0010_persistent_statutory_watchdog_cadence')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
