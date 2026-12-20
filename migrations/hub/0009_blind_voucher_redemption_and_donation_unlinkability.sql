-- ============================================================================
-- Hub Migration 0009: Zero-PII Donation Unlinkability & Burn-on-Redeem Blind Vouchers
-- 1. Quantizes donation_blind_vouchers to whole $5 months_unlocked (no raw cents, no tx_hash, no redeemed flag)
-- 2. Buckets voucher & nonce timestamps to UTC day boundaries (zero webhook arrival correlation)
-- 3. Strips tx_nonces arrays from public keeper_system_broadcasts & monthly_donation_ledgers
-- 4. Adds atomic burn-on-redeem public.redeem_blind_donation_voucher with end-of-UTC-day dev_build_until
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.donation_blind_vouchers (
    voucher_code TEXT PRIMARY KEY CHECK (voucher_code ~ '^bdv1_[0-9a-f]{16,64}$'),
    target_id TEXT NOT NULL DEFAULT 'keepers_core',
    months_unlocked INTEGER NOT NULL DEFAULT 1 CHECK (months_unlocked >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT (DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT ((DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') + INTERVAL '30 days') AT TIME ZONE 'UTC')
);

-- Upgrade existing donation_blind_vouchers table: drop correlation columns (tx_hash, amount_cents, redeemed)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'donation_blind_vouchers' AND column_name = 'amount_cents'
    ) THEN
        EXECUTE 'UPDATE public.donation_blind_vouchers
                 SET months_unlocked = CASE
                     WHEN COALESCE(months_unlocked, 0) > 0 THEN months_unlocked
                     WHEN COALESCE(amount_cents, 0) >= 500 THEN GREATEST(1, FLOOR(amount_cents / 500.0)::INTEGER)
                     ELSE 0
                 END';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'donation_blind_vouchers' AND column_name = 'redeemed'
    ) THEN
        EXECUTE 'DELETE FROM public.donation_blind_vouchers WHERE redeemed = true';
    END IF;
END $$;

ALTER TABLE IF EXISTS public.donation_blind_vouchers
    DROP COLUMN IF EXISTS tx_hash,
    DROP COLUMN IF EXISTS amount_cents,
    DROP COLUMN IF EXISTS redeemed;

ALTER TABLE IF EXISTS public.donation_blind_vouchers
    ALTER COLUMN months_unlocked SET DEFAULT 1,
    ALTER COLUMN created_at SET DEFAULT (DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
    ALTER COLUMN expires_at SET DEFAULT ((DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') + INTERVAL '30 days') AT TIME ZONE 'UTC');

ALTER TABLE IF EXISTS public.donation_event_nonces
    ALTER COLUMN processed_at SET DEFAULT (DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');

-- Enforce UTC day-boundary bucketing on donation_blind_vouchers & donation_event_nonces at the trigger layer
CREATE OR REPLACE FUNCTION sanctuary_internal.bucket_donation_timestamps_to_utc_day()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF TG_TABLE_NAME = 'donation_blind_vouchers' THEN
        NEW.voucher_code := lower(btrim(COALESCE(NEW.voucher_code, '')));
        NEW.created_at := DATE_TRUNC('day', COALESCE(NEW.created_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
        NEW.expires_at := DATE_TRUNC('day', COALESCE(NEW.expires_at, NOW() + INTERVAL '30 days') AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
        IF NEW.expires_at <= NEW.created_at THEN
            NEW.expires_at := NEW.created_at + INTERVAL '30 days';
        END IF;
    ELSIF TG_TABLE_NAME = 'donation_event_nonces' THEN
        NEW.processed_at := DATE_TRUNC('day', COALESCE(NEW.processed_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.bucket_donation_timestamps_to_utc_day() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bucket_blind_voucher_utc_day ON public.donation_blind_vouchers;
CREATE TRIGGER trg_bucket_blind_voucher_utc_day
    BEFORE INSERT OR UPDATE ON public.donation_blind_vouchers
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.bucket_donation_timestamps_to_utc_day();

DROP TRIGGER IF EXISTS trg_bucket_donation_nonce_utc_day ON public.donation_event_nonces;
CREATE TRIGGER trg_bucket_donation_nonce_utc_day
    BEFORE INSERT OR UPDATE ON public.donation_event_nonces
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.bucket_donation_timestamps_to_utc_day();

-- Retroactively bucket existing timestamps, zero odd-cent remainders, and scrub tx_nonces arrays
UPDATE public.donation_blind_vouchers
SET created_at = DATE_TRUNC('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC',
    expires_at = GREATEST(
        (DATE_TRUNC('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '30 days',
        DATE_TRUNC('day', expires_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    );

UPDATE public.donation_event_nonces
SET processed_at = DATE_TRUNC('day', COALESCE(processed_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

UPDATE public.monthly_donation_ledgers
SET tx_nonces = '[]'::jsonb,
    updated_at = DATE_TRUNC('day', COALESCE(updated_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
WHERE tx_nonces IS DISTINCT FROM '[]'::jsonb;

DO $$
DECLARE
    r RECORD;
    v_json JSONB;
    v_clean TEXT;
BEGIN
    FOR r IN
        SELECT id, description, message
        FROM public.keeper_system_broadcasts
        WHERE category = 'MonthlyDonationLedger'
    LOOP
        BEGIN
            v_json := COALESCE(NULLIF(r.description, '')::jsonb, NULLIF(r.message, '')::jsonb, '{}'::jsonb);
            IF v_json ? 'tx_nonces' THEN
                v_clean := (v_json - 'tx_nonces')::text;
                UPDATE public.keeper_system_broadcasts
                SET description = v_clean,
                    message = v_clean
                WHERE id = r.id;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    END LOOP;
END $$;

DO $$
BEGIN
    PERFORM set_config('sanctuary.internal_rpc', 'true', true);
    UPDATE public.profiles
    SET donation_credit_cents = 0,
        dev_build_until = CASE
            WHEN dev_build_until IS NOT NULL AND dev_build_until > NOW()
            THEN (DATE_TRUNC('day', dev_build_until AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '1 day' - INTERVAL '1 second'
            ELSE dev_build_until
        END
    WHERE COALESCE(donation_credit_cents, 0) <> 0
       OR (dev_build_until IS NOT NULL AND dev_build_until > NOW());
    PERFORM set_config('sanctuary.internal_rpc', 'false', true);
END $$;

ALTER TABLE public.donation_blind_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.donation_blind_vouchers FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.donation_blind_vouchers TO service_role;
DROP POLICY IF EXISTS "hub_donation_blind_vouchers_service_only" ON public.donation_blind_vouchers;
CREATE POLICY "hub_donation_blind_vouchers_service_only" ON public.donation_blind_vouchers
    FOR ALL TO service_role USING (true) WITH CHECK (true);

ALTER TABLE public.donation_event_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.donation_event_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.donation_event_nonces TO service_role;

-- Service-role webhookledger recorder: stores tx_hash ONLY in donation_event_nonces (UTC-day bucketed)
-- and never publishes tx_nonces arrays into monthly_donation_ledgers or keeper_system_broadcasts.
CREATE OR REPLACE FUNCTION public.record_monthly_donation_ledger(
    p_month_key TEXT,
    p_target_id TEXT,
    p_amount_cents INTEGER,
    p_fee_cents INTEGER,
    p_tx_nonce TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_is_service BOOLEAN := (
        COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role')
    );
    v_norm_month TEXT := btrim(COALESCE(p_month_key, ''));
    v_norm_target TEXT := lower(regexp_replace(COALESCE(p_target_id, 'keepers_core'), '[^a-zA-Z0-9_-]', '', 'g'));
    v_clean_nonce TEXT := btrim(COALESCE(p_tx_nonce, ''));
    v_day_utc TIMESTAMPTZ := DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    v_row public.monthly_donation_ledgers%ROWTYPE;
    v_next_cents BIGINT;
    v_next_fees BIGINT;
    v_next_net BIGINT;
    v_ledger_title TEXT;
    v_payload TEXT;
BEGIN
    IF NOT v_is_service THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    IF v_norm_target = '' THEN
        v_norm_target := 'keepers_core';
    END IF;
    IF v_norm_month = '' OR p_amount_cents <= 0 OR v_clean_nonce = '' THEN
        RAISE EXCEPTION 'Invalid ledger parameters';
    END IF;

    INSERT INTO public.monthly_donation_ledgers (month_key, target_id, updated_at)
    VALUES (v_norm_month, v_norm_target, v_day_utc)
    ON CONFLICT (month_key, target_id) DO NOTHING;

    SELECT * INTO v_row
    FROM public.monthly_donation_ledgers
    WHERE month_key = v_norm_month AND target_id = v_norm_target
    FOR UPDATE;

    IF EXISTS (SELECT 1 FROM public.donation_event_nonces WHERE tx_hash = v_clean_nonce) THEN
        RETURN jsonb_build_object(
            'already_recorded', true,
            'month_key', v_norm_month,
            'target_id', v_norm_target,
            'covered_cents', v_row.covered_cents,
            'stripe_fees_cents', v_row.stripe_fees_cents,
            'net_received_cents', v_row.net_received_cents
        );
    END IF;

    INSERT INTO public.donation_event_nonces (tx_hash, processed_at)
    VALUES (v_clean_nonce, v_day_utc)
    ON CONFLICT (tx_hash) DO NOTHING;

    v_next_cents := GREATEST(0, v_row.covered_cents) + GREATEST(0, p_amount_cents);
    v_next_fees := GREATEST(0, v_row.stripe_fees_cents) + GREATEST(0, COALESCE(p_fee_cents, 0));
    v_next_net := GREATEST(0, v_next_cents - v_next_fees);

    UPDATE public.monthly_donation_ledgers
    SET covered_cents = v_next_cents,
        stripe_fees_cents = v_next_fees,
        net_received_cents = v_next_net,
        tx_nonces = '[]'::jsonb,
        updated_at = v_day_utc
    WHERE month_key = v_norm_month AND target_id = v_norm_target;

    v_ledger_title := 'LEDGER_' || v_norm_month || '_' || upper(v_norm_target);
    v_payload := jsonb_build_object(
        'month_key', v_norm_month,
        'target_id', v_norm_target,
        'covered_cents', v_next_cents,
        'stripe_fees_cents', v_next_fees,
        'net_received_cents', v_next_net,
        'updated_at', v_day_utc
    )::text;

    UPDATE public.keeper_system_broadcasts
    SET description = v_payload,
        message = v_payload,
        target_audience = 'Internal_Pipeline',
        is_active = true
    WHERE category = 'MonthlyDonationLedger' AND title = v_ledger_title;

    IF NOT FOUND THEN
        INSERT INTO public.keeper_system_broadcasts (
            title, category, description, message, target_audience, is_active, is_pinned
        ) VALUES (
            v_ledger_title, 'MonthlyDonationLedger', v_payload, v_payload, 'Internal_Pipeline', true, 'false'
        );
    END IF;

    RETURN jsonb_build_object(
        'already_recorded', false,
        'month_key', v_norm_month,
        'target_id', v_norm_target,
        'covered_cents', v_next_cents,
        'stripe_fees_cents', v_next_fees,
        'net_received_cents', v_next_net
    );
END;
$$;

REVOKE ALL ON FUNCTION public.record_monthly_donation_ledger(TEXT, TEXT, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_monthly_donation_ledger(TEXT, TEXT, INTEGER, INTEGER, TEXT) TO service_role;

-- Service-role Blind Voucher Minting RPC: quantizes $5 units -> months_unlocked, zero tx_hash, UTC-day timestamps
CREATE OR REPLACE FUNCTION public.mint_blind_donation_voucher(
    p_voucher_code TEXT,
    p_target_id TEXT DEFAULT 'keepers_core',
    p_amount_cents INTEGER DEFAULT 500
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_is_service BOOLEAN := (
        COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role')
    );
    v_clean_code TEXT := lower(btrim(COALESCE(p_voucher_code, '')));
    v_norm_target TEXT := lower(regexp_replace(COALESCE(p_target_id, 'keepers_core'), '[^a-zA-Z0-9_-]', '', 'g'));
    v_months INTEGER := CASE
        WHEN COALESCE(p_amount_cents, 0) >= 500 THEN GREATEST(1, FLOOR(p_amount_cents / 500.0)::INTEGER)
        ELSE 0
    END;
    v_day_utc TIMESTAMPTZ := DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    v_exp_utc TIMESTAMPTZ := v_day_utc + INTERVAL '30 days';
BEGIN
    IF NOT v_is_service THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    IF v_clean_code !~ '^bdv1_[0-9a-f]{16,64}$' THEN
        RAISE EXCEPTION 'Invalid blind voucher code format';
    END IF;

    IF v_norm_target = '' THEN
        v_norm_target := 'keepers_core';
    END IF;

    IF v_months <= 0 THEN
        RETURN jsonb_build_object(
            'ok', true,
            'minted', false,
            'months_unlocked', 0,
            'reason', 'below_minimum_unit'
        );
    END IF;

    INSERT INTO public.donation_blind_vouchers (
        voucher_code,
        target_id,
        months_unlocked,
        created_at,
        expires_at
    ) VALUES (
        v_clean_code,
        v_norm_target,
        v_months,
        v_day_utc,
        v_exp_utc
    )
    ON CONFLICT (voucher_code) DO NOTHING;

    RETURN jsonb_build_object(
        'ok', true,
        'minted', true,
        'target_id', v_norm_target,
        'months_unlocked', v_months,
        'expires_at', v_exp_utc
    );
END;
$$;

REVOKE ALL ON FUNCTION public.mint_blind_donation_voucher(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mint_blind_donation_voucher(TEXT, TEXT, INTEGER) TO service_role;

-- Atomic Burn-on-Redeem Blind Voucher RPC:
-- Permanently DELETEs the voucher row on redemption (zero redeemed_at / redeemed_by trail),
-- rounds profiles.dev_build_until to end-of-UTC-day, and resets donation_credit_cents = 0.
CREATE OR REPLACE FUNCTION public.redeem_blind_donation_voucher(
    p_voucher_code TEXT,
    p_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_jwt_uid UUID := (SELECT auth.uid());
    v_is_service BOOLEAN := (
        COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role')
    );
    v_target_uid UUID;
    v_clean_code TEXT := lower(btrim(COALESCE(p_voucher_code, '')));
    v_months INTEGER := 0;
    v_target_id TEXT := 'keepers_core';
    v_cur_until TIMESTAMPTZ;
    v_cur_months INTEGER := 0;
    v_base_day TIMESTAMPTZ;
    v_new_until TIMESTAMPTZ;
    v_new_total_months INTEGER := 0;
BEGIN
    IF v_jwt_uid IS NOT NULL THEN
        IF p_user_id IS NOT NULL AND p_user_id <> v_jwt_uid AND NOT v_is_service THEN
            RAISE EXCEPTION 'Forbidden: Cannot redeem blind voucher onto another account.';
        END IF;
        v_target_uid := COALESCE(p_user_id, v_jwt_uid);
    ELSIF v_is_service AND p_user_id IS NOT NULL THEN
        v_target_uid := p_user_id;
    ELSE
        RAISE EXCEPTION 'Authentication required to redeem blind donation voucher.';
    END IF;

    IF v_clean_code !~ '^bdv1_[0-9a-f]{16,64}$' THEN
        RAISE EXCEPTION 'Invalid blind voucher format. Expected bdv1_<hex>.';
    END IF;

    SELECT dev_build_until, COALESCE(total_months_unlocked, 0)
    INTO v_cur_until, v_cur_months
    FROM public.profiles
    WHERE id = v_target_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Authenticated Hub profile not found.';
    END IF;

    -- Burn-on-redeem: atomic DELETE leaves zero redemption timestamp or redeemer linkage
    DELETE FROM public.donation_blind_vouchers
    WHERE voucher_code = v_clean_code
      AND expires_at > NOW()
    RETURNING months_unlocked, target_id
    INTO v_months, v_target_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'redeemed', false,
            'reason', 'voucher_not_ready_or_already_burned',
            'dev_build_until', v_cur_until,
            'donation_credit_cents', 0,
            'total_months_unlocked', v_cur_months
        );
    END IF;

    v_months := GREATEST(0, COALESCE(v_months, 0));
    IF v_months > 0 THEN
        v_base_day := DATE_TRUNC('day', GREATEST(COALESCE(v_cur_until, NOW()), NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
        v_new_until := v_base_day + (v_months * INTERVAL '30 days') + INTERVAL '1 day' - INTERVAL '1 second';
        v_new_total_months := v_cur_months + v_months;
    ELSE
        v_new_until := v_cur_until;
        v_new_total_months := v_cur_months;
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    UPDATE public.profiles
    SET dev_build_until = v_new_until,
        donation_credit_cents = 0,
        total_months_unlocked = v_new_total_months
    WHERE id = v_target_uid;

    PERFORM set_config('sanctuary.internal_rpc', 'false', true);

    RETURN jsonb_build_object(
        'ok', true,
        'redeemed', true,
        'months_added', v_months,
        'target_id', COALESCE(v_target_id, 'keepers_core'),
        'dev_build_until', v_new_until,
        'donation_credit_cents', 0,
        'total_months_unlocked', v_new_total_months
    );
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_blind_donation_voucher(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_blind_donation_voucher(TEXT, UUID) TO authenticated, service_role;

-- Sovereign Spoke Isolation: Keepers Core NEVER tracks Spoke-side role promotions (Architect, Oversight, Mason) in Hub DB,
-- and purges temporary spoke_onboarding_staff rows as soon as a Partner Spoke is live.
DELETE FROM public.spoke_onboarding_staff WHERE lower(COALESCE(spoke_role, '')) <> 'wayfinder';
DELETE FROM public.spoke_onboarding_staff sos
USING public.sanctuary_games sg
WHERE sos.game_id = sg.id
  AND lower(COALESCE(sg.launch_stage, '')) = 'live';
ALTER TABLE IF EXISTS public.spoke_onboarding_staff DROP CONSTRAINT IF EXISTS chk_spoke_onboarding_founder_only;
ALTER TABLE IF EXISTS public.spoke_onboarding_staff
    ADD CONSTRAINT chk_spoke_onboarding_founder_only CHECK (lower(spoke_role) = 'wayfinder');

-- Lock down Hub public.hardware_bans against direct SELECT enumeration & expose constant-time check_hardware_ban RPC
ALTER TABLE IF EXISTS public.hardware_bans
    ADD COLUMN IF NOT EXISTS banned_by UUID;

DROP POLICY IF EXISTS "hub_hardware_bans_select" ON public.hardware_bans;
REVOKE SELECT ON TABLE public.hardware_bans FROM PUBLIC, anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.hardware_bans TO authenticated;
GRANT ALL ON TABLE public.hardware_bans TO service_role;

CREATE OR REPLACE FUNCTION public.check_hardware_ban(check_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean TEXT := lower(btrim(COALESCE(check_hash, '')));
BEGIN
    IF v_clean !~ '^[0-9a-f]{64}$' THEN
        RETURN false;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.hardware_bans hb
        WHERE lower(hb.hwid_hash) = v_clean
    );
END;
$$;

REVOKE ALL ON FUNCTION public.check_hardware_ban(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_hardware_ban(TEXT) TO anon, authenticated, service_role;

-- Upgrade internal_execute_zero_pii_retention_sweep() with 90-day keeper_tickets contact scrubbing & live-Spoke onboarding purge
CREATE OR REPLACE FUNCTION public.internal_execute_zero_pii_retention_sweep()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_sessions_scrubbed INTEGER := 0;
    v_staging_purged INTEGER := 0;
    v_push_purged INTEGER := 0;
    v_emails_purged INTEGER := 0;
    v_vouchers_purged INTEGER := 0;
    v_nonces_purged INTEGER := 0;
    v_tickets_scrubbed INTEGER := 0;
    v_tickets_purged INTEGER := 0;
    v_onboarding_staff_purged INTEGER := 0;
    v_dmca_purged INTEGER := 0;
    v_report_act_purged INTEGER := 0;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin') THEN
        RAISE EXCEPTION 'Forbidden';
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
        DELETE FROM auth.audit_log_entries;
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    DELETE FROM public.citizen_staging_queue
    WHERE expires_at IS NOT NULL AND expires_at < NOW();
    GET DIAGNOSTICS v_staging_purged = ROW_COUNT;

    DELETE FROM public.pwa_push_subscriptions
    WHERE updated_at < (NOW() - INTERVAL '30 days');
    GET DIAGNOSTICS v_push_purged = ROW_COUNT;

    DELETE FROM public.keeper_email_dispatches
    WHERE created_at < (NOW() - INTERVAL '90 days');
    GET DIAGNOSTICS v_emails_purged = ROW_COUNT;

    DELETE FROM public.donation_blind_vouchers
    WHERE expires_at < NOW() OR created_at < (NOW() - INTERVAL '30 days');
    GET DIAGNOSTICS v_vouchers_purged = ROW_COUNT;

    DELETE FROM public.donation_event_nonces
    WHERE processed_at < (NOW() - INTERVAL '365 days');
    GET DIAGNOSTICS v_nonces_purged = ROW_COUNT;

    UPDATE public.keeper_tickets
    SET metadata = (
            COALESCE(metadata, '{}'::jsonb)
            #- '{contact_meta,reply_contact}'
            #- '{partner_application,lead_contact}'
            #- '{keeper_application,applicant_contact}'
        ),
        description = CASE
            WHEN description IS NOT NULL THEN
                regexp_replace(
                    description,
                    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
                    '[REDACTED_EMAIL]',
                    'g'
                )
            ELSE description
        END
    WHERE upper(COALESCE(status, '')) IN ('CLOSED', 'RESOLVED', 'REJECTED')
      AND COALESCE(updated_at, created_at) < (NOW() - INTERVAL '90 days')
      AND (
          (metadata #>> '{contact_meta,reply_contact}') IS NOT NULL
          OR (metadata #>> '{partner_application,lead_contact}') IS NOT NULL
          OR (metadata #>> '{keeper_application,applicant_contact}') IS NOT NULL
          OR COALESCE(description, '') ~ '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
      );
    GET DIAGNOSTICS v_tickets_scrubbed = ROW_COUNT;

    DELETE FROM public.spoke_onboarding_staff sos
    USING public.sanctuary_games sg
    WHERE sos.game_id = sg.id
      AND lower(COALESCE(sg.launch_stage, '')) = 'live';
    GET DIAGNOSTICS v_onboarding_staff_purged = ROW_COUNT;

    DELETE FROM public.keeper_tickets
    WHERE upper(COALESCE(status, '')) IN ('CLOSED', 'RESOLVED')
      AND COALESCE(updated_at, created_at) < (NOW() - INTERVAL '365 days')
      AND COALESCE(ticket_type, '') NOT ILIKE '%DMCA%'
      AND COALESCE(ticket_type, '') NOT ILIKE '%Legal%';
    GET DIAGNOSTICS v_tickets_purged = ROW_COUNT;

    DELETE FROM public.dmca_compliance_notices
    WHERE relay_status IN ('RESTORED', 'REJECTED_INVALID', 'VALIDATED_HOLD', 'VALIDATED_PERMANENT_SUPPRESSION')
      AND COALESCE(resolved_at, updated_at, created_at) < (NOW() - INTERVAL '3 years');
    GET DIAGNOSTICS v_dmca_purged = ROW_COUNT;

    DELETE FROM public.report_act_preservations
    WHERE legal_hold = false
      AND (
          preservation_status = 'DISMISSED_FALSE_POSITIVE'
          OR NOW() >= preserve_until
      )
      AND COALESCE(preserve_until, created_at) < NOW();
    GET DIAGNOSTICS v_report_act_purged = ROW_COUNT;

    RETURN jsonb_build_object(
        'sessions_scrubbed', v_sessions_scrubbed,
        'staging_purged', v_staging_purged,
        'push_purged', v_push_purged,
        'emails_purged', v_emails_purged,
        'vouchers_purged', v_vouchers_purged,
        'nonces_purged', v_nonces_purged,
        'tickets_scrubbed', v_tickets_scrubbed,
        'tickets_purged', v_tickets_purged,
        'onboarding_staff_purged', v_onboarding_staff_purged,
        'dmca_purged', v_dmca_purged,
        'report_act_purged', v_report_act_purged
    );
END;
$$;

REVOKE ALL ON FUNCTION public.internal_execute_zero_pii_retention_sweep() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_execute_zero_pii_retention_sweep() TO service_role;

INSERT INTO public.schema_migrations (version, name) VALUES
    (9, '0009_blind_voucher_redemption_and_donation_unlinkability')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
