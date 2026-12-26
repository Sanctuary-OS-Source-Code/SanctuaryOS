-- ============================================================================
-- SANCTUARY OS HUB MIGRATION 0014: CONCURRENCY & AUTH.ROLE() HARDENING
-- ============================================================================
-- 1. Eliminates all 17 deprecated `auth.role()` calls across Hub functions and
--    triggers in favor of fail-closed `(SELECT auth.jwt() ->> 'role')` /
--    `current_setting('request.jwt.claim.role', true)` / `session_user` checks.
-- 2. Makes `handle_new_user()` resilient against duplicate-username signup collisions
--    so concurrent or colliding usernames never crash GoTrue signup with HTTP 500.
-- 3. Atomically consumes WebAuthn challenges at the top of authentication and
--    registration RPCs before touching `auth.webauthn_credentials`.
-- 4. Closes the Web Push endpoint first-insert race & NULL-hash unbind vector.
-- 5. Hardens donation nonce deduplication (`ON CONFLICT DO NOTHING` + `IF NOT FOUND`),
--    hashes ledger nonces with SHA-256 consistently, verifies profile existence,
--    and adds advisory locks around Vault secret writes and blinded-email updates.
-- 6. Tightens `hub_staging_queue_update` (removes `owner_tag IS NULL OR`), adds
--    explicit `REVOKE ALL ON FUNCTION ... FROM PUBLIC` across remaining functions,
--    and registers Spoke schema release v19 + Hub migration v14.
-- ============================================================================

-- 1. Vault Advisory Locks & Internal Trigger REVOKEs --------------------------
CREATE OR REPLACE FUNCTION sanctuary_internal.write_runtime_secret(p_key TEXT, p_value TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_clean TEXT := NULLIF(btrim(COALESCE(p_value, '')), '');
    v_existing_vault_id UUID;
    v_secret_name TEXT := 'sanctuary_runtime:' || p_key;
    v_new_vault_id UUID;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('sanctuary_vault:' || v_secret_name));

    SELECT vault_secret_id INTO v_existing_vault_id
    FROM sanctuary_internal.runtime_secrets
    WHERE key = p_key;

    IF v_clean IS NULL THEN
        IF v_existing_vault_id IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
            EXECUTE 'DELETE FROM vault.secrets WHERE id = $1' USING v_existing_vault_id;
        END IF;
        DELETE FROM sanctuary_internal.runtime_secrets WHERE key = p_key;
        RETURN;
    END IF;

    IF to_regnamespace('vault') IS NOT NULL THEN
        IF v_existing_vault_id IS NULL THEN
            EXECUTE 'SELECT id FROM vault.secrets WHERE name = $1 LIMIT 1'
            INTO v_existing_vault_id
            USING v_secret_name;
        END IF;

        IF v_existing_vault_id IS NOT NULL THEN
            EXECUTE 'SELECT vault.update_secret($1, $2, $3, $4)'
            USING v_existing_vault_id, v_clean, v_secret_name, 'Sanctuary OS runtime secret';
            v_new_vault_id := v_existing_vault_id;
        ELSE
            EXECUTE 'SELECT vault.create_secret($1, $2, $3)'
            INTO v_new_vault_id
            USING v_clean, v_secret_name, 'Sanctuary OS runtime secret';
        END IF;

        INSERT INTO sanctuary_internal.runtime_secrets (key, value, vault_secret_id, updated_at)
        VALUES (p_key, '[VAULT_SEALED]', v_new_vault_id, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = '[VAULT_SEALED]',
            vault_secret_id = EXCLUDED.vault_secret_id,
            updated_at = NOW();
    ELSE
        INSERT INTO sanctuary_internal.runtime_secrets (key, value, vault_secret_id, updated_at)
        VALUES (p_key, v_clean, NULL, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            vault_secret_id = NULL,
            updated_at = NOW();
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.write_runtime_secret(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION sanctuary_internal.write_runtime_secret(TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION sanctuary_internal.cleanup_runtime_secret_vault() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.stamp_staging_owner_tag() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.cleanup_spoke_credential_vault() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_audit_modifications() FROM PUBLIC, anon, authenticated;

-- 2. GoTrue Signup Duplicate-Username Resilience & Profile Field Guard --------
CREATE OR REPLACE FUNCTION sanctuary_internal.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_raw_username TEXT := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data->>'username', '')), '');
    v_fallback_suffix TEXT := '_' || left(replace(NEW.id::text, '-', ''), 8);
    v_candidate TEXT := v_raw_username;
BEGIN
    IF v_candidate IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_candidate) AND id <> NEW.id
    ) THEN
        v_candidate := left(v_candidate, 55) || v_fallback_suffix;
    END IF;

    BEGIN
        INSERT INTO public.profiles (id, username, role)
        VALUES (
            NEW.id,
            v_candidate,
            'citizen'
        )
        ON CONFLICT (id) DO NOTHING;
    EXCEPTION
        WHEN unique_violation THEN
            INSERT INTO public.profiles (id, username, role)
            VALUES (
                NEW.id,
                COALESCE(left(v_raw_username, 55), 'Citizen') || v_fallback_suffix,
                'citizen'
            )
            ON CONFLICT (id) DO NOTHING;
    END;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sanctuary_internal.protect_profile_supporter_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') IS DISTINCT FROM 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') IS DISTINCT FROM 'service_role'
       AND COALESCE(current_setting('sanctuary.internal_rpc', true), '') IS DISTINCT FROM 'true'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role')
       AND NOT sanctuary_internal.is_hub_keeper()
    THEN
        IF TG_OP = 'INSERT' THEN
            NEW.role := 'citizen';
            NEW.role_scopes := NULL;
            NEW.is_banned := false;
            NEW.blacklist_reason := NULL;
            NEW.dev_build_until := NULL;
            NEW.donation_credit_cents := 0;
            NEW.total_months_unlocked := 0;
            NEW.dmca_strike_count := 0;
            NEW.cloud_publishing_revoked := false;
            NEW.cloud_publishing_revoked_reason := NULL;
            NEW.dmca_strike_log := '[]'::jsonb;
        ELSE
            NEW.role := OLD.role;
            NEW.role_scopes := OLD.role_scopes;
            IF OLD.is_banned = true OR NEW.is_banned IS DISTINCT FROM true THEN
                NEW.is_banned := OLD.is_banned;
                NEW.blacklist_reason := OLD.blacklist_reason;
            END IF;
            NEW.dev_build_until := OLD.dev_build_until;
            NEW.donation_credit_cents := OLD.donation_credit_cents;
            NEW.total_months_unlocked := OLD.total_months_unlocked;
            NEW.dmca_strike_count := OLD.dmca_strike_count;
            NEW.cloud_publishing_revoked := OLD.cloud_publishing_revoked;
            NEW.cloud_publishing_revoked_reason := OLD.cloud_publishing_revoked_reason;
            NEW.dmca_strike_log := OLD.dmca_strike_log;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.protect_profile_supporter_fields() FROM PUBLIC, anon, authenticated;

