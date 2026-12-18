-- ============================================================================
-- SANCTUARY OS SPOKE MIGRATION 0013: ZERO-PII & STATUTORY COMPLIANCE HARDENING
-- ============================================================================
-- 1. Drops public.profiles.email & last_donation_at; scrubs auth.sessions IP/UA
-- 2. Restricts get_quarantine_lockdown_hashes() strictly to Tier 8 (Malware ONLY)
-- 3. Locks dmca_strike_count & cloud_publishing_revoked against self-edit & relink reset
-- 4. Enforces § 512(i) cloud_publishing_revoked across Verified Mason & RLS publishing helpers
-- 5. Hardens spoke_audit_logs_select, spoke_mason_posts_select, and Storage EXIF WebP limits

DROP INDEX IF EXISTS public.idx_spoke_profiles_lower_email;

ALTER TABLE IF EXISTS public.profiles
    ADD COLUMN IF NOT EXISTS dev_build_until TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS donation_credit_cents INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS total_months_unlocked INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS web_dev_channel_enabled BOOLEAN DEFAULT false,
    ADD COLUMN IF NOT EXISTS dmca_strike_count SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cloud_publishing_revoked BOOLEAN NOT NULL DEFAULT false,
    DROP COLUMN IF EXISTS email,
    DROP COLUMN IF EXISTS last_donation_at;

REVOKE SELECT (donation_credit_cents, blacklist_reason, comm_blacklist_reason, dmca_strike_count) ON public.profiles FROM anon;

ALTER TABLE IF EXISTS public.nexus_assets
    ADD COLUMN IF NOT EXISTS compliance_tier INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE IF EXISTS public.sanctuary_themes
    ADD COLUMN IF NOT EXISTS compliance_tier INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE IF EXISTS public.global_network_status
    ADD COLUMN IF NOT EXISTS baseline_game_version TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS incoming_game_version TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS patch_notes_url TEXT DEFAULT NULL;

ALTER TABLE IF EXISTS public.game_versions
    ADD COLUMN IF NOT EXISTS patch_notes_url TEXT DEFAULT NULL;

CREATE OR REPLACE FUNCTION sanctuary_internal.spoke_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT lower(COALESCE((
        SELECT p.role
        FROM public.profiles p
        WHERE p.id = (SELECT auth.uid())
          AND COALESCE(p.is_banned, false) = false
    ), ''));
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.is_spoke_creator_or_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
    SELECT sanctuary_internal.is_spoke_staff() OR (
        sanctuary_internal.spoke_user_role() = 'mason'
        AND NOT EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = (SELECT auth.uid())
              AND (COALESCE(p.cloud_publishing_revoked, false) = true OR COALESCE(p.is_banned, false) = true)
        )
    );
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.owns_verified_mason(p_mason_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT p_mason_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.masons m
        LEFT JOIN public.profiles p ON p.id = m.profile_id
        WHERE m.id = p_mason_id
          AND m.profile_id = (SELECT auth.uid())
          AND COALESCE(m.is_verified, false) = true
          AND COALESCE(p.cloud_publishing_revoked, false) = false
          AND COALESCE(p.is_banned, false) = false
    );
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.owns_creator_mod(p_mod_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT p_mod_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.mods m
        JOIN public.masons ms ON ms.id = m.mason_id
        LEFT JOIN public.profiles p ON p.id = ms.profile_id
        WHERE m.id = p_mod_id
          AND ms.profile_id = (SELECT auth.uid())
          AND COALESCE(ms.is_verified, false) = true
          AND COALESCE(p.cloud_publishing_revoked, false) = false
          AND COALESCE(p.is_banned, false) = false
    );
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.is_verified_mason_or_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
    SELECT sanctuary_internal.is_spoke_staff() OR EXISTS (
        SELECT 1
        FROM public.masons m
        LEFT JOIN public.profiles p ON p.id = m.profile_id
        WHERE m.profile_id = (SELECT auth.uid())
          AND COALESCE(m.is_verified, false) = true
          AND COALESCE(p.cloud_publishing_revoked, false) = false
          AND COALESCE(p.is_banned, false) = false
    );
$$;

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
    WHERE COALESCE(m.compliance_tier, 0) = 8
      AND LOWER(COALESCE(m.status, '')) NOT IN ('rejected', 'pending', 'under_review', 'unverified')
      AND mv.dna_hash IS NOT NULL
      AND btrim(mv.dna_hash) <> ''
    GROUP BY LOWER(mv.dna_hash);
