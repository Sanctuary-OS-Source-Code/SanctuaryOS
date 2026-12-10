-- Spoke Migration 0004: Live (Stable) / Test (Beta) Master Schema Channels & Role Access
-- Idempotent mirror of migration applied to Spoke Supabase project.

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

DO $$
BEGIN
    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        INSERT INTO public.schema_migrations (version, name)
        VALUES (5, '0005_spoke_schema_channels_and_test_roles')
        ON CONFLICT (version) DO NOTHING;
    END IF;
END $$;
