-- =============================================================================
-- Migration: Safe auth email lookup for platform-admin directory
-- Created:   2026-12-03
-- Version:   20261203120000
-- Depends-on: 20261202161821_platform_admin_bootstrap.sql
--
-- PURPOSE
-- -------
-- Return only user id, email, and email_confirmed_at for a caller-supplied
-- set of auth user ids. Platform-admin application code calls this after
-- requirePlatformAdmin(), using the service-role client.
--
-- The function does not return passwords, tokens, metadata, or any other
-- auth.users column. It does not accept a table name or SQL text.
--
-- SECURITY DEFINER is required so service_role can read auth.users without
-- receiving a general grant on that table.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.lookup_auth_user_emails(
  p_user_ids UUID[]
)
RETURNS TABLE (
  user_id UUID,
  email TEXT,
  email_confirmed_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT
    users.id,
    users.email::text,
    users.email_confirmed_at
  FROM auth.users AS users
  WHERE p_user_ids IS NOT NULL
    AND pg_catalog.cardinality(p_user_ids) > 0
    AND users.id = ANY (p_user_ids);
$$;

REVOKE ALL ON FUNCTION public.lookup_auth_user_emails(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lookup_auth_user_emails(UUID[]) FROM anon;
REVOKE ALL ON FUNCTION public.lookup_auth_user_emails(UUID[]) FROM authenticated;
REVOKE ALL ON FUNCTION public.lookup_auth_user_emails(UUID[]) FROM service_role;
GRANT EXECUTE ON FUNCTION public.lookup_auth_user_emails(UUID[]) TO service_role;