$$;

REVOKE ALL ON FUNCTION public.get_quarantine_lockdown_hashes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_quarantine_lockdown_hashes() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION sanctuary_internal.protect_spoke_profile_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_caller_role TEXT;
    v_uid UUID := (SELECT auth.uid());
BEGIN
    IF sanctuary_internal.is_verified_hub_gateway()
       OR COALESCE(auth.role(), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin')
       OR COALESCE(current_setting('sanctuary.internal_rpc', true), '') = 'true'
       OR COALESCE(current_setting('sanctuary.allow_profile_relink', true), '') = 'true' THEN
        RETURN NEW;
    END IF;

    v_caller_role := sanctuary_internal.spoke_user_role();

    IF v_caller_role IN ('wayfinder', 'admin') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.id IS DISTINCT FROM v_uid OR EXISTS (SELECT 1 FROM public.profiles WHERE role = 'wayfinder') THEN
            NEW.role := 'citizen';
        END IF;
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

DROP POLICY IF EXISTS "spoke_audit_logs_select" ON public.audit_logs;
CREATE POLICY "spoke_audit_logs_select" ON public.audit_logs
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR (
            target_table IN (
                'mods',
                'mod_versions',
                'collections',
                'blueprints',
                'masons',
                'game_versions',
                'dlc_registry',
                'global_network_status',
                'system_broadcasts',
                'sanctuary_schemas'
            )
            AND COALESCE(action, '') NOT ILIKE '%Gateway Token%'
            AND COALESCE(action, '') NOT ILIKE '%Support Ticket%'
            AND COALESCE(action, '') NOT ILIKE '%Support Category%'
            AND COALESCE(action, '') NOT ILIKE '%Log Source%'
            AND COALESCE(action, '') NOT ILIKE '%Relink%'
            AND COALESCE(action, '') NOT ILIKE '%DMCA%'
            AND COALESCE(action, '') NOT ILIKE '%TAKE IT DOWN%'
            AND COALESCE(action, '') NOT ILIKE '%REPORT Act%'
            AND (
                COALESCE(action, '') NOT ILIKE '%Compliance%'
                OR COALESCE(action, '') ILIKE '%Tier 8%'
            )
        )
    );

DROP POLICY IF EXISTS "spoke_mason_posts_select" ON public.mason_posts;
CREATE POLICY "spoke_mason_posts_select" ON public.mason_posts
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(is_active, true) = true
        OR sanctuary_internal.owns_mason(mason_id)
        OR sanctuary_internal.is_spoke_staff()
    );

UPDATE public.mason_post_views SET user_id = NULL WHERE user_id IS NOT NULL;
UPDATE public.pwa_push_subscriptions SET user_id = NULL, device_label = NULL WHERE user_id IS NOT NULL OR device_label IS NOT NULL;

DROP POLICY IF EXISTS "spoke_mason_post_views_select" ON public.mason_post_views;
CREATE POLICY "spoke_mason_post_views_select" ON public.mason_post_views
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_pwa_push_subscriptions_select" ON public.pwa_push_subscriptions;
CREATE POLICY "spoke_pwa_push_subscriptions_select" ON public.pwa_push_subscriptions
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        UPDATE storage.buckets
        SET file_size_limit = 262144,
            allowed_mime_types = ARRAY['image/webp']
        WHERE id IN ('backgrounds', 'sanctuary_theme_images');
    END IF;
END $$;

DO $$
BEGIN
    UPDATE auth.sessions SET ip = NULL, user_agent = NULL WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

DO $$
BEGIN
    DELETE FROM auth.audit_log_entries;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

