-- =============================================================================
-- Migration: Secure first platform-admin bootstrap
-- Created:   2026-12-02
-- Version:   20261202190000
-- Depends-on: 20261202144205_free_access_no_organization_cap.sql
--             20261202134220_organization_entitlements.sql
--
-- PURPOSE
-- -------
-- One-shot bootstrap of the first platform admin. The function inserts
-- platform_admins and the matching platform_admin_events row in the same
-- transaction. service_role may execute the function and may SELECT
-- platform_admins. It may not write either table directly.
--
-- INVARIANTS
-- ----------
-- * Succeeds only when platform_admins is empty, or when the sole existing
--   row is already p_user_id (idempotent; no second event).
-- * actor_user_id, target_user_id, and created_by_user_id are all p_user_id.
-- * A different user after the first admin exists is rejected.
-- * RLS stays enabled. This migration adds no policies.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. bootstrap_first_platform_admin
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.bootstrap_first_platform_admin(
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_count INTEGER;
  v_existing UUID;
  v_event_id UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', pg_catalog.jsonb_build_object(
        'code', 'INVALID_INPUT',
        'message', 'user_id is required'
      )
    );
  END IF;

  -- Serialize concurrent bootstrap attempts for the rest of this transaction.
  PERFORM pg_catalog.pg_advisory_xact_lock(814271, 1);

  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', pg_catalog.jsonb_build_object(
        'code', 'USER_NOT_FOUND',
        'message', 'auth user not found'
      )
    );
  END IF;

  -- COUNT is version-safe. MIN(uuid) is not available on PostgreSQL 15.
  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.platform_admins;

  IF v_count = 1 THEN
    SELECT user_id
    INTO v_existing
    FROM public.platform_admins
    LIMIT 1;
  END IF;

  -- Same administrator calling again: do not insert a second row or event.
  IF v_count = 1 AND v_existing = p_user_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'user_id', p_user_id,
      'event_id', NULL
    );
  END IF;

  IF v_count <> 0 THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', pg_catalog.jsonb_build_object(
        'code', 'ALREADY_BOOTSTRAPPED',
        'message', 'platform admin bootstrap is no longer available'
      )
    );
  END IF;

  INSERT INTO public.platform_admins (
    user_id,
    created_by_user_id
  )
  VALUES (
    p_user_id,
    p_user_id
  );

  INSERT INTO public.platform_admin_events (
    actor_user_id,
    action,
    target_user_id,
    metadata
  )
  VALUES (
    p_user_id,
    'bootstrap',
    p_user_id,
    pg_catalog.jsonb_build_object('source', 'bootstrap_first_platform_admin')
  )
  RETURNING id INTO v_event_id;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'user_id', p_user_id,
    'event_id', v_event_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. EXECUTE privileges — service_role only
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM anon;
REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM authenticated;
REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM service_role;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_platform_admin(UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Least privilege on the platform-admin tables
--    SELECT on platform_admins stays so the server can authorize the session
--    user. Direct writes are removed. The SECURITY DEFINER function above
--    writes as its owner. RLS is not modified.
-- ---------------------------------------------------------------------------

REVOKE INSERT, UPDATE, DELETE ON TABLE public.platform_admins FROM service_role;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.platform_admin_events FROM service_role;
