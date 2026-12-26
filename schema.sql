-- ============================================================================
-- SANCTUARY OS: TURNKEY SPOKE DATABASE SCHEMA (V0.6.0-Dev.13)
-- ============================================================================
-- HOW TO USE:
-- 1. Create a new Supabase project for your game community (Spoke).
-- 2. Copy and paste this entire file into the Supabase SQL Editor and click RUN.
-- 3. Copy your Project URL, Anon Key, and the one-time Spoke Gateway Token
--    (`spk_gw_...`) printed in the SQL result (NEVER copy your service_role key!)
--    and link your Spoke in Keepers Core -> Active Workspaces (or run
--    SELECT * FROM public.mint_spoke_gateway_token(); at any time to rotate).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. PRIVATE INTERNAL SCHEMA, VAULT-SEALED SECRETS & GATEWAY TOKENS
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS sanctuary_internal;
REVOKE ALL ON SCHEMA sanctuary_internal FROM PUBLIC;
GRANT USAGE ON SCHEMA sanctuary_internal TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS sanctuary_internal.runtime_secrets (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '[VAULT_SEALED]',
    vault_secret_id UUID,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE sanctuary_internal.runtime_secrets
    ADD COLUMN IF NOT EXISTS vault_secret_id UUID;

REVOKE ALL ON TABLE sanctuary_internal.runtime_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE sanctuary_internal.runtime_secrets TO service_role;
ALTER TABLE sanctuary_internal.runtime_secrets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_runtime_secrets" ON sanctuary_internal.runtime_secrets;
CREATE POLICY "service_role_runtime_secrets" ON sanctuary_internal.runtime_secrets
    FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION sanctuary_internal.read_runtime_secret(p_key TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_val TEXT;
    v_vault_id UUID;
BEGIN
    SELECT value, vault_secret_id
    INTO v_val, v_vault_id
    FROM sanctuary_internal.runtime_secrets
    WHERE key = p_key;

    IF v_vault_id IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
        EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = $1'
        INTO v_val
        USING v_vault_id;
        RETURN v_val;
    END IF;

    IF v_val = '[VAULT_SEALED]' THEN
        RETURN NULL;
    END IF;
    RETURN v_val;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.read_runtime_secret(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION sanctuary_internal.read_runtime_secret(TEXT) TO service_role;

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

CREATE OR REPLACE FUNCTION sanctuary_internal.cleanup_runtime_secret_vault()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF OLD.vault_secret_id IS NOT NULL AND to_regnamespace('vault') IS NOT NULL THEN
        EXECUTE 'DELETE FROM vault.secrets WHERE id = $1' USING OLD.vault_secret_id;
    END IF;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.cleanup_runtime_secret_vault() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cleanup_runtime_secret_vault ON sanctuary_internal.runtime_secrets;
CREATE TRIGGER trg_cleanup_runtime_secret_vault
    AFTER DELETE ON sanctuary_internal.runtime_secrets
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.cleanup_runtime_secret_vault();

DO $$
DECLARE
    r RECORD;
BEGIN
    IF to_regnamespace('vault') IS NOT NULL THEN
        FOR r IN
            SELECT key, value
            FROM sanctuary_internal.runtime_secrets
            WHERE vault_secret_id IS NULL
              AND COALESCE(value, '') <> ''
              AND value <> '[VAULT_SEALED]'
              AND key NOT IN (
                  'last_hub_watchdog_sweep_epoch',
                  'last_spoke_watchdog_sweep_epoch',
                  'auth_session_scrub_trigger_status'
              )
        LOOP
            PERFORM sanctuary_internal.write_runtime_secret(r.key, r.value);
        END LOOP;
    END IF;
END;
$$;

-- Scoped Hub Gateway Tokens (Salted HMAC-SHA256 digests only; raw spk_gw_* secret is NEVER stored)
CREATE TABLE IF NOT EXISTS sanctuary_internal.spoke_gateway_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label TEXT NOT NULL DEFAULT 'Hub Gateway Uplink',
    token_salt TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    key_fingerprint TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMP WITH TIME ZONE
);

REVOKE ALL ON TABLE sanctuary_internal.spoke_gateway_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE sanctuary_internal.spoke_gateway_tokens TO service_role;
ALTER TABLE sanctuary_internal.spoke_gateway_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_spoke_gateway_tokens" ON sanctuary_internal.spoke_gateway_tokens;
CREATE POLICY "service_role_spoke_gateway_tokens" ON sanctuary_internal.spoke_gateway_tokens
    FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ============================================================================
-- 2. IDEMPOTENT UPGRADE NOTICE (NON-DESTRUCTIVE COPY & PASTE)
-- ============================================================================
-- All tables below use CREATE TABLE IF NOT EXISTS and additive ALTER TABLE ...
-- ADD COLUMN IF NOT EXISTS blocks so this script can be safely pasted and
-- re-run inside the Supabase SQL Editor on existing databases without data loss.

-- ============================================================================
-- 3. IDENTITY & CREATOR TABLES (HUB-DECOUPLED SPOKE PROFILES)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'citizen',
    is_banned BOOLEAN DEFAULT false,
    blacklist_reason TEXT,
    is_comm_banned BOOLEAN DEFAULT false,
    comm_blacklist_reason TEXT,
    dev_build_until TIMESTAMP WITH TIME ZONE,
    donation_credit_cents INTEGER DEFAULT 0,
    total_months_unlocked INTEGER DEFAULT 0,
    web_dev_channel_enabled BOOLEAN DEFAULT false,
    dmca_strike_count SMALLINT NOT NULL DEFAULT 0,
    cloud_publishing_revoked BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE IF EXISTS public.profiles
    ADD COLUMN IF NOT EXISTS role_scopes TEXT[] DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS dev_build_until TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS donation_credit_cents INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS total_months_unlocked INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS web_dev_channel_enabled BOOLEAN DEFAULT false,
    ADD COLUMN IF NOT EXISTS dmca_strike_count SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cloud_publishing_revoked BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS sanctuary_internal.spoke_relink_commitments (
    profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    commitment_hash TEXT NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

REVOKE ALL ON TABLE sanctuary_internal.spoke_relink_commitments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE sanctuary_internal.spoke_relink_commitments TO service_role;
ALTER TABLE sanctuary_internal.spoke_relink_commitments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_spoke_relink_commitments" ON sanctuary_internal.spoke_relink_commitments;
CREATE POLICY "service_role_spoke_relink_commitments" ON sanctuary_internal.spoke_relink_commitments
    FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.masons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    bio TEXT,
    avatar_url TEXT,
    patreon_url TEXT,
    donation_url TEXT,
    payment_processor TEXT DEFAULT 'patreon',
    patreon_campaign_id TEXT,
    website_url TEXT,
    discord_url TEXT,
    is_verified BOOLEAN DEFAULT false,
    followers_count INTEGER DEFAULT 0,
    pinned_mod_id UUID,
    pinned_asset_id UUID,
    pinned_blueprint_id INTEGER,
    pinned_collection_id TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mason_followers (
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    mason_id UUID NOT NULL REFERENCES public.masons(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    PRIMARY KEY (user_id, mason_id)
);

CREATE TABLE IF NOT EXISTS public.mason_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    applicant_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    applicant_username TEXT,
    application_mode TEXT NOT NULL DEFAULT 'new_creator'
        CHECK (application_mode IN ('new_creator', 'claim_unlinked')),
    target_mason_id UUID REFERENCES public.masons(id) ON DELETE SET NULL,
    requested_mason_name TEXT NOT NULL,
    proof_method TEXT NOT NULL DEFAULT 'manifest_or_repo'
        CHECK (proof_method IN ('manifest_or_repo', 'creator_bio', 'sandbox_dna')),
    challenge_token TEXT NOT NULL,
    proof_url TEXT,
    portfolio_url TEXT,
    artifact_name TEXT,
    artifact_dna_hash TEXT,
    creator_summary TEXT,
    passkey_verified BOOLEAN NOT NULL DEFAULT false,
    age_covenant_attested BOOLEAN NOT NULL DEFAULT false,
    tier_policy_attested BOOLEAN NOT NULL DEFAULT false,
    proof_check_status TEXT NOT NULL DEFAULT 'unchecked'
        CHECK (proof_check_status IN ('unchecked', 'verified', 'not_found', 'unreachable', 'dna_bound')),
    proof_check_detail TEXT,
    proof_checked_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    approved_mason_id UUID REFERENCES public.masons(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT mason_applications_claim_mode_check CHECK (
        application_mode <> 'claim_unlinked' OR proof_method <> 'sandbox_dna'
    )
);

CREATE TABLE IF NOT EXISTS public.spoke_staff_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    applicant_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    applicant_username TEXT,
    target_role TEXT NOT NULL
        CHECK (target_role IN ('architect', 'oversight')),
    preferred_scopes TEXT[],
    availability TEXT NOT NULL DEFAULT 'Part-Time (5-15 hrs/wk)',
    experience_summary TEXT NOT NULL,
    portfolio_url TEXT,
    standing_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    passkey_verified BOOLEAN NOT NULL DEFAULT false,
    age_covenant_attested BOOLEAN NOT NULL DEFAULT false,
    confidentiality_attested BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    approved_scopes TEXT[],
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. ARTIFACT REGISTRY, VERSIONS & RELATIONAL MATRIX
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.mods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mason_id UUID REFERENCES public.masons(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT UNIQUE,
    description TEXT,
    status TEXT DEFAULT 'under_review',
    is_official BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    family_slug TEXT,
    category_override TEXT,
    master_author TEXT,
    image_url TEXT,
    url TEXT,
    is_nsfw BOOLEAN DEFAULT false,
    "requiredDLC" JSONB,
    latest_version TEXT,
    sub_type TEXT,
    allow_write BOOLEAN NOT NULL DEFAULT false,
    compliance_tier SMALLINT NOT NULL DEFAULT 0,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false,
    status_reason TEXT,
    compatible_versions TEXT[],
    updated_at TIMESTAMP WITH TIME ZONE,
    folder_structure JSONB DEFAULT '[]'::jsonb,
    last_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    last_updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    file_extension TEXT,
    is_paid BOOLEAN DEFAULT false,
    is_early_access BOOLEAN DEFAULT false,
    highlander_group_id UUID,
    lineage_root_pubkey TEXT,
    genesis_dna_hash TEXT,
    latest_manifest_sig_b64 TEXT,
    latest_signed_payload_sha256 TEXT
);

CREATE TABLE IF NOT EXISTS public.mod_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mod_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    version_label TEXT NOT NULL,
    game_version TEXT,
    dna_hash TEXT UNIQUE,
    download_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    is_core_file BOOLEAN DEFAULT false,
    parent_hash TEXT,
    signer_pubkey_b64 TEXT,
    manifest_sig_b64 TEXT,
    prev_signature_sha256 TEXT
);

CREATE TABLE IF NOT EXISTS public.mason_signing_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mason_id UUID NOT NULL REFERENCES public.masons(id) ON DELETE CASCADE,
    profile_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    public_key_b64 TEXT NOT NULL CHECK (char_length(public_key_b64) BETWEEN 42 AND 48),
    key_fingerprint TEXT NOT NULL CHECK (char_length(key_fingerprint) BETWEEN 16 AND 64),
    key_slot_label TEXT NOT NULL DEFAULT 'Primary Studio Rig' CHECK (char_length(key_slot_label) BETWEEN 1 AND 80),
    rotated_from_pubkey TEXT,
    rotation_cert_sig_b64 TEXT,
    fido2_attested_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMP WITH TIME ZONE,
    revocation_reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (mason_id, public_key_b64)
);

CREATE INDEX IF NOT EXISTS idx_mason_signing_keys_mason_id ON public.mason_signing_keys(mason_id);
CREATE INDEX IF NOT EXISTS idx_mason_signing_keys_profile_id ON public.mason_signing_keys(profile_id);
CREATE INDEX IF NOT EXISTS idx_mason_signing_keys_pubkey ON public.mason_signing_keys(public_key_b64);

ALTER TABLE public.mason_signing_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "spoke_mason_signing_keys_select" ON public.mason_signing_keys;
CREATE POLICY "spoke_mason_signing_keys_select" ON public.mason_signing_keys
    FOR SELECT
    TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "spoke_mason_signing_keys_insert" ON public.mason_signing_keys;
CREATE POLICY "spoke_mason_signing_keys_insert" ON public.mason_signing_keys
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND profile_id = (SELECT auth.uid())
            AND EXISTS (
                SELECT 1
                FROM public.masons m
                WHERE m.id = mason_id
                  AND m.profile_id = (SELECT auth.uid())
                  AND m.is_verified = true
            )
        )
    );

DROP POLICY IF EXISTS "spoke_mason_signing_keys_update" ON public.mason_signing_keys;
CREATE POLICY "spoke_mason_signing_keys_update" ON public.mason_signing_keys
    FOR UPDATE
    TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND profile_id = (SELECT auth.uid())
            AND EXISTS (
                SELECT 1
                FROM public.masons m
                WHERE m.id = mason_id
                  AND m.profile_id = (SELECT auth.uid())
                  AND m.is_verified = true
            )
        )
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND profile_id = (SELECT auth.uid())
            AND EXISTS (
                SELECT 1
                FROM public.masons m
                WHERE m.id = mason_id
                  AND m.profile_id = (SELECT auth.uid())
                  AND m.is_verified = true
            )
        )
    );

GRANT SELECT, INSERT, UPDATE ON public.mason_signing_keys TO anon, authenticated;
GRANT ALL ON public.mason_signing_keys TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_mod_genesis_lineage_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
    IF OLD.genesis_dna_hash IS NOT NULL AND btrim(OLD.genesis_dna_hash) <> '' THEN
        IF NEW.genesis_dna_hash IS NULL OR btrim(NEW.genesis_dna_hash) = '' THEN
            NEW.genesis_dna_hash := OLD.genesis_dna_hash;
        ELSIF btrim(NEW.genesis_dna_hash) <> btrim(OLD.genesis_dna_hash) THEN
            RAISE EXCEPTION 'Forbidden: Mod genesis_dna_hash is cryptographically immutable once sealed.';
        END IF;
    END IF;

    IF OLD.lineage_root_pubkey IS NOT NULL AND btrim(OLD.lineage_root_pubkey) <> '' THEN
        IF NEW.lineage_root_pubkey IS NULL OR btrim(NEW.lineage_root_pubkey) = '' THEN
            NEW.lineage_root_pubkey := OLD.lineage_root_pubkey;
        ELSIF btrim(NEW.lineage_root_pubkey) <> btrim(OLD.lineage_root_pubkey) THEN
            IF OLD.mason_id IS NULL OR NOT EXISTS (
                SELECT 1
                FROM public.mason_signing_keys k
                WHERE k.mason_id = OLD.mason_id
                  AND k.public_key_b64 = btrim(NEW.lineage_root_pubkey)
                  AND k.revoked_at IS NULL
            ) THEN
                RAISE EXCEPTION 'Forbidden: lineage_root_pubkey can only rotate to an active FIDO2-attested signing key owned by this Creator.';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_mod_genesis_lineage_immutability() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_mod_genesis_lineage ON public.mods;
CREATE TRIGGER trg_enforce_mod_genesis_lineage
    BEFORE UPDATE ON public.mods
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_mod_genesis_lineage_immutability();

CREATE TABLE IF NOT EXISTS public.mod_bundles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    primary_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    twin_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    UNIQUE (primary_id, twin_id)
);

CREATE TABLE IF NOT EXISTS public.mod_dependencies (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parent_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    child_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    UNIQUE (parent_id, child_id)
);

CREATE TABLE IF NOT EXISTS public.mod_relationships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    child_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    relationship_type TEXT DEFAULT 'addon',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    set_item TEXT,
    UNIQUE (parent_id, child_id)
);

CREATE TABLE IF NOT EXISTS public.version_dependencies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_hash TEXT NOT NULL,
    child_hash TEXT NOT NULL,
    is_flavor BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    UNIQUE (parent_hash, child_hash)
);

CREATE TABLE IF NOT EXISTS public.logical_conflicts (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    severity_rank INTEGER,
    resolution_note TEXT,
    mod_a_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    mod_b_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    mod_a TEXT,
    mod_b TEXT,
    status TEXT DEFAULT 'approved'
);

