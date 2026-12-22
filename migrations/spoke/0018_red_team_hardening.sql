-- ============================================================================
-- SANCTUARY OS - SPOKE MIGRATION v18 (0018_red_team_hardening.sql)
-- Red-Team CRIT-02 / MED-03 / MED-01 (additive; baseline readiness requirement remains v16).
-- 1. CRIT-02: public.hardware_bans INSERT is restricted to the verified Hub gateway and Spoke staff. Standalone /
--    External self-bans go through the atomic `public.submit_self_hardware_ban()` RPC, which suspends the
--    caller's own Spoke profile in the same transaction.
-- 2. MED-03: auth.sessions scrubber trigger attachment outcome is recorded (no silent swallow) and exposed via
--    `public.get_spoke_zero_pii_scrubber_status()` for the Readiness Validator.
-- 3. MED-01: versioned signature algorithm tags (mason_signing_keys.key_algorithm, mods.lineage_root_algorithm).
-- 4. Re-publishes the current health inspector / readiness validator / self-repair RPCs (fixes false grant drift).
-- 5. Installs apply_signed_spoke_schema_release(): future releases apply with one Wayfinder click (Ed25519-signed).
-- ============================================================================

DROP POLICY IF EXISTS "spoke_hardware_bans_insert" ON public.hardware_bans;
CREATE POLICY "spoke_hardware_bans_insert" ON public.hardware_bans
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
    );

