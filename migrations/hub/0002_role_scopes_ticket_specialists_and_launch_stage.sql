-- Hub Migration 0002: Granular Role Scopes, Keeper Ticket Specialists & Internal Notes, Spoke Launch Stages
-- Idempotent mirror of migration applied to Hub Supabase project.

ALTER TABLE IF EXISTS public.profiles
    ADD COLUMN IF NOT EXISTS role_scopes TEXT[] DEFAULT NULL;

CREATE OR REPLACE FUNCTION sanctuary_internal.protect_profile_supporter_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role'
       AND COALESCE(current_setting('sanctuary.internal_rpc', true), '') IS DISTINCT FROM 'true'
       AND session_user NOT IN ('postgres', 'supabase_admin')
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
            NEW.last_donation_at := NULL;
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
            NEW.last_donation_at := OLD.last_donation_at;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE IF EXISTS public.keeper_tickets
    ADD COLUMN IF NOT EXISTS specialist_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS escalated_scope TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_keeper_tickets_specialist_ids
    ON public.keeper_tickets USING GIN (specialist_ids);

DROP POLICY IF EXISTS "hub_keeper_tickets_select" ON public.keeper_tickets;
CREATE POLICY "hub_keeper_tickets_select" ON public.keeper_tickets
    FOR SELECT TO authenticated
    USING (
        author_id = (SELECT auth.uid())
        OR assigned_to = (SELECT auth.uid())
        OR (SELECT auth.uid()) = ANY(specialist_ids)
        OR sanctuary_internal.is_hub_staff()
    );

DROP POLICY IF EXISTS "hub_keeper_tickets_update" ON public.keeper_tickets;
CREATE POLICY "hub_keeper_tickets_update" ON public.keeper_tickets
    FOR UPDATE TO authenticated
    USING (
        author_id = (SELECT auth.uid())
        OR assigned_to = (SELECT auth.uid())
        OR (SELECT auth.uid()) = ANY(specialist_ids)
        OR sanctuary_internal.is_hub_staff()
    )
    WITH CHECK (
        author_id = (SELECT auth.uid())
        OR assigned_to = (SELECT auth.uid())
        OR (SELECT auth.uid()) = ANY(specialist_ids)
        OR sanctuary_internal.is_hub_staff()
    );

CREATE OR REPLACE FUNCTION sanctuary_internal.guard_keeper_ticket_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF COALESCE(auth.role(), '') = 'service_role'
       OR session_user IN ('postgres', 'supabase_admin')
       OR sanctuary_internal.is_hub_staff() THEN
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

CREATE TABLE IF NOT EXISTS public.keeper_ticket_internal_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.keeper_tickets(id) ON DELETE CASCADE,
    author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    author_label TEXT NOT NULL,
    note_text TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_keeper_ticket_internal_notes_ticket
    ON public.keeper_ticket_internal_notes(ticket_id, created_at ASC);

ALTER TABLE public.keeper_ticket_internal_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.keeper_ticket_internal_notes FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.keeper_ticket_internal_notes TO authenticated, service_role;

DROP POLICY IF EXISTS "hub_keeper_ticket_internal_notes_staff" ON public.keeper_ticket_internal_notes;
CREATE POLICY "hub_keeper_ticket_internal_notes_staff" ON public.keeper_ticket_internal_notes
    FOR ALL TO authenticated
    USING (sanctuary_internal.is_hub_staff())
    WITH CHECK (sanctuary_internal.is_hub_staff());

ALTER TABLE IF EXISTS public.sanctuary_games
    ADD COLUMN IF NOT EXISTS launch_stage TEXT NOT NULL DEFAULT 'live';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'sanctuary_games_launch_stage_check'
          AND conrelid = 'public.sanctuary_games'::regclass
    ) THEN
        ALTER TABLE public.sanctuary_games
            ADD CONSTRAINT sanctuary_games_launch_stage_check
            CHECK (launch_stage IN ('keepers_only', 'staff_testing', 'live', 'hidden'));
    END IF;
END $$;

UPDATE public.sanctuary_games
SET launch_stage = 'keepers_only'
WHERE COALESCE(is_keepers_only, false) = true
  AND launch_stage = 'live';

UPDATE public.sanctuary_games
SET launch_stage = 'hidden'
WHERE COALESCE(is_active, true) = false
  AND COALESCE(is_keepers_only, false) = false
  AND launch_stage = 'live';

CREATE TABLE IF NOT EXISTS public.spoke_onboarding_staff (
    game_id UUID NOT NULL REFERENCES public.sanctuary_games(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    spoke_role TEXT NOT NULL DEFAULT 'wayfinder',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (game_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_spoke_onboarding_staff_user
    ON public.spoke_onboarding_staff(user_id);

ALTER TABLE public.spoke_onboarding_staff ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.spoke_onboarding_staff FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.spoke_onboarding_staff TO authenticated;
GRANT ALL ON TABLE public.spoke_onboarding_staff TO service_role;

DROP POLICY IF EXISTS "hub_spoke_onboarding_staff_select" ON public.spoke_onboarding_staff;
CREATE POLICY "hub_spoke_onboarding_staff_select" ON public.spoke_onboarding_staff
    FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()) OR sanctuary_internal.is_hub_keeper());

CREATE OR REPLACE FUNCTION sanctuary_internal.can_view_onboarding_spoke(p_game_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.spoke_onboarding_staff s
        WHERE s.game_id = p_game_id
          AND s.user_id = (SELECT auth.uid())
    );
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.can_view_onboarding_spoke(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sanctuary_internal.can_view_onboarding_spoke(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS "hub_sanctuary_games_select_anon" ON public.sanctuary_games;
CREATE POLICY "hub_sanctuary_games_select_anon" ON public.sanctuary_games
    FOR SELECT TO anon
    USING (
        COALESCE(is_keepers_only, false) = false
        AND COALESCE(is_active, true) = true
        AND launch_stage = 'live'
    );

DROP POLICY IF EXISTS "hub_sanctuary_games_select_auth" ON public.sanctuary_games;
CREATE POLICY "hub_sanctuary_games_select_auth" ON public.sanctuary_games
    FOR SELECT TO authenticated
    USING (
        sanctuary_internal.is_hub_keeper()
        OR (
            COALESCE(is_keepers_only, false) = false
            AND COALESCE(is_active, true) = true
            AND (
                launch_stage = 'live'
                OR (
                    launch_stage = 'staff_testing'
                    AND sanctuary_internal.can_view_onboarding_spoke(id)
                )
            )
        )
    );
