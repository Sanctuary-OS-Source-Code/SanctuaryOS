-- ============================================================================
-- SANCTUARY OS - SPOKE MIGRATION v19 (0019_concurrency_and_privilege_hardening.sql)
-- Concurrency, Cryptographic Relink Attestation & Privilege Hardening:
-- 1. Serializes Founding Wayfinder bootstrap under `pg_advisory_xact_lock`,
--    preserves `wayfinder` role across GoTrue `supabase_auth_admin` via
--    `sanctuary.internal_rpc`, retries duplicate usernames on `unique_violation`,
--    and unconditionally clamps direct unprivileged `profiles` INSERTs to `citizen`.
-- 2. Atomically consumes WebAuthn challenges at the top of authentication and
--    registration RPCs before touching `auth.webauthn_credentials`.
-- 3. Hardens the 15-minute autonomous watchdog with non-blocking advisory lock,
--    atomic Vault-safe sweep-slot UPSERT, and `FOR UPDATE SKIP LOCKED` on both
--    500-row TAKE IT DOWN statutory hold loops.
-- 4. Closes the Web Push endpoint first-insert race & NULL-hash unbind vector,
--    adds DNA-hash compliance flagging advisory lock, atomic donation nonce dedup,
--    and advisory locks around Vault secret writes and blinded-email updates.
-- 5. Replaces `relink_orphaned_severed_mason_profile` with the 6-argument RPC
--    requiring in-database `pgsodium.crypto_sign_verify_detached` over
--    `SANCTUARY-KEY-ATTEST-V1:` for `ed25519_lineage` and `ma.status = 'approved'`
--    for `verified_application`.
-- 6. Locks down `bulk_ingest_vault_mods` (`owns_verified_mason`, batch <= 500,
--    `compliance_tier := 0`, cross-Creator slug/hash conflict guards).
-- 7. Removes `ALTER TABLE` DDL from `STABLE` `validate_spoke_application_readiness()`
--    and `inspect_spoke_database_health()`.
-- 8. Attaches column-level `BEFORE INSERT OR UPDATE` privilege guards on tickets,
--    catalog tables (`mods`, `collections`, `nexus_assets`, `blueprints`), and
--    application tables (`mason_applications`, `spoke_staff_applications`),
--    tightens `spoke_monthly_donation_ledgers_select` and `spoke_staging_queue_update`,
--    validates counter-shard target existence, and adds explicit `REVOKE ... FROM PUBLIC`.
-- ============================================================================

-- 0. Ensure additive catalog compliance columns exist before attaching guards --
ALTER TABLE IF EXISTS public.nexus_assets
    ADD COLUMN IF NOT EXISTS compliance_tier INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;

-- 1. Runtime Secret Vault Advisory Lock & Internal Function REVOKEs -----------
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
            USING v_existing_vault_id, v_clean, v_secret_name, 'Sanctuary OS Spoke runtime secret';
            v_new_vault_id := v_existing_vault_id;
        ELSE
            EXECUTE 'SELECT vault.create_secret($1, $2, $3)'
            INTO v_new_vault_id
            USING v_clean, v_secret_name, 'Sanctuary OS Spoke runtime secret';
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

-- 2. Severed Creator Relink with In-Database Ed25519 Signature Verification ---
DROP FUNCTION IF EXISTS public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.relink_orphaned_severed_mason_profile(
    p_mason_id UUID,
    p_target_user_id UUID DEFAULT NULL,
    p_proof_mode TEXT DEFAULT 'wayfinder_attestation',
    p_signing_pubkey_b64 TEXT DEFAULT NULL,
    p_override_note TEXT DEFAULT NULL,
    p_attestation_sig_b64 TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal, extensions, pg_temp
AS $$
DECLARE
    v_caller_uid UUID := (SELECT auth.uid());
    v_is_privileged BOOLEAN := (
        sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'oversight', 'admin')
        OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role')
    );
    v_target_uid UUID := COALESCE(p_target_user_id, v_caller_uid);
    v_mason public.masons%ROWTYPE;
    v_legacy_uid UUID;
    v_legacy_prof public.profiles%ROWTYPE;
    v_target_prof public.profiles%ROWTYPE;
    v_has_legacy_prof BOOLEAN := false;
    v_clean_mode TEXT := lower(btrim(COALESCE(p_proof_mode, 'wayfinder_attestation')));
    v_clean_pubkey TEXT := btrim(COALESCE(p_signing_pubkey_b64, ''));
    v_clean_sig TEXT := btrim(COALESCE(p_attestation_sig_b64, ''));
    v_clean_note TEXT := left(btrim(COALESCE(p_override_note, '')), 500);
    v_norm_pub TEXT;
    v_norm_sig TEXT;
    v_pub_bytes BYTEA;
    v_sig_bytes BYTEA;
    v_sig_ok BOOLEAN := false;
    v_verified_app_exists BOOLEAN := false;
    v_matching_key_exists BOOLEAN := false;
    v_ed25519_verified BOOLEAN := false;
BEGIN
    IF v_target_uid IS NULL OR p_mason_id IS NULL THEN
        RAISE EXCEPTION 'Authenticated target profile and mason_id are required.';
    END IF;

    IF NOT v_is_privileged AND v_caller_uid IS DISTINCT FROM v_target_uid THEN
        RAISE EXCEPTION 'Forbidden: Cannot relink an orphaned Creator profile onto another user.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM sanctuary_internal.spoke_gateway_tokens
        WHERE is_active = true AND (expires_at IS NULL OR expires_at > NOW())
    ) AND NOT v_is_privileged THEN
        RAISE EXCEPTION 'Forbidden: Severed Creator fallback relink is only active on standalone or severed Spokes.';
    END IF;

    SELECT * INTO v_mason FROM public.masons WHERE id = p_mason_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target Creator profile not found.';
    END IF;

    v_legacy_uid := v_mason.profile_id;
    IF v_legacy_uid IS NOT NULL AND v_legacy_uid = v_target_uid THEN
        RETURN jsonb_build_object('ok', true, 'already_linked', true, 'mason_id', p_mason_id, 'profile_id', v_target_uid);
    END IF;

    IF v_legacy_uid IS NOT NULL AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_legacy_uid) THEN
        RAISE EXCEPTION 'Forbidden: Target Creator profile is bound to an active local authentication account.';
    END IF;

    SELECT * INTO v_target_prof FROM public.profiles WHERE id = v_target_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active Spoke profile not found.';
    END IF;

    IF COALESCE(v_target_prof.is_banned, false) OR COALESCE(v_target_prof.cloud_publishing_revoked, false) THEN
        RAISE EXCEPTION 'Forbidden: Restricted accounts cannot claim Creator profiles.';
    END IF;

    IF NOT v_is_privileged THEN
        IF v_clean_mode = 'ed25519_lineage' THEN
            IF v_clean_pubkey = '' OR v_clean_sig = '' THEN
                RAISE EXCEPTION 'Ed25519 lineage relink requires both p_signing_pubkey_b64 and p_attestation_sig_b64.';
            END IF;

            SELECT EXISTS (
                SELECT 1
                FROM public.mason_signing_keys k
                WHERE k.mason_id = p_mason_id
                  AND k.public_key_b64 = v_clean_pubkey
                  AND COALESCE(k.key_algorithm, 'ed25519') = 'ed25519'
                  AND k.revoked_at IS NULL
            ) OR EXISTS (
                SELECT 1
                FROM public.mods m
                WHERE m.mason_id = p_mason_id
                  AND m.lineage_root_pubkey = v_clean_pubkey
                  AND COALESCE(m.lineage_root_algorithm, 'ed25519') = 'ed25519'
            )
            INTO v_matching_key_exists;

            IF NOT v_matching_key_exists THEN
                RAISE EXCEPTION 'Provided Ed25519 public key is not an active lineage key for this Creator profile.';
            END IF;

            IF to_regnamespace('pgsodium') IS NULL THEN
                RAISE EXCEPTION 'Cryptographic Ed25519 verification unavailable: pgsodium extension is required.';
            END IF;

            BEGIN
                v_norm_pub := regexp_replace(translate(v_clean_pubkey, '-_', '+/'), '=+$', '');
                v_norm_pub := v_norm_pub || repeat('=', (4 - (length(v_norm_pub) % 4)) % 4);
                v_pub_bytes := decode(v_norm_pub, 'base64');

                v_norm_sig := regexp_replace(translate(v_clean_sig, '-_', '+/'), '=+$', '');
                v_norm_sig := v_norm_sig || repeat('=', (4 - (length(v_norm_sig) % 4)) % 4);
                v_sig_bytes := decode(v_norm_sig, 'base64');
            EXCEPTION WHEN OTHERS THEN
                RAISE EXCEPTION 'Malformed Base64/Base64URL Ed25519 public key or attestation signature.';
            END;

            IF v_pub_bytes IS NULL OR octet_length(v_pub_bytes) <> 32
               OR v_sig_bytes IS NULL OR octet_length(v_sig_bytes) <> 64 THEN
                RAISE EXCEPTION 'Invalid Ed25519 key or signature byte length (expected 32-byte key and 64-byte signature).';
            END IF;

            BEGIN
                EXECUTE 'SELECT pgsodium.crypto_sign_verify_detached($1, $2, $3)'
                INTO v_sig_ok
                USING v_sig_bytes,
                      convert_to(
                          'SANCTUARY-KEY-ATTEST-V1:' || lower(p_mason_id::text) || ':' || lower(v_target_uid::text) || ':' || v_clean_pubkey,
                          'UTF8'
                      ),
                      v_pub_bytes;
            EXCEPTION WHEN OTHERS THEN
                v_sig_ok := false;
            END;

            IF NOT COALESCE(v_sig_ok, false) THEN
                RAISE EXCEPTION 'Ed25519 proof-of-possession attestation signature verification failed.';
            END IF;

            v_ed25519_verified := true;
        ELSIF v_clean_mode IN ('verified_application', 'manifest_or_repo') THEN
            SELECT EXISTS (
                SELECT 1
                FROM public.mason_applications ma
                WHERE ma.applicant_profile_id = v_target_uid
                  AND ma.target_mason_id = p_mason_id
                  AND ma.status = 'approved'
                  AND ma.proof_check_status = 'verified'
            )
            INTO v_verified_app_exists;
        END IF;

        IF NOT v_verified_app_exists AND NOT v_ed25519_verified THEN
            RAISE EXCEPTION 'Self-service severed Creator relink requires a verified Ed25519 lineage key signature or an Oversight-approved Creator application.';
        END IF;
    END IF;

    PERFORM set_config('sanctuary.allow_profile_relink', 'true', true);

    IF v_legacy_uid IS NOT NULL THEN
        SELECT * INTO v_legacy_prof FROM public.profiles WHERE id = v_legacy_uid FOR UPDATE;
        v_has_legacy_prof := FOUND;

        IF v_has_legacy_prof AND (COALESCE(v_legacy_prof.is_banned, false) OR COALESCE(v_legacy_prof.cloud_publishing_revoked, false)) THEN
            PERFORM set_config('sanctuary.allow_profile_relink', 'false', true);
            RAISE EXCEPTION 'Forbidden: Orphaned Creator profile carries an active statutory or security restriction.';
        END IF;

        IF to_regclass('public.mason_signing_keys') IS NOT NULL THEN
            UPDATE public.mason_signing_keys SET profile_id = v_target_uid WHERE mason_id = p_mason_id OR profile_id = v_legacy_uid;
        END IF;
        UPDATE public.mods SET last_updated_by = v_target_uid WHERE last_updated_by = v_legacy_uid;
        UPDATE public.blueprints SET mason_id = v_target_uid WHERE mason_id::text = v_legacy_uid::text;
        UPDATE public.nexus_assets SET author_id = v_target_uid WHERE author_id = v_legacy_uid;
        DELETE FROM sanctuary_internal.spoke_relink_commitments WHERE profile_id = v_legacy_uid;
    END IF;

    UPDATE public.masons
    SET profile_id = v_target_uid,
        is_verified = true
    WHERE id = p_mason_id;

    UPDATE public.profiles
    SET role = CASE
            WHEN lower(COALESCE(role, 'citizen')) IN ('wayfinder', 'admin', 'oversight', 'senior_architect', 'architect') THEN role
            ELSE 'mason'
        END,
        dmca_strike_count = GREATEST(
            COALESCE(v_target_prof.dmca_strike_count, 0),
            CASE WHEN v_has_legacy_prof THEN COALESCE(v_legacy_prof.dmca_strike_count, 0) ELSE 0 END
        ),
        cloud_publishing_revoked = COALESCE(v_target_prof.cloud_publishing_revoked, false)
            OR (CASE WHEN v_has_legacy_prof THEN COALESCE(v_legacy_prof.cloud_publishing_revoked, false) ELSE false END)
    WHERE id = v_target_uid;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Severed Orphaned Creator Profile Relinked',
        'masons',
        v_mason.name,
        NULL,
        'Verified orphaned Creator relink (' || v_clean_mode || CASE WHEN v_clean_note <> '' THEN ': ' || v_clean_note ELSE '' END || ')'
    );

    PERFORM set_config('sanctuary.allow_profile_relink', 'false', true);

    RETURN jsonb_build_object(
        'ok', true,
        'mason_id', p_mason_id,
        'mason_name', v_mason.name,
        'profile_id', v_target_uid,
        'previous_profile_id', v_legacy_uid
    );
END;
$$;

REVOKE ALL ON FUNCTION public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- 3. Autonomous Statutory Watchdog Concurrency & FOR UPDATE SKIP LOCKED -------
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
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
    v_notice RECORD;
    v_ident TEXT;