INSERT INTO public.schema_migrations (version, name) VALUES
    (13, '0013_zero_pii_and_statutory_hardening')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 13);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;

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
        endpoint, p256dh, auth, user_id, user_hash, handshake_token, staging_token, companion_token,
        device_label, subscribed_spokes, prefs, updated_at
    ) VALUES (
        v_endpoint, v_p256dh, v_auth, NULL, v_user_hash,
        NULLIF(btrim(COALESCE(p_payload->>'handshake_token', '')), ''),
        NULLIF(btrim(COALESCE(p_payload->>'staging_token', '')), ''),
        NULLIF(btrim(COALESCE(p_payload->>'companion_token', '')), ''),
        NULL, v_spokes, COALESCE(p_payload->'prefs', '{}'::jsonb), NOW()
    )
    ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_id = NULL,
        user_hash = EXCLUDED.user_hash,
        handshake_token = EXCLUDED.handshake_token,
        staging_token = EXCLUDED.staging_token,
        companion_token = EXCLUDED.companion_token,
        device_label = NULL,
        subscribed_spokes = EXCLUDED.subscribed_spokes,
        prefs = EXCLUDED.prefs,
        updated_at = NOW();

    RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_pwa_push_subscription(JSONB) TO anon, authenticated, service_role;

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
            id, name, slug, status, compliance_tier, has_pending_flag, status_reason, updated_at
        ) VALUES (
            v_mod_id,
            COALESCE(NULLIF(btrim(p_mod_name), ''), 'Flagged Artifact (' || left(v_hash, 12) || ')'),
            v_slug, v_next_status, v_tier, NOT v_is_oversight, v_tagged_reason, NOW()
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

    IF v_tier <> 7 THEN
        INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
        VALUES (
            'Flagged Artifact for Compliance (Tier ' || v_tier || ')',
            'mods',
            COALESCE(v_existing.name, v_mod_id::text),
            v_uid,
            v_tagged_reason
        );
    END IF;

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

CREATE OR REPLACE FUNCTION sanctuary_internal.relink_spoke_profile_uuid(
    p_legacy_uuid UUID,
    p_new_uid UUID,
    p_claim_secret TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal
AS $$
DECLARE
    v_legacy_profile public.profiles%ROWTYPE;
    v_new_profile public.profiles%ROWTYPE;
    v_commitment_hash TEXT;
    v_expected_hash TEXT;
    v_final_username TEXT;
    v_final_role TEXT;
BEGIN
    IF p_legacy_uuid IS NULL OR p_new_uid IS NULL THEN
        RAISE EXCEPTION 'Missing legacy System ID or target account ID.';
    END IF;
    IF p_legacy_uuid = p_new_uid THEN
        RAISE EXCEPTION 'Target account already owns this System ID.';
    END IF;
    IF btrim(COALESCE(p_claim_secret, '')) = '' OR length(btrim(p_claim_secret)) < 32 THEN
        RAISE EXCEPTION 'Invalid cryptographic relink secret.';
    END IF;

    IF EXISTS (SELECT 1 FROM auth.users WHERE id = p_legacy_uuid) THEN
        RAISE EXCEPTION 'Legacy Spoke profile is already bound to an active authentication account.';
    END IF;

    SELECT * INTO v_legacy_profile FROM public.profiles WHERE id = p_legacy_uuid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Legacy Spoke profile was not found on this workspace.';
    END IF;

    SELECT commitment_hash INTO v_commitment_hash
    FROM sanctuary_internal.spoke_relink_commitments
    WHERE profile_id = p_legacy_uuid
    FOR UPDATE;

    IF NOT FOUND OR btrim(COALESCE(v_commitment_hash, '')) = '' THEN
        RAISE EXCEPTION 'No cryptographic relink commitment is registered for this legacy Spoke profile.';
    END IF;

    v_expected_hash := encode(
        pg_catalog.sha256(
            convert_to('sanctuary_spoke_relink_v1:' || lower(p_legacy_uuid::text) || ':' || btrim(p_claim_secret), 'UTF8')
        ),
        'hex'
    );

    IF lower(btrim(v_commitment_hash)) <> v_expected_hash THEN
        RAISE EXCEPTION 'Cryptographic relink verification failed for this System ID.';
    END IF;

    SELECT * INTO v_new_profile FROM public.profiles WHERE id = p_new_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active Spoke profile record not found.';
    END IF;

    PERFORM set_config('sanctuary.allow_profile_relink', 'true', true);

    UPDATE public.masons SET profile_id = p_new_uid WHERE profile_id = p_legacy_uuid;

    INSERT INTO public.mason_followers (user_id, mason_id, created_at)
    SELECT p_new_uid, mason_id, created_at FROM public.mason_followers WHERE user_id = p_legacy_uuid
    ON CONFLICT (user_id, mason_id) DO NOTHING;
    DELETE FROM public.mason_followers WHERE user_id = p_legacy_uuid;

    UPDATE public.mods SET last_updated_by = p_new_uid WHERE last_updated_by = p_legacy_uuid;
    UPDATE public.blueprints SET mason_id = p_new_uid WHERE mason_id = p_legacy_uuid;
    UPDATE public.blueprint_reports SET reporter_id = p_new_uid WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_assets SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.nexus_reports SET reporter_id = p_new_uid WHERE reporter_id = p_legacy_uuid;
    UPDATE public.mason_post_comments SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;

    INSERT INTO public.mason_post_likes (post_id, user_id, created_at)
    SELECT post_id, p_new_uid, created_at FROM public.mason_post_likes WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_likes WHERE user_id = p_legacy_uuid;

    DELETE FROM public.mason_post_views WHERE user_id = p_legacy_uuid;

    INSERT INTO public.dispatch_poll_votes (broadcast_id, poll_id, option_id, user_id, created_at)
    SELECT broadcast_id, poll_id, option_id, p_new_uid, created_at FROM public.dispatch_poll_votes WHERE user_id = p_legacy_uuid
    ON CONFLICT (broadcast_id, poll_id, option_id, user_id) DO NOTHING;
    DELETE FROM public.dispatch_poll_votes WHERE user_id = p_legacy_uuid;

    UPDATE public.notifications SET user_id = p_new_uid WHERE user_id = p_legacy_uuid;
    UPDATE public.notifications SET actor_id = p_new_uid WHERE actor_id = p_legacy_uuid;
    UPDATE public.audit_logs SET actor_id = p_new_uid WHERE actor_id = p_legacy_uuid;
    UPDATE public.content_flags SET reporter_id = p_new_uid WHERE reporter_id = p_legacy_uuid;
    UPDATE public.content_flags SET resolved_by = p_new_uid WHERE resolved_by = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET assigned_to = p_new_uid WHERE assigned_to = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET specialist_ids = array_replace(specialist_ids, p_legacy_uuid, p_new_uid) WHERE p_legacy_uuid = ANY(specialist_ids);
    UPDATE public.sanctuary_ticket_internal_notes SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.heuristic_signatures SET created_by = p_new_uid::text WHERE created_by = p_legacy_uuid::text;
    UPDATE public.tracked_template_files SET added_by = p_new_uid WHERE added_by = p_legacy_uuid;

    DELETE FROM sanctuary_internal.spoke_relink_commitments WHERE profile_id = p_legacy_uuid;
    DELETE FROM public.profiles WHERE id = p_legacy_uuid;

    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_legacy_profile.username) AND id <> p_new_uid) THEN
        v_final_username := v_legacy_profile.username;
    ELSE
        v_final_username := v_new_profile.username;
    END IF;

    IF v_new_profile.role IN ('wayfinder', 'admin') THEN
        v_final_role := v_new_profile.role;
    ELSE
        v_final_role := COALESCE(NULLIF(v_legacy_profile.role, ''), v_new_profile.role);
    END IF;

    UPDATE public.profiles
    SET username = v_final_username,
        role = v_final_role,
        role_scopes = COALESCE(v_legacy_profile.role_scopes, v_new_profile.role_scopes),
        is_banned = COALESCE(v_new_profile.is_banned, false) OR COALESCE(v_legacy_profile.is_banned, false),
        blacklist_reason = COALESCE(v_new_profile.blacklist_reason, v_legacy_profile.blacklist_reason),
        is_comm_banned = COALESCE(v_new_profile.is_comm_banned, false) OR COALESCE(v_legacy_profile.is_comm_banned, false),
        comm_blacklist_reason = COALESCE(v_new_profile.comm_blacklist_reason, v_legacy_profile.comm_blacklist_reason),
        dmca_strike_count = GREATEST(COALESCE(v_new_profile.dmca_strike_count, 0), COALESCE(v_legacy_profile.dmca_strike_count, 0)),
        cloud_publishing_revoked = COALESCE(v_new_profile.cloud_publishing_revoked, false) OR COALESCE(v_legacy_profile.cloud_publishing_revoked, false)
    WHERE id = p_new_uid;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES ('Cryptographic Spoke Profile Relink', 'profiles', v_final_username, NULL, 'Verified SHA-256 relink commitment (legacy identity de-linked)');

    PERFORM set_config('sanctuary.allow_profile_relink', 'false', true);

    RETURN jsonb_build_object('ok', true, 'id', p_new_uid, 'legacy_id', p_legacy_uuid, 'username', v_final_username, 'role', v_final_role);
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.relink_spoke_profile_uuid(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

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
        'username', 'zk_password_v1', 'zk_password_v2', 'zk_recovery_salt',
        'zk_recovery_verifier', 'blinded_email_enabled', 'sanctuary_security_policy', 'email'
    );

    SELECT encrypted_password, email, COALESCE(raw_user_meta_data, '{}'::jsonb)
    INTO v_enc_pw, v_current_email, v_updated_meta
    FROM auth.users WHERE id = v_uid FOR UPDATE;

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
        UPDATE auth.users SET raw_user_meta_data = v_updated_meta, updated_at = NOW() WHERE id = v_uid;
    END IF;

    IF p_new_password IS NOT NULL AND length(p_new_password) >= 8 THEN
        UPDATE auth.users
        SET encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
            updated_at = NOW()
        WHERE id = v_uid;
    END IF;

    RETURN jsonb_build_object('ok', true, 'email', COALESCE(v_clean_email, v_current_email), 'user_metadata', v_updated_meta);
