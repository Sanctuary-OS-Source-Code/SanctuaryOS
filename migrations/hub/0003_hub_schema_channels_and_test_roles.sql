-- Hub Migration 0003: Live (Stable) / Test (Beta) Master Schema Channels & Role Access
-- Idempotent mirror of migration applied to Hub Supabase project.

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

UPDATE public.sanctuary_schemas
SET schema_slot = 'live'
WHERE id = 'default'
  AND schema_slot IS DISTINCT FROM 'live';

DO $$
BEGIN
    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        INSERT INTO public.schema_migrations (version, name)
        VALUES (3, '0003_hub_schema_channels_and_test_roles')
        ON CONFLICT (version) DO NOTHING;
    END IF;
END $$;
