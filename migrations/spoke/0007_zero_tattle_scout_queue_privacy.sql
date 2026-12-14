-- ============================================================================
-- Sanctuary OS Spoke Incremental Migration 0007 -> Version 8
-- Zero-Tattle Scout Queue Privacy & Unlinkable Blind Consensus Deduplication:
--   1. Drops `submitter_id` (and its foreign key + index to `public.profiles`)
--      completely from `public.scout_suggestions`, eliminating any ability for
--      Spoke database inspection or PostgREST queries to identify which Citizen
--      submitted Scout metadata.
--   2. Adds `dedup_blind_tag TEXT` + partial unique index
--      `idx_scout_suggestions_hash_blind_dedup (dna_hash, dedup_blind_tag) WHERE status = 'pending'`
--      populated exclusively by Keepers Core `game-gateway` with a per-Spoke,
--      per-DNA-hash HMAC-SHA256 tag (unlinkable across artifacts and non-reversible
--      by Spoke admins, while preserving 1-Citizen = 1-Consensus-Vote protection).
--   3. Updates `sanctuary_internal.relink_spoke_profile_uuid` so sovereign profile
--      relinks no longer reference `scout_suggestions.submitter_id`.
--   4. Enforces DB-level anonymous report scrubbing on `nexus_reports`,
--      `blueprint_reports`, and `content_flags`.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Drop legacy submitter_id-dependent policies on public.scout_suggestions
DROP POLICY IF EXISTS "spoke_scout_suggestions_select" ON public.scout_suggestions;
DROP POLICY IF EXISTS "spoke_scout_suggestions_insert" ON public.scout_suggestions;
DROP POLICY IF EXISTS "spoke_scout_suggestions_update" ON public.scout_suggestions;
DROP POLICY IF EXISTS "spoke_scout_suggestions_delete" ON public.scout_suggestions;

-- 2. Permanently drop submitter_id & add per-hash blind dedup column + partial unique index
DROP INDEX IF EXISTS public.idx_spoke_scout_suggestions_submitter_id;

ALTER TABLE IF EXISTS public.scout_suggestions
    DROP COLUMN IF EXISTS submitter_id;

ALTER TABLE IF EXISTS public.scout_suggestions
    ADD COLUMN IF NOT EXISTS dedup_blind_tag TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scout_suggestions_hash_blind_dedup
    ON public.scout_suggestions(dna_hash, dedup_blind_tag)
    WHERE dedup_blind_tag IS NOT NULL AND status = 'pending';

-- 3. Recreate clean RLS policies with explicit roles and zero submitter_id references
ALTER TABLE IF EXISTS public.scout_suggestions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "spoke_scout_suggestions_select" ON public.scout_suggestions
    FOR SELECT TO anon, authenticated USING (true);

CREATE POLICY "spoke_scout_suggestions_insert" ON public.scout_suggestions
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT auth.uid()) IS NOT NULL
    );

CREATE POLICY "spoke_scout_suggestions_update" ON public.scout_suggestions
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_creator_or_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_creator_or_staff());

CREATE POLICY "spoke_scout_suggestions_delete" ON public.scout_suggestions
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_creator_or_staff());

