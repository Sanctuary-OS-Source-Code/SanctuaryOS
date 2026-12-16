-- ============================================================================
-- SANCTUARY OS — SPOKE MIGRATION 0011 (SCHEMA VERSION 12)
-- Spoke Database Health Diagnostics, Data API Grant Verification & 1-Click Self-Repair
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inspect_spoke_database_health()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_is_allowed BOOLEAN := sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'admin')
        OR COALESCE(auth.role(), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin');
    v_expected_version INTEGER := 12;
    v_current_version INTEGER := 0;
    v_applied_migrations JSONB := '[]'::jsonb;
    v_required_public_tables TEXT[] := ARRAY[
        'profiles', 'masons', 'mason_followers', 'mason_applications', 'spoke_staff_applications',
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

    -- Critical evolutionary column checks across migrations v4–v11
    IF to_regclass('public.mods') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'compliance_tier') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.compliance_tier');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mods' AND column_name = 'status_reason') THEN
            v_missing_columns := array_append(v_missing_columns, 'mods.status_reason');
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

    -- RLS enablement & policy presence across all existing public base tables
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

    -- Data API role grants on gateway-proxied public tables + internal table isolation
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

    -- Required gateway & security RPCs
    FOREACH v_fn IN ARRAY ARRAY[
        'public.verify_spoke_gateway_handshake()',
        'public.mint_spoke_gateway_token(text,integer)',
        'public.revoke_spoke_gateway_tokens()',
        'public.get_spoke_schema_version()',
        'public.get_quarantine_lockdown_hashes()',
        'public.inspect_spoke_database_health()',
        'public.repair_spoke_database_health()',
        'sanctuary_internal.is_verified_hub_gateway()'
    ] LOOP
        IF to_regprocedure(v_fn) IS NULL THEN
            v_missing_functions := array_append(v_missing_functions, v_fn);
        END IF;
    END LOOP;

    -- Storage buckets check
    v_has_storage := to_regclass('storage.buckets') IS NOT NULL;
    IF v_has_storage THEN
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'backgrounds') THEN
            v_missing_buckets := array_append(v_missing_buckets, 'backgrounds');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'sanctuary_theme_images') THEN
            v_missing_buckets := array_append(v_missing_buckets, 'sanctuary_theme_images');
        END IF;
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
                'public.monthly_donation_ledgers'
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
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_is_allowed BOOLEAN := sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'admin')
        OR COALESCE(auth.role(), '') = 'service_role'
        OR session_user IN ('postgres', 'supabase_admin');
    v_required_public_tables TEXT[] := ARRAY[
        'profiles', 'masons', 'mason_followers', 'mason_applications', 'spoke_staff_applications',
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

    -- 1. Schema usage grants
    EXECUTE 'GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role';
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'sanctuary_internal') THEN
        EXECUTE 'REVOKE ALL ON SCHEMA sanctuary_internal FROM PUBLIC';
        EXECUTE 'GRANT USAGE ON SCHEMA sanctuary_internal TO anon, authenticated, service_role';
    END IF;

    -- 1b. Self-heal additive evolutionary tables & columns from v2–v11 if absent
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

    IF to_regclass('public.mods') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS compliance_tier INTEGER DEFAULT 0';
        EXECUTE 'ALTER TABLE public.mods ADD COLUMN IF NOT EXISTS status_reason TEXT';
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
    IF to_regclass('public.global_network_status') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.global_network_status ADD COLUMN IF NOT EXISTS accepting_architect_applications BOOLEAN NOT NULL DEFAULT false';
        EXECUTE 'ALTER TABLE public.global_network_status ADD COLUMN IF NOT EXISTS accepting_oversight_applications BOOLEAN NOT NULL DEFAULT false';
    END IF;

    -- 2. Re-enable RLS on every public base table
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

    -- 3. Lock down internal secrets & gateway tokens tables
    FOREACH v_tbl IN ARRAY ARRAY['runtime_secrets', 'spoke_gateway_tokens', 'spoke_relink_commitments'] LOOP
        IF to_regclass('sanctuary_internal.' || quote_ident(v_tbl)) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE sanctuary_internal.%I ENABLE ROW LEVEL SECURITY', v_tbl);
            EXECUTE format('REVOKE ALL ON TABLE sanctuary_internal.%I FROM PUBLIC, anon, authenticated', v_tbl);
            EXECUTE format('GRANT ALL ON TABLE sanctuary_internal.%I TO service_role', v_tbl);
        END IF;
    END LOOP;

    -- 4. Restore Data API role privileges matching Sanctuary RLS architecture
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
            -- Immutable append-only audit log: SELECT + INSERT only for Data API roles
            EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
            EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO anon, authenticated', v_tbl);
            EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_tbl);
        ELSE
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO anon, authenticated, service_role', v_tbl);
        END IF;
    END LOOP;
    v_repairs := array_append(v_repairs, 'verified_table_grants');

    -- 5. Recreate missing Storage buckets & policies (512 KB raster-only public buckets)
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'backgrounds') THEN
            INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
            VALUES ('backgrounds', 'backgrounds', true, 524288, ARRAY['image/webp', 'image/png', 'image/jpeg'])
            ON CONFLICT (id) DO NOTHING;
            v_repairs := array_append(v_repairs, 'created_bucket:backgrounds');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'sanctuary_theme_images') THEN
            INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
            VALUES ('sanctuary_theme_images', 'sanctuary_theme_images', true, 524288, ARRAY['image/webp', 'image/png', 'image/jpeg'])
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

    -- 6. Seed global_network_status row 1 & ensure live schema_slot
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

    -- 7. Reload PostgREST schema cache
    PERFORM pg_notify('pgrst', 'reload schema');
    v_repairs := array_append(v_repairs, 'reloaded_postgrest_schema_cache');

    -- 8. Record self-repair in immutable Spoke audit trail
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

INSERT INTO public.schema_migrations (version, name)
VALUES (12, '0012_spoke_database_health_and_self_repair')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 12);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;
