-- =============================================================================
-- Migration: organization_members.user_id → profiles.id
-- Created:   2026-11-29
-- Depends-on: 20260819000001_foundation.sql
--
-- PURPOSE
-- -------
-- PostgREST can embed profile:profiles(...) from organization_members only
-- when a foreign key connects those tables. user_id and profiles.id both
-- reference auth.users(id), but that does not create a relationship between
-- organization_members and profiles.
--
-- This adds that relationship only. Existing rows are left in place. Adding
-- the constraint fails if any membership has no matching profile.
-- =============================================================================

ALTER TABLE public.organization_members
  ADD CONSTRAINT organization_members_user_id_profiles_fkey
  FOREIGN KEY (user_id)
  REFERENCES public.profiles (id)
  ON DELETE CASCADE;

-- Ask PostgREST to reload its schema cache after the new relationship commits.
NOTIFY pgrst, 'reload schema';
