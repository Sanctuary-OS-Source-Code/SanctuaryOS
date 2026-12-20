-- ============================================================================
-- SANCTUARY OS — SPOKE MIGRATION v16 (0016_zero_pii_uuid_blinding_audit_and_watchdog.sql)
-- 1. Pairwise Per-Spoke Blinded Citizen UUIDs: atomic 19-table profile migration RPC
-- 2. Audit #4.2: Closes flag_mod_for_compliance Tier-0 griefing trap door (routes Citizen FCL 1-4 flags on verified Tier-0 mods to content_flags without delisting)
-- 3. Audit #1.2: Fixes relink_spoke_profile_uuid ON DELETE CASCADE data loss & adds orphaned severed Mason relink support
-- 4. Audit #5.1: Hardens handle_new_spoke_user() & protect_spoke_profile_fields() against unauthorized Wayfinder escalation
-- 5. Audit #5.2: Installs Spoke auth.sessions IP/UA scrubber trigger & 15-minute Statutory / Zero-PII Autonomous Watchdog
-- 6. Buckets Spoke donation_event_nonces / monthly_donation_ledgers timestamps to UTC day boundaries
-- ============================================================================

-- 1. Additive content_flags.requested_tier & Spoke donation UTC-day bucketing
ALTER TABLE IF EXISTS public.content_flags
    ADD COLUMN IF NOT EXISTS requested_tier SMALLINT,
    ALTER COLUMN reporter_id DROP NOT NULL;

ALTER TABLE IF EXISTS public.sanctuary_tickets
    ADD COLUMN IF NOT EXISTS target_mod_id UUID,
    ADD COLUMN IF NOT EXISTS target_blueprint_id UUID;

DROP POLICY IF EXISTS "spoke_mason_post_views_insert" ON public.mason_post_views;
CREATE POLICY "spoke_mason_post_views_insert" ON public.mason_post_views
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (user_id IS NULL OR user_id = (SELECT auth.uid())))
    );

CREATE OR REPLACE FUNCTION sanctuary_internal.is_verified_hub_gateway()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_headers_raw TEXT;
    v_headers JSONB;
    v_token TEXT;
    v_rec RECORD;
    v_computed TEXT;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
       OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin', 'service_role') THEN
        RETURN true;
    END IF;

    v_headers_raw := NULLIF(btrim(COALESCE(current_setting('request.headers', true), '')), '');
    IF v_headers_raw IS NULL THEN
        RETURN false;
    END IF;

    v_headers := v_headers_raw::jsonb;
    v_token := lower(btrim(COALESCE(v_headers ->> 'x-sanctuary-spoke-token', '')));
    IF v_token = '' OR v_token !~ '^spk_gw_[0-9a-f]{64}$' THEN
        RETURN false;
    END IF;

    FOR v_rec IN
        SELECT token_salt, token_hash
        FROM sanctuary_internal.spoke_gateway_tokens
        WHERE is_active = true
          AND (expires_at IS NULL OR expires_at > NOW())
    LOOP
        v_computed := encode(
            extensions.hmac(convert_to(v_token, 'UTF8'), convert_to(v_rec.token_salt, 'UTF8'), 'sha256'),
            'hex'
        );
        IF lower(v_computed) = lower(v_rec.token_hash) THEN
            RETURN true;
        END IF;
    END LOOP;

    RETURN false;
EXCEPTION WHEN OTHERS THEN
    RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.is_verified_hub_gateway() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sanctuary_internal.is_verified_hub_gateway() TO anon, authenticated, service_role;