-- 4. Update relink_spoke_profile_uuid so it never references dropped scout_suggestions.submitter_id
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

    SELECT * INTO v_legacy_profile
    FROM public.profiles
    WHERE id = p_legacy_uuid
    FOR UPDATE;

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
            convert_to(
                'sanctuary_spoke_relink_v1:' || lower(p_legacy_uuid::text) || ':' || btrim(p_claim_secret),
                'UTF8'
            )
        ),
        'hex'
    );

    IF lower(btrim(v_commitment_hash)) <> v_expected_hash THEN
        RAISE EXCEPTION 'Cryptographic relink verification failed for this System ID.';
    END IF;

    SELECT * INTO v_new_profile
    FROM public.profiles
    WHERE id = p_new_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active Spoke profile record not found.';
    END IF;

    PERFORM set_config('sanctuary.allow_profile_relink', 'true', true);

    UPDATE public.masons SET profile_id = p_new_uid WHERE profile_id = p_legacy_uuid;

    INSERT INTO public.mason_followers (user_id, mason_id, created_at)
    SELECT p_new_uid, mason_id, created_at
    FROM public.mason_followers
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (user_id, mason_id) DO NOTHING;
    DELETE FROM public.mason_followers WHERE user_id = p_legacy_uuid;

    UPDATE public.mods SET last_updated_by = p_new_uid WHERE last_updated_by = p_legacy_uuid;
    UPDATE public.blueprints SET mason_id = p_new_uid WHERE mason_id = p_legacy_uuid;
    UPDATE public.blueprint_reports SET reporter_id = p_new_uid WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_assets SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.nexus_reports SET reporter_id = p_new_uid WHERE reporter_id = p_legacy_uuid;
    UPDATE public.mason_post_comments SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;

    INSERT INTO public.mason_post_likes (post_id, user_id, created_at)
    SELECT post_id, p_new_uid, created_at
    FROM public.mason_post_likes
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_likes WHERE user_id = p_legacy_uuid;

    INSERT INTO public.mason_post_views (post_id, user_id, created_at)
    SELECT post_id, p_new_uid, created_at
    FROM public.mason_post_views
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_views WHERE user_id = p_legacy_uuid;

    INSERT INTO public.dispatch_poll_votes (broadcast_id, poll_id, option_id, user_id, created_at)
    SELECT broadcast_id, poll_id, option_id, p_new_uid, created_at
    FROM public.dispatch_poll_votes
    WHERE user_id = p_legacy_uuid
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
    UPDATE public.pwa_push_subscriptions SET user_id = p_new_uid WHERE user_id = p_legacy_uuid;

    DELETE FROM sanctuary_internal.spoke_relink_commitments WHERE profile_id = p_legacy_uuid;
    DELETE FROM public.profiles WHERE id = p_legacy_uuid;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE lower(username) = lower(v_legacy_profile.username)
          AND id <> p_new_uid
    ) THEN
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
        comm_blacklist_reason = COALESCE(v_new_profile.comm_blacklist_reason, v_legacy_profile.comm_blacklist_reason)
    WHERE id = p_new_uid;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Cryptographic Spoke Profile Relink',
        'profiles',
        v_final_username,
        p_new_uid,
        'Verified SHA-256 relink commitment for legacy System ID ' || p_legacy_uuid::text
    );

    PERFORM set_config('sanctuary.allow_profile_relink', 'false', true);

    RETURN jsonb_build_object(
        'ok', true,
        'id', p_new_uid,
        'legacy_id', p_legacy_uuid,
        'username', v_final_username,
        'role', v_final_role
    );
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.relink_spoke_profile_uuid(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- 5. Scrub legacy report identity and enforce DB-level anonymous report trigger
UPDATE public.nexus_reports
SET reporter_id = NULL, reporter_name = 'Anonymous'
WHERE reporter_id IS NOT NULL OR COALESCE(reporter_name, '') <> 'Anonymous';

UPDATE public.blueprint_reports
SET reporter_id = NULL, reporter_name = 'Anonymous'
WHERE reporter_id IS NOT NULL OR COALESCE(reporter_name, '') <> 'Anonymous';

UPDATE public.content_flags
SET reporter_id = NULL
WHERE reporter_id IS NOT NULL;

CREATE OR REPLACE FUNCTION sanctuary_internal.scrub_anonymous_report_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.reporter_id := NULL;
    IF TG_TABLE_NAME IN ('nexus_reports', 'blueprint_reports') THEN
        NEW.reporter_name := 'Anonymous';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scrub_nexus_report_identity ON public.nexus_reports;
CREATE TRIGGER trg_scrub_nexus_report_identity
    BEFORE INSERT OR UPDATE ON public.nexus_reports
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.scrub_anonymous_report_identity();

DROP TRIGGER IF EXISTS trg_scrub_blueprint_report_identity ON public.blueprint_reports;
CREATE TRIGGER trg_scrub_blueprint_report_identity
    BEFORE INSERT OR UPDATE ON public.blueprint_reports
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.scrub_anonymous_report_identity();

DROP TRIGGER IF EXISTS trg_scrub_content_flag_identity ON public.content_flags;
CREATE TRIGGER trg_scrub_content_flag_identity
    BEFORE INSERT OR UPDATE ON public.content_flags
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.scrub_anonymous_report_identity();

INSERT INTO public.schema_migrations (version, name)
VALUES (8, '0008_zero_tattle_scout_queue_privacy')
ON CONFLICT (version) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_spoke_schema_version()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT MAX(version) FROM public.schema_migrations), 8);
$$;

REVOKE ALL ON FUNCTION public.get_spoke_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_spoke_schema_version() TO anon, authenticated, service_role;