END;
$$;

REVOKE ALL ON FUNCTION public.sanctuary_update_own_credentials(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctuary_update_own_credentials(TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sanctuary_check_recovery_method(
    p_email TEXT,
    p_blind_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_clean_email TEXT := lower(trim(COALESCE(p_email, '')));
    v_clean_blind TEXT := lower(trim(COALESCE(p_blind_email, '')));
    v_matched_blind BOOLEAN := false;
    v_matched_plain BOOLEAN := false;
BEGIN
    IF length(v_clean_email) NOT BETWEEN 3 AND 254
       OR position('@' in v_clean_email) <= 1
       OR v_clean_blind NOT LIKE 'zk-%@blind.%'
       OR length(v_clean_blind) > 254 THEN
        RETURN jsonb_build_object('is_blinded_account', false);
    END IF;

    IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_clean_blind) THEN
        v_matched_blind := true;
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_clean_email) THEN
        v_matched_plain := true;
    END IF;

    RETURN jsonb_build_object('is_blinded_account', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.sanctuary_check_recovery_method(TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sanctuary_resolve_login_identifier(
    p_identifier TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_clean TEXT := btrim(COALESCE(p_identifier, ''));
    v_resolved_email TEXT;
BEGIN
    IF length(v_clean) NOT BETWEEN 2 AND 64 OR position('@' in v_clean) > 0 THEN
        RETURN NULL;
    END IF;

    SELECT u.email INTO v_resolved_email
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
    WHERE lower(p.username) = lower(v_clean)
    LIMIT 1;

    IF v_resolved_email IS NULL THEN
        SELECT u.email INTO v_resolved_email
        FROM auth.users u
        WHERE lower(u.raw_user_meta_data->>'username') = lower(v_clean)
        LIMIT 1;
    END IF;

    IF v_resolved_email IS NOT NULL AND v_resolved_email LIKE 'zk-%@blind.%' THEN
        RETURN v_resolved_email;
    END IF;

    RETURN NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) TO anon, authenticated, service_role;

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
    v_expected_version INTEGER := 13;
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

    FOR v_tbl IN
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = v_tbl AND c.relrowsecurity = true
        ) THEN
            v_rls_disabled_tables := array_append(v_rls_disabled_tables, v_tbl);
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = v_tbl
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

    IF to_regclass('public.global_network_status') IS NOT NULL THEN
        SELECT EXISTS (SELECT 1 FROM public.global_network_status WHERE id = 1) INTO v_network_seeded;
    END IF;

    IF to_regclass('sanctuary_internal.spoke_gateway_tokens') IS NOT NULL THEN
        SELECT COUNT(*)::INTEGER INTO v_active_tokens
        FROM sanctuary_internal.spoke_gateway_tokens
        WHERE is_active = true AND (expires_at IS NULL OR expires_at > NOW());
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
                'public.counter_shards', 'public.user_encrypted_keyrings',
                'public.donation_event_nonces', 'public.monthly_donation_ledgers'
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

REVOKE ALL ON FUNCTION public.inspect_spoke_database_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.inspect_spoke_database_health() TO anon, authenticated, service_role;