ALTER TABLE IF EXISTS public.donation_event_nonces
    ALTER COLUMN processed_at SET DEFAULT (DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');

CREATE OR REPLACE FUNCTION sanctuary_internal.bucket_spoke_donation_nonce_utc_day()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    NEW.processed_at := DATE_TRUNC('day', COALESCE(NEW.processed_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.bucket_spoke_donation_nonce_utc_day() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bucket_spoke_donation_nonce_utc_day ON public.donation_event_nonces;
CREATE TRIGGER trg_bucket_spoke_donation_nonce_utc_day
    BEFORE INSERT OR UPDATE ON public.donation_event_nonces
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.bucket_spoke_donation_nonce_utc_day();

UPDATE public.donation_event_nonces
SET processed_at = DATE_TRUNC('day', COALESCE(processed_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

UPDATE public.monthly_donation_ledgers
SET tx_nonces = '[]'::jsonb,
    updated_at = DATE_TRUNC('day', COALESCE(updated_at, NOW()) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
WHERE tx_nonces IS DISTINCT FROM '[]'::jsonb;

-- On federated Spokes (active gateway token present), ensure Spoke profiles never store Hub donation balances
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM sanctuary_internal.spoke_gateway_tokens
        WHERE is_active = true AND (expires_at IS NULL OR expires_at > NOW())
    ) THEN
        PERFORM set_config('sanctuary.internal_rpc', 'true', true);
        UPDATE public.profiles
        SET dev_build_until = NULL,
            donation_credit_cents = 0,
            total_months_unlocked = 0
        WHERE dev_build_until IS NOT NULL
           OR COALESCE(donation_credit_cents, 0) <> 0
           OR COALESCE(total_months_unlocked, 0) <> 0;
        PERFORM set_config('sanctuary.internal_rpc', 'false', true);
    END IF;
END $$;

-- Allow actor_id anonymization on audit_logs during verified Gateway / Service-Role account shredding & FK ON DELETE SET NULL
CREATE OR REPLACE FUNCTION public.prevent_audit_modifications()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' AND COALESCE(current_setting('sanctuary.allow_audit_prune', true), '') = 'true' THEN
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE'
       AND (
           COALESCE(current_setting('sanctuary.allow_profile_relink', true), '') = 'true'
           OR (
               NEW.actor_id IS NULL
               AND OLD.actor_id IS NOT NULL
               AND (
                   sanctuary_internal.is_verified_hub_gateway()
                   OR COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
                   OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
                   OR session_user IN ('postgres', 'supabase_admin', 'service_role')
               )
           )
       )
       AND NEW.action IS NOT DISTINCT FROM OLD.action
       AND NEW.target_table IS NOT DISTINCT FROM OLD.target_table
       AND NEW.target_name IS NOT DISTINCT FROM OLD.target_name
       AND NEW.game_name IS NOT DISTINCT FROM OLD.game_name
       AND NEW.changes IS NOT DISTINCT FROM OLD.changes
       AND NEW.reason IS NOT DISTINCT FROM OLD.reason
       AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Audit logs are append-only. Modification or deletion is strictly forbidden.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_audit_modifications() FROM PUBLIC, anon, authenticated;

-- 2. Audit #4.2: Harden sync_content_flag_pending_flag() & flag_mod_for_compliance() against Tier-0 griefing
CREATE OR REPLACE FUNCTION public.sync_content_flag_pending_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    norm_type TEXT;
    is_flagged BOOLEAN;
BEGIN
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

        v_is_published_clean_tier0 := (
            COALESCE(v_existing.compliance_tier, 0) = 0
            AND lower(COALESCE(v_existing.status, '')) IN ('verified', 'stable', 'active', 'published')
        );

        -- Audit #4.2: Non-staff unsworn FCL Tier 1-4 flags on an already-published verified Tier-0 mod
        -- MUST NOT delist or mutate mods.compliance_tier / mods.status / mods.has_pending_flag.
        -- Queue in public.content_flags for staff review with reporter_id = NULL and actor_id = NULL.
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

-- 3. Pairwise Per-Spoke Blinded Citizen UUID Atomic Migration RPC (19+ Child Tables)
CREATE OR REPLACE FUNCTION sanctuary_internal.migrate_spoke_profile_to_blinded_uuid(
    p_legacy_uuid UUID,
    p_blinded_uuid UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_legacy public.profiles%ROWTYPE;
    v_blinded public.profiles%ROWTYPE;
    v_has_blinded BOOLEAN := false;
    v_final_username TEXT;
    v_final_role TEXT;
    v_final_scopes TEXT[];
BEGIN
    IF p_legacy_uuid IS NULL OR p_blinded_uuid IS NULL THEN
        RAISE EXCEPTION 'Both p_legacy_uuid and p_blinded_uuid are required.';
    END IF;

    IF p_legacy_uuid = p_blinded_uuid THEN
        SELECT * INTO v_blinded FROM public.profiles WHERE id = p_blinded_uuid;
        RETURN jsonb_build_object(
            'ok', true,
            'already_migrated', true,
            'id', p_blinded_uuid,
            'profile', CASE WHEN v_blinded.id IS NOT NULL THEN to_jsonb(v_blinded) - 'dev_build_until' - 'donation_credit_cents' - 'total_months_unlocked' ELSE NULL END
        );
    END IF;

    -- Never blind a local standalone auth.users identity
    IF EXISTS (SELECT 1 FROM auth.users WHERE id = p_legacy_uuid) THEN
        RAISE EXCEPTION 'Refusing to blind an active standalone auth.users account UUID.';
    END IF;

    SELECT * INTO v_legacy
    FROM public.profiles
    WHERE id = p_legacy_uuid
    FOR UPDATE;

    IF NOT FOUND THEN
        SELECT * INTO v_blinded FROM public.profiles WHERE id = p_blinded_uuid;
        RETURN jsonb_build_object(
            'ok', true,
            'already_migrated', true,
            'id', p_blinded_uuid,
            'profile', CASE WHEN v_blinded.id IS NOT NULL THEN to_jsonb(v_blinded) - 'dev_build_until' - 'donation_credit_cents' - 'total_months_unlocked' ELSE NULL END
        );
    END IF;

    SELECT * INTO v_blinded
    FROM public.profiles
    WHERE id = p_blinded_uuid
    FOR UPDATE;
    v_has_blinded := FOUND;

    PERFORM set_config('sanctuary.allow_profile_relink', 'true', true);

    v_final_username := CASE
        WHEN COALESCE(btrim(v_legacy.username), '') = ''
             OR lower(v_legacy.username) LIKE ('citizen_' || lower(left(p_legacy_uuid::text, 6)) || '%')
        THEN 'Citizen_' || lower(left(replace(p_blinded_uuid::text, '-', ''), 8))
        ELSE v_legacy.username
    END;

    -- Free the unique username slot on p_legacy_uuid before inserting/updating p_blinded_uuid
    UPDATE public.profiles
    SET username = '__migrating_' || replace(p_legacy_uuid::text, '-', '')
    WHERE id = p_legacy_uuid;

    IF EXISTS (
        SELECT 1 FROM public.profiles
        WHERE lower(username) = lower(v_final_username)
          AND id NOT IN (p_legacy_uuid, p_blinded_uuid)
    ) THEN
        v_final_username := v_final_username || '_' || left(replace(p_blinded_uuid::text, '-', ''), 4);
    END IF;

    IF v_has_blinded THEN
        v_final_role := CASE
            WHEN v_blinded.role IN ('wayfinder', 'admin') THEN v_blinded.role
            WHEN v_legacy.role IN ('wayfinder', 'admin') THEN v_legacy.role
            WHEN v_blinded.role = 'oversight' OR v_legacy.role = 'oversight' THEN 'oversight'
            WHEN v_blinded.role = 'senior_architect' OR v_legacy.role = 'senior_architect' THEN 'senior_architect'
            WHEN v_blinded.role = 'architect' OR v_legacy.role = 'architect' THEN 'architect'
            WHEN v_blinded.role = 'mason' OR v_legacy.role = 'mason' THEN 'mason'
            ELSE COALESCE(NULLIF(v_legacy.role, ''), v_blinded.role, 'citizen')
        END;
        v_final_scopes := COALESCE(v_legacy.role_scopes, v_blinded.role_scopes);

        UPDATE public.profiles
        SET username = v_final_username,
            role = v_final_role,
            role_scopes = v_final_scopes,
            is_banned = COALESCE(v_blinded.is_banned, false) OR COALESCE(v_legacy.is_banned, false),
            blacklist_reason = COALESCE(v_blinded.blacklist_reason, v_legacy.blacklist_reason),
            is_comm_banned = COALESCE(v_blinded.is_comm_banned, false) OR COALESCE(v_legacy.is_comm_banned, false),
            comm_blacklist_reason = COALESCE(v_blinded.comm_blacklist_reason, v_legacy.comm_blacklist_reason),
            dmca_strike_count = GREATEST(COALESCE(v_blinded.dmca_strike_count, 0), COALESCE(v_legacy.dmca_strike_count, 0)),
            cloud_publishing_revoked = COALESCE(v_blinded.cloud_publishing_revoked, false) OR COALESCE(v_legacy.cloud_publishing_revoked, false),
            dev_build_until = NULL,
            donation_credit_cents = 0,
            total_months_unlocked = 0
        WHERE id = p_blinded_uuid;
    ELSE
        v_final_role := COALESCE(NULLIF(v_legacy.role, ''), 'citizen');
        v_final_scopes := v_legacy.role_scopes;

        INSERT INTO public.profiles (
            id, username, role, role_scopes, is_banned, blacklist_reason,
            is_comm_banned, comm_blacklist_reason, dmca_strike_count,
            cloud_publishing_revoked, dev_build_until, donation_credit_cents,
            total_months_unlocked, created_at
        ) VALUES (
            p_blinded_uuid,
            v_final_username,
            v_final_role,
            v_final_scopes,
            COALESCE(v_legacy.is_banned, false),
            v_legacy.blacklist_reason,
            COALESCE(v_legacy.is_comm_banned, false),
            v_legacy.comm_blacklist_reason,
            COALESCE(v_legacy.dmca_strike_count, 0),
            COALESCE(v_legacy.cloud_publishing_revoked, false),
            NULL,
            0,
            0,
            COALESCE(v_legacy.created_at, NOW())
        );
    END IF;

    -- Migrate ALL child tables BEFORE deleting p_legacy_uuid so ON DELETE CASCADE never drops data!
    -- (1) mason_signing_keys
    IF to_regclass('public.mason_signing_keys') IS NOT NULL THEN
        UPDATE public.mason_signing_keys SET profile_id = p_blinded_uuid WHERE profile_id = p_legacy_uuid;
    END IF;

    -- (2) mason_applications (respecting partial unique idx_mason_applications_one_pending_per_profile)
    IF to_regclass('public.mason_applications') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.mason_applications
            WHERE applicant_profile_id = p_blinded_uuid AND status = 'pending'
        ) THEN
            UPDATE public.mason_applications
            SET status = 'withdrawn', updated_at = NOW()
            WHERE applicant_profile_id = p_legacy_uuid AND status = 'pending';
        END IF;
        UPDATE public.mason_applications SET applicant_profile_id = p_blinded_uuid WHERE applicant_profile_id = p_legacy_uuid;
        UPDATE public.mason_applications SET reviewed_by = p_blinded_uuid WHERE reviewed_by = p_legacy_uuid;
    END IF;

    -- (3) spoke_staff_applications (respecting partial unique idx_spoke_staff_apps_one_pending_per_role)
    IF to_regclass('public.spoke_staff_applications') IS NOT NULL THEN
        UPDATE public.spoke_staff_applications leg
        SET status = 'withdrawn', updated_at = NOW()
        WHERE leg.applicant_profile_id = p_legacy_uuid
          AND leg.status = 'pending'
          AND EXISTS (
              SELECT 1 FROM public.spoke_staff_applications b
              WHERE b.applicant_profile_id = p_blinded_uuid
                AND b.target_role = leg.target_role
                AND b.status = 'pending'
          );
        UPDATE public.spoke_staff_applications SET applicant_profile_id = p_blinded_uuid WHERE applicant_profile_id = p_legacy_uuid;
        UPDATE public.spoke_staff_applications SET reviewed_by = p_blinded_uuid WHERE reviewed_by = p_legacy_uuid;
    END IF;

    -- (4) sanctuary_internal.spoke_relink_commitments
    IF to_regclass('sanctuary_internal.spoke_relink_commitments') IS NOT NULL THEN
        INSERT INTO sanctuary_internal.spoke_relink_commitments (profile_id, commitment_hash, updated_at)
        SELECT p_blinded_uuid, commitment_hash, updated_at
        FROM sanctuary_internal.spoke_relink_commitments
        WHERE profile_id = p_legacy_uuid
        ON CONFLICT (profile_id) DO NOTHING;
        DELETE FROM sanctuary_internal.spoke_relink_commitments WHERE profile_id = p_legacy_uuid;
    END IF;

    -- (5) masons
    UPDATE public.masons SET profile_id = p_blinded_uuid WHERE profile_id = p_legacy_uuid;

    -- (6) mason_followers
    INSERT INTO public.mason_followers (user_id, mason_id, created_at)
    SELECT p_blinded_uuid, mason_id, created_at
    FROM public.mason_followers
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (user_id, mason_id) DO NOTHING;
    DELETE FROM public.mason_followers WHERE user_id = p_legacy_uuid;

    -- (7) mods.last_updated_by
    UPDATE public.mods SET last_updated_by = p_blinded_uuid WHERE last_updated_by = p_legacy_uuid;

    -- (8) blueprints.mason_id
    UPDATE public.blueprints SET mason_id = p_blinded_uuid WHERE mason_id::text = p_legacy_uuid::text;

    -- (9) blueprint_reports & nexus_reports (anonymized Zero-PII reports)
    UPDATE public.blueprint_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;

    -- (10) nexus_assets.author_id
    UPDATE public.nexus_assets SET author_id = p_blinded_uuid WHERE author_id = p_legacy_uuid;

    -- (11) mason_post_comments.author_id
    UPDATE public.mason_post_comments SET author_id = p_blinded_uuid WHERE author_id = p_legacy_uuid;

    -- (12) mason_post_likes.user_id
    INSERT INTO public.mason_post_likes (post_id, user_id, created_at)
    SELECT post_id, p_blinded_uuid, created_at
    FROM public.mason_post_likes
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_likes WHERE user_id = p_legacy_uuid;

    -- (13) mason_post_views.user_id (de-identified)
    UPDATE public.mason_post_views SET user_id = NULL WHERE user_id = p_legacy_uuid;

    -- (14) dispatch_poll_votes.user_id
    INSERT INTO public.dispatch_poll_votes (broadcast_id, poll_id, option_id, user_id, created_at)
    SELECT broadcast_id, poll_id, option_id, p_blinded_uuid, created_at
    FROM public.dispatch_poll_votes
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (broadcast_id, poll_id, option_id, user_id) DO NOTHING;
    DELETE FROM public.dispatch_poll_votes WHERE user_id = p_legacy_uuid;

    -- (15) notifications.user_id & actor_id
    UPDATE public.notifications SET user_id = p_blinded_uuid WHERE user_id = p_legacy_uuid;
    UPDATE public.notifications SET actor_id = p_blinded_uuid WHERE actor_id = p_legacy_uuid;

    -- (16) audit_logs.actor_id
    UPDATE public.audit_logs SET actor_id = p_blinded_uuid WHERE actor_id = p_legacy_uuid;

    -- (17) content_flags
    UPDATE public.content_flags SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.content_flags SET resolved_by = p_blinded_uuid WHERE resolved_by = p_legacy_uuid;

    -- (18) sanctuary_tickets (author_id, assigned_to, specialist_ids, metadata) & internal notes
    UPDATE public.sanctuary_tickets SET author_id = p_blinded_uuid WHERE author_id = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET assigned_to = p_blinded_uuid WHERE assigned_to = p_legacy_uuid;
    UPDATE public.sanctuary_tickets
    SET specialist_ids = array_replace(specialist_ids, p_legacy_uuid, p_blinded_uuid)
    WHERE p_legacy_uuid = ANY(specialist_ids);
    UPDATE public.sanctuary_tickets
    SET metadata = regexp_replace(metadata::text, p_legacy_uuid::text, p_blinded_uuid::text, 'gi')::jsonb
    WHERE metadata IS NOT NULL
      AND metadata::text ILIKE '%' || p_legacy_uuid::text || '%';
    UPDATE public.sanctuary_ticket_internal_notes SET author_id = p_blinded_uuid WHERE author_id = p_legacy_uuid;

    -- (19) tracked_template_files, heuristic_signatures, hardware_bans, pwa_push_subscriptions
    UPDATE public.tracked_template_files SET added_by = p_blinded_uuid WHERE added_by = p_legacy_uuid;
    UPDATE public.heuristic_signatures SET created_by = p_blinded_uuid::text WHERE lower(COALESCE(created_by, '')) = lower(p_legacy_uuid::text);
    UPDATE public.hardware_bans SET banned_by = p_blinded_uuid WHERE banned_by = p_legacy_uuid;
    UPDATE public.pwa_push_subscriptions SET user_id = NULL WHERE user_id = p_legacy_uuid;

    DELETE FROM public.profiles WHERE id = p_legacy_uuid;

    PERFORM set_config('sanctuary.allow_profile_relink', 'false', true);

    SELECT * INTO v_blinded FROM public.profiles WHERE id = p_blinded_uuid;
    RETURN jsonb_build_object(
        'ok', true,
        'migrated', true,
        'id', p_blinded_uuid,
        'profile', to_jsonb(v_blinded) - 'dev_build_until' - 'donation_credit_cents' - 'total_months_unlocked'
    );
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.migrate_spoke_profile_to_blinded_uuid(UUID, UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gateway_migrate_spoke_profile_uuid(
    p_legacy_uuid UUID,
    p_blinded_uuid UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway()
       AND COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden: Verified Hub Gateway authorization required.';
    END IF;

    RETURN sanctuary_internal.migrate_spoke_profile_to_blinded_uuid(p_legacy_uuid, p_blinded_uuid);
END;
$$;

REVOKE ALL ON FUNCTION public.gateway_migrate_spoke_profile_uuid(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gateway_migrate_spoke_profile_uuid(UUID, UUID) TO anon, authenticated, service_role;

-- 4. Audit #1.2: Fix relink_spoke_profile_uuid ON DELETE CASCADE Data-Loss Bug & Add Orphaned Severed Mason Relink Support
CREATE OR REPLACE FUNCTION sanctuary_internal.relink_spoke_profile_uuid(
    p_legacy_uuid UUID,
    p_new_uid UUID,
    p_claim_secret TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal, pg_temp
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

    -- Migrate mason_signing_keys, mason_applications, spoke_staff_applications BEFORE deleting p_legacy_uuid!
    IF to_regclass('public.mason_signing_keys') IS NOT NULL THEN
        UPDATE public.mason_signing_keys SET profile_id = p_new_uid WHERE profile_id = p_legacy_uuid;
    END IF;

    IF to_regclass('public.mason_applications') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.mason_applications
            WHERE applicant_profile_id = p_new_uid AND status = 'pending'
        ) THEN
            UPDATE public.mason_applications
            SET status = 'withdrawn', updated_at = NOW()
            WHERE applicant_profile_id = p_legacy_uuid AND status = 'pending';
        END IF;
        UPDATE public.mason_applications SET applicant_profile_id = p_new_uid WHERE applicant_profile_id = p_legacy_uuid;
        UPDATE public.mason_applications SET reviewed_by = p_new_uid WHERE reviewed_by = p_legacy_uuid;
    END IF;

    IF to_regclass('public.spoke_staff_applications') IS NOT NULL THEN
        UPDATE public.spoke_staff_applications leg
        SET status = 'withdrawn', updated_at = NOW()
        WHERE leg.applicant_profile_id = p_legacy_uuid
          AND leg.status = 'pending'
          AND EXISTS (
              SELECT 1 FROM public.spoke_staff_applications b
              WHERE b.applicant_profile_id = p_new_uid
                AND b.target_role = leg.target_role
                AND b.status = 'pending'
          );
        UPDATE public.spoke_staff_applications SET applicant_profile_id = p_new_uid WHERE applicant_profile_id = p_legacy_uuid;
        UPDATE public.spoke_staff_applications SET reviewed_by = p_new_uid WHERE reviewed_by = p_legacy_uuid;
    END IF;

    UPDATE public.masons SET profile_id = p_new_uid WHERE profile_id = p_legacy_uuid;

    INSERT INTO public.mason_followers (user_id, mason_id, created_at)
    SELECT p_new_uid, mason_id, created_at FROM public.mason_followers WHERE user_id = p_legacy_uuid
    ON CONFLICT (user_id, mason_id) DO NOTHING;
    DELETE FROM public.mason_followers WHERE user_id = p_legacy_uuid;

    UPDATE public.mods SET last_updated_by = p_new_uid WHERE last_updated_by = p_legacy_uuid;
    UPDATE public.blueprints SET mason_id = p_new_uid WHERE mason_id::text = p_legacy_uuid::text;
    UPDATE public.blueprint_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_assets SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.nexus_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.mason_post_comments SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;

    INSERT INTO public.mason_post_likes (post_id, user_id, created_at)
    SELECT post_id, p_new_uid, created_at FROM public.mason_post_likes WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_likes WHERE user_id = p_legacy_uuid;

    UPDATE public.mason_post_views SET user_id = NULL WHERE user_id = p_legacy_uuid;

    INSERT INTO public.dispatch_poll_votes (broadcast_id, poll_id, option_id, user_id, created_at)
    SELECT broadcast_id, poll_id, option_id, p_new_uid, created_at FROM public.dispatch_poll_votes WHERE user_id = p_legacy_uuid
    ON CONFLICT (broadcast_id, poll_id, option_id, user_id) DO NOTHING;
    DELETE FROM public.dispatch_poll_votes WHERE user_id = p_legacy_uuid;

    UPDATE public.notifications SET user_id = p_new_uid WHERE user_id = p_legacy_uuid;
    UPDATE public.notifications SET actor_id = p_new_uid WHERE actor_id = p_legacy_uuid;
    UPDATE public.audit_logs SET actor_id = p_new_uid WHERE actor_id = p_legacy_uuid;
    UPDATE public.content_flags SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.content_flags SET resolved_by = p_new_uid WHERE resolved_by = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET assigned_to = p_new_uid WHERE assigned_to = p_legacy_uuid;
    UPDATE public.sanctuary_tickets SET specialist_ids = array_replace(specialist_ids, p_legacy_uuid, p_new_uid) WHERE p_legacy_uuid = ANY(specialist_ids);
    UPDATE public.sanctuary_tickets
    SET metadata = regexp_replace(metadata::text, p_legacy_uuid::text, p_new_uid::text, 'gi')::jsonb
    WHERE metadata IS NOT NULL
      AND metadata::text ILIKE '%' || p_legacy_uuid::text || '%';
    UPDATE public.sanctuary_ticket_internal_notes SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.heuristic_signatures SET created_by = p_new_uid::text WHERE lower(COALESCE(created_by, '')) = lower(p_legacy_uuid::text);
    UPDATE public.tracked_template_files SET added_by = p_new_uid WHERE added_by = p_legacy_uuid;
    UPDATE public.hardware_bans SET banned_by = p_new_uid WHERE banned_by = p_legacy_uuid;
    UPDATE public.pwa_push_subscriptions SET user_id = NULL WHERE user_id = p_legacy_uuid;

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

-- Returns true when a Spoke is standalone/severed (zero active Hub Gateway tokens)
-- AND p_profile_id has no local auth.users binding (an orphaned pre-severance federated profile).
CREATE OR REPLACE FUNCTION public.is_spoke_profile_orphaned(p_profile_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal, pg_temp
AS $$
    SELECT p_profile_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM sanctuary_internal.spoke_gateway_tokens
           WHERE is_active = true
             AND (expires_at IS NULL OR expires_at > NOW())
       )
       AND NOT EXISTS (
           SELECT 1
           FROM auth.users u
           WHERE u.id = p_profile_id
       );
$$;

REVOKE ALL ON FUNCTION public.is_spoke_profile_orphaned(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_spoke_profile_orphaned(UUID) TO anon, authenticated, service_role;

-- Self-service / verified fallback relink for orphaned severed Creator profiles when SRK1 is lost:
-- Requires standalone/severed Spoke (zero active gateway tokens) + orphaned masons.profile_id +
-- verified static-edge manifest proof or attested Ed25519 lineage signing key verification.
CREATE OR REPLACE FUNCTION public.relink_orphaned_severed_mason_profile(
    p_mason_id UUID,
    p_target_profile_id UUID DEFAULT NULL,
    p_proof_mode TEXT DEFAULT 'manifest_or_repo',
    p_signing_pubkey_b64 TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal, pg_temp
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
    v_target_uid UUID := COALESCE(p_target_profile_id, v_caller_uid);
    v_mason public.masons%ROWTYPE;
    v_legacy_uid UUID;
    v_legacy_prof public.profiles%ROWTYPE;
    v_target_prof public.profiles%ROWTYPE;
    v_has_legacy_prof BOOLEAN := false;
    v_clean_mode TEXT := lower(btrim(COALESCE(p_proof_mode, 'manifest_or_repo')));
    v_clean_pubkey TEXT := btrim(COALESCE(p_signing_pubkey_b64, ''));
    v_verified_app_exists BOOLEAN := false;
    v_matching_key_exists BOOLEAN := false;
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
        IF v_clean_mode = 'ed25519_lineage' AND v_clean_pubkey <> '' THEN
            SELECT EXISTS (
                SELECT 1
                FROM public.mason_signing_keys k
                WHERE k.mason_id = p_mason_id
                  AND k.public_key_b64 = v_clean_pubkey
                  AND k.revoked_at IS NULL
            ) OR EXISTS (
                SELECT 1
                FROM public.mods m
                WHERE m.mason_id = p_mason_id
                  AND m.lineage_root_pubkey = v_clean_pubkey
            )
            INTO v_matching_key_exists;
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.mason_applications ma
            WHERE ma.applicant_profile_id = v_target_uid
              AND ma.target_mason_id = p_mason_id
              AND ma.proof_check_status = 'verified'
              AND (
                  ma.status = 'approved'
                  OR (
                      ma.proof_method = 'manifest_or_repo'
                      AND COALESCE(ma.proof_url, '') ~* '\.sanctuary\.(manifest|catalog)\.json($|\?)'
                      AND EXISTS (
                          SELECT 1
                          FROM public.mods m
                          LEFT JOIN public.mod_versions mv ON mv.mod_id = m.id
                          WHERE m.mason_id = p_mason_id
                            AND (
                                lower(COALESCE(m.url, '')) = lower(ma.proof_url)
                                OR lower(COALESCE(mv.download_url, '')) = lower(ma.proof_url)
                            )
                      )
                  )
              )
        )
        INTO v_verified_app_exists;

        IF NOT v_verified_app_exists AND NOT v_matching_key_exists THEN
            RAISE EXCEPTION 'Self-service severed Creator relink requires a live-verified .sanctuary.manifest.json / .sanctuary.catalog.json challenge or Oversight approval.';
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
        'Verified orphaned Creator relink (' || v_clean_mode || ')'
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

REVOKE ALL ON FUNCTION public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relink_orphaned_severed_mason_profile(UUID, UUID, TEXT, TEXT) TO authenticated, service_role;

-- 5. Audit #5.2: Spoke Auth Session PII Scrubber Trigger & 15-Minute Statutory / Zero-PII Autonomous Watchdog
CREATE OR REPLACE FUNCTION sanctuary_internal.scrub_spoke_auth_session_pii_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    NEW.ip := NULL;
    NEW.user_agent := NULL;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.scrub_spoke_auth_session_pii_trigger() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    UPDATE auth.sessions SET ip = NULL, user_agent = NULL WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

DO $$
BEGIN
    DELETE FROM auth.audit_log_entries WHERE created_at < (NOW() - INTERVAL '24 hours') OR created_at IS NULL;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

DO $$
BEGIN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_sanctuary_scrub_spoke_auth_session_pii ON auth.sessions';
    EXECUTE 'CREATE TRIGGER trg_sanctuary_scrub_spoke_auth_session_pii BEFORE INSERT OR UPDATE ON auth.sessions FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.scrub_spoke_auth_session_pii_trigger()';
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

CREATE OR REPLACE FUNCTION sanctuary_internal.slim_aged_homestead_lab_logs(
    p_resolved_days INTEGER DEFAULT 7,
    p_open_days INTEGER DEFAULT 45
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_slimmed_count INTEGER := 0;
BEGIN
    IF to_regclass('public.homestead_lab_logs') IS NULL THEN
        RETURN 0;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'homestead_lab_logs' AND column_name = 'last_seen_at'
    ) THEN
        RETURN 0;
    END IF;

    WITH slimmed AS (
        UPDATE public.homestead_lab_logs
        SET log_text = NULL,
            raw_log_pruned_at = NOW()
        WHERE log_text IS NOT NULL
          AND (
              (lower(COALESCE(status, '')) = 'resolved'
               AND COALESCE(last_seen_at, created_at) <= NOW() - make_interval(days => GREATEST(1, COALESCE(p_resolved_days, 7))))
              OR
              (COALESCE(last_seen_at, created_at) <= NOW() - make_interval(days => GREATEST(7, COALESCE(p_open_days, 45))))
          )
        RETURNING 1
    )
    SELECT COUNT(*)::INTEGER INTO v_slimmed_count FROM slimmed;

    RETURN v_slimmed_count;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.slim_aged_homestead_lab_logs(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;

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

    -- 1. Scrub GoTrue auth.sessions IP / User-Agent
    BEGIN
        UPDATE auth.sessions
        SET ip = NULL,
            user_agent = NULL
        WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
        GET DIAGNOSTICS v_sessions_scrubbed = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
        v_sessions_scrubbed := 0;
    END;

    -- 2. Purge GoTrue auth.audit_log_entries > 24h
    BEGIN
        DELETE FROM auth.audit_log_entries
        WHERE created_at < (NOW() - INTERVAL '24 hours') OR created_at IS NULL;
        GET DIAGNOSTICS v_auth_audit_purged = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
        v_auth_audit_purged := 0;
    END;

    -- 3. Sweep expired citizen_staging_queue
    IF to_regclass('public.citizen_staging_queue') IS NOT NULL THEN
        DELETE FROM public.citizen_staging_queue
        WHERE expires_at IS NOT NULL AND expires_at < NOW();
        GET DIAGNOSTICS v_staging_purged = ROW_COUNT;
    END IF;

    -- 4. De-identify & prune inactive pwa_push_subscriptions (> 30d)
    IF to_regclass('public.pwa_push_subscriptions') IS NOT NULL THEN
        UPDATE public.pwa_push_subscriptions
        SET user_id = NULL,
            device_label = NULL
        WHERE user_id IS NOT NULL OR device_label IS NOT NULL;

        DELETE FROM public.pwa_push_subscriptions
        WHERE updated_at < (NOW() - INTERVAL '30 days');
        GET DIAGNOSTICS v_push_purged = ROW_COUNT;
    END IF;

    -- 5. Prune donation_event_nonces > 90d & keeper_email_dispatches > 90d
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

    -- 6. Prune closed / resolved non-statutory sanctuary_tickets > 90d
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

    -- 7. Scrub mason_post_views.user_id
    IF to_regclass('public.mason_post_views') IS NOT NULL THEN
        UPDATE public.mason_post_views
        SET user_id = NULL
        WHERE user_id IS NOT NULL;
        GET DIAGNOSTICS v_views_scrubbed = ROW_COUNT;
    END IF;

    -- 8. Non-destructive raw Homestead telemetry log slimming
    v_lab_slimmed := sanctuary_internal.slim_aged_homestead_lab_logs(7, 45);

    -- 9. Hour-36 Standalone TAKE IT DOWN Act (47 U.S.C. § 223a / Pub. L. 119-12) Auto-Safeguard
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
            LIMIT 25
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
                    LIMIT 25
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

CREATE OR REPLACE FUNCTION public.ping_spoke_autonomous_watchdog()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF (SELECT auth.uid()) IS NULL
       AND NOT sanctuary_internal.is_verified_hub_gateway()
       AND COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'skipped', true);
    END IF;

    RETURN sanctuary_internal.execute_spoke_statutory_and_retention_watchdog(false);
END;
$$;

REVOKE ALL ON FUNCTION public.ping_spoke_autonomous_watchdog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ping_spoke_autonomous_watchdog() TO anon, authenticated, service_role;

-- Schedule every 15 minutes via pg_cron when available
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
       AND to_regnamespace('cron') IS NOT NULL THEN
        BEGIN
            PERFORM cron.unschedule('sanctuary_spoke_zero_pii_watchdog');
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
        PERFORM cron.schedule(
            'sanctuary_spoke_zero_pii_watchdog',
            '*/15 * * * *',
            $cron$SELECT sanctuary_internal.execute_spoke_statutory_and_retention_watchdog(false);$cron$
        );
    END IF;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

-- 6. Audit #5.1: Harden handle_new_spoke_user() & protect_spoke_profile_fields() + Opportunistic Watchdog Ping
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
    -- Audit #5.1: Auto-promote Founding Wayfinder ONLY on a brand-new virgin standalone Spoke
    -- with zero existing Wayfinder/Admin profiles, zero Gateway tokens, and zero relink commitments!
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

    INSERT INTO public.profiles (id, username, role, is_banned, is_comm_banned, created_at)
    VALUES (NEW.id, v_username, v_role, false, false, NOW())
    ON CONFLICT (id) DO NOTHING;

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
        IF NEW.id IS DISTINCT FROM v_uid
           OR EXISTS (SELECT 1 FROM public.profiles WHERE lower(COALESCE(role, '')) IN ('wayfinder', 'admin'))
           OR EXISTS (SELECT 1 FROM sanctuary_internal.spoke_gateway_tokens)
           OR EXISTS (SELECT 1 FROM sanctuary_internal.spoke_relink_commitments) THEN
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

REVOKE ALL ON FUNCTION sanctuary_internal.protect_spoke_profile_fields() FROM PUBLIC, anon, authenticated;

-- Opportunistic 15-minute throttled watchdog execution on standalone profile sync
CREATE OR REPLACE FUNCTION public.register_spoke_relink_commitment(p_commitment_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_clean_hash TEXT := lower(btrim(COALESCE(p_commitment_hash, '')));
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    IF v_clean_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid SHA-256 commitment hash';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'profile_not_found');
    END IF;

    INSERT INTO sanctuary_internal.spoke_relink_commitments (profile_id, commitment_hash, updated_at)
    VALUES (v_uid, v_clean_hash, NOW())
    ON CONFLICT (profile_id) DO UPDATE
    SET commitment_hash = EXCLUDED.commitment_hash,
        updated_at = NOW();

    BEGIN
        PERFORM sanctuary_internal.execute_spoke_statutory_and_retention_watchdog(false);
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.register_spoke_relink_commitment(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_spoke_relink_commitment(TEXT) TO authenticated, service_role;

-- 7. Bump Spoke Schema Registry & Health / Readiness Validators to v16 (backward-compatible min v14)
INSERT INTO public.schema_migrations (version, name) VALUES
    (16, '0016_zero_pii_uuid_blinding_audit_and_watchdog')
ON CONFLICT (version) DO UPDATE
SET name = EXCLUDED.name;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 16);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;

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

REVOKE ALL ON FUNCTION public.inspect_spoke_database_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.inspect_spoke_database_health() TO anon, authenticated, service_role;

-- 8. Zero-PII Column-Level Grants, Hardware Ban Enumeration Lockdown, Constant-Time Recovery Oracle & Social Graph Privacy
CREATE OR REPLACE FUNCTION public.sanctuary_check_recovery_method(
    p_email TEXT DEFAULT NULL,
    p_blind_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN jsonb_build_object('is_blinded_account', true);
END;
$$;

REVOKE ALL ON FUNCTION public.sanctuary_check_recovery_method(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sanctuary_check_recovery_method(TEXT, TEXT) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "spoke_hardware_bans_select" ON public.hardware_bans;
REVOKE SELECT ON TABLE public.hardware_bans FROM PUBLIC, anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.hardware_bans TO anon, authenticated;
GRANT ALL ON TABLE public.hardware_bans TO service_role;

CREATE OR REPLACE FUNCTION public.check_hardware_ban(check_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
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

REVOKE SELECT ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, username, role, role_scopes) ON public.profiles TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.profiles TO anon, authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

DROP POLICY IF EXISTS "spoke_mason_followers_select" ON public.mason_followers;
CREATE POLICY "spoke_mason_followers_select" ON public.mason_followers
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR user_id = (SELECT auth.uid())
        OR sanctuary_internal.is_spoke_staff()
    );

REVOKE SELECT ON TABLE public.mason_post_likes FROM PUBLIC, anon;
GRANT SELECT (id, post_id) ON public.mason_post_likes TO anon;
GRANT SELECT (id, post_id, user_id) ON public.mason_post_likes TO authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.mason_post_likes TO anon, authenticated;
GRANT ALL ON TABLE public.mason_post_likes TO service_role;

REVOKE SELECT ON TABLE public.dispatch_poll_votes FROM PUBLIC, anon;
GRANT SELECT (id, broadcast_id, poll_id, option_id) ON public.dispatch_poll_votes TO anon;
GRANT SELECT (id, broadcast_id, poll_id, option_id, user_id) ON public.dispatch_poll_votes TO authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.dispatch_poll_votes TO anon, authenticated;
GRANT ALL ON TABLE public.dispatch_poll_votes TO service_role;

CREATE OR REPLACE FUNCTION public.gateway_select_spoke_profiles(
    p_ids UUID[] DEFAULT NULL,
    p_roles TEXT[] DEFAULT NULL,
    p_exclude_banned BOOLEAN DEFAULT false,
    p_limit INTEGER DEFAULT 5000
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_is_privileged BOOLEAN := sanctuary_internal.is_verified_hub_gateway() OR sanctuary_internal.is_spoke_staff();
    v_cap INTEGER := GREATEST(1, LEAST(10000, COALESCE(p_limit, 5000)));
    v_out JSONB;
BEGIN
    IF NOT v_is_privileged AND v_uid IS NULL THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            to_jsonb(sub) - 'dev_build_until' - 'donation_credit_cents' - 'total_months_unlocked'
        ),
        '[]'::jsonb
    )
    INTO v_out
    FROM (
        SELECT p.*
        FROM public.profiles p
        WHERE (v_is_privileged OR p.id = v_uid)
          AND (p_ids IS NULL OR p.id = ANY(p_ids))
          AND (p_roles IS NULL OR lower(COALESCE(p.role, '')) = ANY(p_roles))
          AND (NOT COALESCE(p_exclude_banned, false) OR COALESCE(p.is_banned, false) = false)
        ORDER BY p.username ASC
        LIMIT v_cap
    ) sub;

    RETURN COALESCE(v_out, '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.gateway_select_spoke_profiles(UUID[], TEXT[], BOOLEAN, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gateway_select_spoke_profiles(UUID[], TEXT[], BOOLEAN, INTEGER) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_mason_follower_count(p_mason_id UUID)
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN p_mason_id IS NULL THEN 0::BIGINT
        ELSE (SELECT COUNT(*)::BIGINT FROM public.mason_followers mf WHERE mf.mason_id = p_mason_id)
    END;
$$;

REVOKE ALL ON FUNCTION public.get_mason_follower_count(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_mason_follower_count(UUID) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gateway_find_user_post_like(
    p_post_id UUID,
    p_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_target_uid UUID := CASE
        WHEN sanctuary_internal.is_verified_hub_gateway() THEN p_user_id
        ELSE (SELECT auth.uid())
    END;
    v_like_id UUID;
BEGIN
    IF p_post_id IS NULL OR v_target_uid IS NULL THEN
        RETURN jsonb_build_object('id', NULL);
    END IF;
    SELECT mpl.id INTO v_like_id
    FROM public.mason_post_likes mpl
    WHERE mpl.post_id = p_post_id
      AND mpl.user_id = v_target_uid
    LIMIT 1;
    RETURN jsonb_build_object('id', v_like_id);
END;
$$;

REVOKE ALL ON FUNCTION public.gateway_find_user_post_like(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gateway_find_user_post_like(UUID, UUID) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_dispatch_poll_votes_masked(
    p_broadcast_id UUID,
    p_viewer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_viewer UUID := CASE
        WHEN sanctuary_internal.is_verified_hub_gateway() THEN p_viewer_id
        ELSE (SELECT auth.uid())
    END;
    v_out JSONB;
BEGIN
    IF p_broadcast_id IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', v.id,
                'broadcast_id', v.broadcast_id,
                'poll_id', v.poll_id,
                'option_id', v.option_id,
                'is_viewer_vote', (v_viewer IS NOT NULL AND v.user_id = v_viewer)
            )
        ),
        '[]'::jsonb
    )
    INTO v_out
    FROM public.dispatch_poll_votes v
    WHERE v.broadcast_id = p_broadcast_id;

    RETURN COALESCE(v_out, '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_dispatch_poll_votes_masked(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dispatch_poll_votes_masked(UUID, UUID) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gateway_verify_social_row_owner(
    p_table TEXT,
    p_row_id UUID,
    p_user_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_owner UUID;
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway() THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;
    IF p_row_id IS NULL OR p_user_id IS NULL THEN
        RETURN 'not_found';
    END IF;

    IF lower(btrim(COALESCE(p_table, ''))) = 'mason_post_likes' THEN
        SELECT user_id INTO v_owner FROM public.mason_post_likes WHERE id = p_row_id;
    ELSIF lower(btrim(COALESCE(p_table, ''))) = 'dispatch_poll_votes' THEN
        SELECT user_id INTO v_owner FROM public.dispatch_poll_votes WHERE id = p_row_id;
    ELSE
        RAISE EXCEPTION 'Unsupported social ownership table';
    END IF;

    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;
    IF v_owner = p_user_id THEN
        RETURN 'owned';
    END IF;
    RETURN 'other';
END;
$$;

REVOKE ALL ON FUNCTION public.gateway_verify_social_row_owner(TEXT, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gateway_verify_social_row_owner(TEXT, UUID, UUID) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gateway_purge_citizen_social_rows(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway() THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;
    IF p_user_id IS NULL THEN
        RETURN jsonb_build_object('ok', false);
    END IF;

    DELETE FROM public.mason_followers WHERE user_id = p_user_id;
    DELETE FROM public.mason_post_likes WHERE user_id = p_user_id;
    DELETE FROM public.mason_post_views WHERE user_id = p_user_id;
    DELETE FROM public.dispatch_poll_votes WHERE user_id = p_user_id;

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.gateway_purge_citizen_social_rows(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gateway_purge_citizen_social_rows(UUID) TO anon, authenticated, service_role;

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

    IF to_regclass('public.profiles') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role_scopes TEXT[]';
    END IF;
    IF to_regclass('public.content_flags') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.content_flags ADD COLUMN IF NOT EXISTS requested_tier SMALLINT';
        EXECUTE 'ALTER TABLE public.content_flags ALTER COLUMN reporter_id DROP NOT NULL';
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

    PERFORM pg_notify('pgrst', 'reload schema');
    v_repairs := array_append(v_repairs, 'reloaded_postgrest_schema_cache');

    RETURN jsonb_build_object(
        'ok', true,
        'repairs_applied', to_jsonb(v_repairs),
        'health', public.inspect_spoke_database_health()
    );
END;
$$;

REVOKE ALL ON FUNCTION public.repair_spoke_database_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.repair_spoke_database_health() TO anon, authenticated, service_role;

SELECT public.repair_spoke_database_health();

NOTIFY pgrst, 'reload schema';
