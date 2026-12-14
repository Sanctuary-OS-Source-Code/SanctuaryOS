-- Spoke Migration 0003: Granular Role Scopes, Ticket Specialists & RLS-Isolated Internal Staff Notes
-- Idempotent mirror of migration applied to Spoke Supabase project.

ALTER TABLE IF EXISTS public.profiles
    ADD COLUMN IF NOT EXISTS role_scopes TEXT[] DEFAULT NULL;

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
        NEW.last_donation_at := NULL;
        IF NEW.id IS DISTINCT FROM v_uid THEN
            NEW.email := NULL;
        END IF;
        RETURN NEW;
    END IF;

    NEW.dev_build_until := OLD.dev_build_until;
    NEW.donation_credit_cents := OLD.donation_credit_cents;
    NEW.total_months_unlocked := OLD.total_months_unlocked;
    NEW.last_donation_at := OLD.last_donation_at;
    IF OLD.id IS DISTINCT FROM v_uid THEN
        NEW.email := OLD.email;
    END IF;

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

ALTER TABLE IF EXISTS public.sanctuary_tickets
    ADD COLUMN IF NOT EXISTS specialist_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS escalated_scope TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_sanctuary_tickets_specialist_ids
    ON public.sanctuary_tickets USING GIN (specialist_ids);

DROP POLICY IF EXISTS "spoke_sanctuary_tickets_select" ON public.sanctuary_tickets;
CREATE POLICY "spoke_sanctuary_tickets_select" ON public.sanctuary_tickets
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR author_id = (SELECT auth.uid())
        OR assigned_to = (SELECT auth.uid())
        OR (SELECT auth.uid()) = ANY(specialist_ids)
        OR sanctuary_internal.is_spoke_staff()
    );

DROP POLICY IF EXISTS "spoke_sanctuary_tickets_update" ON public.sanctuary_tickets;
CREATE POLICY "spoke_sanctuary_tickets_update" ON public.sanctuary_tickets
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR author_id = (SELECT auth.uid())
        OR assigned_to = (SELECT auth.uid())
        OR (SELECT auth.uid()) = ANY(specialist_ids)
        OR sanctuary_internal.is_spoke_staff()
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR author_id = (SELECT auth.uid())
        OR assigned_to = (SELECT auth.uid())
        OR (SELECT auth.uid()) = ANY(specialist_ids)
        OR sanctuary_internal.is_spoke_staff()
    );

CREATE OR REPLACE FUNCTION sanctuary_internal.guard_citizen_ticket_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF sanctuary_internal.is_verified_hub_gateway()
       OR sanctuary_internal.is_spoke_staff() THEN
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

CREATE TABLE IF NOT EXISTS public.sanctuary_ticket_internal_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.sanctuary_tickets(id) ON DELETE CASCADE,
    author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    author_label TEXT NOT NULL,
    note_text TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sanctuary_ticket_internal_notes_ticket
    ON public.sanctuary_ticket_internal_notes(ticket_id, created_at ASC);

ALTER TABLE public.sanctuary_ticket_internal_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sanctuary_ticket_internal_notes FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sanctuary_ticket_internal_notes TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "spoke_ticket_internal_notes_staff" ON public.sanctuary_ticket_internal_notes;
CREATE POLICY "spoke_ticket_internal_notes_staff" ON public.sanctuary_ticket_internal_notes
    FOR ALL TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

CREATE OR REPLACE FUNCTION sanctuary_internal.relink_spoke_profile_uuid(
    p_legacy_uuid UUID,
    p_new_uid UUID,
    p_claim_secret TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_legacy_profile public.profiles%ROWTYPE;
    v_new_profile public.profiles%ROWTYPE;
    v_commitment_hash TEXT;
    v_expected_hash TEXT;
    v_final_username TEXT;
    v_final_role TEXT;
BEGIN
    IF p_legacy_uuid IS NULL OR p_new_uid IS NULL OR btrim(COALESCE(p_claim_secret, '')) = '' THEN
        RAISE EXCEPTION 'Invalid relink credentials.';
    END IF;

    IF p_legacy_uuid = p_new_uid THEN
        RETURN jsonb_build_object('ok', true, 'already_linked', true, 'id', p_new_uid);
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
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'scout_suggestions' AND column_name = 'submitter_id'
    ) THEN
        EXECUTE 'UPDATE public.scout_suggestions SET submitter_id = $1 WHERE submitter_id = $2'
            USING p_new_uid, p_legacy_uuid;
    END IF;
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

DO $$
BEGIN
    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        INSERT INTO public.schema_migrations (version, name) VALUES
            (4, '0004_spoke_role_scopes_and_ticket_specialists')
        ON CONFLICT (version) DO NOTHING;
    END IF;
END $$;