BEGIN
    IF NOT COALESCE(p_force, false) AND NOT pg_try_advisory_xact_lock(hashtext('sanctuary_spoke_watchdog_sweep')) THEN
        RETURN jsonb_build_object(
            'ok', true,
            'skipped_throttled', true,
            'reason', 'concurrent_sweep_in_progress'
        );
    END IF;

    IF to_regclass('sanctuary_internal.runtime_secrets') IS NOT NULL THEN
        INSERT INTO sanctuary_internal.runtime_secrets AS rs (key, value, vault_secret_id, updated_at)
        VALUES ('last_spoke_watchdog_sweep_epoch', v_now_epoch::TEXT, NULL, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            vault_secret_id = NULL,
            updated_at = NOW()
        WHERE COALESCE(p_force, false)
           OR rs.value !~ '^[0-9]+$'
           OR (v_now_epoch - rs.value::BIGINT) >= 900
        RETURNING rs.value::BIGINT INTO v_last_epoch;

        IF NOT FOUND THEN
            SELECT CASE WHEN value ~ '^[0-9]+$' THEN value::BIGINT ELSE 0 END
            INTO v_last_epoch
            FROM sanctuary_internal.runtime_secrets
            WHERE key = 'last_spoke_watchdog_sweep_epoch';

            RETURN jsonb_build_object(
                'ok', true,
                'skipped_throttled', true,
                'last_sweep_epoch', COALESCE(v_last_epoch, 0)
            );
        END IF;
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

    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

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
            FOR UPDATE SKIP LOCKED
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
                    FOR UPDATE SKIP LOCKED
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

    PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);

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

-- 4. Founding Wayfinder Advisory Lock & Profile Insert Role Clamp -------------
CREATE OR REPLACE FUNCTION sanctuary_internal.handle_new_spoke_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_username TEXT := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'username'), ''), 'Citizen_' || left(NEW.id::text, 6));
    v_role TEXT := 'citizen';
    v_relink_token TEXT := btrim(COALESCE(NEW.raw_user_meta_data->>'relink_token', ''));
    v_clean_token TEXT;
    v_legacy_uuid_text TEXT;
    v_claim_secret TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('sanctuary_founding_wayfinder'));

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE lower(COALESCE(role, '')) IN ('wayfinder', 'admin')
    )
    AND NOT EXISTS (
        SELECT 1
        FROM sanctuary_internal.spoke_gateway_tokens
    )
    AND NOT EXISTS (
        SELECT 1
        FROM sanctuary_internal.spoke_relink_commitments
    ) THEN
        v_role := 'wayfinder';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_username) AND id <> NEW.id) THEN
        v_username := v_username || '_' || left(NEW.id::text, 4);
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', 'true', true);
    BEGIN
        INSERT INTO public.profiles (id, username, role, is_banned, is_comm_banned, created_at)
        VALUES (NEW.id, v_username, v_role, false, false, NOW())
        ON CONFLICT (id) DO NOTHING;
        PERFORM set_config('sanctuary.internal_rpc', 'false', true);
    EXCEPTION
        WHEN unique_violation THEN
            v_username := 'Citizen_' || left(replace(NEW.id::text, '-', ''), 10);
            INSERT INTO public.profiles (id, username, role, is_banned, is_comm_banned, created_at)
            VALUES (NEW.id, v_username, v_role, false, false, NOW())
            ON CONFLICT (id) DO NOTHING;
            PERFORM set_config('sanctuary.internal_rpc', 'false', true);
        WHEN OTHERS THEN
            PERFORM set_config('sanctuary.internal_rpc', 'false', true);
            RAISE;
    END;

    IF v_relink_token <> '' THEN
        v_clean_token := regexp_replace(v_relink_token, '^SRK1\.', '', 'i');
        v_legacy_uuid_text := split_part(v_clean_token, '.', 1);
        v_claim_secret := substring(v_clean_token FROM length(v_legacy_uuid_text) + 2);
        IF v_legacy_uuid_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           AND length(btrim(COALESCE(v_claim_secret, ''))) >= 32 THEN
            PERFORM sanctuary_internal.relink_spoke_profile_uuid(
                v_legacy_uuid_text::uuid,
                NEW.id,
                v_claim_secret
            );
        ELSE
            RAISE EXCEPTION 'Malformed Spoke Relink Token. Expected SRK1.<uuid>.<secret>';
        END IF;
    END IF;

    BEGIN
        PERFORM sanctuary_internal.execute_spoke_statutory_and_retention_watchdog(false);
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.handle_new_spoke_user() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sanctuary_internal.protect_spoke_profile_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_caller_role TEXT;
    v_uid UUID := (SELECT auth.uid());
    v_is_service BOOLEAN := (
        COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role')
    );
BEGIN
    IF sanctuary_internal.is_verified_hub_gateway()
       OR v_is_service
       OR COALESCE(current_setting('sanctuary.internal_rpc', true), '') = 'true'
       OR COALESCE(current_setting('sanctuary.allow_profile_relink', true), '') = 'true' THEN
        RETURN NEW;
    END IF;

    v_caller_role := sanctuary_internal.spoke_user_role();

    IF v_caller_role IN ('wayfinder', 'admin') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.role := 'citizen';
        NEW.role_scopes := NULL;
        NEW.is_banned := false;
        NEW.blacklist_reason := NULL;
        NEW.is_comm_banned := false;
        NEW.comm_blacklist_reason := NULL;
        NEW.dev_build_until := NULL;
        NEW.donation_credit_cents := 0;
        NEW.total_months_unlocked := 0;
        NEW.dmca_strike_count := 0;
        NEW.cloud_publishing_revoked := false;
        RETURN NEW;
    END IF;

    NEW.dev_build_until := OLD.dev_build_until;
    NEW.donation_credit_cents := OLD.donation_credit_cents;
    NEW.total_months_unlocked := OLD.total_months_unlocked;
    NEW.dmca_strike_count := OLD.dmca_strike_count;
    NEW.cloud_publishing_revoked := OLD.cloud_publishing_revoked;

    IF v_caller_role = 'oversight' THEN
        IF OLD.role IN ('wayfinder', 'admin', 'oversight') OR NEW.role IN ('wayfinder', 'admin', 'oversight') THEN
            NEW.role := OLD.role;
            NEW.role_scopes := OLD.role_scopes;
            NEW.is_banned := OLD.is_banned;
            NEW.blacklist_reason := OLD.blacklist_reason;
            NEW.is_comm_banned := OLD.is_comm_banned;
            NEW.comm_blacklist_reason := OLD.comm_blacklist_reason;
        END IF;
        RETURN NEW;
    END IF;

    IF v_caller_role IN ('architect', 'senior_architect') THEN
        NEW.role_scopes := OLD.role_scopes;
        IF OLD.role = 'citizen' AND NEW.role = 'mason' THEN
            NEW.is_banned := OLD.is_banned;
            NEW.blacklist_reason := OLD.blacklist_reason;
            NEW.is_comm_banned := OLD.is_comm_banned;
            NEW.comm_blacklist_reason := OLD.comm_blacklist_reason;
            RETURN NEW;
        END IF;
    END IF;

    NEW.role := OLD.role;
    NEW.role_scopes := OLD.role_scopes;
    NEW.is_comm_banned := OLD.is_comm_banned;
    NEW.comm_blacklist_reason := OLD.comm_blacklist_reason;

    IF OLD.id = v_uid AND OLD.is_banned IS DISTINCT FROM true AND NEW.is_banned = true THEN
        RETURN NEW;
    END IF;

    NEW.is_banned := OLD.is_banned;
    NEW.blacklist_reason := OLD.blacklist_reason;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.protect_spoke_profile_fields() FROM PUBLIC, anon, authenticated;

-- 5. Pending-Flag Sync Triggers, Compliance Flag Race & Sharded Counters ------
CREATE OR REPLACE FUNCTION public.purge_flagged_hash_from_blueprints()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_new_confirmed BOOLEAN;
    v_old_confirmed BOOLEAN := false;
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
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
        PERFORM set_config('sanctuary.internal_rpc', 'true', true);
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
        PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_flagged_hash_from_blueprints() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_nexus_asset_pending_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    target_id UUID;
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
BEGIN
    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    IF (TG_OP = 'DELETE') OR (TG_OP = 'UPDATE' AND OLD.asset_id IS DISTINCT FROM NEW.asset_id) THEN
        target_id := OLD.asset_id;
        IF target_id IS NOT NULL THEN
            UPDATE public.nexus_assets
            SET has_pending_flag = (
                EXISTS (
                    SELECT 1 FROM public.nexus_reports
                    WHERE asset_id = target_id
                      AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
                )
                OR EXISTS (
                    SELECT 1 FROM public.content_flags
                    WHERE LOWER(COALESCE(content_type, '')) IN ('nexus_asset', 'nexus_assets')
                      AND content_id = target_id
                      AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
                )
            )
            WHERE id = target_id;
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.asset_id IS NOT NULL THEN
        target_id := NEW.asset_id;
        UPDATE public.nexus_assets
        SET has_pending_flag = (
            EXISTS (
                SELECT 1 FROM public.nexus_reports
                WHERE asset_id = target_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
            OR EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('nexus_asset', 'nexus_assets')
                  AND content_id = target_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
        )
        WHERE id = target_id;
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
    RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_nexus_asset_pending_flag() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_blueprint_pending_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    target_id BIGINT;
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
BEGIN
    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    IF (TG_OP = 'DELETE') OR (TG_OP = 'UPDATE' AND OLD.blueprint_id IS DISTINCT FROM NEW.blueprint_id) THEN
        target_id := OLD.blueprint_id;
        IF target_id IS NOT NULL THEN
            UPDATE public.blueprints
            SET has_pending_flag = EXISTS (
                SELECT 1 FROM public.blueprint_reports
                WHERE blueprint_id = target_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
            WHERE id = target_id;
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.blueprint_id IS NOT NULL THEN
        target_id := NEW.blueprint_id;
        UPDATE public.blueprints
        SET has_pending_flag = EXISTS (
            SELECT 1 FROM public.blueprint_reports
            WHERE blueprint_id = target_id
              AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
        )
        WHERE id = target_id;
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
    RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_blueprint_pending_flag() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_content_flag_pending_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    norm_type TEXT;
    is_flagged BOOLEAN;
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
BEGIN
    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    IF (TG_OP = 'DELETE') OR (
        TG_OP = 'UPDATE' AND (
            LOWER(COALESCE(OLD.content_type, '')) IS DISTINCT FROM LOWER(COALESCE(NEW.content_type, ''))
            OR OLD.content_id IS DISTINCT FROM NEW.content_id
        )
    ) THEN
        norm_type := LOWER(COALESCE(OLD.content_type, ''));
        IF norm_type IN ('post', 'mason_post') THEN
            UPDATE public.mason_posts
            SET has_pending_flag = EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('post', 'mason_post')
                  AND content_id = OLD.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
            WHERE id = OLD.content_id;
        ELSIF norm_type IN ('comment', 'mason_post_comment') THEN
            UPDATE public.mason_post_comments
            SET has_pending_flag = EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('comment', 'mason_post_comment')
                  AND content_id = OLD.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
            WHERE id = OLD.content_id;
        ELSIF norm_type IN ('broadcast', 'system_broadcast') THEN
            UPDATE public.system_broadcasts
            SET has_pending_flag = EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('broadcast', 'system_broadcast')
                  AND content_id = OLD.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
            WHERE id = OLD.content_id;
        ELSIF norm_type IN ('mod', 'mods') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('mod', 'mods')
                  AND content_id = OLD.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.mods
            SET has_pending_flag = CASE
                WHEN COALESCE(compliance_tier, 0) = 0
                     AND LOWER(COALESCE(status, '')) IN ('verified', 'stable', 'active', 'published')
                THEN false
                ELSE is_flagged
            END
            WHERE id = OLD.content_id;
        ELSIF norm_type IN ('collection', 'collections') THEN
            UPDATE public.collections
            SET has_pending_flag = EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('collection', 'collections')
                  AND content_id = OLD.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            )
            WHERE id = OLD.content_id;
        ELSIF norm_type IN ('nexus_asset', 'nexus_assets') THEN
            UPDATE public.nexus_assets
            SET has_pending_flag = (
                EXISTS (
                    SELECT 1 FROM public.content_flags
                    WHERE LOWER(COALESCE(content_type, '')) IN ('nexus_asset', 'nexus_assets')
                      AND content_id = OLD.content_id
                      AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
                )
                OR EXISTS (
                    SELECT 1 FROM public.nexus_reports
                    WHERE asset_id = OLD.content_id
                      AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
                )
            )
            WHERE id = OLD.content_id;
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.content_id IS NOT NULL THEN
        norm_type := LOWER(COALESCE(NEW.content_type, ''));
        IF norm_type IN ('post', 'mason_post') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('post', 'mason_post')
                  AND content_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.mason_posts SET has_pending_flag = is_flagged WHERE id = NEW.content_id;
        ELSIF norm_type IN ('comment', 'mason_post_comment') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('comment', 'mason_post_comment')
                  AND content_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.mason_post_comments SET has_pending_flag = is_flagged WHERE id = NEW.content_id;
        ELSIF norm_type IN ('broadcast', 'system_broadcast') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('broadcast', 'system_broadcast')
                  AND content_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.system_broadcasts SET has_pending_flag = is_flagged WHERE id = NEW.content_id;
        ELSIF norm_type IN ('mod', 'mods') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('mod', 'mods')
                  AND content_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.mods
            SET has_pending_flag = CASE
                WHEN COALESCE(compliance_tier, 0) = 0
                     AND LOWER(COALESCE(status, '')) IN ('verified', 'stable', 'active', 'published')
                THEN false
                ELSE is_flagged
            END
            WHERE id = NEW.content_id;
        ELSIF norm_type IN ('collection', 'collections') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('collection', 'collections')
                  AND content_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.collections SET has_pending_flag = is_flagged WHERE id = NEW.content_id;
        ELSIF norm_type IN ('nexus_asset', 'nexus_assets') THEN
            is_flagged := EXISTS (
                SELECT 1 FROM public.content_flags
                WHERE LOWER(COALESCE(content_type, '')) IN ('nexus_asset', 'nexus_assets')
                  AND content_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            ) OR EXISTS (
                SELECT 1 FROM public.nexus_reports
                WHERE asset_id = NEW.content_id
                  AND LOWER(COALESCE(status, 'pending')) IN ('open', 'pending', 'investigating')
            );
            UPDATE public.nexus_assets SET has_pending_flag = is_flagged WHERE id = NEW.content_id;
        END IF;
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
    RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_content_flag_pending_flag() FROM PUBLIC, anon, authenticated;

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
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_is_gateway BOOLEAN := sanctuary_internal.is_verified_hub_gateway();
    v_role TEXT := sanctuary_internal.spoke_user_role();
    v_is_staff BOOLEAN := v_is_gateway OR (v_role IN ('wayfinder', 'oversight', 'architect', 'senior_architect', 'admin'));
    v_is_oversight BOOLEAN := v_is_gateway OR (v_role IN ('wayfinder', 'oversight', 'admin'));
    v_tier INTEGER := CASE
        WHEN v_is_oversight THEN LEAST(8, GREATEST(1, COALESCE(p_tier, 1)))
        ELSE LEAST(4, GREATEST(1, COALESCE(p_tier, 1)))
    END;
    v_reason TEXT := CASE
        WHEN v_tier = 7 THEN 'Terms of Service Violation'
        ELSE COALESCE(NULLIF(btrim(p_reason), ''), 'Flagged Tier ' || v_tier || ' for Compliance Review')
    END;
    v_tagged_reason TEXT := CASE
        WHEN v_tier = 7 THEN '[POLICY HOLD] Terms of Service Violation'
        ELSE '[' || CASE WHEN v_role <> '' THEN upper(v_role) WHEN v_is_gateway THEN 'WAYFINDER' ELSE 'CITIZEN' END || ' FLAG - TIER ' || v_tier || '] ' || left(v_reason, 1000)
    END;
    v_hash TEXT := lower(btrim(COALESCE(p_dna_hash, '')));
    v_mod_id UUID := p_mod_id;
    v_existing public.mods%ROWTYPE;
    v_existing_flag_id UUID;
    v_is_published_clean_tier0 BOOLEAN;
    v_is_pending BOOLEAN;
    v_is_confirmed BOOLEAN;
    v_next_tier INTEGER;
    v_next_status TEXT;
    v_slug TEXT;
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
BEGIN
    IF v_uid IS NULL AND NOT v_is_gateway THEN
        RAISE EXCEPTION 'Authentication required to flag artifacts';
    END IF;

    IF v_hash ~ '^[0-9a-f]{64}$' THEN
        PERFORM pg_advisory_xact_lock(hashtext('sanctuary_flag_dna:' || v_hash));
    END IF;

    IF v_mod_id IS NULL AND v_hash ~ '^[0-9a-f]{64}$' THEN
        SELECT mv.mod_id INTO v_mod_id
        FROM public.mod_versions mv
        WHERE lower(mv.dna_hash) = v_hash
        LIMIT 1;
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    IF v_mod_id IS NULL THEN
        IF v_hash !~ '^[0-9a-f]{64}$' THEN
            PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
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
            PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
            RAISE EXCEPTION 'Target artifact not found in Spoke registry';
        END IF;

        v_is_published_clean_tier0 := (
            COALESCE(v_existing.compliance_tier, 0) = 0
            AND lower(COALESCE(v_existing.status, '')) IN ('verified', 'stable', 'active', 'published')
        );

        IF NOT v_is_staff AND v_is_published_clean_tier0 AND v_tier BETWEEN 1 AND 4 THEN
            SELECT cf.id INTO v_existing_flag_id
            FROM public.content_flags cf
            WHERE lower(COALESCE(cf.content_type, '')) IN ('mod', 'mods')
              AND cf.content_id::text = v_mod_id::text
              AND lower(COALESCE(cf.status, 'pending')) IN ('open', 'pending', 'investigating')
            ORDER BY cf.created_at DESC
            LIMIT 1
            FOR UPDATE;

            IF v_existing_flag_id IS NOT NULL THEN
                UPDATE public.content_flags
                SET requested_tier = GREATEST(COALESCE(requested_tier, 1), v_tier),
                    reason = CASE
                        WHEN position(v_tagged_reason in COALESCE(reason, '')) > 0 THEN reason
                        ELSE left(COALESCE(reason, '') || E'\n' || v_tagged_reason, 2000)
                    END,
                    reporter_id = NULL,
                    status = 'pending'
                WHERE id = v_existing_flag_id;
            ELSE
                INSERT INTO public.content_flags (
                    content_type, content_id, requested_tier, reason, reporter_id, status
                ) VALUES (
                    'mod', v_mod_id, v_tier, v_tagged_reason, NULL, 'pending'
                );
            END IF;

            INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
            VALUES (
                'Queued Citizen FCL Review Flag (Tier ' || v_tier || ')',
                'content_flags',
                COALESCE(v_existing.name, v_mod_id::text),
                NULL,
                v_tagged_reason
            );

            PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);

            RETURN jsonb_build_object(
                'success', true,
                'queued_pending', true,
                'queued_in_content_flags', true,
                'mod_id', v_mod_id,
                'compliance_tier', 0,
                'status', v_existing.status
            );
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

    IF v_tier <> 7 THEN
        INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
        VALUES (
            'Flagged Artifact for Compliance (Tier ' || v_tier || ')',
            'mods',
            COALESCE(v_existing.name, v_mod_id::text),
            CASE WHEN v_is_staff THEN v_uid ELSE NULL END,
            v_tagged_reason
        );
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);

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

