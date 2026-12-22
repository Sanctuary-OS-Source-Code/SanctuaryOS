-- ============================================================================
-- Hub Migration 0011: Red-Team Hardening (CRIT-02, HIGH-03, MED-03, MED-04)
-- 1. CRIT-02: Removes the non-staff self-insert branch on public.hardware_bans; self-bans now go through the
--    atomic `public.submit_self_hardware_ban()` RPC, which suspends the CALLER'S OWN account in the same
--    transaction (one injected hash costs one sacrificed identity; cannot target another account).
-- 2. HIGH-03: `guard_keeper_ticket_columns()` now also runs BEFORE INSERT, stripping caller-supplied
--    assigned_to / specialist_ids / escalated_scope and clamping status to NEW/OPEN for non-staff.
-- 3. MED-03: auth.sessions scrubber trigger attachment no longer fails silently — the outcome is recorded in
--    `sanctuary_internal.runtime_secrets` and surfaced via `public.get_zero_pii_scrubber_status()`.
-- 4. MED-04: `internal_upsert_spoke_credential()` accepts HKDF-SHA-384 `enc:v2:` Split-Custody envelopes.
-- ============================================================================

-- 1. CRIT-02 ------------------------------------------------------------------
DROP POLICY IF EXISTS "hub_hardware_bans_insert" ON public.hardware_bans;
CREATE POLICY "hub_hardware_bans_insert" ON public.hardware_bans
    FOR INSERT TO authenticated
    WITH CHECK (sanctuary_internal.is_hub_keeper());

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

    -- One self-submitted hash per identity: an already-suspended account cannot keep injecting hashes.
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

-- 2. HIGH-03 ------------------------------------------------------------------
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

DROP TRIGGER IF EXISTS trg_guard_keeper_ticket_columns ON public.keeper_tickets;
CREATE TRIGGER trg_guard_keeper_ticket_columns
    BEFORE INSERT OR UPDATE ON public.keeper_tickets
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_keeper_ticket_columns();

-- 3. MED-03 -------------------------------------------------------------------
-- (Re)create the scrubber function first: Keepers Core production was missing it entirely (SQLSTATE 42883), which
-- the old `EXCEPTION WHEN OTHERS THEN NULL` block had been hiding.
CREATE OR REPLACE FUNCTION sanctuary_internal.scrub_auth_session_pii_trigger()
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

REVOKE ALL ON FUNCTION sanctuary_internal.scrub_auth_session_pii_trigger() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    v_status TEXT;
BEGIN
    BEGIN
        EXECUTE 'DROP TRIGGER IF EXISTS trg_sanctuary_scrub_auth_session_pii ON auth.sessions';
        EXECUTE 'CREATE TRIGGER trg_sanctuary_scrub_auth_session_pii BEFORE INSERT OR UPDATE ON auth.sessions FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.scrub_auth_session_pii_trigger()';
        v_status := 'attached';
    EXCEPTION WHEN OTHERS THEN
        v_status := 'unavailable:' || SQLSTATE;
        RAISE WARNING 'Sanctuary OS: auth.sessions PII scrubber trigger could not be attached (%: %). The 15-minute watchdog sweep remains the fallback.', SQLSTATE, SQLERRM;
    END;

    INSERT INTO sanctuary_internal.runtime_secrets (key, value, vault_secret_id, updated_at)
    VALUES ('auth_session_scrub_trigger_status', v_status, NULL, NOW())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        vault_secret_id = NULL,
        updated_at = NOW();
END $$;

CREATE OR REPLACE FUNCTION public.get_zero_pii_scrubber_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
AS $$
DECLARE
    v_trigger_attached BOOLEAN := false;
    v_pii_rows INTEGER := NULL;
    v_last_sweep BIGINT := 0;
    v_recorded TEXT := NULL;
BEGIN
    IF COALESCE((SELECT auth.jwt() ->> 'role'), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role')
       AND NOT sanctuary_internal.is_hub_staff() THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = to_regclass('auth.sessions')
          AND tgname = 'trg_sanctuary_scrub_auth_session_pii'
          AND NOT tgisinternal
    ) INTO v_trigger_attached;

    BEGIN
        SELECT COUNT(*)::INTEGER INTO v_pii_rows
        FROM auth.sessions
        WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
    EXCEPTION WHEN OTHERS THEN
        v_pii_rows := NULL;
    END;

    SELECT value INTO v_recorded FROM sanctuary_internal.runtime_secrets WHERE key = 'auth_session_scrub_trigger_status';
    SELECT CASE WHEN value ~ '^[0-9]+$' THEN value::BIGINT ELSE 0 END INTO v_last_sweep
    FROM sanctuary_internal.runtime_secrets WHERE key = 'last_hub_watchdog_sweep_epoch';

    RETURN jsonb_build_object(
        'session_trigger_attached', v_trigger_attached,
        'session_trigger_recorded_status', COALESCE(v_recorded, 'unknown'),
        'sessions_with_pii', v_pii_rows,
        'last_watchdog_sweep_epoch', COALESCE(v_last_sweep, 0),
        'mode', CASE WHEN v_trigger_attached THEN 'realtime_trigger' ELSE 'watchdog_sweep_15m' END
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_zero_pii_scrubber_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_zero_pii_scrubber_status() TO authenticated, service_role;

-- 4. MED-04 -------------------------------------------------------------------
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
    IF COALESCE(auth.role(), '') <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    IF left(v_clean_env, 7) NOT IN ('enc:v1:', 'enc:v2:') THEN
        RAISE EXCEPTION 'Spoke credential must be sealed in an enc:v1 / enc:v2 envelope before DB storage';
    END IF;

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

INSERT INTO public.schema_migrations (version, name) VALUES
    (11, '0011_red_team_hardening')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