-- 3. Audit Log Prune & Donation Nonce Atomic Deduplication --------------------
CREATE OR REPLACE FUNCTION public.prune_old_audit_logs(p_retention_days INTEGER DEFAULT 90)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_deleted INTEGER := 0;
    v_uid UUID := (SELECT auth.uid());
BEGIN
    IF p_retention_days < 30 THEN
        RAISE EXCEPTION 'Retention window must be at least 30 days.';
    END IF;

    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') IS DISTINCT FROM 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') IS DISTINCT FROM 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role')
       AND NOT sanctuary_internal.is_hub_keeper()
    THEN
        RAISE EXCEPTION 'Unauthorized: Only Keepers may prune archived Core OS audit logs.';
    END IF;

    PERFORM set_config('sanctuary.allow_audit_prune', 'true', true);

    DELETE FROM public.audit_logs
    WHERE created_at < (NOW() - make_interval(days => p_retention_days));

    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    PERFORM set_config('sanctuary.allow_audit_prune', 'false', true);

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason, game_name)
    VALUES (
        'Pruned Archived Audit Logs',
        'audit_logs',
        p_retention_days || 'd Retention Policy',
        v_uid,
        'Executed rolling retention prune (' || v_deleted || ' entries older than ' || p_retention_days || ' days removed)',
        'Core OS'
    );

    RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_old_audit_logs(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prune_old_audit_logs(INTEGER) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_partner_donation_event(
    p_user_id UUID,
    p_amount_cents INTEGER,
    p_tx_nonce TEXT,
    p_base_until TIMESTAMP WITH TIME ZONE DEFAULT NULL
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
    v_tx_hash TEXT;
    v_cur_until TIMESTAMP WITH TIME ZONE;
    v_cur_months INTEGER;
    v_months_added INTEGER;
    v_new_until TIMESTAMP WITH TIME ZONE;
    v_new_months INTEGER;
    v_effective_base TIMESTAMP WITH TIME ZONE;
    v_day_utc TIMESTAMP WITH TIME ZONE := DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
    IF p_amount_cents <= 0 THEN
        RAISE EXCEPTION 'Invalid donation amount.';
    END IF;

    IF NOT v_is_service
       AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = (SELECT auth.uid()) AND role = 'keeper')
    THEN
        RAISE EXCEPTION 'Unauthorized: Only verified payment webhooks or Keepers may credit partner donation events.';
    END IF;

    v_tx_hash := encode(sha256(convert_to(COALESCE(p_tx_nonce, gen_random_uuid()::text), 'UTF8')), 'hex');

    SELECT dev_build_until, COALESCE(total_months_unlocked, 0)
    INTO v_cur_until, v_cur_months
    FROM public.profiles
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found';
    END IF;

    INSERT INTO public.donation_event_nonces (tx_hash, processed_at)
    VALUES (v_tx_hash, v_day_utc)
    ON CONFLICT (tx_hash) DO NOTHING;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'already_redeemed', true,
            'dev_build_until', v_cur_until,
            'months_added', 0,
            'donation_credit_cents', 0,
            'total_months_unlocked', v_cur_months
        );
    END IF;

    v_months_added := CASE
        WHEN p_amount_cents >= 500 THEN GREATEST(1, FLOOR(p_amount_cents / 500.0)::INTEGER)
        ELSE 0
    END;

    v_effective_base := DATE_TRUNC('day', GREATEST(COALESCE(v_cur_until, NOW()), COALESCE(p_base_until, NOW()), NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    IF v_months_added > 0 THEN
        v_new_until := v_effective_base + (v_months_added * INTERVAL '30 days') + INTERVAL '1 day' - INTERVAL '1 second';
        v_new_months := COALESCE(v_cur_months, 0) + v_months_added;
    ELSE
        v_new_until := COALESCE(v_cur_until, p_base_until);
        v_new_months := COALESCE(v_cur_months, 0);
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    UPDATE public.profiles
    SET dev_build_until = v_new_until,
        donation_credit_cents = 0,
        total_months_unlocked = v_new_months
    WHERE id = p_user_id;

    PERFORM set_config('sanctuary.internal_rpc', 'false', true);

    RETURN jsonb_build_object(
        'already_redeemed', false,
        'dev_build_until', v_new_until,
        'months_added', v_months_added,
        'donation_credit_cents', 0,
        'total_months_unlocked', v_new_months
    );
END;
$$;

REVOKE ALL ON FUNCTION public.register_partner_donation_event(UUID, INTEGER, TEXT, TIMESTAMP WITH TIME ZONE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_partner_donation_event(UUID, INTEGER, TEXT, TIMESTAMP WITH TIME ZONE) TO service_role;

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
    v_tx_hash TEXT;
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

    v_tx_hash := encode(sha256(convert_to(v_clean_nonce, 'UTF8')), 'hex');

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
    VALUES (v_tx_hash, v_day_utc)
    ON CONFLICT (tx_hash) DO NOTHING;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'already_recorded', true,
            'month_key', v_norm_month,
            'target_id', v_norm_target,
            'covered_cents', v_row.covered_cents,
            'stripe_fees_cents', v_row.stripe_fees_cents,
            'net_received_cents', v_row.net_received_cents
        );
    END IF;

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

-- 4. Runtime Secrets, Split-Custody Credentials & Atomic WebAuthn RPCs --------
CREATE OR REPLACE FUNCTION public.internal_get_runtime_secret(p_key TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;
    RETURN sanctuary_internal.read_runtime_secret(p_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_set_runtime_secret(p_key TEXT, p_value TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;
    PERFORM sanctuary_internal.write_runtime_secret(p_key, p_value);
END;
$$;

REVOKE ALL ON FUNCTION public.internal_get_runtime_secret(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_set_runtime_secret(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_get_runtime_secret(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_set_runtime_secret(TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.internal_upsert_spoke_credential(
    p_game_id UUID,
    p_envelope_ciphertext TEXT,
    p_key_version TEXT DEFAULT 'v1:master',
    p_credential_kind TEXT DEFAULT 'spoke_gateway',
    p_key_fingerprint TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_clean_env TEXT := btrim(COALESCE(p_envelope_ciphertext, ''));
    v_existing_vault_id UUID;
    v_new_vault_id UUID;
    v_secret_name TEXT := 'sanctuary_spoke:' || p_game_id::text;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    IF left(v_clean_env, 7) NOT IN ('enc:v1:', 'enc:v2:') THEN
        RAISE EXCEPTION 'Spoke credential must be sealed in an enc:v1 / enc:v2 envelope before DB storage';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('sanctuary_vault:' || v_secret_name));

    SELECT vault_secret_id INTO v_existing_vault_id
    FROM sanctuary_internal.spoke_credentials
    WHERE game_id = p_game_id;

    IF to_regnamespace('vault') IS NOT NULL THEN
        IF v_existing_vault_id IS NULL THEN
            EXECUTE 'SELECT id FROM vault.secrets WHERE name = $1 LIMIT 1'
            INTO v_existing_vault_id
            USING v_secret_name;
        END IF;

        IF v_existing_vault_id IS NOT NULL THEN
            EXECUTE 'SELECT vault.update_secret($1, $2, $3, $4)'
            USING v_existing_vault_id, v_clean_env, v_secret_name, 'Sanctuary OS Split-Custody Spoke Credential';
            v_new_vault_id := v_existing_vault_id;
        ELSE
            EXECUTE 'SELECT vault.create_secret($1, $2, $3)'
            INTO v_new_vault_id
            USING v_clean_env, v_secret_name, 'Sanctuary OS Split-Custody Spoke Credential';
        END IF;

        INSERT INTO sanctuary_internal.spoke_credentials (
            game_id, envelope_ciphertext, vault_secret_id, key_version, credential_kind, key_fingerprint, rotated_at, updated_at
        )
        VALUES (
            p_game_id,
            'vault_sealed',
            v_new_vault_id,
            COALESCE(NULLIF(btrim(p_key_version), ''), 'v1:master'),
            COALESCE(NULLIF(btrim(p_credential_kind), ''), 'spoke_gateway'),
            COALESCE(btrim(p_key_fingerprint), ''),
            NOW(),
            NOW()
        )
        ON CONFLICT (game_id) DO UPDATE
        SET envelope_ciphertext = 'vault_sealed',
            vault_secret_id = EXCLUDED.vault_secret_id,
            key_version = EXCLUDED.key_version,
            credential_kind = EXCLUDED.credential_kind,
            key_fingerprint = EXCLUDED.key_fingerprint,
            rotated_at = NOW(),
            updated_at = NOW();
    ELSE
        INSERT INTO sanctuary_internal.spoke_credentials (
            game_id, envelope_ciphertext, vault_secret_id, key_version, credential_kind, key_fingerprint, rotated_at, updated_at
        )
        VALUES (
            p_game_id,
            v_clean_env,
            NULL,
            COALESCE(NULLIF(btrim(p_key_version), ''), 'v1:master'),
            COALESCE(NULLIF(btrim(p_credential_kind), ''), 'spoke_gateway'),
            COALESCE(btrim(p_key_fingerprint), ''),
            NOW(),
            NOW()
        )
        ON CONFLICT (game_id) DO UPDATE
        SET envelope_ciphertext = EXCLUDED.envelope_ciphertext,
            vault_secret_id = NULL,
            key_version = EXCLUDED.key_version,
            credential_kind = EXCLUDED.credential_kind,
            key_fingerprint = EXCLUDED.key_fingerprint,
            rotated_at = NOW(),
            updated_at = NOW();
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_get_spoke_credential(p_game_id UUID)
RETURNS TABLE (
    envelope_ciphertext TEXT,
    key_version TEXT,
    credential_kind TEXT,
    key_fingerprint TEXT,
    rotated_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_rec RECORD;
    v_decrypted TEXT;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT sc.*
    INTO v_rec
    FROM sanctuary_internal.spoke_credentials sc
    WHERE sc.game_id = p_game_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    v_decrypted := v_rec.envelope_ciphertext;
    IF v_rec.vault_secret_id IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
        EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = $1'
        INTO v_decrypted
        USING v_rec.vault_secret_id;
    ELSIF v_decrypted = 'vault_sealed' THEN
        v_decrypted := NULL;
    END IF;

    IF COALESCE(v_decrypted, '') = '' THEN
        RETURN;
    END IF;

    envelope_ciphertext := v_decrypted;
    key_version := v_rec.key_version;
    credential_kind := v_rec.credential_kind;
    key_fingerprint := v_rec.key_fingerprint;
    rotated_at := v_rec.rotated_at;
    updated_at := v_rec.updated_at;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_list_spoke_credentials()
RETURNS TABLE (
    game_id UUID,
    envelope_ciphertext TEXT,
    key_version TEXT,
    credential_kind TEXT,
    key_fingerprint TEXT,
    rotated_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_rec RECORD;
    v_decrypted TEXT;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    FOR v_rec IN
        SELECT sc.*
        FROM sanctuary_internal.spoke_credentials sc
        ORDER BY sc.game_id
    LOOP
        v_decrypted := v_rec.envelope_ciphertext;
        IF v_rec.vault_secret_id IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
            EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = $1'
            INTO v_decrypted
            USING v_rec.vault_secret_id;
        ELSIF v_decrypted = 'vault_sealed' THEN
            v_decrypted := NULL;
        END IF;

        IF COALESCE(v_decrypted, '') <> '' THEN
            game_id := v_rec.game_id;
            envelope_ciphertext := v_decrypted;
            key_version := v_rec.key_version;
            credential_kind := v_rec.credential_kind;
            key_fingerprint := v_rec.key_fingerprint;
            rotated_at := v_rec.rotated_at;
            updated_at := v_rec.updated_at;
            RETURN NEXT;
        END IF;
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_delete_spoke_credential(p_game_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('sanctuary_vault:sanctuary_spoke:' || p_game_id::text));

    DELETE FROM sanctuary_internal.spoke_credentials WHERE game_id = p_game_id;
END;
$$;

REVOKE ALL ON FUNCTION public.internal_upsert_spoke_credential(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_get_spoke_credential(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_list_spoke_credentials() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_delete_spoke_credential(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_upsert_spoke_credential(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_get_spoke_credential(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_list_spoke_credentials() TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_delete_spoke_credential(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.internal_get_webauthn_challenge(p_challenge_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT jsonb_build_object(
        'id', id,
        'user_id', user_id,
        'challenge_type', challenge_type,
        'session_data', session_data,
        'created_at', created_at,
        'expires_at', expires_at
    )
    INTO v_result
    FROM auth.webauthn_challenges
    WHERE id = p_challenge_id;

    RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_get_webauthn_credential(p_credential_id_b64 TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT jsonb_build_object(
        'id', id,
        'user_id', user_id,
        'credential_id_b64', encode(credential_id, 'base64'),
        'public_key_b64', encode(public_key, 'base64'),
        'attestation_type', attestation_type,
        'aaguid', aaguid,
        'sign_count', sign_count,
        'transports', transports,
        'backup_eligible', backup_eligible,
        'backed_up', backed_up,
        'friendly_name', friendly_name,
        'created_at', created_at,
        'updated_at', updated_at,
        'last_used_at', last_used_at
    )
    INTO v_result
    FROM auth.webauthn_credentials
    WHERE credential_id = decode(p_credential_id_b64, 'base64')
    LIMIT 1;

    RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_complete_webauthn_authentication(
    p_challenge_id UUID,
    p_cred_row_id UUID,
    p_sign_count BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    DELETE FROM auth.webauthn_challenges
    WHERE id = p_challenge_id
      AND (expires_at IS NULL OR expires_at > NOW());
    IF NOT FOUND THEN
        RAISE EXCEPTION 'WebAuthn challenge expired or already consumed';
    END IF;

    UPDATE auth.webauthn_credentials
    SET sign_count = GREATEST(COALESCE(sign_count, 0), COALESCE(p_sign_count, 0)),
        last_used_at = NOW(),
        updated_at = NOW()
    WHERE id = p_cred_row_id
    RETURNING jsonb_build_object(
        'id', id,
        'user_id', user_id,
        'friendly_name', friendly_name,
        'created_at', created_at,
        'updated_at', updated_at,
        'last_used_at', last_used_at
    ) INTO v_result;

    RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.internal_complete_webauthn_registration(
    p_challenge_id UUID,
    p_user_id UUID,
    p_credential_id_b64 TEXT,
    p_public_key_b64 TEXT,
    p_attestation_type TEXT,
    p_aaguid UUID,
    p_sign_count BIGINT,
    p_transports JSONB,
    p_backup_eligible BOOLEAN,
    p_backed_up BOOLEAN,
    p_friendly_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    DELETE FROM auth.webauthn_challenges
    WHERE id = p_challenge_id
      AND (expires_at IS NULL OR expires_at > NOW());
    IF NOT FOUND THEN
        RAISE EXCEPTION 'WebAuthn challenge expired or already consumed';
    END IF;

    INSERT INTO auth.webauthn_credentials (
        id,
        user_id,
        credential_id,
        public_key,
        attestation_type,
        aaguid,
        sign_count,
        transports,
        backup_eligible,
        backed_up,
        friendly_name,
        created_at,
        updated_at
    ) VALUES (
        gen_random_uuid(),
        p_user_id,
        decode(p_credential_id_b64, 'base64'),
        decode(p_public_key_b64, 'base64'),
        COALESCE(NULLIF(p_attestation_type, ''), 'none'),
        p_aaguid,
        COALESCE(p_sign_count, 0),
        COALESCE(p_transports, '["internal", "hybrid"]'::jsonb),
        COALESCE(p_backup_eligible, false),
        COALESCE(p_backed_up, false),
        COALESCE(NULLIF(p_friendly_name, ''), 'FIDO2 Passkey'),
        NOW(),
        NOW()
    )
    RETURNING jsonb_build_object(
        'id', id,
        'user_id', user_id,
        'friendly_name', friendly_name,
        'created_at', created_at,
        'updated_at', updated_at
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.internal_get_webauthn_challenge(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_get_webauthn_credential(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_complete_webauthn_authentication(UUID, UUID, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_complete_webauthn_registration(UUID, UUID, TEXT, TEXT, TEXT, UUID, BIGINT, JSONB, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.internal_get_webauthn_challenge(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_get_webauthn_credential(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_complete_webauthn_authentication(UUID, UUID, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_complete_webauthn_registration(UUID, UUID, TEXT, TEXT, TEXT, UUID, BIGINT, JSONB, BOOLEAN, BOOLEAN, TEXT) TO service_role;

-- 5. Web Push Endpoint Race Fix & Blinded Email Advisory Lock -----------------
CREATE OR REPLACE FUNCTION public.upsert_pwa_push_subscription(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_endpoint TEXT := btrim(COALESCE(p_payload->>'endpoint', ''));
    v_p256dh TEXT := btrim(COALESCE(p_payload->>'p256dh', ''));
    v_auth TEXT := btrim(COALESCE(p_payload->>'auth', ''));
    v_user_hash TEXT := NULLIF(btrim(COALESCE(p_payload->>'user_hash', '')), '');
    v_existing_hash TEXT;
    v_spokes TEXT[];
BEGIN
    IF v_endpoint !~* '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|push\.opera\.com)/'
       OR length(v_p256dh) < 16
       OR length(v_auth) < 8 THEN
        RAISE EXCEPTION 'Invalid Web Push subscription payload';
    END IF;

    SELECT user_hash INTO v_existing_hash
    FROM public.pwa_push_subscriptions
    WHERE endpoint = v_endpoint
    FOR UPDATE;

    IF FOUND AND v_existing_hash IS NOT NULL AND v_user_hash IS NOT NULL AND v_existing_hash IS DISTINCT FROM v_user_hash THEN
        RAISE EXCEPTION 'Forbidden: Push endpoint is bound to another blinded user hash';
    END IF;

    IF jsonb_typeof(p_payload->'subscribed_spokes') = 'array' THEN
        SELECT COALESCE(array_agg(elem), ARRAY[]::TEXT[])
        INTO v_spokes
        FROM jsonb_array_elements_text(p_payload->'subscribed_spokes') AS elem;
    ELSE
        v_spokes := ARRAY['global']::TEXT[];
    END IF;

    INSERT INTO public.pwa_push_subscriptions (
        endpoint,
        p256dh,
        auth,
        user_id,
        user_hash,
        handshake_token,
        staging_token,
        companion_token,
        device_label,
        subscribed_spokes,
        prefs,
        updated_at
    ) VALUES (
        v_endpoint,
        v_p256dh,
        v_auth,
        NULL,
        v_user_hash,
        NULLIF(btrim(COALESCE(p_payload->>'handshake_token', '')), ''),
        NULLIF(btrim(COALESCE(p_payload->>'staging_token', '')), ''),
        NULLIF(btrim(COALESCE(p_payload->>'companion_token', '')), ''),
        NULL,
        v_spokes,
        COALESCE(p_payload->'prefs', '{}'::jsonb),
        NOW()
    )
    ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_id = NULL,
        user_hash = COALESCE(EXCLUDED.user_hash, public.pwa_push_subscriptions.user_hash),
        handshake_token = EXCLUDED.handshake_token,
        staging_token = EXCLUDED.staging_token,
        companion_token = EXCLUDED.companion_token,
        device_label = NULL,
        subscribed_spokes = EXCLUDED.subscribed_spokes,
        prefs = EXCLUDED.prefs,
        updated_at = NOW()
    WHERE public.pwa_push_subscriptions.user_hash IS NULL
       OR (
           EXCLUDED.user_hash IS NOT NULL
           AND public.pwa_push_subscriptions.user_hash = EXCLUDED.user_hash
       );

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Forbidden: Push endpoint is bound to another blinded user hash';
    END IF;

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_pwa_push_subscription(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_pwa_push_subscription(JSONB) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sanctuary_update_own_credentials(
    p_current_password TEXT,
    p_current_zk_password TEXT DEFAULT NULL,
    p_new_email TEXT DEFAULT NULL,
    p_new_password TEXT DEFAULT NULL,
    p_metadata_patch JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_enc_pw TEXT;
    v_current_email TEXT;
    v_clean_email TEXT;
    v_updated_meta JSONB;
    v_safe_patch JSONB := '{}'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb)
    INTO v_safe_patch
    FROM jsonb_each(COALESCE(p_metadata_patch, '{}'::jsonb)) AS e(k, v)
    WHERE k IN (
        'username',
        'zk_password_v1',
        'zk_password_v2',
        'zk_recovery_salt',
        'zk_recovery_verifier',
        'blinded_email_enabled',
        'sanctuary_security_policy',
        'email'
    );

    SELECT encrypted_password, email, COALESCE(raw_user_meta_data, '{}'::jsonb)
    INTO v_enc_pw, v_current_email, v_updated_meta
    FROM auth.users
    WHERE id = v_uid
    FOR UPDATE;

    IF v_enc_pw IS NULL THEN
        RAISE EXCEPTION 'Account record not found';
    END IF;

    IF NOT (
        (p_current_password IS NOT NULL AND p_current_password <> '' AND v_enc_pw = extensions.crypt(p_current_password, v_enc_pw))
        OR
        (p_current_zk_password IS NOT NULL AND p_current_zk_password <> '' AND v_enc_pw = extensions.crypt(p_current_zk_password, v_enc_pw))
    ) THEN
        RAISE EXCEPTION 'Current password verification failed.';
    END IF;

    IF p_new_email IS NOT NULL AND btrim(p_new_email) <> '' THEN
        v_clean_email := lower(btrim(p_new_email));
        IF v_clean_email NOT LIKE 'zk-%@blind.%' THEN
            RAISE EXCEPTION 'Zero-PII Policy: Plaintext email storage is prohibited. Supply a blinded zk-*@blind.* alias.';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtext('sanctuary_blind_email:' || v_clean_email));
        IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_clean_email AND id <> v_uid) THEN
            RAISE EXCEPTION 'That email or blind alias is already registered to another account.';
        END IF;

        v_updated_meta := (v_updated_meta - 'email') || (v_safe_patch - 'email') || jsonb_build_object('blinded_email_enabled', true);

        UPDATE auth.users
        SET email = v_clean_email,
            email_change = '',
            email_change_token_new = '',
            email_change_token_current = '',
            email_change_confirm_status = 0,
            email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
            raw_user_meta_data = v_updated_meta,
            updated_at = NOW()
        WHERE id = v_uid;

        UPDATE auth.identities
        SET identity_data = (COALESCE(identity_data, '{}'::jsonb) - 'email') || jsonb_build_object('email', v_clean_email),
            updated_at = NOW()
        WHERE user_id = v_uid AND provider = 'email';
    ELSIF v_safe_patch <> '{}'::jsonb THEN
        v_updated_meta := (v_updated_meta - 'email') || (v_safe_patch - 'email');
        UPDATE auth.users
        SET raw_user_meta_data = v_updated_meta,
            updated_at = NOW()
        WHERE id = v_uid;
    END IF;

    IF p_new_password IS NOT NULL AND length(p_new_password) >= 8 THEN
        UPDATE auth.users
        SET encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
            updated_at = NOW()
        WHERE id = v_uid;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'email', COALESCE(v_clean_email, v_current_email),
        'user_metadata', v_updated_meta
    );
END;
$$;

REVOKE ALL ON FUNCTION public.sanctuary_update_own_credentials(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctuary_update_own_credentials(TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) TO anon, authenticated, service_role;

-- 6. Fail-Closed Donation Config & Keeper Ticket Guards + Staging RLS ---------
CREATE OR REPLACE FUNCTION sanctuary_internal.protect_spoke_donation_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        IF TG_OP = 'INSERT' THEN
            NEW.donation_url := NULL;
            NEW.payment_processor := 'STRIPE';
        ELSIF TG_OP = 'UPDATE' THEN
            NEW.donation_url := OLD.donation_url;
            NEW.payment_processor := OLD.payment_processor;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.protect_spoke_donation_fields() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sanctuary_internal.protect_spoke_donation_broadcasts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        IF TG_OP = 'DELETE' THEN
            IF OLD.category = 'SpokeDonationConfig' THEN
                RAISE EXCEPTION 'Forbidden: Spoke donation configuration is isolated to the Spoke Wayfinder';
            END IF;
            RETURN OLD;
        ELSIF NEW.category = 'SpokeDonationConfig' OR (TG_OP = 'UPDATE' AND OLD.category = 'SpokeDonationConfig') THEN
            RAISE EXCEPTION 'Forbidden: Spoke donation configuration is isolated to the Spoke Wayfinder';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.protect_spoke_donation_broadcasts() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sanctuary_internal.guard_keeper_ticket_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
       OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin', 'service_role')
       OR sanctuary_internal.is_hub_staff() THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.author_id IS NOT NULL AND NEW.author_id IS DISTINCT FROM (SELECT auth.uid()) THEN
            RAISE EXCEPTION 'Forbidden: Tickets can only be filed under your own author_id';
        END IF;
        NEW.assigned_to := NULL;
        NEW.specialist_ids := '{}'::uuid[];
        NEW.escalated_scope := NULL;
        IF upper(COALESCE(NEW.status, 'NEW')) NOT IN ('NEW', 'OPEN') THEN
            NEW.status := 'NEW';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.author_id IS DISTINCT FROM OLD.author_id THEN
        RAISE EXCEPTION 'Forbidden: Only Keepers Core Staff can reassign ticket author_id';
    END IF;
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Forbidden: Only Keepers Core Staff can modify ticket assigned_to';
    END IF;
    IF NEW.specialist_ids IS DISTINCT FROM OLD.specialist_ids THEN
        RAISE EXCEPTION 'Forbidden: Only Keepers Core Staff can modify ticket specialist_ids';
    END IF;
    IF NEW.escalated_scope IS DISTINCT FROM OLD.escalated_scope THEN
        RAISE EXCEPTION 'Forbidden: Only Keepers Core Staff can modify ticket escalated_scope';
    END IF;
    IF NEW.ticket_type IS DISTINCT FROM OLD.ticket_type THEN
        RAISE EXCEPTION 'Forbidden: Only Keepers Core Staff can change ticket_type';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF OLD.author_id = (SELECT auth.uid())
           AND upper(COALESCE(NEW.status, '')) = 'CLOSED' THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Forbidden: Only Keepers Core Staff can modify ticket status';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.guard_keeper_ticket_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_keeper_ticket_columns ON public.keeper_tickets;
CREATE TRIGGER trg_guard_keeper_ticket_columns
    BEFORE INSERT OR UPDATE ON public.keeper_tickets
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_keeper_ticket_columns();

DROP POLICY IF EXISTS "hub_staging_queue_update" ON public.citizen_staging_queue;
CREATE POLICY "hub_staging_queue_update" ON public.citizen_staging_queue
    FOR UPDATE TO authenticated
    USING (
        length(user_token) >= 16
        AND owner_tag = (SELECT sanctuary_internal.current_staging_owner_tag())
    )
    WITH CHECK (
        length(user_token) >= 16
        AND length(encrypted_payload) <= 10485760
        AND owner_tag = (SELECT sanctuary_internal.current_staging_owner_tag())
    );

-- 7. Erasure & Retention Watchdog Fail-Closed Service-Role Checks -------------
CREATE OR REPLACE FUNCTION public.internal_purge_erased_citizen_traces(
    p_user_id UUID,
    p_username TEXT DEFAULT NULL,
    p_keep_security_tombstone BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_tickets_scrubbed INTEGER := 0;
    v_audit_scrubbed INTEGER := 0;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    DELETE FROM public.user_encrypted_keyrings WHERE user_id = p_user_id;
    DELETE FROM public.pwa_push_subscriptions WHERE user_id = p_user_id;
    DELETE FROM public.keeper_dispatch_poll_votes WHERE user_id = p_user_id;
    DELETE FROM public.dispatch_poll_votes WHERE user_id = p_user_id;

    DELETE FROM public.keeper_tickets
    WHERE author_id = p_user_id
      AND COALESCE(ticket_type, '') NOT ILIKE '%DMCA%'
      AND COALESCE(ticket_type, '') NOT ILIKE '%Legal%';

    UPDATE public.keeper_tickets
    SET author_id = NULL
    WHERE author_id = p_user_id;
    GET DIAGNOSTICS v_tickets_scrubbed = ROW_COUNT;

    UPDATE public.keeper_ticket_internal_notes
    SET author_id = NULL,
        author_label = '[ERASED]'
    WHERE author_id = p_user_id;

    UPDATE public.keeper_email_dispatches
    SET sender_user_id = NULL
    WHERE sender_user_id = p_user_id;

    UPDATE public.dmca_compliance_notices
    SET submitter_user_id = NULL
    WHERE submitter_user_id = p_user_id;

    IF NOT p_keep_security_tombstone THEN
        UPDATE public.dmca_compliance_notices
        SET affected_user_id = NULL
        WHERE affected_user_id = p_user_id;
    END IF;

    PERFORM set_config('sanctuary.allow_audit_prune', 'true', true);
    UPDATE public.audit_logs
    SET actor_id = NULL,
        target_name = CASE
            WHEN p_username IS NOT NULL AND btrim(p_username) <> '' AND lower(COALESCE(target_name, '')) = lower(btrim(p_username))
            THEN '[ERASED_CITIZEN]'
            ELSE target_name
        END
    WHERE actor_id = p_user_id
       OR (p_username IS NOT NULL AND btrim(p_username) <> '' AND lower(COALESCE(target_name, '')) = lower(btrim(p_username)));
    GET DIAGNOSTICS v_audit_scrubbed = ROW_COUNT;
    PERFORM set_config('sanctuary.allow_audit_prune', 'false', true);

    RETURN jsonb_build_object(
        'ok', true,
        'tickets_scrubbed', v_tickets_scrubbed,
        'audit_rows_anonymized', v_audit_scrubbed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.internal_purge_erased_citizen_traces(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_purge_erased_citizen_traces(UUID, TEXT, BOOLEAN) TO service_role;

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
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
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

-- 8. Register Spoke Release v19 & Hub Migration v14 ---------------------------
INSERT INTO public.spoke_schema_releases (
    version, migration_name, title, summary, changes, priority, published_at,
    warning_after_days, strike_after_days, skip_warning_step, is_active
) VALUES (
    19,
    '0019_concurrency_and_privilege_hardening',
    'Concurrency & Privilege Hardening',
    'Hardens Founding Wayfinder bootstrap, WebAuthn single-use challenge consumption, Ed25519 severed-Creator relink attestation, bulk ingestion ownership clamps, and column-level privilege guards.',
    '["Serializes Founding Wayfinder bootstrap under an advisory lock with duplicate-username resilience and role-clobber protection.", "Consumes WebAuthn challenges atomically before touching credentials to block replay races.", "Verifies detached Ed25519 attestation signatures in-database for severed-Creator relinks and restricts bulk catalog ingestion to owned Creator profiles.", "Attaches column-level BEFORE INSERT OR UPDATE privilege guards on catalog, ticket, and application tables, removes DDL from STABLE inspectors, and tightens staging/ledger RLS."]'::jsonb,
    'high',
    '2026-12-25T00:00:00Z',
    14,
    30,
    false,
    true
)
ON CONFLICT (version) DO NOTHING;

INSERT INTO public.schema_migrations (version, name) VALUES
    (14, '0014_concurrency_and_auth_role_hardening')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