CREATE OR REPLACE FUNCTION public.flush_counter_shards(
    p_entity_kind TEXT DEFAULT NULL,
    p_entity_id TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_flushed INTEGER := 0;
    v_prev_internal_rpc TEXT := COALESCE(current_setting('sanctuary.internal_rpc', true), '');
BEGIN
    PERFORM set_config('sanctuary.internal_rpc', 'true', true);

    WITH drained AS (
        DELETE FROM public.counter_shards
        WHERE (p_entity_kind IS NULL OR entity_kind = p_entity_kind)
          AND (p_entity_id IS NULL OR entity_id = p_entity_id)
          AND pending_delta > 0
        RETURNING entity_kind, entity_id, pending_delta
    ),
    grouped AS (
        SELECT entity_kind, entity_id, SUM(pending_delta) AS total_delta
        FROM drained
        GROUP BY entity_kind, entity_id
    ),
    upd_assets AS (
        UPDATE public.nexus_assets na
        SET downloads = COALESCE(na.downloads, 0) + g.total_delta
        FROM grouped g
        WHERE g.entity_kind = 'nexus_asset' AND na.id::text = g.entity_id
        RETURNING na.id
    ),
    upd_blueprints AS (
        UPDATE public.blueprints b
        SET downloads = COALESCE(b.downloads, 0) + g.total_delta
        FROM grouped g
        WHERE g.entity_kind = 'blueprint' AND b.id::text = g.entity_id
        RETURNING b.id
    ),
    upd_posts AS (
        UPDATE public.mason_posts mp
        SET view_count = COALESCE(mp.view_count, 0) + g.total_delta
        FROM grouped g
        WHERE g.entity_kind = 'mason_post' AND mp.id::text = g.entity_id
        RETURNING mp.id
    )
    SELECT (SELECT COUNT(*) FROM upd_assets)
         + (SELECT COUNT(*) FROM upd_blueprints)
         + (SELECT COUNT(*) FROM upd_posts)
    INTO v_flushed;

    PERFORM set_config('sanctuary.internal_rpc', v_prev_internal_rpc, true);
    RETURN v_flushed;
END;
$$;

REVOKE ALL ON FUNCTION public.flush_counter_shards(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flush_counter_shards(TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.increment_asset_downloads(asset_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_eid TEXT := asset_id::text;
    v_shard SMALLINT := (abs(hashtext(COALESCE((SELECT auth.uid())::text, txid_current()::text))) % 16)::smallint;
    v_pending BIGINT := 0;
BEGIN
    IF (SELECT auth.uid()) IS NULL AND NOT (SELECT sanctuary_internal.is_verified_hub_gateway()) THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF asset_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.nexus_assets na WHERE na.id = asset_id) THEN
        RETURN;
    END IF;

    INSERT INTO public.counter_shards (entity_kind, entity_id, shard, pending_delta, updated_at)
    VALUES ('nexus_asset', v_eid, v_shard, 1, NOW())
    ON CONFLICT (entity_kind, entity_id, shard) DO UPDATE
    SET pending_delta = public.counter_shards.pending_delta + 1,
        updated_at = NOW()
    RETURNING pending_delta INTO v_pending;

    IF (v_shard = 0 OR v_pending >= 16)
       AND pg_try_advisory_xact_lock(hashtext('flush_counter:nexus_asset:' || v_eid)) THEN
        PERFORM public.flush_counter_shards('nexus_asset', v_eid);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_asset_downloads(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_asset_downloads(UUID) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.increment_blueprint_downloads(blueprint_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_eid TEXT := blueprint_id::text;
    v_shard SMALLINT := (abs(hashtext(COALESCE((SELECT auth.uid())::text, txid_current()::text))) % 16)::smallint;
    v_pending BIGINT := 0;
BEGIN
    IF (SELECT auth.uid()) IS NULL AND NOT (SELECT sanctuary_internal.is_verified_hub_gateway()) THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF blueprint_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.blueprints b WHERE b.id = blueprint_id) THEN
        RETURN;
    END IF;

    INSERT INTO public.counter_shards (entity_kind, entity_id, shard, pending_delta, updated_at)
    VALUES ('blueprint', v_eid, v_shard, 1, NOW())
    ON CONFLICT (entity_kind, entity_id, shard) DO UPDATE
    SET pending_delta = public.counter_shards.pending_delta + 1,
        updated_at = NOW()
    RETURNING pending_delta INTO v_pending;

    IF (v_shard = 0 OR v_pending >= 16)
       AND pg_try_advisory_xact_lock(hashtext('flush_counter:blueprint:' || v_eid)) THEN
        PERFORM public.flush_counter_shards('blueprint', v_eid);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_blueprint_downloads(BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_blueprint_downloads(BIGINT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.increment_mason_post_view(p_post_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_eid TEXT := p_post_id::text;
    v_shard SMALLINT := (abs(hashtext(COALESCE((SELECT auth.uid())::text, txid_current()::text))) % 16)::smallint;
    v_pending BIGINT := 0;
BEGIN
    IF p_post_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.mason_posts mp WHERE mp.id = p_post_id) THEN
        RETURN;
    END IF;

    INSERT INTO public.counter_shards (entity_kind, entity_id, shard, pending_delta, updated_at)
    VALUES ('mason_post', v_eid, v_shard, 1, NOW())
    ON CONFLICT (entity_kind, entity_id, shard) DO UPDATE
    SET pending_delta = public.counter_shards.pending_delta + 1,
        updated_at = NOW()
    RETURNING pending_delta INTO v_pending;

    IF (v_shard = 0 OR v_pending >= 16)
       AND pg_try_advisory_xact_lock(hashtext('flush_counter:mason_post:' || v_eid)) THEN
        PERFORM public.flush_counter_shards('mason_post', v_eid);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_mason_post_view(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_mason_post_view(UUID) TO anon, authenticated, service_role;

-- 6. Bulk Vault Mod Ingestion Ownership & Privilege Clamp ---------------------
CREATE OR REPLACE FUNCTION public.bulk_ingest_vault_mods(p_items JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_is_privileged BOOLEAN := (
        sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.is_spoke_staff()
        OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role')
    );
    v_item JSONB;
    v_mason_name TEXT;
    v_mason_id UUID;
    v_mod_name TEXT;
    v_slug TEXT;
    v_mod_id UUID;
    v_dna_hash TEXT;
    v_is_official BOOLEAN;
    v_row_count INTEGER := 0;
    v_processed INTEGER := 0;
    v_mods_upserted INTEGER := 0;
    v_versions_upserted INTEGER := 0;
    v_skipped_unauthorized INTEGER := 0;
BEGIN
    IF NOT v_is_privileged
       AND NOT sanctuary_internal.is_verified_mason_or_staff() THEN
        RAISE EXCEPTION 'Forbidden: Verified Creator or Staff clearance required for bulk registry ingestion';
    END IF;

    IF jsonb_typeof(p_items) <> 'array' THEN
        RETURN jsonb_build_object('ok', true, 'processed', 0, 'mods_upserted', 0, 'versions_upserted', 0);
    END IF;

    IF jsonb_array_length(p_items) > 500 THEN
        RAISE EXCEPTION 'Bulk ingestion batch size exceeds maximum of 500 items';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_processed := v_processed + 1;
        v_mod_name := btrim(COALESCE(v_item->>'name', ''));
        IF v_mod_name = '' THEN
            CONTINUE;
        END IF;

        v_dna_hash := btrim(COALESCE(v_item->>'dna_hash', v_item->>'hash', ''));
        IF v_dna_hash <> '' AND EXISTS (
            SELECT 1
            FROM public.mod_versions mv
            INNER JOIN public.mods m ON m.id = mv.mod_id
            WHERE mv.dna_hash = v_dna_hash
              AND COALESCE(m.compliance_tier, 0) >= 1
        ) THEN
            CONTINUE;
        END IF;

        v_mason_id := NULL;
        v_mason_name := btrim(COALESCE(v_item->>'author', v_item->>'master_author', ''));
        IF COALESCE(v_item->>'mason_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            v_mason_id := (v_item->>'mason_id')::uuid;
        ELSIF NOT v_is_privileged THEN
            IF v_mason_name <> '' THEN
                SELECT m.id
                INTO v_mason_id
                FROM public.masons m
                WHERE m.profile_id = (SELECT auth.uid())
                  AND m.is_verified = true
                  AND lower(m.name) = lower(v_mason_name)
                LIMIT 1;
            END IF;
        ELSE
            IF v_mason_name <> '' AND lower(v_mason_name) NOT IN ('unknown', 'unidentified') THEN
                INSERT INTO public.masons (name)
                VALUES (v_mason_name)
                ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
                RETURNING id INTO v_mason_id;
            END IF;
        END IF;

        IF NOT v_is_privileged THEN
            IF v_mason_id IS NULL OR NOT sanctuary_internal.owns_verified_mason(v_mason_id) THEN
                v_skipped_unauthorized := v_skipped_unauthorized + 1;
                CONTINUE;
            END IF;
        END IF;

        v_is_official := CASE
            WHEN v_is_privileged THEN COALESCE((v_item->>'is_official')::boolean, false)
            ELSE false
        END;

        v_slug := NULLIF(btrim(COALESCE(v_item->>'slug', '')), '');
        IF v_slug IS NULL THEN
            v_slug := lower(regexp_replace(COALESCE(NULLIF(v_mason_name, ''), 'mod') || '-' || v_mod_name, '[^a-zA-Z0-9]+', '-', 'g'));
            v_slug := trim(both '-' from v_slug);
        END IF;

        v_mod_id := NULL;
        INSERT INTO public.mods (
            mason_id,
            name,
            slug,
            description,
            status,
            is_official,
            family_slug,
            category_override,
            master_author,
            image_url,
            url,
            is_nsfw,
            "requiredDLC",
            latest_version,
            sub_type,
            allow_write,
            compliance_tier,
            folder_structure,
            file_extension,
            is_paid,
            is_early_access,
            updated_at
        ) VALUES (
            v_mason_id,
            v_mod_name,
            v_slug,
            NULLIF(v_item->>'description', ''),
            COALESCE(NULLIF(v_item->>'status', ''), 'ok'),
            v_is_official,
            NULLIF(v_item->>'family_slug', ''),
            NULLIF(v_item->>'category_override', ''),
            NULLIF(COALESCE(v_item->>'master_author', v_item->>'author'), ''),
            NULLIF(v_item->>'image_url', ''),
            NULLIF(v_item->>'url', ''),
            COALESCE((v_item->>'is_nsfw')::boolean, false),
            COALESCE(v_item->'requiredDLC', '[]'::jsonb),
            NULLIF(COALESCE(v_item->>'latest_version', v_item->>'version'), ''),
            NULLIF(v_item->>'sub_type', ''),
            COALESCE((v_item->>'allow_write')::boolean, true),
            0,
            v_item->'folder_structure',
            NULLIF(v_item->>'file_extension', ''),
            COALESCE((v_item->>'is_paid')::boolean, false),
            COALESCE((v_item->>'is_early_access')::boolean, false),
            NOW()
        )
        ON CONFLICT (slug) DO UPDATE SET
            mason_id = COALESCE(public.mods.mason_id, EXCLUDED.mason_id),
            latest_version = COALESCE(EXCLUDED.latest_version, public.mods.latest_version),
            url = COALESCE(EXCLUDED.url, public.mods.url),
            image_url = COALESCE(EXCLUDED.image_url, public.mods.image_url),
            category_override = COALESCE(EXCLUDED.category_override, public.mods.category_override),
            sub_type = COALESCE(EXCLUDED.sub_type, public.mods.sub_type),
            file_extension = COALESCE(EXCLUDED.file_extension, public.mods.file_extension),
            updated_at = NOW()
        WHERE COALESCE(public.mods.compliance_tier, 0) = 0
          AND (public.mods.mason_id IS NULL OR public.mods.mason_id = EXCLUDED.mason_id)
        RETURNING id INTO v_mod_id;

        IF v_mod_id IS NULL THEN
            CONTINUE;
        END IF;

        v_mods_upserted := v_mods_upserted + 1;

        IF v_mod_id IS NOT NULL AND v_dna_hash <> '' THEN
            INSERT INTO public.mod_versions (
                mod_id,
                version_label,
                game_version,
                dna_hash,
                download_url,
                is_core_file,
                parent_hash
            ) VALUES (
                v_mod_id,
                COALESCE(NULLIF(btrim(COALESCE(v_item->>'version_label', v_item->>'version', '')), ''), '1.0.0'),
                NULLIF(btrim(COALESCE(v_item->>'game_version', '')), ''),
                v_dna_hash,
                NULLIF(btrim(COALESCE(v_item->>'download_url', v_item->>'url', '')), ''),
                COALESCE((v_item->>'is_core_file')::boolean, true),
                NULLIF(btrim(COALESCE(v_item->>'parent_hash', '')), '')
            )
            ON CONFLICT (dna_hash) DO UPDATE SET
                version_label = COALESCE(EXCLUDED.version_label, public.mod_versions.version_label),
                game_version = COALESCE(EXCLUDED.game_version, public.mod_versions.game_version),
                download_url = COALESCE(EXCLUDED.download_url, public.mod_versions.download_url)
            WHERE public.mod_versions.mod_id = EXCLUDED.mod_id
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.mods em
                  WHERE em.id = public.mod_versions.mod_id
                    AND COALESCE(em.compliance_tier, 0) >= 1
              );

            GET DIAGNOSTICS v_row_count = ROW_COUNT;
            v_versions_upserted := v_versions_upserted + v_row_count;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'ok', true,
        'processed', v_processed,
        'mods_upserted', v_mods_upserted,
        'versions_upserted', v_versions_upserted,
        'skipped_unauthorized', v_skipped_unauthorized
    );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_ingest_vault_mods(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_ingest_vault_mods(JSONB) TO anon, authenticated, service_role;

-- 7. WebAuthn Single-Use Challenge Burn, Web Push Race & Blinded Email Lock ---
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

REVOKE ALL ON FUNCTION public.internal_complete_webauthn_authentication(UUID, UUID, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.internal_complete_webauthn_registration(UUID, UUID, TEXT, TEXT, TEXT, UUID, BIGINT, JSONB, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_complete_webauthn_authentication(UUID, UUID, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.internal_complete_webauthn_registration(UUID, UUID, TEXT, TEXT, TEXT, UUID, BIGINT, JSONB, BOOLEAN, BOOLEAN, TEXT) TO service_role;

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

-- 8. Column-Level BEFORE INSERT OR UPDATE Privilege Guards & RLS Tightening ---
CREATE OR REPLACE FUNCTION sanctuary_internal.guard_citizen_ticket_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF sanctuary_internal.is_verified_hub_gateway()
       OR sanctuary_internal.is_spoke_staff()
       OR COALESCE(current_setting('sanctuary.internal_rpc', true), '') = 'true'
       OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
       OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin', 'service_role') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.author_id IS NOT NULL AND NEW.author_id IS DISTINCT FROM (SELECT auth.uid()) THEN
            RAISE EXCEPTION 'Forbidden: Tickets can only be filed under your own author_id';
        END IF;
        NEW.assigned_to := NULL;
        NEW.specialist_ids := '{}'::uuid[];
        NEW.escalated_scope := NULL;
        IF upper(COALESCE(NEW.status, 'OPEN')) NOT IN ('NEW', 'OPEN') THEN
            NEW.status := 'OPEN';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.author_id IS DISTINCT FROM OLD.author_id THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can reassign ticket author_id';
    END IF;
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify ticket assigned_to';
    END IF;
    IF NEW.specialist_ids IS DISTINCT FROM OLD.specialist_ids THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify ticket specialist_ids';
    END IF;
    IF NEW.escalated_scope IS DISTINCT FROM OLD.escalated_scope THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify ticket escalated_scope';
    END IF;
    IF NEW.ticket_type IS DISTINCT FROM OLD.ticket_type THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can change ticket_type';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF OLD.author_id = (SELECT auth.uid())
           AND lower(COALESCE(NEW.status, '')) = 'closed' THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify ticket status';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.guard_citizen_ticket_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_citizen_ticket_columns ON public.sanctuary_tickets;
CREATE TRIGGER trg_guard_citizen_ticket_columns
    BEFORE INSERT OR UPDATE ON public.sanctuary_tickets
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_citizen_ticket_columns();

CREATE OR REPLACE FUNCTION sanctuary_internal.guard_spoke_catalog_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF sanctuary_internal.is_verified_hub_gateway()
       OR sanctuary_internal.is_spoke_staff()
       OR COALESCE(current_setting('sanctuary.internal_rpc', true), '') = 'true'
       OR COALESCE(current_setting('sanctuary.allow_profile_relink', true), '') = 'true'
       OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
       OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin', 'service_role') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF COALESCE(NEW.compliance_tier, 0) <> 0 THEN
            RAISE EXCEPTION 'Forbidden: Only Spoke Staff or Compliance RPCs can set non-zero compliance_tier';
        END IF;
        NEW.compliance_tier := 0;
        NEW.has_pending_flag := false;

        IF TG_TABLE_NAME IN ('mods', 'collections') THEN
            IF COALESCE(NEW.is_official, false) = true THEN
                RAISE EXCEPTION 'Forbidden: Only Spoke Staff can mark catalog entries as official';
            END IF;
            NEW.is_official := false;
        END IF;

        IF TG_TABLE_NAME = 'nexus_assets' THEN
            IF COALESCE(NEW.is_community_default, false) = true THEN
                RAISE EXCEPTION 'Forbidden: Only Spoke Staff can set is_community_default';
            END IF;
            NEW.is_community_default := false;
            NEW.downloads := 0;
        END IF;

        IF TG_TABLE_NAME = 'blueprints' THEN
            NEW.downloads := 0;
        END IF;

        RETURN NEW;
    END IF;

    IF COALESCE(OLD.compliance_tier, 0) >= 1 THEN
        RAISE EXCEPTION 'Forbidden: Catalog entries under Compliance Tier >= 1 cannot be modified without Staff clearance';
    END IF;

    IF COALESCE(NEW.compliance_tier, 0) IS DISTINCT FROM COALESCE(OLD.compliance_tier, 0) THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff or Compliance RPCs can modify compliance_tier';
    END IF;

    IF COALESCE(NEW.has_pending_flag, false) IS DISTINCT FROM COALESCE(OLD.has_pending_flag, false) THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify has_pending_flag';
    END IF;

    IF TG_TABLE_NAME IN ('mods', 'collections') THEN
        IF COALESCE(NEW.is_official, false) IS DISTINCT FROM COALESCE(OLD.is_official, false) THEN
            RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify is_official';
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'nexus_assets' THEN
        IF COALESCE(NEW.is_community_default, false) IS DISTINCT FROM COALESCE(OLD.is_community_default, false) THEN
            RAISE EXCEPTION 'Forbidden: Only Spoke Staff can modify is_community_default';
        END IF;
        IF COALESCE(NEW.downloads, 0) IS DISTINCT FROM COALESCE(OLD.downloads, 0) THEN
            RAISE EXCEPTION 'Forbidden: Direct modification of downloads counter is prohibited';
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'blueprints' THEN
        IF COALESCE(NEW.downloads, 0) IS DISTINCT FROM COALESCE(OLD.downloads, 0) THEN
            RAISE EXCEPTION 'Forbidden: Direct modification of downloads counter is prohibited';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.guard_spoke_catalog_privileged_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_spoke_mods_privileged_columns ON public.mods;
CREATE TRIGGER trg_guard_spoke_mods_privileged_columns
    BEFORE INSERT OR UPDATE ON public.mods
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_spoke_catalog_privileged_columns();

DROP TRIGGER IF EXISTS trg_guard_spoke_collections_privileged_columns ON public.collections;
CREATE TRIGGER trg_guard_spoke_collections_privileged_columns
    BEFORE INSERT OR UPDATE ON public.collections
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_spoke_catalog_privileged_columns();

DROP TRIGGER IF EXISTS trg_guard_spoke_nexus_assets_privileged_columns ON public.nexus_assets;
CREATE TRIGGER trg_guard_spoke_nexus_assets_privileged_columns
    BEFORE INSERT OR UPDATE ON public.nexus_assets
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_spoke_catalog_privileged_columns();

DROP TRIGGER IF EXISTS trg_guard_spoke_blueprints_privileged_columns ON public.blueprints;
CREATE TRIGGER trg_guard_spoke_blueprints_privileged_columns
    BEFORE INSERT OR UPDATE ON public.blueprints
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_spoke_catalog_privileged_columns();

CREATE OR REPLACE FUNCTION sanctuary_internal.guard_spoke_application_review_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_role TEXT := sanctuary_internal.spoke_user_role();
    v_has_passkey BOOLEAN := false;
    v_is_reviewer BOOLEAN := false;
BEGIN
    IF sanctuary_internal.is_verified_hub_gateway()
       OR COALESCE(current_setting('sanctuary.internal_rpc', true), '') = 'true'
       OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
       OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin', 'service_role') THEN
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'mason_applications' THEN
        v_is_reviewer := v_role IN ('wayfinder', 'oversight', 'admin');
    ELSIF TG_TABLE_NAME = 'spoke_staff_applications' THEN
        IF v_role IN ('wayfinder', 'admin') THEN
            v_is_reviewer := true;
        ELSIF v_role = 'oversight'
              AND lower(COALESCE(NEW.target_role, '')) = 'architect'
              AND (TG_OP = 'INSERT' OR lower(COALESCE(OLD.target_role, '')) = 'architect') THEN
            v_is_reviewer := true;
        END IF;
    END IF;

    IF v_is_reviewer THEN
        RETURN NEW;
    END IF;

    IF v_uid IS NOT NULL AND to_regclass('auth.webauthn_credentials') IS NOT NULL THEN
        BEGIN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.webauthn_credentials WHERE user_id = $1)'
            INTO v_has_passkey
            USING v_uid;
        EXCEPTION WHEN OTHERS THEN
            v_has_passkey := false;
        END;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF v_uid IS NULL OR NEW.applicant_profile_id IS DISTINCT FROM v_uid THEN
            RAISE EXCEPTION 'Forbidden: Application must be submitted under your own profile';
        END IF;
        NEW.status := 'pending';
        NEW.reviewed_by := NULL;
        NEW.reviewed_at := NULL;
        NEW.review_notes := NULL;
        NEW.passkey_verified := COALESCE(v_has_passkey, false);

        IF TG_TABLE_NAME = 'mason_applications' THEN
            NEW.proof_check_status := 'unchecked';
            NEW.proof_check_detail := NULL;
            NEW.proof_checked_at := NULL;
            NEW.approved_mason_id := NULL;
        ELSIF TG_TABLE_NAME = 'spoke_staff_applications' THEN
            NEW.approved_scopes := NULL;
        END IF;

        RETURN NEW;
    END IF;

    IF NEW.applicant_profile_id IS DISTINCT FROM OLD.applicant_profile_id THEN
        RAISE EXCEPTION 'Forbidden: Cannot reassign applicant_profile_id';
    END IF;
    IF COALESCE(OLD.status, '') <> 'pending' OR COALESCE(NEW.status, 'pending') NOT IN ('pending', 'withdrawn') THEN
        RAISE EXCEPTION 'Forbidden: Applicants may only edit or withdraw pending applications';
    END IF;

    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.review_notes := OLD.review_notes;
    NEW.passkey_verified := COALESCE(OLD.passkey_verified, false) OR COALESCE(v_has_passkey, false);

    IF TG_TABLE_NAME = 'mason_applications' THEN
        IF NEW.proof_url IS DISTINCT FROM OLD.proof_url OR NEW.proof_method IS DISTINCT FROM OLD.proof_method THEN
            NEW.proof_check_status := 'unchecked';
            NEW.proof_check_detail := NULL;
            NEW.proof_checked_at := NULL;
        ELSE
            NEW.proof_check_status := OLD.proof_check_status;
            NEW.proof_check_detail := OLD.proof_check_detail;
            NEW.proof_checked_at := OLD.proof_checked_at;
        END IF;
        NEW.approved_mason_id := OLD.approved_mason_id;
    ELSIF TG_TABLE_NAME = 'spoke_staff_applications' THEN
        IF NEW.target_role IS DISTINCT FROM OLD.target_role THEN
            RAISE EXCEPTION 'Forbidden: Cannot modify target_role on an existing staff application';
        END IF;
        NEW.approved_scopes := OLD.approved_scopes;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.guard_spoke_application_review_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_mason_application_review_columns ON public.mason_applications;
CREATE TRIGGER trg_guard_mason_application_review_columns
    BEFORE INSERT OR UPDATE ON public.mason_applications
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_spoke_application_review_columns();

DROP TRIGGER IF EXISTS trg_guard_spoke_staff_application_review_columns ON public.spoke_staff_applications;
CREATE TRIGGER trg_guard_spoke_staff_application_review_columns
    BEFORE INSERT OR UPDATE ON public.spoke_staff_applications
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_spoke_application_review_columns();

DROP POLICY IF EXISTS "spoke_staging_queue_update" ON public.citizen_staging_queue;
CREATE POLICY "spoke_staging_queue_update" ON public.citizen_staging_queue
    FOR UPDATE TO anon, authenticated
    USING (
        length(user_token) >= 16
        AND (
            (SELECT sanctuary_internal.is_verified_hub_gateway())
            OR (
                (SELECT auth.uid()) IS NOT NULL
                AND owner_tag = (SELECT sanctuary_internal.current_staging_owner_tag())
            )
        )
    )
    WITH CHECK (
        length(user_token) >= 16
        AND length(encrypted_payload) <= 10485760
        AND (
            (SELECT sanctuary_internal.is_verified_hub_gateway())
            OR (
                (SELECT auth.uid()) IS NOT NULL
                AND owner_tag = (SELECT sanctuary_internal.current_staging_owner_tag())
            )
        )
    );

DROP POLICY IF EXISTS "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers;
CREATE POLICY "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );

-- 9. Donation Nonce Atomic Deduplication & Function Privilege REVOKEs ---------
CREATE OR REPLACE FUNCTION public.register_partner_donation_event(
    p_user_id UUID,
    p_amount_cents INTEGER,
    p_tx_nonce TEXT,
    p_base_until TIMESTAMP WITH TIME ZONE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tx_hash TEXT;
    v_cur_until TIMESTAMP WITH TIME ZONE;
    v_cur_months INTEGER;
    v_months_added INTEGER;
    v_new_until TIMESTAMP WITH TIME ZONE;
    v_new_months INTEGER;
    v_effective_base TIMESTAMP WITH TIME ZONE;
    v_utc_day TIMESTAMP WITH TIME ZONE := DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
    IF p_amount_cents <= 0 THEN
        RAISE EXCEPTION 'Invalid donation amount.';
    END IF;

    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') IS DISTINCT FROM 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') IS DISTINCT FROM 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role')
       AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = (SELECT auth.uid()) AND role IN ('keeper', 'wayfinder', 'admin'))
    THEN
        RAISE EXCEPTION 'Unauthorized: Only verified payment webhooks or Wayfinders/Keepers may credit partner donation events.';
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
    VALUES (v_tx_hash, v_utc_day)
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

    v_months_added := CASE WHEN p_amount_cents >= 500 THEN GREATEST(1, p_amount_cents / 500) ELSE 0 END;
    v_effective_base := DATE_TRUNC(
        'day',
        GREATEST(COALESCE(v_cur_until, NOW()), COALESCE(p_base_until, NOW()), NOW()) AT TIME ZONE 'UTC'
    ) AT TIME ZONE 'UTC';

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
SET search_path = public, pg_temp
AS $$
DECLARE
    v_norm_month TEXT := btrim(COALESCE(p_month_key, ''));
    v_norm_target TEXT := lower(regexp_replace(COALESCE(p_target_id, 'keepers_core'), '[^a-zA-Z0-9_-]', '', 'g'));
    v_tx_hash TEXT;
    v_row public.monthly_donation_ledgers%ROWTYPE;
    v_next_cents BIGINT;
    v_next_fees BIGINT;
    v_next_net BIGINT;
    v_ledger_title TEXT;
    v_payload TEXT;
    v_utc_day TIMESTAMP WITH TIME ZONE := DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    IF v_norm_target = '' THEN
        v_norm_target := 'keepers_core';
    END IF;
    IF v_norm_month = '' OR p_amount_cents <= 0 OR COALESCE(btrim(p_tx_nonce), '') = '' THEN
        RAISE EXCEPTION 'Invalid ledger parameters';
    END IF;

    v_tx_hash := encode(sha256(convert_to(btrim(p_tx_nonce), 'UTF8')), 'hex');

    INSERT INTO public.monthly_donation_ledgers (month_key, target_id, updated_at)
    VALUES (v_norm_month, v_norm_target, v_utc_day)
    ON CONFLICT (month_key, target_id) DO NOTHING;

    SELECT * INTO v_row
    FROM public.monthly_donation_ledgers
    WHERE month_key = v_norm_month AND target_id = v_norm_target
    FOR UPDATE;

    INSERT INTO public.donation_event_nonces (tx_hash, processed_at)
    VALUES (v_tx_hash, v_utc_day)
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
        updated_at = v_utc_day
    WHERE month_key = v_norm_month AND target_id = v_norm_target;

    v_ledger_title := 'LEDGER_' || v_norm_month || '_' || upper(v_norm_target);
    v_payload := jsonb_build_object(
        'month_key', v_norm_month,
        'target_id', v_norm_target,
        'covered_cents', v_next_cents,
        'stripe_fees_cents', v_next_fees,
        'net_received_cents', v_next_net,
        'updated_at', v_utc_day
    )::text;

    IF to_regclass('public.keeper_system_broadcasts') IS NOT NULL THEN
        EXECUTE 'UPDATE public.keeper_system_broadcasts SET description = $1, message = $1, target_audience = ''Internal_Pipeline'', is_active = true WHERE category = ''MonthlyDonationLedger'' AND title = $2'
        USING v_payload, v_ledger_title;
        IF NOT FOUND THEN
            EXECUTE 'INSERT INTO public.keeper_system_broadcasts (title, category, description, message, target_audience, is_active, is_pinned) VALUES ($1, ''MonthlyDonationLedger'', $2, $2, ''Internal_Pipeline'', true, ''false'')'
            USING v_ledger_title, v_payload;
        END IF;
    END IF;

    IF to_regclass('public.system_broadcasts') IS NOT NULL THEN
        UPDATE public.system_broadcasts
        SET description = v_payload,
            message = v_payload,
            target_audience = 'Internal_Pipeline',
            is_active = true
        WHERE category = 'MonthlyDonationLedger' AND title = v_ledger_title;

        IF NOT FOUND THEN
            INSERT INTO public.system_broadcasts (
                title, category, description, message, target_audience, is_active, is_pinned
            ) VALUES (
                v_ledger_title, 'MonthlyDonationLedger', v_payload, v_payload, 'Internal_Pipeline', true, 'false'
            );
        END IF;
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

DO $$
BEGIN
    IF to_regprocedure('sanctuary_internal.cleanup_runtime_secret_vault()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION sanctuary_internal.cleanup_runtime_secret_vault() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('public.enforce_mod_genesis_lineage_immutability()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.enforce_mod_genesis_lineage_immutability() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('sanctuary_internal.stamp_staging_owner_tag()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION sanctuary_internal.stamp_staging_owner_tag() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('sanctuary_internal.guard_mason_privileged_columns()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION sanctuary_internal.guard_mason_privileged_columns() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('public.update_modified_column()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.update_modified_column() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('public.sync_homestead_lab_logs_columns()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.sync_homestead_lab_logs_columns() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('sanctuary_internal.scrub_anonymous_report_identity()') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION sanctuary_internal.scrub_anonymous_report_identity() FROM PUBLIC, anon, authenticated';
    END IF;
    IF to_regprocedure('public.sanctuary_resolve_login_identifier(text)') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_monthly_donation_summaries(text)') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_monthly_donation_summaries(TEXT) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_monthly_donation_summaries(TEXT) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_blueprints_premium_status(bigint[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_blueprints_premium_status(BIGINT[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_blueprints_premium_status(BIGINT[]) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_flavor_group_members_by_hashes(text[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_flavor_group_members_by_hashes(TEXT[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_flavor_group_members_by_hashes(TEXT[]) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_flavor_groups_by_ids(uuid[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_flavor_groups_by_ids(UUID[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_flavor_groups_by_ids(UUID[]) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_mod_dependencies_by_ids(uuid[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_mod_dependencies_by_ids(UUID[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_mod_dependencies_by_ids(UUID[]) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_mod_relationships_by_ids(uuid[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_mod_relationships_by_ids(UUID[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_mod_relationships_by_ids(UUID[]) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_mod_versions_by_hashes(text[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_mod_versions_by_hashes(TEXT[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_mod_versions_by_hashes(TEXT[]) TO anon, authenticated, service_role';
    END IF;
    IF to_regprocedure('public.get_mods_by_ids(uuid[])') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.get_mods_by_ids(UUID[]) FROM PUBLIC';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_mods_by_ids(UUID[]) TO anon, authenticated, service_role';
    END IF;
END $$;

-- 10. Read-Only STABLE Readiness Validator & Health Inspector (Zero DDL) ------
CREATE OR REPLACE FUNCTION public.validate_spoke_application_readiness()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_expected_version INTEGER := 16;
    v_min_supported_version INTEGER := 14;
    v_current_version INTEGER := 0;
    v_required_public_tables TEXT[] := ARRAY[
        'profiles', 'masons', 'mason_followers', 'mason_applications', 'mason_signing_keys', 'spoke_staff_applications',
        'mods', 'mod_versions', 'mod_bundles', 'mod_dependencies', 'mod_relationships',
        'version_dependencies', 'logical_conflicts', 'community_groups', 'community_group_members',
        'flavor_groups', 'flavor_group_members', 'collections', 'collection_members',
        'blueprints', 'blueprint_reports', 'nexus_assets', 'nexus_reports',
        'mason_posts', 'mason_post_comments', 'mason_post_likes', 'mason_post_views',
        'system_broadcasts', 'dispatch_poll_votes', 'notifications', 'audit_logs',
        'content_flags', 'global_network_status', 'global_security', 'hardware_bans',
        'heuristic_signatures', 'malware_reports', 'scout_suggestions',
        'sanctuary_support_categories', 'sanctuary_telemetry_sources', 'sanctuary_tickets',
        'sanctuary_ticket_internal_notes', 'dlc_registry', 'game_versions', 'taxonomy',
        'homestead_lab_logs', 'known_exception_rules', 'homestead_workbench_templates',
        'tracked_template_files', 'sanctuary_lexicons', 'sanctuary_schemas', 'sanctuary_themes',
        'citizen_staging_queue', 'pwa_push_subscriptions', 'system_directives',
        'keeper_email_dispatches', 'counter_shards', 'user_encrypted_keyrings',
        'donation_event_nonces', 'monthly_donation_ledgers', 'schema_migrations'
    ];
    v_required_internal_tables TEXT[] := ARRAY[
        'runtime_secrets', 'spoke_gateway_tokens', 'spoke_relink_commitments'
    ];
    v_service_only_public_tables TEXT[] := ARRAY['counter_shards', 'donation_event_nonces'];
    v_select_only_public_tables TEXT[] := ARRAY['schema_migrations', 'monthly_donation_ledgers'];
    v_missing_tables TEXT[] := ARRAY[]::TEXT[];
    v_missing_columns TEXT[] := ARRAY[]::TEXT[];
    v_rls_disabled_tables TEXT[] := ARRAY[]::TEXT[];
    v_tables_without_policies TEXT[] := ARRAY[]::TEXT[];
    v_missing_table_grants TEXT[] := ARRAY[]::TEXT[];
    v_exposed_internal_tables TEXT[] := ARRAY[]::TEXT[];
    v_rls_boundary_issues TEXT[] := ARRAY[]::TEXT[];
    v_missing_functions TEXT[] := ARRAY[]::TEXT[];
    v_missing_buckets TEXT[] := ARRAY[]::TEXT[];
    v_network_seeded BOOLEAN := false;
    v_total_public_tables INTEGER := 0;
    v_total_internal_tables INTEGER := 0;
    v_total_policies INTEGER := 0;
    v_tbl TEXT;
    v_fn TEXT;
    v_has_storage BOOLEAN := false;
BEGIN
    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        SELECT COALESCE(MAX(version), 0)
        INTO v_current_version
        FROM public.schema_migrations;
    END IF;

    FOREACH v_tbl IN ARRAY v_required_public_tables LOOP
        IF to_regclass('public.' || quote_ident(v_tbl)) IS NULL THEN
            v_missing_tables := array_append(v_missing_tables, 'public.' || v_tbl);
        ELSE
            v_total_public_tables := v_total_public_tables + 1;
        END IF;
    END LOOP;

    FOREACH v_tbl IN ARRAY v_required_internal_tables LOOP
        IF to_regclass('sanctuary_internal.' || quote_ident(v_tbl)) IS NULL THEN
            v_missing_tables := array_append(v_missing_tables, 'sanctuary_internal.' || v_tbl);
        ELSE
            v_total_internal_tables := v_total_internal_tables + 1;
        END IF;
    END LOOP;

    IF to_regclass('public.mods') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'compliance_tier') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.compliance_tier');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'status_reason') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.status_reason');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'lineage_root_pubkey') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.lineage_root_pubkey');
        END IF;
    END IF;

    IF to_regclass('public.profiles') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role_scopes') THEN
            v_missing_columns := array_append(v_missing_columns, 'profiles.role_scopes');
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email') THEN
            v_rls_boundary_issues := array_append(v_rls_boundary_issues, 'profiles.email_column_must_be_dropped_zero_pii');
        END IF;
    END IF;

    IF to_regclass('public.sanctuary_tickets') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sanctuary_tickets' AND column_name = 'specialist_ids'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'sanctuary_tickets.specialist_ids');
    END IF;

    IF to_regclass('public.sanctuary_schemas') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sanctuary_schemas' AND column_name = 'schema_slot'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'sanctuary_schemas.schema_slot');
    END IF;

    IF to_regclass('public.scout_suggestions') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'scout_suggestions' AND column_name = 'dedup_blind_tag'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'scout_suggestions.dedup_blind_tag');
    END IF;

    IF to_regclass('public.global_network_status') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'global_network_status' AND column_name = 'accepting_architect_applications'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'global_network_status.accepting_architect_applications');
    END IF;

    FOR v_tbl IN
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
        ORDER BY c.relname
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = v_tbl
              AND c.relrowsecurity = true
        ) THEN
            v_rls_disabled_tables := array_append(v_rls_disabled_tables, v_tbl);
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_policies p
            WHERE p.schemaname = 'public'
              AND p.tablename = v_tbl
        ) THEN
            v_tables_without_policies := array_append(v_tables_without_policies, v_tbl);
        END IF;
    END LOOP;

    SELECT COUNT(*)::INTEGER
    INTO v_total_policies
    FROM pg_policies
    WHERE schemaname = 'public';

    FOREACH v_tbl IN ARRAY v_required_public_tables LOOP
        IF to_regclass('public.' || quote_ident(v_tbl)) IS NULL THEN
            CONTINUE;
        END IF;

        IF v_tbl = ANY(v_service_only_public_tables) THEN
            IF has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT') THEN
                v_exposed_internal_tables := array_append(v_exposed_internal_tables, 'public.' || v_tbl);
            END IF;
        ELSIF v_tbl = ANY(v_select_only_public_tables) THEN
            IF NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
            IF has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'DELETE')
               OR has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'DELETE') THEN
                v_rls_boundary_issues := array_append(v_rls_boundary_issues, v_tbl || '.delete_must_be_revoked');
            END IF;
        ELSIF v_tbl = 'audit_logs' THEN
            IF NOT has_table_privilege('anon', 'public.audit_logs', 'SELECT')
               OR NOT has_table_privilege('anon', 'public.audit_logs', 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.audit_logs', 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.audit_logs', 'INSERT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
            IF has_table_privilege('anon', 'public.audit_logs', 'UPDATE')
               OR has_table_privilege('anon', 'public.audit_logs', 'DELETE')
               OR has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
               OR has_table_privilege('authenticated', 'public.audit_logs', 'DELETE') THEN
                v_rls_boundary_issues := array_append(v_rls_boundary_issues, 'audit_logs.append_only_violated');
            END IF;
        ELSIF v_tbl = 'hardware_bans' THEN
            IF has_table_privilege('anon', 'public.hardware_bans', 'SELECT')
               OR has_table_privilege('authenticated', 'public.hardware_bans', 'SELECT') THEN
                v_rls_boundary_issues := array_append(v_rls_boundary_issues, 'hardware_bans.select_must_be_revoked_use_check_hardware_ban_rpc');
            END IF;
            IF NOT has_table_privilege('anon', 'public.hardware_bans', 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.hardware_bans', 'INSERT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSIF v_tbl = 'profiles' THEN
            IF NOT has_column_privilege('anon', 'public.profiles', 'id', 'SELECT')
               OR NOT has_column_privilege('anon', 'public.profiles', 'username', 'SELECT')
               OR NOT has_column_privilege('anon', 'public.profiles', 'role', 'SELECT')
               OR NOT has_column_privilege('anon', 'public.profiles', 'role_scopes', 'SELECT')
               OR NOT has_table_privilege('anon', 'public.profiles', 'INSERT')
               OR NOT has_table_privilege('anon', 'public.profiles', 'UPDATE')
               OR NOT has_column_privilege('authenticated', 'public.profiles', 'id', 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.profiles', 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.profiles', 'UPDATE') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
            IF has_column_privilege('anon', 'public.profiles', 'is_banned', 'SELECT')
               OR has_column_privilege('anon', 'public.profiles', 'blacklist_reason', 'SELECT') THEN
                v_rls_boundary_issues := array_append(v_rls_boundary_issues, 'profiles.non_public_columns_must_be_revoked');
            END IF;
        ELSIF v_tbl IN ('mason_post_likes', 'dispatch_poll_votes') THEN
            IF NOT has_any_column_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'UPDATE')
               OR NOT has_any_column_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'UPDATE') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSE
            IF NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'UPDATE')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'UPDATE') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        END IF;
    END LOOP;

    FOREACH v_tbl IN ARRAY v_required_internal_tables LOOP
        IF to_regclass('sanctuary_internal.' || quote_ident(v_tbl)) IS NOT NULL THEN
            IF has_table_privilege('anon', 'sanctuary_internal.' || quote_ident(v_tbl), 'SELECT')
               OR has_table_privilege('authenticated', 'sanctuary_internal.' || quote_ident(v_tbl), 'SELECT') THEN
                v_exposed_internal_tables := array_append(v_exposed_internal_tables, 'sanctuary_internal.' || v_tbl);
            END IF;
        END IF;
    END LOOP;

    FOREACH v_fn IN ARRAY ARRAY[
        'public.verify_spoke_gateway_handshake()',
        'public.mint_spoke_gateway_token(text,integer)',
        'public.revoke_spoke_gateway_tokens()',
        'public.get_spoke_schema_version()',
        'public.get_quarantine_lockdown_hashes()',
        'public.inspect_spoke_database_health()',
        'public.repair_spoke_database_health()',
        'public.validate_spoke_application_readiness()',
        'sanctuary_internal.is_verified_hub_gateway()'
    ] LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            v_missing_functions := array_append(v_missing_functions, v_fn);
        END IF;
    END LOOP;

    v_has_storage := to_regclass('storage.buckets') IS NOT NULL;
    IF v_has_storage THEN
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'backgrounds') THEN
            v_missing_buckets := array_append(v_missing_buckets, 'backgrounds');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'sanctuary_theme_images') THEN
            v_missing_buckets := array_append(v_missing_buckets, 'sanctuary_theme_images');
        END IF;
    END IF;

    IF to_regclass('public.content_flags') IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'content_flags'
          AND column_name = 'requested_tier'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'content_flags.requested_tier');
    END IF;
    IF to_regclass('public.global_network_status') IS NOT NULL THEN
        SELECT EXISTS (SELECT 1 FROM public.global_network_status WHERE id = 1)
        INTO v_network_seeded;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'validator_rpc_installed', true,
        'is_ready', (
            cardinality(v_missing_tables) = 0
            AND cardinality(v_missing_columns) = 0
            AND cardinality(v_rls_disabled_tables) = 0
            AND cardinality(v_tables_without_policies) = 0
            AND cardinality(v_missing_table_grants) = 0
            AND cardinality(v_exposed_internal_tables) = 0
            AND cardinality(v_rls_boundary_issues) = 0
            AND cardinality(v_missing_functions) = 0
            AND cardinality(v_missing_buckets) = 0
            AND v_current_version >= v_min_supported_version
        ),
        'schema_version', v_current_version,
        'expected_schema_version', v_expected_version,
        'required_tables_total', cardinality(v_required_public_tables) + cardinality(v_required_internal_tables),
        'required_public_tables_total', cardinality(v_required_public_tables),
        'present_public_tables', v_total_public_tables,
        'present_internal_tables', v_total_internal_tables,
        'total_rls_policies', v_total_policies,
        'missing_tables', to_jsonb(v_missing_tables),
        'missing_columns', to_jsonb(v_missing_columns),
        'rls_disabled_tables', to_jsonb(v_rls_disabled_tables),
        'tables_without_policies', to_jsonb(v_tables_without_policies),
        'missing_table_grants', to_jsonb(v_missing_table_grants),
        'exposed_internal_tables', to_jsonb(v_exposed_internal_tables),
        'rls_boundary_issues', to_jsonb(v_rls_boundary_issues),
        'missing_functions', to_jsonb(v_missing_functions),
        'missing_storage_buckets', to_jsonb(v_missing_buckets),
        'network_status_seeded', v_network_seeded,
        'checked_at', NOW()
    );
