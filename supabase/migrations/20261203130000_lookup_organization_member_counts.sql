-- =============================================================================
-- Migration: Organization member counts for the platform-admin directory
-- Created:   2026-12-03
-- Version:   20261203130000
-- Depends-on: 20261203120000_lookup_auth_user_emails.sql
--             20260819000001_foundation.sql
--
-- PURPOSE
-- -------
-- Count organization_members rows for a caller-supplied set of organization
-- ids. Returns only organization_id and member_count.
--
-- SECURITY INVOKER
-- ----------------
-- service_role already selects public.organization_members through the
-- service-role API client. Supabase creates that role with BYPASSRLS, so an
-- invoker function sees every membership row without a new grant and without
-- bypassing RLS for anon or authenticated. Those roles cannot execute this
-- function. A definer function is not required because the table is in public,
-- not auth.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.lookup_organization_member_counts(
  p_organization_ids UUID[]
)
RETURNS TABLE (
  organization_id UUID,
  member_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT
    members.organization_id,
    pg_catalog.count(*)::bigint
  FROM public.organization_members AS members
  WHERE p_organization_ids IS NOT NULL
    AND pg_catalog.cardinality(p_organization_ids) > 0
    AND members.organization_id = ANY (p_organization_ids)
  GROUP BY members.organization_id;
$$;

REVOKE ALL ON FUNCTION public.lookup_organization_member_counts(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lookup_organization_member_counts(UUID[]) FROM anon;
REVOKE ALL ON FUNCTION public.lookup_organization_member_counts(UUID[]) FROM authenticated;
REVOKE ALL ON FUNCTION public.lookup_organization_member_counts(UUID[]) FROM service_role;
GRANT EXECUTE ON FUNCTION public.lookup_organization_member_counts(UUID[]) TO service_role;
