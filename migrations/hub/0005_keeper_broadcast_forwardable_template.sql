-- ============================================================================
-- Migration 0005: Attachable Forwardable Citizen Template on Keeper Broadcasts
-- ============================================================================

ALTER TABLE public.keeper_system_broadcasts
    ADD COLUMN IF NOT EXISTS forwardable_template JSONB;

ALTER TABLE public.system_broadcasts
    ADD COLUMN IF NOT EXISTS forwardable_template JSONB;