END;
$$;

REVOKE ALL ON FUNCTION public.validate_spoke_application_readiness() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_spoke_application_readiness() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.inspect_spoke_database_health()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_is_allowed BOOLEAN := sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'admin')
        OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role');
    v_expected_version INTEGER := 16;
    v_current_version INTEGER := 0;
    v_applied_migrations JSONB := '[]'::jsonb;
    v_required_public_tables TEXT[] := ARRAY[
        'profiles', 'masons', 'mason_followers', 'mason_applications', 'mason_signing_keys', 'spoke_staff_applications',
        'mods', 'mod_versions', 'mod_bundles', 'mod_dependencies', 'mod_relationships',
        'version_dependencies', 'logical_conflicts', 'community_groups', 'community_group_members',
        'flavor_groups', 'flavor_group_members', 'collections', 'collection_members',
        'blueprints', 'blueprint_reports', 'nexus_assets', 'nexus_reports',
        'mason_posts', 'mason_post_comments', 'mason_post_likes', 'mason_post_views',
        'system_broadcasts', 'dispatch_poll_votes', 'notifications', 'audit_logs',
        'content_flags', 'global_network_status', 'global_security', 'hardware_bans',
        'heuristic_signatures', 'malware_reports', 'scout_suggestions',
        'sanctuary_support_categories', 'sanctuary_telemetry_sources', 'sanctuary_tickets',
        'sanctuary_ticket_internal_notes', 'dlc_registry', 'game_versions', 'taxonomy',
        'homestead_lab_logs', 'known_exception_rules', 'homestead_workbench_templates',
        'tracked_template_files', 'sanctuary_lexicons', 'sanctuary_schemas', 'sanctuary_themes',
        'citizen_staging_queue', 'pwa_push_subscriptions', 'system_directives',
        'keeper_email_dispatches', 'counter_shards', 'user_encrypted_keyrings',
        'donation_event_nonces', 'monthly_donation_ledgers', 'schema_migrations'
    ];
    v_required_internal_tables TEXT[] := ARRAY[
        'runtime_secrets', 'spoke_gateway_tokens', 'spoke_relink_commitments'
    ];
    v_service_only_public_tables TEXT[] := ARRAY['counter_shards', 'donation_event_nonces'];
    v_select_only_public_tables TEXT[] := ARRAY['schema_migrations', 'monthly_donation_ledgers'];
    v_missing_tables TEXT[] := ARRAY[]::TEXT[];
    v_missing_columns TEXT[] := ARRAY[]::TEXT[];
    v_rls_disabled_tables TEXT[] := ARRAY[]::TEXT[];
    v_tables_without_policies TEXT[] := ARRAY[]::TEXT[];
    v_missing_table_grants TEXT[] := ARRAY[]::TEXT[];
    v_exposed_internal_tables TEXT[] := ARRAY[]::TEXT[];
    v_missing_functions TEXT[] := ARRAY[]::TEXT[];
    v_missing_buckets TEXT[] := ARRAY[]::TEXT[];
    v_network_seeded BOOLEAN := false;
    v_active_tokens INTEGER := 0;
    v_total_public_tables INTEGER := 0;
    v_tbl TEXT;
    v_fn TEXT;
    v_has_storage BOOLEAN := false;