CREATE OR REPLACE FUNCTION public.submit_self_hardware_ban(
    p_hwid_hash TEXT,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_hash TEXT := lower(btrim(COALESCE(p_hwid_hash, '')));
    v_reason TEXT := btrim(COALESCE(p_reason, ''));
    v_already_banned BOOLEAN := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF v_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid hardware hash';
    END IF;
    IF v_reason NOT IN ('Nuclear Override', 'Malware Evasion') THEN
        RAISE EXCEPTION 'Invalid self-ban reason';
    END IF;

    SELECT COALESCE(is_banned, false) INTO v_already_banned
    FROM public.profiles
    WHERE id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found';
    END IF;
    IF v_already_banned THEN
        RETURN jsonb_build_object('ok', true, 'recorded', false, 'reason', 'already_suspended');
    END IF;

    PERFORM set_config('sanctuary.internal_rpc', 'true', true);
    UPDATE public.profiles
    SET is_banned = true,
        blacklist_reason = v_reason
    WHERE id = v_uid;
    PERFORM set_config('sanctuary.internal_rpc', 'false', true);

    INSERT INTO public.hardware_bans (hwid_hash, reason, banned_by)
    VALUES (v_hash, v_reason, NULL)
    ON CONFLICT (hwid_hash) DO NOTHING;

    RETURN jsonb_build_object('ok', true, 'recorded', true);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_self_hardware_ban(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_self_hardware_ban(TEXT, TEXT) TO authenticated, service_role;

DO $$
DECLARE
    v_status TEXT;
BEGIN
    BEGIN
        EXECUTE 'DROP TRIGGER IF EXISTS trg_sanctuary_scrub_spoke_auth_session_pii ON auth.sessions';
        EXECUTE 'CREATE TRIGGER trg_sanctuary_scrub_spoke_auth_session_pii BEFORE INSERT OR UPDATE ON auth.sessions FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.scrub_spoke_auth_session_pii_trigger()';
        v_status := 'attached';
    EXCEPTION WHEN OTHERS THEN
        v_status := 'unavailable:' || SQLSTATE;
        RAISE WARNING 'Sanctuary OS: auth.sessions PII scrubber trigger could not be attached (%: %). The 15-minute watchdog sweep remains the fallback.', SQLSTATE, SQLERRM;
    END;

    IF to_regclass('sanctuary_internal.runtime_secrets') IS NOT NULL THEN
        INSERT INTO sanctuary_internal.runtime_secrets (key, value, updated_at)
        VALUES ('auth_session_scrub_trigger_status', v_status, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW();
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_spoke_zero_pii_scrubber_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_trigger_attached BOOLEAN := false;
    v_pii_rows INTEGER := NULL;
    v_last_sweep BIGINT := 0;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = to_regclass('auth.sessions')
          AND tgname = 'trg_sanctuary_scrub_spoke_auth_session_pii'
          AND NOT tgisinternal
    ) INTO v_trigger_attached;

    BEGIN
        SELECT COUNT(*)::INTEGER INTO v_pii_rows
        FROM auth.sessions
        WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
    EXCEPTION WHEN OTHERS THEN
        v_pii_rows := NULL;
    END;

    BEGIN
        v_last_sweep := COALESCE(NULLIF(sanctuary_internal.read_runtime_secret('last_spoke_watchdog_sweep_epoch'), '')::BIGINT, 0);
    EXCEPTION WHEN OTHERS THEN
        v_last_sweep := 0;
    END;

    -- Aggregate counts only (zero row-level PII is ever returned).
    RETURN jsonb_build_object(
        'session_trigger_attached', v_trigger_attached,
        'sessions_with_pii', v_pii_rows,
        'last_watchdog_sweep_epoch', v_last_sweep,
        'mode', CASE WHEN v_trigger_attached THEN 'realtime_trigger' ELSE 'watchdog_sweep_15m' END
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_spoke_zero_pii_scrubber_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_zero_pii_scrubber_status() TO anon, authenticated, service_role;

-- Red-Team MED-01 signature agility: versioned algorithm tags so ML-DSA-87 (FIPS 204) keys can drop in later without
-- a schema break. Only 'ed25519' is accepted by game-gateway today (unknown algorithms fail closed). NOTE: future
-- ML-DSA public keys (~3.5 KB base64) should de-duplicate on key_fingerprint rather than the public_key_b64 btree.
ALTER TABLE IF EXISTS public.mason_signing_keys
    ADD COLUMN IF NOT EXISTS key_algorithm TEXT NOT NULL DEFAULT 'ed25519';
ALTER TABLE IF EXISTS public.mason_signing_keys DROP CONSTRAINT IF EXISTS chk_mason_signing_keys_algorithm;
ALTER TABLE IF EXISTS public.mason_signing_keys
    ADD CONSTRAINT chk_mason_signing_keys_algorithm
    CHECK (key_algorithm IN ('ed25519', 'ml-dsa-87', 'hybrid-ed25519-ml-dsa-87'));
ALTER TABLE IF EXISTS public.mason_signing_keys DROP CONSTRAINT IF EXISTS mason_signing_keys_public_key_b64_check;
ALTER TABLE IF EXISTS public.mason_signing_keys DROP CONSTRAINT IF EXISTS chk_mason_signing_keys_pubkey_len;
ALTER TABLE IF EXISTS public.mason_signing_keys
    ADD CONSTRAINT chk_mason_signing_keys_pubkey_len CHECK (
        (key_algorithm = 'ed25519' AND char_length(public_key_b64) BETWEEN 42 AND 48)
        OR (key_algorithm <> 'ed25519' AND char_length(public_key_b64) BETWEEN 42 AND 8192)
    );

ALTER TABLE IF EXISTS public.mods
    ADD COLUMN IF NOT EXISTS lineage_root_algorithm TEXT;
ALTER TABLE IF EXISTS public.mods DROP CONSTRAINT IF EXISTS chk_mods_lineage_root_algorithm;
ALTER TABLE IF EXISTS public.mods
    ADD CONSTRAINT chk_mods_lineage_root_algorithm
    CHECK (lineage_root_algorithm IS NULL OR lineage_root_algorithm IN ('ed25519', 'ml-dsa-87', 'hybrid-ed25519-ml-dsa-87'));
UPDATE public.mods
SET lineage_root_algorithm = 'ed25519'
WHERE lineage_root_pubkey IS NOT NULL AND btrim(lineage_root_pubkey) <> '' AND lineage_root_algorithm IS NULL;

-- 4. Health-inspector parity: v16 Spokes bootstrapped from migrations/spoke/0016 carry an OLDER
--    inspect_spoke_database_health() / validate_spoke_application_readiness() / repair_spoke_database_health() that
--    used table-level SELECT checks and falsely reported the intentional column-level / revoked-SELECT lockdowns on
--    profiles, mason_post_likes, dispatch_poll_votes, and hardware_bans as "missing Data API grants" drift.
--    Re-publish the current schema.sql definitions so every v18 Spoke audits itself with the same logic.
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

    IF to_regclass('public.content_flags') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.content_flags ADD COLUMN IF NOT EXISTS requested_tier SMALLINT';
        EXECUTE 'ALTER TABLE public.content_flags ALTER COLUMN reporter_id DROP NOT NULL';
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

    IF to_regclass('public.content_flags') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.content_flags ADD COLUMN IF NOT EXISTS requested_tier SMALLINT';
        EXECUTE 'ALTER TABLE public.content_flags ALTER COLUMN reporter_id DROP NOT NULL';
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
        EXECUTE 'CREATE POLICY "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers FOR SELECT TO public USING (true)';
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

-- 5. One-click signed schema releases. Future Spoke releases are applied by the Wayfinder with a single button:
--    this RPC accepts ONLY SQL signed offline by the Keepers Ed25519 release key (verified in-database with
--    pgsodium), only the next sequential version, and only when invoked by the verified Hub gateway relaying a
--    Wayfinder-authorized request or by a local Spoke Wayfinder (Standalone). Keepers Core cannot run arbitrary
--    SQL through it, and a hijacked session cannot either: unsigned or altered text is refused before execution.
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pgsodium;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Sanctuary OS: pgsodium unavailable (%); one-click signed Spoke updates fall back to the manual SQL Editor path.', SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION public.apply_signed_spoke_schema_release(
    p_version INTEGER,
    p_sql TEXT,
    p_signature_b64 TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, extensions, pg_temp
AS $$
DECLARE
    v_release_pubkey CONSTANT BYTEA := decode('a4369aa6a3191fc7c7b27726b981f9bf1faf05087c2b03e82bd3e1f0afb6babc', 'hex');
    v_current INTEGER := 0;
    v_sig BYTEA;
    v_hash TEXT;
    v_ok BOOLEAN := false;
    v_is_gateway BOOLEAN := false;
    v_is_local_wayfinder BOOLEAN := false;
BEGIN
    BEGIN
        v_is_gateway := COALESCE(sanctuary_internal.is_verified_hub_gateway(), false);
    EXCEPTION WHEN OTHERS THEN
        v_is_gateway := false;
    END;
    v_is_local_wayfinder := EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = (SELECT auth.uid())
          AND lower(COALESCE(role, '')) IN ('wayfinder', 'admin')
          AND COALESCE(is_banned, false) = false
    );
    IF NOT (v_is_gateway OR v_is_local_wayfinder) THEN
        RAISE EXCEPTION 'Forbidden: only the Spoke Wayfinder can apply schema releases';
    END IF;

    -- Serialize concurrent apply attempts so two Wayfinder clicks cannot race on v_current + 1.
    PERFORM pg_advisory_xact_lock(hashtext('sanctuary_apply_signed_spoke_schema_release'));

    IF p_sql IS NULL OR octet_length(p_sql) = 0 OR octet_length(p_sql) > 1572864 THEN
        RAISE EXCEPTION 'INVALID_RELEASE_PAYLOAD: release SQL must be between 1 byte and 1.5 MiB';
    END IF;

    SELECT COALESCE(MAX(version), 0) INTO v_current FROM public.schema_migrations;
    IF p_version IS NULL OR p_version <> v_current + 1 THEN
        RAISE EXCEPTION 'OUT_OF_ORDER_RELEASE: Spoke is on v%, expected release v%', v_current, v_current + 1;
    END IF;

    IF to_regnamespace('pgsodium') IS NULL THEN
        RAISE EXCEPTION 'SIGNED_RELEASES_UNAVAILABLE: pgsodium is not installed on this Spoke';
    END IF;

    BEGIN
        v_sig := decode(COALESCE(p_signature_b64, ''), 'base64');
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'INVALID_RELEASE_SIGNATURE: malformed base64 signature';
    END;
    IF v_sig IS NULL OR octet_length(v_sig) <> 64 OR octet_length(v_release_pubkey) <> 32 THEN
        RAISE EXCEPTION 'INVALID_RELEASE_SIGNATURE: Ed25519 signature must be 64 bytes';
    END IF;

    v_hash := encode(digest(convert_to(p_sql, 'UTF8'), 'sha256'), 'hex');
    BEGIN
        EXECUTE 'SELECT pgsodium.crypto_sign_verify_detached($1, $2, $3)'
        INTO v_ok
        USING v_sig,
              convert_to('sanctuary-spoke-release:v1|' || p_version::text || '|' || v_hash, 'UTF8'),
              v_release_pubkey;
    EXCEPTION WHEN OTHERS THEN
        v_ok := false;
    END;
    IF NOT COALESCE(v_ok, false) THEN
        RAISE EXCEPTION 'INVALID_RELEASE_SIGNATURE: release v% is not signed by Keepers Core', p_version;
    END IF;

    EXECUTE p_sql;

    IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = p_version) THEN
        RAISE EXCEPTION 'Release v% executed but did not register in schema_migrations', p_version;
    END IF;

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
        INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
        VALUES (
            'Applied Signed Spoke Schema Release',
            'schema_migrations',
            'v' || p_version::text,
            (SELECT auth.uid()),
            'sha256 ' || v_hash || CASE WHEN v_is_gateway THEN ' (Wayfinder via Hub gateway)' ELSE ' (local Wayfinder)' END
        );
    END IF;

    RETURN jsonb_build_object('ok', true, 'applied_version', p_version, 'sha256', v_hash);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_signed_spoke_schema_release(INTEGER, TEXT, TEXT) FROM PUBLIC;
-- `anon` is required so the verified Hub gateway (which connects with the anon key + x-sanctuary-gateway-token)
-- can invoke this RPC; caller authorization is enforced strictly via `is_verified_hub_gateway()` or local Wayfinder JWT.
GRANT EXECUTE ON FUNCTION public.apply_signed_spoke_schema_release(INTEGER, TEXT, TEXT) TO anon, authenticated, service_role;
INSERT INTO public.schema_migrations (version, name) VALUES
    (18, '0018_red_team_hardening')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