CREATE TABLE IF NOT EXISTS public.community_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_group_members (
    group_id UUID NOT NULL REFERENCES public.community_groups(id) ON DELETE CASCADE,
    mod_hash TEXT NOT NULL REFERENCES public.mod_versions(dna_hash) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, mod_hash)
);

CREATE TABLE IF NOT EXISTS public.flavor_groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL UNIQUE,
    slug TEXT UNIQUE,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'mods_highlander_group_id_fkey'
    ) THEN
        ALTER TABLE public.mods
            ADD CONSTRAINT mods_highlander_group_id_fkey
            FOREIGN KEY (highlander_group_id) REFERENCES public.flavor_groups(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.flavor_group_members (
    group_id UUID NOT NULL REFERENCES public.flavor_groups(id) ON DELETE CASCADE,
    mod_hash TEXT NOT NULL REFERENCES public.mod_versions(dna_hash) ON DELETE CASCADE,
    PRIMARY KEY (group_id, mod_hash)
);

-- ============================================================================
-- 5. COLLECTIONS, BLUEPRINTS & MARKETPLACE (NEXUS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.collections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    image_url TEXT,
    is_official BOOLEAN DEFAULT false,
    set_type TEXT DEFAULT 'Collection',
    status TEXT DEFAULT 'stable',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    mason_id UUID REFERENCES public.masons(id) ON DELETE SET NULL,
    url TEXT,
    compliance_tier SMALLINT DEFAULT 0,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.collection_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    set_id UUID REFERENCES public.collections(id) ON DELETE CASCADE,
    mod_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    dna_hash TEXT,
    added_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE (set_id, mod_id)
);

-- Note: `mason_id` stores either a Citizen's `profiles.id` or a Creator's `masons.id`
CREATE TABLE IF NOT EXISTS public.blueprints (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    artifacts JSONB NOT NULL DEFAULT '[]'::jsonb,
    mason_id UUID,
    compliance_tier SMALLINT NOT NULL DEFAULT 0,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false,
    is_public BOOLEAN DEFAULT true,
    is_locked BOOLEAN DEFAULT false,
    is_market_listed BOOLEAN DEFAULT false,
    game_version TEXT,
    is_paid BOOLEAN DEFAULT false,
    is_early_access BOOLEAN DEFAULT false,
    downloads INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.blueprint_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    blueprint_id BIGINT REFERENCES public.blueprints(id) ON DELETE CASCADE,
    reporter_name TEXT,
    reason TEXT,
    status TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.nexus_assets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    asset_type TEXT NOT NULL,
    name TEXT NOT NULL,
    author TEXT NOT NULL,
    description TEXT,
    json_data JSONB NOT NULL,
    downloads INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    language TEXT,
    lexicon_type TEXT,
    theme_mode TEXT,
    is_community_default BOOLEAN DEFAULT false,
    version TEXT DEFAULT '1.0.0',
    release_notes TEXT,
    is_public BOOLEAN DEFAULT true,
    compliance_tier INTEGER NOT NULL DEFAULT 0,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false,
    is_paid BOOLEAN DEFAULT false,
    is_early_access BOOLEAN DEFAULT false,
    author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.nexus_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id UUID REFERENCES public.nexus_assets(id) ON DELETE CASCADE,
    reporter_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- ============================================================================
-- 6. CREATOR COMM-LINK, SYSTEM DISPATCHES & INTERACTIVE POLLS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.mason_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mason_id UUID REFERENCES public.masons(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    image_url TEXT,
    code_snippet TEXT,
    is_pinned BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.mason_post_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID REFERENCES public.mason_posts(id) ON DELETE CASCADE,
    author_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    is_hidden BOOLEAN DEFAULT false,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    parent_comment_id UUID REFERENCES public.mason_post_comments(id) ON DELETE CASCADE,
    code_snippet TEXT
);

CREATE TABLE IF NOT EXISTS public.mason_post_likes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID REFERENCES public.mason_posts(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.mason_post_views (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID REFERENCES public.mason_posts(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.system_broadcasts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT TIMEZONE('utc'::text, NOW()),
    title TEXT NOT NULL,
    description TEXT,
    message TEXT NOT NULL,
    image_url TEXT,
    category TEXT NOT NULL DEFAULT 'Information',
    is_active BOOLEAN NOT NULL DEFAULT true,
    target_audience TEXT,
    action_required TEXT DEFAULT 'No Action Required',
    poll_data JSONB,
    code_snippet TEXT,
    is_pinned TEXT,
    has_pending_flag BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.dispatch_poll_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    broadcast_id UUID NOT NULL REFERENCES public.system_broadcasts(id) ON DELETE CASCADE,
    poll_id TEXT NOT NULL DEFAULT 'default',
    option_id TEXT NOT NULL,
    user_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE (broadcast_id, poll_id, option_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    reference_id UUID,
    title TEXT,
    message TEXT,
    is_read BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

-- ============================================================================
-- 7. SECURITY, HEURISTICS, SUPPORT & TELEMETRY
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    action TEXT NOT NULL,
    target_table TEXT NOT NULL,
    target_name TEXT,
    actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    game_name TEXT,
    changes JSONB DEFAULT NULL,
    reason TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

-- Ensure legacy Spoke deployments migrated from pre-Hub SSO point audit_logs & content FKs to public.profiles(id)
ALTER TABLE IF EXISTS public.audit_logs
    DROP CONSTRAINT IF EXISTS audit_logs_actor_id_fkey;
ALTER TABLE IF EXISTS public.audit_logs
    ADD CONSTRAINT audit_logs_actor_id_fkey
    FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE IF EXISTS public.mods
    DROP CONSTRAINT IF EXISTS mods_last_updated_by_fkey;
ALTER TABLE IF EXISTS public.mods
    ADD CONSTRAINT mods_last_updated_by_fkey
    FOREIGN KEY (last_updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.content_flags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content_type TEXT NOT NULL,
    content_id UUID NOT NULL,
    requested_tier SMALLINT,
    reporter_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT TIMEZONE('utc'::text, NOW()),
    resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    resolution_note TEXT
);

ALTER TABLE IF EXISTS public.content_flags
    ADD COLUMN IF NOT EXISTS requested_tier SMALLINT,
    ALTER COLUMN reporter_id DROP NOT NULL;

CREATE TABLE IF NOT EXISTS public.global_network_status (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    defcon_level INTEGER NOT NULL DEFAULT 5,
    message TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    status_message TEXT DEFAULT 'Network Secure. All systems nominal.',
    accepting_architect_applications BOOLEAN NOT NULL DEFAULT true,
    accepting_oversight_applications BOOLEAN NOT NULL DEFAULT false,
    baseline_game_version TEXT DEFAULT NULL,
    incoming_game_version TEXT DEFAULT NULL,
    patch_notes_url TEXT DEFAULT NULL
);

ALTER TABLE IF EXISTS public.global_network_status
    ADD COLUMN IF NOT EXISTS baseline_game_version TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS incoming_game_version TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS patch_notes_url TEXT DEFAULT NULL;

INSERT INTO public.global_network_status (id, defcon_level, status_message)
VALUES (1, 5, 'Network Secure. All systems nominal.')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.global_security (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hash TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.hardware_bans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hwid_hash TEXT NOT NULL UNIQUE,
    reason TEXT DEFAULT 'Malware / Security Violation',
    banned_by UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.heuristic_signatures (
    id TEXT PRIMARY KEY,
    signature TEXT NOT NULL,
    match_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    source TEXT NOT NULL,
    enabled BOOLEAN DEFAULT true,
    created_by TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    notes TEXT
);

CREATE TABLE IF NOT EXISTS public.malware_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    artifact_name TEXT,
    detected_hash TEXT,
    signature TEXT,
    original_hash_at_import TEXT,
    original_exists BOOLEAN,
    original_shredded BOOLEAN,
    detected_at TIMESTAMP WITH TIME ZONE,
    status TEXT DEFAULT 'pending',
    quarantined_file_shredded BOOLEAN DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.scout_suggestions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dna_hash TEXT NOT NULL,
    suggested_name TEXT,
    suggested_author TEXT,
    suggested_type TEXT,
    suggested_url TEXT,
    dedup_blind_tag TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    status TEXT DEFAULT 'pending',
    suggested_bonded_to TEXT,
    suggested_version TEXT,
    suggested_game_versions TEXT[],
    description TEXT,
    image_url TEXT,
    compliance_tier TEXT,
    suggested_sub_type TEXT
);

ALTER TABLE IF EXISTS public.scout_suggestions
    ADD COLUMN IF NOT EXISTS dedup_blind_tag TEXT;

CREATE TABLE IF NOT EXISTS public.sanctuary_support_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    category_name TEXT NOT NULL,
    category_code TEXT NOT NULL UNIQUE,
    description TEXT,
    requires_target_mod BOOLEAN DEFAULT false,
    requires_target_user BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    custom_fields JSONB DEFAULT '[]'::jsonb,
    ticket_destination TEXT DEFAULT 'general',
    escalation_path TEXT DEFAULT 'standard',
    show_description_box BOOLEAN DEFAULT true,
    show_logs_box BOOLEAN DEFAULT false,
    show_title_box BOOLEAN DEFAULT true,
    attach_blueprints BOOLEAN DEFAULT false,
    telemetry_config JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.sanctuary_telemetry_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label TEXT NOT NULL,
    type TEXT NOT NULL,
    file_pattern TEXT NOT NULL,
    search_path TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sanctuary_tickets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    specialist_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    escalated_scope TEXT DEFAULT NULL,
    ticket_type TEXT NOT NULL,
    status TEXT DEFAULT 'OPEN',
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    target_mod_id UUID,
    target_blueprint_id UUID,
    metadata JSONB DEFAULT '{}'::jsonb
);

ALTER TABLE IF EXISTS public.sanctuary_tickets
    ADD COLUMN IF NOT EXISTS specialist_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS escalated_scope TEXT DEFAULT NULL;

CREATE TABLE IF NOT EXISTS public.sanctuary_ticket_internal_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.sanctuary_tickets(id) ON DELETE CASCADE,
    author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    author_label TEXT NOT NULL,
    note_text TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 8. WORKBENCH, UNIVERSAL TAXONOMY, STAGING & PUSH OVERRIDES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.dlc_registry (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT,
    release_date DATE
);

CREATE TABLE IF NOT EXISTS public.game_versions (
    version VARCHAR PRIMARY KEY,
    release_date DATE NOT NULL DEFAULT CURRENT_DATE,
    patch_notes_url TEXT DEFAULT NULL
);

ALTER TABLE IF EXISTS public.game_versions
    ADD COLUMN IF NOT EXISTS patch_notes_url TEXT DEFAULT NULL;

CREATE TABLE IF NOT EXISTS public.taxonomy (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category TEXT NOT NULL,
    type TEXT,
    sub_type TEXT,
    style TEXT,
    taxonomy_attributes JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.homestead_lab_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    mod_id UUID REFERENCES public.mods(id) ON DELETE CASCADE,
    mod_version_id UUID REFERENCES public.mod_versions(id) ON DELETE CASCADE,
    version_id UUID REFERENCES public.mod_versions(id) ON DELETE CASCADE,
    session_id TEXT,
    signature_hash TEXT,
    exception_headline TEXT,
    occurrence_count INTEGER NOT NULL DEFAULT 1,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    repro_envelope JSONB,
    mason_resolution_note TEXT,
    fixed_in_version TEXT,
    raw_log_pruned_at TIMESTAMP WITH TIME ZONE,
    log_text TEXT,
    log_snippet TEXT,
    severity TEXT,
    tester_note TEXT,
    status TEXT DEFAULT 'pending',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.known_exception_rules (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    pattern TEXT NOT NULL,
    file_hint TEXT,
    raw_log TEXT,
    severity TEXT NOT NULL DEFAULT 'unstable',
    diagnosis TEXT NOT NULL DEFAULT '',
    resolution TEXT NOT NULL DEFAULT '',
    ignore_in_lab BOOLEAN NOT NULL DEFAULT false,
    pinned BOOLEAN NOT NULL DEFAULT false,
    pinned_order INTEGER,
    enabled BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.homestead_workbench_templates (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    template_id TEXT NOT NULL UNIQUE,
    target_file TEXT NOT NULL,
    parser_type TEXT NOT NULL,
    mod_author TEXT,
    template_author TEXT,
    template_version TEXT DEFAULT '1.0.0',
    schema_version TEXT DEFAULT '2',
    supported_mod_versions JSONB DEFAULT '[]'::jsonb,
    write_scope TEXT DEFAULT 'active_mod_folder',
    categories JSONB DEFAULT '[]'::jsonb,
    settings JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tracked_template_files (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    file_name TEXT NOT NULL UNIQUE,
    added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE TABLE IF NOT EXISTS public.sanctuary_lexicons (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    badge TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    lexicon_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sanctuary_schemas (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version INTEGER DEFAULT 1,
    schema_data JSONB NOT NULL,
    schema_slot TEXT NOT NULL DEFAULT 'draft',
    test_min_role TEXT NOT NULL DEFAULT 'architect',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT sanctuary_schemas_slot_check CHECK (schema_slot IN ('live', 'test', 'draft')),
    CONSTRAINT sanctuary_schemas_test_min_role_check CHECK (test_min_role IN ('citizen', 'mason', 'architect', 'oversight', 'wayfinder'))
);

CREATE TABLE IF NOT EXISTS public.sanctuary_themes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version INTEGER DEFAULT 1,
    theme_data JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.citizen_staging_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_token TEXT NOT NULL,
    payload_type TEXT NOT NULL DEFAULT 'mod_queue',
    encrypted_payload TEXT NOT NULL,
    iv TEXT NOT NULL,
    salt TEXT NOT NULL,
    item_count INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE DEFAULT (NOW() + INTERVAL '24 hours')
);

CREATE TABLE IF NOT EXISTS public.pwa_push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_id UUID,
    user_hash TEXT,
    handshake_token TEXT,
    staging_token TEXT,
    companion_token TEXT,
    device_label TEXT,
    subscribed_spokes TEXT[] DEFAULT ARRAY['global']::TEXT[],
    prefs JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Standalone-Compatible Directives & Custom Email Dispatch Tables
CREATE TABLE IF NOT EXISTS public.system_directives (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    summary TEXT,
    category TEXT NOT NULL,
    file_path TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    structured_payload JSONB DEFAULT '{}'::jsonb,
    version TEXT DEFAULT 'v0.6.0-Dev.13',
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_by TEXT DEFAULT 'Keepers Core',
    published_content TEXT,
    published_title TEXT,
    published_summary TEXT,
    published_at TIMESTAMP WITH TIME ZONE
);

CREATE TABLE IF NOT EXISTS public.keeper_email_dispatches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID REFERENCES public.sanctuary_tickets(id) ON DELETE SET NULL,
    sender_user_id UUID,
    from_name TEXT NOT NULL DEFAULT 'Sanctuary OS Support',
    from_email TEXT NOT NULL DEFAULT 'support@sanctuaryos.gg',
    reply_to TEXT,
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    body_text TEXT NOT NULL,
    body_html TEXT,
    provider TEXT NOT NULL DEFAULT 'RESEND',
    provider_message_id TEXT,
    status TEXT NOT NULL DEFAULT 'SENT',
    error_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 8B. IDEMPOTENT COLUMN UPGRADES FOR EXISTING SPOKE & STANDALONE DATABASES
-- ============================================================================
ALTER TABLE IF EXISTS public.mods ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.collections ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.blueprints ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.nexus_assets ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.mason_posts ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.mason_post_comments ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.system_broadcasts ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS public.notifications ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE IF EXISTS public.sanctuary_tickets ADD COLUMN IF NOT EXISTS target_mod_id UUID;
ALTER TABLE IF EXISTS public.sanctuary_tickets ADD COLUMN IF NOT EXISTS target_blueprint_id UUID;

CREATE INDEX IF NOT EXISTS idx_keeper_email_dispatches_ticket_id ON public.keeper_email_dispatches(ticket_id);
CREATE INDEX IF NOT EXISTS idx_keeper_email_dispatches_created_at ON public.keeper_email_dispatches(created_at DESC);

-- ============================================================================
-- 9. INDEXES (FULL FK COVERAGE, ZERO DUPLICATE UNIQUE INDEXES)
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_table_created ON public.audit_logs(target_table, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON public.audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spoke_audit_logs_actor_id ON public.audit_logs(actor_id);

CREATE INDEX IF NOT EXISTS idx_spoke_masons_profile_id ON public.masons(profile_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_followers_mason_id ON public.mason_followers(mason_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mason_applications_one_pending_per_profile ON public.mason_applications(applicant_profile_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_mason_applications_applicant_profile ON public.mason_applications(applicant_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mason_applications_status_created ON public.mason_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mason_applications_target_mason ON public.mason_applications(target_mason_id);
CREATE INDEX IF NOT EXISTS idx_mason_applications_reviewed_by ON public.mason_applications(reviewed_by);
CREATE INDEX IF NOT EXISTS idx_mason_applications_approved_mason ON public.mason_applications(approved_mason_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_spoke_staff_apps_one_pending_per_role ON public.spoke_staff_applications(applicant_profile_id, target_role) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_spoke_staff_apps_applicant ON public.spoke_staff_applications(applicant_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spoke_staff_apps_role_status ON public.spoke_staff_applications(target_role, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spoke_staff_apps_reviewed_by ON public.spoke_staff_applications(reviewed_by);

CREATE INDEX IF NOT EXISTS idx_mods_mason_id ON public.mods(mason_id);
CREATE INDEX IF NOT EXISTS idx_mods_status ON public.mods(status);
CREATE INDEX IF NOT EXISTS idx_mods_compliance_tier ON public.mods(compliance_tier);
CREATE INDEX IF NOT EXISTS idx_spoke_mods_last_updated_by ON public.mods(last_updated_by);
CREATE INDEX IF NOT EXISTS idx_mods_highlander_group_id ON public.mods(highlander_group_id);

CREATE INDEX IF NOT EXISTS idx_spoke_mod_versions_mod_id ON public.mod_versions(mod_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mod_bundles_twin_id ON public.mod_bundles(twin_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mod_dependencies_child_id ON public.mod_dependencies(child_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mod_relationships_child_id ON public.mod_relationships(child_id);
CREATE INDEX IF NOT EXISTS idx_spoke_version_dependencies_child_hash ON public.version_dependencies(child_hash);

CREATE INDEX IF NOT EXISTS idx_spoke_logical_conflicts_mod_a_id ON public.logical_conflicts(mod_a_id);
CREATE INDEX IF NOT EXISTS idx_spoke_logical_conflicts_mod_b_id ON public.logical_conflicts(mod_b_id);
CREATE INDEX IF NOT EXISTS idx_spoke_community_group_members_mod_hash ON public.community_group_members(mod_hash);
CREATE INDEX IF NOT EXISTS idx_spoke_flavor_group_members_mod_hash ON public.flavor_group_members(mod_hash);

CREATE INDEX IF NOT EXISTS idx_spoke_collections_mason_id ON public.collections(mason_id);
CREATE INDEX IF NOT EXISTS idx_spoke_collection_members_mod_id ON public.collection_members(mod_id);

CREATE INDEX IF NOT EXISTS idx_spoke_blueprints_mason_id ON public.blueprints(mason_id);
CREATE INDEX IF NOT EXISTS idx_spoke_blueprint_reports_blueprint_id ON public.blueprint_reports(blueprint_id);
CREATE INDEX IF NOT EXISTS idx_spoke_blueprint_reports_reporter_id ON public.blueprint_reports(reporter_id);

CREATE INDEX IF NOT EXISTS idx_spoke_nexus_assets_author_id ON public.nexus_assets(author_id);
CREATE INDEX IF NOT EXISTS idx_spoke_nexus_reports_asset_id ON public.nexus_reports(asset_id);
CREATE INDEX IF NOT EXISTS idx_spoke_nexus_reports_reporter_id ON public.nexus_reports(reporter_id);

CREATE INDEX IF NOT EXISTS idx_mason_posts_created_at ON public.mason_posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_posts_mason_id ON public.mason_posts(mason_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_post_comments_post_id ON public.mason_post_comments(post_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_post_comments_author_id ON public.mason_post_comments(author_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_post_comments_parent_id ON public.mason_post_comments(parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_post_likes_user_id ON public.mason_post_likes(user_id);
CREATE INDEX IF NOT EXISTS idx_spoke_mason_post_views_user_id ON public.mason_post_views(user_id);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_spoke_notifications_actor_id ON public.notifications(actor_id);

CREATE INDEX IF NOT EXISTS idx_spoke_content_flags_reporter_id ON public.content_flags(reporter_id);
CREATE INDEX IF NOT EXISTS idx_spoke_content_flags_resolved_by ON public.content_flags(resolved_by);

CREATE INDEX IF NOT EXISTS idx_scout_suggestions_dna_hash ON public.scout_suggestions(dna_hash);
CREATE INDEX IF NOT EXISTS idx_scout_suggestions_status ON public.scout_suggestions(status);
DROP INDEX IF EXISTS public.idx_spoke_scout_suggestions_submitter_id;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scout_suggestions_hash_blind_dedup
    ON public.scout_suggestions(dna_hash, dedup_blind_tag)
    WHERE dedup_blind_tag IS NOT NULL AND status = 'pending';

CREATE INDEX IF NOT EXISTS idx_spoke_sanctuary_tickets_author_id ON public.sanctuary_tickets(author_id);
CREATE INDEX IF NOT EXISTS idx_spoke_sanctuary_tickets_assigned_to ON public.sanctuary_tickets(assigned_to);
CREATE INDEX IF NOT EXISTS idx_sanctuary_tickets_specialist_ids ON public.sanctuary_tickets USING GIN (specialist_ids);
CREATE INDEX IF NOT EXISTS idx_spoke_ticket_internal_notes_ticket ON public.sanctuary_ticket_internal_notes(ticket_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON public.sanctuary_tickets(status);

CREATE INDEX IF NOT EXISTS idx_spoke_homestead_lab_logs_mod_id ON public.homestead_lab_logs(mod_id);
CREATE INDEX IF NOT EXISTS idx_spoke_homestead_lab_logs_mod_version_id ON public.homestead_lab_logs(mod_version_id);
CREATE INDEX IF NOT EXISTS idx_spoke_homestead_lab_logs_version_id ON public.homestead_lab_logs(version_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_homestead_lab_logs_mod_signature_dedup
    ON public.homestead_lab_logs(mod_id, signature_hash)
    WHERE signature_hash IS NOT NULL AND mod_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_homestead_lab_logs_status_last_seen
    ON public.homestead_lab_logs(mod_id, status, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_spoke_tracked_template_files_added_by ON public.tracked_template_files(added_by);

CREATE INDEX IF NOT EXISTS idx_citizen_staging_queue_user_token ON public.citizen_staging_queue(user_token);
CREATE INDEX IF NOT EXISTS idx_citizen_staging_queue_expires_at ON public.citizen_staging_queue(expires_at);

CREATE INDEX IF NOT EXISTS idx_pwa_push_subs_user_id ON public.pwa_push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_pwa_push_subs_companion_token ON public.pwa_push_subscriptions(companion_token);
CREATE INDEX IF NOT EXISTS idx_pwa_push_subs_handshake_token ON public.pwa_push_subscriptions(handshake_token);
CREATE INDEX IF NOT EXISTS idx_pwa_push_subs_staging_token ON public.pwa_push_subscriptions(staging_token);

-- ============================================================================
-- 10. INTERNAL SPOKE ROLE HELPERS & TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION sanctuary_internal.active_spoke_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(
        (
            SELECT lower(btrim(id))
            FROM public.sanctuary_schemas
            WHERE btrim(COALESCE(id, '')) <> ''
            ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
            LIMIT 1
        ),
        'spoke'
    );
$$;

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

CREATE OR REPLACE FUNCTION sanctuary_internal.is_spoke_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
    SELECT sanctuary_internal.spoke_user_role() IN ('wayfinder', 'oversight', 'architect', 'senior_architect', 'admin');
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.is_spoke_oversight_or_wayfinder()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
    SELECT sanctuary_internal.spoke_user_role() IN ('wayfinder', 'oversight', 'admin');
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.is_mod_publicly_syncable(p_mod_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.mods m
        WHERE m.id = p_mod_id
          AND COALESCE(m.compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
    );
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

CREATE OR REPLACE FUNCTION sanctuary_internal.owns_mason(p_mason_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT p_mason_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.masons m
        WHERE m.id = p_mason_id
          AND m.profile_id = (SELECT auth.uid())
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

REVOKE ALL ON FUNCTION sanctuary_internal.active_spoke_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION sanctuary_internal.spoke_user_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.is_spoke_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.is_spoke_oversight_or_wayfinder() FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.is_mod_publicly_syncable(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.is_spoke_creator_or_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.owns_mason(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.owns_verified_mason(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.owns_creator_mod(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION sanctuary_internal.is_verified_mason_or_staff() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION sanctuary_internal.active_spoke_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.spoke_user_role() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.is_spoke_staff() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.is_spoke_oversight_or_wayfinder() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.is_mod_publicly_syncable(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.is_spoke_creator_or_staff() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.owns_mason(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.owns_verified_mason(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.owns_creator_mod(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sanctuary_internal.is_verified_mason_or_staff() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION sanctuary_internal.is_verified_hub_gateway()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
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

CREATE OR REPLACE FUNCTION sanctuary_internal.current_staging_owner_tag()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_key TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;
    v_key := COALESCE(
        NULLIF(sanctuary_internal.read_runtime_secret('staging_owner_hmac_key'), ''),
        'sanctuary_staging_owner_v1'
    );
    RETURN encode(
        extensions.hmac(convert_to(v_uid::text, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256'),
        'hex'
    );
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.current_staging_owner_tag() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sanctuary_internal.current_staging_owner_tag() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION sanctuary_internal.stamp_staging_owner_tag()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway() AND (SELECT auth.uid()) IS NOT NULL THEN
        NEW.owner_tag := sanctuary_internal.current_staging_owner_tag();
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.stamp_staging_owner_tag() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.compute_spoke_staging_owner_tag(p_user_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_key TEXT;
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway()
       AND COALESCE((SELECT auth.jwt() ->> 'role'), '') IS DISTINCT FROM 'service_role'
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') IS DISTINCT FROM 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    IF p_user_id IS NULL THEN
        RETURN NULL;
    END IF;

    v_key := COALESCE(
        NULLIF(sanctuary_internal.read_runtime_secret('staging_owner_hmac_key'), ''),
        'sanctuary_staging_owner_v1'
    );
    RETURN encode(
        extensions.hmac(convert_to(p_user_id::text, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256'),
        'hex'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.compute_spoke_staging_owner_tag(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.compute_spoke_staging_owner_tag(UUID) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION sanctuary_internal.guard_mason_privileged_columns()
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

    IF TG_OP = 'INSERT' THEN
        IF COALESCE(NEW.is_verified, false) = true THEN
            RAISE EXCEPTION 'Forbidden: Only Spoke Staff can grant Verified Creator status';
        END IF;
        NEW.is_verified := false;
        NEW.followers_count := 0;
        IF NEW.profile_id IS NOT NULL AND NEW.profile_id IS DISTINCT FROM (SELECT auth.uid()) THEN
            RAISE EXCEPTION 'Forbidden: Creator profile_id must match authenticated caller';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF COALESCE(NEW.is_verified, false) = true AND COALESCE(OLD.is_verified, false) = false THEN
            RAISE EXCEPTION 'Forbidden: Only Spoke Staff can grant Verified Creator status';
        END IF;
        NEW.is_verified := COALESCE(OLD.is_verified, false);
        NEW.followers_count := COALESCE(OLD.followers_count, 0);
        IF OLD.profile_id IS NOT NULL AND NEW.profile_id IS DISTINCT FROM OLD.profile_id THEN
            RAISE EXCEPTION 'Forbidden: Only Spoke Staff can reassign Creator profile_id';
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.guard_mason_privileged_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_mason_privileged_columns ON public.masons;
CREATE TRIGGER trg_guard_mason_privileged_columns
    BEFORE INSERT OR UPDATE ON public.masons
    FOR EACH ROW
    EXECUTE FUNCTION sanctuary_internal.guard_mason_privileged_columns();

CREATE OR REPLACE FUNCTION sanctuary_internal.cleanup_expired_staging_queue()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF pg_try_advisory_xact_lock(hashtext('sanctuary_staging_queue_gc')) THEN
        DELETE FROM public.citizen_staging_queue
        WHERE id IN (
            SELECT id
            FROM public.citizen_staging_queue
            WHERE expires_at < NOW()
            ORDER BY expires_at ASC
            LIMIT 250
            FOR UPDATE SKIP LOCKED
        );
    END IF;
    RETURN NEW;
END;
$$;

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

    IF to_regclass('public.mason_signing_keys') IS NOT NULL THEN
        UPDATE public.mason_signing_keys SET profile_id = p_blinded_uuid WHERE profile_id = p_legacy_uuid;
    END IF;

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

    IF to_regclass('sanctuary_internal.spoke_relink_commitments') IS NOT NULL THEN
        INSERT INTO sanctuary_internal.spoke_relink_commitments (profile_id, commitment_hash, updated_at)
        SELECT p_blinded_uuid, commitment_hash, updated_at
        FROM sanctuary_internal.spoke_relink_commitments
        WHERE profile_id = p_legacy_uuid
        ON CONFLICT (profile_id) DO NOTHING;
        DELETE FROM sanctuary_internal.spoke_relink_commitments WHERE profile_id = p_legacy_uuid;
    END IF;

    UPDATE public.masons SET profile_id = p_blinded_uuid WHERE profile_id = p_legacy_uuid;

    INSERT INTO public.mason_followers (user_id, mason_id, created_at)
    SELECT p_blinded_uuid, mason_id, created_at
    FROM public.mason_followers
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (user_id, mason_id) DO NOTHING;
    DELETE FROM public.mason_followers WHERE user_id = p_legacy_uuid;

    UPDATE public.mods SET last_updated_by = p_blinded_uuid WHERE last_updated_by = p_legacy_uuid;
    UPDATE public.blueprints SET mason_id = p_blinded_uuid WHERE mason_id::text = p_legacy_uuid::text;
    UPDATE public.blueprint_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_assets SET author_id = p_blinded_uuid WHERE author_id = p_legacy_uuid;
    UPDATE public.mason_post_comments SET author_id = p_blinded_uuid WHERE author_id = p_legacy_uuid;

    INSERT INTO public.mason_post_likes (post_id, user_id, created_at)
    SELECT post_id, p_blinded_uuid, created_at
    FROM public.mason_post_likes
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_likes WHERE user_id = p_legacy_uuid;

    UPDATE public.mason_post_views SET user_id = NULL WHERE user_id = p_legacy_uuid;

    INSERT INTO public.dispatch_poll_votes (broadcast_id, poll_id, option_id, user_id, created_at)
    SELECT broadcast_id, poll_id, option_id, p_blinded_uuid, created_at
    FROM public.dispatch_poll_votes
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (broadcast_id, poll_id, option_id, user_id) DO NOTHING;
    DELETE FROM public.dispatch_poll_votes WHERE user_id = p_legacy_uuid;

    UPDATE public.notifications SET user_id = p_blinded_uuid WHERE user_id = p_legacy_uuid;
    UPDATE public.notifications SET actor_id = p_blinded_uuid WHERE actor_id = p_legacy_uuid;
    UPDATE public.audit_logs SET actor_id = p_blinded_uuid WHERE actor_id = p_legacy_uuid;
    UPDATE public.content_flags SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.content_flags SET resolved_by = p_blinded_uuid WHERE resolved_by = p_legacy_uuid;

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
    SELECT p_new_uid, mason_id, created_at
    FROM public.mason_followers
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (user_id, mason_id) DO NOTHING;
    DELETE FROM public.mason_followers WHERE user_id = p_legacy_uuid;

    UPDATE public.mods SET last_updated_by = p_new_uid WHERE last_updated_by = p_legacy_uuid;
    UPDATE public.blueprints SET mason_id = p_new_uid WHERE mason_id::text = p_legacy_uuid::text;
    UPDATE public.blueprint_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.nexus_assets SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;
    UPDATE public.nexus_reports SET reporter_id = NULL WHERE reporter_id = p_legacy_uuid;
    UPDATE public.mason_post_comments SET author_id = p_new_uid WHERE author_id = p_legacy_uuid;

    INSERT INTO public.mason_post_likes (post_id, user_id, created_at)
    SELECT post_id, p_new_uid, created_at
    FROM public.mason_post_likes
    WHERE user_id = p_legacy_uuid
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.mason_post_likes WHERE user_id = p_legacy_uuid;

    UPDATE public.mason_post_views SET user_id = NULL WHERE user_id = p_legacy_uuid;

    INSERT INTO public.dispatch_poll_votes (broadcast_id, poll_id, option_id, user_id, created_at)
    SELECT broadcast_id, poll_id, option_id, p_new_uid, created_at
    FROM public.dispatch_poll_votes
    WHERE user_id = p_legacy_uuid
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
        comm_blacklist_reason = COALESCE(v_new_profile.comm_blacklist_reason, v_legacy_profile.comm_blacklist_reason),
        dmca_strike_count = GREATEST(COALESCE(v_new_profile.dmca_strike_count, 0), COALESCE(v_legacy_profile.dmca_strike_count, 0)),
        cloud_publishing_revoked = COALESCE(v_new_profile.cloud_publishing_revoked, false) OR COALESCE(v_legacy_profile.cloud_publishing_revoked, false)
    WHERE id = p_new_uid;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Cryptographic Spoke Profile Relink',
        'profiles',
        v_final_username,
        NULL,
        'Verified SHA-256 relink commitment (legacy identity de-linked)'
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

-- Standalone Fork Auth Trigger:
-- Promotes the very first local `auth.users` registrant to Founding `wayfinder` ONLY when
-- zero Wayfinder/Admin profiles, zero Gateway tokens, and zero relink commitments exist;
-- subsequent registrants receive `citizen` unless they supply a valid cryptographic `relink_token`
-- (`SRK1.<legacy_uuid>.<claim_secret>`), never trusting bare usernames.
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

CREATE OR REPLACE FUNCTION sanctuary_internal.trigger_pwa_web_push_on_staging()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_endpoint TEXT;
    v_secret TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net') THEN
        RETURN NEW;
    END IF;

    v_endpoint := sanctuary_internal.read_runtime_secret('pwa_push_endpoint');
    v_secret := sanctuary_internal.read_runtime_secret('pwa_push_secret');
    IF COALESCE(v_endpoint, '') = '' THEN
        RETURN NEW;
    END IF;

    IF NEW.payload_type = 'passkey_handshake' THEN
        EXECUTE 'SELECT net.http_post(url := $1, headers := $2, body := $3)'
        USING
            v_endpoint,
            jsonb_build_object('Content-Type', 'application/json', 'x-internal-push-secret', COALESCE(v_secret, '')),
            jsonb_build_object('type', 'passkey_handshake', 'handshake_token', NEW.user_token, 'row_id', NEW.id);
    ELSIF NEW.payload_type = 'blueprint_staging' THEN
        EXECUTE 'SELECT net.http_post(url := $1, headers := $2, body := $3)'
        USING
            v_endpoint,
            jsonb_build_object('Content-Type', 'application/json', 'x-internal-push-secret', COALESCE(v_secret, '')),
            jsonb_build_object('type', 'blueprint_staging', 'staging_token', NEW.user_token, 'item_count', NEW.item_count, 'row_id', NEW.id);
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.trigger_pwa_web_push_on_notifications_batch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_endpoint TEXT;
    v_secret TEXT;
    v_spoke_id TEXT;
    v_chunk RECORD;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net') THEN
        RETURN NULL;
    END IF;

    v_endpoint := sanctuary_internal.read_runtime_secret('pwa_push_endpoint');
    v_secret := sanctuary_internal.read_runtime_secret('pwa_push_secret');
    IF COALESCE(v_endpoint, '') = '' THEN
        RETURN NULL;
    END IF;

    v_spoke_id := sanctuary_internal.active_spoke_id();

    FOR v_chunk IN
        WITH numbered AS (
            SELECT
                user_id,
                COALESCE(type, 'system_dispatch') AS notif_type,
                COALESCE(message, '') AS body,
                'notif_' || id::text AS unique_id,
                ((ROW_NUMBER() OVER (ORDER BY id) - 1) / 500)::INTEGER AS batch_no
            FROM inserted_notifications
            WHERE user_id IS NOT NULL
        )
        SELECT
            batch_no,
            jsonb_agg(
                jsonb_build_object(
                    'user_id', user_id,
                    'notif_type', notif_type,
                    'title', 'Sanctuary OS',
                    'body', body,
                    'unique_id', unique_id
                )
            ) AS items
        FROM numbered
        GROUP BY batch_no
        ORDER BY batch_no
    LOOP
        EXECUTE 'SELECT net.http_post(url := $1, headers := $2, body := $3)'
        USING
            v_endpoint,
            jsonb_build_object('Content-Type', 'application/json', 'x-internal-push-secret', COALESCE(v_secret, '')),
            jsonb_build_object(
                'type', 'user_notification_batch',
                'spoke_id', v_spoke_id,
                'items', v_chunk.items
            );
    END LOOP;

    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION sanctuary_internal.trigger_pwa_web_push_on_spoke_broadcast()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_endpoint TEXT;
    v_secret TEXT;
    v_spoke_id TEXT;
BEGIN
    IF NEW.is_active IS DISTINCT FROM false
       AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net') THEN
        v_endpoint := sanctuary_internal.read_runtime_secret('pwa_push_endpoint');
        v_secret := sanctuary_internal.read_runtime_secret('pwa_push_secret');
        IF COALESCE(v_endpoint, '') <> '' THEN
            v_spoke_id := sanctuary_internal.active_spoke_id();
            EXECUTE 'SELECT net.http_post(url := $1, headers := $2, body := $3)'
            USING
                v_endpoint,
                jsonb_build_object('Content-Type', 'application/json', 'x-internal-push-secret', COALESCE(v_secret, '')),
                jsonb_build_object(
                    'type', 'broadcast',
                    'spoke_id', v_spoke_id,
                    'broadcast_type', COALESCE(NEW.category, 'system_dispatch'),
                    'title', COALESCE(NEW.title, 'Sanctuary OS Dispatch'),
                    'body', COALESCE(NEW.message, ''),
                    'unique_id', 'spoke_bc_' || NEW.id::text
                );
        END IF;
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION sanctuary_internal.cleanup_expired_staging_queue() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.handle_new_spoke_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.protect_spoke_profile_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.trigger_pwa_web_push_on_staging() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.trigger_pwa_web_push_on_notifications_batch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sanctuary_internal.trigger_pwa_web_push_on_spoke_broadcast() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_spoke ON auth.users;
CREATE TRIGGER on_auth_user_created_spoke
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.handle_new_spoke_user();

DROP TRIGGER IF EXISTS ensure_spoke_profile_integrity ON public.profiles;
CREATE TRIGGER ensure_spoke_profile_integrity
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.protect_spoke_profile_fields();

DROP TRIGGER IF EXISTS trg_cleanup_expired_staging_queue ON public.citizen_staging_queue;
CREATE TRIGGER trg_cleanup_expired_staging_queue
    AFTER INSERT ON public.citizen_staging_queue
    FOR EACH STATEMENT EXECUTE FUNCTION sanctuary_internal.cleanup_expired_staging_queue();

DROP TRIGGER IF EXISTS trg_pwa_web_push_staging ON public.citizen_staging_queue;
CREATE TRIGGER trg_pwa_web_push_staging
    AFTER INSERT ON public.citizen_staging_queue
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.trigger_pwa_web_push_on_staging();

DROP TRIGGER IF EXISTS trg_pwa_web_push_notification ON public.notifications;
DROP FUNCTION IF EXISTS sanctuary_internal.trigger_pwa_web_push_on_notification();
CREATE TRIGGER trg_pwa_web_push_notification
    AFTER INSERT ON public.notifications
    REFERENCING NEW TABLE AS inserted_notifications
    FOR EACH STATEMENT EXECUTE FUNCTION sanctuary_internal.trigger_pwa_web_push_on_notifications_batch();

DROP TRIGGER IF EXISTS trg_pwa_web_push_spoke_broadcast ON public.system_broadcasts;
CREATE TRIGGER trg_pwa_web_push_spoke_broadcast
    AFTER INSERT ON public.system_broadcasts
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.trigger_pwa_web_push_on_spoke_broadcast();

-- ============================================================================
-- 11. OPERATIONAL TRIGGERS & PUBLIC RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_modified_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.last_updated_at = NOW();
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.update_modified_column() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS update_mods_modtime ON public.mods;
CREATE TRIGGER update_mods_modtime
    BEFORE UPDATE ON public.mods
    FOR EACH ROW EXECUTE FUNCTION public.update_modified_column();

CREATE OR REPLACE FUNCTION public.sync_homestead_lab_logs_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.version_id IS NULL AND NEW.mod_version_id IS NOT NULL THEN
        NEW.version_id := NEW.mod_version_id;
    ELSIF NEW.mod_version_id IS NULL AND NEW.version_id IS NOT NULL THEN
        NEW.mod_version_id := NEW.version_id;
    END IF;
    IF NEW.log_snippet IS NULL AND NEW.log_text IS NOT NULL THEN
        NEW.log_snippet := NEW.log_text;
    ELSIF NEW.log_text IS NULL AND NEW.log_snippet IS NOT NULL THEN
        NEW.log_text := NEW.log_snippet;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_homestead_lab_logs_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_homestead_lab_logs_columns ON public.homestead_lab_logs;
CREATE TRIGGER trg_sync_homestead_lab_logs_columns
    BEFORE INSERT OR UPDATE ON public.homestead_lab_logs
    FOR EACH ROW EXECUTE FUNCTION public.sync_homestead_lab_logs_columns();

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

DROP TRIGGER IF EXISTS ensure_audit_log_immutability ON public.audit_logs;
CREATE TRIGGER ensure_audit_log_immutability
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_modifications();

CREATE OR REPLACE FUNCTION public.prune_old_audit_logs(p_retention_days INTEGER DEFAULT 90)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal, pg_temp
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
       AND sanctuary_internal.spoke_user_role() NOT IN ('wayfinder', 'admin')
    THEN
        RAISE EXCEPTION 'Unauthorized: Only Wayfinders may prune archived Spoke audit logs.';
    END IF;

    PERFORM set_config('sanctuary.allow_audit_prune', 'true', true);

    DELETE FROM public.audit_logs
    WHERE created_at < (NOW() - make_interval(days => p_retention_days));

    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Pruned Archived Audit Logs',
        'audit_logs',
        p_retention_days || 'd Retention Policy',
        v_uid,
        'Executed rolling retention prune (' || v_deleted || ' entries older than ' || p_retention_days || ' days removed)'
    );

    RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_old_audit_logs(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prune_old_audit_logs(INTEGER) TO authenticated, service_role;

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

DROP TRIGGER IF EXISTS trg_purge_flagged_hash_from_blueprints ON public.mods;
CREATE TRIGGER trg_purge_flagged_hash_from_blueprints
    AFTER INSERT OR UPDATE OF compliance_tier, status ON public.mods
    FOR EACH ROW EXECUTE FUNCTION public.purge_flagged_hash_from_blueprints();

-- Recompute has_pending_flag immediately when community reports or flags change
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

DROP TRIGGER IF EXISTS trg_sync_nexus_asset_pending_flag ON public.nexus_reports;
CREATE TRIGGER trg_sync_nexus_asset_pending_flag
    AFTER INSERT OR UPDATE OR DELETE ON public.nexus_reports
    FOR EACH ROW EXECUTE FUNCTION public.sync_nexus_asset_pending_flag();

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

DROP TRIGGER IF EXISTS trg_sync_blueprint_pending_flag ON public.blueprint_reports;
CREATE TRIGGER trg_sync_blueprint_pending_flag
    AFTER INSERT OR UPDATE OR DELETE ON public.blueprint_reports
    FOR EACH ROW EXECUTE FUNCTION public.sync_blueprint_pending_flag();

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

DROP TRIGGER IF EXISTS trg_sync_content_flag_pending_flag ON public.content_flags;
CREATE TRIGGER trg_sync_content_flag_pending_flag
    AFTER INSERT OR UPDATE OR DELETE ON public.content_flags
    FOR EACH ROW EXECUTE FUNCTION public.sync_content_flag_pending_flag();
REVOKE ALL ON FUNCTION public.sync_content_flag_pending_flag() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_blueprints_premium_status(b_ids BIGINT[])
RETURNS TABLE(id BIGINT, is_paid BOOLEAN, is_early_access BOOLEAN)
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT b.id,
           COALESCE(bool_or(m.is_paid), false) AS is_paid,
           COALESCE(bool_or(m.is_early_access), false) AS is_early_access
    FROM public.blueprints b
    CROSS JOIN LATERAL jsonb_array_elements(b.artifacts) AS arr(elem)
    LEFT JOIN public.mod_versions mv ON mv.dna_hash = (elem->>'hash')
    LEFT JOIN public.mods m ON m.id = mv.mod_id
    WHERE b.id = ANY(b_ids)
    GROUP BY b.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_flavor_group_members_by_hashes(p_hashes TEXT[])
RETURNS SETOF public.flavor_group_members
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT * FROM public.flavor_group_members WHERE mod_hash = ANY(p_hashes);
$$;

CREATE OR REPLACE FUNCTION public.get_flavor_groups_by_ids(p_ids UUID[])
RETURNS SETOF public.flavor_groups
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT * FROM public.flavor_groups WHERE id = ANY(p_ids);
$$;

CREATE OR REPLACE FUNCTION public.get_mod_dependencies_by_ids(p_ids UUID[])
RETURNS SETOF public.mod_dependencies
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT * FROM public.mod_dependencies WHERE child_id = ANY(p_ids) OR parent_id = ANY(p_ids);
$$;

CREATE OR REPLACE FUNCTION public.get_mod_relationships_by_ids(p_ids UUID[])
RETURNS SETOF public.mod_relationships
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT * FROM public.mod_relationships WHERE child_id = ANY(p_ids) OR parent_id = ANY(p_ids);
$$;

CREATE OR REPLACE FUNCTION public.get_mod_versions_by_hashes(p_hashes TEXT[])
RETURNS SETOF public.mod_versions
LANGUAGE sql
STABLE
SET search_path = public, sanctuary_internal
AS $$
    SELECT mv.*
    FROM public.mod_versions mv
    WHERE mv.dna_hash = ANY(p_hashes)
      AND (
          sanctuary_internal.is_mod_publicly_syncable(mv.mod_id)
          OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
      );
$$;

CREATE OR REPLACE FUNCTION public.get_mods_by_ids(p_ids UUID[])
RETURNS SETOF public.mods
LANGUAGE sql
STABLE
SET search_path = public, sanctuary_internal
AS $$
    SELECT m.*
    FROM public.mods m
    WHERE m.id = ANY(p_ids)
      AND (
          COALESCE(m.compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
          OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
      );
$$;

REVOKE ALL ON FUNCTION public.get_blueprints_premium_status(BIGINT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_flavor_group_members_by_hashes(TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_flavor_groups_by_ids(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_mod_dependencies_by_ids(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_mod_relationships_by_ids(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_mod_versions_by_hashes(TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_mods_by_ids(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_blueprints_premium_status(BIGINT[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_flavor_group_members_by_hashes(TEXT[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_flavor_groups_by_ids(UUID[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_mod_dependencies_by_ids(UUID[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_mod_relationships_by_ids(UUID[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_mod_versions_by_hashes(TEXT[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_mods_by_ids(UUID[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_compliance_restricted_hashes(p_hashes TEXT[])
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(array_agg(DISTINCT mv.dna_hash), ARRAY[]::TEXT[])
    FROM public.mod_versions mv
    INNER JOIN public.mods m ON m.id = mv.mod_id
    WHERE mv.dna_hash = ANY(p_hashes)
      AND COALESCE(m.compliance_tier, 0) IN (1, 2, 3, 4, 5, 6, 7);
$$;

REVOKE ALL ON FUNCTION public.get_compliance_restricted_hashes(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_compliance_restricted_hashes(TEXT[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_compliance_hash_tiers(p_hashes TEXT[])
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
    WHERE LOWER(mv.dna_hash) = ANY(SELECT LOWER(unnest(COALESCE(p_hashes, ARRAY[]::TEXT[]))))
      AND COALESCE(m.compliance_tier, 0) BETWEEN 1 AND 8
      AND LOWER(COALESCE(m.status, '')) NOT IN ('rejected', 'pending', 'under_review', 'unverified')
    GROUP BY LOWER(mv.dna_hash);
$$;

REVOKE ALL ON FUNCTION public.get_compliance_hash_tiers(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_compliance_hash_tiers(TEXT[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_quarantine_lockdown_hashes()
RETURNS TABLE(dna_hash TEXT, compliance_tier SMALLINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    -- STRICT LOCAL FILE SOVEREIGNTY: Only Tier 8 (Malware) is returned for local desktop quarantine/shred.
    -- Tier 7 (REPORT Act) is strictly a cloud-index restriction and NEVER touches or triggers local files.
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

CREATE TABLE IF NOT EXISTS public.counter_shards (
    entity_kind TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    shard SMALLINT NOT NULL CHECK (shard BETWEEN 0 AND 15),
    pending_delta BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (entity_kind, entity_id, shard)
);

ALTER TABLE public.counter_shards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.counter_shards FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.counter_shards TO service_role;
DROP POLICY IF EXISTS "service_role_counter_shards" ON public.counter_shards;
CREATE POLICY "service_role_counter_shards" ON public.counter_shards
    FOR ALL TO service_role USING (true) WITH CHECK (true);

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

CREATE OR REPLACE FUNCTION public.hide_mason_comment(p_comment_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_author_id UUID;
    v_post_mason_id UUID;
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway() THEN
        IF v_uid IS NULL THEN
            RAISE EXCEPTION 'Not authenticated';
        END IF;

        SELECT c.author_id, mp.mason_id
        INTO v_author_id, v_post_mason_id
        FROM public.mason_post_comments c
        LEFT JOIN public.mason_posts mp ON mp.id = c.post_id
        WHERE c.id = p_comment_id;

        IF NOT FOUND THEN
            RETURN;
        END IF;

        IF v_author_id IS DISTINCT FROM v_uid
           AND NOT sanctuary_internal.owns_mason(v_post_mason_id)
           AND NOT sanctuary_internal.is_spoke_staff() THEN
            RAISE EXCEPTION 'Forbidden: Only comment author, post Creator, or Spoke staff can hide this comment';
        END IF;
    END IF;

    UPDATE public.mason_post_comments
    SET is_hidden = true
    WHERE id = p_comment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.hide_mason_comment(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hide_mason_comment(UUID) TO anon, authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.dispatch_follower_notifications(
    p_mason_id UUID,
    p_type TEXT DEFAULT 'mason_post',
    p_reference_id UUID DEFAULT NULL,
    p_message TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_count INTEGER := 0;
    v_clean_msg TEXT := btrim(COALESCE(p_message, ''));
BEGIN
    IF v_clean_msg = '' OR p_mason_id IS NULL THEN
        RETURN jsonb_build_object('ok', true, 'dispatched', 0);
    END IF;

    IF NOT sanctuary_internal.is_verified_hub_gateway()
       AND NOT sanctuary_internal.owns_mason(p_mason_id)
       AND NOT sanctuary_internal.is_spoke_staff() THEN
        RAISE EXCEPTION 'Forbidden: You can only notify followers of your own Creator profile';
    END IF;

    INSERT INTO public.notifications (user_id, actor_id, type, reference_id, message, is_read)
    SELECT
        mf.user_id,
        v_uid,
        COALESCE(NULLIF(btrim(p_type), ''), 'mason_post'),
        p_reference_id,
        v_clean_msg,
        false
    FROM public.mason_followers mf
    WHERE mf.mason_id = p_mason_id
      AND (v_uid IS NULL OR mf.user_id <> v_uid);

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN jsonb_build_object('ok', true, 'dispatched', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_follower_notifications(UUID, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dispatch_follower_notifications(UUID, TEXT, UUID, TEXT) TO anon, authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.verify_spoke_gateway_handshake()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_headers_raw TEXT;
    v_headers JSONB;
    v_token TEXT;
    v_rec RECORD;
    v_computed TEXT;
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway() THEN
        RAISE EXCEPTION 'Forbidden: Invalid or revoked Spoke Gateway Token';
    END IF;

    v_headers_raw := NULLIF(btrim(COALESCE(current_setting('request.headers', true), '')), '');
    IF v_headers_raw IS NOT NULL THEN
        BEGIN
            v_headers := v_headers_raw::jsonb;
            v_token := lower(btrim(COALESCE(v_headers ->> 'x-sanctuary-spoke-token', '')));
        EXCEPTION WHEN OTHERS THEN
            v_token := '';
        END;

        IF v_token ~ '^spk_gw_[0-9a-f]{64}$' THEN
            FOR v_rec IN
                SELECT id, token_salt, token_hash
                FROM sanctuary_internal.spoke_gateway_tokens
                WHERE is_active = true
                  AND (expires_at IS NULL OR expires_at > NOW())
            LOOP
                v_computed := encode(
                    extensions.hmac(convert_to(v_token, 'UTF8'), convert_to(v_rec.token_salt, 'UTF8'), 'sha256'),
                    'hex'
                );
                IF lower(v_computed) = lower(v_rec.token_hash) THEN
                    UPDATE sanctuary_internal.spoke_gateway_tokens
                    SET last_used_at = NOW()
                    WHERE id = v_rec.id;
                    EXIT;
                END IF;
            END LOOP;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'verified', true,
        'spoke_id', sanctuary_internal.active_spoke_id(),
        'auth_mode', CASE
            WHEN COALESCE((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
                 OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
                 OR session_user IN ('postgres', 'supabase_admin', 'service_role') THEN 'service_role'
            ELSE 'scoped_gateway_token'
        END
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.mint_spoke_gateway_token(
    p_label TEXT DEFAULT 'Hub Gateway Uplink',
    p_grace_seconds INTEGER DEFAULT 60
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_is_allowed BOOLEAN := sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'admin');
    v_grace INTEGER := GREATEST(0, LEAST(86400, COALESCE(p_grace_seconds, 60)));
    v_clean_label TEXT := COALESCE(NULLIF(btrim(p_label), ''), 'Hub Gateway Uplink');
    v_raw_token TEXT;
    v_salt TEXT;
    v_hash TEXT;
    v_fp TEXT;
    v_id UUID;
BEGIN
    IF NOT v_is_allowed THEN
        RAISE EXCEPTION 'Forbidden: Only Wayfinder, Admin, or verified Hub Gateway may mint Spoke Gateway Tokens';
    END IF;

    v_raw_token := 'spk_gw_' || encode(extensions.gen_random_bytes(32), 'hex');
    v_salt := encode(extensions.gen_random_bytes(16), 'hex');
    v_hash := encode(extensions.hmac(convert_to(v_raw_token, 'UTF8'), convert_to(v_salt, 'UTF8'), 'sha256'), 'hex');
    v_fp := 'spk_gw_...' || right(v_raw_token, 4);

    IF v_grace = 0 THEN
        UPDATE sanctuary_internal.spoke_gateway_tokens
        SET is_active = false,
            expires_at = NOW()
        WHERE is_active = true;
    ELSE
        UPDATE sanctuary_internal.spoke_gateway_tokens
        SET expires_at = LEAST(
                COALESCE(expires_at, NOW() + make_interval(secs => v_grace)),
                NOW() + make_interval(secs => v_grace)
            )
        WHERE is_active = true;
    END IF;

    DELETE FROM sanctuary_internal.spoke_gateway_tokens
    WHERE is_active = false
       OR (expires_at IS NOT NULL AND expires_at < NOW() - INTERVAL '1 hour');

    INSERT INTO sanctuary_internal.spoke_gateway_tokens (
        label, token_salt, token_hash, key_fingerprint, is_active, expires_at
    )
    VALUES (
        v_clean_label, v_salt, v_hash, v_fp, true, NULL
    )
    RETURNING id INTO v_id;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Minted Scoped Spoke Gateway Token',
        'spoke_gateway_tokens',
        v_clean_label,
        (SELECT auth.uid()),
        'Fingerprint: ' || v_fp || ' (grace: ' || v_grace || 's)'
    );

    RETURN jsonb_build_object(
        'ok', true,
        'token', v_raw_token,
        'key_fingerprint', v_fp,
        'token_id', v_id,
        'grace_seconds', v_grace
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_spoke_gateway_tokens()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, sanctuary_internal
AS $$
DECLARE
    v_is_allowed BOOLEAN := sanctuary_internal.is_verified_hub_gateway()
        OR sanctuary_internal.spoke_user_role() IN ('wayfinder', 'admin');
    v_count INTEGER := 0;
BEGIN
    IF NOT v_is_allowed THEN
        RAISE EXCEPTION 'Forbidden: Only Wayfinder, Admin, or verified Hub Gateway may revoke Spoke Gateway Tokens';
    END IF;

    UPDATE sanctuary_internal.spoke_gateway_tokens
    SET is_active = false,
        expires_at = NOW()
    WHERE is_active = true;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    INSERT INTO public.audit_logs (action, target_table, target_name, actor_id, reason)
    VALUES (
        'Revoked All Spoke Gateway Tokens',
        'spoke_gateway_tokens',
        'Hub Gateway Uplink',
        (SELECT auth.uid()),
        'Immediately invalidated ' || v_count || ' active gateway token(s)'
    );

    RETURN jsonb_build_object('ok', true, 'revoked', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_spoke_gateway_handshake() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mint_spoke_gateway_token(TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_spoke_gateway_tokens() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_spoke_gateway_handshake() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mint_spoke_gateway_token(TEXT, INTEGER) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_spoke_gateway_tokens() TO anon, authenticated, service_role;

-- ============================================================================
-- 12. INTERNAL WEBAUTHN & ZERO-KNOWLEDGE STANDALONE FORK RPCs
-- ============================================================================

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

CREATE OR REPLACE FUNCTION public.sanctuary_update_own_security_metadata(
    p_metadata_patch JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_safe_patch JSONB := '{}'::jsonb;
    v_merged_meta JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated.';
    END IF;

    SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb)
    INTO v_safe_patch
    FROM jsonb_each(COALESCE(p_metadata_patch, '{}'::jsonb)) AS e(k, v)
    WHERE k IN (
        'sanctuary_security_policy',
        'zk_password_v1',
        'zk_password_v2',
        'zk_recovery_salt',
        'zk_recovery_verifier',
        'blinded_email_enabled'
    );

    UPDATE auth.users
    SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || v_safe_patch,
        updated_at = NOW()
    WHERE id = v_uid
    RETURNING raw_user_meta_data INTO v_merged_meta;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found.';
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'user_metadata', v_merged_meta
    );
END;
$$;

REVOKE ALL ON FUNCTION public.sanctuary_update_own_security_metadata(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctuary_update_own_security_metadata(JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sanctuary_reset_own_password_from_recovery(
    p_new_password TEXT,
    p_metadata_patch JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_jwt JSONB := COALESCE((SELECT auth.jwt()), '{}'::jsonb);
    v_app_meta JSONB;
    v_recovery_sent_at TIMESTAMPTZ;
    v_passkey_ts TIMESTAMPTZ;
    v_is_verified_recovery BOOLEAN := false;
    v_safe_patch JSONB := '{}'::jsonb;
    v_meta JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    IF p_new_password IS NULL OR length(p_new_password) < 8 THEN
        RAISE EXCEPTION 'Password must be at least 8 characters long';
    END IF;

    SELECT COALESCE(raw_app_meta_data, '{}'::jsonb), recovery_sent_at
    INTO v_app_meta, v_recovery_sent_at
    FROM auth.users
    WHERE id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account record not found';
    END IF;

    IF COALESCE(v_jwt->>'aal', '') = 'aal2' THEN
        v_is_verified_recovery := true;
    ELSIF jsonb_typeof(v_jwt->'amr') = 'array' AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_jwt->'amr') AS elem
        WHERE COALESCE(elem->>'method', trim(both '"' from elem::text)) IN ('recovery', 'otp', 'magiclink', 'totp', 'webauthn', 'passkey')
    ) THEN
        v_is_verified_recovery := true;
    ELSIF v_recovery_sent_at IS NOT NULL AND v_recovery_sent_at > (NOW() - INTERVAL '30 minutes') THEN
        v_is_verified_recovery := true;
    ELSIF COALESCE(v_app_meta->>'last_passkey_verified_at', '') <> '' THEN
        BEGIN
            v_passkey_ts := (v_app_meta->>'last_passkey_verified_at')::timestamptz;
            IF v_passkey_ts > (NOW() - INTERVAL '15 minutes') THEN
                v_is_verified_recovery := true;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_is_verified_recovery := false;
        END;
    END IF;

    IF NOT v_is_verified_recovery THEN
        RAISE EXCEPTION 'Forbidden: Password reset requires an active recovery link, OTP, MFA, or FIDO2 Passkey verification session.';
    END IF;

    SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb)
    INTO v_safe_patch
    FROM jsonb_each(COALESCE(p_metadata_patch, '{}'::jsonb)) AS e(k, v)
    WHERE k IN ('zk_password_v1', 'zk_password_v2');

    UPDATE auth.users
    SET encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
        raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb)
            || jsonb_build_object('zk_password_v1', true)
            || v_safe_patch,
        recovery_sent_at = NULL,
        updated_at = NOW()
    WHERE id = v_uid
    RETURNING raw_user_meta_data INTO v_meta;

    RETURN jsonb_build_object(
        'ok', true,
        'user_metadata', COALESCE(v_meta, '{}'::jsonb)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.sanctuary_reset_own_password_from_recovery(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctuary_reset_own_password_from_recovery(TEXT, JSONB) TO authenticated, service_role;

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
    -- Zero-PII Constant-Time Response: Never probe auth.users for plaintext or blinded emails.
    RETURN jsonb_build_object('is_blinded_account', true);
END;
$$;

REVOKE ALL ON FUNCTION public.sanctuary_check_recovery_method(TEXT, TEXT) FROM PUBLIC;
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

    SELECT u.email
    INTO v_resolved_email
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE lower(p.username) = lower(v_clean)
    LIMIT 1;

    IF v_resolved_email IS NULL THEN
        SELECT u.email
        INTO v_resolved_email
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

REVOKE ALL ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sanctuary_resolve_login_identifier(TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.internal_upsert_spoke_relink_commitment(
    p_profile_id UUID,
    p_commitment_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, sanctuary_internal
AS $$
DECLARE
    v_clean_hash TEXT := lower(btrim(COALESCE(p_commitment_hash, '')));
BEGIN
    IF NOT sanctuary_internal.is_verified_hub_gateway() THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;
    IF p_profile_id IS NULL OR v_clean_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid profile_id or SHA-256 commitment hash';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'profile_not_found');
    END IF;

    INSERT INTO sanctuary_internal.spoke_relink_commitments (profile_id, commitment_hash, updated_at)
    VALUES (p_profile_id, v_clean_hash, NOW())
    ON CONFLICT (profile_id) DO UPDATE
    SET commitment_hash = EXCLUDED.commitment_hash,
        updated_at = NOW();

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.internal_upsert_spoke_relink_commitment(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.internal_upsert_spoke_relink_commitment(UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_spoke_relink_commitment(
    p_commitment_hash TEXT
)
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

CREATE OR REPLACE FUNCTION public.claim_severed_spoke_profile(
    p_legacy_uuid UUID,
    p_claim_secret TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, sanctuary_internal
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    RETURN sanctuary_internal.relink_spoke_profile_uuid(p_legacy_uuid, v_uid, p_claim_secret);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_severed_spoke_profile(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_severed_spoke_profile(UUID, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 13. TURNKEY ROW LEVEL SECURITY (RLS) POLICIES (CONSOLIDATED 1-PER-CMD)
-- ============================================================================
-- Hub-and-Spoke administrative mutations route through `game-gateway` (service_role).
-- Direct client queries use Spoke Anon Key (read) or Standalone Fork JWTs (write).
-- ============================================================================

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOR tbl IN
        SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    END LOOP;
END $$;

-- Profiles (No email/payment PII stored on Spoke; public username/role resolution, self/staff/gateway writes)
DROP POLICY IF EXISTS "spoke_profiles_select" ON public.profiles;
CREATE POLICY "spoke_profiles_select" ON public.profiles
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_profiles_insert" ON public.profiles;
CREATE POLICY "spoke_profiles_insert" ON public.profiles
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_profiles_update" ON public.profiles;
CREATE POLICY "spoke_profiles_update" ON public.profiles
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_profiles_delete" ON public.profiles;
CREATE POLICY "spoke_profiles_delete" ON public.profiles
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

-- Append-only Audit Logs (staff & gateway SELECT, plus Zero-PII Spoke public governance & Tier 8 Malware transparency; zero UPDATE or DELETE)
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
DROP POLICY IF EXISTS "spoke_audit_logs_insert" ON public.audit_logs;
CREATE POLICY "spoke_audit_logs_insert" ON public.audit_logs
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (actor_id IS NULL OR actor_id = (SELECT auth.uid())))
    );

-- Creators (Masons) & Followers
DROP POLICY IF EXISTS "spoke_masons_select" ON public.masons;
CREATE POLICY "spoke_masons_select" ON public.masons
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_masons_insert" ON public.masons;
CREATE POLICY "spoke_masons_insert" ON public.masons
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (profile_id = (SELECT auth.uid()) AND sanctuary_internal.is_spoke_creator_or_staff())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_masons_update" ON public.masons;
CREATE POLICY "spoke_masons_update" ON public.masons
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR profile_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR profile_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_masons_delete" ON public.masons;
CREATE POLICY "spoke_masons_delete" ON public.masons
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

ALTER TABLE public.mason_applications ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mason_applications TO anon, authenticated, service_role;
DROP POLICY IF EXISTS "spoke_mason_applications_select" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_select" ON public.mason_applications
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        OR applicant_profile_id = (SELECT auth.uid())
    );
DROP POLICY IF EXISTS "spoke_mason_applications_insert" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_insert" ON public.mason_applications
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND applicant_profile_id = (SELECT auth.uid())
            AND status = 'pending'
            AND reviewed_by IS NULL
            AND approved_mason_id IS NULL
        )
    );
DROP POLICY IF EXISTS "spoke_mason_applications_update" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_update" ON public.mason_applications
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        OR (applicant_profile_id = (SELECT auth.uid()) AND status = 'pending')
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        OR (
            applicant_profile_id = (SELECT auth.uid())
            AND status IN ('pending', 'withdrawn')
            AND reviewed_by IS NULL
            AND approved_mason_id IS NULL
        )
    );
DROP POLICY IF EXISTS "spoke_mason_applications_delete" ON public.mason_applications;
CREATE POLICY "spoke_mason_applications_delete" ON public.mason_applications
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
    );

ALTER TABLE public.spoke_staff_applications ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.spoke_staff_applications TO anon, authenticated, service_role;
DROP POLICY IF EXISTS "spoke_staff_applications_select" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_select" ON public.spoke_staff_applications
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR applicant_profile_id = (SELECT auth.uid())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
    );
DROP POLICY IF EXISTS "spoke_staff_applications_insert" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_insert" ON public.spoke_staff_applications
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND applicant_profile_id = (SELECT auth.uid())
            AND status = 'pending'
            AND reviewed_by IS NULL
        )
    );
DROP POLICY IF EXISTS "spoke_staff_applications_update" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_update" ON public.spoke_staff_applications
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
        OR (applicant_profile_id = (SELECT auth.uid()) AND status = 'pending')
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
        OR (
            applicant_profile_id = (SELECT auth.uid())
            AND status IN ('pending', 'withdrawn')
            AND reviewed_by IS NULL
        )
    );
DROP POLICY IF EXISTS "spoke_staff_applications_delete" ON public.spoke_staff_applications;
CREATE POLICY "spoke_staff_applications_delete" ON public.spoke_staff_applications
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT sanctuary_internal.spoke_user_role()) IN ('wayfinder', 'admin'))
        OR (
            target_role = 'architect'
            AND (SELECT sanctuary_internal.is_spoke_oversight_or_wayfinder())
        )
    );

DROP POLICY IF EXISTS "spoke_mason_followers_select" ON public.mason_followers;
CREATE POLICY "spoke_mason_followers_select" ON public.mason_followers
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR user_id = (SELECT auth.uid())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_mason_followers_insert" ON public.mason_followers;
CREATE POLICY "spoke_mason_followers_insert" ON public.mason_followers
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_mason_followers_delete" ON public.mason_followers;
CREATE POLICY "spoke_mason_followers_delete" ON public.mason_followers
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));

-- Creator Comm-Link (Posts, Comments, Likes, Views)
DROP POLICY IF EXISTS "spoke_mason_posts_select" ON public.mason_posts;
CREATE POLICY "spoke_mason_posts_select" ON public.mason_posts
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(is_active, true) = true
        OR sanctuary_internal.owns_mason(mason_id)
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_mason_posts_insert" ON public.mason_posts;
CREATE POLICY "spoke_mason_posts_insert" ON public.mason_posts
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_verified_mason(mason_id) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_mason_posts_update" ON public.mason_posts;
CREATE POLICY "spoke_mason_posts_update" ON public.mason_posts
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_verified_mason(mason_id) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_verified_mason(mason_id) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_mason_posts_delete" ON public.mason_posts;
CREATE POLICY "spoke_mason_posts_delete" ON public.mason_posts
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_mason(mason_id) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_mason_post_comments_select" ON public.mason_post_comments;
CREATE POLICY "spoke_mason_post_comments_select" ON public.mason_post_comments
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(is_hidden, false) = false
        OR author_id = (SELECT auth.uid())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_mason_post_comments_insert" ON public.mason_post_comments;
CREATE POLICY "spoke_mason_post_comments_insert" ON public.mason_post_comments
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR author_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_mason_post_comments_update" ON public.mason_post_comments;
CREATE POLICY "spoke_mason_post_comments_update" ON public.mason_post_comments
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR author_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR author_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_mason_post_comments_delete" ON public.mason_post_comments;
CREATE POLICY "spoke_mason_post_comments_delete" ON public.mason_post_comments
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR author_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_mason_post_likes_select" ON public.mason_post_likes;
CREATE POLICY "spoke_mason_post_likes_select" ON public.mason_post_likes
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_mason_post_likes_insert" ON public.mason_post_likes;
CREATE POLICY "spoke_mason_post_likes_insert" ON public.mason_post_likes
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_mason_post_likes_delete" ON public.mason_post_likes;
CREATE POLICY "spoke_mason_post_likes_delete" ON public.mason_post_likes
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "spoke_mason_post_views_select" ON public.mason_post_views;
CREATE POLICY "spoke_mason_post_views_select" ON public.mason_post_views
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_mason_post_views_insert" ON public.mason_post_views;
CREATE POLICY "spoke_mason_post_views_insert" ON public.mason_post_views
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (user_id IS NULL OR user_id = (SELECT auth.uid())))
    );

-- Collections, Blueprints & Marketplace (Nexus)
DROP POLICY IF EXISTS "spoke_collections_select" ON public.collections;
CREATE POLICY "spoke_collections_select" ON public.collections
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );
DROP POLICY IF EXISTS "spoke_collections_insert" ON public.collections;
CREATE POLICY "spoke_collections_insert" ON public.collections
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_verified_mason(mason_id) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_collections_update" ON public.collections;
CREATE POLICY "spoke_collections_update" ON public.collections
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_verified_mason(mason_id) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_verified_mason(mason_id) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_collections_delete" ON public.collections;
CREATE POLICY "spoke_collections_delete" ON public.collections
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.owns_mason(mason_id) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_collection_members_select" ON public.collection_members;
CREATE POLICY "spoke_collection_members_select" ON public.collection_members
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_collection_members_insert" ON public.collection_members;
CREATE POLICY "spoke_collection_members_insert" ON public.collection_members
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.collections c
            WHERE c.id = set_id AND sanctuary_internal.owns_verified_mason(c.mason_id)
        )
    );
DROP POLICY IF EXISTS "spoke_collection_members_update" ON public.collection_members;
CREATE POLICY "spoke_collection_members_update" ON public.collection_members
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.collections c
            WHERE c.id = set_id AND sanctuary_internal.owns_verified_mason(c.mason_id)
        )
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.collections c
            WHERE c.id = set_id AND sanctuary_internal.owns_verified_mason(c.mason_id)
        )
    );
DROP POLICY IF EXISTS "spoke_collection_members_delete" ON public.collection_members;
CREATE POLICY "spoke_collection_members_delete" ON public.collection_members
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.collections c
            WHERE c.id = set_id AND sanctuary_internal.owns_mason(c.mason_id)
        )
    );

DROP POLICY IF EXISTS "spoke_blueprints_select" ON public.blueprints;
CREATE POLICY "spoke_blueprints_select" ON public.blueprints
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(is_public, true) = true
        OR mason_id = (SELECT auth.uid())
        OR sanctuary_internal.owns_mason(mason_id)
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_blueprints_insert" ON public.blueprints;
CREATE POLICY "spoke_blueprints_insert" ON public.blueprints
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND (mason_id = (SELECT auth.uid()) OR sanctuary_internal.owns_mason(mason_id) OR sanctuary_internal.is_spoke_staff())
        )
    );
DROP POLICY IF EXISTS "spoke_blueprints_update" ON public.blueprints;
CREATE POLICY "spoke_blueprints_update" ON public.blueprints
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR mason_id = (SELECT auth.uid()) OR sanctuary_internal.owns_mason(mason_id) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR mason_id = (SELECT auth.uid()) OR sanctuary_internal.owns_mason(mason_id) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_blueprints_delete" ON public.blueprints;
CREATE POLICY "spoke_blueprints_delete" ON public.blueprints
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR mason_id = (SELECT auth.uid()) OR sanctuary_internal.owns_mason(mason_id) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_nexus_assets_select" ON public.nexus_assets;
CREATE POLICY "spoke_nexus_assets_select" ON public.nexus_assets
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(is_public, true) = true
        OR author_id = (SELECT auth.uid())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_nexus_assets_insert" ON public.nexus_assets;
CREATE POLICY "spoke_nexus_assets_insert" ON public.nexus_assets
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (author_id = (SELECT auth.uid()) AND sanctuary_internal.is_verified_mason_or_staff())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_nexus_assets_update" ON public.nexus_assets;
CREATE POLICY "spoke_nexus_assets_update" ON public.nexus_assets
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (author_id = (SELECT auth.uid()) AND sanctuary_internal.is_verified_mason_or_staff())
        OR sanctuary_internal.is_spoke_staff()
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (author_id = (SELECT auth.uid()) AND sanctuary_internal.is_verified_mason_or_staff())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_nexus_assets_delete" ON public.nexus_assets;
CREATE POLICY "spoke_nexus_assets_delete" ON public.nexus_assets
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR author_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());

-- Reports, Content Flags, Malware Telemetry, Scout Suggestions & Tickets
DROP POLICY IF EXISTS "spoke_blueprint_reports_select" ON public.blueprint_reports;
CREATE POLICY "spoke_blueprint_reports_select" ON public.blueprint_reports
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR reporter_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_blueprint_reports_insert" ON public.blueprint_reports;
CREATE POLICY "spoke_blueprint_reports_insert" ON public.blueprint_reports
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (reporter_id IS NULL OR reporter_id = (SELECT auth.uid())))
    );
DROP POLICY IF EXISTS "spoke_blueprint_reports_update" ON public.blueprint_reports;
CREATE POLICY "spoke_blueprint_reports_update" ON public.blueprint_reports
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_blueprint_reports_delete" ON public.blueprint_reports;
CREATE POLICY "spoke_blueprint_reports_delete" ON public.blueprint_reports
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_nexus_reports_select" ON public.nexus_reports;
CREATE POLICY "spoke_nexus_reports_select" ON public.nexus_reports
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR reporter_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_nexus_reports_insert" ON public.nexus_reports;
CREATE POLICY "spoke_nexus_reports_insert" ON public.nexus_reports
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (reporter_id IS NULL OR reporter_id = (SELECT auth.uid())))
    );
DROP POLICY IF EXISTS "spoke_nexus_reports_update" ON public.nexus_reports;
CREATE POLICY "spoke_nexus_reports_update" ON public.nexus_reports
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_nexus_reports_delete" ON public.nexus_reports;
CREATE POLICY "spoke_nexus_reports_delete" ON public.nexus_reports
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_content_flags_select" ON public.content_flags;
CREATE POLICY "spoke_content_flags_select" ON public.content_flags
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR reporter_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_content_flags_insert" ON public.content_flags;
CREATE POLICY "spoke_content_flags_insert" ON public.content_flags
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR reporter_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_content_flags_update" ON public.content_flags;
CREATE POLICY "spoke_content_flags_update" ON public.content_flags
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_content_flags_delete" ON public.content_flags;
CREATE POLICY "spoke_content_flags_delete" ON public.content_flags
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_malware_reports_select" ON public.malware_reports;
CREATE POLICY "spoke_malware_reports_select" ON public.malware_reports
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_malware_reports_insert" ON public.malware_reports;
CREATE POLICY "spoke_malware_reports_insert" ON public.malware_reports
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR (SELECT auth.uid()) IS NOT NULL);
DROP POLICY IF EXISTS "spoke_malware_reports_update" ON public.malware_reports;
CREATE POLICY "spoke_malware_reports_update" ON public.malware_reports
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_malware_reports_delete" ON public.malware_reports;
CREATE POLICY "spoke_malware_reports_delete" ON public.malware_reports
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_homestead_lab_logs_select" ON public.homestead_lab_logs;
CREATE POLICY "spoke_homestead_lab_logs_select" ON public.homestead_lab_logs
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_homestead_lab_logs_insert" ON public.homestead_lab_logs;
CREATE POLICY "spoke_homestead_lab_logs_insert" ON public.homestead_lab_logs
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR (SELECT auth.uid()) IS NOT NULL);
DROP POLICY IF EXISTS "spoke_homestead_lab_logs_update" ON public.homestead_lab_logs;
CREATE POLICY "spoke_homestead_lab_logs_update" ON public.homestead_lab_logs
    FOR UPDATE TO authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_creator_or_staff()
        OR EXISTS (
            SELECT 1
            FROM public.mods m
            JOIN public.masons ms ON ms.id = m.mason_id
            WHERE m.id = public.homestead_lab_logs.mod_id
              AND ms.profile_id = (SELECT auth.uid())
        )
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_creator_or_staff()
        OR EXISTS (
            SELECT 1
            FROM public.mods m
            JOIN public.masons ms ON ms.id = m.mason_id
            WHERE m.id = public.homestead_lab_logs.mod_id
              AND ms.profile_id = (SELECT auth.uid())
        )
    );
DROP POLICY IF EXISTS "spoke_homestead_lab_logs_delete" ON public.homestead_lab_logs;
CREATE POLICY "spoke_homestead_lab_logs_delete" ON public.homestead_lab_logs
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_creator_or_staff());

DROP POLICY IF EXISTS "spoke_scout_suggestions_select" ON public.scout_suggestions;
DROP POLICY IF EXISTS "spoke_scout_suggestions_insert" ON public.scout_suggestions;
DROP POLICY IF EXISTS "spoke_scout_suggestions_update" ON public.scout_suggestions;
DROP POLICY IF EXISTS "spoke_scout_suggestions_delete" ON public.scout_suggestions;

ALTER TABLE IF EXISTS public.scout_suggestions
    DROP COLUMN IF EXISTS submitter_id;
ALTER TABLE IF EXISTS public.scout_suggestions
    ADD COLUMN IF NOT EXISTS dedup_blind_tag TEXT;
DROP INDEX IF EXISTS public.idx_spoke_scout_suggestions_submitter_id;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scout_suggestions_hash_blind_dedup
    ON public.scout_suggestions(dna_hash, dedup_blind_tag)
    WHERE dedup_blind_tag IS NOT NULL AND status = 'pending';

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
DROP POLICY IF EXISTS "spoke_sanctuary_tickets_insert" ON public.sanctuary_tickets;
CREATE POLICY "spoke_sanctuary_tickets_insert" ON public.sanctuary_tickets
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR author_id = (SELECT auth.uid()));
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
DROP POLICY IF EXISTS "spoke_sanctuary_tickets_delete" ON public.sanctuary_tickets;
CREATE POLICY "spoke_sanctuary_tickets_delete" ON public.sanctuary_tickets
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

ALTER TABLE public.sanctuary_ticket_internal_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sanctuary_ticket_internal_notes FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sanctuary_ticket_internal_notes TO anon, authenticated, service_role;
DROP POLICY IF EXISTS "spoke_ticket_internal_notes_staff" ON public.sanctuary_ticket_internal_notes;
CREATE POLICY "spoke_ticket_internal_notes_staff" ON public.sanctuary_ticket_internal_notes
    FOR ALL TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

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

-- Standalone / Spoke Email Dispatches (Staff-only PII protection)
DROP POLICY IF EXISTS "spoke_keeper_email_dispatches_select" ON public.keeper_email_dispatches;
CREATE POLICY "spoke_keeper_email_dispatches_select" ON public.keeper_email_dispatches
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_keeper_email_dispatches_insert" ON public.keeper_email_dispatches;
CREATE POLICY "spoke_keeper_email_dispatches_insert" ON public.keeper_email_dispatches
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_keeper_email_dispatches_update" ON public.keeper_email_dispatches;
CREATE POLICY "spoke_keeper_email_dispatches_update" ON public.keeper_email_dispatches
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_keeper_email_dispatches_delete" ON public.keeper_email_dispatches;
CREATE POLICY "spoke_keeper_email_dispatches_delete" ON public.keeper_email_dispatches
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

-- Notifications & Poll Votes
DROP POLICY IF EXISTS "spoke_notifications_select" ON public.notifications;
CREATE POLICY "spoke_notifications_select" ON public.notifications
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_notifications_insert" ON public.notifications;
CREATE POLICY "spoke_notifications_insert" ON public.notifications
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR (actor_id = (SELECT auth.uid()) AND user_id = (SELECT auth.uid())) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_notifications_update" ON public.notifications;
CREATE POLICY "spoke_notifications_update" ON public.notifications
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()))
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_notifications_delete" ON public.notifications;
CREATE POLICY "spoke_notifications_delete" ON public.notifications
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_dispatch_poll_votes_select" ON public.dispatch_poll_votes;
CREATE POLICY "spoke_dispatch_poll_votes_select" ON public.dispatch_poll_votes
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_dispatch_poll_votes_insert" ON public.dispatch_poll_votes;
CREATE POLICY "spoke_dispatch_poll_votes_insert" ON public.dispatch_poll_votes
    FOR INSERT TO anon, authenticated
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_dispatch_poll_votes_delete" ON public.dispatch_poll_votes;
CREATE POLICY "spoke_dispatch_poll_votes_delete" ON public.dispatch_poll_votes
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));

-- Ephemeral Encrypted Staging Queue & PWA Push Subscriptions
DO $$
BEGIN
    IF sanctuary_internal.read_runtime_secret('staging_owner_hmac_key') IS NULL THEN
        PERFORM sanctuary_internal.write_runtime_secret(
            'staging_owner_hmac_key',
            encode(extensions.gen_random_bytes(32), 'hex')
        );
    END IF;
END $$;

ALTER TABLE public.citizen_staging_queue ADD COLUMN IF NOT EXISTS owner_tag TEXT;
CREATE INDEX IF NOT EXISTS idx_spoke_staging_queue_owner_tag ON public.citizen_staging_queue(owner_tag);

DROP TRIGGER IF EXISTS trg_stamp_staging_owner_tag ON public.citizen_staging_queue;
CREATE TRIGGER trg_stamp_staging_owner_tag
    BEFORE INSERT OR UPDATE ON public.citizen_staging_queue
    FOR EACH ROW EXECUTE FUNCTION sanctuary_internal.stamp_staging_owner_tag();

DROP POLICY IF EXISTS "spoke_staging_queue_select" ON public.citizen_staging_queue;
CREATE POLICY "spoke_staging_queue_select" ON public.citizen_staging_queue
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR (
            (SELECT auth.uid()) IS NOT NULL
            AND (expires_at IS NULL OR expires_at > NOW())
            AND (owner_tag IS NULL OR owner_tag = (SELECT sanctuary_internal.current_staging_owner_tag()))
        )
    );
DROP POLICY IF EXISTS "spoke_staging_queue_insert" ON public.citizen_staging_queue;
CREATE POLICY "spoke_staging_queue_insert" ON public.citizen_staging_queue
    FOR INSERT TO anon, authenticated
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
DROP POLICY IF EXISTS "spoke_staging_queue_delete" ON public.citizen_staging_queue;
CREATE POLICY "spoke_staging_queue_delete" ON public.citizen_staging_queue
    FOR DELETE TO anon, authenticated
    USING (
        length(user_token) >= 16
        AND (
            (SELECT sanctuary_internal.is_verified_hub_gateway())
            OR (
                (SELECT auth.uid()) IS NOT NULL
                AND (owner_tag IS NULL OR owner_tag = (SELECT sanctuary_internal.current_staging_owner_tag()))
            )
        )
    );

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'citizen_staging_queue'
       ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.citizen_staging_queue;
    END IF;
END $$;

DROP POLICY IF EXISTS "spoke_pwa_push_subscriptions_select" ON public.pwa_push_subscriptions;
CREATE POLICY "spoke_pwa_push_subscriptions_select" ON public.pwa_push_subscriptions
    FOR SELECT TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_pwa_push_subscriptions_insert" ON public.pwa_push_subscriptions;
CREATE POLICY "spoke_pwa_push_subscriptions_insert" ON public.pwa_push_subscriptions
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        endpoint ~* '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|push\.opera\.com)/'
        AND length(p256dh) >= 16
        AND length(auth) >= 8
        AND (user_id IS NULL OR user_id = (SELECT auth.uid()) OR (SELECT sanctuary_internal.is_verified_hub_gateway()))
    );
DROP POLICY IF EXISTS "spoke_pwa_push_subscriptions_update" ON public.pwa_push_subscriptions;
CREATE POLICY "spoke_pwa_push_subscriptions_update" ON public.pwa_push_subscriptions
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()) OR user_id IS NULL)
    WITH CHECK (
        endpoint ~* '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|push\.opera\.com)/'
        AND length(p256dh) >= 16
        AND length(auth) >= 8
        AND (user_id = (SELECT auth.uid()) OR (SELECT sanctuary_internal.is_verified_hub_gateway()))
    );
DROP POLICY IF EXISTS "spoke_pwa_push_subscriptions_delete" ON public.pwa_push_subscriptions;
CREATE POLICY "spoke_pwa_push_subscriptions_delete" ON public.pwa_push_subscriptions
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR user_id = (SELECT auth.uid()));

-- Creator-or-Staff Registry & Matrix Tables (Strict Per-Creator Ownership for Non-Staff Masons)
DROP POLICY IF EXISTS "spoke_mods_insert" ON public.mods;
CREATE POLICY "spoke_mods_insert" ON public.mods
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_verified_mason(mason_id)
    );
DROP POLICY IF EXISTS "spoke_mods_update" ON public.mods;
CREATE POLICY "spoke_mods_update" ON public.mods
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_verified_mason(mason_id)
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_verified_mason(mason_id)
    );
DROP POLICY IF EXISTS "spoke_mods_delete" ON public.mods;
CREATE POLICY "spoke_mods_delete" ON public.mods
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DROP POLICY IF EXISTS "spoke_mod_versions_insert" ON public.mod_versions;
CREATE POLICY "spoke_mod_versions_insert" ON public.mod_versions
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(mod_id)
    );
DROP POLICY IF EXISTS "spoke_mod_versions_update" ON public.mod_versions;
CREATE POLICY "spoke_mod_versions_update" ON public.mod_versions
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(mod_id)
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(mod_id)
    );
DROP POLICY IF EXISTS "spoke_mod_versions_delete" ON public.mod_versions;
CREATE POLICY "spoke_mod_versions_delete" ON public.mod_versions
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(mod_id)
    );

DROP POLICY IF EXISTS "spoke_mod_bundles_select" ON public.mod_bundles;
CREATE POLICY "spoke_mod_bundles_select" ON public.mod_bundles FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_mod_bundles_insert" ON public.mod_bundles;
CREATE POLICY "spoke_mod_bundles_insert" ON public.mod_bundles
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(primary_id)
    );
DROP POLICY IF EXISTS "spoke_mod_bundles_update" ON public.mod_bundles;
CREATE POLICY "spoke_mod_bundles_update" ON public.mod_bundles
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(primary_id)
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(primary_id)
    );
DROP POLICY IF EXISTS "spoke_mod_bundles_delete" ON public.mod_bundles;
CREATE POLICY "spoke_mod_bundles_delete" ON public.mod_bundles
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR sanctuary_internal.owns_creator_mod(primary_id)
    );

DO $$
DECLARE
    rel_tbl TEXT;
BEGIN
    FOREACH rel_tbl IN ARRAY ARRAY['mod_dependencies', 'mod_relationships']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_select" ON public.%1$I;', rel_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_insert" ON public.%1$I;', rel_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_update" ON public.%1$I;', rel_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_delete" ON public.%1$I;', rel_tbl);
        EXECUTE format('CREATE POLICY "spoke_%1$s_select" ON public.%1$I FOR SELECT TO public USING (true);', rel_tbl);
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_insert" ON public.%1$I FOR INSERT TO anon, authenticated WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff() OR sanctuary_internal.owns_creator_mod(parent_id));',
            rel_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_update" ON public.%1$I FOR UPDATE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff() OR sanctuary_internal.owns_creator_mod(parent_id)) WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff() OR sanctuary_internal.owns_creator_mod(parent_id));',
            rel_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_delete" ON public.%1$I FOR DELETE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff() OR sanctuary_internal.owns_creator_mod(parent_id));',
            rel_tbl
        );
    END LOOP;
END $$;

DROP POLICY IF EXISTS "spoke_version_dependencies_select" ON public.version_dependencies;
CREATE POLICY "spoke_version_dependencies_select" ON public.version_dependencies FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_version_dependencies_insert" ON public.version_dependencies;
CREATE POLICY "spoke_version_dependencies_insert" ON public.version_dependencies
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.mod_versions mv
            WHERE mv.dna_hash = parent_hash
              AND sanctuary_internal.owns_creator_mod(mv.mod_id)
        )
    );
DROP POLICY IF EXISTS "spoke_version_dependencies_update" ON public.version_dependencies;
CREATE POLICY "spoke_version_dependencies_update" ON public.version_dependencies
    FOR UPDATE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.mod_versions mv
            WHERE mv.dna_hash = parent_hash
              AND sanctuary_internal.owns_creator_mod(mv.mod_id)
        )
    )
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.mod_versions mv
            WHERE mv.dna_hash = parent_hash
              AND sanctuary_internal.owns_creator_mod(mv.mod_id)
        )
    );
DROP POLICY IF EXISTS "spoke_version_dependencies_delete" ON public.version_dependencies;
CREATE POLICY "spoke_version_dependencies_delete" ON public.version_dependencies
    FOR DELETE TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR EXISTS (
            SELECT 1 FROM public.mod_versions mv
            WHERE mv.dna_hash = parent_hash
              AND sanctuary_internal.owns_creator_mod(mv.mod_id)
        )
    );

DROP POLICY IF EXISTS "spoke_logical_conflicts_select" ON public.logical_conflicts;
CREATE POLICY "spoke_logical_conflicts_select" ON public.logical_conflicts FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_logical_conflicts_insert" ON public.logical_conflicts;
CREATE POLICY "spoke_logical_conflicts_insert" ON public.logical_conflicts
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
        OR (
            COALESCE(status, 'pending') = 'pending'
            AND (
                sanctuary_internal.owns_creator_mod(mod_a_id)
                OR sanctuary_internal.owns_creator_mod(mod_b_id)
            )
        )
    );
DROP POLICY IF EXISTS "spoke_logical_conflicts_update" ON public.logical_conflicts;
CREATE POLICY "spoke_logical_conflicts_update" ON public.logical_conflicts
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_logical_conflicts_delete" ON public.logical_conflicts;
CREATE POLICY "spoke_logical_conflicts_delete" ON public.logical_conflicts
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

DO $$
DECLARE
    shared_tbl TEXT;
BEGIN
    FOREACH shared_tbl IN ARRAY ARRAY[
        'community_group_members',
        'community_groups',
        'homestead_workbench_templates'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_select" ON public.%1$I;', shared_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_insert" ON public.%1$I;', shared_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_update" ON public.%1$I;', shared_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_delete" ON public.%1$I;', shared_tbl);
        EXECUTE format('CREATE POLICY "spoke_%1$s_select" ON public.%1$I FOR SELECT TO public USING (true);', shared_tbl);
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_insert" ON public.%1$I FOR INSERT TO anon, authenticated WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());',
            shared_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_update" ON public.%1$I FOR UPDATE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff()) WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());',
            shared_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_delete" ON public.%1$I FOR DELETE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());',
            shared_tbl
        );
    END LOOP;
END $$;

-- Strict Zero-Sync Tier 1-6 Protection: hide Tier 1-6 Artifact & Version metadata from anon/Citizens/Masons/Architects
DROP POLICY IF EXISTS "spoke_mods_select" ON public.mods;
CREATE POLICY "spoke_mods_select" ON public.mods
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR COALESCE(compliance_tier, 0) NOT IN (1, 2, 3, 4, 5, 6, 7)
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );

DROP POLICY IF EXISTS "spoke_mod_versions_select" ON public.mod_versions;
CREATE POLICY "spoke_mod_versions_select" ON public.mod_versions
    FOR SELECT TO public
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_mod_publicly_syncable(mod_id)
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );

-- Hardware Bans (Zero direct table SELECT enumeration; constant-time check_hardware_ban RPC, self-ban or Spoke Staff/Gateway writes)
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
DROP POLICY IF EXISTS "spoke_hardware_bans_insert" ON public.hardware_bans;
CREATE POLICY "spoke_hardware_bans_insert" ON public.hardware_bans
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_staff()
    );
DROP POLICY IF EXISTS "spoke_hardware_bans_update" ON public.hardware_bans;
CREATE POLICY "spoke_hardware_bans_update" ON public.hardware_bans
    FOR UPDATE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff())
    WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());
DROP POLICY IF EXISTS "spoke_hardware_bans_delete" ON public.hardware_bans;
CREATE POLICY "spoke_hardware_bans_delete" ON public.hardware_bans
    FOR DELETE TO anon, authenticated
    USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());

-- Spoke Staff Governance Tables (Public Read, Staff/Gateway Write)
DO $$
DECLARE
    staff_tbl TEXT;
BEGIN
    FOREACH staff_tbl IN ARRAY ARRAY[
        'dlc_registry',
        'flavor_group_members',
        'flavor_groups',
        'game_versions',
        'global_network_status',
        'global_security',
        'heuristic_signatures',
        'known_exception_rules',
        'sanctuary_lexicons',
        'sanctuary_schemas',
        'sanctuary_support_categories',
        'sanctuary_telemetry_sources',
        'sanctuary_themes',
        'system_broadcasts',
        'system_directives',
        'taxonomy',
        'tracked_template_files'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_select" ON public.%1$I;', staff_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_insert" ON public.%1$I;', staff_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_update" ON public.%1$I;', staff_tbl);
        EXECUTE format('DROP POLICY IF EXISTS "spoke_%1$s_delete" ON public.%1$I;', staff_tbl);
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_select" ON public.%1$I FOR SELECT TO public USING (true);',
            staff_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_insert" ON public.%1$I FOR INSERT TO anon, authenticated WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());',
            staff_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_update" ON public.%1$I FOR UPDATE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff()) WITH CHECK ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());',
            staff_tbl
        );
        EXECUTE format(
            'CREATE POLICY "spoke_%1$s_delete" ON public.%1$I FOR DELETE TO anon, authenticated USING ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_spoke_staff());',
            staff_tbl
        );
    END LOOP;
END $$;

-- ============================================================================
-- STORAGE BUCKET HARDENING: Theme Wallpapers & Thumbnails ('backgrounds')
-- 512 KB cap, raster formats only, public CDN read, Verified Creator/Staff/Gateway writes
-- ============================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('backgrounds', 'backgrounds', true, 524288, ARRAY['image/webp', 'image/png', 'image/jpeg'])
        ON CONFLICT (id) DO UPDATE
        SET public = true,
            file_size_limit = 524288,
            allowed_mime_types = ARRAY['image/webp', 'image/png', 'image/jpeg'];

        EXECUTE 'DROP POLICY IF EXISTS "Backgrounds are publicly accessible." ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "Anyone can upload backgrounds." ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "Users can update their own backgrounds." ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "Users can delete their own backgrounds." ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_backgrounds_select" ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_backgrounds_insert" ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_backgrounds_update" ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_backgrounds_delete" ON storage.objects';

        EXECUTE 'CREATE POLICY "spoke_backgrounds_select" ON storage.objects FOR SELECT TO public USING (bucket_id = ''backgrounds'')';
        EXECUTE 'CREATE POLICY "spoke_backgrounds_insert" ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = ''backgrounds'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
        EXECUTE 'CREATE POLICY "spoke_backgrounds_update" ON storage.objects FOR UPDATE TO anon, authenticated USING (bucket_id = ''backgrounds'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff())) WITH CHECK (bucket_id = ''backgrounds'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
        EXECUTE 'CREATE POLICY "spoke_backgrounds_delete" ON storage.objects FOR DELETE TO anon, authenticated USING (bucket_id = ''backgrounds'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
    END IF;
END $$;

SELECT
    'Sanctuary OS Spoke Schema V0.6.0-Dev.13 Initialized Successfully' AS status,
    CASE
        WHEN NOT EXISTS (
            SELECT 1
            FROM sanctuary_internal.spoke_gateway_tokens
            WHERE is_active = true
              AND (expires_at IS NULL OR expires_at > NOW())
        ) THEN (public.mint_spoke_gateway_token('Initial Spoke Bootstrap', 0))->>'token'
        ELSE '[ACTIVE TOKEN ALREADY EXISTS - RUN SELECT public.mint_spoke_gateway_token() IF NEEDED]'
    END AS initial_spoke_gateway_token;

-- Idempotent Taxonomy Backfill & Schema Stripping (Moves mod_categories -> public.taxonomy)
DO $$
DECLARE
    schema_row RECORD;
    cat_elem JSONB;
    cat_idx INT;
    cat_id TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.taxonomy LIMIT 1) THEN
        FOR schema_row IN
            SELECT id, schema_data
            FROM public.sanctuary_schemas
            WHERE jsonb_typeof(schema_data->'mod_categories') = 'array'
               OR jsonb_typeof(schema_data->'taxonomy'->'categories') = 'array'
        LOOP
            cat_idx := 0;
            FOR cat_elem IN
                SELECT value FROM jsonb_array_elements(
                    COALESCE(
                        CASE WHEN jsonb_typeof(schema_row.schema_data->'mod_categories') = 'array'
                             THEN schema_row.schema_data->'mod_categories'
                             ELSE NULL END,
                        schema_row.schema_data->'taxonomy'->'categories',
                        '[]'::jsonb
                    )
                )
            LOOP
                cat_id := NULLIF(BTRIM(COALESCE(cat_elem->>'id', cat_elem->>'category', cat_elem->>'label', '')), '');
                IF cat_id IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM public.taxonomy WHERE LOWER(category) = LOWER(cat_id)
                ) THEN
                    INSERT INTO public.taxonomy (category, type, taxonomy_attributes)
                    VALUES (
                        cat_id,
                        NULLIF(BTRIM(COALESCE(cat_elem->>'label', cat_id)), ''),
                        jsonb_build_object(
                            'sort_order', COALESCE((cat_elem->>'sort_order')::int, cat_idx),
                            'icon', COALESCE(NULLIF(cat_elem->>'icon', ''), 'category'),
                            'icon_key', NULLIF(cat_elem->>'icon_key', ''),
                            'lexicon_key', NULLIF(cat_elem->>'lexicon_key', ''),
                            'subcategories', COALESCE(cat_elem->'subcategories', '[]'::jsonb)
                        )
                    );
                END IF;
                cat_idx := cat_idx + 1;
            END LOOP;
        END LOOP;
    END IF;

    UPDATE public.sanctuary_schemas
    SET schema_data = (schema_data - 'mod_categories' - 'taxonomy')
    WHERE schema_data ? 'mod_categories' OR schema_data ? 'taxonomy';
END $$;

-- Anonymous Post View Counter (Zero User ID Tracking)
ALTER TABLE IF EXISTS public.mason_posts
    ADD COLUMN IF NOT EXISTS view_count BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF to_regclass('public.mason_posts') IS NOT NULL AND to_regclass('public.mason_post_views') IS NOT NULL THEN
        UPDATE public.mason_posts mp
        SET view_count = GREATEST(
            COALESCE(mp.view_count, 0),
            COALESCE((SELECT COUNT(*) FROM public.mason_post_views v WHERE v.post_id = mp.id), 0)
        );
        TRUNCATE TABLE public.mason_post_views;
    END IF;
END $$;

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

-- Zero-Identity Content Reports, Scout Suggestions & Anonymous Tickets
DO $$
BEGIN
    IF to_regclass('public.content_flags') IS NOT NULL THEN
        ALTER TABLE public.content_flags ALTER COLUMN reporter_id DROP NOT NULL;
    END IF;
    IF to_regclass('public.sanctuary_tickets') IS NOT NULL THEN
        ALTER TABLE public.sanctuary_tickets ALTER COLUMN author_id DROP NOT NULL;
    END IF;
END $$;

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

REVOKE ALL ON FUNCTION sanctuary_internal.scrub_anonymous_report_identity() FROM PUBLIC, anon, authenticated;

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

DROP POLICY IF EXISTS "spoke_content_flags_insert" ON public.content_flags;
CREATE POLICY "spoke_content_flags_insert" ON public.content_flags
    FOR INSERT
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (reporter_id IS NULL OR reporter_id = (SELECT auth.uid())))
    );

DROP POLICY IF EXISTS "spoke_sanctuary_tickets_insert" ON public.sanctuary_tickets;
CREATE POLICY "spoke_sanctuary_tickets_insert" ON public.sanctuary_tickets
    FOR INSERT
    WITH CHECK (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR ((SELECT auth.uid()) IS NOT NULL AND (author_id IS NULL OR author_id = (SELECT auth.uid())))
    );

-- ============================================================================
-- STANDALONE FORK & QUERY INDEX PARITY ADDITIONS
-- ============================================================================
ALTER TABLE IF EXISTS public.profiles
    ADD COLUMN IF NOT EXISTS dev_build_until TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS donation_credit_cents INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS total_months_unlocked INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS web_dev_channel_enabled BOOLEAN DEFAULT false,
    DROP COLUMN IF EXISTS email,
    DROP COLUMN IF EXISTS last_donation_at;

REVOKE SELECT ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, username, role, role_scopes) ON public.profiles TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.profiles TO anon, authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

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

CREATE TABLE IF NOT EXISTS public.user_encrypted_keyrings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    staging_secret_v2 TEXT NOT NULL CHECK (length(staging_secret_v2) BETWEEN 32 AND 4096),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_encrypted_keyrings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_select" ON public.user_encrypted_keyrings;
CREATE POLICY "spoke_user_encrypted_keyrings_select" ON public.user_encrypted_keyrings
    FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_insert" ON public.user_encrypted_keyrings;
CREATE POLICY "spoke_user_encrypted_keyrings_insert" ON public.user_encrypted_keyrings
    FOR INSERT TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_update" ON public.user_encrypted_keyrings;
CREATE POLICY "spoke_user_encrypted_keyrings_update" ON public.user_encrypted_keyrings
    FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid()))
    WITH CHECK (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "spoke_user_encrypted_keyrings_delete" ON public.user_encrypted_keyrings;
CREATE POLICY "spoke_user_encrypted_keyrings_delete" ON public.user_encrypted_keyrings
    FOR DELETE TO authenticated
    USING (user_id = (SELECT auth.uid()));

CREATE TABLE IF NOT EXISTS public.donation_event_nonces (
    tx_hash TEXT PRIMARY KEY,
    processed_at TIMESTAMP WITH TIME ZONE DEFAULT (DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
);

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

ALTER TABLE public.donation_event_nonces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_donation_event_nonces" ON public.donation_event_nonces;
CREATE POLICY "service_role_donation_event_nonces" ON public.donation_event_nonces
    FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.monthly_donation_ledgers (
    month_key TEXT NOT NULL,
    target_id TEXT NOT NULL,
    covered_cents BIGINT NOT NULL DEFAULT 0,
    stripe_fees_cents BIGINT NOT NULL DEFAULT 0,
    net_received_cents BIGINT NOT NULL DEFAULT 0,
    tx_nonces JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
    PRIMARY KEY (month_key, target_id)
);

ALTER TABLE public.monthly_donation_ledgers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers;
CREATE POLICY "spoke_monthly_donation_ledgers_select" ON public.monthly_donation_ledgers
    FOR SELECT TO anon, authenticated
    USING (
        (SELECT sanctuary_internal.is_verified_hub_gateway())
        OR sanctuary_internal.is_spoke_oversight_or_wayfinder()
    );
DROP POLICY IF EXISTS "service_role_monthly_donation_ledgers" ON public.monthly_donation_ledgers;
CREATE POLICY "service_role_monthly_donation_ledgers" ON public.monthly_donation_ledgers
    FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.get_monthly_donation_summaries(p_month_key TEXT)
RETURNS TABLE(
    month_key TEXT,
    target_id TEXT,
    covered_cents BIGINT,
    stripe_fees_cents BIGINT,
    net_received_cents BIGINT,
    updated_at TIMESTAMP WITH TIME ZONE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT l.month_key,
           l.target_id,
           l.covered_cents,
           l.stripe_fees_cents,
           l.net_received_cents,
           l.updated_at
    FROM public.monthly_donation_ledgers l
    WHERE l.month_key = btrim(COALESCE(p_month_key, ''))
    ORDER BY l.target_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_monthly_donation_summaries(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_monthly_donation_summaries(TEXT) TO anon, authenticated, service_role;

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
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('sanctuary_theme_images', 'sanctuary_theme_images', true, 262144, ARRAY['image/webp'])
        ON CONFLICT (id) DO UPDATE
        SET public = true,
            file_size_limit = 262144,
            allowed_mime_types = ARRAY['image/webp'];
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('backgrounds', 'backgrounds', true, 262144, ARRAY['image/webp'])
        ON CONFLICT (id) DO UPDATE
        SET public = true,
            file_size_limit = 262144,
            allowed_mime_types = ARRAY['image/webp'];

        EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_select" ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_insert" ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_update" ON storage.objects';
        EXECUTE 'DROP POLICY IF EXISTS "spoke_theme_images_delete" ON storage.objects';

        EXECUTE 'CREATE POLICY "spoke_theme_images_select" ON storage.objects FOR SELECT TO public USING (bucket_id = ''sanctuary_theme_images'')';
        EXECUTE 'CREATE POLICY "spoke_theme_images_insert" ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
        EXECUTE 'CREATE POLICY "spoke_theme_images_update" ON storage.objects FOR UPDATE TO anon, authenticated USING (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff())) WITH CHECK (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
        EXECUTE 'CREATE POLICY "spoke_theme_images_delete" ON storage.objects FOR DELETE TO anon, authenticated USING (bucket_id = ''sanctuary_theme_images'' AND ((SELECT sanctuary_internal.is_verified_hub_gateway()) OR sanctuary_internal.is_verified_mason_or_staff()))';
    END IF;
END $$;

DROP INDEX IF EXISTS public.idx_mod_versions_mod_id;
CREATE INDEX IF NOT EXISTS idx_mods_highlander_group_id ON public.mods(highlander_group_id);
CREATE INDEX IF NOT EXISTS idx_mods_mason_id ON public.mods(mason_id);
CREATE INDEX IF NOT EXISTS idx_mods_status_compliance ON public.mods(status, compliance_tier);
CREATE INDEX IF NOT EXISTS idx_spoke_mod_versions_lower_dna_hash ON public.mod_versions (LOWER(dna_hash));
CREATE INDEX IF NOT EXISTS idx_spoke_profiles_lower_username ON public.profiles (LOWER(username));
DROP INDEX IF EXISTS public.idx_spoke_profiles_lower_email;
CREATE INDEX IF NOT EXISTS idx_spoke_malware_reports_hash ON public.malware_reports (detected_hash);
CREATE INDEX IF NOT EXISTS idx_spoke_malware_reports_created ON public.malware_reports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spoke_lab_logs_created ON public.homestead_lab_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_homestead_lab_logs_version_created ON public.homestead_lab_logs(version_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_blueprints_mason_created ON public.blueprints(mason_id, created_at DESC);

-- ============================================================================
-- 12. SPOKE SCHEMA MIGRATION REGISTRY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "spoke_schema_migrations_select" ON public.schema_migrations;
CREATE POLICY "spoke_schema_migrations_select" ON public.schema_migrations
    FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "spoke_schema_migrations_service_write" ON public.schema_migrations;
CREATE POLICY "spoke_schema_migrations_service_write" ON public.schema_migrations
    FOR ALL TO service_role USING (true) WITH CHECK (true);

ALTER TABLE IF EXISTS public.sanctuary_schemas
    ADD COLUMN IF NOT EXISTS schema_slot TEXT NOT NULL DEFAULT 'draft',
    ADD COLUMN IF NOT EXISTS test_min_role TEXT NOT NULL DEFAULT 'architect';

ALTER TABLE IF EXISTS public.sanctuary_schemas
    DROP CONSTRAINT IF EXISTS sanctuary_schemas_slot_check;
ALTER TABLE IF EXISTS public.sanctuary_schemas
    ADD CONSTRAINT sanctuary_schemas_slot_check
    CHECK (schema_slot IN ('live', 'test', 'draft'));

ALTER TABLE IF EXISTS public.sanctuary_schemas
    DROP CONSTRAINT IF EXISTS sanctuary_schemas_test_min_role_check;
ALTER TABLE IF EXISTS public.sanctuary_schemas
    ADD CONSTRAINT sanctuary_schemas_test_min_role_check
    CHECK (test_min_role IN ('citizen', 'mason', 'architect', 'oversight', 'wayfinder'));

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.sanctuary_schemas WHERE schema_slot = 'live'
    ) THEN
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
END $$;

ALTER TABLE IF EXISTS public.nexus_assets
    ADD COLUMN IF NOT EXISTS compliance_tier INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE IF EXISTS public.sanctuary_themes
    ADD COLUMN IF NOT EXISTS compliance_tier INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS has_pending_flag BOOLEAN NOT NULL DEFAULT false;

-- De-identify mason_post_views & lock Spoke keeper_email_dispatches
UPDATE public.mason_post_views SET user_id = NULL WHERE user_id IS NOT NULL;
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
    UPDATE auth.sessions SET ip = NULL, user_agent = NULL WHERE ip IS NOT NULL OR user_agent IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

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
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
    END IF;
END $$;

DO $$
BEGIN
    DELETE FROM auth.audit_log_entries WHERE created_at < (NOW() - INTERVAL '24 hours') OR created_at IS NULL;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

-- ============================================================================
-- SPOKE 0018: RED-TEAM HARDENING (atomic self hardware-ban RPC + Zero-PII scrubber status)
-- ============================================================================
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
    (1, '0001_spoke_baseline'),
    (2, '0002_spoke_batched_push_sharded_counters_and_storage'),
    (3, '0003_compliance_tiers_0_to_6_remapping'),
    (4, '0004_spoke_role_scopes_and_ticket_specialists'),
    (5, '0005_spoke_schema_channels_and_test_roles'),
    (6, '0006_compliance_tiers_0_to_7_and_report_act'),
    (7, '0007_compliance_tiers_0_to_8_take_it_down_split'),
    (8, '0008_zero_tattle_scout_queue_privacy'),
    (9, '0009_compliance_tiers_1_to_6_fcl_statutory_reorder'),
    (10, '0010_verified_mason_applications'),
    (11, '0011_spoke_staff_applications_and_recruiting'),
    (12, '0012_spoke_database_health_and_self_repair'),
    (13, '0013_zero_pii_and_statutory_hardening'),
    (14, '0014_cryptographic_mod_lineage_and_signing_keys'),
    (15, '0015_spoke_application_readiness_validator'),
    (16, '0016_zero_pii_uuid_blinding_audit_and_watchdog'),
    (17, '0017_statutory_watchdog_flood_drain'),
    (18, '0018_red_team_hardening'),
    (19, '0019_concurrency_and_privilege_hardening')
ON CONFLICT (version) DO NOTHING;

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

SELECT public.repair_spoke_database_health();