BEGIN
    IF NOT v_is_allowed THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Wayfinder, Admin, or verified Hub Gateway may inspect Spoke database health';
    END IF;

    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        SELECT COALESCE(MAX(version), 0),
               COALESCE(jsonb_agg(jsonb_build_object('version', version, 'name', name, 'applied_at', applied_at) ORDER BY version ASC), '[]'::jsonb)
        INTO v_current_version, v_applied_migrations
        FROM public.schema_migrations;
    END IF;

    FOREACH v_tbl IN ARRAY v_required_public_tables LOOP
        IF to_regclass('public.' || quote_ident(v_tbl)) IS NULL THEN
            v_missing_tables := array_append(v_missing_tables, 'public.' || v_tbl);
        ELSE
            v_total_public_tables := v_total_public_tables + 1;
        END IF;
    END LOOP;

    FOREACH v_tbl IN ARRAY v_required_internal_tables LOOP
        IF to_regclass('sanctuary_internal.' || quote_ident(v_tbl)) IS NULL THEN
            v_missing_tables := array_append(v_missing_tables, 'sanctuary_internal.' || v_tbl);
        END IF;
    END LOOP;

    IF to_regclass('public.mods') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'compliance_tier') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.compliance_tier');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'status_reason') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.status_reason');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'lineage_root_pubkey') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.lineage_root_pubkey');
        END IF;
    END IF;
    IF to_regclass('public.profiles') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role_scopes'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'profiles.role_scopes');
    END IF;
    IF to_regclass('public.sanctuary_tickets') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sanctuary_tickets' AND column_name = 'specialist_ids'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'sanctuary_tickets.specialist_ids');
    END IF;
    IF to_regclass('public.sanctuary_schemas') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sanctuary_schemas' AND column_name = 'schema_slot'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'sanctuary_schemas.schema_slot');
    END IF;
    IF to_regclass('public.scout_suggestions') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'scout_suggestions' AND column_name = 'dedup_blind_tag'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'scout_suggestions.dedup_blind_tag');
    END IF;
    IF to_regclass('public.global_network_status') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'global_network_status' AND column_name = 'accepting_architect_applications'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'global_network_status.accepting_architect_applications');
    END IF;

    FOR v_tbl IN
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
        ORDER BY c.relname
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = v_tbl
              AND c.relrowsecurity = true
        ) THEN
            v_rls_disabled_tables := array_append(v_rls_disabled_tables, v_tbl);
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_policies p
            WHERE p.schemaname = 'public'
              AND p.tablename = v_tbl
        ) THEN
            v_tables_without_policies := array_append(v_tables_without_policies, v_tbl);
        END IF;
    END LOOP;

    FOREACH v_tbl IN ARRAY v_required_public_tables LOOP
        IF to_regclass('public.' || quote_ident(v_tbl)) IS NULL THEN
            CONTINUE;
        END IF;

        IF v_tbl = ANY(v_service_only_public_tables) THEN
            IF has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT') THEN
                v_exposed_internal_tables := array_append(v_exposed_internal_tables, 'public.' || v_tbl);
            END IF;
        ELSIF v_tbl = ANY(v_select_only_public_tables) THEN
            IF NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSIF v_tbl = 'audit_logs' THEN
            IF NOT has_table_privilege('anon', 'public.audit_logs', 'SELECT')
               OR NOT has_table_privilege('anon', 'public.audit_logs', 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.audit_logs', 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.audit_logs', 'INSERT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSIF v_tbl = 'hardware_bans' THEN
            IF has_table_privilege('anon', 'public.hardware_bans', 'SELECT')
               OR has_table_privilege('authenticated', 'public.hardware_bans', 'SELECT') THEN
                v_exposed_internal_tables := array_append(v_exposed_internal_tables, 'public.hardware_bans');
            END IF;
            IF NOT has_table_privilege('anon', 'public.hardware_bans', 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.hardware_bans', 'INSERT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSIF v_tbl = 'profiles' THEN
            IF NOT has_column_privilege('anon', 'public.profiles', 'id', 'SELECT')
               OR NOT has_column_privilege('anon', 'public.profiles', 'username', 'SELECT')
               OR NOT has_column_privilege('anon', 'public.profiles', 'role', 'SELECT')
               OR NOT has_column_privilege('anon', 'public.profiles', 'role_scopes', 'SELECT')
               OR NOT has_table_privilege('anon', 'public.profiles', 'INSERT')
               OR NOT has_table_privilege('anon', 'public.profiles', 'UPDATE')
               OR NOT has_column_privilege('authenticated', 'public.profiles', 'id', 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.profiles', 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
               OR has_column_privilege('anon', 'public.profiles', 'is_banned', 'SELECT') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSIF v_tbl IN ('mason_post_likes', 'dispatch_poll_votes') THEN
            IF NOT has_any_column_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'UPDATE')
               OR NOT has_any_column_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'UPDATE') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        ELSE
            IF NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('anon', 'public.' || quote_ident(v_tbl), 'UPDATE')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'SELECT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'INSERT')
               OR NOT has_table_privilege('authenticated', 'public.' || quote_ident(v_tbl), 'UPDATE') THEN
                v_missing_table_grants := array_append(v_missing_table_grants, v_tbl);
            END IF;
        END IF;
    END LOOP;

    FOREACH v_tbl IN ARRAY v_required_internal_tables LOOP
        IF to_regclass('sanctuary_internal.' || quote_ident(v_tbl)) IS NOT NULL THEN
            IF has_table_privilege('anon', 'sanctuary_internal.' || quote_ident(v_tbl), 'SELECT')
               OR has_table_privilege('authenticated', 'sanctuary_internal.' || quote_ident(v_tbl), 'SELECT') THEN
                v_exposed_internal_tables := array_append(v_exposed_internal_tables, 'sanctuary_internal.' || v_tbl);
            END IF;
        END IF;
    END LOOP;

    FOREACH v_fn IN ARRAY ARRAY[
        'public.verify_spoke_gateway_handshake()',
        'public.mint_spoke_gateway_token(text,integer)',
        'public.revoke_spoke_gateway_tokens()',
        'public.get_spoke_schema_version()',
        'public.get_quarantine_lockdown_hashes()',
        'public.inspect_spoke_database_health()',
        'public.repair_spoke_database_health()',
        'public.validate_spoke_application_readiness()',
        'sanctuary_internal.is_verified_hub_gateway()'
    ] LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            v_missing_functions := array_append(v_missing_functions, v_fn);
        END IF;
    END LOOP;

    v_has_storage := to_regclass('storage.buckets') IS NOT NULL;
    IF v_has_storage THEN
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'backgrounds') THEN
            v_missing_buckets := array_append(v_missing_buckets, 'backgrounds');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'sanctuary_theme_images') THEN
            v_missing_buckets := array_append(v_missing_buckets, 'sanctuary_theme_images');
        END IF;
    END IF;

    IF to_regclass('public.content_flags') IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'content_flags'
          AND column_name = 'requested_tier'
    ) THEN
        v_missing_columns := array_append(v_missing_columns, 'content_flags.requested_tier');
    END IF;
    IF to_regclass('public.global_network_status') IS NOT NULL THEN
        SELECT EXISTS (SELECT 1 FROM public.global_network_status WHERE id = 1)
        INTO v_network_seeded;
    END IF;

    IF to_regclass('sanctuary_internal.spoke_gateway_tokens') IS NOT NULL THEN
        SELECT COUNT(*)::INTEGER
        INTO v_active_tokens
        FROM sanctuary_internal.spoke_gateway_tokens
        WHERE is_active = true
          AND (expires_at IS NULL OR expires_at > NOW());
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'is_healthy', (
            cardinality(v_missing_tables) = 0
            AND cardinality(v_missing_columns) = 0
            AND cardinality(v_rls_disabled_tables) = 0
            AND cardinality(v_tables_without_policies) = 0
            AND cardinality(v_missing_table_grants) = 0
            AND cardinality(v_exposed_internal_tables) = 0
            AND cardinality(v_missing_functions) = 0
            AND cardinality(v_missing_buckets) = 0
            AND v_network_seeded = true
            AND v_current_version >= v_expected_version
        ),
        'can_auto_repair', (
            cardinality(v_rls_disabled_tables) > 0
            OR cardinality(v_missing_table_grants) > 0
            OR cardinality(v_exposed_internal_tables) > 0
            OR cardinality(v_missing_buckets) > 0
            OR cardinality(v_missing_columns) > 0
            OR v_missing_tables <@ ARRAY[
                'public.counter_shards',
                'public.user_encrypted_keyrings',
                'public.donation_event_nonces',
                'public.monthly_donation_ledgers',
                'public.mason_signing_keys'
            ]::TEXT[] AND cardinality(v_missing_tables) > 0
            OR v_network_seeded = false
        ),
        'requires_sql_upgrade', (
            cardinality(v_missing_tables) > 0
            OR cardinality(v_missing_columns) > 0
            OR cardinality(v_tables_without_policies) > 0
            OR cardinality(v_missing_functions) > 0
            OR v_current_version < v_expected_version
        ),
        'schema_version', v_current_version,
        'expected_schema_version', v_expected_version,
        'required_tables_total', cardinality(v_required_public_tables) + cardinality(v_required_internal_tables),
        'present_public_tables', v_total_public_tables,
        'missing_tables', to_jsonb(v_missing_tables),
        'missing_columns', to_jsonb(v_missing_columns),
        'rls_disabled_tables', to_jsonb(v_rls_disabled_tables),
        'tables_without_policies', to_jsonb(v_tables_without_policies),
        'missing_table_grants', to_jsonb(v_missing_table_grants),
        'exposed_internal_tables', to_jsonb(v_exposed_internal_tables),
        'missing_functions', to_jsonb(v_missing_functions),
        'missing_storage_buckets', to_jsonb(v_missing_buckets),
        'network_status_seeded', v_network_seeded,
        'active_gateway_tokens', v_active_tokens,
        'applied_migrations', v_applied_migrations,
        'checked_at', NOW()
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.repair_spoke_database_health()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_is_allowed BOOLEAN := sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'admin')
        OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
        OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin', 'service_role');
    v_required_public_tables TEXT[] := ARRAY[
        'profiles', 'masons', 'mason_followers', 'mason_applications', 'mason_signing_keys', 'spoke_staff_applications',
        'mods', 'mod_versions', 'mod_bundles', 'mod_dependencies', 'mod_relationships',
        'version_dependencies', 'logical_conflicts', 'community_groups', 'community_group_members',
        'flavor_groups', 'flavor_group_members', 'collections', 'collection_members',
        'blueprints', 'blueprint_reports', 'nexus_assets', 'nexus_reports',
        'mason_posts', 'mason_post_comments', 'mason_post_likes', 'mason_post_views',
        'system_broadcasts', 'dispatch_poll_votes', 'notifications', 'audit_logs',
        'content_flags', 'global_network_status', 'global_security', 'hardware_bans',
        'heuristic_signatures', 'malware_reports', 'scout_suggestions',
        'sanctuary_support_categories', 'sanctuary_telemetry_sources', 'sanctuary_tickets',
        'sanctuary_ticket_internal_notes', 'dlc_registry', 'game_versions', 'taxonomy',
        'homestead_lab_logs', 'known_exception_rules', 'homestead_workbench_templates',
        'tracked_template_files', 'sanctuary_lexicons', 'sanctuary_schemas', 'sanctuary_themes',
        'citizen_staging_queue', 'pwa_push_subscriptions', 'system_directives',
        'keeper_email_dispatches', 'counter_shards', 'user_encrypted_keyrings',
        'donation_event_nonces', 'monthly_donation_ledgers', 'schema_migrations'
    ];
    v_service_only_public_tables TEXT[] := ARRAY['counter_shards', 'donation_event_nonces'];
    v_select_only_public_tables TEXT[] := ARRAY['schema_migrations', 'monthly_donation_ledgers'];
    v_repairs TEXT[] := ARRAY[]::TEXT[];
    v_tbl TEXT;
BEGIN
    IF NOT v_is_allowed THEN
        RAISE EXCEPTION 'Forbidden: Only Spoke Wayfinder, Admin, or verified Hub Gateway may repair Spoke database health';
    END IF;

    EXECUTE 'GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role';
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'sanctuary_internal') THEN
        EXECUTE 'REVOKE ALL ON SCHEMA sanctuary_internal FROM PUBLIC';
        EXECUTE 'GRANT USAGE ON SCHEMA sanctuary_internal TO anon, authenticated, service_role';
    END IF;

    IF to_regclass('public.counter_shards') IS NULL THEN
        EXECUTE 'CREATE TABLE IF NOT EXISTS public.counter_shards (
            entity_kind TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            shard SMALLINT NOT NULL CHECK (shard BETWEEN 0 AND 15),
            pending_delta BIGINT NOT NULL DEFAULT 0,
            updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
            PRIMARY KEY (entity_kind, entity_id, shard)
        )';
        EXECUTE 'ALTER TABLE public.counter_shards ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "service_role_counter_shards" ON public.counter_shards';
        EXECUTE 'CREATE POLICY "service_role_counter_shards" ON public.counter_shards FOR ALL TO service_role USING (true) WITH CHECK (true)';
        v_repairs := array_append(v_repairs, 'created_table:public.counter_shards');
    END IF;

    IF to_regclass('public.user_encrypted_keyrings') IS NULL THEN
        EXECUTE 'CREATE TABLE IF NOT EXISTS public.user_encrypted_keyrings (
            user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
            staging_secret_v2 TEXT NOT NULL CHECK (length(staging_secret_v2) BETWEEN 32 AND 4096),
            updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
        )';
        EXECUTE 'ALTER TABLE public.user_encrypted_keyrings ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_select" ON public.user_encrypted_keyrings';
        EXECUTE 'CREATE POLICY "spoke_user_encrypted_keyrings_select" ON public.user_encrypted_keyrings FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_insert" ON public.user_encrypted_keyrings';
        EXECUTE 'CREATE POLICY "spoke_user_encrypted_keyrings_insert" ON public.user_encrypted_keyrings FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()))';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_update" ON public.user_encrypted_keyrings';
        EXECUTE 'CREATE POLICY "spoke_user_encrypted_keyrings_update" ON public.user_encrypted_keyrings FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()))';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_delete" ON public.user_encrypted_keyrings';
        EXECUTE 'CREATE POLICY "spoke_user_encrypted_keyrings_delete" ON public.user_encrypted_keyrings FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()))';
        v_repairs := array_append(v_repairs, 'created_table:public.user_encrypted_keyrings');
    END IF;

    IF to_regclass('public.donation_event_nonces') IS NULL THEN
        EXECUTE 'CREATE TABLE IF NOT EXISTS public.donation_event_nonces (
            tx_hash TEXT PRIMARY KEY,
            processed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )';
        EXECUTE 'ALTER TABLE public.donation_event_nonces ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "service_role_donation_event_nonces" ON public.donation_event_nonces';
        EXECUTE 'CREATE POLICY "service_role_donation_event_nonces" ON public.donation_event_nonces FOR ALL TO service_role USING (true) WITH CHECK (true)';
        v_repairs := array_append(v_repairs, 'created_table:public.donation_event_nonces');
    END IF;

    IF to_regclass('public.monthly_donation_ledgers') IS NULL THEN
        EXECUTE 'CREATE TABLE IF NOT EXISTS public.monthly_donation_ledgers (
            month_key TEXT NOT NULL,
            target_id TEXT NOT NULL,
            covered_cents BIGINT NOT NULL DEFAULT 0,
            stripe_fees_cents BIGINT NOT NULL DEFAULT 0,
            net_received_cents BIGINT NOT NULL DEFAULT 0,
            tx_nonces JSONB NOT NULL DEFAULT ''[]''::jsonb,
            updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
            PRIMARY KEY (month_key, target_id)
        )';
        EXECUTE 'ALTER TABLE public.monthly_donation_ledgers ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers';
        EXECUTE 'CREATE POLICY "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers FOR SELECT TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_oversight_or_wayfinder())';
        EXECUTE 'DROP POLICY IF EXISTS "service_role_monthly_donation_ledgers" ON public.monthly_donation_ledgers';
        EXECUTE 'CREATE POLICY "service_role_monthly_donation_ledgers" ON public.monthly_donation_ledgers FOR ALL TO service_role USING (true) WITH CHECK (true)';
        v_repairs := array_append(v_repairs, 'created_table:public.monthly_donation_ledgers');
    END IF;

    IF to_regclass('public.mason_signing_keys') IS NULL THEN
        EXECUTE 'CREATE TABLE IF NOT EXISTS public.mason_signing_keys (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            mason_id UUID NOT NULL REFERENCES public.masons(id) ON DELETE CASCADE,
            profile_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
            public_key_b64 TEXT NOT NULL CHECK (char_length(public_key_b64) BETWEEN 42 AND 48),
            key_fingerprint TEXT NOT NULL CHECK (char_length(key_fingerprint) BETWEEN 16 AND 64),
            key_slot_label TEXT NOT NULL DEFAULT ''Primary Studio Rig'' CHECK (char_length(key_slot_label) BETWEEN 1 AND 80),
            rotated_from_pubkey TEXT,
            rotation_cert_sig_b64 TEXT,
            fido2_attested_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
            revoked_at TIMESTAMP WITH TIME ZONE,
            revocation_reason TEXT,
            created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
            UNIQUE (mason_id, public_key_b64)
        )';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_mason_signing_keys_mason_id ON public.mason_signing_keys(mason_id)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_mason_signing_keys_profile_id ON public.mason_signing_keys(profile_id)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_mason_signing_keys_pubkey ON public.mason_signing_keys(public_key_b64)';
        EXECUTE 'ALTER TABLE public.mason_signing_keys ENABLE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_mason_signing_keys_select" ON public.mason_signing_keys';
        EXECUTE 'CREATE POLICY "spoke_mason_signing_keys_select" ON public.mason_signing_keys FOR SELECT TO anon, authenticated USING (true)';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_mason_signing_keys_insert" ON public.mason_signing_keys';
        EXECUTE 'CREATE POLICY "spoke_mason_signing_keys_insert" ON public.mason_signing_keys FOR INSERT TO anon, authenticated WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()))';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_mason_signing_keys_update" ON public.mason_signing_keys';
        EXECUTE 'CREATE POLICY "spoke_mason_signing_keys_update" ON public.mason_signing_keys FOR UPDATE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway())) WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()))';
        v_repairs := array_append(v_repairs, 'created_table:public.mason_signing_keys');
    END IF;

    IF to_regclass('public.mods') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS compliance_tier INTEGER DEFAULT 0';
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS status_reason TEXT';
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS lineage_root_pubkey TEXT';
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS genesis_dna_hash TEXT';
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS latest_manifest_sig_b64 TEXT';
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS latest_signed_payload_sha256 TEXT';
    END IF;
    IF to_regclass('public.mod_versions') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.mod_versions ADD COLUMN IF NOT EXISTS signer_pubkey_b64 TEXT';
        EXECUTE 'ALTER TABLE public.mod_versions ADD COLUMN IF NOT EXISTS manifest_sig_b64 TEXT';
        EXECUTE 'ALTER TABLE public.mod_versions ADD COLUMN IF NOT EXISTS prev_signature_sha256 TEXT';
    END IF;
    IF to_regclass('public.profiles') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role_scopes TEXT[]';
    END IF;
    IF to_regclass('public.sanctuary_tickets') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.sanctuary_tickets ADD COLUMN IF NOT EXISTS specialist_ids UUID[] DEFAULT ARRAY[]::UUID[]';
    END IF;
    IF to_regclass('public.sanctuary_schemas') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.sanctuary_schemas ADD COLUMN IF NOT EXISTS schema_slot TEXT NOT NULL DEFAULT ''draft''';
        EXECUTE 'ALTER TABLE public.sanctuary_schemas ADD COLUMN IF NOT EXISTS test_min_role TEXT NOT NULL DEFAULT ''architect''';
    END IF;
    IF to_regclass('public.scout_suggestions') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.scout_suggestions ADD COLUMN IF NOT EXISTS dedup_blind_tag TEXT';
    END IF;
    IF to_regclass('public.content_flags') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.content_flags ADD COLUMN IF NOT EXISTS requested_tier SMALLINT';
        EXECUTE 'ALTER TABLE public.content_flags ALTER COLUMN reporter_id DROP NOT NULL';
    END IF;
    IF to_regclass('public.global_network_status') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.global_network_status ADD COLUMN IF NOT EXISTS accepting_architect_applications BOOLEAN NOT NULL DEFAULT false';
        EXECUTE 'ALTER TABLE public.global_network_status ADD COLUMN IF NOT EXISTS accepting_oversight_applications BOOLEAN NOT NULL DEFAULT false';
    END IF;

    FOR v_tbl IN
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND c.relrowsecurity = false
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
        v_repairs := array_append(v_repairs, 'enabled_rls:public.' || v_tbl);
    END LOOP;

    FOREACH v_tbl IN ARRAY ARRAY['runtime_secrets', 'spoke_gateway_tokens', 'spoke_relink_commitments'] LOOP
        IF to_regclass('sanctuary_internal.' || quote_ident(v_tbl)) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE sanctuary_internal.%I ENABLE ROW LEVEL SECURITY', v_tbl);
            EXECUTE format('REVOKE ALL ON TABLE sanctuary_internal.%I FROM PUBLIC, anon, authenticated', v_tbl);
            EXECUTE format('GRANT ALL ON TABLE sanctuary_internal.%I TO service_role', v_tbl);
        END IF;
    END LOOP;

    FOREACH v_tbl IN ARRAY v_required_public_tables LOOP
        IF to_regclass('public.' || quote_ident(v_tbl)) IS NULL THEN
            CONTINUE;
        END IF;

        IF v_tbl = ANY(v_service_only_public_tables) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
            EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_tbl);
        ELSIF v_tbl = ANY(v_select_only_public_tables) THEN
            EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
            EXECUTE format('GRANT SELECT ON TABLE public.%I TO anon, authenticated, service_role', v_tbl);
            EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_tbl);
        ELSIF v_tbl = 'audit_logs' THEN
            EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
            EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO anon, authenticated', v_tbl);
            EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_tbl);
        ELSIF v_tbl = 'hardware_bans' THEN
            EXECUTE 'DROP POLICY IF EXISTS "spoke_hardware_bans_select" ON public.hardware_bans';
            EXECUTE 'REVOKE SELECT ON TABLE public.hardware_bans FROM PUBLIC, anon, authenticated';
            EXECUTE 'GRANT INSERT, UPDATE, DELETE ON TABLE public.hardware_bans TO anon, authenticated';
            EXECUTE 'GRANT ALL ON TABLE public.hardware_bans TO service_role';
        ELSIF v_tbl = 'profiles' THEN
            EXECUTE 'REVOKE SELECT ON TABLE public.profiles FROM PUBLIC, anon, authenticated';
            EXECUTE 'GRANT SELECT (id, username, role, role_scopes) ON public.profiles TO anon, authenticated';
            EXECUTE 'GRANT INSERT, UPDATE, DELETE ON TABLE public.profiles TO anon, authenticated';
            EXECUTE 'GRANT ALL ON TABLE public.profiles TO service_role';
        ELSIF v_tbl = 'mason_post_likes' THEN
            EXECUTE 'REVOKE SELECT ON TABLE public.mason_post_likes FROM PUBLIC, anon';
            EXECUTE 'GRANT SELECT (id, post_id) ON public.mason_post_likes TO anon';
            EXECUTE 'GRANT SELECT (id, post_id, user_id) ON public.mason_post_likes TO authenticated';
            EXECUTE 'GRANT INSERT, UPDATE, DELETE ON TABLE public.mason_post_likes TO anon, authenticated';
            EXECUTE 'GRANT ALL ON TABLE public.mason_post_likes TO service_role';
        ELSIF v_tbl = 'dispatch_poll_votes' THEN
            EXECUTE 'REVOKE SELECT ON TABLE public.dispatch_poll_votes FROM PUBLIC, anon';
            EXECUTE 'GRANT SELECT (id, broadcast_id, poll_id, option_id) ON public.dispatch_poll_votes TO anon';
            EXECUTE 'GRANT SELECT (id, broadcast_id, poll_id, option_id, user_id) ON public.dispatch_poll_votes TO authenticated';
            EXECUTE 'GRANT INSERT, UPDATE, DELETE ON TABLE public.dispatch_poll_votes TO anon, authenticated';
            EXECUTE 'GRANT ALL ON TABLE public.dispatch_poll_votes TO service_role';
        ELSE
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO anon, authenticated, service_role', v_tbl);
        END IF;
    END LOOP;
    v_repairs := array_append(v_repairs, 'verified_table_grants');

    IF to_regclass('storage.buckets') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'backgrounds') THEN
            INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
            VALUES ('backgrounds', 'backgrounds', true, 262144, ARRAY['image/webp'])
            ON CONFLICT (id) DO NOTHING;
            v_repairs := array_append(v_repairs, 'created_bucket:backgrounds');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'sanctuary_theme_images') THEN
            INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
            VALUES ('sanctuary_theme_images', 'sanctuary_theme_images', true, 262144, ARRAY['image/webp'])
            ON CONFLICT (id) DO NOTHING;
            EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_select" ON storage.objects';
            EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_insert" ON storage.objects';
            EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_update" ON storage.objects';
            EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_delete" ON storage.objects';
            EXECUTE 'CREATE POLICY "spoke_theme_images_select" ON storage.objects FOR SELECT TO public USING (bucket_id = ''sanctuary_theme_images'')';
            EXECUTE 'CREATE POLICY "spoke_theme_images_insert" ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
            EXECUTE 'CREATE POLICY "spoke_theme_images_update" ON storage.objects FOR UPDATE TO anon, authenticated USING (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff())) WITH CHECK (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
            EXECUTE 'CREATE POLICY "spoke_theme_images_delete" ON storage.objects FOR DELETE TO anon, authenticated USING (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
            v_repairs := array_append(v_repairs, 'created_bucket:sanctuary_theme_images');
        END IF;
    END IF;

    IF to_regclass('public.global_network_status') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.global_network_status WHERE id = 1
    ) THEN
        INSERT INTO public.global_network_status (id, defcon_level, status_message)
        VALUES (1, 5, 'Network Secure. All systems nominal.')
        ON CONFLICT (id) DO NOTHING;
        v_repairs := array_append(v_repairs, 'seeded:global_network_status');
    END IF;

    IF to_regclass('public.sanctuary_schemas') IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sanctuary_schemas' AND column_name = 'schema_slot')
       AND NOT EXISTS (SELECT 1 FROM public.sanctuary_schemas WHERE schema_slot = 'live') THEN
        UPDATE public.sanctuary_schemas
        SET schema_slot = 'live'
        WHERE id = (
            SELECT id
            FROM public.sanctuary_schemas
            WHERE LOWER(id) <> 'default'
            ORDER BY version DESC NULLS LAST, created_at ASC
            LIMIT 1
        );
    END IF;

    PERFORM pg_notify('pgrst', 'reload schema');
    v_repairs := array_append(v_repairs, 'reloaded_postgrest_schema_cache');

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
        INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
        VALUES (
            'Executed Spoke Database Self-Repair',
            'spoke_node_status',
            'Database Health & Permissions',
            (SELECT auth.uid()),
            'Applied repairs: ' || array_to_string(v_repairs, ', ')
        );
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'repairs_applied', to_jsonb(v_repairs),
        'health', public.inspect_spoke_database_health()
    );
END;
$$;

REVOKE ALL ON FUNCTION public.inspect_spoke_database_health() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.repair_spoke_database_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.inspect_spoke_database_health() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.repair_spoke_database_health() TO anon, authenticated, service_role;

INSERT INTO public.schema_migrations (version, name) VALUES
    (19, '0019_concurrency_and_privilege_hardening')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
